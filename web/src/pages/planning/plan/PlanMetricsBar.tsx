// Plan KPIs (PlanMetrics): distance, cost, vehicles used / available, planned / unassigned orders,
// late stops, workload spread (LG-FR-24), solver time, and the loading-dock schedule.
import { useState, type ReactNode } from 'react';
import { WarehouseIcon } from 'lucide-react';
import type { PlanMetrics } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { cn } from '@/components/ui/cn';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { solverName } from '../logic/metricFormat';

type DockSlot = PlanMetrics['dock_schedule'][number];

function Stat({ label, children, sub }: { label: ReactNode; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0 bg-white px-3 py-2">
      <dt className="truncate text-xs text-slate-500">{label}</dt>
      <dd className="num mt-0.5 truncate text-sm leading-5 font-semibold text-slate-900">{children}</dd>
      {sub && <dd className="num truncate text-xs text-slate-500">{sub}</dd>}
    </div>
  );
}

export function PlanMetricsBar({ metrics, onOpenUnassigned }: { metrics: PlanMetrics; onOpenUnassigned: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const [dockOpen, setDockOpen] = useState(false);
  const m = metrics;
  const docks = [...(m.dock_schedule ?? [])].sort((a, b) => Date.parse(a.load_start) - Date.parse(b.load_start) || a.dock - b.dock);

  const dockColumns: Column<DockSlot>[] = [
    { key: 'dock', header: t('plan.dock.dock'), align: 'right', className: 'w-16', cell: (d) => d.dock },
    { key: 'vehicle', header: t('common.vehicle'), cell: (d) => d.vehicle_plate },
    { key: 'load', header: t('plan.dock.loadStart'), align: 'right', cell: (d) => f.time(d.load_start) },
    { key: 'depart', header: t('plan.dock.depart'), align: 'right', cell: (d) => f.time(d.depart_at) },
  ];

  return (
    <>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-4 xl:grid-cols-8">
        <Stat label={t('plan.metrics.distance')} sub={t('plan.metrics.durationSub', { duration: f.duration(m.total_duration_s) })}>
          {f.distance(m.total_distance_m)}
        </Stat>
        <Stat label={t('plan.metrics.cost')} sub={t('plan.metrics.kmPerDelivery', { km: f.km(m.km_per_delivery, 2) })}>
          {f.money(m.total_cost)}
        </Stat>
        <Stat label={t('plan.metrics.vehicles')} sub={t('plan.metrics.vehiclesSub')}>
          {t('plan.metrics.vehiclesValue', { used: f.number(m.vehicles_used), available: f.number(m.vehicles_available) })}
        </Stat>
        <Stat label={t('plan.metrics.planned')} sub={t('plan.metrics.stopsPerVehicle', { avg: f.number(m.stops_per_vehicle_avg, 1) })}>
          {f.number(m.orders_planned)}
        </Stat>
        <div className="min-w-0 bg-white px-3 py-2">
          <dt className="truncate text-xs text-slate-500">{t('plan.metrics.unassigned')}</dt>
          <dd className="mt-0.5">
            <button
              type="button"
              onClick={onOpenUnassigned}
              title={t('plan.metrics.unassignedSub')}
              className={cn(
                'num rounded text-sm leading-5 font-semibold underline decoration-dotted underline-offset-2 hover:decoration-solid',
                m.orders_unassigned > 0 ? 'text-amber-800' : 'text-slate-900',
              )}
            >
              {f.number(m.orders_unassigned)}
            </button>
          </dd>
          <dd className="truncate text-xs text-slate-500">{t('plan.metrics.unassignedSub')}</dd>
        </div>
        <Stat label={t('plan.metrics.late')} sub={t('plan.metrics.onTime', { pct: f.percent(m.on_time_rate_planned, 1) })}>
          <span className={cn(m.late_stops > 0 && 'text-red-700')}>{f.number(m.late_stops)}</span>
        </Stat>
        <Stat label={t('plan.metrics.workload')} sub={t('plan.metrics.workloadHours', { duration: f.duration(m.workload_stddev_hours * 3600) })}>
          {t('plan.metrics.workloadStops', { stops: f.number(m.workload_stddev_stops, 1) })}
        </Stat>
        <div className="min-w-0 bg-white px-3 py-2">
          <dt className="truncate text-xs text-slate-500">{t('plan.metrics.solver')}</dt>
          <dd className="num mt-0.5 truncate text-sm leading-5 font-semibold text-slate-900">
            {f.duration(m.solver_time_s)} <span className="text-xs font-normal text-slate-500">{solverName(m.solver, t('plan.source.manual'))}</span>
          </dd>
          <dd className="text-xs text-slate-500">
            {docks.length > 0 ? (
              <Button size="xs" variant="link" icon={<WarehouseIcon className="size-3" aria-hidden />} onClick={() => setDockOpen(true)}>
                {t('plan.dock.open', { count: docks.length })}
              </Button>
            ) : (
              t('plan.dock.none')
            )}
          </dd>
        </div>
      </dl>
      <Dialog open={dockOpen} onClose={() => setDockOpen(false)} title={t('plan.dock.title')} description={t('plan.dock.description')} size="md">
        <DataTable columns={dockColumns} rows={docks} rowKey={(d) => `${d.vehicle_id}-${d.load_start}`} dense caption={t('plan.dock.title')} />
      </Dialog>
    </>
  );
}
