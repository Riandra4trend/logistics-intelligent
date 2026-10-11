import { useMemo, useState } from 'react';
import { EyeOffIcon } from 'lucide-react';
import { useDriverMetrics } from '@/api/hooks/analytics';
import type { DriverMetrics } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { SearchInput } from '@/components/ui/form';
import { Toolbar } from '@/components/ui/layout';
import { UtilizationBar } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { cn } from '@/components/ui/cn';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { ON_TIME_TARGET } from './targets';
import type { DateRangeState } from './useDateRange';
import { useStickyData } from './useStickyData';

type DriverRow = DriverMetrics & { key: string };

/** Per-driver performance (GET /analytics/drivers). Names are anonymized by the server for dispatchers. */
export function DriversTab({ range }: { range: DateRangeState }) {
  const { t } = useI18n();
  const f = useFormat();
  const { can } = usePermissions();
  const { depotId } = useDepot();
  const query = useDriverMetrics(range.query ?? {}, !!range.query);
  const sticky = useStickyData(query.data, depotId ?? '');
  const [search, setSearch] = useState('');
  const named = can('analyticsNamed');
  // A failed refetch must surface the error, not the previous range's rows.
  const failed = query.isError && !query.data;

  const rows = useMemo<DriverRow[] | undefined>(() => {
    if (!sticky.data) return undefined;
    const q = search.trim().toLowerCase();
    return sticky.data
      .map((d, i) => ({ ...d, key: d.driver_id ?? `anon-${i}-${d.driver_name}` }))
      .filter((d) => !q || d.driver_name.toLowerCase().includes(q));
  }, [sticky.data, search]);

  const columns: Column<DriverRow>[] = [
    {
      key: 'name',
      header: t('common.driver'),
      cell: (d) => <span className="font-medium text-slate-900">{d.driver_name}</span>,
      sortValue: (d) => d.driver_name,
    },
    { key: 'shifts', header: t('an.drivers.shifts'), align: 'right', cell: (d) => f.number(d.shifts), sortValue: (d) => d.shifts },
    {
      key: 'deliveries',
      header: t('an.drivers.deliveries'),
      align: 'right',
      cell: (d) => f.number(d.deliveries),
      sortValue: (d) => d.deliveries,
    },
    { key: 'failed', header: t('an.drivers.failed'), align: 'right', cell: (d) => f.number(d.failed), sortValue: (d) => d.failed },
    { key: 'late', header: t('an.drivers.late'), align: 'right', cell: (d) => f.number(d.late), sortValue: (d) => d.late },
    {
      key: 'onTime',
      header: t('an.drivers.onTimeRate'),
      align: 'right',
      cell: (d) => (
        <span className={cn(d.on_time_rate !== null && d.on_time_rate < ON_TIME_TARGET && 'font-medium text-red-700')}>
          {f.percent(d.on_time_rate, 1)}
        </span>
      ),
      sortValue: (d) => d.on_time_rate,
    },
    { key: 'km', header: t('an.drivers.km'), align: 'right', cell: (d) => f.km(d.km), sortValue: (d) => d.km },
    {
      key: 'stopsPerShift',
      header: t('an.drivers.avgStopsPerShift'),
      align: 'right',
      cell: (d) => f.number(d.avg_stops_per_shift, 1),
      sortValue: (d) => d.avg_stops_per_shift,
    },
    {
      key: 'utilization',
      header: t('an.drivers.utilization'),
      align: 'right',
      cell: (d) => (
        <span className="inline-flex items-center justify-end gap-2">
          <UtilizationBar value={d.utilization} className="w-16" label={t('an.drivers.utilizationAria', { value: f.percent(d.utilization) })} />
          <span className="w-10 text-right">{f.percent(d.utilization)}</span>
        </span>
      ),
      sortValue: (d) => d.utilization,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {!named && (
        <Notice tone="info" icon={<EyeOffIcon className="size-4" aria-hidden />} title={t('an.drivers.anonymizedTitle')}>
          {t('an.drivers.anonymizedBody')}
        </Notice>
      )}
      <Toolbar>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t('an.drivers.search')}
          aria-label={t('an.drivers.search')}
          clearLabel={t('common.clear')}
          className="w-64"
        />
        {rows && !failed && (
          <span className="num self-center text-xs text-slate-500">{t('an.drivers.count', { count: f.number(rows.length) })}</span>
        )}
      </Toolbar>
      <DataTable
        columns={columns}
        rows={failed ? undefined : rows}
        rowKey={(d) => d.key}
        isLoading={!failed && !sticky.data}
        error={failed ? query.error : undefined}
        onRetry={() => void query.refetch()}
        isFetching={sticky.stale || (query.isFetching && !!query.data)}
        initialSort={{ key: 'deliveries', dir: 'desc' }}
        caption={t('an.tab.drivers')}
        emptyTitle={search ? t('common.emptyFiltered') : t('an.drivers.empty')}
        className="max-h-[640px]"
      />
    </div>
  );
}
