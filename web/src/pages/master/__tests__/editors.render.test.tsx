// @vitest-environment jsdom
//
// Server-renders every master-data dialog / drawer / inline editor (which the page smoke test never
// opens) with fixture data in three data modes. Fails on render errors, React console errors
// (invalid DOM nesting, missing keys, uncontrolled/controlled warnings) and leaked "undefined" /
// "NaN" / "null" text.
import type { ReactElement, ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fx from '@/test/fixtures';
import { LEAK, Providers, fixtureClient, type Mode } from './harness';
import { ShiftDialog } from '../shifts/ShiftDialog';
import { BulkShiftsDialog } from '../shifts/BulkShiftsDialog';
import { ServiceTypeRow } from '../serviceTypes/ServiceTypeRow';
import { ServiceTypeHistoryDrawer } from '../serviceTypes/HistoryDrawer';
import { NEW_ROW, draftFrom, newDraft, type RowEdit } from '../serviceTypes/model';
import { ZoneEditor } from '../zones/ZoneEditor';
import { useDrawing } from '../components/PolygonDrawer';
import { UserDialog } from '../users/UserDialog';
import { DepotEditor } from '../depots/DepotEditor';
import { VehicleEditor } from '../vehicles/VehicleEditor';
import { DriverEditor } from '../drivers/DriverEditor';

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
vi.mock('@/auth/AuthProvider', async () => {
  const f = await import('@/test/fixtures');
  return {
    AuthProvider: ({ children }: { children: ReactNode }) => children,
    useAuth: () => ({ status: 'authenticated', user: f.users.admin, login: async () => f.users.admin, logout: async () => undefined, retry: () => undefined }),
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

const noop = () => undefined;

function TableShell({ children }: { children: ReactNode }) {
  return (
    <table>
      <tbody>{children}</tbody>
    </table>
  );
}

function ZoneEditorHarness({ zone, readOnly }: { zone: (typeof fx.zones)[number] | null; readOnly: boolean }) {
  const drawing = useDrawing(noop);
  return (
    <ZoneEditor
      zone={zone}
      readOnly={readOnly}
      polygon={zone ? { type: 'Polygon', coordinates: zone.polygon.coordinates } : null}
      onPolygonChange={noop}
      drawing={drawing}
      onClose={noop}
      onSaved={noop}
    />
  );
}

const st = fx.serviceTypes[2];
const editing: RowEdit = { draft: draftFrom(st), baseVersion: st.version - 1, submitted: true };
const editingNew: RowEdit = { draft: { ...newDraft(0), code: 'Bad Code', name_id: '', deadline_kind: 'within_hours', deadline_hours: Number.NaN }, baseVersion: 0, submitted: true };

const CASES: [string, () => ReactElement][] = [
  ['shift dialog (create)', () => <ShiftDialog shift={null} depot={fx.depot} timezone="Asia/Jakarta" defaultDate={fx.DATE} onClose={noop} />],
  ['shift dialog (edit)', () => <ShiftDialog shift={fx.shifts[0]} depot={fx.depot} timezone="Asia/Jakarta" defaultDate={fx.DATE} onClose={noop} />],
  ['bulk shifts dialog', () => <BulkShiftsDialog depot={fx.depot} timezone="Asia/Jakarta" defaultDate={fx.DATE} onClose={noop} />],
  [
    'service type row (view)',
    () => (
      <TableShell>
        <ServiceTypeRow st={st} edit={null} writable existingCodes={[]} skillSuggestions={[]} onStartEdit={noop} onChange={noop} onEndEdit={noop} onHistory={noop} />
      </TableShell>
    ),
  ],
  [
    'service type row (edit, stale, errors)',
    () => (
      <TableShell>
        <ServiceTypeRow st={st} edit={editing} writable existingCodes={['normal']} skillSuggestions={['forklift']} onStartEdit={noop} onChange={noop} onEndEdit={noop} onHistory={noop} />
      </TableShell>
    ),
  ],
  [
    'service type row (new, errors)',
    () => (
      <TableShell>
        <ServiceTypeRow key={NEW_ROW} st={null} edit={editingNew} writable existingCodes={['normal']} skillSuggestions={[]} onStartEdit={noop} onChange={noop} onEndEdit={noop} onHistory={noop} />
      </TableShell>
    ),
  ],
  ['service type history drawer', () => <ServiceTypeHistoryDrawer st={fx.serviceTypes[1]} onClose={noop} />],
  ['zone editor (edit)', () => <ZoneEditorHarness zone={fx.zones[0]} readOnly={false} />],
  ['zone editor (inactive, no schedule, read-only)', () => <ZoneEditorHarness zone={fx.zones[1]} readOnly />],
  ['zone editor (create)', () => <ZoneEditorHarness zone={null} readOnly={false} />],
  ['user dialog (create)', () => <UserDialog user={null} readOnly={false} currentUserId="u-admin" onClose={noop} />],
  ['user dialog (edit driver)', () => <UserDialog user={fx.users.driver} readOnly={false} currentUserId="u-admin" onClose={noop} />],
  ['user dialog (self)', () => <UserDialog user={fx.users.admin} readOnly={false} currentUserId="u-admin" onClose={noop} />],
  ['user dialog (read-only)', () => <UserDialog user={fx.users.dispatcher} readOnly currentUserId="u-ops" onClose={noop} />],
  ['depot editor (edit)', () => <DepotEditor depot={fx.depot} readOnly={false} canDeactivate onClose={noop} />],
  ['depot editor (create)', () => <DepotEditor depot={null} readOnly={false} canDeactivate onClose={noop} />],
  ['depot editor (read-only)', () => <DepotEditor depot={fx.depot} readOnly canDeactivate={false} onClose={noop} />],
  ['vehicle editor (truck)', () => <VehicleEditor vehicle={fx.vehicles[2]} defaultDepotId="d1" readOnly={false} onClose={noop} />],
  ['vehicle editor (create)', () => <VehicleEditor vehicle={null} defaultDepotId="d1" readOnly={false} onClose={noop} />],
  ['vehicle editor (read-only)', () => <VehicleEditor vehicle={fx.vehicles[0]} defaultDepotId="d1" readOnly onClose={noop} />],
  ['driver editor (edit)', () => <DriverEditor driver={fx.drivers[0]} defaultDepotId="d1" readOnly={false} skillSuggestions={['forklift']} onClose={noop} />],
  ['driver editor (create)', () => <DriverEditor driver={null} defaultDepotId="d1" readOnly={false} skillSuggestions={[]} onClose={noop} />],
  ['driver editor (read-only)', () => <DriverEditor driver={fx.drivers[1]} defaultDepotId="d1" readOnly skillSuggestions={[]} onClose={noop} />],
];

let consoleErrors: string[] = [];

beforeEach(() => {
  consoleErrors = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const msg = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
    if (msg.includes('useLayoutEffect does nothing on the server')) return;
    consoleErrors.push(msg.slice(0, 600));
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('master editors render', () => {
  for (const [name, el] of CASES) {
    for (const mode of ['full', 'empty', 'pending'] as Mode[]) {
      it(`${name} · ${mode}`, () => {
        const html = renderToString(<Providers client={fixtureClient(mode)}>{el()}</Providers>);
        expect(html.length).toBeGreaterThan(100);
        expect(html).not.toMatch(LEAK);
        expect(consoleErrors).toEqual([]);
      });
    }
  }
});
