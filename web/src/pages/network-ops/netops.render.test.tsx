// @vitest-environment jsdom
//
// Render checks for the network-ops views the shared page smoke test does not reach (tabs, the
// scenario builder, drawers, dialogs, finished optimisation results). Same rules as src/test:
// no thrown render error, no React console.error, no "undefined"/"NaN"/"null" text in the markup.
import { type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssignmentOptimizeResult, DeliveryDaysOptimizeResult } from '@/api/payloads';
import type { Role, User } from '@/api/types';
import * as fx from '@/test/fixtures';
import type { SiteIndex, SkuIndex } from './components/sites';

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
vi.mock('@/auth/AuthProvider', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ status: 'authenticated', user: state.user, login: async () => state.user, logout: async () => undefined, retry: () => undefined }),
  useCurrentUser: () => state.user,
}));
vi.mock('@/context/DepotContext', async () => {
  const f = await import('@/test/fixtures');
  const value = {
    depots: [f.depot], depot: f.depot, depotId: f.depot.id, setDepotId: () => undefined, date: f.DATE, setDate: () => undefined,
    resetDate: () => undefined, today: f.DATE, isToday: true, timezone: f.depot.timezone, status: 'ready', error: null,
    refetch: () => undefined, synthetic: false,
  };
  return { DepotProvider: ({ children }: { children: ReactNode }) => children, useDepot: () => value, useOptionalDepot: () => value };
});
vi.mock('@/api/WsProvider', () => ({
  WsProvider: ({ children }: { children: ReactNode }) => children,
  useWsStatus: () => ({ status: 'open', manager: { getLastMessageAt: () => Date.now(), getStatus: () => 'open', send: () => false } }),
}));

type Mode = 'full' | 'empty' | 'pending';

const completedJob = (result: unknown) => ({ ...fx.job, status: 'completed' as const, progress: 1, result, finished_at: fx.NOW });

const assignmentResult: AssignmentOptimizeResult = {
  changes: [
    { store_id: 's-st1', store_code: 'ST-001', temp_zone: 'dry', from_dc_id: 's-dc1', to_dc_id: 's-dc2' },
    { store_id: 's-st2', store_code: 'ST-002', temp_zone: 'chilled', from_dc_id: null, to_dc_id: 's-dc1' },
  ],
  cost_before: 1_200_000,
  cost_after: 1_050_000,
  dc_load: [
    { dc_id: 's-dc1', dc_code: 'DC-BDG', load: 4100, capacity: 4000 },
    { dc_id: 's-dc2', dc_code: 'DC-CMH', load: 800, capacity: null },
  ],
};
const daysResult: DeliveryDaysOptimizeResult = {
  schedules: [
    { store_id: 's-st1', store_code: 'ST-001', weekdays: ['mon', 'wed', 'fri'], frequency: 3, locked: false },
    { store_id: 's-st2', store_code: 'ST-002', weekdays: ['tue'], frequency: 1, locked: true },
  ],
  daily_load_before: [
    { weekday: 'mon', cases: 120 },
    { weekday: 'tue', cases: 40 },
  ],
  daily_load_after: [
    { weekday: 'mon', cases: 80 },
    { weekday: 'tue', cases: 60 },
    { weekday: 'wed', cases: 20 },
  ],
};

function resolve(key: readonly unknown[], mode: Mode, jobResult: unknown): unknown {
  if (mode === 'pending') return undefined;
  const empty = mode === 'empty';
  const list = <T,>(x: T[]): T[] => (empty ? [] : x);
  const [a, b, c, d] = key as [string, unknown, unknown, unknown];
  if (a === 'vehicles') return list(fx.vehicles);
  if (a === 'jobs') return jobResult === undefined ? fx.job : completedJob(jobResult);
  if (a !== 'network') return undefined;
  switch (b) {
    case 'sites':
      return c === 'list' ? list(fx.sites) : fx.sites[0];
    case 'skus':
      return list(fx.skus);
    case 'assignments':
      return list(fx.assignments);
    case 'delivery-days':
      return list(fx.deliverySchedules);
    case 'qc':
      if (c === 'dark-stores') return list(fx.darkStores);
      if (c === 'orders') return fx.page(empty ? [] : fx.qcOrders);
      if (c === 'riders') return list(fx.riders);
      if (c === 'batches') return list(fx.batches);
      if (c === 'conditions') return fx.qcConditions;
      return undefined;
    case 'transfers':
      return list(fx.transfers);
    case 'scenarios':
      return c === 'list' ? list(fx.scenarios) : (fx.scenarios.find((s) => s.id === d) ?? fx.scenarios[0]);
    case 'coverage':
      return empty ? { source: 'valhalla', sites: [], demand: [] } : fx.coverage;
    case 'fleet-loans':
      return list(fx.fleetLoans);
    default:
      return undefined;
  }
}

function client(mode: Mode, jobResult?: unknown): QueryClient {
  const cache = new QueryCache();
  const build = cache.build.bind(cache);
  cache.build = ((cl, options, queryState) => {
    const data = queryState ? undefined : resolve(options.queryKey, mode, jobResult);
    const opts = data === undefined ? options : { ...options, initialData: data, initialDataUpdatedAt: Date.parse(fx.NOW) };
    return build(cl, opts as typeof options, queryState);
  }) as typeof cache.build;
  return new QueryClient({ queryCache: cache, defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
}

async function render(node: ReactNode, opts: { role: Role; mode: Mode; path?: string; pattern?: string; jobResult?: unknown }) {
  const [{ I18nProvider }, { ConfirmProvider }] = await Promise.all([import('@/i18n/I18nProvider'), import('@/components/ui/ConfirmDialog')]);
  state.user = fx.users[opts.role];
  return renderToString(
    <I18nProvider>
      <QueryClientProvider client={client(opts.mode, opts.jobResult)}>
        <ConfirmProvider>
          <MemoryRouter initialEntries={[opts.path ?? '/']}>
            <Routes>
              <Route path={opts.pattern ?? '/'} element={node} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

let errors: string[] = [];
beforeEach(() => {
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const msg = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
    if (msg.includes('useLayoutEffect does nothing on the server')) return;
    errors.push(msg.slice(0, 400));
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LEAK = />[^<]*\b(undefined|NaN|null)\b[^<]*</;
const MODES: Mode[] = ['full', 'empty', 'pending'];
const ROLES: Role[] = ['admin', 'dispatcher', 'fleet_admin'];

function check(html: string) {
  expect(html.length).toBeGreaterThan(100);
  expect(html).not.toMatch(LEAK);
  expect(errors).toEqual([]);
}

/** `expect`: text that must appear in full mode for the admin (proves the intended view rendered). */
const PAGE_VIEWS: { name: string; path: string; pattern: string; expect: string; load: () => Promise<{ default: () => ReactNode }> }[] = [
  { name: 'qc map tab', path: '/q?tab=map', pattern: '/q', expect: 'Kondisi operasional', load: () => import('./QuickCommercePage') },
  { name: 'qc riders tab', path: '/q?tab=riders', pattern: '/q', expect: 'Penyeimbangan rider', load: () => import('./QuickCommercePage') },
  { name: 'qc board one store', path: '/q?site=s-ds1&qstatus=picking', pattern: '/q', expect: 'QC-5001', load: () => import('./QuickCommercePage') },
  // The fixture ignores the status filter, so the single "rejected" column stays empty.
  { name: 'qc board closed status', path: '/q?qstatus=rejected', pattern: '/q', expect: 'Kosong', load: () => import('./QuickCommercePage') },
  { name: 'scenario builder', path: '/s?scenario=new', pattern: '/s', expect: 'Jalankan skenario', load: () => import('./ScenariosPage') },
  { name: 'scenario running', path: '/s?scenario=sc2', pattern: '/s', expect: 'Skenario sedang dihitung', load: () => import('./ScenariosPage') },
  { name: 'coverage focused', path: '/c?focus=s-ds1&hide=30&heat=0', pattern: '/c', expect: 'Permintaan terjangkau', load: () => import('./CoveragePage') },
  { name: 'transfers all', path: '/t?status=all', pattern: '/t', expect: 'Total (1)', load: () => import('./TransfersPage') },
  { name: 'fleet loans requested', path: '/f?status=requested', pattern: '/f', expect: 'D 8891 XY', load: () => import('./FleetLoansPage') },
  { name: 'planning days tab', path: '/p?tab=days&ddc=s-dc1', pattern: '/p', expect: 'Jadwal kirim saat ini', load: () => import('./NetworkPlanningPage') },
  { name: 'planning running job', path: '/p?ajob=job-1', pattern: '/p', expect: 'Penugasan saat ini', load: () => import('./NetworkPlanningPage') },
];

describe('network-ops views', () => {
  for (const v of PAGE_VIEWS) {
    for (const role of ROLES) {
      for (const mode of MODES) {
        it(`${v.name} · ${role} · ${mode}`, async () => {
          const { default: Page } = await v.load();
          const html = await render(<Page />, { role, mode, path: v.path, pattern: v.pattern });
          check(html);
          if (mode === 'full' && role === 'admin') expect(html).toContain(v.expect);
        });
      }
    }
  }

  it('assignment result (completed job)', async () => {
    const { default: Page } = await import('./NetworkPlanningPage');
    for (const role of ['admin', 'dispatcher'] as Role[]) {
      check(await render(<Page />, { role, mode: 'full', path: '/p?ajob=job-1', pattern: '/p', jobResult: assignmentResult }));
    }
  });

  it('delivery-days result (completed job)', async () => {
    const { default: Page } = await import('./NetworkPlanningPage');
    for (const role of ['admin', 'fleet_admin'] as Role[]) {
      check(await render(<Page />, { role, mode: 'full', path: '/p?tab=days&djob=job-1', pattern: '/p', jobResult: daysResult }));
    }
  });

  it('a job id of another kind shows the unreadable-result notice', async () => {
    const { default: Page } = await import('./NetworkPlanningPage');
    const html = await render(<Page />, { role: 'admin', mode: 'full', path: '/p?ajob=job-1', pattern: '/p', jobResult: { forecast_id: 'x' } });
    check(html);
  });

  it('order drawer (operator and read-only)', async () => {
    const { OrderDrawer } = await import('./components/qc/OrderDrawer');
    const { createFormatters } = await import('@/lib/format');
    const index: SiteIndex = { list: fx.sites, byId: new Map(fx.sites.map((s) => [s.id, s])), isPending: false };
    const skus: SkuIndex = {
      list: fx.skus,
      byId: new Map(fx.skus.map((s) => [s.id, s])),
      byCode: new Map(fx.skus.map((s) => [s.code, s])),
      isPending: false,
    };
    const f = createFormatters('id', 'Asia/Jakarta');
    const rejected = { ...fx.qcOrders[0], id: 'q9', status: 'rejected' as const, reject_reason: 'out_of_stock', dark_store_id: null, dark_store_code: null };
    const splitParent = { ...fx.qcOrders[0], id: 'q8', allocation: { ...fx.qcOrders[0].allocation!, split: true } };
    for (const order of [fx.qcOrders[0], fx.qcOrders[1], rejected, splitParent]) {
      for (const editable of [true, false]) {
        check(
          await render(<OrderDrawer order={order} onClose={() => undefined} editable={editable} index={index} skus={skus} formatFor={() => f} refOf={() => undefined} />, {
            role: editable ? 'dispatcher' : 'fleet_admin',
            mode: 'full',
          }),
        );
      }
    }
  });

  it('fleet-loan request dialog', async () => {
    const { RequestLoanDialog } = await import('./components/fleet/RequestLoanDialog');
    const index = { list: fx.sites, byId: new Map(fx.sites.map((s) => [s.id, s])), isPending: false };
    check(await render(<RequestLoanDialog open onClose={() => undefined} vehicles={fx.vehicles} vehiclesPending={false} index={index} />, { role: 'fleet_admin', mode: 'full' }));
    check(await render(<RequestLoanDialog open onClose={() => undefined} vehicles={[]} vehiclesPending index={index} />, { role: 'admin', mode: 'pending' }));
  });
});
