import { useId, useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, Tooltip, XAxis, YAxis } from 'recharts';
import { TimerIcon, ChevronRightIcon } from 'lucide-react';
import { useEtaAccuracy } from '@/api/hooks/analytics';
import { useEtaModel, useTrainEta } from '@/api/hooks/eta';
import { isJobActive, useJob } from '@/api/hooks/jobs';
import { isApiRequestError } from '@/api/client';
import { qk } from '@/api/keys';
import type { EtaAccuracy } from '@/api/payloads';
import { usePermissions } from '@/auth/usePermissions';
import { JobProgress } from '@/components/JobProgress';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, Input, parseNumberInput } from '@/components/ui/form';
import { Card, DescriptionList } from '@/components/ui/layout';
import { KpiCard, KpiGrid } from '@/components/ui/metrics';
import { EmptyState, QueryState } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { AXIS_TICK, CHART_INK, ChartBox, ChartLegend, SERIES_COLORS, TooltipCard, ViewToggle, tooltipRow, type ChartView } from './chartKit';
import { ETA_MAE_TARGET_MIN, etaMaeTone } from './targets';
import type { DateRangeState } from './useDateRange';

type HourRow = EtaAccuracy['by_hour'][number];

/** `within_10_min_pct` is a 0..1 ratio (backend: share of samples); tolerate a 0..100 percentage too. */
export function withinRatio(value: number | null | undefined): number | null {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  return value > 1 ? value / 100 : value;
}

const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;
const hourRange = (h: number) => `${hourLabel(h)}–${hourLabel((h + 1) % 24)}`;

function EtaAccuracyKpis({ data }: { data: EtaAccuracy }) {
  const { t } = useI18n();
  const f = useFormat();
  const minutes = (v: number | null | undefined) => (v === null || v === undefined ? EMPTY : t('an.eta.minutes', { value: f.number(v, 1) }));
  return (
    <KpiGrid cols={3}>
      <KpiCard
        label={t('an.eta.mae')}
        value={minutes(data.mae_min_60)}
        sub={t('an.eta.targetMax', { value: f.number(ETA_MAE_TARGET_MIN) })}
        tone={etaMaeTone(data.mae_min_60)}
      />
      <KpiCard label={t('an.eta.within10')} value={f.percent(withinRatio(data.within_10_min_pct), 1)} sub={t('an.eta.within10Sub')} />
      <KpiCard label={t('an.eta.samples')} value={f.number(data.samples)} sub={t('an.eta.samplesSub')} />
    </KpiGrid>
  );
}

/** Compact ETA-accuracy card for the overview tab (same query as the ETA tab). */
export function EtaAccuracySummary({ range, onOpenDetail }: { range: DateRangeState; onOpenDetail: () => void }) {
  const { t } = useI18n();
  const query = useEtaAccuracy(range.query ?? {}, !!range.query);
  return (
    <Card
      title={t('an.eta.title')}
      subtitle={t('an.eta.subtitle')}
      actions={
        <Button size="sm" variant="ghost" onClick={onOpenDetail} iconRight={<ChevronRightIcon className="size-3.5" aria-hidden />}>
          {t('an.eta.openDetail')}
        </Button>
      }
    >
      <QueryState
        query={query}
        compact
        isEmpty={(d) => d.samples === 0}
        empty={<EmptyState compact title={t('an.eta.noSamples')} description={t('an.eta.noSamplesDesc')} />}
      >
        {(d) => <EtaAccuracyKpis data={d} />}
      </QueryState>
    </Card>
  );
}

function MaeByHour({ rows }: { rows: HourRow[] }) {
  const { t } = useI18n();
  const f = useFormat();
  const [view, setView] = useState<ChartView>('chart');
  const data = useMemo(() => [...rows].sort((a, b) => a.hour - b.hour), [rows]);
  const max = Math.max(ETA_MAE_TARGET_MIN + 2, ...data.map((r) => r.mae_min));
  const over = data.filter((r) => r.mae_min > ETA_MAE_TARGET_MIN);
  const targetLabel = t('an.eta.targetLine', { value: f.number(ETA_MAE_TARGET_MIN) });

  const columns: Column<HourRow>[] = [
    { key: 'hour', header: t('an.eta.hour'), cell: (r) => <span className="num">{hourRange(r.hour)}</span>, sortValue: (r) => r.hour },
    {
      key: 'mae',
      header: t('an.eta.mae'),
      align: 'right',
      cell: (r) => (
        <span className={r.mae_min > ETA_MAE_TARGET_MIN ? 'font-medium text-red-700' : undefined}>
          {t('an.eta.minutes', { value: f.number(r.mae_min, 1) })}
        </span>
      ),
      sortValue: (r) => r.mae_min,
    },
    { key: 'samples', header: t('an.eta.samples'), align: 'right', cell: (r) => f.number(r.samples), sortValue: (r) => r.samples },
  ];

  return (
    <section className="flex flex-col gap-2" aria-labelledby="an-eta-by-hour">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="an-eta-by-hour" className="text-sm font-semibold text-slate-900">
          {t('an.eta.byHour')}
        </h3>
        <ViewToggle value={view} onChange={setView} label={t('an.view.label')} />
      </div>
      {data.length === 0 ? (
        <EmptyState compact title={t('an.eta.noSamples')} />
      ) : view === 'table' ? (
        <DataTable columns={columns} rows={data} rowKey={(r) => String(r.hour)} dense caption={t('an.eta.byHour')} className="max-h-[360px]" />
      ) : (
        <>
          <ChartLegend
            items={[
              { label: t('an.eta.withinTarget'), color: SERIES_COLORS.primary },
              { label: t('an.eta.aboveTarget'), color: SERIES_COLORS.bad },
              { label: targetLabel, color: CHART_INK.reference, shape: 'dashed' },
            ]}
          />
          <ChartBox
            height={220}
            label={t('an.eta.byHourAria', {
              hours: data.length,
              over: over.length,
              list: over.map((r) => hourLabel(r.hour)).join(', ') || EMPTY,
            })}
          >
            <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barCategoryGap="20%" accessibilityLayer={false}>
              <CartesianGrid vertical={false} stroke={CHART_INK.grid} />
              <XAxis dataKey="hour" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: CHART_INK.axis }} tickFormatter={(h: number) => hourLabel(h)} minTickGap={8} />
              <YAxis
                width={44}
                domain={[0, Math.ceil(max)]}
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => f.number(v)}
              />
              <ReferenceLine
                y={ETA_MAE_TARGET_MIN}
                stroke={CHART_INK.reference}
                strokeDasharray="4 3"
                label={{ value: targetLabel, position: 'insideTopRight', fill: CHART_INK.tick, fontSize: 10 }}
              />
              <Tooltip
                cursor={{ fill: CHART_INK.cursor }}
                isAnimationActive={false}
                content={({ active, payload }) => {
                  const r = tooltipRow<HourRow>(active, payload);
                  if (!r) return null;
                  const bad = r.mae_min > ETA_MAE_TARGET_MIN;
                  return (
                    <TooltipCard
                      title={hourRange(r.hour)}
                      lines={[
                        {
                          key: 'mae',
                          label: t('an.eta.mae'),
                          value: t('an.eta.minutes', { value: f.number(r.mae_min, 1) }),
                          color: bad ? SERIES_COLORS.bad : SERIES_COLORS.primary,
                          emphasis: bad ? 'bad' : undefined,
                        },
                        { key: 'samples', label: t('an.eta.samples'), value: f.number(r.samples) },
                      ]}
                    />
                  );
                }}
              />
              <Bar dataKey="mae_min" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}>
                {data.map((r) => (
                  <Cell key={r.hour} fill={r.mae_min > ETA_MAE_TARGET_MIN ? SERIES_COLORS.bad : SERIES_COLORS.primary} />
                ))}
              </Bar>
            </BarChart>
          </ChartBox>
          <p className="text-xs text-slate-500">{t('an.eta.byHourHint')}</p>
        </>
      )}
    </section>
  );
}

/** POST /eta/train (admin / ops manager): confirm, enqueue, follow the job, refresh the model card. */
function TrainModelForm() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const train = useTrainEta();
  const [days, setDays] = useState('60');
  const [jobId, setJobId] = useState<string | null>(null);
  const inputId = useId();
  const job = useJob(jobId);
  const running = !!jobId && (isJobActive(job.data) || (!job.data && !job.isError));
  const n = parseNumberInput(days);
  const invalid = n === null || !Number.isInteger(n) || n < 1 || n > 730;
  const serverError = isApiRequestError(train.error) ? train.error.fieldErrors['days'] : undefined;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid || n === null) return;
    const ok = await confirm({
      title: t('an.model.confirmTitle'),
      message: t('an.model.confirmBody', { days: n }),
      confirmLabel: t('an.model.train'),
    });
    if (!ok) return;
    train.mutate(
      { days: n },
      {
        onSuccess: (j) => {
          setJobId(j.id);
          toast.success(t('an.model.trainQueued'));
        },
      },
    );
  };

  const errorText = invalid ? t('an.model.daysInvalid') : serverError;
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 border-t border-slate-100 pt-3" noValidate>
      <Field label={t('an.model.days')} hint={t('an.model.daysHint')} error={errorText} htmlFor={inputId}>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={1}
            max={730}
            step={1}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            disabled={running}
            invalid={!!errorText}
            aria-describedby={errorText ? `${inputId}-error` : `${inputId}-hint`}
            className="w-28"
          />
          <Button type="submit" variant="primary" loading={train.isPending} disabled={invalid || running}>
            {t('an.model.train')}
          </Button>
        </div>
      </Field>
      {jobId && (
        <JobProgress
          jobId={jobId}
          onDone={() => {
            toast.success(t('an.model.trainDone'));
            void qc.invalidateQueries({ queryKey: qk.eta.model });
          }}
        />
      )}
    </form>
  );
}

function EtaModelCard() {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const model = useEtaModel();
  // Contract roles table: POST /eta/train = admin, ops_manager.
  const canTrain = canEdit('etaTrain');
  return (
    <Card title={t('an.model.title')} subtitle={t('an.model.subtitle')}>
      <QueryState query={model} isEmpty={() => false}>
        {(m) => (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={m.status === 'trained' ? 'success' : 'warning'} icon={<TimerIcon className="size-3" aria-hidden />}>
                {t(`an.model.status.${m.status}`)}
              </Badge>
              <span className="num text-xs text-slate-500">{t('an.model.version', { version: m.version })}</span>
            </div>
            {m.status === 'fallback' && <p className="text-xs text-slate-600">{t('an.model.fallbackHint')}</p>}
            <DescriptionList
              columns={2}
              items={[
                { label: t('an.model.trainedAt'), value: m.trained_at ? f.dateTime(m.trained_at) : t('an.model.never') },
                { label: t('an.model.mae'), value: <span className="num">{t('an.eta.minutes', { value: f.number(m.metrics.mae_min, 1) })}</span> },
                { label: t('an.model.coverage'), value: <span className="num">{f.percent(m.metrics.p10_p90_coverage, 1)}</span> },
                { label: t('an.model.samples'), value: <span className="num">{f.number(m.metrics.samples)}</span> },
              ]}
            />
            <div>
              <p className="mb-1 text-xs text-slate-500">{t('an.model.features')}</p>
              {m.features.length === 0 ? (
                <p className="text-sm text-slate-500">{EMPTY}</p>
              ) : (
                <ul className="flex flex-wrap gap-1">
                  {m.features.map((feat) => (
                    <li key={feat}>
                      <Badge title={feat}>{tOr(`an.model.feature.${feat}`, feat)}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {canTrain ? <TrainModelForm /> : <p className="border-t border-slate-100 pt-3 text-xs text-slate-500">{t('an.model.trainRestricted')}</p>}
          </div>
        )}
      </QueryState>
    </Card>
  );
}

/** ETA accuracy at the 60-minute horizon vs the PRD target, MAE by hour, model status + retrain. */
export function EtaTab({ range }: { range: DateRangeState }) {
  const { t } = useI18n();
  const query = useEtaAccuracy(range.query ?? {}, !!range.query);
  return (
    <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_420px]">
      <Card title={t('an.eta.title')} subtitle={t('an.eta.subtitle')}>
        <QueryState
          query={query}
          isEmpty={(d) => d.samples === 0}
          empty={<EmptyState title={t('an.eta.noSamples')} description={t('an.eta.noSamplesDesc')} />}
        >
          {(d) => (
            <div className="flex flex-col gap-4">
              <EtaAccuracyKpis data={d} />
              <MaeByHour rows={d.by_hour} />
            </div>
          )}
        </QueryState>
      </Card>
      <EtaModelCard />
    </div>
  );
}
