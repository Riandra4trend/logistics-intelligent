// Number / money / date formatting. All dates are rendered in an explicit IANA time zone
// (the selected depot's, or a site's) — never the browser's zone.
import type { ISODateTime, LocalDate } from '@/api/types';
import { DEFAULT_TZ, parseLocalDate } from './time';

export type AppLocale = 'id' | 'en';

/** BCP-47 tag used for Intl formatting per UI language (en-GB → 24h clock, day-month order). */
export function intlLocale(locale: AppLocale): string {
  return locale === 'en' ? 'en-GB' : 'id-ID';
}

/** Marker for a missing value in tables / KPIs (en dash; no em dashes in UI copy). */
export const EMPTY = '–';

const idrFormatter = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const idrCompactFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** Money is integer IDR; always formatted with the id-ID convention (Rp 1.250.000). */
export function formatIDR(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return EMPTY;
  return idrFormatter.format(Math.round(value));
}

/** Compact IDR for chart axes / KPI tiles (Rp 1,3 jt). */
export function formatIDRCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return EMPTY;
  return idrCompactFormatter.format(value);
}

/** Signed IDR delta: +Rp 12.000 / −Rp 3.000 / Rp 0. */
export function formatIDRDelta(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return EMPTY;
  if (value === 0) return formatIDR(0);
  return `${value > 0 ? '+' : '−'}${formatIDR(Math.abs(value))}`;
}

const numberFormatterCache = new Map<string, Intl.NumberFormat>();
function numberFormatter(locale: AppLocale, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = numberFormatterCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(intlLocale(locale), opts);
    numberFormatterCache.set(key, f);
  }
  return f;
}

export function formatNumber(value: number | null | undefined, locale: AppLocale = 'id', maxFractionDigits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return EMPTY;
  return numberFormatter(locale, { maximumFractionDigits: maxFractionDigits }).format(value);
}

/** Ratio 0..1 → "87%" (or "87,5%" with digits=1). */
export function formatPercent(ratio: number | null | undefined, locale: AppLocale = 'id', digits = 0): string {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) return EMPTY;
  return numberFormatter(locale, { style: 'percent', maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(ratio);
}

/** Meters → "12,3 km" (or "850 m" below 1 km). */
export function formatDistance(meters: number | null | undefined, locale: AppLocale = 'id'): string {
  if (meters === null || meters === undefined || Number.isNaN(meters)) return EMPTY;
  if (Math.abs(meters) < 1000) return `${formatNumber(meters, locale, 0)} m`;
  return `${formatNumber(meters / 1000, locale, 1)} km`;
}

/** Kilometres → "12,3 km". */
export function formatKm(km: number | null | undefined, locale: AppLocale = 'id', digits = 1): string {
  if (km === null || km === undefined || Number.isNaN(km)) return EMPTY;
  return `${formatNumber(km, locale, digits)} km`;
}

/** Seconds → "1 j 05 m" (id) / "1 h 05 m" (en); "45 m" below an hour; "30 d"/"30 s" below a minute. */
export function formatDuration(seconds: number | null | undefined, locale: AppLocale = 'id'): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return EMPTY;
  const neg = seconds < 0;
  const s = Math.abs(Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const hUnit = locale === 'en' ? 'h' : 'j';
  const sUnit = locale === 'en' ? 's' : 'd';
  let out: string;
  if (h > 0) out = `${h} ${hUnit} ${String(m).padStart(2, '0')} m`;
  else if (m > 0) out = `${m} m`;
  else out = `${s} ${sUnit}`;
  return neg ? `−${out}` : out;
}

/** Minutes → duration string. */
export function formatMinutes(minutes: number | null | undefined, locale: AppLocale = 'id'): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return EMPTY;
  return formatDuration(minutes * 60, locale);
}

/** Short age for "last ping" style labels: "12 dtk" / "3 mnt" / "2 j" / "4 hr" (id); "12 s" / "3 min" / "2 h" / "4 d" (en). */
export function formatAge(seconds: number | null | undefined, locale: AppLocale = 'id'): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return EMPTY;
  const s = Math.max(0, Math.round(seconds));
  const en = locale === 'en';
  if (s < 60) return `${s} ${en ? 's' : 'dtk'}`;
  if (s < 3600) return `${Math.floor(s / 60)} ${en ? 'min' : 'mnt'}`;
  if (s < 86400) return `${Math.floor(s / 3600)} ${en ? 'h' : 'j'}`;
  return `${Math.floor(s / 86400)} ${en ? 'd' : 'hr'}`;
}

export function formatWeight(kg: number | null | undefined, locale: AppLocale = 'id'): string {
  if (kg === null || kg === undefined || Number.isNaN(kg)) return EMPTY;
  return `${formatNumber(kg, locale, kg < 10 ? 1 : 0)} kg`;
}

export function formatVolume(m3: number | null | undefined, locale: AppLocale = 'id'): string {
  if (m3 === null || m3 === undefined || Number.isNaN(m3)) return EMPTY;
  return `${formatNumber(m3, locale, m3 < 1 ? 3 : 2)} m³`;
}

// ---- dates ---------------------------------------------------------------------------------------

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(locale: AppLocale, tz: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${tz}|${JSON.stringify(opts)}`;
  let f = dtfCache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(intlLocale(locale), { ...opts, timeZone: tz });
    } catch {
      f = new Intl.DateTimeFormat(intlLocale(locale), { ...opts, timeZone: DEFAULT_TZ });
    }
    dtfCache.set(key, f);
  }
  return f;
}

function toDate(iso: ISODateTime | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "07:30" in tz. */
export function formatTime(iso: ISODateTime | null | undefined, tz: string = DEFAULT_TZ, locale: AppLocale = 'id'): string {
  const d = toDate(iso);
  if (!d) return EMPTY;
  return dtf(locale, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d).replace('.', ':');
}

/** "5 Okt 07:30" in tz (year added when not the current year). */
export function formatDateTime(iso: ISODateTime | null | undefined, tz: string = DEFAULT_TZ, locale: AppLocale = 'id'): string {
  const d = toDate(iso);
  if (!d) return EMPTY;
  const sameYear = dtf(locale, tz, { year: 'numeric' }).format(d) === dtf(locale, tz, { year: 'numeric' }).format(new Date());
  const datePart = dtf(locale, tz, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }).format(d);
  return `${datePart} ${formatTime(iso, tz, locale)}`;
}

/** Full timestamp with seconds, for audit trails: "05/10/2026 07:30:12". */
export function formatTimestamp(iso: ISODateTime | null | undefined, tz: string = DEFAULT_TZ, locale: AppLocale = 'id'): string {
  const d = toDate(iso);
  if (!d) return EMPTY;
  return dtf(locale, tz, {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(d).replace(/\./g, ':');
}

/** Calendar date of an instant in tz: "Sen, 5 Okt 2026". */
export function formatDateOfInstant(iso: ISODateTime | null | undefined, tz: string = DEFAULT_TZ, locale: AppLocale = 'id'): string {
  const d = toDate(iso);
  if (!d) return EMPTY;
  return dtf(locale, tz, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

/** A LocalDate ("2026-10-05") is a calendar date, formatted without zone conversion. */
export function formatLocalDate(
  date: LocalDate | null | undefined,
  locale: AppLocale = 'id',
  style: 'short' | 'long' | 'weekday' = 'short',
): string {
  if (!date) return EMPTY;
  const p = parseLocalDate(date);
  if (!p) return date;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day, 12));
  const opts: Intl.DateTimeFormatOptions =
    style === 'long'
      ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
      : style === 'weekday'
        ? { weekday: 'short', day: 'numeric', month: 'short' }
        : { day: 'numeric', month: 'short', year: 'numeric' };
  return dtf(locale, 'UTC', opts).format(d);
}

/** "07:30–08:00" (same day) or "5 Okt 23:30 – 6 Okt 00:30" in tz. */
export function formatTimeRange(
  start: ISODateTime | null | undefined,
  end: ISODateTime | null | undefined,
  tz: string = DEFAULT_TZ,
  locale: AppLocale = 'id',
): string {
  if (!start && !end) return EMPTY;
  if (!start) return `≤ ${formatTime(end, tz, locale)}`;
  if (!end) return `≥ ${formatTime(start, tz, locale)}`;
  const sameDay =
    dtf(locale, tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(start)) ===
    dtf(locale, tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(end));
  if (sameDay) return `${formatTime(start, tz, locale)}–${formatTime(end, tz, locale)}`;
  return `${formatDateTime(start, tz, locale)} – ${formatDateTime(end, tz, locale)}`;
}

/** "3 menit yang lalu" / "in 5 minutes". */
export function formatRelative(iso: ISODateTime | null | undefined, locale: AppLocale = 'id', now: number = Date.now()): string {
  const d = toDate(iso);
  if (!d) return EMPTY;
  const diffS = Math.round((d.getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: 'auto' });
  const abs = Math.abs(diffS);
  if (abs < 45) return rtf.format(diffS, 'second');
  if (abs < 3600) return rtf.format(Math.round(diffS / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diffS / 3600), 'hour');
  return rtf.format(Math.round(diffS / 86400), 'day');
}

/** Bundle of formatters bound to a UI locale and a time zone (see useFormat()). */
export function createFormatters(locale: AppLocale, tz: string = DEFAULT_TZ) {
  return {
    locale,
    tz,
    money: formatIDR,
    moneyCompact: formatIDRCompact,
    moneyDelta: formatIDRDelta,
    number: (v: number | null | undefined, digits = 0) => formatNumber(v, locale, digits),
    percent: (v: number | null | undefined, digits = 0) => formatPercent(v, locale, digits),
    distance: (m: number | null | undefined) => formatDistance(m, locale),
    km: (km: number | null | undefined, digits = 1) => formatKm(km, locale, digits),
    duration: (s: number | null | undefined) => formatDuration(s, locale),
    minutes: (m: number | null | undefined) => formatMinutes(m, locale),
    age: (s: number | null | undefined) => formatAge(s, locale),
    weight: (kg: number | null | undefined) => formatWeight(kg, locale),
    volume: (m3: number | null | undefined) => formatVolume(m3, locale),
    time: (iso: ISODateTime | null | undefined) => formatTime(iso, tz, locale),
    dateTime: (iso: ISODateTime | null | undefined) => formatDateTime(iso, tz, locale),
    timestamp: (iso: ISODateTime | null | undefined) => formatTimestamp(iso, tz, locale),
    dateOfInstant: (iso: ISODateTime | null | undefined) => formatDateOfInstant(iso, tz, locale),
    date: (d: LocalDate | null | undefined, style: 'short' | 'long' | 'weekday' = 'short') => formatLocalDate(d, locale, style),
    timeRange: (a: ISODateTime | null | undefined, b: ISODateTime | null | undefined) => formatTimeRange(a, b, tz, locale),
    relative: (iso: ISODateTime | null | undefined) => formatRelative(iso, locale),
  };
}

export type Formatters = ReturnType<typeof createFormatters>;
