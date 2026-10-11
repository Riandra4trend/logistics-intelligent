// Order list filters live in the URL (?status=…&q=…&page=…) so every view is linkable.
// Pure parse / patch functions (unit-tested) + a thin hook over useSearchParams.
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { OrderStatus } from '@/api/types';
import { ORDER_STATUSES, isLocalDate } from '../shared/orderUtils';

export const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];
export const DEFAULT_PAGE_SIZE = 50;

export interface OrderListParams {
  statuses: OrderStatus[];
  serviceType: string;
  q: string;
  atRisk: boolean;
  waveId: string;
  /** "Semua tanggal": drop the date filter. */
  allDates: boolean;
  /** Date carried by the URL; applied to the top-bar date when the page opens. */
  date: string | null;
  page: number;
  pageSize: number;
}

export type ParamKey = 'status' | 'service_type' | 'q' | 'at_risk' | 'wave_id' | 'all_dates' | 'date' | 'page' | 'page_size';
export type ParamPatch = Partial<Record<ParamKey, string | null>>;

/** Changing any of these resets the page to 1. */
const FILTER_KEYS: readonly ParamKey[] = ['status', 'service_type', 'q', 'at_risk', 'wave_id', 'all_dates', 'date', 'page_size'];

function positiveInt(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= 1 ? n : null;
}

function isTrue(value: string | null): boolean {
  return value === '1' || value === 'true';
}

export function parseOrderListParams(sp: URLSearchParams): OrderListParams {
  const statuses = (sp.get('status') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is OrderStatus => (ORDER_STATUSES as readonly string[]).includes(s));
  const size = positiveInt(sp.get('page_size'));
  const date = sp.get('date');
  return {
    statuses: [...new Set(statuses)],
    serviceType: sp.get('service_type') ?? '',
    q: sp.get('q') ?? '',
    atRisk: isTrue(sp.get('at_risk')),
    waveId: sp.get('wave_id') ?? '',
    allDates: isTrue(sp.get('all_dates')),
    date: isLocalDate(date) ? date : null,
    page: positiveInt(sp.get('page')) ?? 1,
    pageSize: size !== null && PAGE_SIZE_OPTIONS.includes(size) ? size : DEFAULT_PAGE_SIZE,
  };
}

/**
 * Applies a patch to the search params. Empty / null values and defaults are removed so URLs stay short.
 * A filter change resets the page unless `keepPage` (or the patch sets the page itself).
 */
export function applyParamPatch(prev: URLSearchParams, patch: ParamPatch, keepPage = false): URLSearchParams {
  const next = new URLSearchParams(prev);
  let filterChanged = false;
  for (const [key, value] of Object.entries(patch) as [ParamKey, string | null | undefined][]) {
    const normalized = value === undefined || value === null || value === '' ? null : value;
    if ((next.get(key) ?? null) === normalized) continue;
    if (normalized === null) next.delete(key);
    else next.set(key, normalized);
    if (FILTER_KEYS.includes(key)) filterChanged = true;
  }
  if (filterChanged && !keepPage && !('page' in patch)) next.delete('page');
  if (next.get('page') === '1') next.delete('page');
  if (next.get('page_size') === String(DEFAULT_PAGE_SIZE)) next.delete('page_size');
  return next;
}

export function hasActiveFilters(p: OrderListParams): boolean {
  return p.statuses.length > 0 || !!p.serviceType || !!p.q || p.atRisk || !!p.waveId || p.allDates;
}

/** URL-backed list filters. Updates replace the history entry (filters are not navigation steps). */
export function useOrderListParams() {
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseOrderListParams(searchParams), [searchParams]);
  const update = useCallback(
    (patch: ParamPatch, keepPage = false) => {
      setSearchParams((prev) => applyParamPatch(prev, patch, keepPage), { replace: true });
    },
    [setSearchParams],
  );
  return { params, update };
}
