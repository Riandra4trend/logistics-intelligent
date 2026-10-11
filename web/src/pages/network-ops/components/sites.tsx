// Site lookups shared by the network-ops pages: id → Site (code, name, timezone), per-site
// formatters (times render in the site's own time zone) and a compact "CODE name" label.
import { useMemo } from 'react';
import { useSites, useSkus } from '@/api/hooks/networkCore';
import type { ID, Site, Sku } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { createFormatters, EMPTY, type Formatters } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { cn } from '@/components/ui/cn';

export interface SiteIndex {
  list: Site[];
  byId: Map<ID, Site>;
  isPending: boolean;
}

/** All network sites (GET /network/sites, shared cache with SiteSelect). */
export function useSiteIndex(): SiteIndex {
  const q = useSites({});
  return useMemo(() => {
    const list = q.data ?? [];
    return { list, byId: new Map(list.map((s) => [s.id, s])), isPending: q.isPending };
  }, [q.data, q.isPending]);
}

export interface SkuIndex {
  list: Sku[];
  byId: Map<ID, Sku>;
  byCode: Map<string, Sku>;
  isPending: boolean;
}

export function useSkuIndex(enabled = true): SkuIndex {
  const q = useSkus({}, enabled);
  return useMemo(() => {
    const list = q.data ?? [];
    return {
      list,
      byId: new Map(list.map((s) => [s.id, s])),
      byCode: new Map(list.map((s) => [s.code, s])),
      isPending: q.isPending,
    };
  }, [q.data, q.isPending]);
}

/**
 * Formatters bound to a site's time zone. Several dark stores can share one board, so each row
 * formats with its own site's zone; unknown sites fall back to the default zone.
 */
export function useSiteFormatters(index: SiteIndex): (siteId: ID | null | undefined) => Formatters {
  const { locale } = useI18n();
  const fallback = useFormat();
  return useMemo(() => {
    const cache = new Map<string, Formatters>();
    return (siteId: ID | null | undefined) => {
      const tz = siteId ? index.byId.get(siteId)?.timezone : undefined;
      if (!tz) return fallback;
      let f = cache.get(tz);
      if (!f) {
        f = createFormatters(locale, tz);
        cache.set(tz, f);
      }
      return f;
    };
  }, [index, locale, fallback]);
}

/** "DC-BDG  Gudang Bandung" (code emphasised, name muted). Falls back to the given code. */
export function SiteLabel({
  id,
  code,
  index,
  showName = true,
  className,
}: {
  id?: ID | null;
  code?: string | null;
  index: SiteIndex;
  showName?: boolean;
  className?: string;
}) {
  const site = id ? index.byId.get(id) : undefined;
  const c = site?.code ?? code;
  if (!c) return <span className="text-slate-500">{EMPTY}</span>;
  return (
    <span className={cn('inline-flex min-w-0 items-baseline gap-1.5', className)} title={site ? `${site.code} · ${site.name}` : c}>
      <span className="font-medium whitespace-nowrap text-slate-900">{c}</span>
      {showName && site && <span className="truncate text-xs text-slate-500">{site.name}</span>}
    </span>
  );
}

/** Site code only (for compact cells), or the fallback code / en dash. */
export function siteCode(index: SiteIndex, id: ID | null | undefined, fallback?: string | null): string {
  if (id) {
    const s = index.byId.get(id);
    if (s) return s.code;
  }
  return fallback ?? EMPTY;
}
