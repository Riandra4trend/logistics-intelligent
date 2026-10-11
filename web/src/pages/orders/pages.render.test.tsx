// @vitest-environment jsdom
//
// Render checks for states the shared smoke test (src/test) does not reach: CS result cards, public
// tracking outcomes and error states, order detail variants per status / role. Same approach: SSR render
// with fixture data in the query cache, fail on React console errors and leaked "undefined/NaN/null".
import { type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FailureReason, OrderDetail, PublicTracking, Role, User } from '@/api/types';
import { ApiRequestError } from '@/api/client';
import { qk } from '@/api/keys';
import * as fx from '@/test/fixtures';

const state = vi.hoisted(() => ({ user: null as User | null }));

vi.setConfig({ testTimeout: 60_000 });

vi.mock('maplibre-gl', () => {
  class Stub {
    on() {
      return this;
    }
    addTo() {
      return this;
    }
    setLngLat() {
      return this;
    }
    remove() {}
  }
  const api = { Map: Stub, Marker: Stub, NavigationControl: Stub, ScaleControl: Stub, addProtocol: () => undefined };
  return { default: api, ...api };
});
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('pmtiles', () => ({
  Protocol: class {
    tile = () => Promise.resolve({ data: new Uint8Array() });
  },
}));
vi.mock('@/auth/AuthProvider', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ status: 'authenticated', user: state.user, login: async () => state.user, logout: async () => undefined, retry: () => undefined }),
  useCurrentUser: () => state.user,
}));
vi.mock('@/context/DepotContext', async () => {
  const f = await import('@/test/fixtures');
  const value = {
    depots: [f.depot],
    depot: f.depot,
    depotId: f.depot.id,
    setDepotId: () => undefined,
    date: f.DATE,
    setDate: () => undefined,
    resetDate: () => undefined,
    today: f.DATE,
    isToday: true,
    timezone: f.depot.timezone,
    status: 'ready',
    error: null,
    refetch: () => undefined,
    synthetic: false,
  };
  return { DepotProvider: ({ children }: { children: ReactNode }) => children, useDepot: () => value, useOptionalDepot: () => value };
});

const NOW_MS = Date.parse(fx.NOW);

function client(): QueryClient {
  // retryOnMount: false keeps a pre-seeded error state (otherwise the optimistic mount result is "pending").
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  qc.setQueryData(qk.serviceTypes.list(), fx.serviceTypes, { updatedAt: NOW_MS });
  return qc;
}

function setError(qc: QueryClient, queryKey: readonly unknown[], error: Error) {
  qc.getQueryCache().build(qc, { queryKey }, {
    data: undefined,
    dataUpdateCount: 0,
    dataUpdatedAt: 0,
    error,
    errorUpdateCount: 1,
    errorUpdatedAt: NOW_MS,
    fetchFailureCount: 1,
    fetchFailureReason: error,
    fetchMeta: null,
    isInvalidated: false,
    status: 'error',
    fetchStatus: 'idle',
  });
}

async function render(path: string, pattern: string, load: () => Promise<{ default: () => JSX.Element }>, qc: QueryClient, role: Role = 'admin') {
  const [{ default: Page }, { I18nProvider }, { ConfirmProvider }] = await Promise.all([
    load(),
    import('@/i18n/I18nProvider'),
    import('@/components/ui/ConfirmDialog'),
  ]);
  state.user = fx.users[role];
  return renderToString(
    <I18nProvider>
      <QueryClientProvider client={qc}>
        <ConfirmProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path={pattern} element={<Page />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const loadCs = () => import('@/pages/cs/CsPage');
const loadTrack = () => import('@/pages/track/TrackingPage');
const loadDetail = () => import('@/pages/orders/OrderDetailPage');

let consoleErrors: string[] = [];
beforeEach(() => {
  consoleErrors = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const msg = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
    if (msg.includes('useLayoutEffect does nothing on the server')) return;
    consoleErrors.push(msg.slice(0, 400));
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LEAK = />[^<]*\b(undefined|NaN|null)\b[^<]*</;
function expectClean(html: string) {
  expect(html).not.toMatch(LEAK);
  expect(consoleErrors).toEqual([]);
}

describe('customer service results', () => {
  for (const role of ['cs', 'dispatcher'] as Role[]) {
    it(`renders a card per order with ETA, stops before and driver progress (${role})`, async () => {
      const qc = client();
      qc.setQueryData(qk.orders.lookup('LG8M3P'), fx.orders, { updatedAt: NOW_MS });
      const delivered: OrderDetail = { ...fx.orderDetail, ...fx.orders[0], delivered_at: fx.NOW, recipient_name: 'Ibu Sari', route: null };
      qc.setQueryData(qk.orders.detail('o1'), delivered, { updatedAt: NOW_MS });
      qc.setQueryData(qk.orders.detail('o2'), { ...fx.orderDetail, route: { ...fx.orderDetail.route!, stops_before: 3 } }, { updatedAt: NOW_MS });
      qc.setQueryData(qk.monitor.vehicles('d1'), fx.liveVehicles, { updatedAt: NOW_MS });
      const html = await render('/cs?q=LG8M3P', '/cs', loadCs, qc, role);
      expect(html).toContain('ORD-1001');
      expect(html).toContain('ORD-1002');
      expect(html).toContain('ORD-1003');
      expect(html).toContain('3 stop lagi sebelum pelanggan ini');
      expect(html).toContain('1 dari 4 stop selesai');
      expect(html).toContain('Diterima oleh Ibu Sari');
      expect(html).toContain('Kirim pembaruan ETA');
      expectClean(html);
    });
  }

  it('shows a no-result state with search hints', async () => {
    const qc = client();
    qc.setQueryData(qk.orders.lookup('XYZ123'), [], { updatedAt: NOW_MS });
    const html = await render('/cs?q=XYZ123', '/cs', loadCs, qc, 'cs');
    expect(html).toContain('Tidak ada order untuk');
    expectClean(html);
  });

  it('shows the lookup error with a retry', async () => {
    const qc = client();
    setError(qc, qk.orders.lookup('XYZ123'), new ApiRequestError(503, 'dependency_unavailable', 'Layanan tidak tersedia'));
    const html = await render('/cs?q=XYZ123', '/cs', loadCs, qc, 'cs');
    expect(html).toContain('Layanan tidak tersedia');
    expectClean(html);
  });
});

describe('public tracking states', () => {
  const variants: [string, PublicTracking][] = [
    ['delivered with POD', { ...fx.publicTracking, status: 'delivered', status_label: 'Terkirim', eta_window: null, stops_before: null, driver: null, delivered_at: fx.NOW, pod_photo_url: '/api/v1/files/pod.jpg' }],
    ['failed', { ...fx.publicTracking, status: 'failed', status_label: 'Gagal', eta_window: null, stops_before: null, driver: null, failure_reason: 'customer_absent' }],
    ['returned', { ...fx.publicTracking, status: 'returned', status_label: 'Dikembalikan', eta_window: null, stops_before: null, driver: null, failure_reason: 'mystery_code' as unknown as FailureReason }],
    ['cancelled', { ...fx.publicTracking, status: 'cancelled', status_label: 'Dibatalkan', eta_window: null, stops_before: null, driver: null }],
    ['scheduled without ETA', { ...fx.publicTracking, status: 'pending', status_label: 'Menunggu', eta_window: null, stops_before: null, driver: null, destination: null }],
    ['next stop', { ...fx.publicTracking, stops_before: 0 }],
    ['one stop before', { ...fx.publicTracking, stops_before: 1, driver: { first_name: '', vehicle_type: 'van', location: null } }],
  ];
  for (const [name, data] of variants) {
    it(`renders ${name}`, async () => {
      const qc = client();
      qc.setQueryData(qk.publicTracking('tok'), data, { updatedAt: NOW_MS });
      const html = await render('/track/tok', '/track/:token', loadTrack, qc);
      expect(html).toContain(data.status_label);
      expectClean(html);
    });
  }

  it('renders the delivered POD photo and failure reasons', async () => {
    const qc = client();
    qc.setQueryData(qk.publicTracking('tok'), variants[0][1], { updatedAt: NOW_MS });
    expect(await render('/track/tok', '/track/:token', loadTrack, qc)).toContain('/api/v1/files/pod.jpg');
    const qc2 = client();
    qc2.setQueryData(qk.publicTracking('tok'), variants[1][1], { updatedAt: NOW_MS });
    expect(await render('/track/tok', '/track/:token', loadTrack, qc2)).toContain('Pelanggan tidak ada');
  });

  for (const [status, text] of [
    [404, 'Tautan pelacakan tidak ditemukan'],
    [410, 'Tautan pelacakan sudah kedaluwarsa'],
    [0, 'Status kiriman tidak dapat dimuat'],
  ] as const) {
    it(`renders the ${status || 'network'} error state`, async () => {
      const qc = client();
      setError(qc, qk.publicTracking('tok'), new ApiRequestError(status, status === 410 ? 'expired' : 'not_found', 'x'));
      const html = await render('/track/tok', '/track/:token', loadTrack, qc);
      expect(html).toContain(text);
      expectClean(html);
    });
  }
});

describe('order detail variants', () => {
  const failed: OrderDetail = { ...fx.orderDetail, status: 'failed', eta: null, failure_reason: 'customer_absent', attempts: 1 };
  const geocode: OrderDetail = { ...fx.orderDetail, ...fx.orders[2], route: null, timeline: [], pods: [], notifications: [], failed_delivery_risk: null, recipient_name: null, failure_reason: null, delivered_at: null };
  const delivered: OrderDetail = {
    ...fx.orderDetail,
    status: 'delivered',
    delivered_at: fx.NOW,
    recipient_name: 'Ibu Sari',
    timeline: [
      ...fx.orderDetail.timeline,
      { at: fx.NOW, type: 'cod_collected', label: 'cod collected', actor: 'driver', data: { status: 'conflict', amount: 250000, method: 'cash' } },
      { at: fx.NOW, type: 'delivered', label: 'delivered', actor: 'driver', data: { status: 'accepted', recipient_name: 'Ibu Sari' } },
    ],
  };
  const cases: [string, OrderDetail, Role, string[]][] = [
    ['failed (dispatcher)', failed, 'dispatcher', ['Antar ulang', 'Pelanggan tidak ada']],
    ['needs geocode (ops)', geocode, 'ops_manager', ['Lokasi antar perlu dicek', 'Tetapkan pin', 'Belum masuk rute']],
    ['delivered (cs, read-only + notify)', delivered, 'cs', ['Diterima oleh Ibu Sari', 'COD diterima', 'Konflik', 'Kabari pelanggan']],
  ];
  for (const [name, detail, role, texts] of cases) {
    it(`renders ${name}`, async () => {
      const qc = client();
      qc.setQueryData(qk.orders.detail('o2'), detail, { updatedAt: NOW_MS });
      const html = await render('/orders/o2', '/orders/:orderId', loadDetail, qc, role);
      for (const text of texts) expect(html).toContain(text);
      if (role === 'cs') {
        expect(html).not.toContain('Batalkan order');
        expect(html).not.toContain('Ubah jendela');
      }
      expectClean(html);
    });
  }

  it('renders the not-found state with a link back', async () => {
    const qc = client();
    setError(qc, qk.orders.detail('o9'), new ApiRequestError(404, 'not_found', 'Data tidak ditemukan'));
    const html = await render('/orders/o9', '/orders/:orderId', loadDetail, qc);
    expect(html).toContain('Order tidak ditemukan');
    expect(html).toContain('href="/orders"');
    expectClean(html);
  });
});
