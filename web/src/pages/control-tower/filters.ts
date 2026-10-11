// Map filter state of the control tower, persisted per browser (dispatchers keep their preferred view).
import { useCallback, useMemo } from 'react';
import type { VehicleLiveStatus } from '@/api/types';
import { useLocalStorageState } from '@/lib/hooks';
import { VEHICLE_STATUSES } from './ctUtils';

export interface MapFilters {
  /** Vehicle statuses hidden on the map and in the vehicle list. */
  hiddenStatuses: VehicleLiveStatus[];
  showRoutes: boolean;
  showStops: boolean;
  /** Only open stops with SLA risk at or above the at-risk threshold. */
  onlyAtRisk: boolean;
}

export const DEFAULT_MAP_FILTERS: MapFilters = { hiddenStatuses: [], showRoutes: true, showStops: true, onlyAtRisk: false };

/** Accepts anything read from localStorage and returns a valid filter state. */
export function sanitizeMapFilters(raw: unknown): MapFilters {
  if (!raw || typeof raw !== 'object') return DEFAULT_MAP_FILTERS;
  const r = raw as Record<string, unknown>;
  const hidden = Array.isArray(r.hiddenStatuses)
    ? (r.hiddenStatuses.filter((s): s is VehicleLiveStatus => typeof s === 'string' && (VEHICLE_STATUSES as readonly string[]).includes(s)))
    : [];
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  return {
    hiddenStatuses: [...new Set(hidden)],
    showRoutes: bool(r.showRoutes, DEFAULT_MAP_FILTERS.showRoutes),
    showStops: bool(r.showStops, DEFAULT_MAP_FILTERS.showStops),
    onlyAtRisk: bool(r.onlyAtRisk, DEFAULT_MAP_FILTERS.onlyAtRisk),
  };
}

export function toggleStatus(filters: MapFilters, status: VehicleLiveStatus): MapFilters {
  const hidden = filters.hiddenStatuses.includes(status)
    ? filters.hiddenStatuses.filter((s) => s !== status)
    : [...filters.hiddenStatuses, status];
  return { ...filters, hiddenStatuses: hidden };
}

export function useMapFilters(): [MapFilters, (next: MapFilters | ((prev: MapFilters) => MapFilters)) => void] {
  const [stored, setStored] = useLocalStorageState<unknown>('lg.ct.mapFilters', DEFAULT_MAP_FILTERS);
  const filters = useMemo(() => sanitizeMapFilters(stored), [stored]);
  const set = useCallback(
    (next: MapFilters | ((prev: MapFilters) => MapFilters)) =>
      setStored((prev: unknown) => (typeof next === 'function' ? next(sanitizeMapFilters(prev)) : next)),
    [setStored],
  );
  return [filters, set];
}
