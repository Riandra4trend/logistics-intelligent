import { memo } from 'react';
import { StopStatusBadge } from '@/components/domain/statusBadges';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { signed } from '../compare';
import { ETA_MAE_TARGET_MIN } from '../targets';
import { delayClass, type DelayClass, type ReplayStopRow } from './replayMath';

/** Minor delays up to the ETA accuracy target (PRD: MAE ≤ 10 min); above that a stop is clearly late. */
const MINOR_DELAY_MAX_MIN = ETA_MAE_TARGET_MIN;

const DELAY_CLASS: Record<DelayClass, string> = {
  onTime: 'text-green-700',
  minor: 'text-amber-700',
  major: 'font-medium text-red-700',
};

/** Planned vs actual arrival per stop; a row selects the stop on the map and moves the clock to its arrival. */
export const ReplayStopsTable = memo(function ReplayStopsTable({
  rows,
  tz,
  selectedId,
  onSelect,
}: {
  rows: ReplayStopRow[];
  tz: string;
  selectedId: string | null;
  onSelect: (row: ReplayStopRow) => void;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat(tz);
  const minutes = (abs: number) => t('an.eta.minutes', { value: f.number(abs) });

  const columns: Column<ReplayStopRow>[] = [
    {
      key: 'planned',
      header: t('replay.col.plannedSeq'),
      align: 'right',
      cell: (r) => f.number(r.sequence_planned),
      sortValue: (r) => r.sequence_planned,
      className: 'w-20',
    },
    {
      key: 'actual',
      header: t('replay.col.actualSeq'),
      align: 'right',
      cell: (r) => (
        <span className={cn(r.sequence_actual !== null && r.sequence_actual !== r.sequence_planned && 'font-medium text-slate-900')}>
          {r.sequence_actual === null ? EMPTY : f.number(r.sequence_actual)}
        </span>
      ),
      sortValue: (r) => r.sequence_actual,
      className: 'w-20',
    },
    {
      key: 'stop',
      header: t('replay.col.stop'),
      cell: (r) =>
        r.stop ? (
          <span className="flex min-w-0 flex-col">
            <span className="font-medium text-slate-900">{r.stop.order_ref ?? tOr(`enum.stopKind.${r.stop.kind}`, r.stop.kind)}</span>
            <span className="max-w-72 truncate text-xs text-slate-500" title={r.stop.address}>
              {r.stop.area_name ? `${r.stop.area_name} · ${r.stop.address}` : r.stop.address}
            </span>
          </span>
        ) : (
          <span className="text-slate-500">{t('replay.unknownStop')}</span>
        ),
      sortValue: (r) => r.stop?.order_ref ?? r.stop?.address ?? '',
    },
    { key: 'status', header: t('common.status'), cell: (r) => <StopStatusBadge status={r.status} />, sortValue: (r) => r.status },
    {
      key: 'plannedArrival',
      header: t('replay.col.plannedArrival'),
      align: 'right',
      cell: (r) => f.time(r.planned_arrival),
      sortValue: (r) => r.planned_arrival,
    },
    {
      key: 'actualArrival',
      header: t('replay.col.actualArrival'),
      align: 'right',
      cell: (r) => f.time(r.actual_arrival),
      sortValue: (r) => r.actual_arrival,
    },
    {
      key: 'delay',
      header: t('replay.col.delay'),
      align: 'right',
      cell: (r) => {
        // Whole minutes; the colour follows the shown value.
        const delay = r.delay_min === null || !Number.isFinite(r.delay_min) ? null : Math.round(r.delay_min);
        const cls = delayClass(delay, MINOR_DELAY_MAX_MIN);
        return <span className={cls ? DELAY_CLASS[cls] : 'text-slate-500'}>{signed(delay, minutes)}</span>;
      },
      sortValue: (r) => r.delay_min,
    },
  ];

  return (
    <div className="flex flex-col">
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.route_stop_id}
        onRowClick={onSelect}
        selectedKey={selectedId}
        dense
        caption={t('replay.stopsTitle')}
        emptyTitle={t('replay.noStops')}
        className="max-h-[520px] rounded-none border-0"
      />
      <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
        {t('replay.delayLegend', { minor: f.number(MINOR_DELAY_MAX_MIN) })}
      </p>
    </div>
  );
});
