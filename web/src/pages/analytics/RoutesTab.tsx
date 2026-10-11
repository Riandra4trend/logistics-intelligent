import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { EyeOffIcon, HistoryIcon } from 'lucide-react';
import { useRouteMetrics } from '@/api/hooks/analytics';
import type { RouteMetrics } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { SearchInput } from '@/components/ui/form';
import { Toolbar } from '@/components/ui/layout';
import { BeforeAfter } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import type { DateRangeState } from './useDateRange';
import { useStickyData } from './useStickyData';

/** Planned vs actual per route (GET /analytics/routes) with a link to the replay (LG-FR-70/71). */
export function RoutesTab({ range }: { range: DateRangeState }) {
  const { t } = useI18n();
  const f = useFormat();
  const { can } = usePermissions();
  const { depotId } = useDepot();
  const location = useLocation();
  const query = useRouteMetrics(range.query ?? {}, !!range.query);
  const sticky = useStickyData(query.data, depotId ?? '');
  const [search, setSearch] = useState('');
  const failed = query.isError && !query.data;
  // The replay page links back to exactly this view (tab + date range).
  const backState = { from: `${location.pathname}${location.search}` };

  const rows = useMemo(() => {
    if (!sticky.data) return undefined;
    const q = search.trim().toLowerCase();
    if (!q) return sticky.data;
    return sticky.data.filter(
      (r) => r.driver_name.toLowerCase().includes(q) || r.vehicle_plate.toLowerCase().includes(q) || r.date.includes(q),
    );
  }, [sticky.data, search]);

  const columns: Column<RouteMetrics>[] = [
    { key: 'date', header: t('common.date'), cell: (r) => <span className="whitespace-nowrap">{f.date(r.date, 'weekday')}</span>, sortValue: (r) => r.date },
    { key: 'driver', header: t('common.driver'), cell: (r) => <span className="font-medium text-slate-900">{r.driver_name}</span>, sortValue: (r) => r.driver_name },
    { key: 'plate', header: t('an.routes.plate'), cell: (r) => <span className="num whitespace-nowrap">{r.vehicle_plate}</span>, sortValue: (r) => r.vehicle_plate },
    {
      key: 'km',
      header: t('an.routes.km'),
      align: 'right',
      cell: (r) => <BeforeAfter before={r.planned_km} after={r.actual_km} format={(v) => f.km(v)} lowerIsBetter />,
      sortValue: (r) => r.actual_km,
    },
    {
      key: 'efficiency',
      header: t('an.routes.efficiency'),
      align: 'right',
      cell: (r) => f.percent(r.efficiency),
      sortValue: (r) => r.efficiency,
    },
    { key: 'stops', header: t('common.stops'), align: 'right', cell: (r) => f.number(r.stops), sortValue: (r) => r.stops },
    { key: 'delivered', header: t('an.routes.delivered'), align: 'right', cell: (r) => f.number(r.delivered), sortValue: (r) => r.delivered },
    { key: 'failed', header: t('an.routes.failed'), align: 'right', cell: (r) => f.number(r.failed), sortValue: (r) => r.failed },
    { key: 'late', header: t('an.routes.late'), align: 'right', cell: (r) => f.number(r.late), sortValue: (r) => r.late },
    {
      key: 'duration',
      header: t('an.routes.duration'),
      align: 'right',
      cell: (r) => <BeforeAfter before={r.planned_duration_min} after={r.actual_duration_min} format={(v) => f.minutes(v)} lowerIsBetter />,
      sortValue: (r) => r.actual_duration_min,
    },
    {
      key: 'replay',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      cell: (r) => (
        <Link
          to={`/analytics/replay/${encodeURIComponent(r.route_id)}`}
          state={backState}
          className="inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap text-blue-700 hover:underline"
          aria-label={t('an.routes.replayAria', { driver: r.driver_name, date: f.date(r.date) })}
        >
          <HistoryIcon className="size-3.5" aria-hidden />
          {t('an.routes.replay')}
        </Link>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {!can('analyticsNamed') && (
        <Notice tone="info" icon={<EyeOffIcon className="size-4" aria-hidden />} title={t('an.drivers.anonymizedTitle')}>
          {t('an.routes.anonymizedBody')}
        </Notice>
      )}
      <Toolbar>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t('an.routes.search')}
          aria-label={t('an.routes.search')}
          clearLabel={t('common.clear')}
          className="w-72"
        />
        {rows && !failed && (
          <span className="num self-center text-xs text-slate-500">{t('an.routes.count', { count: f.number(rows.length) })}</span>
        )}
      </Toolbar>
      <DataTable
        columns={columns}
        rows={failed ? undefined : rows}
        rowKey={(r) => r.route_id}
        isLoading={!failed && !sticky.data}
        error={failed ? query.error : undefined}
        onRetry={() => void query.refetch()}
        isFetching={sticky.stale || (query.isFetching && !!query.data)}
        initialSort={{ key: 'date', dir: 'desc' }}
        caption={t('an.tab.routes')}
        emptyTitle={search ? t('common.emptyFiltered') : t('an.routes.empty')}
        dense
        className="max-h-[640px]"
      />
      <p className="text-xs text-slate-500">{t('an.routes.legend')}</p>
    </div>
  );
}
