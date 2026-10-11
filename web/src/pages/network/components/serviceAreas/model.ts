// Service-area editing model (LG-FR-82). Pure functions, no React.
//
// Cells are keyed by `${siteKind}|${h3}`: a dark-store service area and a store service area may
// cover the same hexagon, so the hexagon alone is not unique across site kinds. The kind is that of
// the cell's primary site.
import { cellToLatLng, getHexagonAreaAvg, getResolution, isValidCell } from 'h3-js';
import type { ID, LatLng, ServiceAreaCell, Site, SiteKind } from '@/api/types';
import { haversineMeters, isValidLatLng } from '@/lib/geo';

export type KindFilter = SiteKind | 'all';

/**
 * Site kinds that own a service-area layer on the server: PUT /network/service-areas stores a cell
 * under its primary site's kind when that kind is dark_store, store or dc, and under dark_store
 * otherwise (backend `put_service_areas`).
 */
export const AREA_KINDS = ['dark_store', 'store', 'dc'] as const;
export type AreaKind = (typeof AREA_KINDS)[number];

export function isAreaKind(v: string | null | undefined): v is AreaKind {
  return !!v && (AREA_KINDS as readonly string[]).includes(v);
}

export function areaKindOf(kind: SiteKind): AreaKind {
  return isAreaKind(kind) ? kind : 'dark_store';
}

/** H3 resolutions accepted by POST /network/service-areas/auto. */
export const AUTO_RESOLUTIONS = [6, 7, 8, 9] as const;

/** Average hexagon area in km² at an H3 resolution (computed by h3-js). */
export function hexAreaKm2(resolution: number): number {
  return getHexagonAreaAvg(resolution, 'km2');
}

export function cellResolution(h3: string): number | null {
  try {
    return isValidCell(h3) ? getResolution(h3) : null;
  } catch {
    return null;
  }
}

export function cellCenter(h3: string): LatLng | null {
  try {
    if (!isValidCell(h3)) return null;
    const [lat, lng] = cellToLatLng(h3);
    return { lat, lng };
  } catch {
    return null;
  }
}

/** Nearest site to a point (straight-line distance); null when the list is empty. */
export function nearestSite(p: LatLng, sites: readonly Site[]): Site | null {
  let best: Site | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const s of sites) {
    if (!isValidLatLng(s.location)) continue;
    const d = haversineMeters(p, s.location);
    if (d < bestD) {
      best = s;
      bestD = d;
    }
  }
  return best;
}

/**
 * Sets the primary site of the rows. A row whose backup is the new primary loses its backup
 * (backup must differ from primary). Returns the new edit map and how many backups were cleared.
 */
export function applyPrimary(
  edits: ReadonlyMap<string, CellEdit>,
  server: ReadonlyMap<string, ServiceAreaCell>,
  rows: readonly CellRow[],
  primary: ID,
): { edits: Map<string, CellEdit>; clearedBackups: number } {
  const clash = rows.filter((r) => r.cell.backup_site_id === primary);
  const rest = rows.filter((r) => r.cell.backup_site_id !== primary);
  const next = applyPatch(applyPatch(edits, server, rest, { primary }), server, clash, { primary, backup: null });
  return { edits: next, clearedBackups: clash.length };
}

/** Drops the local edits of the given keys (unsaved new cells disappear). */
export function withoutEdits(edits: ReadonlyMap<string, CellEdit>, keys: readonly string[]): Map<string, CellEdit> {
  const next = new Map(edits);
  for (const k of keys) next.delete(k);
  return next;
}

/** Single value shared by every cell, or `mixed` when they differ (bulk editor). */
export function commonValue<T>(values: readonly T[]): { mixed: false; value: T } | { mixed: true } | null {
  if (values.length === 0) return null;
  const first = values[0];
  return values.every((v) => v === first) ? { mixed: false, value: first } : { mixed: true };
}

/** A local, unsaved change (new cell or reassigned cell). */
export interface CellEdit {
  cell: ServiceAreaCell;
  isNew: boolean;
}

export interface CellRow {
  key: string;
  /** Effective value: the server cell with the local edit applied. */
  cell: ServiceAreaCell;
  kind: SiteKind | null;
  isNew: boolean;
  isDirty: boolean;
}

export const UNKNOWN_KIND = 'unknown';

export function cellKey(h3: string, kind: SiteKind | null | undefined): string {
  return `${kind ?? UNKNOWN_KIND}|${h3}`;
}

export function kindOfKey(key: string): SiteKind | null {
  const k = key.slice(0, key.indexOf('|'));
  return k === UNKNOWN_KIND || k === '' ? null : (k as SiteKind);
}

export function sameCell(a: ServiceAreaCell, b: ServiceAreaCell): boolean {
  return (
    a.h3 === b.h3 &&
    a.primary_site_id === b.primary_site_id &&
    (a.backup_site_id ?? null) === (b.backup_site_id ?? null) &&
    (a.demand_weight ?? null) === (b.demand_weight ?? null)
  );
}

/** Server cells by key (first one wins if the server ever repeats a key). */
export function indexServerCells(cells: readonly ServiceAreaCell[], kindOf: (siteId: ID) => SiteKind | null): Map<string, ServiceAreaCell> {
  const map = new Map<string, ServiceAreaCell>();
  for (const c of cells) {
    const key = cellKey(c.h3, kindOf(c.primary_site_id));
    if (!map.has(key)) map.set(key, c);
  }
  return map;
}

/** Server cells overlaid with local edits, plus new local cells. */
export function buildRows(server: ReadonlyMap<string, ServiceAreaCell>, edits: ReadonlyMap<string, CellEdit>): CellRow[] {
  const rows: CellRow[] = [];
  for (const [key, cell] of server) {
    const edit = edits.get(key);
    rows.push({ key, cell: edit ? edit.cell : cell, kind: kindOfKey(key), isNew: false, isDirty: !!edit });
  }
  for (const [key, edit] of edits) {
    if (!server.has(key)) rows.push({ key, cell: edit.cell, kind: kindOfKey(key), isNew: true, isDirty: true });
  }
  return rows;
}

/** Assignment patch for one or many cells; `undefined` keeps the current value. */
export interface AssignmentPatch {
  primary?: ID;
  backup?: ID | null;
}

export function patchCell(cell: ServiceAreaCell, patch: AssignmentPatch): ServiceAreaCell {
  return {
    ...cell,
    primary_site_id: patch.primary ?? cell.primary_site_id,
    backup_site_id: patch.backup === undefined ? cell.backup_site_id : patch.backup,
  };
}

/** Keys whose result would have backup === primary (not allowed). */
export function conflictingKeys(rows: readonly CellRow[], patch: AssignmentPatch): string[] {
  return rows
    .filter((r) => {
      const next = patchCell(r.cell, patch);
      return next.backup_site_id !== null && next.backup_site_id === next.primary_site_id;
    })
    .map((r) => r.key);
}

/**
 * Applies a patch to the given rows and returns the new edit map. Edits that end up equal to the
 * server value are dropped (no false "unsaved" state).
 */
export function applyPatch(
  edits: ReadonlyMap<string, CellEdit>,
  server: ReadonlyMap<string, ServiceAreaCell>,
  rows: readonly CellRow[],
  patch: AssignmentPatch,
): Map<string, CellEdit> {
  const next = new Map(edits);
  for (const r of rows) {
    const cell = patchCell(r.cell, patch);
    const original = server.get(r.key);
    if (original && sameCell(original, cell)) next.delete(r.key);
    else next.set(r.key, { cell, isNew: !original });
  }
  return next;
}

/** Fill opacity from demand weight (relative to the heaviest visible cell). */
export function demandOpacity(weight: number | null | undefined, maxWeight: number): number {
  if (weight === null || weight === undefined || !Number.isFinite(weight) || maxWeight <= 0) return 0.35;
  const r = Math.max(0, Math.min(1, weight / maxWeight));
  return Math.round((0.18 + 0.57 * r) * 100) / 100;
}

/** Most common H3 resolution among the cells (fallback when there are none). */
export function dominantResolution(h3s: readonly string[], fallback = 8): number {
  const counts = new Map<number, number>();
  for (const h of h3s) {
    try {
      const r = getResolution(h);
      if (r >= 0) counts.set(r, (counts.get(r) ?? 0) + 1);
    } catch {
      // invalid index: ignore
    }
  }
  let best = fallback;
  let bestCount = 0;
  for (const [r, c] of counts) {
    if (c > bestCount) {
      best = r;
      bestCount = c;
    }
  }
  return best;
}

export interface SiteGroup {
  siteId: ID;
  rows: CellRow[];
  demand: number;
  dirty: number;
}

/** Rows grouped by primary site, groups in `order` (site ids sorted by code), unknown sites last. */
export function groupBySite(rows: readonly CellRow[], order: readonly ID[]): SiteGroup[] {
  const map = new Map<ID, SiteGroup>();
  for (const r of rows) {
    const id = r.cell.primary_site_id;
    let g = map.get(id);
    if (!g) {
      g = { siteId: id, rows: [], demand: 0, dirty: 0 };
      map.set(id, g);
    }
    g.rows.push(r);
    g.demand += r.cell.demand_weight ?? 0;
    if (r.isDirty) g.dirty += 1;
  }
  const rank = new Map(order.map((id, i) => [id, i] as const));
  return [...map.values()]
    .map((g) => ({ ...g, rows: [...g.rows].sort((a, b) => (b.cell.demand_weight ?? -1) - (a.cell.demand_weight ?? -1) || a.cell.h3.localeCompare(b.cell.h3)) }))
    .sort((a, b) => (rank.get(a.siteId) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.siteId) ?? Number.MAX_SAFE_INTEGER) || a.siteId.localeCompare(b.siteId));
}
