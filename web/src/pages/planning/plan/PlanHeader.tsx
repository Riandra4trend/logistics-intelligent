// Plan identity line: plan picker (when a wave has several plans), status, source, author and the
// solver parameters it was computed with.
import { LoaderCircleIcon, SlidersHorizontalIcon } from 'lucide-react';
import type { Plan } from '@/api/types';
import { isPlanActive } from '@/api/hooks/planning';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { EMPTY } from '@/lib/format';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/metrics';
import { Popover } from '@/components/ui/Popover';
import { Select } from '@/components/ui/form';
import { PlanStatusBadge } from '@/components/domain/statusBadges';
import { solverName } from '../logic/metricFormat';

export function usePlanLabel() {
  const { t } = useI18n();
  const f = useFormat();
  return (p: Plan) =>
    t('plan.header.option', {
      time: f.time(p.created_at),
      source: p.source === 'manual' ? t('plan.source.manual') : t('plan.source.optimizer'),
      status: t(`enum.planStatus.${p.status}`),
    });
}

function ParamsPopover({ plan }: { plan: Plan }) {
  const { t } = useI18n();
  const f = useFormat();
  const p = plan.params ?? {};
  const yesNo = (v: boolean | undefined) => (v === undefined ? EMPTY : v ? t('common.yes') : t('common.no'));
  const rows: [string, string][] =
    plan.source === 'manual'
      ? [[t('plan.params.source'), t('plan.params.manualSource')]]
      : [
          [t('plan.dialog.solver'), solverName(p.solver, t('plan.source.manual'))],
          [t('plan.dialog.timeLimit'), typeof p.time_limit_s === 'number' ? f.duration(p.time_limit_s) : EMPTY],
          [t('plan.dialog.maxStops'), typeof p.max_stops_per_route === 'number' ? f.number(p.max_stops_per_route) : t('plan.params.noLimit')],
          [t('plan.dialog.balanceWorkload'), yesNo(p.balance_workload)],
          [t('plan.dialog.useTerritories'), yesNo(p.use_territories)],
          [t('plan.dialog.respectRestrictions'), yesNo(p.respect_restrictions)],
          [t('plan.dialog.consolidate'), yesNo(p.consolidate_same_address)],
        ];
  return (
    <Popover
      label={t('plan.params.title')}
      trigger={(tp) => (
        <IconButton {...tp} size="xs" label={t('plan.params.title')} icon={<SlidersHorizontalIcon className="size-3.5" aria-hidden />} />
      )}
    >
      <div className="w-72 p-1.5">
        <p className="pb-1.5 text-xs font-medium text-slate-700">{t('plan.params.title')}</p>
        <dl className="flex flex-col gap-1 text-xs">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-slate-600">{label}</dt>
              <dd className="num text-right font-medium text-slate-900">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Popover>
  );
}

export function PlanHeader({ plan, options, onSelectPlan }: { plan: Plan; options: Plan[]; onSelectPlan: (id: string) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const label = usePlanLabel();
  const list = options.some((p) => p.id === plan.id) ? options : [plan, ...options];
  const meta = plan.created_by
    ? t('plan.header.createdBy', { time: f.dateTime(plan.created_at), by: plan.created_by })
    : t('plan.header.created', { time: f.dateTime(plan.created_at) });
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {list.length > 1 ? (
        <Select
          size="sm"
          aria-label={t('plan.header.pickPlan')}
          value={plan.id}
          onChange={(e) => onSelectPlan(e.target.value)}
          options={list.map((p) => ({ value: p.id, label: label(p) }))}
          className="w-auto! max-w-80"
        />
      ) : (
        <span className="text-sm font-semibold text-slate-900">{t('plan.header.planAt', { time: f.time(plan.created_at) })}</span>
      )}
      <PlanStatusBadge status={plan.status} />
      {plan.source === 'manual' && <Badge tone="violet">{t('plan.source.manual')}</Badge>}
      <span className="truncate text-xs text-slate-500">{meta}</span>
      <ParamsPopover plan={plan} />
    </div>
  );
}

/** Solver progress while the plan is queued / running (polled every 2 s and patched by WS plan.updated). */
export function PlanProgress({ plan, onCancel, cancelling }: { plan: Plan; onCancel?: () => void; cancelling?: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  if (!isPlanActive(plan)) return null;
  const pct = f.percent(plan.progress);
  const limit = plan.params?.time_limit_s;
  return (
    <div role="status" aria-live="polite" className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <LoaderCircleIcon className="size-4 shrink-0 animate-spin text-blue-700" aria-hidden />
        <p className="text-sm font-medium text-blue-900">{plan.status === 'queued' ? t('plan.progress.queued') : t('plan.progress.running', { pct })}</p>
        {typeof limit === 'number' && <span className="num text-xs text-blue-900">{t('plan.progress.timeLimit', { duration: f.duration(limit) })}</span>}
        {onCancel && (
          <Button size="xs" variant="secondary" className="ml-auto" loading={cancelling} onClick={onCancel}>
            {t('plan.progress.cancel')}
          </Button>
        )}
      </div>
      <ProgressBar className="mt-2" value={plan.status === 'queued' ? 0 : plan.progress} label={t('plan.progress.label', { pct })} />
    </div>
  );
}
