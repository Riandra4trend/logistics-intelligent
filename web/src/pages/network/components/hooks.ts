// React hooks shared by the network pages.
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSites, useSkus } from '@/api/hooks/networkCore';
import type { Site, Sku } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { createFormatters, type Formatters } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';

const NO_SITES: Site[] = [];
const NO_SKUS: Sku[] = [];

/** Every site (GET /network/sites, shared cache with SiteSelect), sorted by code, plus an id index. */
export function useSiteIndex() {
  const query = useSites({});
  const raw = query.data ?? NO_SITES;
  const sites = useMemo(() => [...raw].sort((a, b) => a.code.localeCompare(b.code)), [raw]);
  const byId = useMemo(() => new Map(sites.map((s) => [s.id, s] as const)), [sites]);
  return { query, sites, byId };
}

/** Every SKU (GET /network/skus), sorted by code, plus id and code indexes. */
export function useSkuIndex(enabled = true) {
  const query = useSkus({}, enabled);
  const raw = query.data ?? NO_SKUS;
  const skus = useMemo(() => [...raw].sort((a, b) => a.code.localeCompare(b.code)), [raw]);
  const byId = useMemo(() => new Map(skus.map((s) => [s.id, s] as const)), [skus]);
  const byCode = useMemo(() => new Map(skus.map((s) => [s.code, s] as const)), [skus]);
  return { query, skus, byId, byCode };
}

/**
 * Formatters for arbitrary site time zones (rows from several sites in one table):
 *   const fmt = useTzFormat(); fmt(site?.timezone).dateTime(iso)
 * Falls back to the default formatter (depot / Asia/Jakarta) when the zone is unknown.
 */
export function useTzFormat(): (tz?: string | null) => Formatters {
  const { locale } = useI18n();
  const base = useFormat();
  return useMemo(() => {
    const cache = new Map<string, Formatters>();
    return (tz?: string | null) => {
      if (!tz) return base;
      let f = cache.get(tz);
      if (!f) {
        f = createFormatters(locale, tz);
        cache.set(tz, f);
      }
      return f;
    };
  }, [locale, base]);
}

export type UrlPatch = Record<string, string | number | null | undefined>;

/**
 * Several URL search params as page state, updated atomically (a filter change and the page reset
 * land in ONE navigation, so nothing is lost). Empty / null values remove the param.
 */
export function useUrlParams(): [URLSearchParams, (patch: UrlPatch) => void] {
  const [params, setParams] = useSearchParams();
  const update = useCallback(
    (patch: UrlPatch) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === undefined || v === '') next.delete(k);
            else next.set(k, String(v));
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return [params, update];
}
