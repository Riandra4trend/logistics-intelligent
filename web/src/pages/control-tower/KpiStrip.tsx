// KPI strip on top of the control tower (LG-FR-61): GET /monitor/kpis, live via WS kpi.updated.
import type { UseQueryResult } from '@tanstack/react-query';
import {
  CircleCheckIcon,
  CircleXIcon,
  ClockAlertIcon,
  GaugeIcon,
  PackageIcon,
  ShieldAlertIcon,
  TimerIcon,
  TruckIcon,
} from 'lucide-react';
import type { Kpis } from '@/api/types';
import { KpiCard, KpiGrid, UtilizationBar, type KpiTone } from '@/components/ui/metrics';
import { ErrorState } from '@/components/ui/states';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { pctToRatio, ratio } from './ctUtils';

/** PRD goal: on-time rate ≥ 95%. */
const ON_TIME_TARGET = 0.95;

function onTimeTone(rate: number | null | undefined): KpiTone {
  if (rate === null || rate === undefined) return 'default';
  return rate >= ON_TIME_TARGET ? 'good' : 'warn';
}

function capacityTone(r: number | null): KpiTone {
  if (r === null) return 'default';
  if (r >= 1) return 'bad';
  if (r >= 0.85) return 'warn';
  return 'default';
}

const icon = 'size-3.5 shrink-0';

export function KpiStrip({ query }: { query: UseQueryResult<Kpis> }) {
  const { t } = useI18n();
  const f = useFormat();
  const { depot, date } = useDepot();
  const k = query.data;
  const loading = query.isPending;
  const capacity = pctToRatio(k?.capacity_used_pct);

  return (
    <section aria-labelledby="ct-title" className="shrink-0 border-b border-slate-200 bg-white px-3 pt-2 pb-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h1 id="ct-title" className="text-base font-semibold text-slate-900">
          {t('ct.title')}
          <span className="ml-2 text-sm font-normal text-slate-500">
            {depot?.name ?? EMPTY} · {f.date(date, 'weekday')}
          </span>
        </h1>
        {k && (
          <span className="num text-xs text-slate-500" title={f.timestamp(k.updated_at)}>
            {t('common.lastUpdated', { time: f.time(k.updated_at) })}
          </span>
        )}
      </div>

      {query.isError && !k ? (
        <div className="rounded-lg border border-slate-200">
          <ErrorState compact title={t('ct.kpi.error')} error={query.error} onRetry={() => void query.refetch()} />
        </div>
      ) : (
        <KpiGrid cols={8}>
          <KpiCard
            icon={<TruckIcon className={icon} aria-hidden />}
            label={t('ct.kpi.vehiclesActive')}
            value={k ? f.number(k.vehicles_active) : EMPTY}
            sub={k ? t('ct.kpi.vehiclesActiveSub', { total: f.number(k.vehicles_total) }) : undefined}
            loading={loading}
          />
          <KpiCard
            icon={<CircleCheckIcon className={icon} aria-hidden />}
            label={t('ct.kpi.done')}
            value={k ? f.number(k.deliveries_done) : EMPTY}
            sub={
              k
                ? t('ct.kpi.doneSub', { pct: f.percent(ratio(k.deliveries_done, k.deliveries_total)), total: f.number(k.deliveries_total) })
                : undefined
            }
            loading={loading}
          />
          <KpiCard
            icon={<PackageIcon className={icon} aria-hidden />}
            label={t('ct.kpi.remaining')}
            value={k ? f.number(k.deliveries_remaining) : EMPTY}
            sub={k ? t('ct.kpi.remainingSub', { total: f.number(k.deliveries_total) }) : undefined}
            loading={loading}
          />
          <KpiCard
            icon={<CircleXIcon className={icon} aria-hidden />}
            label={t('ct.kpi.failed')}
            value={k ? f.number(k.deliveries_failed) : EMPTY}
            tone={k && k.deliveries_failed > 0 ? 'bad' : 'default'}
            sub={k ? t('ct.kpi.failedSub') : undefined}
            loading={loading}
          />
          <KpiCard
            icon={<ClockAlertIcon className={icon} aria-hidden />}
            label={t('ct.kpi.late')}
            value={k ? f.number(k.late) : EMPTY}
            tone={k && k.late > 0 ? 'bad' : 'default'}
            sub={k ? t('ct.kpi.lateSub') : undefined}
            loading={loading}
          />
          <KpiCard
            icon={<ShieldAlertIcon className={icon} aria-hidden />}
            label={t('ct.kpi.atRisk')}
            value={k ? f.number(k.at_risk) : EMPTY}
            tone={k && k.at_risk > 0 ? 'warn' : 'default'}
            sub={k ? t('ct.kpi.atRiskSub') : undefined}
            loading={loading}
          />
          <KpiCard
            icon={<TimerIcon className={icon} aria-hidden />}
            label={t('ct.kpi.onTime')}
            value={k ? f.percent(k.on_time_rate, 1) : EMPTY}
            tone={onTimeTone(k?.on_time_rate)}
            sub={k ? t('ct.kpi.onTimeSub', { target: f.percent(ON_TIME_TARGET) }) : undefined}
            loading={loading}
          />
          <KpiCard
            icon={<GaugeIcon className={icon} aria-hidden />}
            label={t('ct.kpi.capacity')}
            value={k ? f.percent(capacity) : EMPTY}
            tone={capacityTone(capacity)}
            sub={k ? <UtilizationBar value={capacity} label={t('ct.kpi.capacity')} className="mt-1.5" /> : undefined}
            loading={loading}
          />
        </KpiGrid>
      )}
    </section>
  );
}
