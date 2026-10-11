import type { MetricsSummary } from '@/api/types';
import { KpiCard, KpiGrid, type KpiTone } from '@/components/ui/metrics';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { ON_TIME_TARGET, onTimeTone } from './targets';

interface KpiItem {
  key: string;
  label: string;
  value: string;
  sub?: string;
  tone?: KpiTone;
  title?: string;
}

/** KPI strip from GET /analytics/summary (LG-FR-70). Missing values render as EMPTY via the formatters. */
export function KpiSection({ summary, loading, stale }: { summary: MetricsSummary | undefined; loading: boolean; stale?: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const s = summary;
  const share = (part: number | undefined, whole: number | undefined) =>
    part !== undefined && whole ? t('an.kpi.shareOfOrders', { pct: f.percent(part / whole, 1) }) : undefined;

  const items: KpiItem[] = [
    { key: 'orders', label: t('an.kpi.orders'), value: f.number(s?.orders) },
    { key: 'delivered', label: t('an.kpi.delivered'), value: f.number(s?.delivered), sub: share(s?.delivered, s?.orders) },
    { key: 'failed', label: t('an.kpi.failed'), value: f.number(s?.failed), sub: share(s?.failed, s?.orders) },
    { key: 'cancelled', label: t('an.kpi.cancelled'), value: f.number(s?.cancelled), sub: share(s?.cancelled, s?.orders) },
    { key: 'late', label: t('an.kpi.late'), value: f.number(s?.late) },
    {
      key: 'onTime',
      label: t('an.kpi.onTimeRate'),
      value: f.percent(s?.on_time_rate, 1),
      sub: t('an.kpi.targetAtLeast', { value: f.percent(ON_TIME_TARGET) }),
      tone: onTimeTone(s?.on_time_rate),
    },
    {
      key: 'avgDelivery',
      label: t('an.kpi.avgDeliveryTime'),
      value: f.minutes(s?.avg_delivery_time_min),
      sub: t('an.kpi.avgDeliveryTimeSub'),
    },
    {
      key: 'avgLead',
      label: t('an.kpi.avgLeadTime'),
      value: f.minutes(s?.avg_lead_time_from_dispatch_min),
      sub: t('an.kpi.avgLeadTimeSub'),
    },
    {
      key: 'perShift',
      label: t('an.kpi.deliveriesPerShift'),
      value: f.number(s?.deliveries_per_driver_shift, 1),
      sub: t('an.kpi.deliveriesPerShiftSub'),
    },
    {
      key: 'utilization',
      label: t('an.kpi.driverUtilization'),
      value: f.percent(s?.driver_utilization),
      sub: t('an.kpi.driverUtilizationSub'),
    },
    {
      key: 'distance',
      label: t('an.kpi.distance'),
      value: f.km(s?.total_distance_km),
      sub: s ? t('an.kpi.plannedKm', { km: f.km(s.planned_distance_km) }) : undefined,
    },
    {
      key: 'efficiency',
      label: t('an.kpi.routeEfficiency'),
      value: f.percent(s?.route_efficiency),
      sub: t('an.kpi.routeEfficiencySub'),
    },
    { key: 'kmPerDelivery', label: t('an.kpi.kmPerDelivery'), value: f.km(s?.km_per_delivery, 2) },
    { key: 'totalCost', label: t('an.kpi.totalCost'), value: f.money(s?.total_cost) },
    { key: 'costPerDelivery', label: t('an.kpi.costPerDelivery'), value: f.money(s?.cost_per_delivery) },
  ];

  return (
    <KpiGrid cols={5} className={cn('transition-opacity', stale && 'opacity-60')}>
      {items.map((it) => (
        <KpiCard key={it.key} label={it.label} value={it.value} sub={it.sub} tone={it.tone} loading={loading} title={it.sub ? `${it.label}: ${it.sub}` : it.label} />
      ))}
    </KpiGrid>
  );
}
