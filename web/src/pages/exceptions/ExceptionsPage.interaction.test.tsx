// @vitest-environment jsdom
//
// Client-side interaction test of /exceptions: renders the real page (effects, events, mutations) with a
// stubbed fetch and checks the requests each flow sends: suggested action, notify customer, approve with
// a confirm dialog, geocode fix and driver-unavailable report. The test data below is local (typed against
// the contract, built on the shared fixtures) so fixture edits elsewhere do not change these expectations.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtRiskItem, Driver, Order, ReoptEvent } from '@/api/types';
import type { GeocodeSearchResponse } from '@/api/payloads';
import * as fx from '@/test/fixtures';

// The first render pays the cold module-transform cost of the page.
vi.setConfig({ testTimeout: 60_000 });

vi.mock('maplibre-gl', () => {
  class MapStub {
    touchZoomRotate = { disableRotation: () => undefined };
    on() {
      return this;
    }
    once() {
      return this;
    }
    addControl() {
      return this;
    }
    remove() {}
    resize() {}
    getCanvas() {
      return { style: {} };
    }
  }
  class MarkerStub {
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
  class Control {}
  const api = { Map: MapStub, Marker: MarkerStub, NavigationControl: Control, ScaleControl: Control, addProtocol: () => undefined };
  return { default: api, ...api };
});
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('pmtiles', () => ({ Protocol: class {} }));

vi.mock('@/auth/AuthProvider', async () => {
  const f = await import('@/test/fixtures');
  return {
    AuthProvider: ({ children }: { children: ReactNode }) => children,
    useAuth: () => ({ status: 'authenticated', user: f.users.admin }),
    useCurrentUser: () => f.users.admin,
  };
});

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

// ---- local test data --------------------------------------------------------------------------------

const SWAP_LABEL = 'Pindahkan ke Rina';
const NOTIFY_LABEL = 'Kabari pelanggan';

function atRiskItem(frozen: boolean): AtRiskItem {
  return {
    stop: { ...fx.stopsR1[1], id: 'st-1', route_id: 'rt-1', order_id: 'ord-1', order_ref: 'ORD-7001', frozen },
    route_id: 'rt-1', driver_id: 'dr-1', driver_name: 'Yanto', vehicle_plate: 'D 7001 XX', risk: 0.8,
    reason_code: 'traffic', reason: 'Macet di Pasteur', expected_delay_min: 21.4,
    suggestions: [
      { action: 'swap_driver', label: SWAP_LABEL, params: { to_route_id: 'rt-2', to_position: 3 }, expected_risk_after: 0.2, cost_delta: 9000 },
      { action: 'notify_customer', label: NOTIFY_LABEL, params: { template: 'eta_changed' }, expected_risk_after: null, cost_delta: 0 },
    ],
  };
}

// Pending proposals expire 15 min after creation: keep them valid relative to the real clock.
function event(id: string, extra: Partial<ReoptEvent> = {}): ReoptEvent {
  return {
    id, depot_id: fx.depot.id, trigger: 'vehicle_breakdown', trigger_ref: 'D 7002 XX', status: 'pending_approval', touched_stops: 5,
    requires_approval: true, changes: [], unassigned_order_ids: [], cost_before: 100000, cost_after: 120000, distance_before_m: 10000,
    distance_after_m: 12000, late_before: 1, late_after: 0, explanation: 'Stop dipindah ke Rina', explanation_source: 'template',
    compute_ms: 120, created_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    decided_at: null, decided_by: null, decision_note: null, ...extra,
  };
}
const PENDING = () => event('ev-pending');
const APPLIED = () => event('ev-applied', { status: 'auto_applied', requires_approval: false, touched_stops: 1, expires_at: null, decided_by: 'system' });
const PROPOSAL = () => event('ev-risk', { trigger: 'at_risk_action', trigger_ref: 'ORD-7001' });
const DRIVER_PROPOSAL = () => event('ev-driver', { trigger: 'driver_unavailable', trigger_ref: 'Rina' });

const DRIVER: Driver = { ...fx.drivers[0], id: 'dr-9', name: 'Rina', employee_code: 'KR-090' };
const REVIEW_ORDER: Order = {
  ...fx.orders[2],
  id: 'ord-geo',
  external_ref: 'ORD-7002',
  status: 'needs_geocode',
  dropoff: { ...fx.orders[2].dropoff, address: 'Gg. Melati 7, Coblong', location: null, location_source: null, geocode_confidence: 0.3, address_type: 'house' },
};
const CANDIDATES: GeocodeSearchResponse = {
  candidates: [{ address: 'Jl. Melati No. 7, Coblong, Bandung', location: { lat: -6.8871, lng: 107.6142 }, confidence: 0.8, source: 'nominatim', area_name: 'Coblong' }],
};

// ---- harness ----------------------------------------------------------------------------------------

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

let calls: Call[] = [];
let atRiskData: AtRiskItem[] = [];
let container: HTMLDivElement;
let root: Root;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

async function fakeFetch(input: string, init?: RequestInit): Promise<Response> {
  const method = init?.method ?? 'GET';
  const url = new URL(input, 'http://localhost');
  const path = url.pathname.replace(/^\/api\/v1/, '');
  const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  calls.push({ method, path, query: url.searchParams, body });
  if (method === 'POST') {
    if (path === '/route-stops/st-1/actions') {
      if ((body as { action: string }).action === 'notify_customer') {
        return json({ result: 'sent', reopt_event: null, notification: { ...fx.orderDetail.notifications[0], order_id: 'ord-1' } });
      }
      return json({ result: 'proposed', reopt_event: PROPOSAL(), notification: null });
    }
    if (path === '/reopt-events/ev-pending/approve') return json({ ...PENDING(), status: 'approved', decided_by: 'admin@demo.local', decided_at: fx.NOW });
    if (path === '/orders/ord-geo/location') return json({ ...REVIEW_ORDER, status: 'pending' });
    if (path === '/drivers/dr-9/unavailable') return json(DRIVER_PROPOSAL());
    return json({ error: { code: 'not_found', message: 'not found' } }, 404);
  }
  if (path === '/at-risk') return json(atRiskData);
  if (path === '/reopt-events') return json([PENDING(), APPLIED()]);
  if (path.startsWith('/reopt-events/')) return json([PENDING(), APPLIED(), PROPOSAL(), DRIVER_PROPOSAL()].find((e) => e.id === path.split('/')[2]));
  if (path === '/geocode/review') return json([REVIEW_ORDER]);
  if (path === '/geocode/search') return json(CANDIDATES);
  if (path === '/drivers') return json([DRIVER]);
  if (path === '/vehicles') return json(fx.vehicles);
  if (path === '/service-types') return json(fx.serviceTypes);
  if (path === '/monitor/vehicles') return json([]);
  return json({ error: { code: 'not_found', message: 'not found' } }, 404);
}

async function flush(ms = 0) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function waitFor(check: () => boolean, label: string, timeoutMs = 15_000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      const requests = calls.map((c) => `${c.method} ${c.path}?${c.query.toString()}`).join('\n');
      throw new Error(`timed out waiting for: ${label}\nrequests:\n${requests}\ntext: ${container.textContent?.slice(0, 1500)}`);
    }
    await flush(10);
  }
}

function all<T extends Element = HTMLElement>(selector: string): T[] {
  return [...container.querySelectorAll<T>(selector)];
}

function byText<T extends HTMLElement = HTMLElement>(selector: string, text: string): T | undefined {
  return all<T>(selector).find((el) => el.textContent?.trim() === text);
}

function visible(el: Element | undefined | null): boolean {
  for (let n: Element | null = el ?? null; n; n = n.parentElement) {
    if (n.classList.contains('hidden')) return false;
  }
  return !!el;
}

async function click(el: HTMLElement | undefined, label: string) {
  if (!el) throw new Error(`element not found: ${label}`);
  await act(async () => {
    el.click();
  });
  await flush();
}

async function type(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null | undefined, value: string, label: string) {
  if (!el) throw new Error(`field not found: ${label}`);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  await act(async () => {
    setter?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

function posts(path: string): Call[] {
  return calls.filter((c) => c.method === 'POST' && c.path === path);
}

async function renderPage(entry: string) {
  const [{ default: ExceptionsPage }, { I18nProvider }, { ConfirmProvider }] = await Promise.all([
    import('./ExceptionsPage'),
    import('@/i18n/I18nProvider'),
    import('@/components/ui/ConfirmDialog'),
  ]);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 }, mutations: { retry: false } } });
  await act(async () => {
    root.render(
      <I18nProvider>
        <QueryClientProvider client={qc}>
          <ConfirmProvider>
            <MemoryRouter initialEntries={[entry]}>
              <Routes>
                <Route path="/exceptions" element={<ExceptionsPage />} />
              </Routes>
            </MemoryRouter>
          </ConfirmProvider>
        </QueryClientProvider>
      </I18nProvider>,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls = [];
  atRiskData = [atRiskItem(false)];
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const proto = HTMLDialogElement.prototype as unknown as { showModal?: () => void; close?: () => void };
  proto.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('exceptions page interactions', () => {
  it('blocks route changes on a frozen stop but still allows notifying the customer', async () => {
    atRiskData = [atRiskItem(true)];
    await renderPage('/exceptions');
    await waitFor(() => !!byText('button', SWAP_LABEL), 'at-risk suggestion');
    expect(byText<HTMLButtonElement>('button', SWAP_LABEL)?.disabled).toBe(true);
    expect(byText<HTMLButtonElement>('button', NOTIFY_LABEL)?.disabled).toBe(false);
  });

  it('runs a suggested action, shows the proposal and notifies the customer with a custom message', async () => {
    await renderPage('/exceptions');
    await waitFor(() => !!byText('button', SWAP_LABEL), 'at-risk suggestion');
    // the min-risk filter goes to the API
    expect(calls.some((c) => c.path === '/at-risk' && c.query.get('min_risk') === '0.3')).toBe(true);
    expect(container.textContent).toContain('+21 mnt');

    await click(byText('button', SWAP_LABEL), 'swap suggestion');
    await waitFor(() => posts('/route-stops/st-1/actions').length === 1, 'stop action request');
    expect(posts('/route-stops/st-1/actions')[0].body).toEqual({ action: 'swap_driver', to_route_id: 'rt-2', to_position: 3 });
    await waitFor(() => !!byText('h2', `ORD-7001: ${SWAP_LABEL}`), 'proposal card');

    await click(byText('button', NOTIFY_LABEL), 'notify suggestion');
    await waitFor(() => !!container.querySelector('dialog[open] textarea'), 'notify dialog');
    await type(container.querySelector<HTMLTextAreaElement>('dialog[open] textarea'), 'Paket tiba sekitar 10.30', 'message');
    await click(byText('dialog[open] button', 'Kirim pesan'), 'send');
    await waitFor(() => posts('/route-stops/st-1/actions').length === 2, 'notify request');
    expect(posts('/route-stops/st-1/actions')[1].body).toEqual({ action: 'notify_customer', template: 'custom', message: 'Paket tiba sekitar 10.30' });
    await waitFor(() => !container.querySelector('dialog[open] textarea'), 'dialog closed');
  });

  it('switches tabs and keeps visited panels mounted', async () => {
    await renderPage('/exceptions');
    await waitFor(() => !!byText('button', NOTIFY_LABEL), 'at-risk tab');
    await click(all('[role="tab"]').find((el) => el.textContent?.startsWith('Persetujuan')), 'approvals tab');
    await waitFor(() => visible(byText('h2', 'Menunggu persetujuan1')), 'approvals panel');
    expect(all('[role="tab"][aria-selected="true"]').map((el) => el.textContent)).toEqual(['Persetujuan1']);
    // the at-risk panel stays mounted but hidden
    expect(byText('button', NOTIFY_LABEL)).toBeDefined();
    expect(visible(byText('button', NOTIFY_LABEL))).toBe(false);
  });

  it('approves a pending proposal after the confirm dialog and lists the history', async () => {
    await renderPage('/exceptions?tab=approvals');
    await waitFor(() => visible(byText('button', 'Setujui')), 'approve button');
    expect(calls.some((c) => c.path === '/reopt-events' && c.query.get('status') === 'pending_approval')).toBe(true);
    expect(calls.some((c) => c.path === '/reopt-events' && c.query.get('date') === fx.DATE)).toBe(true);
    // history = the day's events minus pending ones
    expect(container.textContent).toContain('Diterapkan otomatis');

    await click(byText('button', 'Setujui'), 'approve');
    await waitFor(() => !!byText('dialog[open] button', 'Setujui usulan'), 'confirm dialog');
    await click(byText('dialog[open] button', 'Setujui usulan'), 'confirm approve');
    await waitFor(() => posts('/reopt-events/ev-pending/approve').length === 1, 'approve request');
    expect(posts('/reopt-events/ev-pending/approve')[0].body).toEqual({});
  });

  it('places the pin from a geocoder candidate and saves the location', async () => {
    await renderPage('/exceptions?tab=geocode');
    await waitFor(() => !!byText('button', 'Pakai'), 'candidate buttons');
    // the search is prefilled with the order address
    expect(calls.some((c) => c.path === '/geocode/search' && c.query.get('q') === REVIEW_ORDER.dropoff.address)).toBe(true);

    await click(byText('button', 'Pakai'), 'use first candidate');
    expect(all<HTMLInputElement>('input[inputmode="decimal"]').map((i) => i.value)).toEqual(['-6.887100', '107.614200']);
    await click(byText('button', 'Simpan lokasi'), 'save location');
    await waitFor(() => posts('/orders/ord-geo/location').length === 1, 'save request');
    expect(posts('/orders/ord-geo/location')[0].body).toEqual({ lat: -6.8871, lng: 107.6142, address_type: 'house' });
    await waitFor(() => container.textContent?.includes('Semua lokasi order sudah jelas') ?? false, 'review list emptied');
  });

  it('validates and sends a driver-unavailable report, then shows the proposal', async () => {
    await renderPage('/exceptions?tab=actions');
    await waitFor(() => all('select option').some((o) => o.textContent?.includes('Rina')), 'driver options');

    await click(byText('button', 'Tandai berhalangan'), 'submit empty');
    expect(container.textContent).toContain('Pilih pengemudi yang berhalangan');
    expect(posts('/drivers/dr-9/unavailable')).toHaveLength(0);

    const form = all<HTMLFormElement>('form').find((f) => visible(f) && f.textContent?.includes('Tandai berhalangan'));
    await type(form?.querySelector('select'), 'dr-9', 'driver select');
    await type(form?.querySelector('textarea'), 'Sakit', 'reason');
    await click(byText('button', 'Tandai berhalangan'), 'submit');
    await waitFor(() => !!byText('dialog[open] button', 'Tandai berhalangan'), 'confirm dialog');
    await click(byText('dialog[open] button', 'Tandai berhalangan'), 'confirm');
    await waitFor(() => posts('/drivers/dr-9/unavailable').length === 1, 'unavailable request');
    expect(posts('/drivers/dr-9/unavailable')[0].body).toEqual({ reason: 'Sakit' });
    await waitFor(() => !!byText('h2', 'Pengemudi berhalangan: Rina'), 'proposal card');
  });
});
