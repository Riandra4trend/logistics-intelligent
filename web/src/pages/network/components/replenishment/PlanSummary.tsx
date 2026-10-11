// Replenishment plan summary blocks: KPI strip, plain-language explanation (LG-FR-114), parameters.
import { MessageSquareTextIcon } from 'lucide-react';
import { useExplainReplenishmentPlan } from '@/api/hooks/networkPlanning';
import type { ReplenishmentPlan, Site } from '@/api/types';
import { SourceBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, DescriptionList } from '@/components/ui/layout';
import { KpiCard, KpiGrid } from '@/components/ui/metrics';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { TRUCK_FILL_TARGET, toneAgainst } from '../dashboard/DashboardKpis';

export const planIsRunning = (p: Pick<ReplenishmentPlan, 'status'>) => p.status === 'queued' || p.status === 'running';
export const planIsSolved = (p: Pick<ReplenishmentPlan, 'status'>) => p.status === 'completed' || p.status === 'approved';

export function PlanMetrics({ plan }: { plan: ReplenishmentPlan }) {
  const { t } = useI18n();
  const f = useFormat();
  const m = plan.metrics;
  const loading = !m && planIsRunning(plan);
  return (
    <KpiGrid cols={6}>
      <KpiCard label={t('net.repl.mDestinations')} value={f.number(m?.destinations)} loading={loading} />
      <KpiCard
        label={t('net.repl.mLines')}
        value={f.number(m?.lines)}
        sub={m ? t('net.repl.mCappedSub', { count: f.number(m.capped_lines) }) : undefined}
        loading={loading}
      />
      <KpiCard label={t('net.repl.mUnits')} value={f.number(m?.units)} loading={loading} />
      <KpiCard label={t('net.repl.mCases')} value={f.number(m?.cases)} loading={loading} />
      <KpiCard
        label={t('net.repl.mTrips')}
        value={f.number(m?.trips)}
        sub={m ? t('net.repl.mVehiclesSub', { count: f.number(m.vehicles_used) }) : undefined}
        loading={loading}
      />
      <KpiCard label={t('net.repl.mDistance')} value={f.km(m?.total_km)} loading={loading} />
      <KpiCard label={t('net.repl.mCost')} value={f.money(m?.total_cost)} loading={loading} />
      <KpiCard label={t('net.kpi.costPerCase')} value={f.money(m?.cost_per_case)} loading={loading} />
      <KpiCard
        label={t('net.repl.mFill')}
        value={f.percent(m?.avg_fill_rate, 1)}
        sub={t('net.kpi.targetMin', { value: f.percent(TRUCK_FILL_TARGET) })}
        tone={toneAgainst(m?.avg_fill_rate, TRUCK_FILL_TARGET)}
        loading={loading}
      />
      <KpiCard
        label={t('net.repl.mLate')}
        value={f.number(m?.late_stops)}
        tone={m && m.late_stops > 0 ? 'bad' : 'default'}
        loading={loading}
      />
      <KpiCard
        label={t('net.repl.mUnserved')}
        value={f.number(m?.unserved_destinations)}
        tone={m && m.unserved_destinations > 0 ? 'warn' : 'default'}
        loading={loading}
      />
      <KpiCard
        label={t('net.repl.mNotScheduled')}
        value={f.number(m?.not_scheduled_today)}
        sub={t('net.repl.mNotScheduledSub')}
        loading={loading}
      />
      <KpiCard
        label={t('net.repl.mSolveTime')}
        value={f.duration(m ? Math.round(m.solve_time_s) : null)}
        sub={t('net.repl.mSolveTimeSub')}
        loading={loading}
      />
    </KpiGrid>
  );
}

/** "Jelaskan": Gemini (or template) summary of the optimizer output. It never changes quantities. */
export function ExplanationCard({ plan }: { plan: ReplenishmentPlan }) {
  const { t } = useI18n();
  const explain = useExplainReplenishmentPlan();
  const solved = planIsSolved(plan);
  const source = plan.explanation_source;
  return (
    <Card
      title={t('net.repl.explainTitle')}
      actions={
        <Button
          size="sm"
          icon={<MessageSquareTextIcon className="size-3.5" />}
          loading={explain.isPending}
          disabled={!solved}
          onClick={() => explain.mutate(plan.id)}
        >
          {plan.explanation ? t('net.repl.explainAgain') : t('common.explain')}
        </Button>
      }
    >
      <div aria-live="polite" className="flex flex-col gap-2">
        {plan.explanation ? (
          <>
            <p className="text-sm leading-6 whitespace-pre-line text-slate-800">{plan.explanation}</p>
            {source && (
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                {t('common.source')}: <SourceBadge source={source} label={t(`enum.explanationSource.${source}`)} />
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-slate-500">{solved ? t('net.repl.explainEmpty') : t('net.repl.explainUnavailable')}</p>
        )}
      </div>
      <p className="mt-3 border-t border-slate-100 pt-2 text-xs text-slate-500">{t('net.repl.explainNote')}</p>
    </Card>
  );
}

export function PlanParams({ plan, sitesById }: { plan: ReplenishmentPlan; sitesById: ReadonlyMap<string, Site> }) {
  const { t } = useI18n();
  const f = useFormat();
  const sources =
    plan.source_site_ids.length === 0
      ? t('net.repl.allSources')
      : plan.source_site_ids.map((id) => sitesById.get(id)?.code ?? t('net.common.unknownSite')).join(', ');
  return (
    <Card title={t('net.repl.paramsTitle')}>
      <DescriptionList
        columns={2}
        items={[
          { label: t('net.repl.planDate'), value: f.date(plan.plan_date) },
          { label: t('net.repl.deliveryDate'), value: f.date(plan.delivery_date) },
          { label: t('net.repl.sources'), value: sources, full: true },
          { label: t('net.repl.coverDays'), value: f.number(plan.params.cover_days, 1) },
          { label: t('net.repl.serviceLevelShort'), value: f.percent(plan.params.service_level, 1) },
          { label: t('net.repl.routing'), value: plan.params.include_routing ? t('common.yes') : t('common.no') },
          { label: t('net.repl.timeLimitShort'), value: f.duration(plan.params.time_limit_s) },
          { label: t('common.createdAt'), value: f.dateTime(plan.created_at), full: true },
        ]}
      />
    </Card>
  );
}
