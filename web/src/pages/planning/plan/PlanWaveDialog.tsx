// "Plan wave" dialog: PlanParams (LG-FR-20/24/25/26) and an optional driver subset → POST /plans.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { PlayIcon } from 'lucide-react';
import type { Plan, PlanParams, Shift, Wave } from '@/api/types';
import { useCreatePlan } from '@/api/hooks/planning';
import { isApiRequestError } from '@/api/client';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Input, Segmented } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import {
  buildPlanCreate,
  formFromParams,
  hasErrors,
  MAX_STOPS_LIMIT,
  serverFieldErrors,
  TIME_LIMIT_DEFAULT,
  TIME_LIMIT_MAX,
  TIME_LIMIT_MIN,
  validatePlanForm,
  type ParamsFormErrors,
  type PlanParamsForm,
  type Solver,
} from '../logic/params';
import { solverName } from '../logic/metricFormat';

export interface PlanWaveDialogProps {
  open: boolean;
  onClose: () => void;
  wave: Wave;
  /** Drivers on shift (shiftsOnDuty). */
  drivers: Shift[];
  /** Params of the plan being replaced (re-planning keeps the dispatcher's choices). */
  initialParams: PlanParams | null;
  onCreated: (plan: Plan) => void;
}

type DriverMode = 'all' | 'pick';

export function PlanWaveDialog({ open, onClose, wave, drivers, initialParams, onCreated }: PlanWaveDialogProps) {
  const { t } = useI18n();
  const f = useFormat();
  const { depotId, date } = useDepot();
  const createPlan = useCreatePlan();
  const formId = useId();
  const [form, setForm] = useState<PlanParamsForm>(() => formFromParams(initialParams));
  const [driverMode, setDriverMode] = useState<DriverMode>('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);

  // Fresh form every time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setForm(formFromParams(initialParams));
    setDriverMode('all');
    setPicked(drivers.map((d) => d.driver_id));
    setSubmitted(false);
    createPlan.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const driverIds = driverMode === 'all' ? null : picked;
  const errors: ParamsFormErrors = submitted ? validatePlanForm(form, driverIds) : {};
  const server = isApiRequestError(createPlan.error) ? serverFieldErrors(createPlan.error.fieldErrors) : {};
  const errorText = (key: keyof ParamsFormErrors): string | null => {
    const code = errors[key];
    if (code === 'timeLimitRange') return t('plan.dialog.timeLimitError', { min: TIME_LIMIT_MIN, max: TIME_LIMIT_MAX });
    if (code === 'maxStopsRange') return t('plan.dialog.maxStopsError', { max: MAX_STOPS_LIMIT });
    if (code === 'driversEmpty') return t('plan.dialog.driversError');
    return server[key] ?? null;
  };

  const set = <K extends keyof PlanParamsForm>(key: K, value: PlanParamsForm[K]) => setForm((prev) => ({ ...prev, [key]: value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!depotId || hasErrors(validatePlanForm(form, driverIds))) return;
    createPlan.mutate(buildPlanCreate({ depotId, date, waveId: wave.id, form, driverIds }), {
      onSuccess: (plan) => {
        toast.success(t('plan.dialog.started', { wave: wave.name }));
        onCreated(plan);
      },
    });
  };

  const togglePicked = (id: string) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const pending = createPlan.isPending;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!pending}
      size="lg"
      title={t('plan.dialog.title', { wave: wave.name })}
      description={t('plan.dialog.description', {
        orders: f.number(wave.orders_count),
        drivers: f.number(drivers.length),
        start: f.time(wave.start_at),
      })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={pending} icon={<PlayIcon className="size-3.5" aria-hidden />}>
            {t('plan.dialog.submit')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {drivers.length === 0 && (
          <Notice tone="warning" title={t('plan.dialog.noDriversTitle')}>
            {t('plan.dialog.noDriversBody')}
          </Notice>
        )}
        {wave.orders_count === 0 && <Notice tone="info">{t('plan.dialog.noOrders')}</Notice>}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-700">{t('plan.dialog.solver')}</span>
            <Segmented<Solver>
              size="sm"
              className="self-start"
              label={t('plan.dialog.solver')}
              value={form.solver}
              onChange={(v) => set('solver', v)}
              options={[
                { value: 'ortools', label: solverName('ortools') },
                { value: 'pyvrp', label: solverName('pyvrp') },
              ]}
            />
            <p className="text-xs text-slate-500">{form.solver === 'pyvrp' ? t('plan.dialog.solverPyvrpHint') : t('plan.dialog.solverOrtoolsHint')}</p>
          </div>
          <Field
            label={t('plan.dialog.timeLimit')}
            hint={t('plan.dialog.timeLimitHint', { min: TIME_LIMIT_MIN, max: TIME_LIMIT_MAX, def: TIME_LIMIT_DEFAULT })}
            error={errorText('timeLimit')}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={TIME_LIMIT_MIN}
              max={TIME_LIMIT_MAX}
              step={1}
              value={form.timeLimit}
              onChange={(e) => set('timeLimit', e.target.value)}
            />
          </Field>
          <Field label={t('plan.dialog.maxStops')} optionalLabel={t('common.optional')} hint={t('plan.dialog.maxStopsHint')} error={errorText('maxStops')}>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_STOPS_LIMIT}
              step={1}
              placeholder={t('plan.dialog.maxStopsPlaceholder')}
              value={form.maxStops}
              onChange={(e) => set('maxStops', e.target.value)}
            />
          </Field>
        </div>

        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-1.5 text-xs font-medium text-slate-700">{t('plan.dialog.constraints')}</legend>
          <Checkbox
            checked={form.balanceWorkload}
            onChange={(e) => set('balanceWorkload', e.target.checked)}
            label={t('plan.dialog.balanceWorkload')}
            description={t('plan.dialog.balanceWorkloadHint')}
          />
          <Checkbox
            checked={form.useTerritories}
            onChange={(e) => set('useTerritories', e.target.checked)}
            label={t('plan.dialog.useTerritories')}
            description={t('plan.dialog.useTerritoriesHint')}
          />
          <Checkbox
            checked={form.respectRestrictions}
            onChange={(e) => set('respectRestrictions', e.target.checked)}
            label={t('plan.dialog.respectRestrictions')}
            description={t('plan.dialog.respectRestrictionsHint')}
          />
          <Checkbox
            checked={form.consolidateSameAddress}
            onChange={(e) => set('consolidateSameAddress', e.target.checked)}
            label={t('plan.dialog.consolidate')}
            description={t('plan.dialog.consolidateHint')}
          />
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-xs font-medium text-slate-700">{t('plan.dialog.drivers')}</legend>
          <label className="flex items-center gap-2 text-sm text-slate-800">
            <input
              type="radio"
              name={`${formId}-drivers`}
              className="size-4 accent-blue-700"
              checked={driverMode === 'all'}
              onChange={() => setDriverMode('all')}
            />
            {t('plan.dialog.driversAll', { count: drivers.length })}
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-800">
            <input
              type="radio"
              name={`${formId}-drivers`}
              className="size-4 accent-blue-700"
              checked={driverMode === 'pick'}
              onChange={() => setDriverMode('pick')}
              disabled={drivers.length === 0}
            />
            {t('plan.dialog.driversPick')}
          </label>
          {driverMode === 'pick' && (
            <div className="ml-6 rounded-md border border-slate-200">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-1.5 text-xs text-slate-600">
                <span className="num">{t('common.selected', { count: picked.length })}</span>
                <span className="flex gap-2">
                  <Button size="xs" variant="link" onClick={() => setPicked(drivers.map((d) => d.driver_id))}>
                    {t('common.selectAll')}
                  </Button>
                  <Button size="xs" variant="link" onClick={() => setPicked([])}>
                    {t('common.clearSelection')}
                  </Button>
                </span>
              </div>
              <ul className="scrollbar-thin grid max-h-56 grid-cols-1 gap-x-3 overflow-y-auto px-2.5 py-1.5 sm:grid-cols-2">
                {drivers.map((d) => (
                  <li key={d.driver_id} className="py-1">
                    <Checkbox
                      checked={picked.includes(d.driver_id)}
                      onChange={() => togglePicked(d.driver_id)}
                      label={d.driver_name}
                      description={`${f.timeRange(d.start_at, d.end_at)} · ${d.vehicle_plate ?? t('plan.drivers.noVehicle')}`}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {errorText('drivers') && (
            <p role="alert" className="text-xs text-red-700">
              {errorText('drivers')}
            </p>
          )}
        </fieldset>
      </form>
    </Dialog>
  );
}
