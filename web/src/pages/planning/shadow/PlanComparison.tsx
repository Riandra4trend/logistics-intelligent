// Shadow planning, step 2: plan A vs plan B side by side (GET /plans/{a}/compare/{b}).
// Differences are computed here as A − B from the two metric sets (the response's `delta` is not used,
// its direction is not specified by the contract).
import { useMemo } from 'react';
import { ArrowLeftRightIcon } from 'lucide-react';
import type { Plan, Wave } from '@/api/types';
import { usePlanComparison } from '@/api/hooks/planning';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { cn } from '@/components/ui/cn';
import { Badge } from '@/components/ui/Badge';
import { IconButton } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Select } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { ErrorState, SkeletonBlock } from '@/components/ui/states';
import { PlanStatusBadge } from '@/components/domain/statusBadges';
import { compareRows, type CompareRow, type DeltaTone, type NumericMetricKey } from '../logic/compare';
import { formatMetric, formatMetricDelta, formatRelativeChange, solverName } from '../logic/metricFormat';

const TONE_TEXT: Record<DeltaTone, string> = {
  good: 'text-green-700',
  bad: 'text-red-700',
  neutral: 'text-slate-700',
};

const HEADLINE: NumericMetricKey[] = ['total_distance_m', 'total_cost', 'late_stops', 'orders_unassigned'];

function usePlanOptionLabel(waves: Wave[]) {
  const { t } = useI18n();
  const f = useFormat();
  return (p: Plan) => {
    const wave = waves.find((w) => w.id === p.wave_id);
    return t('plan.shadow.option', {
      wave: wave?.name ?? t('plan.shadow.noWaveShort'),
      source: p.source === 'manual' ? t('plan.source.manual') : t('plan.source.optimizer'),
      time: f.time(p.created_at),
    });
  };
}

function PlanSide({ letter, plan, waves }: { letter: 'A' | 'B'; plan: Plan; waves: Wave[] }) {
  const { t } = useI18n();
  const f = useFormat();
  const wave = waves.find((w) => w.id === plan.wave_id);
  return (
    <div className="min-w-0 rounded-md border border-slate-200 px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="num inline-flex size-5 items-center justify-center rounded bg-slate-900 text-2xs font-semibold text-white">{letter}</span>
        <Badge tone={plan.source === 'manual' ? 'violet' : 'accent'}>{plan.source === 'manual' ? t('plan.source.manual') : t('plan.source.optimizer')}</Badge>
        <PlanStatusBadge status={plan.status} />
      </div>
      <p className="mt-1 truncate text-xs text-slate-600">
        {wave ? `${wave.name} · ` : ''}
        {plan.created_by
          ? t('plan.header.createdBy', { time: f.dateTime(plan.created_at), by: plan.created_by })
          : t('plan.header.created', { time: f.dateTime(plan.created_at) })}
      </p>
      <p className="num text-xs text-slate-600">
        {t('plan.shadow.routes', { count: plan.routes.length })} · {solverName(plan.metrics?.solver, t('plan.source.manual'))}
      </p>
    </div>
  );
}

function Headline({ row }: { row: CompareRow }) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      <p className="truncate text-xs font-medium text-slate-500">{t(`plan.metric.${row.key}`)}</p>
      <p className="num mt-1 flex flex-wrap items-baseline gap-x-2 text-sm text-slate-900">
        <span>
          <span className="text-xs text-slate-500">A </span>
          <span className="font-semibold">{formatMetric(row.key, row.a, f)}</span>
        </span>
        <span>
          <span className="text-xs text-slate-500">B </span>
          <span className="font-semibold">{formatMetric(row.key, row.b, f)}</span>
        </span>
      </p>
      <p className={cn('num mt-0.5 text-xs font-medium', TONE_TEXT[row.tone])}>
        {formatMetricDelta(row.key, row.delta, f)}
        {row.relative !== null && ` (${formatRelativeChange(row.relative, f)})`}
      </p>
    </div>
  );
}

export function PlanComparison({
  plans,
  waves,
  a,
  b,
  onChange,
}: {
  /** Comparable plans (metrics present), newest first. */
  plans: Plan[];
  waves: Wave[];
  a: string | null;
  b: string | null;
  onChange: (pair: { a: string | null; b: string | null }) => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const label = usePlanOptionLabel(waves);
  const cmp = usePlanComparison(a, b);
  const planA = plans.find((p) => p.id === a) ?? null;
  const planB = plans.find((p) => p.id === b) ?? null;
  const rows = useMemo<CompareRow[]>(() => (cmp.data ? compareRows(cmp.data.a, cmp.data.b) : []), [cmp.data]);
  const options = plans.map((p) => ({ value: p.id, label: label(p) }));

  const columns: Column<CompareRow>[] = [
    { key: 'metric', header: t('plan.shadow.metric'), cell: (r) => t(`plan.metric.${r.key}`) },
    { key: 'a', header: t('plan.shadow.planA'), align: 'right', cell: (r) => formatMetric(r.key, r.a, f) },
    { key: 'b', header: t('plan.shadow.planB'), align: 'right', cell: (r) => formatMetric(r.key, r.b, f) },
    {
      key: 'delta',
      header: t('plan.shadow.delta'),
      align: 'right',
      cell: (r) => <span className={cn('font-medium', TONE_TEXT[r.tone])}>{formatMetricDelta(r.key, r.delta, f)}</span>,
    },
    {
      key: 'relative',
      header: t('plan.shadow.relative'),
      align: 'right',
      cell: (r) => <span className={TONE_TEXT[r.tone]}>{formatRelativeChange(r.relative, f)}</span>,
    },
  ];

  return (
    <Card
      title={t('plan.shadow.compareTitle')}
      subtitle={t('plan.shadow.compareSubtitle')}
      bodyClassName="flex flex-col gap-3"
    >
      <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <label className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium text-slate-700">{t('plan.shadow.planA')}</span>
          <Select value={a ?? ''} onChange={(e) => onChange({ a: e.target.value || null, b })} options={options} placeholder={t('common.select')} />
        </label>
        <IconButton
          label={t('plan.shadow.swap')}
          variant="secondary"
          icon={<ArrowLeftRightIcon className="size-4" aria-hidden />}
          disabled={!a || !b}
          onClick={() => onChange({ a: b, b: a })}
        />
        <label className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium text-slate-700">{t('plan.shadow.planB')}</span>
          <Select value={b ?? ''} onChange={(e) => onChange({ a, b: e.target.value || null })} options={options} placeholder={t('common.select')} />
        </label>
      </div>

      {planA && planB && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <PlanSide letter="A" plan={planA} waves={waves} />
          <PlanSide letter="B" plan={planB} waves={waves} />
        </div>
      )}

      {!a || !b ? (
        <Notice tone="neutral">{t('plan.shadow.pickTwo')}</Notice>
      ) : a === b ? (
        <Notice tone="warning">{t('plan.shadow.samePlan')}</Notice>
      ) : cmp.isPending ? (
        <SkeletonBlock lines={6} />
      ) : cmp.isError && !cmp.data ? (
        <ErrorState error={cmp.error} onRetry={() => void cmp.refetch()} compact />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {rows
              .filter((r) => HEADLINE.includes(r.key))
              .map((r) => (
                <Headline key={r.key} row={r} />
              ))}
          </div>
          <DataTable columns={columns} rows={rows} rowKey={(r) => r.key} dense caption={t('plan.shadow.compareTitle')} />
          <p className="text-xs text-slate-500">{t('plan.shadow.legend')}</p>
        </>
      )}
    </Card>
  );
}
