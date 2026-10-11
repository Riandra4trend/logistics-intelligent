// Pure helpers for the demand-forecast page (LG-FR-91).
import type { ForecastData } from '@/api/payloads';
import type { ID, LocalDate } from '@/api/types';

export interface ForecastRow {
  date: LocalDate;
  /** Observed sales (history). */
  actual: number | null;
  /** Median forecast (q50). */
  forecast: number | null;
  lo: number | null;
  hi: number | null;
  /** [lo, hi] for the Recharts range area. */
  band: [number, number] | null;
}

/** History and forecast points of one site × SKU merged by date, ascending. */
export function mergeForecast(history: ForecastData['history'], series: ForecastData['series']): ForecastRow[] {
  const byDate = new Map<LocalDate, ForecastRow>();
  const row = (date: LocalDate) => {
    let r = byDate.get(date);
    if (!r) {
      r = { date, actual: null, forecast: null, lo: null, hi: null, band: null };
      byDate.set(date, r);
    }
    return r;
  };
  for (const h of history) row(h.date).actual = h.qty;
  for (const s of series) {
    const r = row(s.date);
    r.forecast = s.qty;
    r.lo = s.lo;
    r.hi = s.hi;
    r.band = [s.lo, s.hi];
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export interface SeriesTotals {
  days: number;
  total: number;
  lo: number;
  hi: number;
  first: LocalDate | null;
  last: LocalDate | null;
}

export function seriesTotals(series: ForecastData['series']): SeriesTotals {
  const dates = series.map((s) => s.date).sort();
  return {
    days: new Set(dates).size,
    total: series.reduce((sum, s) => sum + s.qty, 0),
    lo: series.reduce((sum, s) => sum + s.lo, 0),
    hi: series.reduce((sum, s) => sum + s.hi, 0),
    first: dates[0] ?? null,
    last: dates[dates.length - 1] ?? null,
  };
}

/** SKUs that have forecast points in a (site-filtered) response, with their total forecast, largest first. */
export function skuTotals(series: ForecastData['series']): { skuId: ID; total: number }[] {
  const map = new Map<ID, number>();
  for (const s of series) map.set(s.sku_id, (map.get(s.sku_id) ?? 0) + s.qty);
  return [...map.entries()].map(([skuId, total]) => ({ skuId, total })).sort((a, b) => b.total - a.total);
}

// ---- recently run forecasts kept in this browser (fallback for GET /network/forecasts) -----------

export interface RecentForecast {
  id: ID;
  /** When the run finished (ISO). */
  at: string;
  start: LocalDate;
  horizon: number;
  /** Number of sites / SKUs requested; 0 = all. */
  sites: number;
  skus: number;
}

export const RECENT_KEY = 'lg.net.recentForecasts';
export const RECENT_MAX = 10;

/** Values read back from localStorage are untrusted: keep well-formed entries only. */
export function sanitizeRecent(v: unknown): RecentForecast[] {
  if (!Array.isArray(v)) return [];
  const out: RecentForecast[] = [];
  for (const x of v) {
    if (!x || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || typeof r.at !== 'string' || typeof r.start !== 'string') continue;
    out.push({
      id: r.id,
      at: r.at,
      start: r.start,
      horizon: typeof r.horizon === 'number' ? r.horizon : 0,
      sites: typeof r.sites === 'number' ? r.sites : 0,
      skus: typeof r.skus === 'number' ? r.skus : 0,
    });
    if (out.length >= RECENT_MAX) break;
  }
  return out;
}

export function isForecastJobResult(v: unknown): v is { forecast_id: ID } {
  return !!v && typeof v === 'object' && typeof (v as { forecast_id?: unknown }).forecast_id === 'string';
}
