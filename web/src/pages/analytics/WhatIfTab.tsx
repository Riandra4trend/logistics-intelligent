// What-if on a historical day (LG-FR-73): scenario form → POST /analytics/what-if → poll the job (id kept
// in the URL) → baseline vs scenario PlanMetrics with deltas and solver notes.
import { useMemo, useState, type FormEvent } from 'react';
import { PlayIcon, SplitIcon, XIcon } from 'lucide-react';
import { useWhatIf } from '@/api/hooks/analytics';
import { isJobActive, useJob } from '@/api/hooks/jobs';
import { isApiRequestError } from '@/api/client';
import type { LatLng, WhatIfResult } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { JobProgress } from '@/components/JobProgress';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, Input, Select } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { KpiCard, KpiGrid } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { EmptyState } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useSearchParamState } from '@/lib/hooks';
import { addDays } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { DeltaText } from './compare';
import { comparePlanMetrics, type PlanMetricComparison } from './planMetrics';
import { ScenarioPins, type PinKind } from './ScenarioPins';
import { useMetricFormat } from './useMetricFormat';
import {
  MAX_ADD_DRIVERS,
  MAX_CUTOFF_SHIFT_MIN,
  VEHICLE_TYPES,
  buildScenario,
  isWhatIfResult,
  type WhatIfError,
  type WhatIfFormState,
} from './whatIf';

function WhatIfForm({ canRun, busy, onStarted }: { canRun: boolean; busy: boolean; onStarted: (jobId: string) => void }) {
  const { t } = useI18n();
  const { depotId, depot, today } = useDepot();
  const whatIf = useWhatIf();
  const [form, setForm] = useState<WhatIfFormState>(() => ({
    date: addDays(today, -1),
    addDrivers: '',
    vehicleType: '',
    cutoffShift: '',
    moveDepotTo: null,
    addDepotAt: null,
  }));
  const [attempted, setAttempted] = useState(false);
  const { scenario, errors } = useMemo(() => buildScenario(form, today), [form, today]);
  const server = isApiRequestError(whatIf.error) ? whatIf.error.fieldErrors : {};
  const disabled = !canRun;

  const set = <K extends keyof WhatIfFormState>(key: K, value: WhatIfFormState[K]) => {
    if (whatIf.isError) whatIf.reset(); // server field errors belong to the previous submission
    setForm((s) => ({ ...s, [key]: value }));
  };
  const setPin = (kind: PinKind, p: LatLng | null) => set(kind === 'move' ? 'moveDepotTo' : 'addDepotAt', p);

  const message = (code: WhatIfError | undefined, serverKeys: string[]): string | undefined => {
    if (code) return t(`an.whatif.error.${code}`, { drivers: MAX_ADD_DRIVERS, minutes: MAX_CUTOFF_SHIFT_MIN });
    for (const k of serverKeys) if (server[k]) return server[k];
    return undefined;
  };
  const pinServerKeys = ['scenario.move_depot_to', 'scenario.move_depot_to.lat', 'scenario.move_depot_to.lng', 'scenario.add_depot_at', 'scenario.add_depot_at.lat', 'scenario.add_depot_at.lng'];
  const addDrivers = Number(form.addDrivers);
  const addsDrivers = form.addDrivers.trim() !== '' && Number.isFinite(addDrivers) && addDrivers > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAttempted(true);
    if (!scenario || !depotId || !canRun || busy) return;
    whatIf.mutate(
      { depot_id: depotId, date: form.date, scenario },
      {
        onSuccess: (job) => {
          onStarted(job.id);
          toast.success(t('an.whatif.queued'));
        },
      },
    );
  };

  return (
    <Card title={t('an.whatif.formTitle')} subtitle={t('an.whatif.formSubtitle')}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        {!canRun && <Notice tone="neutral">{t('an.whatif.restricted')}</Notice>}
        <Field label={t('an.whatif.date')} hint={t('an.whatif.dateHint')} error={message(errors.date, ['date'])} required>
          <Input type="date" value={form.date} max={today} disabled={disabled} onChange={(e) => set('date', e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={t('an.whatif.addDrivers')}
            hint={t('an.whatif.addDriversHint', { max: MAX_ADD_DRIVERS })}
            error={message(errors.addDrivers, ['scenario.add_drivers'])}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_ADD_DRIVERS}
              step={1}
              placeholder="0"
              value={form.addDrivers}
              disabled={disabled}
              onChange={(e) => set('addDrivers', e.target.value)}
            />
          </Field>
          <Field label={t('an.whatif.vehicleType')} hint={t('an.whatif.vehicleTypeHint')} error={message(undefined, ['scenario.add_vehicle_type'])}>
            <Select
              value={form.vehicleType}
              disabled={disabled || !addsDrivers}
              placeholder={t('an.whatif.vehicleTypeAuto')}
              options={VEHICLE_TYPES.map((v) => ({ value: v, label: t(`enum.vehicleType.${v}`) }))}
              onChange={(e) => set('vehicleType', e.target.value as WhatIfFormState['vehicleType'])}
            />
          </Field>
        </div>
        <Field
          label={t('an.whatif.cutoffShift')}
          hint={t('an.whatif.cutoffShiftHint', { max: MAX_CUTOFF_SHIFT_MIN })}
          error={message(errors.cutoffShift, ['scenario.cutoff_shift_min'])}
        >
          <Input
            type="number"
            inputMode="numeric"
            min={-MAX_CUTOFF_SHIFT_MIN}
            max={MAX_CUTOFF_SHIFT_MIN}
            step={5}
            placeholder="0"
            value={form.cutoffShift}
            disabled={disabled}
            onChange={(e) => set('cutoffShift', e.target.value)}
            className="sm:w-48"
          />
        </Field>
        <ScenarioPins
          moveTo={form.moveDepotTo}
          addAt={form.addDepotAt}
          onChange={setPin}
          depotLocation={depot?.location ?? null}
          depotName={depot?.name ?? ''}
          disabled={disabled}
          error={message(errors.pins, pinServerKeys)}
        />
        {attempted && errors.form === 'empty' && (
          <p role="alert" className="text-xs text-red-700">
            {t('an.whatif.error.empty')}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
          <Button type="submit" variant="primary" icon={<PlayIcon className="size-4" aria-hidden />} loading={whatIf.isPending} disabled={!canRun || busy || !depotId}>
            {t('an.whatif.run')}
          </Button>
          {busy && <span className="text-xs text-slate-500">{t('an.whatif.busyHint')}</span>}
        </div>
      </form>
    </Card>
  );
}

function ScenarioSummary({ result }: { result: WhatIfResult }) {
  const { t } = useI18n();
  const f = useFormat();
  const sc = result.scenario ?? {};
  const items: string[] = [];
  if (typeof sc.add_drivers === 'number' && sc.add_drivers > 0) {
    items.push(
      sc.add_vehicle_type
        ? t('an.whatif.sumDriversType', { count: sc.add_drivers, type: t(`enum.vehicleType.${sc.add_vehicle_type}`) })
        : t('an.whatif.sumDrivers', { count: sc.add_drivers }),
    );
  }
  if (typeof sc.cutoff_shift_min === 'number' && sc.cutoff_shift_min !== 0) {
    items.push(t('an.whatif.sumCutoff', { minutes: `${sc.cutoff_shift_min > 0 ? '+' : '−'}${f.number(Math.abs(sc.cutoff_shift_min))}` }));
  }
  // Coordinates keep the conventional dot decimal (a locale comma would clash with the lat, lng separator).
  const coord = (v: number) => (Number.isFinite(v) ? v.toFixed(5) : EMPTY);
  if (sc.move_depot_to) items.push(t('an.whatif.sumMove', { lat: coord(sc.move_depot_to.lat), lng: coord(sc.move_depot_to.lng) }));
  if (sc.add_depot_at) items.push(t('an.whatif.sumAdd', { lat: coord(sc.add_depot_at.lat), lng: coord(sc.add_depot_at.lng) }));
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-slate-800">{t('an.whatif.resultFor', { date: f.date(result.date, 'long') })}</p>
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {items.map((s) => (
            <li key={s} className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-xs text-slate-700">
              {s}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function WhatIfResultView({ result }: { result: WhatIfResult }) {
  const { t } = useI18n();
  const f = useFormat();
  const mf = useMetricFormat();
  const rows = useMemo(() => comparePlanMetrics(result.baseline, result.result), [result]);
  const d = result.delta;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const notes = Array.isArray(result.notes) ? result.notes.filter((n): n is string => typeof n === 'string' && n.trim() !== '') : [];

  const columns: Column<PlanMetricComparison>[] = [
    { key: 'metric', header: t('an.weekly.metric'), cell: (r) => t(`an.whatif.metric.${r.key}`) },
    { key: 'baseline', header: t('an.whatif.baseline'), align: 'right', cell: (r) => <span className="text-slate-600">{mf.value(r.kind, r.baseline)}</span> },
    { key: 'scenario', header: t('an.whatif.scenario'), align: 'right', cell: (r) => <span className="font-medium text-slate-900">{mf.value(r.kind, r.scenario)}</span> },
    { key: 'delta', header: t('common.delta'), align: 'right', cell: (r) => <DeltaText value={r.delta} better={r.better} formatAbs={mf.deltaAbs(r.kind)} /> },
  ];

  return (
    <div className="flex flex-col gap-3">
      <ScenarioSummary result={result} />
      <KpiGrid cols={5}>
        <KpiCard label={t('an.whatif.deltaCost')} value={<DeltaText value={num(d.cost)} better="lower" formatAbs={(v) => f.money(v)} />} />
        <KpiCard label={t('an.whatif.deltaDistance')} value={<DeltaText value={num(d.distance_km)} better="lower" formatAbs={(v) => f.km(v)} />} />
        <KpiCard label={t('an.whatif.deltaLate')} value={<DeltaText value={num(d.late_stops)} better="lower" formatAbs={(v) => f.number(v)} />} />
        <KpiCard label={t('an.whatif.deltaUnassigned')} value={<DeltaText value={num(d.unassigned)} better="lower" formatAbs={(v) => f.number(v)} />} />
        <KpiCard label={t('an.whatif.deltaVehicles')} value={<DeltaText value={num(d.vehicles_used)} better="neutral" formatAbs={(v) => f.number(v)} />} />
      </KpiGrid>
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.key} dense caption={t('an.whatif.compareCaption')} />
      <p className="text-xs text-slate-500">
        {t('an.whatif.solverNote', { solver: result.result.solver || EMPTY })}
      </p>
      <section aria-labelledby="an-whatif-notes">
        <h3 id="an-whatif-notes" className="mb-1 text-xs font-medium text-slate-500">
          {t('an.whatif.notes')}
        </h3>
        {notes.length === 0 ? (
          <p className="text-sm text-slate-500">{t('an.whatif.noNotes')}</p>
        ) : (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-slate-800 marker:text-slate-400">
            {notes.map((n, i) => (
              <li key={`${i}-${n}`}>{n}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function WhatIfResultCard({ jobId, onClear }: { jobId: string | null; onClear: () => void }) {
  const { t } = useI18n();
  const job = useJob<WhatIfResult>(jobId);
  const data = job.data;
  return (
    <Card
      title={t('an.whatif.resultTitle')}
      subtitle={jobId ? t('an.whatif.jobId', { id: jobId }) : undefined}
      actions={
        jobId ? (
          <Button size="sm" variant="ghost" icon={<XIcon className="size-3.5" aria-hidden />} onClick={onClear}>
            {t('an.whatif.clearResult')}
          </Button>
        ) : undefined
      }
    >
      {!jobId ? (
        <EmptyState icon={<SplitIcon className="size-8" aria-hidden />} title={t('an.whatif.emptyTitle')} description={t('an.whatif.emptyDesc')} />
      ) : (
        <div className="flex flex-col gap-3">
          {(!data || data.status !== 'completed') && <JobProgress jobId={jobId} />}
          {data && data.kind !== 'what_if' && <Notice tone="warning">{t('an.whatif.wrongJob')}</Notice>}
          {data?.status === 'completed' &&
            data.kind === 'what_if' &&
            (isWhatIfResult(data.result) ? <WhatIfResultView result={data.result} /> : <Notice tone="warning">{t('an.whatif.unreadable')}</Notice>)}
        </div>
      )}
    </Card>
  );
}

/** LG-FR-73 */
export function WhatIfTab() {
  // Contract roles table: POST /analytics/what-if = admin, ops_manager, dispatcher.
  const { canEdit } = usePermissions();
  const canRun = canEdit('whatIf');
  const [jobParam, setJobParam] = useSearchParamState<string>('job', '');
  const jobId = jobParam || null;
  const job = useJob(jobId);
  const busy = !!jobId && (isJobActive(job.data) || (!job.data && !job.isError));

  return (
    <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,460px)_minmax(0,1fr)]">
      <WhatIfForm canRun={canRun} busy={busy} onStarted={setJobParam} />
      <WhatIfResultCard jobId={jobId} onClear={() => setJobParam('')} />
    </div>
  );
}
