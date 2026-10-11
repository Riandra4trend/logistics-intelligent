// Pure helpers shared by the network pages (no React).
import type { LocalDate, SiteKind, TempZone, VehicleType } from '@/api/types';
import { categoricalColor } from '@/lib/status';
import { parseLocalDate } from '@/lib/time';

export const SITE_KINDS: readonly SiteKind[] = ['supplier', 'dc', 'cross_dock', 'central_warehouse', 'dark_store', 'store'];
export const TEMP_ZONES: readonly TempZone[] = ['dry', 'chilled', 'frozen'];
export const VEHICLE_TYPES: readonly VehicleType[] = ['motorbike', 'car', 'van', 'cde', 'cdd', 'wingbox'];

/** Kinds with docks, storage and temperature zones (DC-like facilities). */
export const FACILITY_KINDS: readonly SiteKind[] = ['dc', 'cross_dock', 'central_warehouse'];
/** Kinds that can be the source of a replenishment plan. */
export const SOURCE_KINDS: readonly SiteKind[] = ['dc', 'central_warehouse'];

/** IANA zones used in Indonesia (plus whatever a site already carries). */
export const TIMEZONE_OPTIONS: readonly { value: string; abbr: string }[] = [
  { value: 'Asia/Jakarta', abbr: 'WIB' },
  { value: 'Asia/Pontianak', abbr: 'WIB' },
  { value: 'Asia/Makassar', abbr: 'WITA' },
  { value: 'Asia/Jayapura', abbr: 'WIT' },
];

/** One stable categorical colour per site kind (map points, legends, badges). */
export function siteKindColor(kind: SiteKind): string {
  const i = SITE_KINDS.indexOf(kind);
  return categoricalColor(i < 0 ? SITE_KINDS.length : i);
}

export function isLocalDate(v: string | null | undefined): v is LocalDate {
  return !!v && parseLocalDate(v) !== null;
}

/** Unique, non-empty, locale-sorted strings. */
export function uniqSorted(values: readonly (string | null | undefined)[]): string[] {
  const set = new Set<string>();
  for (const v of values) if (v && v.trim() !== '') set.add(v);
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** Positive integer from a URL param, clamped; fallback when missing/invalid. */
export function intParam(raw: string | null, fallback: number, min = 1, max = Number.MAX_SAFE_INTEGER): number {
  if (raw === null || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Positive number from a URL param; null when missing/invalid. */
export function numParam(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** "HH:MM" (24 h) check for LocalTime form fields. */
export function isLocalTime(v: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(v);
  return !!m && Number(m[1]) <= 23 && Number(m[2]) <= 59;
}

export const PAGE_SIZES = [25, 50, 100, 200];
