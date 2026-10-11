import type { NetworkDashboard } from '@/api/payloads';
import { KpiCard, KpiGrid, type KpiTone } from '@/components/ui/metrics';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';

/** Network pilot goals from docs/PRD.md ("Goals for the network module"). */
export const TRUCK_FILL_TARGET = 0.85;
export const PROMISE_HIT_TARGET = 0.95;

export function toneAgainst(value: number | null | undefined, target: number): KpiTone {
  if (value === null || value === undefined || Number.isNaN(value)) return 'default';
  return value >= target ? 'good' : 'warn';
}

/** KPI strip of GET /network/dashboard (LG-FR-113). */
export function DashboardKpis({ kpis, loading }: { kpis: NetworkDashboard['kpis'] | undefined; loading: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <KpiGrid cols={6}>
      <KpiCard label={t('net.kpi.costPerCase')} value={f.money(kpis?.cost_per_case)} sub={t('net.kpi.costPerCaseSub')} loading={loading} />
      <KpiCard
        label={t('net.kpi.truckFill')}
        value={f.percent(kpis?.truck_fill, 1)}
        sub={t('net.kpi.targetMin', { value: f.percent(TRUCK_FILL_TARGET) })}
        tone={toneAgainst(kpis?.truck_fill, TRUCK_FILL_TARGET)}
        loading={loading}
      />
      <KpiCard label={t('net.kpi.osa')} value={f.percent(kpis?.on_shelf_availability, 1)} sub={t('net.kpi.osaSub')} loading={loading} />
      <KpiCard
        label={t('net.kpi.promiseHit')}
        value={f.percent(kpis?.promise_hit_rate, 1)}
        sub={t('net.kpi.targetMin', { value: f.percent(PROMISE_HIT_TARGET) })}
        tone={toneAgainst(kpis?.promise_hit_rate, PROMISE_HIT_TARGET)}
        loading={loading}
      />
      <KpiCard
        label={t('net.kpi.stockoutCancels')}
        value={f.number(kpis?.stockout_cancellations)}
        sub={t('net.kpi.stockoutCancelsSub')}
        tone={kpis && kpis.stockout_cancellations > 0 ? 'warn' : 'default'}
        loading={loading}
      />
      <KpiCard
        label={t('net.kpi.ordersPerRiderHour')}
        value={f.number(kpis?.orders_per_rider_hour, 1)}
        sub={t('net.kpi.ordersPerRiderHourSub')}
        loading={loading}
      />
    </KpiGrid>
  );
}
