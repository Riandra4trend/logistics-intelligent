import type { MetricsSummary } from '@/api/types';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { ON_TIME_TARGET } from './targets';

export type SeriesRow = MetricsSummary['series'][number];

/** Table twin of the per-day charts (same rows the charts plot). */
export function SeriesTable({ rows, caption }: { rows: SeriesRow[]; caption: string }) {
  const { t } = useI18n();
  const f = useFormat();
  const columns: Column<SeriesRow>[] = [
    { key: 'date', header: t('common.date'), cell: (r) => f.date(r.date, 'weekday'), sortValue: (r) => r.date },
    { key: 'delivered', header: t('an.series.delivered'), align: 'right', cell: (r) => f.number(r.delivered), sortValue: (r) => r.delivered },
    { key: 'failed', header: t('an.series.failed'), align: 'right', cell: (r) => f.number(r.failed), sortValue: (r) => r.failed },
    { key: 'late', header: t('an.series.late'), align: 'right', cell: (r) => f.number(r.late), sortValue: (r) => r.late },
    {
      key: 'onTime',
      header: t('an.series.onTimeRate'),
      align: 'right',
      cell: (r) => (
        <span className={cn(r.on_time_rate !== null && r.on_time_rate < ON_TIME_TARGET && 'font-medium text-red-700')}>{f.percent(r.on_time_rate, 1)}</span>
      ),
      sortValue: (r) => r.on_time_rate,
    },
    { key: 'km', header: t('an.series.km'), align: 'right', cell: (r) => f.km(r.km), sortValue: (r) => r.km },
    { key: 'cost', header: t('an.series.cost'), align: 'right', cell: (r) => f.money(r.cost), sortValue: (r) => r.cost },
  ];
  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(r) => r.date}
      caption={caption}
      dense
      className="max-h-[420px]"
      emptyTitle={t('an.chart.noSeries')}
    />
  );
}
