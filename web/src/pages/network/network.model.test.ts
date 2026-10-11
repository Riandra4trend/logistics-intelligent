// Pure-logic tests for the network pages (service-area editing, trip / dock-schedule layout, forecasts).
import { describe, expect, it } from 'vitest';
import type { ServiceAreaCell, Site, TruckTrip } from '@/api/types';
import { cellForPoint } from '@/lib/h3';
import {
  applyPatch,
  applyPrimary,
  areaKindOf,
  buildRows,
  cellKey,
  commonValue,
  conflictingKeys,
  demandOpacity,
  dominantResolution,
  groupBySite,
  indexServerCells,
  nearestSite,
  withoutEdits,
  type CellEdit,
} from './components/serviceAreas/model';
import { axisPct, ganttGroups, loadOrder, sortTrips, timeAxis, tripPoints } from './components/replenishment/tripModel';
import { isForecastJobResult, mergeForecast, sanitizeRecent, seriesTotals, skuTotals } from './components/forecasts/forecastModel';

const site = (id: string, kind: Site['kind'], lat: number, lng: number): Site => ({
  id,
  code: id.toUpperCase(),
  name: id,
  kind,
  region: null,
  address: '',
  location: { lat, lng },
  timezone: 'Asia/Jakarta',
  opening_hours: {},
  receiving_windows: [],
  dock_count: 0,
  storage_capacity_m3: null,
  temperature_zones: [],
  max_vehicle_type: null,
  pickers: 0,
  avg_pick_minutes: 0,
  promise_minutes: null,
  throughput_cases_per_day: null,
  fixed_cost_per_day: null,
  contacts: [],
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

describe('service-area model', () => {
  const sites = [site('ds1', 'dark_store', -6.885, 107.615), site('ds2', 'dark_store', -6.95, 107.66), site('dc1', 'dc', -6.94, 107.69)];
  const byId = new Map(sites.map((s) => [s.id, s] as const));
  const kindOf = (id: string) => {
    const s = byId.get(id);
    return s ? areaKindOf(s.kind) : null;
  };
  const a = cellForPoint({ lat: -6.885, lng: 107.615 }, 8);
  const b = cellForPoint({ lat: -6.95, lng: 107.66 }, 8);
  const cells: ServiceAreaCell[] = [
    { h3: a, primary_site_id: 'ds1', backup_site_id: 'ds2', demand_weight: 2 },
    { h3: b, primary_site_id: 'ds2', backup_site_id: null, demand_weight: 1 },
    { h3: a, primary_site_id: 'dc1', backup_site_id: null, demand_weight: null }, // same hexagon, other layer
  ];
  const server = indexServerCells(cells, kindOf);
  const none: ReadonlyMap<string, CellEdit> = new Map();

  it('maps site kinds to the server layer (others fall back to dark_store)', () => {
    expect(areaKindOf('store')).toBe('store');
    expect(areaKindOf('dc')).toBe('dc');
    expect(areaKindOf('central_warehouse')).toBe('dark_store');
  });

  it('keys cells by layer and hexagon', () => {
    expect([...server.keys()].sort()).toEqual([cellKey(a, 'dark_store'), cellKey(a, 'dc'), cellKey(b, 'dark_store')].sort());
  });

  it('applyPrimary clears a backup equal to the new primary and reverting drops the edit', () => {
    const rows = buildRows(server, none).filter((r) => r.kind === 'dark_store');
    const res = applyPrimary(none, server, rows, 'ds2');
    expect(res.clearedBackups).toBe(1);
    const after = buildRows(server, res.edits).filter((r) => r.kind === 'dark_store');
    const ra = after.find((r) => r.cell.h3 === a);
    expect(ra?.cell).toMatchObject({ primary_site_id: 'ds2', backup_site_id: null });
    expect(ra?.isDirty).toBe(true);
    // cell b already had primary ds2 → no edit kept for it
    expect(res.edits.has(cellKey(b, 'dark_store'))).toBe(false);
    // patching back to the server value removes the edit
    const reverted = applyPatch(res.edits, server, after.filter((r) => r.cell.h3 === a), { primary: 'ds1', backup: 'ds2' });
    expect(reverted.size).toBe(0);
  });

  it('detects backup = primary conflicts', () => {
    const rows = buildRows(server, none).filter((r) => r.kind === 'dark_store');
    expect(conflictingKeys(rows, { backup: 'ds1' })).toEqual([cellKey(a, 'dark_store')]);
    expect(conflictingKeys(rows, { backup: 'dc1' })).toEqual([]);
  });

  it('new local cells appear as new rows and can be dropped', () => {
    const c = cellForPoint({ lat: -6.9, lng: 107.6 }, 8);
    const key = cellKey(c, 'dark_store');
    const edits = new Map<string, CellEdit>([[key, { cell: { h3: c, primary_site_id: 'ds1', backup_site_id: null, demand_weight: null }, isNew: true }]]);
    const rows = buildRows(server, edits);
    expect(rows.find((r) => r.key === key)).toMatchObject({ isNew: true, isDirty: true, kind: 'dark_store' });
    expect(withoutEdits(edits, [key]).size).toBe(0);
  });

  it('groups by primary site in the given order with demand totals', () => {
    const rows = buildRows(server, none).filter((r) => r.kind === 'dark_store');
    const groups = groupBySite(rows, ['ds2', 'ds1']);
    expect(groups.map((g) => [g.siteId, g.rows.length, g.demand])).toEqual([
      ['ds2', 1, 1],
      ['ds1', 1, 2],
    ]);
  });

  it('helpers: opacity, resolution, nearest site, common value', () => {
    expect(demandOpacity(2, 2)).toBe(0.75);
    expect(demandOpacity(null, 2)).toBe(0.35);
    expect(dominantResolution([a, b, 'not-a-cell'])).toBe(8);
    expect(dominantResolution([])).toBe(8);
    expect(nearestSite({ lat: -6.951, lng: 107.661 }, sites)?.id).toBe('ds2');
    expect(nearestSite({ lat: 0, lng: 0 }, [])).toBeNull();
    expect(commonValue(['x', 'x'])).toEqual({ mixed: false, value: 'x' });
    expect(commonValue(['x', 'y'])).toEqual({ mixed: true });
    expect(commonValue([])).toBeNull();
  });
});

describe('trip model', () => {
  const base: TruckTrip = {
    id: 't1', source_site_id: 'dc1', vehicle_id: 'v1', vehicle_plate: 'D 1 A', vehicle_type: 'cde', trip_no: 1, dock: 1,
    load_start_at: '2026-10-05T21:00:00Z', departure_at: '2026-10-05T21:30:00Z', return_at: '2026-10-06T01:00:00Z',
    distance_m: 1000, duration_s: 600, cost: 1000, fill: { dry: 0.5, chilled: null, frozen: null, overall: 0.5 },
    stops: [
      { sequence: 2, site_id: 's2', site_code: 'S2', site_name: 'S2', location: { lat: -6.9, lng: 107.6 }, arrival_at: '2026-10-05T23:00:00Z',
        departure_at: '2026-10-05T23:10:00Z', window_start: null, window_end: null, late_s: 0, cases: { dry: 3 }, weight_kg: 1, volume_m3: 0.1, backhaul_crates: 0 },
      { sequence: 1, site_id: 's1', site_code: 'S1', site_name: 'S1', location: { lat: -6.8, lng: 107.5 }, arrival_at: '2026-10-05T22:00:00Z',
        departure_at: '2026-10-05T22:10:00Z', window_start: null, window_end: null, late_s: 0, cases: { dry: 2, chilled: 1 }, weight_kg: 1, volume_m3: 0.1, backhaul_crates: 0 },
    ],
    load_sequence: [
      { position: 2, site_code: 'S1', zone: 'dry', cases: 2 },
      { position: 1, site_code: 'S2', zone: 'dry', cases: 3 },
    ],
    geometry: null,
  };
  const overlap: TruckTrip = { ...base, id: 't2', vehicle_plate: 'D 2 B', load_start_at: '2026-10-05T21:15:00Z', departure_at: '2026-10-05T21:45:00Z' };
  const noLoad: TruckTrip = { ...base, id: 't3', vehicle_plate: 'D 3 C', dock: null, load_start_at: null, departure_at: '2026-10-05T22:00:00Z' };
  const other: TruckTrip = { ...base, id: 't4', source_site_id: 'cw1', dock: 3 };

  it('sorts by departure, then plate', () => {
    expect(sortTrips([noLoad, overlap, base]).map((t) => t.id)).toEqual(['t1', 't2', 't3']);
  });

  it('builds dock rows per source with lanes for overlapping slots and "no dock" last', () => {
    const groups = ganttGroups([noLoad, overlap, base, other]);
    const dc = groups.find((g) => g.sourceSiteId === 'dc1');
    expect(dc?.rows.map((r) => [r.dock, r.lanes])).toEqual([
      [1, 2],
      [null, 1],
    ]);
    expect(dc?.rows[0].bars.map((b) => [b.trip.id, b.lane])).toEqual([
      ['t1', 0],
      ['t2', 1],
    ]);
    expect(dc?.rows[1].bars[0]).toMatchObject({ noLoadStart: true, start: Date.parse(noLoad.departure_at) });
    expect(groups.find((g) => g.sourceSiteId === 'cw1')?.rows.map((r) => r.dock)).toEqual([3]);
  });

  it('aligns axis ticks to round wall-clock times of the site zone', () => {
    const ax = timeAxis(Date.parse('2026-10-05T21:07:00Z'), Date.parse('2026-10-06T01:52:00Z'), 'Asia/Jakarta');
    expect(ax.stepMs).toBe(30 * 60_000);
    expect(new Date(ax.start).toISOString()).toBe('2026-10-05T21:00:00.000Z'); // 04:00 WIB
    expect(new Date(ax.end).toISOString()).toBe('2026-10-06T02:00:00.000Z');
    expect(axisPct(ax, ax.start)).toBe(0);
    expect(axisPct(ax, ax.end + 1)).toBe(100);
    // a zone with a 30-minute offset still gets round local hours
    const ist = timeAxis(Date.parse('2026-10-05T00:10:00Z'), Date.parse('2026-10-05T10:00:00Z'), 'Asia/Kolkata');
    expect(ist.stepMs).toBe(60 * 60_000);
    expect(new Date(ist.start).toISOString()).toBe('2026-10-04T23:30:00.000Z'); // 05:00 IST
  });

  it('orders stops and the load sequence; falls back to straight lines through the source', () => {
    expect(loadOrder(base).map((l) => l.position)).toEqual([1, 2]);
    const src = { lat: -6.94, lng: 107.69 };
    expect(tripPoints(base, src)).toEqual([src, { lat: -6.8, lng: 107.5 }, { lat: -6.9, lng: 107.6 }, src]);
  });
});

describe('forecast model', () => {
  const history = [
    { date: '2026-10-04', qty: 5 },
    { date: '2026-10-03', qty: 4 },
  ];
  const series = [
    { site_id: 's', sku_id: 'k1', date: '2026-10-06', qty: 7, lo: 5, hi: 9 },
    { site_id: 's', sku_id: 'k1', date: '2026-10-05', qty: 6, lo: 4, hi: 8 },
    { site_id: 's', sku_id: 'k2', date: '2026-10-05', qty: 20, lo: 15, hi: 25 },
  ];

  it('merges history and forecast by date', () => {
    const rows = mergeForecast(history, series.filter((s) => s.sku_id === 'k1'));
    expect(rows.map((r) => [r.date, r.actual, r.forecast, r.band])).toEqual([
      ['2026-10-03', 4, null, null],
      ['2026-10-04', 5, null, null],
      ['2026-10-05', null, 6, [4, 8]],
      ['2026-10-06', null, 7, [5, 9]],
    ]);
  });

  it('totals per series and per SKU', () => {
    expect(seriesTotals(series.filter((s) => s.sku_id === 'k1'))).toEqual({ days: 2, total: 13, lo: 9, hi: 17, first: '2026-10-05', last: '2026-10-06' });
    expect(skuTotals(series)).toEqual([
      { skuId: 'k2', total: 20 },
      { skuId: 'k1', total: 13 },
    ]);
  });

  it('only keeps well-formed recent forecasts from storage', () => {
    expect(sanitizeRecent('nope')).toEqual([]);
    expect(
      sanitizeRecent([{ id: 'f1', at: '2026-10-05T00:00:00Z', start: '2026-10-05', horizon: 7, sites: 0, skus: 2 }, { id: 3 }, null, { id: 'f2', at: 'x', start: 'y' }]),
    ).toEqual([
      { id: 'f1', at: '2026-10-05T00:00:00Z', start: '2026-10-05', horizon: 7, sites: 0, skus: 2 },
      { id: 'f2', at: 'x', start: 'y', horizon: 0, sites: 0, skus: 0 },
    ]);
    expect(isForecastJobResult({ forecast_id: 'f1' })).toBe(true);
    expect(isForecastJobResult({ forecast_id: 1 })).toBe(false);
    expect(isForecastJobResult(null)).toBe(false);
  });
});
