// @vitest-environment jsdom
// Interaction flows of the planning page (effects running, requests captured): request bodies of the
// planning mutations, ?route= focus handling and the main states. Drag & drop maths is covered by
// logic/dnd.test.ts (jsdom has no layout for pointer / keyboard drags).
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Plan, User } from '@/api/types';
import * as fx from '@/test/fixtures';

const state = vi.hoisted(() => ({ user: null as User | null, overrides: new Map<string, unknown>() }));
vi.setConfig({ testTimeout: 60_000 });

vi.mock('maplibre-gl', () => {
  class Stub {
    touchZoomRotate = { disableRotation() {} };
    addControl() {
      return this;
    }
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
vi.mock('pmtiles', () => ({ Protocol: class {} }));
vi.mock('@/auth/AuthProvider', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ status: 'authenticated', user: state.user }),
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
vi.mock('@/api/WsProvider', () => ({
  WsProvider: ({ children }: { children: ReactNode }) => children,
  useWsStatus: () => ({ status: 'open' }),
}));

/** Query key → fixture; `state.overrides` wins (keys like "plans:detail:p1" or "waves:list"). */
function fixtureFor(key: readonly unknown[]): unknown {
  const [a, b, c] = key as [string, unknown, unknown];
  const exact = [a, b, c].filter((x) => typeof x === 'string').join(':');
  if (state.overrides.has(exact)) return state.overrides.get(exact);
  if (state.overrides.has(`${a}:${String(b)}`)) return state.overrides.get(`${a}:${String(b)}`);
  switch (a) {
    case 'waves':
      return fx.waves;
    case 'plans':
      if (b === 'list') return fx.plans;
      if (b === 'detail') return fx.plans.find((p) => p.id === c) ?? fx.plans[0];
      return b === 'compare' ? fx.planComparison : undefined;
    case 'routes':
      if (b === 'list') return fx.routes;
      return b === 'detail' ? (fx.routes.find((r) => r.id === c) ?? fx.routes[0]) : undefined;
    case 'shifts':
      return fx.shifts;
    case 'service-types':
      return fx.serviceTypes;
    default:
      return undefined;
  }
}

let queryClient: QueryClient;
function makeClient(): QueryClient {
  const cache = new QueryCache();
  const build = cache.build.bind(cache);
  cache.build = ((cl, options, qs) => {
    const data = qs ? undefined : fixtureFor(options.queryKey);
    const opts = data === undefined ? options : { ...options, initialData: data, initialDataUpdatedAt: Date.now() };
    return build(cl, opts as typeof options, qs);
  }) as typeof cache.build;
  queryClient = new QueryClient({ queryCache: cache, defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  return queryClient;
}

interface Call {
  url: string;
  method: string;
  body: unknown;
}
let calls: Call[] = [];
let errors: string[] = [];
let root: Root | null = null;
let container: HTMLDivElement;

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location">{loc.pathname + loc.search}</output>;
}

const settle = () => new Promise((r) => setTimeout(r, 20));

async function render(path: string) {
  const [{ default: PlanningPage }, { I18nProvider }, { ConfirmProvider }] = await Promise.all([
    import('./PlanningPage'),
    import('@/i18n/I18nProvider'),
    import('@/components/ui/ConfirmDialog'),
  ]);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <I18nProvider>
        <QueryClientProvider client={makeClient()}>
          <ConfirmProvider>
            <MemoryRouter initialEntries={[path]}>
              <LocationProbe />
              <Routes>
                <Route path="/planning" element={<PlanningPage />} />
              </Routes>
            </MemoryRouter>
          </ConfirmProvider>
        </QueryClientProvider>
      </I18nProvider>,
    );
  });
  await act(settle);
}

const text = () => container.textContent ?? '';
const location = () => container.querySelector('[data-testid="location"]')?.textContent ?? '';
const posts = () => calls.filter((c) => c.method === 'POST');

/** Last button (dialog footers render after the page) whose text or aria-label matches. */
function button(label: string | RegExp): HTMLButtonElement {
  const all = [...document.querySelectorAll('button')].filter((b) => {
    const name = b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '';
    return typeof label === 'string' ? name === label || b.textContent?.trim() === label : label.test(name);
  });
  if (all.length === 0) throw new Error(`button not found: ${String(label)}`);
  return all[all.length - 1];
}

async function click(el: Element) {
  await act(async () => {
    (el as HTMLElement).click();
    await settle();
  });
}

function dialogInputs(selector: string): HTMLInputElement[] {
  return [...document.querySelectorAll(`dialog[open] ${selector}`)] as HTMLInputElement[];
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no modal dialog / scrolling implementation.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  Element.prototype.scrollIntoView = () => undefined;
  calls = [];
  errors = [];
  state.user = fx.users.dispatcher;
  state.overrides.clear();
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' ').slice(0, 300));
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  // Capture requests; responses never arrive (mutations stay pending).
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const raw = init?.body;
    calls.push({ url, method: init?.method ?? 'GET', body: typeof raw === 'string' ? JSON.parse(raw) : raw });
    return new Promise(() => undefined);
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(errors).toEqual([]);
});

const draftPlan = (): Plan => ({
  ...fx.plans[0],
  routes: fx.routes.map((r) => ({
    ...r,
    status: 'draft',
    locked: r.id === 'r2',
    stops: r.stops.map((s) => ({ ...s, status: 'pending', frozen: false, actual_arrival: null })),
  })),
});

describe('plan tab', () => {
  it('plans the wave with the PlanParams defaults (POST /plans)', async () => {
    await render('/planning');
    expect(text()).toContain('Budi Santoso');
    expect(text()).toContain('27,7 km');
    await click(button('Rencanakan ulang'));
    await click(button('Mulai perencanaan'));
    expect(posts()).toHaveLength(1);
    expect(posts()[0].url).toBe('/api/v1/plans');
    expect(posts()[0].body).toEqual({
      depot_id: 'd1',
      date: fx.DATE,
      wave_id: 'w1',
      params: {
        time_limit_s: 30,
        balance_workload: true,
        max_stops_per_route: null,
        use_territories: false,
        respect_restrictions: true,
        consolidate_same_address: true,
        solver: 'ortools',
      },
    });
  });

  it('sends a driver subset for a wave without plan', async () => {
    await render('/planning?wave=w2');
    expect(text()).toContain('Wave Siang belum direncanakan');
    await click(button('Rencanakan wave'));
    await click(dialogInputs('input[type="radio"]')[1]);
    await click(dialogInputs('li input[type="checkbox"]')[0]);
    await click(button('Mulai perencanaan'));
    expect(posts()[0].body).toMatchObject({ wave_id: 'w2', driver_ids: ['drv2'] });
  });

  it('publishes after confirmation and lists unassigned orders', async () => {
    await render('/planning');
    await click(button('Tidak terplot (1)'));
    expect(text()).toContain('ORD-1009');
    await click(button('Terbitkan rencana'));
    expect(text()).toContain('Terbitkan rencana ke pengemudi?');
    await click(button('Terbitkan rencana'));
    expect(posts().map((c) => c.url)).toEqual(['/api/v1/plans/p1/publish']);
  });

  it('locks a draft stop and re-optimises picked unlocked routes', async () => {
    state.overrides.set('plans:detail:p1', draftPlan());
    await render('/planning');
    await click(button('Kunci stop ORD-1002'));
    expect(posts()[0]).toMatchObject({ url: '/api/v1/route-stops/s2/lock', body: { locked: true } });
    await click(button('Optimalkan ulang'));
    await click(dialogInputs('input[type="radio"]')[1]);
    const candidates = dialogInputs('input[type="checkbox"]');
    expect(candidates).toHaveLength(1); // r2 is locked
    await click(candidates[0]);
    await click(button('Optimalkan ulang'));
    expect(posts()[1]).toMatchObject({ url: '/api/v1/plans/p1/reoptimize', body: { time_limit_s: 30, route_ids: ['r1'] } });
  });

  it('shows solver progress and announces completion', async () => {
    state.overrides.set('plans:detail:p1', { ...fx.plans[0], status: 'running', progress: 0.45, routes: [], metrics: null, unassigned: [], warnings: [] });
    await render('/planning');
    expect(text()).toContain('Menyusun rute: 45%');
    const { toast } = await import('@/components/ui/toast');
    await act(async () => {
      queryClient.setQueryData(['plans', 'detail', 'p1'], fx.plans[0]);
      await settle();
    });
    expect(toast.getAll().map((x) => x.message)).toContain('Rencana siap: 2 rute, 1 order tidak terplot');
  });

  it('drops a plan of another date named in the URL (top-bar date changed)', async () => {
    state.overrides.set('plans:detail:old', { ...fx.plans[0], id: 'old', date: '2026-10-04' });
    await render('/planning?wave=w1&plan=old');
    expect(location()).toBe('/planning');
    expect(text()).toContain('Budi Santoso'); // default plan of the default wave
  });

  it('shows the error of a failed plan', async () => {
    state.overrides.set('plans:detail:p1', { ...fx.plans[0], status: 'failed', routes: [], metrics: null, error: 'solver error: no vehicles' });
    await render('/planning');
    expect(text()).toContain('Perencanaan gagal');
    expect(text()).toContain('solver error: no vehicles');
  });

  it('creates a wave when the depot has none (POST /waves)', async () => {
    state.overrides.set('waves:list', []);
    await render('/planning');
    expect(text()).toContain('Belum ada wave');
    await click(button('Buat wave'));
    const setValue = (el: HTMLInputElement, v: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const [name, cutoff, start] = dialogInputs('input');
    await act(async () => {
      setValue(name, 'Malam');
      setValue(cutoff, '17:00');
      setValue(start, '18:00');
    });
    await click(button('Buat wave'));
    expect(posts()[0]).toMatchObject({
      url: '/api/v1/waves',
      body: { depot_id: 'd1', date: fx.DATE, name: 'Malam', cutoff_time: '17:00', start_time: '18:00' },
    });
  });
});

describe('live tab and route links', () => {
  it('focuses ?route= on the live tab, then consumes it', async () => {
    await render('/planning?tab=live&route=r1');
    expect(location()).toBe('/planning?tab=live');
    const header = [...document.querySelectorAll('button[aria-pressed]')].find((b) => b.textContent?.includes('Budi Santoso'));
    expect(header?.getAttribute('aria-pressed')).toBe('true');
  });

  it('opens the live tab for a bare /planning?route= link to a live route', async () => {
    await render('/planning?route=r2');
    expect(location()).toBe('/planning?tab=live');
  });

  it('locks a live route', async () => {
    await render('/planning?tab=live');
    await click(button('Kunci rute Budi Santoso'));
    expect(posts()[0]).toMatchObject({ url: '/api/v1/routes/r1/lock', body: { locked: true } });
  });

  it('re-optimises unlocked live routes only (POST /routes/reoptimize)', async () => {
    await render('/planning?tab=live');
    await click(button('Optimalkan ulang rute live'));
    await click(button('Hitung usulan'));
    expect(posts()[0]).toMatchObject({ url: '/api/v1/routes/reoptimize', body: { depot_id: 'd1', date: fx.DATE, route_ids: ['r1'] } });
  });

  it('opens the map preview', async () => {
    await render('/planning?tab=live');
    await click(button('Peta'));
    expect(document.querySelector('[role="region"][aria-label="Peta rute rencana"]')).not.toBeNull();
  });
});

describe('shadow tab', () => {
  it('compares optimizer (A) and manual (B) plans', async () => {
    await render('/planning?tab=shadow');
    expect(text()).toContain('Selisih (A − B)');
    expect(text()).toContain('−5,4 km');
  });

  it('uploads a manual plan as multipart (POST /plans/import-manual)', async () => {
    await render('/planning?tab=shadow');
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['external_ref,driver_employee_code,sequence\nORD-1001,KR-001,1\n'], 'manual.csv', { type: 'text/csv' });
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click(button('Unggah rencana manual'));
    const post = posts()[0];
    expect(post.url).toBe('/api/v1/plans/import-manual');
    expect(post.body).toBeInstanceOf(FormData);
    expect([...(post.body as FormData).keys()]).toEqual(['file', 'depot_id', 'date']);
  });
});
