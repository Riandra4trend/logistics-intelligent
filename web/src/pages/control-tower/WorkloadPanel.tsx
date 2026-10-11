// "Beban kerja" tab (LG-FR-61): Kpis.driver_workload. Selecting a row selects the driver's vehicle.
import type { UseQueryResult } from '@tanstack/react-query';
import type { Kpis } from '@/api/types';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { ProgressBar, UtilizationBar } from '@/components/ui/metrics';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { ratio } from './ctUtils';
import type { ControlTowerData, Selection } from './useControlTowerData';

type Workload = Kpis['driver_workload'][number];

export function WorkloadPanel({
  query,
  data,
  onSelect,
}: {
  query: UseQueryResult<Kpis>;
  data: ControlTowerData;
  onSelect: (sel: Selection) => void;
}) {
  const { t } = useI18n();
  const f = useFormat();

  const columns: Column<Workload>[] = [
    {
      key: 'driver',
      header: t('common.driver'),
      cell: (w) => <span className="font-medium text-slate-900">{w.driver_name}</span>,
      sortValue: (w) => w.driver_name,
    },
    {
      key: 'stops',
      header: t('common.stops'),
      align: 'right',
      className: 'w-24',
      sortValue: (w) => ratio(w.stops_done, w.stops_total) ?? -1,
      cell: (w) => (
        <div className="flex flex-col items-end gap-1">
          <span>{t('ct.vehicles.stopsProgress', { done: f.number(w.stops_done), total: f.number(w.stops_total) })}</span>
          <ProgressBar
            value={ratio(w.stops_done, w.stops_total)}
            height="h-1"
            className="w-16"
            label={t('ct.vehicles.progressLabel', { pct: f.percent(ratio(w.stops_done, w.stops_total)) })}
          />
        </div>
      ),
    },
    {
      key: 'hours',
      header: t('ct.workload.hours'),
      align: 'right',
      sortValue: (w) => w.hours_elapsed,
      cell: (w) => (
        <span className="whitespace-nowrap" title={t('ct.workload.hoursTitle')}>
          {f.duration(w.hours_elapsed * 3600)}
          <span className="text-slate-500"> / {f.duration(w.hours_planned * 3600)}</span>
        </span>
      ),
    },
    {
      key: 'util',
      header: t('common.utilization'),
      align: 'right',
      className: 'w-20',
      sortValue: (w) => w.utilization,
      cell: (w) => (
        <div className="flex flex-col items-end gap-1">
          <span>{f.percent(w.utilization)}</span>
          <UtilizationBar value={w.utilization} className="w-14" label={t('ct.workload.utilLabel', { pct: f.percent(w.utilization) })} />
        </div>
      ),
    },
  ];

  const selectDriver = (w: Workload) => {
    const v = data.vehicleByDriver.get(w.driver_id);
    if (v) onSelect({ kind: 'vehicle', id: v.vehicle_id });
    else toast.info(t('ct.workload.noVehicle', { name: w.driver_name }));
  };

  return (
    <div className="flex flex-col gap-2 p-2">
      <p className="px-1 text-2xs text-slate-500">{t('ct.workload.hint')}</p>
      <DataTable
        columns={columns}
        rows={query.data?.driver_workload}
        rowKey={(w) => w.driver_id}
        isLoading={query.isPending}
        error={query.isError ? query.error : undefined}
        onRetry={() => void query.refetch()}
        emptyTitle={t('ct.workload.emptyTitle')}
        emptyDescription={t('ct.workload.emptyBody')}
        onRowClick={selectDriver}
        dense
        stickyHeader
        caption={t('ct.workload.caption')}
        initialSort={{ key: 'util', dir: 'desc' }}
      />
    </div>
  );
}
