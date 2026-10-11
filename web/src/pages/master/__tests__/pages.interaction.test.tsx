// @vitest-environment jsdom
//
// Client-side interaction tests of the master-data pages: the real pages render (effects, events,
// mutations) against a stubbed fetch, and each flow asserts the exact request it sends.
import { act, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RestrictionZone, ServiceType, Shift, User } from '@/api/types';
import * as fx from '@/test/fixtures';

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

const auth = vi.hoisted(() => ({ role: 'admin' as 'admin' | 'ops_manager' | 'dispatcher' | 'fleet_admin' | 'cs' }));

vi.mock('@/auth/AuthProvider', async () => {
  const f = await import('@/test/fixtures');
  return {
    AuthProvider: ({ children }: { children: ReactNode }) => children,
    useAuth: () => ({ status: 'authenticated', user: f.users[auth.role] }),
    useCurrentUser: () => f.users[auth.role],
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

// ---- fake backend ------------------------------------------------------------------------------------

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

let calls: Call[] = [];
let consoleErrors: string[] = [];
let container: HTMLDivElement;
let root: Root;
/** Optional per-test override: return a Response to short-circuit the default fake. */
let override: ((c: Call) => Response | null) | null = null;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}
const noContent = () => new Response(null, { status: 204 });
const notFound = () => json({ error: { code: 'not_found', message: 'not found' } }, 404);

async function fakeFetch(input: string, init?: RequestInit): Promise<Response> {
  const method = init?.method ?? 'GET';
  const url = new URL(input, 'http://localhost');
  const path = url.pathname.replace(/^\/api\/v1/, '');
  const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  const call = { method, path, query: url.searchParams, body };
  calls.push(call);
  const o = override?.(call);
  if (o) return o;
  const seg = path.split('/');
  if (method === 'GET') {
    if (path === '/depots') return json([fx.depot]);
    if (path === '/vehicles') return json(fx.vehicles);
    if (path === '/drivers') return json(fx.drivers);
    if (path === '/shifts') return json(fx.shifts);
    if (path === '/service-types') return json(fx.serviceTypes);
    if (seg[1] === 'service-types' && seg[3] === 'history') return json(fx.serviceTypeHistory);
    if (path === '/restriction-zones') return json(fx.zones);
    if (path === '/users') return json(fx.page(Object.values(fx.users)));
    if (path === '/network/sites') return json(fx.sites);
    return notFound();
  }
  const b = (body ?? {}) as Record<string, unknown>;
  if (method === 'DELETE') return noContent();
  if (seg[1] === 'shifts') {
    if (path === '/shifts/bulk') {
      const created: Shift[] = [{ ...fx.shifts[0], id: 'sh-new-1' }];
      return json({ created, skipped: [{ driver_id: 'drv2', date: '2026-10-06', reason: 'overlapping shift' }] });
    }
    if (method === 'POST') return json({ ...fx.shifts[0], id: 'sh-new', ...b }, 201);
    const sh = fx.shifts.find((s) => s.id === seg[2]) ?? fx.shifts[0];
    return json({ ...sh, ...b });
  }
  if (seg[1] === 'service-types') {
    if (method === 'POST') return json({ ...(b as unknown as ServiceType), name: String(b.name_id), version: 1, updated_at: fx.NOW, updated_by: 'admin@demo.local' }, 201);
    const st = fx.serviceTypes.find((s) => s.code === seg[2]) ?? fx.serviceTypes[0];
    return json({ ...st, ...b, version: st.version + 1 });
  }
  if (seg[1] === 'restriction-zones') {
    if (method === 'POST') return json({ ...(b as unknown as RestrictionZone), id: 'z-new' }, 201);
    const z = fx.zones.find((x) => x.id === seg[2]) ?? fx.zones[0];
    return json({ ...z, ...b });
  }
  if (seg[1] === 'users') {
    if (method === 'POST') return json({ ...(b as unknown as User), id: 'u-new', driver_id: null, is_active: true, created_at: fx.NOW }, 201);
    const u = Object.values(fx.users).find((x) => x.id === seg[2]) ?? fx.users.dispatcher;
    return json({ ...u, ...b });
  }
  if (seg[1] === 'depots') return json({ ...fx.depot, ...b });
  if (seg[1] === 'vehicles') return json({ ...fx.vehicles[0], ...b, id: 'v-new' }, 201);
  if (seg[1] === 'drivers') return json({ ...fx.drivers[0], ...b, id: 'drv-new', user_id: b.create_login ? 'u-x' : null }, 201);
  return notFound();
}

// ---- DOM helpers ---------------------------------------------------------------------------------------

async function flush(ms = 0) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function waitFor(check: () => boolean, label: string, timeoutMs = 15_000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      const requests = calls.map((c) => `${c.method} ${c.path}?${c.query.toString()} ${JSON.stringify(c.body ?? '')}`).join('\n');
      throw new Error(`timed out waiting for: ${label}\nrequests:\n${requests}\ntext: ${container.textContent?.slice(0, 2500)}`);
    }
    await flush(10);
  }
}

function all<T extends Element = HTMLElement>(selector: string, scope: ParentNode = container): T[] {
  return [...scope.querySelectorAll<T>(selector)];
}

function byText<T extends HTMLElement = HTMLElement>(selector: string, text: string, scope: ParentNode = container): T | undefined {
  return all<T>(selector, scope).find((el) => el.textContent?.trim() === text);
}

function byLabel<T extends HTMLElement = HTMLElement>(label: string, scope: ParentNode = container): T | undefined {
  return all<T>(`[aria-label="${label}"]`, scope)[0];
}

/** Control of a <Field>/<label for> whose visible label starts with `text` (required "*" / "(opsional)" ignored). */
function control<T extends HTMLElement = HTMLInputElement>(text: string, scope: ParentNode = container): T | undefined {
  const label = all<HTMLLabelElement>('label', scope).find((l) => {
    const s = l.textContent?.trim() ?? '';
    return s === text || s === `${text}*` || s.startsWith(`${text}(`);
  });
  return label?.htmlFor ? ((document.getElementById(label.htmlFor) as T | null) ?? undefined) : undefined;
}

const dialog = () => container.ownerDocument.querySelector<HTMLElement>('dialog[open]') ?? undefined;
/** The topmost open dialog (confirm dialogs open on top of drawers). */
const topDialog = () => {
  const open = all<HTMLElement>('dialog[open]', container.ownerDocument);
  return open[open.length - 1];
};

async function click(el: Element | undefined | null, label: string) {
  if (!el) throw new Error(`element not found: ${label}\ntext: ${container.textContent?.slice(0, 1500)}`);
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush();
}

async function type(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | undefined, value: string, label: string) {
  if (!el) throw new Error(`field not found: ${label}\ntext: ${container.textContent?.slice(0, 1500)}`);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  await act(async () => {
    setter?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

/** Text content with non-breaking spaces (Intl currency output) normalized. */
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\u00a0/g, ' ');

const requests = (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path);

async function renderPage(load: () => Promise<{ default: ComponentType }>, pattern: string, entry: string) {
  const [{ default: Page }, { I18nProvider }, { ConfirmProvider }] = await Promise.all([
    load(),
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
                <Route path={pattern} element={<Page />} />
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
  consoleErrors = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    consoleErrors.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ').slice(0, 600));
  });
  override = null;
  auth.role = 'admin';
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
  vi.restoreAllMocks();
  // React warnings (keys, nesting, act, controlled inputs) fail the flow that caused them.
  expect(consoleErrors).toEqual([]);
});

// ---- shifts ------------------------------------------------------------------------------------------

const loadShifts = () => import('../ShiftsPage');

describe('shifts page', () => {
  it('lists the shifts of the depot and date and creates a shift with the driver default vehicle', async () => {
    await renderPage(loadShifts, '/master/shifts', '/master/shifts');
    await waitFor(() => !!container.textContent?.includes('Siti Aminah'), 'shift rows');
    expect(calls.some((c) => c.path === '/shifts' && c.query.get('depot_id') === 'd1' && c.query.get('date') === fx.DATE)).toBe(true);
    // depot time zone: 00:00Z–09:00Z = 07:00–16:00 WIB
    expect(container.textContent).toContain('07:00–16:00');

    await click(byText('button', 'Tambah shift'), 'add shift');
    await waitFor(() => !!dialog(), 'shift dialog');
    const d = dialog()!;
    await waitFor(() => (control<HTMLSelectElement>('Pengemudi', d)?.options.length ?? 0) > 1, 'driver options');
    await type(control<HTMLSelectElement>('Pengemudi', d), 'drv2', 'driver');
    expect(control<HTMLInputElement>('Mulai', d)?.value).toBe('06:00');
    // Siti works at most 8 hours → suggested end follows her max working hours
    expect(control<HTMLInputElement>('Selesai', d)?.value).toBe('14:00');
    await type(control<HTMLInputElement>('Mulai', d), '22:00', 'start time');
    await type(control<HTMLInputElement>('Selesai', d), '05:00', 'end time');
    expect(d.textContent).toContain('Melewati tengah malam');
    await click(byText('button', 'Buat shift', d), 'create');
    await waitFor(() => requests('POST', '/shifts').length === 1, 'create request');
    expect(requests('POST', '/shifts')[0].body).toEqual({ driver_id: 'drv2', vehicle_id: 'v2', date: fx.DATE, start_time: '22:00', end_time: '05:00' });
    await waitFor(() => !dialog(), 'dialog closed');
  });

  it('edits only the changed fields of a shift (date and vehicle)', async () => {
    await renderPage(loadShifts, '/master/shifts', '/master/shifts');
    await waitFor(() => !!byLabel('Ubah shift Siti Aminah'), 'edit action');
    await click(byLabel('Ubah shift Siti Aminah'), 'edit');
    await waitFor(() => !!dialog(), 'edit dialog');
    const d = dialog()!;
    await waitFor(() => (control<HTMLSelectElement>('Kendaraan', d)?.options.length ?? 0) > 1, 'vehicle options');
    await type(control<HTMLInputElement>('Tanggal', d), '2026-10-06', 'date');
    await type(control<HTMLSelectElement>('Kendaraan', d), 'v1', 'vehicle');
    await click(byText('button', 'Simpan perubahan', d), 'save');
    await waitFor(() => requests('PATCH', '/shifts/sh2').length === 1, 'patch request');
    expect(requests('PATCH', '/shifts/sh2')[0].body).toEqual({ date: '2026-10-06', vehicle_id: 'v1' });
  });

  it('removes a scheduled shift after confirmation but not a running one', async () => {
    await renderPage(loadShifts, '/master/shifts', '/master/shifts');
    await waitFor(() => !!byLabel('Hapus shift Siti Aminah'), 'delete action');
    // Budi's shift is on duty: no delete action
    expect(byLabel('Hapus shift Budi Santoso')).toBeUndefined();
    await click(byLabel('Hapus shift Siti Aminah'), 'delete');
    await waitFor(() => !!byText('button', 'Hapus shift', topDialog()), 'confirm');
    await click(byText('button', 'Hapus shift', topDialog()), 'confirm delete');
    await waitFor(() => requests('DELETE', '/shifts/sh2').length === 1, 'delete request');
  });

  it('creates shifts in bulk and lists the skipped combinations', async () => {
    await renderPage(loadShifts, '/master/shifts', '/master/shifts');
    await waitFor(() => !!container.textContent?.includes('Siti Aminah'), 'rows');
    await click(byText('button', 'Buat shift massal'), 'open bulk');
    await waitFor(() => !!dialog()?.textContent?.includes('Budi Santoso'), 'bulk dialog drivers');
    const d = dialog()!;
    const pick = (name: string) => document.getElementById(all<HTMLLabelElement>('label', d).find((l) => l.textContent?.includes(name))?.htmlFor ?? '');
    await click(pick('Budi Santoso'), 'pick Budi');
    await click(pick('Siti Aminah'), 'pick Siti');
    expect(d.textContent).toContain('2 dari 2 pengemudi dipilih');
    await type(control<HTMLInputElement>('Sampai', d), '2026-10-09', 'to date');
    expect(d.textContent).toContain('5 tanggal');
    expect(d.textContent).toContain('2 pengemudi × 5 tanggal = 10 shift');
    // Siti takes Budi's default vehicle → double-booking warning
    await type(byLabel<HTMLSelectElement>('Kendaraan untuk Siti Aminah', d), 'v1', 'Siti vehicle');
    expect(d.textContent).toContain('Kendaraan ini dipilih untuk 2 pengemudi');
    await click(byText('button', 'Buat 10 shift', d), 'submit');
    await waitFor(() => requests('POST', '/shifts/bulk').length === 1, 'bulk request');
    expect(requests('POST', '/shifts/bulk')[0].body).toEqual({
      driver_ids: ['drv1', 'drv2'],
      dates: ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'],
      start_time: '06:00',
      end_time: '15:00',
      vehicle_by_driver: { drv2: 'v1' },
    });
    await waitFor(() => !!dialog()?.textContent?.includes('1 shift dibuat'), 'result');
    expect(dialog()?.textContent).toContain('overlapping shift');
    expect(dialog()?.textContent).toContain('Siti Aminah');
  });

  it('lets dispatchers edit shifts (contract roles table)', async () => {
    auth.role = 'dispatcher';
    await renderPage(loadShifts, '/master/shifts', '/master/shifts');
    await waitFor(() => !!container.textContent?.includes('Siti Aminah'), 'rows');
    expect(container.textContent).not.toContain('Hanya baca');
    expect(byText('button', 'Tambah shift')).toBeDefined();
  });

  it('is read-only for ops managers', async () => {
    auth.role = 'ops_manager';
    await renderPage(loadShifts, '/master/shifts', '/master/shifts');
    await waitFor(() => !!container.textContent?.includes('Siti Aminah'), 'rows');
    expect(container.textContent).toContain('Hanya baca');
    expect(byText('button', 'Tambah shift')).toBeUndefined();
    expect(byLabel('Hapus shift Siti Aminah')).toBeUndefined();
  });
});

// ---- service types -------------------------------------------------------------------------------------

const loadSla = () => import('../ServiceTypesPage');

describe('service types page', () => {
  it('edits a row inline and PATCHes only the changed fields', async () => {
    await renderPage(loadSla, '/master/service-types', '/master/service-types');
    await waitFor(() => !!byLabel('Ubah Express'), 'edit action');
    await click(byLabel('Ubah Express'), 'edit express');
    await type(byLabel<HTMLInputElement>('Penalti terlambat per menit Express'), '2000', 'penalty');
    expect(container.textContent).toContain('Belum disimpan');
    expect(container.textContent).toContain('1 baris belum disimpan');
    await type(byLabel<HTMLSelectElement>('Aturan tenggat Express'), 'within_hours', 'deadline kind');
    await type(byLabel<HTMLInputElement>('Jumlah jam tenggat Express'), '6', 'hours');
    await click(byText('button', 'Simpan'), 'save');
    await waitFor(() => requests('PATCH', '/service-types/express').length === 1, 'patch request');
    expect(requests('PATCH', '/service-types/express')[0].body).toEqual({
      deadline_rule: { kind: 'within_hours', hours: 6 },
      lateness_penalty_per_min: 2000,
      expected_version: 5, // optimistic concurrency (409 version_conflict on mismatch)
    });
    await waitFor(() => !byLabel('Penalti terlambat per menit Express'), 'back to view mode');
  });

  it('shows server 422 errors inline and keeps the row in edit mode', async () => {
    override = (c) =>
      c.method === 'PATCH'
        ? json({ error: { code: 'validation_error', message: 'invalid', details: { fields: [{ loc: ['body', 'priority'], msg: 'must be at most 10' }] } } }, 422)
        : null;
    await renderPage(loadSla, '/master/service-types', '/master/service-types');
    await waitFor(() => !!byLabel('Ubah Normal'), 'edit action');
    await click(byLabel('Ubah Normal'), 'edit normal');
    await type(byLabel<HTMLInputElement>('Nama Inggris Normal'), 'Regular', 'name en');
    await click(byText('button', 'Simpan'), 'save');
    await waitFor(() => !!container.textContent?.includes('must be at most 10'), 'server error');
    expect(byLabel('Nama Inggris Normal')).toBeDefined();
  });

  it('validates and creates a new service type', async () => {
    await renderPage(loadSla, '/master/service-types', '/master/service-types');
    await waitFor(() => !!byLabel('Ubah Express'), 'rows loaded');
    await click(byText('button', 'Tambah jenis layanan'), 'new row');
    await type(byLabel<HTMLInputElement>('Kode'), 'express', 'code');
    await click(byText('button', 'Buat'), 'create (invalid)');
    expect(container.textContent).toContain('Kode sudah dipakai jenis layanan lain.');
    expect(requests('POST', '/service-types')).toHaveLength(0);
    await type(byLabel<HTMLInputElement>('Kode'), 'kilat', 'code');
    await type(byLabel<HTMLInputElement>('Nama Inggris Jenis layanan baru'), 'Flash', 'name en');
    await type(byLabel<HTMLInputElement>('Nama Indonesia Jenis layanan baru'), 'Kilat', 'name id');
    await click(byText('button', 'Buat'), 'create');
    await waitFor(() => requests('POST', '/service-types').length === 1, 'post request');
    expect(requests('POST', '/service-types')[0].body).toEqual({
      code: 'kilat',
      name_id: 'Kilat',
      name_en: 'Flash',
      cutoff_time: '14:00',
      deadline_rule: { kind: 'same_day', by: '21:00' },
      lateness_penalty_per_min: 0,
      unserved_penalty: 0,
      hard_deadline: false,
      required_skills: [],
      allowed_vehicle_types: [],
      dynamic_insertion: false,
      priority: 5,
      color: '#7c3aed',
      is_active: true,
    });
  });

  it('opens the history drawer with the before → after diff', async () => {
    await renderPage(loadSla, '/master/service-types', '/master/service-types');
    await waitFor(() => !!byLabel('Riwayat perubahan Express'), 'history action');
    await click(byLabel('Riwayat perubahan Express'), 'history');
    await waitFor(() => text(dialog()).includes('Rp 1.500/mnt'), 'diff');
    const d = dialog()!;
    expect(requests('GET', '/service-types/express/history')).toHaveLength(1);
    expect(text(d)).toContain('Penalti terlambat');
    expect(text(d)).toContain('Rp 1.000/mnt');
    expect(text(d)).toContain('Dibuat');
  });

  it('deactivates after confirmation; read-only roles only see history', async () => {
    await renderPage(loadSla, '/master/service-types', '/master/service-types');
    await waitFor(() => !!byLabel('Nonaktifkan Express'), 'deactivate action');
    await click(byLabel('Nonaktifkan Express'), 'deactivate');
    await waitFor(() => !!byText('button', 'Nonaktifkan', topDialog()), 'confirm');
    await click(byText('button', 'Nonaktifkan', topDialog()), 'confirm deactivate');
    await waitFor(() => requests('DELETE', '/service-types/express').length === 1, 'delete request');
  });

  it('is read-only for customer service', async () => {
    auth.role = 'cs';
    await renderPage(loadSla, '/master/service-types', '/master/service-types');
    await waitFor(() => !!byLabel('Riwayat perubahan Express'), 'rows');
    expect(byLabel('Ubah Express')).toBeUndefined();
    expect(byText('button', 'Tambah jenis layanan')).toBeUndefined();
    expect(container.textContent).toContain('Hanya baca');
  });
});

// ---- restriction zones ---------------------------------------------------------------------------------

const loadZones = () => import('../ZonesPage');
const editor = () => container.querySelector<HTMLElement>('section[aria-label="Formulir zona"]') ?? undefined;

describe('zones page', () => {
  it('creates a zone from pasted GeoJSON (invalid input shows an error first)', async () => {
    await renderPage(loadZones, '/master/zones', '/master/zones');
    await waitFor(() => !!container.textContent?.includes('Ganjil-genap Pasteur'), 'zone list');
    await click(byText('button', 'Tambah zona'), 'new zone');
    await waitFor(() => !!editor(), 'editor');
    const e = editor()!;
    await type(control<HTMLInputElement>('Nama zona', e), 'Ganjil-genap Dago', 'name');
    await click(byText('button', 'Tempel GeoJSON', e), 'paste');
    const ta = e.querySelector('textarea[spellcheck="false"]') as HTMLTextAreaElement;
    await type(ta, '{"type":"Point","coordinates":[107.6,-6.9]}', 'geojson');
    await click(byText('button', 'Terapkan', e), 'apply invalid');
    expect(e.textContent).toContain('GeoJSON tidak valid');
    await type(ta, '{"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[107.61,-6.88],[107.63,-6.88],[107.63,-6.9],[107.61,-6.9],[107.61,-6.88]]]}}', 'geojson');
    await click(byText('button', 'Terapkan', e), 'apply');
    expect(e.textContent).toContain('Poligon dengan 4 titik sudut');
    await click(byText('button', 'Tambah zona', e), 'create');
    await waitFor(() => requests('POST', '/restriction-zones').length === 1, 'post request');
    expect(requests('POST', '/restriction-zones')[0].body).toEqual({
      name: 'Ganjil-genap Dago',
      kind: 'odd_even',
      polygon: { type: 'Polygon', coordinates: [[[107.61, -6.88], [107.63, -6.88], [107.63, -6.9], [107.61, -6.9], [107.61, -6.88]]] },
      vehicle_types: [],
      schedule: [{ weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '10:00' }],
      is_active: true,
      notes: null,
    });
    await waitFor(() => !editor(), 'editor closed');
  });

  it('blocks saving without a polygon', async () => {
    await renderPage(loadZones, '/master/zones', '/master/zones');
    await waitFor(() => !!byText('button', 'Tambah zona'), 'list');
    await click(byText('button', 'Tambah zona'), 'new zone');
    await waitFor(() => !!editor(), 'editor');
    await type(control<HTMLInputElement>('Nama zona', editor()), 'Tanpa area', 'name');
    await click(byText('button', 'Tambah zona', editor()), 'create');
    expect(editor()?.textContent).toContain('Tentukan area zona: minimal 3 titik sudut.');
    expect(requests('POST', '/restriction-zones')).toHaveLength(0);
  });

  it('edits a zone (row click) and PATCHes the changed fields only', async () => {
    await renderPage(loadZones, '/master/zones', '/master/zones');
    await waitFor(() => !!byText('p', 'Larangan truk Dago'), 'zone row');
    await click(byText('p', 'Larangan truk Dago')?.closest('tr'), 'open zone');
    await waitFor(() => !!editor(), 'editor');
    const e = editor()!;
    // truck ban without schedule restricts nothing yet
    expect(e.textContent).toContain('Tanpa jadwal, zona ini belum membatasi kendaraan.');
    await type(control<HTMLInputElement>('Nama zona', e), 'Larangan truk Dago Atas', 'name');
    await click(byText('button', 'Tambah jadwal', e), 'add schedule');
    await click(byText('button', 'Simpan perubahan', e), 'save');
    await waitFor(() => requests('PATCH', '/restriction-zones/z2').length === 1, 'patch request');
    expect(requests('PATCH', '/restriction-zones/z2')[0].body).toEqual({
      name: 'Larangan truk Dago Atas',
      schedule: [{ weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '10:00' }],
    });
  });

  it('deletes a zone after confirmation', async () => {
    await renderPage(loadZones, '/master/zones', '/master/zones');
    await waitFor(() => !!byLabel('Hapus zona Ganjil-genap Pasteur'), 'delete action');
    await click(byLabel('Hapus zona Ganjil-genap Pasteur'), 'delete');
    await waitFor(() => !!byText('button', 'Hapus', topDialog()), 'confirm');
    await click(byText('button', 'Hapus', topDialog()), 'confirm delete');
    await waitFor(() => requests('DELETE', '/restriction-zones/z1').length === 1, 'delete request');
  });
});

// ---- users -----------------------------------------------------------------------------------------------

const loadUsers = () => import('../UsersPage');

describe('users page', () => {
  it('lists users page by page and creates a dispatcher with depot access', async () => {
    await renderPage(loadUsers, '/master/users', '/master/users');
    await waitFor(() => !!container.textContent?.includes('Dedi Dispatcher'), 'user rows');
    expect(calls.some((c) => c.path === '/users' && c.query.get('page') === '1' && c.query.get('page_size') === '50')).toBe(true);
    await click(byText('button', 'Tambah pengguna'), 'add user');
    await waitFor(() => !!dialog(), 'dialog');
    const d = dialog()!;
    await type(control<HTMLInputElement>('Email', d), 'Baru@Demo.Local', 'email');
    await type(control<HTMLInputElement>('Nama', d), 'Pengguna Baru', 'name');
    await type(control<HTMLInputElement>('Kata sandi', d), 'pendek', 'password');
    await click(byText('button', 'Tambah pengguna', d), 'submit (invalid)');
    expect(d.textContent).toContain('Minimal 8 karakter.');
    expect(d.textContent).toContain('Tanpa depo, pengguna ini tidak dapat melihat data operasional apa pun.');
    await type(control<HTMLInputElement>('Kata sandi', d), 'rahasia123', 'password');
    await click(control('BDG-01 · Depo Bandung Kota', d), 'depot');
    await click(byText('button', 'Tambah pengguna', d), 'submit');
    await waitFor(() => requests('POST', '/users').length === 1, 'post request');
    expect(requests('POST', '/users')[0].body).toEqual({
      email: 'baru@demo.local',
      name: 'Pengguna Baru',
      role: 'dispatcher',
      password: 'rahasia123',
      depot_ids: ['d1'],
      locale: 'id',
    });
  });

  it('edits a user (name, new password) and deactivates another; self-deactivation is blocked', async () => {
    await renderPage(loadUsers, '/master/users', '/master/users');
    await waitFor(() => !!byLabel('Ubah pengguna Dedi Dispatcher'), 'edit action');
    expect((byLabel<HTMLButtonElement>('Anda tidak dapat menonaktifkan akun sendiri'))?.disabled).toBe(true);
    await click(byLabel('Ubah pengguna Dedi Dispatcher'), 'edit');
    await waitFor(() => !!dialog(), 'dialog');
    const d = dialog()!;
    await type(control<HTMLInputElement>('Nama', d), 'Dedi Pratama', 'name');
    await type(control<HTMLInputElement>('Kata sandi baru', d), 'gantiSandi99', 'new password');
    await click(byText('button', 'Simpan perubahan', d), 'save');
    await waitFor(() => requests('PATCH', '/users/u-disp').length === 1, 'patch request');
    expect(requests('PATCH', '/users/u-disp')[0].body).toEqual({ name: 'Dedi Pratama', password: 'gantiSandi99' });
    await waitFor(() => !dialog(), 'dialog closed');

    await click(byLabel('Nonaktifkan pengguna Citra CS'), 'deactivate');
    await waitFor(() => !!byText('button', 'Nonaktifkan', topDialog()), 'confirm');
    await click(byText('button', 'Nonaktifkan', topDialog()), 'confirm deactivate');
    await waitFor(() => requests('DELETE', '/users/u-cs').length === 1, 'delete request');
  });

  it('requires a linked driver for the driver role', async () => {
    await renderPage(loadUsers, '/master/users', '/master/users');
    await waitFor(() => !!byText('button', 'Tambah pengguna'), 'add');
    await click(byText('button', 'Tambah pengguna'), 'add user');
    await waitFor(() => !!dialog(), 'dialog');
    const d = dialog()!;
    await type(control<HTMLSelectElement>('Peran', d), 'driver', 'role');
    await type(control<HTMLInputElement>('Email', d), 'driver13@demo.local', 'email');
    await type(control<HTMLInputElement>('Nama', d), 'Siti Aminah', 'name');
    await type(control<HTMLInputElement>('Kata sandi', d), 'rahasia123', 'password');
    await click(byText('button', 'Tambah pengguna', d), 'submit (no driver)');
    expect(d.textContent).toContain('Pilih pengemudi untuk akun dengan peran Pengemudi.');
    // Budi already has a login → disabled option
    await waitFor(() => (control<HTMLSelectElement>('Pengemudi', d)?.options.length ?? 0) > 2, 'driver options');
    const select = control<HTMLSelectElement>('Pengemudi', d)!;
    expect([...select.options].find((o) => o.value === 'drv1')?.disabled).toBe(true);
    await type(select, 'drv2', 'driver');
    await click(byText('button', 'Tambah pengguna', d), 'submit');
    await waitFor(() => requests('POST', '/users').length === 1, 'post request');
    expect(requests('POST', '/users')[0].body).toEqual({
      email: 'driver13@demo.local',
      name: 'Siti Aminah',
      role: 'driver',
      password: 'rahasia123',
      depot_ids: ['d1'],
      driver_id: 'drv2',
      locale: 'id',
    });
  });

  it('is read-only for operations managers', async () => {
    auth.role = 'ops_manager';
    await renderPage(loadUsers, '/master/users', '/master/users');
    await waitFor(() => !!container.textContent?.includes('Dedi Dispatcher'), 'rows');
    expect(byText('button', 'Tambah pengguna')).toBeUndefined();
    expect(byLabel('Ubah pengguna Dedi Dispatcher')).toBeUndefined();
    expect(container.textContent).toContain('Hanya baca');
  });
});

// ---- depots, vehicles, drivers -----------------------------------------------------------------------------

describe('depots, vehicles and drivers pages', () => {
  it('saves only the changed depot fields; fleet admins cannot create or deactivate depots', async () => {
    await renderPage(() => import('../DepotsPage'), '/master/depots', '/master/depots');
    await waitFor(() => !!byLabel('Ubah depo BDG-01'), 'edit action');
    expect(byText('button', 'Tambah depo')).toBeDefined();
    await click(byLabel('Ubah depo BDG-01'), 'edit');
    await waitFor(() => !!dialog(), 'drawer');
    await type(control<HTMLInputElement>('Jumlah dok muat', dialog()), '6', 'docks');
    await click(byText('button', 'Simpan perubahan', dialog()), 'save');
    await waitFor(() => requests('PATCH', '/depots/d1').length === 1, 'patch request');
    expect(requests('PATCH', '/depots/d1')[0].body).toEqual({ loading_docks: 6 });
  });

  it('hides depot create / deactivate for fleet admins (admin-only on the server)', async () => {
    auth.role = 'fleet_admin';
    await renderPage(() => import('../DepotsPage'), '/master/depots', '/master/depots');
    await waitFor(() => !!byLabel('Ubah depo BDG-01'), 'edit action');
    expect(byText('button', 'Tambah depo')).toBeUndefined();
    expect(byLabel('Nonaktifkan depo BDG-01')).toBeUndefined();
  });

  it('creates a vehicle with a normalized plate', async () => {
    await renderPage(() => import('../VehiclesPage'), '/master/vehicles', '/master/vehicles');
    await waitFor(() => !!byText('button', 'Tambah kendaraan'), 'create button');
    await click(byText('button', 'Tambah kendaraan'), 'new vehicle');
    await waitFor(() => !!dialog(), 'drawer');
    const d = dialog()!;
    await type(control<HTMLInputElement>('Nomor polisi', d), 'd  5555   xy', 'plate');
    await type(control<HTMLSelectElement>('Jenis', d), 'van', 'type');
    await type(control<HTMLInputElement>('Kapasitas berat (kg)', d), '700', 'kg');
    await type(control<HTMLInputElement>('Kapasitas volume (m³)', d), '3.5', 'm3');
    await type(control<HTMLInputElement>('Kapasitas paket', d), '100', 'parcels');
    await type(control<HTMLInputElement>('Biaya per km (Rp)', d), '3000', 'cost km');
    await type(control<HTMLInputElement>('Biaya per jam (Rp)', d), '35000', 'cost hour');
    await click(byText('button', 'Tambah kendaraan', d), 'submit');
    await waitFor(() => requests('POST', '/vehicles').length === 1, 'post request');
    expect(requests('POST', '/vehicles')[0].body).toMatchObject({
      depot_id: 'd1',
      plate_number: 'D 5555 XY',
      type: 'van',
      capacity_kg: 700,
      capacity_m3: 3.5,
      capacity_parcels: 100,
      cost_per_km: 3000,
      cost_per_hour: 35000,
      fixed_cost: 0,
      compartments: [],
      status: 'active',
      gps_device_id: null,
      home_site_id: null,
    });
  });

  it('creates a driver with an app login', async () => {
    await renderPage(() => import('../DriversPage'), '/master/drivers', '/master/drivers');
    await waitFor(() => !!byText('button', 'Tambah pengemudi'), 'create button');
    await click(byText('button', 'Tambah pengemudi'), 'new driver');
    await waitFor(() => !!dialog(), 'drawer');
    const d = dialog()!;
    await type(control<HTMLInputElement>('Nama', d), 'Rudi Hartono', 'name');
    await click(control('Buat login aplikasi', d), 'login switch');
    await type(control<HTMLInputElement>('Email', d), 'rudi@demo.local', 'email');
    await type(control<HTMLInputElement>('Kata sandi', d), 'rahasia123', 'password');
    await click(byText('button', 'Tambah pengemudi', d), 'submit');
    await waitFor(() => requests('POST', '/drivers').length === 1, 'post request');
    expect(requests('POST', '/drivers')[0].body).toMatchObject({
      depot_id: 'd1',
      name: 'Rudi Hartono',
      max_working_hours: 9,
      status: 'active',
      create_login: { email: 'rudi@demo.local', password: 'rahasia123' },
    });
  });
});
