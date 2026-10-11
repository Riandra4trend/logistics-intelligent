// Pure helpers and client-side validation for the master-data editors (no React, unit-tested).
// Validators return i18n keys (TKey) so components translate them in the current language.
import type {
  BreakRule,
  Compartment,
  DeadlineRule,
  LocalDate,
  LocalTime,
  OpeningHours,
  RestrictionZone,
  Role,
  Shift,
  VehicleType,
  WaveTemplate,
  Weekday,
} from '@/api/types';
import type { TKey } from '@/i18n/core';
import { WEEKDAYS, dateRange, weekdayOf } from '@/lib/time';

// ---- enums used by selects (contract order) --------------------------------------------------------

export const VEHICLE_TYPES: VehicleType[] = ['motorbike', 'car', 'van', 'cde', 'cdd', 'wingbox'];
/** Truck types that may carry temperature compartments (dry / chilled / frozen sections). */
export const TRUCK_TYPES: VehicleType[] = ['cde', 'cdd', 'wingbox'];
export const VEHICLE_RECORD_STATUSES = ['active', 'maintenance', 'inactive'] as const;
export const DRIVER_STATUSES = ['active', 'inactive'] as const;
/** Skills the planner knows (`enum.skill.*`); drivers / service types may also carry custom skills. */
export const KNOWN_SKILLS = ['fragile', 'cod', 'cold_chain', 'heavy', 'bulky'] as const;
export const TEMP_ZONES = ['dry', 'chilled', 'frozen'] as const;
export const ZONE_KINDS: RestrictionZone['kind'][] = ['odd_even', 'truck_ban', 'no_entry'];
export const DEADLINE_KINDS: DeadlineRule['kind'][] = ['same_day', 'next_day', 'within_hours', 'customer_window'];
export const SHIFT_STATUSES: Shift['status'][] = ['scheduled', 'on_duty', 'on_break', 'off_duty', 'cancelled', 'unavailable'];
export const ROLES: Role[] = ['admin', 'ops_manager', 'dispatcher', 'cs', 'fleet_admin', 'driver'];
/** Indonesian time zones offered first in the depot editor; any other IANA name is accepted when valid. */
export const COMMON_TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;

export const MIN_PASSWORD = 8;
/** POST /shifts/bulk accepts at most this many dates per call (server limit). */
export const MAX_BULK_DATES = 62;

export function isTruckType(type: VehicleType | null | undefined): boolean {
  return !!type && TRUCK_TYPES.includes(type);
}

export function isKnownSkill(skill: string): skill is (typeof KNOWN_SKILLS)[number] {
  return (KNOWN_SKILLS as readonly string[]).includes(skill);
}

// ---- time ------------------------------------------------------------------------------------------

// "24:00" is accepted as an end-of-day closing time (the server accepts it too).
const HHMM_RE = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

export function isHHMM(v: string | null | undefined): v is LocalTime {
  return typeof v === 'string' && HHMM_RE.test(v);
}

/** "07:30" → 450 ("24:00" → 1440); null when not a valid HH:MM. */
export function toMinutes(v: string | null | undefined): number | null {
  if (!isHHMM(v)) return null;
  const [h, m] = v.split(':').map(Number);
  return h * 60 + m;
}

/** Overnight when the end is not after the start (shifts, zone schedules). */
export function isOvernight(start: string, end: string): boolean {
  const a = toMinutes(start);
  const b = toMinutes(end);
  return a !== null && b !== null && b <= a;
}

/** Length in minutes of a start → end wall-clock span; overnight wraps past midnight. */
export function spanMinutes(start: string, end: string): number | null {
  const a = toMinutes(start);
  const b = toMinutes(end);
  if (a === null || b === null) return null;
  return b > a ? b - a : b + 1440 - a;
}

export function isValidEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

// ---- opening hours ---------------------------------------------------------------------------------

/**
 * Errors keyed `${day}.${index}`: invalid time, close not after open, or overlap with the previous
 * interval of the same day (intervals are compared in start order).
 */
export function validateOpeningHours(hours: OpeningHours): Record<string, TKey> {
  const out: Record<string, TKey> = {};
  for (const day of WEEKDAYS) {
    const list = hours[day] ?? [];
    list.forEach((iv, i) => {
      const a = toMinutes(iv.open);
      const b = toMinutes(iv.close);
      if (a === null || b === null) out[`${day}.${i}`] = 'master.val.timeInvalid';
      else if (b <= a) out[`${day}.${i}`] = 'master.hours.closeBeforeOpen';
    });
    const ordered = list
      .map((iv, i) => ({ i, a: toMinutes(iv.open), b: toMinutes(iv.close) }))
      .filter((x): x is { i: number; a: number; b: number } => x.a !== null && x.b !== null && x.b > x.a)
      .sort((x, y) => x.a - y.a);
    for (let k = 1; k < ordered.length; k++) {
      if (ordered[k].a < ordered[k - 1].b && !out[`${day}.${ordered[k].i}`]) out[`${day}.${ordered[k].i}`] = 'master.hours.overlap';
    }
  }
  return out;
}

/** Drops closed days (empty lists) and sorts each day's intervals; missing day = closed. */
export function normalizeOpeningHours(hours: OpeningHours): OpeningHours {
  const out: OpeningHours = {};
  for (const day of WEEKDAYS) {
    const list = hours[day] ?? [];
    if (list.length === 0) continue;
    out[day] = [...list].sort((x, y) => (toMinutes(x.open) ?? 0) - (toMinutes(y.open) ?? 0));
  }
  return out;
}

// ---- wave templates --------------------------------------------------------------------------------

/** Errors keyed `${index}.name|cutoff|start`. The order cut-off must be before the wave start. */
export function validateWaves(waves: WaveTemplate[]): Record<string, TKey> {
  const out: Record<string, TKey> = {};
  const seen = new Map<string, number>();
  waves.forEach((w, i) => {
    const name = w.name.trim();
    if (!name) out[`${i}.name`] = 'common.required';
    else if (name.length > 60) out[`${i}.name`] = 'master.val.tooLong60';
    else {
      const key = name.toLowerCase();
      if (seen.has(key)) out[`${i}.name`] = 'master.waves.duplicateName';
      else seen.set(key, i);
    }
    const c = toMinutes(w.cutoff);
    const s = toMinutes(w.start);
    if (c === null) out[`${i}.cutoff`] = 'master.val.timeInvalid';
    if (s === null) out[`${i}.start`] = 'master.val.timeInvalid';
    if (c !== null && s !== null && c >= s) out[`${i}.cutoff`] = 'master.waves.cutoffAfterStart';
  });
  return out;
}

// ---- break rules -----------------------------------------------------------------------------------

export const BREAK_MIN_MINUTES = 5;
export const BREAK_MAX_MINUTES = 240;

/** Errors keyed `${index}.name|earliest_start|latest_end|duration_min`. */
export function validateBreakRules(rules: BreakRule[]): Record<string, TKey> {
  const out: Record<string, TKey> = {};
  rules.forEach((r, i) => {
    const name = r.name.trim();
    if (!name) out[`${i}.name`] = 'common.required';
    else if (name.length > 60) out[`${i}.name`] = 'master.val.tooLong60';
    const a = toMinutes(r.earliest_start);
    const b = toMinutes(r.latest_end);
    if (a === null) out[`${i}.earliest_start`] = 'master.val.timeInvalid';
    if (b === null) out[`${i}.latest_end`] = 'master.val.timeInvalid';
    if (a !== null && b !== null && b <= a) out[`${i}.latest_end`] = 'master.breaks.endBeforeStart';
    const d = r.duration_min;
    if (!Number.isInteger(d) || d < BREAK_MIN_MINUTES || d > BREAK_MAX_MINUTES) out[`${i}.duration_min`] = 'master.breaks.durationRange';
    else if (a !== null && b !== null && b > a && b - a < d) out[`${i}.duration_min`] = 'master.breaks.windowTooShort';
  });
  return out;
}

// ---- restriction-zone schedule ---------------------------------------------------------------------

/** Errors keyed `${index}.start|end`. End before start = overnight (allowed); equal times are rejected. */
export function validateSchedule(rows: RestrictionZone['schedule']): Record<string, TKey> {
  const out: Record<string, TKey> = {};
  rows.forEach((r, i) => {
    const a = toMinutes(r.start);
    const b = toMinutes(r.end);
    if (a === null) out[`${i}.start`] = 'master.val.timeInvalid';
    if (b === null) out[`${i}.end`] = 'master.val.timeInvalid';
    if (a !== null && b !== null && a === b) out[`${i}.end`] = 'master.zones.sameStartEnd';
  });
  return out;
}

// ---- compartments ----------------------------------------------------------------------------------

/** Errors keyed `${index}.capacity_kg|capacity_m3` (both must be > 0). */
export function validateCompartments(rows: Compartment[]): Record<string, TKey> {
  const out: Record<string, TKey> = {};
  rows.forEach((r, i) => {
    if (!(Number.isFinite(r.capacity_kg) && r.capacity_kg > 0)) out[`${i}.capacity_kg`] = 'master.val.positive';
    if (!(Number.isFinite(r.capacity_m3) && r.capacity_m3 > 0)) out[`${i}.capacity_m3`] = 'master.val.positive';
  });
  return out;
}

// ---- shifts ------------------------------------------------------------------------------------------

/** Server limit for one shift (start → end, overnight allowed). */
export const MAX_SHIFT_MINUTES = 16 * 60;
/** Default length of a suggested shift (same as the default driver max working hours). */
export const DEFAULT_SHIFT_MINUTES = 9 * 60;

const pad2 = (n: number) => String(n).padStart(2, '0');
/** 450 → "07:30" (clamped to 00:00..23:59). */
export function fromMinutes(m: number): string {
  const v = Math.max(0, Math.min(23 * 60 + 59, Math.round(m)));
  return `${pad2(Math.floor(v / 60))}:${pad2(v % 60)}`;
}

/**
 * Suggested shift times for a date: from the depot's first opening time that weekday, `maxMinutes`
 * long but never past its last closing time. A closed day falls back to the first open weekday,
 * and a depot without opening hours to 08:00.
 */
export function defaultTimesFromHours(
  hours: OpeningHours | null | undefined,
  date: LocalDate,
  maxMinutes: number = DEFAULT_SHIFT_MINUTES,
): { start: string; end: string } {
  const open = (d: Weekday) =>
    (hours?.[d] ?? [])
      .map((iv) => ({ a: toMinutes(iv.open), b: toMinutes(iv.close) }))
      .filter((x): x is { a: number; b: number } => x.a !== null && x.b !== null && x.b > x.a);
  let list = date ? open(weekdayOf(date)) : [];
  if (list.length === 0) list = WEEKDAYS.map(open).find((l) => l.length > 0) ?? [];
  const span = Number.isFinite(maxMinutes) && maxMinutes > 0 ? Math.min(maxMinutes, MAX_SHIFT_MINUTES) : DEFAULT_SHIFT_MINUTES;
  if (list.length === 0) return { start: '08:00', end: fromMinutes(8 * 60 + span) };
  const start = Math.min(...list.map((x) => x.a));
  const close = Math.max(...list.map((x) => x.b));
  return { start: fromMinutes(start), end: fromMinutes(Math.min(close, start + span)) };
}

/** Client checks for a shift's times (errors keyed start_time / end_time). */
export function validateShiftTimes(start: string, end: string): Record<string, TKey> {
  const e: Record<string, TKey> = {};
  if (!isHHMM(start) || start === '24:00') e.start_time = 'master.val.timeInvalid';
  if (!isHHMM(end) || end === '24:00') e.end_time = 'master.val.timeInvalid';
  if (!e.start_time && !e.end_time) {
    if (start === end) e.end_time = 'master.shifts.sameStartEnd';
    else if ((spanMinutes(start, end) ?? 0) > MAX_SHIFT_MINUTES) e.end_time = 'master.shifts.tooLong';
  }
  return e;
}

// ---- dates (bulk shifts) ---------------------------------------------------------------------------

/** Inclusive dates from..to, keeping only the chosen weekdays ([] = every day). */
export function buildDates(from: LocalDate, to: LocalDate, weekdays: Weekday[]): LocalDate[] {
  if (!from || !to || to < from) return [];
  const all = dateRange(from, to);
  return weekdays.length === 0 ? all : all.filter((d) => weekdays.includes(weekdayOf(d)));
}

// ---- service types -----------------------------------------------------------------------------------

const SERVICE_CODE_RE = /^[a-z0-9_]{2,32}$/;
export function isValidServiceCode(code: string): boolean {
  return SERVICE_CODE_RE.test(code);
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
export function isHexColor(v: string): boolean {
  return HEX_RE.test(v);
}

/** Builds a contract DeadlineRule from the editor fields (only the fields of the chosen kind). */
export function makeDeadlineRule(kind: DeadlineRule['kind'], by: string, hours: number | null): DeadlineRule {
  switch (kind) {
    case 'same_day':
      return { kind, by };
    case 'next_day':
      return { kind, by };
    case 'within_hours':
      return { kind, hours: hours ?? 0 };
    default:
      return { kind: 'customer_window' };
  }
}

export function validateDeadlineRule(rule: DeadlineRule): { by?: TKey; hours?: TKey } {
  if (rule.kind === 'same_day' || rule.kind === 'next_day') return isHHMM(rule.by) ? {} : { by: 'master.val.timeInvalid' };
  if (rule.kind === 'within_hours') {
    return Number.isFinite(rule.hours) && rule.hours > 0 && rule.hours <= 168 ? {} : { hours: 'master.sla.hoursRange' };
  }
  return {};
}

// ---- numbers (form inputs) -------------------------------------------------------------------------

/** '' → null; accepts a decimal comma ("2,5"); non-numbers → null. */
export function parseNum(s: string): number | null {
  if (s.trim() === '') return null;
  const n = Number(s.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Number field state: NaN marks an empty / invalid entry (validators report it). */
export const numberOrNaN = (s: string): number => parseNum(s) ?? Number.NaN;

/** Value for a controlled <input type="number">: '' for null / NaN. */
export const numberValue = (n: number | null | undefined): number | '' => (n === null || n === undefined || Number.isNaN(n) ? '' : n);

export function isPositive(n: number | null | undefined): boolean {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

export function isNonNegativeInt(n: number | null | undefined): boolean {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0;
}

// ---- generic -----------------------------------------------------------------------------------------

/** Plates are stored upper-case with single spaces ("D 1234 ABC"). */
export function normalizePlate(v: string): string {
  return v.toUpperCase().replace(/\s+/g, ' ').trim();
}

/** Keys whose JSON value differs between `before` and `after` (shallow, by key of `after`). */
export function changedFields<T extends object>(before: T, after: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(after) as (keyof T)[]) {
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) out[key] = after[key];
  }
  return out;
}

/** Client errors under `prefix.` with the prefix stripped (feeds nested editors). */
export function subErrors(errors: Record<string, TKey>, prefix: string): Record<string, TKey> {
  const out: Record<string, TKey> = {};
  for (const [k, v] of Object.entries(errors)) if (k.startsWith(`${prefix}.`)) out[k.slice(prefix.length + 1)] = v;
  return out;
}

/** Merges row errors of a nested validator under `prefix.` into a flat error map. */
export function withPrefix(errors: Record<string, TKey>, prefix: string): Record<string, TKey> {
  const out: Record<string, TKey> = {};
  for (const [k, v] of Object.entries(errors)) out[`${prefix}.${k}`] = v;
  return out;
}

/** Trimmed string or null when blank (optional text fields). */
export function blankToNull(v: string): string | null {
  const s = v.trim();
  return s ? s : null;
}

/** Unique, trimmed, non-empty values in first-seen order. */
export function uniqueStrings(values: string[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    const s = v.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}
