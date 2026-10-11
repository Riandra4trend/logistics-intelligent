// Time-zone helpers. Every timestamp from the API is UTC ("…Z"); everything shown to users is
// rendered in the depot / site time zone (IANA name, e.g. "Asia/Jakarta") via Intl.DateTimeFormat.
import type { ISODateTime, LocalDate, LocalTime, Weekday } from '@/api/types';

export const DEFAULT_TZ = 'Asia/Jakarta';

export const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = partsFormatterCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    partsFormatterCache.set(tz, f);
  }
  return f;
}

export interface ZonedParts {
  year: number;
  month: number; // 1..12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: Weekday;
}

/** Wall-clock components of an instant in the given time zone. Falls back to DEFAULT_TZ for unknown zones. */
export function zonedParts(date: Date, tz: string = DEFAULT_TZ): ZonedParts {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = partsFormatter(tz).formatToParts(date);
  } catch {
    parts = partsFormatter(DEFAULT_TZ).formatToParts(date);
  }
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '0';
  const wd = get('weekday').slice(0, 3).toLowerCase() as Weekday;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: wd,
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Today's LocalDate (YYYY-MM-DD) in the given zone. */
export function todayInTz(tz: string = DEFAULT_TZ, now: Date = new Date()): LocalDate {
  const p = zonedParts(now, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Offset of `tz` from UTC at the given instant, in minutes (Asia/Jakarta → +420). */
export function tzOffsetMinutes(date: Date, tz: string = DEFAULT_TZ): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const actual = Math.floor(date.getTime() / 1000) * 1000;
  return Math.round((asUtc - actual) / 60000);
}

export function parseLocalDate(d: LocalDate): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

export function parseLocalTime(t: LocalTime): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/**
 * Convert a wall-clock date + time in `tz` to a UTC ISO timestamp ("…Z").
 * Two-pass offset resolution so it is also correct for zones with DST.
 */
export function zonedToIso(date: LocalDate, time: LocalTime, tz: string = DEFAULT_TZ): ISODateTime {
  const d = parseLocalDate(date);
  const t = parseLocalTime(time);
  if (!d || !t) throw new Error(`Invalid local date/time: ${date} ${time}`);
  const wallAsUtc = Date.UTC(d.year, d.month - 1, d.day, t.hour, t.minute);
  let guess = wallAsUtc - tzOffsetMinutes(new Date(wallAsUtc), tz) * 60000;
  const offset2 = tzOffsetMinutes(new Date(guess), tz);
  guess = wallAsUtc - offset2 * 60000;
  return new Date(guess).toISOString().replace('.000Z', 'Z');
}

/** LocalDate of an instant in `tz`. */
export function isoToLocalDate(iso: ISODateTime, tz: string = DEFAULT_TZ): LocalDate {
  const p = zonedParts(new Date(iso), tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** LocalTime (HH:MM) of an instant in `tz`. */
export function isoToLocalTime(iso: ISODateTime, tz: string = DEFAULT_TZ): LocalTime {
  const p = zonedParts(new Date(iso), tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** Value for <input type="datetime-local"> ("YYYY-MM-DDTHH:MM") in `tz`. */
export function isoToDateTimeLocalInput(iso: ISODateTime | null | undefined, tz: string = DEFAULT_TZ): string {
  if (!iso) return '';
  return `${isoToLocalDate(iso, tz)}T${isoToLocalTime(iso, tz)}`;
}

/** Inverse of isoToDateTimeLocalInput; '' → null. */
export function dateTimeLocalInputToIso(value: string, tz: string = DEFAULT_TZ): ISODateTime | null {
  if (!value) return null;
  const [date, time] = value.split('T');
  if (!date || !time) return null;
  return zonedToIso(date, time.slice(0, 5), tz);
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const d = parseLocalDate(date);
  if (!d) return date;
  const ms = Date.UTC(d.year, d.month - 1, d.day) + days * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Inclusive number of days between two LocalDates (b - a). */
export function diffDays(a: LocalDate, b: LocalDate): number {
  const pa = parseLocalDate(a);
  const pb = parseLocalDate(b);
  if (!pa || !pb) return 0;
  return Math.round((Date.UTC(pb.year, pb.month - 1, pb.day) - Date.UTC(pa.year, pa.month - 1, pa.day)) / 86400000);
}

export function weekdayOf(date: LocalDate): Weekday {
  const d = parseLocalDate(date);
  if (!d) return 'mon';
  const js = new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay(); // 0 = Sunday
  return WEEKDAYS[(js + 6) % 7];
}

/** Monday of the week containing `date`. */
export function startOfWeek(date: LocalDate): LocalDate {
  return addDays(date, -WEEKDAYS.indexOf(weekdayOf(date)));
}

/** Inclusive list of dates from `from` to `to` (capped at 366 entries). */
export function dateRange(from: LocalDate, to: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  let cur = from;
  for (let i = 0; i < 366 && cur <= to; i++) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

/** Seconds elapsed since an ISO timestamp (never negative); null when missing. */
export function secondsSince(iso: ISODateTime | null | undefined, now: number = Date.now()): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.round((now - t) / 1000));
}

/** Minutes from a to b (b − a), rounded; null when either is missing. */
export function minutesBetween(a: ISODateTime | null | undefined, b: ISODateTime | null | undefined): number | null {
  if (!a || !b) return null;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return null;
  return Math.round((tb - ta) / 60000);
}
