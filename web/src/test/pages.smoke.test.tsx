// @vitest-environment jsdom
//
// Render smoke test for every routed page: the backend is not available in CI, so each page is rendered
// (react-dom/server) with contract-typed fixture data injected into the TanStack Query cache, for every role
// allowed to open it and in three data modes: full fixtures, empty lists, and still loading.
// A test fails on a thrown render error, on any React console.error (missing keys, invalid DOM nesting…)
// and on "undefined" / "NaN" / "null" text leaking into the markup.
import { type ComponentType, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role, User } from '@/api/types';
import { canRead, type Area } from '@/auth/permissions';
import * as fx from './fixtures';

const state = vi.hoisted(() => ({ user: null as User | null }));

// The first render of each page pays the cold module-transform cost.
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
  useAuth: () => ({
    status: 'authenticated',
    user: state.user,
    login: async () => state.user,
    logout: async () => undefined,
    retry: () => undefined,
  }),
  useCurrentUser: () => state.user,
}));

vi.mock('@/context/DepotContext', async () => {
  const f = await import('./fixtures');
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
  return {
    DepotProvider: ({ children }: { children: ReactNode }) => children,
    useDepot: () => value,
    useOptionalDepot: () => value,
  };
});

vi.mock('@/api/WsProvider', () => ({
  WsProvider: ({ children }: { children: ReactNode }) => children,
  useWsStatus: () => ({
    status: 'open',
    manager: { getLastMessageAt: () => Date.now(), getStatus: () => 'open', send: () => false },
  }),
}));

type Mode = 'full' | 'empty' | 'pending';

/** Query key → fixture (keys from src/api/keys.ts). Unknown keys stay pending. */
function resolveFixture(key: readonly unknown[], mode: Mode): unknown {
  if (mode === 'pending') return undefined;
  const empty = mode === 'empty';
  const list = <T,>(x: T[]): T[] => (empty ? [] : x);
  const pg = <T,>(x: T[]) => fx.page(empty ? [] : x);
  const [a, b, c, d] = key as [string, unknown, unknown, unknown];
  switch (a) {
    case 'auth':
      return state.user;
    case 'users':
      return pg(Object.values(fx.users));
    case 'depots':
      return b === 'list' ? [fx.depot] : fx.depot;
    case 'vehicles':
      return b === 'list' ? list(fx.vehicles) : fx.vehicles[0];
    case 'drivers':
      return b === 'list' ? list(fx.drivers) : fx.drivers[0];
    case 'shifts':
      return list(fx.shifts);
    case 'service-types':
      return b === 'history' ? list(fx.serviceTypeHistory) : fx.serviceTypes;
    case 'restriction-zones':
      return list(fx.zones);
    case 'orders':
      if (b === 'list') return pg(fx.orders);
      if (b === 'detail') return fx.orderDetail;
      if (b === 'lookup') return list(fx.orders);
      return undefined;
    case 'geocode':
      return b === 'search' ? fx.geocodeSearch : list([fx.orders[2]]);
    case 'waves':
      return list(fx.waves);
    case 'plans':
      if (b === 'list') return list(fx.plans);
      if (b === 'detail') return fx.plans.find((p) => p.id === c) ?? fx.plans[0];
      if (b === 'compare') return fx.planComparison;
      return undefined;
    case 'routes':
      if (b === 'list') return list(fx.routes);
      if (b === 'detail') return fx.routes.find((r) => r.id === c) ?? fx.routes[0];
      if (b === 'versions') return fx.routeVersions;
      return undefined;
    case 'reopt':
      return b === 'list' ? list(fx.reoptEvents) : fx.reoptEvents[0];
    case 'at-risk':
      return list(fx.atRisk);
    case 'eta':
      return fx.etaModel;
    case 'monitor':
      return b === 'vehicles' ? list(fx.liveVehicles) : fx.kpis;
    case 'alerts':
      return pg(fx.alerts);
    case 'analytics':
      if (b === 'summary') return fx.metricsSummary;
      if (b === 'drivers') return list(fx.driverMetrics);
      if (b === 'routes') return list(fx.routeMetrics);
      if (b === 'replay') return fx.replay;
      if (b === 'eta-accuracy') return fx.etaAccuracy;
      return undefined;
    case 'jobs':
      return fx.job;
    case 'public':
      return b === 'track' ? fx.publicTracking : { version: '1', title: 'Persetujuan', body_markdown: 'Teks' };
    case 'network':
      switch (b) {
        case 'sites':
          return c === 'list' ? list(fx.sites) : fx.sites[0];
        case 'skus':
          return list(fx.skus);
        case 'inventory':
          return c === 'freshness' ? list(fx.freshness) : pg(fx.inventory);
        case 'promotions':
          return list(fx.promotions);
        case 'calendar':
          return list(fx.calendar);
        case 'service-areas':
          return list(fx.serviceAreas);
        case 'assignments':
          return list(fx.assignments);
        case 'delivery-days':
          return list(fx.deliverySchedules);
        case 'forecast':
          return fx.forecast;
        case 'forecast-runs':
          return list(fx.forecastRuns);
        case 'replenishment':
          if (c === 'list') return list(fx.replenishmentPlans);
          if (c === 'detail') return fx.replenishmentDetail;
          if (c === 'lines') return pg(fx.replenishmentLines);
          return undefined;
        case 'qc':
          if (c === 'dark-stores') return list(fx.darkStores);
          if (c === 'orders') return pg(fx.qcOrders);
          if (c === 'riders') return list(fx.riders);
          if (c === 'batches') return list(fx.batches);
          if (c === 'conditions') return fx.qcConditions;
          return undefined;
        case 'transfers':
          return list(fx.transfers);
        case 'scenarios':
          return c === 'list' ? list(fx.scenarios) : (fx.scenarios.find((s) => s.id === d) ?? fx.scenarios[0]);
        case 'coverage':
          return fx.coverage;
        case 'dashboard':
          return fx.networkDashboard;
        case 'fleet-loans':
          return list(fx.fleetLoans);
        case 'procurement':
          if (c === 'kpis') return empty ? fx.procurementKpisEmpty : fx.procurementKpis;
          return c === 'policy' ? fx.policy : undefined;
        case 'notifications':
          return list(fx.staffNotifications);
        case 'stockout-risks':
          if (c === 'list') return pg(fx.stockoutRisks);
          if (c === 'summary') return fx.riskSummary;
          return fx.stockoutRisks[0];
        case 'requests':
          return c === 'list' ? pg(fx.requests) : fx.requests[0];
        case 'seasonality':
          if (c === 'view') return empty ? { ...fx.seasonalityView, items: [] } : fx.seasonalityView;
          if (c === 'scopes') return fx.seasonalityScopes;
          return undefined;
        case 'calendar-events':
          return list(fx.eventWindows);
        case 'prebuild':
          return c === 'list' ? list(fx.prebuildPlans) : fx.prebuildPlans[0];
        case 'supplier-skus':
          return list(fx.supplierSkus);
        case 'purchase-orders':
          return c === 'list' ? list(fx.purchaseOrders) : fx.purchaseOrders[0];
        default:
          return undefined;
      }
    default:
      return undefined;
  }
}

/** QueryClient whose queries start with fixture data (initialData) for known keys. */
function fixtureClient(mode: Mode): QueryClient {
  const cache = new QueryCache();
  const build = cache.build.bind(cache);
  // Inject initialData when a query is first built (useQuery during render).
  cache.build = ((client, options, queryState) => {
    const data = queryState ? undefined : resolveFixture(options.queryKey, mode);
    const opts = data === undefined ? options : { ...options, initialData: data, initialDataUpdatedAt: Date.parse(fx.NOW) };
    return build(client, opts as typeof options, queryState);
  }) as typeof cache.build;
  return new QueryClient({ queryCache: cache, defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
}

interface PageCase {
  name: string;
  pattern: string;
  path: string;
  area: Area | null;
  load: () => Promise<{ default: ComponentType }>;
}

const PAGES: PageCase[] = [
  { name: 'control tower', pattern: '/control-tower', path: '/control-tower?panel=alerts', area: 'monitoring', load: () => import('@/pages/control-tower/ControlTowerPage') },
  { name: 'planning', pattern: '/planning', path: '/planning', area: 'planning', load: () => import('@/pages/planning/PlanningPage') },
  { name: 'planning (live tab)', pattern: '/planning', path: '/planning?tab=live&route=r1', area: 'planning', load: () => import('@/pages/planning/PlanningPage') },
  { name: 'planning (shadow tab)', pattern: '/planning', path: '/planning?tab=shadow', area: 'planning', load: () => import('@/pages/planning/PlanningPage') },
  { name: 'exceptions', pattern: '/exceptions', path: '/exceptions', area: 'planning', load: () => import('@/pages/exceptions/ExceptionsPage') },
  { name: 'exceptions approvals', pattern: '/exceptions', path: '/exceptions?tab=approvals', area: 'planning', load: () => import('@/pages/exceptions/ExceptionsPage') },
  { name: 'exceptions geocode', pattern: '/exceptions', path: '/exceptions?tab=geocode', area: 'planning', load: () => import('@/pages/exceptions/ExceptionsPage') },
  { name: 'exceptions actions', pattern: '/exceptions', path: '/exceptions?tab=actions', area: 'planning', load: () => import('@/pages/exceptions/ExceptionsPage') },
  { name: 'orders', pattern: '/orders', path: '/orders', area: 'orders', load: () => import('@/pages/orders/OrdersPage') },
  { name: 'order create', pattern: '/orders/new', path: '/orders/new', area: 'orders', load: () => import('@/pages/orders/OrderCreatePage') },
  { name: 'order import', pattern: '/orders/import', path: '/orders/import', area: 'orders', load: () => import('@/pages/orders/OrderImportPage') },
  { name: 'order detail', pattern: '/orders/:orderId', path: '/orders/o2', area: 'orders', load: () => import('@/pages/orders/OrderDetailPage') },
  { name: 'customer service', pattern: '/cs', path: '/cs', area: 'ordersNotify', load: () => import('@/pages/cs/CsPage') },
  { name: 'ask ops', pattern: '/ask', path: '/ask', area: 'askOps', load: () => import('@/pages/ask/AskOpsPage') },
  { name: 'depots', pattern: '/master/depots', path: '/master/depots', area: 'masterData', load: () => import('@/pages/master/DepotsPage') },
  { name: 'vehicles', pattern: '/master/vehicles', path: '/master/vehicles', area: 'masterData', load: () => import('@/pages/master/VehiclesPage') },
  { name: 'drivers', pattern: '/master/drivers', path: '/master/drivers', area: 'masterData', load: () => import('@/pages/master/DriversPage') },
  { name: 'shifts', pattern: '/master/shifts', path: '/master/shifts', area: 'masterData', load: () => import('@/pages/master/ShiftsPage') },
  { name: 'service types', pattern: '/master/service-types', path: '/master/service-types', area: 'serviceTypes', load: () => import('@/pages/master/ServiceTypesPage') },
  { name: 'zones', pattern: '/master/zones', path: '/master/zones', area: 'masterData', load: () => import('@/pages/master/ZonesPage') },
  { name: 'users', pattern: '/master/users', path: '/master/users', area: 'users', load: () => import('@/pages/master/UsersPage') },
  { name: 'analytics', pattern: '/analytics', path: '/analytics', area: 'analytics', load: () => import('@/pages/analytics/AnalyticsPage') },
  { name: 'replay', pattern: '/analytics/replay/:routeId', path: '/analytics/replay/r1', area: 'analytics', load: () => import('@/pages/analytics/ReplayPage') },
  { name: 'network dashboard', pattern: '/network', path: '/network', area: 'network', load: () => import('@/pages/network/NetworkDashboardPage') },
  { name: 'sites', pattern: '/network/sites', path: '/network/sites?site=s-dc1', area: 'network', load: () => import('@/pages/network/SitesPage') },
  { name: 'skus', pattern: '/network/skus', path: '/network/skus', area: 'network', load: () => import('@/pages/network/SkusPage') },
  { name: 'inventory', pattern: '/network/inventory', path: '/network/inventory', area: 'network', load: () => import('@/pages/network/InventoryPage') },
  { name: 'service areas', pattern: '/network/service-areas', path: '/network/service-areas', area: 'network', load: () => import('@/pages/network/ServiceAreasPage') },
  { name: 'replenishment', pattern: '/network/replenishment', path: '/network/replenishment', area: 'network', load: () => import('@/pages/network/ReplenishmentPage') },
  { name: 'replenishment detail', pattern: '/network/replenishment/:planId', path: '/network/replenishment/rp1', area: 'network', load: () => import('@/pages/network/ReplenishmentDetailPage') },
  { name: 'forecasts', pattern: '/network/forecasts', path: '/network/forecasts', area: 'network', load: () => import('@/pages/network/ForecastsPage') },
  { name: 'network planning', pattern: '/network/planning', path: '/network/planning', area: 'network', load: () => import('@/pages/network-ops/NetworkPlanningPage') },
  { name: 'quick commerce', pattern: '/network/quick-commerce', path: '/network/quick-commerce', area: 'network', load: () => import('@/pages/network-ops/QuickCommercePage') },
  { name: 'transfers', pattern: '/network/transfers', path: '/network/transfers', area: 'network', load: () => import('@/pages/network-ops/TransfersPage') },
  { name: 'scenarios', pattern: '/network/scenarios', path: '/network/scenarios', area: 'network', load: () => import('@/pages/network-ops/ScenariosPage') },
  { name: 'coverage', pattern: '/network/coverage', path: '/network/coverage', area: 'network', load: () => import('@/pages/network-ops/CoveragePage') },
  { name: 'fleet loans', pattern: '/network/fleet-loans', path: '/network/fleet-loans', area: 'network', load: () => import('@/pages/network-ops/FleetLoansPage') },
  { name: 'stock-out risk', pattern: '/network/stock-risk', path: '/network/stock-risk', area: 'network', load: () => import('@/pages/procurement/StockRiskPage') },
  { name: 'stock-out risk (all, resolved)', pattern: '/network/stock-risk', path: '/network/stock-risk?severity=all&resolved=1&stale=1', area: 'network', load: () => import('@/pages/procurement/StockRiskPage') },
  { name: 'stock-out risk (performance)', pattern: '/network/stock-risk', path: '/network/stock-risk?tab=performance&weeks=13', area: 'network', load: () => import('@/pages/procurement/StockRiskPage') },
  { name: 'emergency requests', pattern: '/network/requests', path: '/network/requests', area: 'network', load: () => import('@/pages/procurement/RequestsPage') },
  { name: 'emergency requests (all)', pattern: '/network/requests', path: '/network/requests?status=all', area: 'network', load: () => import('@/pages/procurement/RequestsPage') },
  { name: 'purchase orders', pattern: '/network/purchase-orders', path: '/network/purchase-orders', area: 'network', load: () => import('@/pages/procurement/PurchaseOrdersPage') },
  { name: 'purchase orders (suppliers)', pattern: '/network/purchase-orders', path: '/network/purchase-orders?tab=suppliers', area: 'network', load: () => import('@/pages/procurement/PurchaseOrdersPage') },
  { name: 'seasonality', pattern: '/network/seasonality', path: '/network/seasonality', area: 'network', load: () => import('@/pages/procurement/SeasonalityPage') },
  { name: 'seasonality (nataru)', pattern: '/network/seasonality', path: '/network/seasonality?event=nataru&category=Susu', area: 'network', load: () => import('@/pages/procurement/SeasonalityPage') },
  { name: 'seasonality (calendar)', pattern: '/network/seasonality', path: '/network/seasonality?tab=calendar', area: 'network', load: () => import('@/pages/procurement/SeasonalityPage') },
  { name: 'network planning (sourcing tab)', pattern: '/network/planning', path: '/network/planning?tab=sourcing', area: 'network', load: () => import('@/pages/network-ops/NetworkPlanningPage') },
  { name: 'network planning (prebuild tab)', pattern: '/network/planning', path: '/network/planning?tab=prebuild', area: 'network', load: () => import('@/pages/network-ops/NetworkPlanningPage') },
  // Tabs / views reachable through the URL
  { name: 'control tower (vehicles panel)', pattern: '/control-tower', path: '/control-tower', area: 'monitoring', load: () => import('@/pages/control-tower/ControlTowerPage') },
  { name: 'control tower (workload panel)', pattern: '/control-tower', path: '/control-tower?panel=workload', area: 'monitoring', load: () => import('@/pages/control-tower/ControlTowerPage') },
  ...(['drivers', 'routes', 'eta', 'weekly', 'whatif'] as const).map(
    (tab): PageCase => ({ name: `analytics (${tab} tab)`, pattern: '/analytics', path: `/analytics?tab=${tab}`, area: 'analytics', load: () => import('@/pages/analytics/AnalyticsPage') }),
  ),
  { name: 'network planning (days tab)', pattern: '/network/planning', path: '/network/planning?tab=days', area: 'network', load: () => import('@/pages/network-ops/NetworkPlanningPage') },
  ...(['map', 'riders'] as const).map(
    (tab): PageCase => ({ name: `quick commerce (${tab} tab)`, pattern: '/network/quick-commerce', path: `/network/quick-commerce?tab=${tab}&site=s-ds1`, area: 'network', load: () => import('@/pages/network-ops/QuickCommercePage') }),
  ),
  ...(['docks', 'lines', 'unserved'] as const).map(
    (tab): PageCase => ({ name: `replenishment detail (${tab} tab)`, pattern: '/network/replenishment/:planId', path: `/network/replenishment/rp1?tab=${tab}`, area: 'network', load: () => import('@/pages/network/ReplenishmentDetailPage') }),
  ),
  { name: 'transfers (all)', pattern: '/network/transfers', path: '/network/transfers?status=all', area: 'network', load: () => import('@/pages/network-ops/TransfersPage') },
  { name: 'fleet loans (requested)', pattern: '/network/fleet-loans', path: '/network/fleet-loans?status=requested', area: 'network', load: () => import('@/pages/network-ops/FleetLoansPage') },
  { name: 'public tracking', pattern: '/track/:token', path: '/track/LG8M3P', area: null, load: () => import('@/pages/track/TrackingPage') },
  { name: 'login', pattern: '/login', path: '/login?next=%2Forders', area: null, load: () => import('@/pages/LoginPage') },
];

const STAFF_ROLES: Role[] = ['admin', 'ops_manager', 'dispatcher', 'cs', 'fleet_admin'];
const MODES: Mode[] = ['full', 'empty', 'pending'];

async function render(c: PageCase, role: Role, mode: Mode): Promise<string> {
  const [{ default: Page }, { I18nProvider }, { ConfirmProvider }] = await Promise.all([
    c.load(),
    import('@/i18n/I18nProvider'),
    import('@/components/ui/ConfirmDialog'),
  ]);
  state.user = fx.users[role];
  const qc = fixtureClient(mode);
  return renderToString(
    <I18nProvider>
      <QueryClientProvider client={qc}>
        <ConfirmProvider>
          <MemoryRouter initialEntries={[c.path]}>
            <Routes>
              <Route path={c.pattern} element={<Page />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

let consoleErrors: string[] = [];

beforeEach(() => {
  consoleErrors = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const msg = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
    // Server-rendering artefact (React Router / dnd-kit use layout effects): not an app bug.
    if (msg.includes('useLayoutEffect does nothing on the server')) return;
    consoleErrors.push(msg.slice(0, 400));
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  // Nothing may hit the network while rendering.
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LEAK = />[^<]*\b(undefined|NaN|null)\b[^<]*</;

describe('page render smoke test', () => {
  for (const c of PAGES) {
    const roles = c.area ? STAFF_ROLES.filter((r) => canRead(r, c.area as Area)) : (['admin'] as Role[]);
    for (const role of roles) {
      for (const mode of MODES) {
        it(`${c.name} · ${role} · ${mode}`, async () => {
          const html = await render(c, role, mode);
          expect(html.length).toBeGreaterThan(100);
          expect(html).not.toMatch(LEAK);
          expect(consoleErrors).toEqual([]);
        });
      }
    }
  }
});

describe('app shell smoke test', () => {
  for (const role of STAFF_ROLES) {
    it(`sidebar + top bar render for ${role}`, async () => {
      const [{ AppShell }, { I18nProvider }, { ConfirmProvider }] = await Promise.all([
        import('@/components/layout/AppShell'),
        import('@/i18n/I18nProvider'),
        import('@/components/ui/ConfirmDialog'),
      ]);
      state.user = fx.users[role];
      const html = renderToString(
        <I18nProvider>
          <QueryClientProvider client={fixtureClient('full')}>
            <ConfirmProvider>
              <MemoryRouter initialEntries={['/control-tower']}>
                <Routes>
                  <Route path="/" element={<AppShell />}>
                    <Route path="control-tower" element={<div>content</div>} />
                  </Route>
                </Routes>
              </MemoryRouter>
            </ConfirmProvider>
          </QueryClientProvider>
        </I18nProvider>,
      );
      expect(html).toContain('content');
      expect(html).not.toMatch(LEAK);
      expect(consoleErrors).toEqual([]);
    });
  }
});
