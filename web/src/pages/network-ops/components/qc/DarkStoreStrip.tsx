import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { StoreIcon } from 'lucide-react';
import type { DarkStoreStatus, ID } from '@/api/types';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { FRESHNESS_COLORS } from '@/lib/status';
import { useFormat } from '@/lib/useFormat';

/** Live dark-store status cards (GET /network/qc/dark-stores, 15 s + WS); a card filters the page. */
export function DarkStoreStrip({
  query,
  selectedId,
  onSelect,
  colors,
}: {
  query: UseQueryResult<DarkStoreStatus[]>;
  selectedId: ID | undefined;
  onSelect: (id: ID | null) => void;
  colors: Map<ID, string>;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const list = [...(query.data ?? [])].sort((a, b) => a.site.code.localeCompare(b.site.code));

  let body: ReactNode;
  if (query.isPending) {
    body = (
      <div className="flex gap-2 overflow-hidden" role="status" aria-label={t('common.loading')}>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-36 w-64 shrink-0 rounded-lg" />
        ))}
      </div>
    );
  } else if (query.isError && !query.data) {
    body = (
      <div className="rounded-lg border border-slate-200 bg-white">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} compact />
      </div>
    );
  } else if (list.length === 0) {
    body = (
      <div className="rounded-lg border border-slate-200 bg-white">
        <EmptyState compact icon={<StoreIcon className="size-6" aria-hidden />} title={t('netops.qc.noDarkStores')} description={t('netops.qc.noDarkStoresHint')} />
      </div>
    );
  } else {
    body = (
      <div className="scrollbar-thin flex gap-2 overflow-x-auto pb-1">
        {list.map((s) => {
          const selected = s.site.id === selectedId;
          return (
            <button
              key={s.site.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(selected ? null : s.site.id)}
              className={cn(
                'flex w-64 shrink-0 flex-col rounded-lg border bg-white p-2.5 text-left transition-colors hover:border-slate-400',
                selected ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200',
              )}
            >
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors.get(s.site.id) }} />
                    {s.site.code}
                  </span>
                  <span className="block truncate text-xs text-slate-500">{s.site.name}</span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5">
                  {s.inventory_stale && <StatusBadge color={FRESHNESS_COLORS.stale} label={t('netops.qc.staleStock')} />}
                  {s.shrink_factor < 1 && <Badge tone="warning">{t('netops.qc.areaShrunk')}</Badge>}
                </span>
              </span>
              <span className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                <Metric label={t('netops.qc.pickerQueue')} value={f.number(s.picker_queue)} sub={t('netops.qc.activePickers', { count: f.number(s.active_pickers) })} />
                <Metric
                  label={t('netops.qc.riders')}
                  value={t('netops.qc.ridersIdle', { count: f.number(s.riders_idle) })}
                  sub={t('netops.qc.ridersBusy', { count: f.number(s.riders_busy) })}
                />
                <Metric label={t('netops.qc.openOrders')} value={f.number(s.orders_open)} sub={t('netops.qc.todayCount', { count: f.number(s.orders_today) })} />
                <Metric label={t('netops.qc.onTimeToday')} value={f.percent(s.on_time_rate_today)} />
                <Metric label={t('netops.qc.radius')} value={f.km(s.serviceable_radius_km)} />
                <Metric label={t('netops.qc.shrinkFactor')} value={`×${f.number(s.shrink_factor, 2)}`} />
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <section aria-labelledby="qc-dark-stores" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id="qc-dark-stores" className="text-sm font-semibold text-slate-900">
          {t('netops.qc.darkStores')}
          {query.data && <span className="num ml-1 font-normal text-slate-500">({list.length})</span>}
        </h2>
        <div className="flex items-center gap-2">
          {query.dataUpdatedAt > 0 && (
            <span className="text-xs text-slate-500">{t('common.lastUpdated', { time: f.time(new Date(query.dataUpdatedAt).toISOString()) })}</span>
          )}
          {selectedId && (
            <Button size="sm" variant="ghost" onClick={() => onSelect(null)}>
              {t('netops.qc.allStores')}
            </Button>
          )}
        </div>
      </div>
      {body}
    </section>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-2xs text-slate-500">{label}</span>
      <span className="num truncate font-medium text-slate-900">
        {value}
        {sub && <span className="ml-1 font-normal text-slate-500">{sub}</span>}
      </span>
    </span>
  );
}
