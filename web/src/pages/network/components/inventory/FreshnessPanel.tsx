import { useMemo, useState } from 'react';
import { InfoIcon } from 'lucide-react';
import { useInventoryFreshness } from '@/api/hooks/networkCore';
import type { InventoryFreshness } from '@/api/payloads';
import type { Site } from '@/api/types';
import { Switch } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { useNow } from '@/lib/hooks';
import { FreshnessBadge, SiteKindBadge } from '../badges';
import { useTzFormat } from '../hooks';

/**
 * Per-site freshness of the inventory feed (LG-FR-81): dark stores must update every ≤5 min,
 * other sites nightly. Clicking a site filters the inventory table to it.
 */
export function FreshnessPanel({
  sitesById,
  selectedSiteId,
  onSelectSite,
}: {
  sitesById: Map<string, Site>;
  selectedSiteId: string;
  onSelectSite: (siteId: string) => void;
}) {
  const { t } = useI18n();
  const fmt = useTzFormat();
  const query = useInventoryFreshness();
  const now = useNow(15_000);
  const [staleOnly, setStaleOnly] = useState(false);
  const elapsed = query.dataUpdatedAt ? Math.max(0, (now - query.dataUpdatedAt) / 1000) : 0;

  const rows = useMemo(() => {
    const list = [...(query.data ?? [])];
    // stale first, then the oldest update first
    list.sort((a, b) => Number(b.stale) - Number(a.stale) || (b.age_s ?? Infinity) - (a.age_s ?? Infinity) || a.site_code.localeCompare(b.site_code));
    return list;
  }, [query.data]);
  const staleCount = rows.filter((r) => r.stale).length;
  const visible = staleOnly ? rows.filter((r) => r.stale) : rows;

  return (
    <Card
      title={t('net.inv.freshnessTitle')}
      subtitle={query.data ? t('net.inv.freshnessSummary', { stale: staleCount, total: rows.length }) : undefined}
      padded={false}
      bodyClassName="flex flex-col"
      actions={<Switch size="sm" checked={staleOnly} onChange={setStaleOnly} label={t('net.inv.staleOnly')} />}
    >
      <div className="border-b border-slate-100 p-3">
        <Notice tone="neutral" icon={<InfoIcon className="size-4 text-slate-500" aria-hidden />}>
          {t('net.inv.freshnessRule')}
        </Notice>
      </div>
      {query.isPending ? (
        <SkeletonBlock lines={6} className="p-3" />
      ) : query.isError && !query.data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} compact />
      ) : visible.length === 0 ? (
        <EmptyState compact title={staleOnly ? t('net.inv.noStaleSites') : t('net.inv.noFreshness')} />
      ) : (
        <ul className="scrollbar-thin max-h-[560px] divide-y divide-slate-100 overflow-y-auto" aria-label={t('net.inv.freshnessTitle')}>
          {visible.map((r) => (
            <FreshnessRow
              key={r.site_id}
              row={r}
              site={sitesById.get(r.site_id)}
              age={r.age_s === null ? null : r.age_s + elapsed}
              selected={r.site_id === selectedSiteId}
              onSelect={() => onSelectSite(r.site_id === selectedSiteId ? '' : r.site_id)}
              fmt={fmt}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

function FreshnessRow({
  row,
  site,
  age,
  selected,
  onSelect,
  fmt,
}: {
  row: InventoryFreshness;
  site: Site | undefined;
  age: number | null;
  selected: boolean;
  onSelect: () => void;
  fmt: ReturnType<typeof useTzFormat>;
}) {
  const { t } = useI18n();
  const f = fmt(site?.timezone);
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        title={selected ? t('net.inv.clearSiteFilter') : t('net.inv.filterToSite')}
        className={cn(
          'flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-slate-50',
          selected && 'bg-blue-50/70 hover:bg-blue-50',
          row.stale && !selected && 'bg-red-50/40',
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-medium text-slate-900">{row.site_code}</span>
            <SiteKindBadge kind={row.kind} />
          </span>
          {site?.name && <span className="block truncate text-xs text-slate-500">{site.name}</span>}
          <span className="num block text-xs text-slate-600">
            {row.last_update ? t('net.inv.lastUpdateAgo', { time: f.dateTime(row.last_update), age: f.age(age) }) : t('net.inv.neverUpdated')}
          </span>
        </span>
        <FreshnessBadge stale={row.stale} unknown={!row.last_update} />
      </button>
    </li>
  );
}
