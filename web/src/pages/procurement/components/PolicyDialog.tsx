import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useProcurementPolicy, useSaveProcurementPolicy } from '@/api/hooks/networkProcurement';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field, Input, Select, Switch } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { QueryState } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { policyToForm, validatePolicyForm, type PolicyForm } from './procModel';

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-md border border-slate-200 p-3">
      <legend className="px-1 text-sm font-semibold text-slate-900">{title}</legend>
      {hint && <p className="-mt-1 text-xs text-slate-500">{hint}</p>}
      {children}
    </fieldset>
  );
}

/**
 * Procurement policy (GET/PUT /network/procurement/policy): the knobs a retail client tunes — risk thresholds per
 * ABC class, emergency lead times and auto-approval limit, batching cut-off, escalation, sourcing model, PO policy.
 * Read-only roles see the values without inputs.
 */
export function PolicyDialog({ open, onClose, editable }: { open: boolean; onClose: () => void; editable: boolean }) {
  const { t } = useI18n();
  const query = useProcurementPolicy(open);
  return (
    <Dialog open={open} onClose={onClose} size="xl" title={t('proc.policy.title')} description={t('proc.policy.description')}>
      <QueryState query={query}>
        {(policy) => <PolicyFormView key={JSON.stringify(policy)} initial={policyToForm(policy)} editable={editable} onClose={onClose} />}
      </QueryState>
    </Dialog>
  );
}

function PolicyFormView({ initial, editable, onClose }: { initial: PolicyForm; editable: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const formId = useId();
  const save = useSaveProcurementPolicy();
  const [form, setForm] = useState<PolicyForm>(initial);
  const [submitted, setSubmitted] = useState(false);
  const { errors, body } = useMemo(() => validatePolicyForm(form), [form]);
  useEffect(() => setForm(initial), [initial]);
  const err = (k: string) => (submitted && errors[k] ? t(errors[k]!) : null);
  const set = <K extends keyof PolicyForm>(k: K, v: PolicyForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const num = (k: keyof PolicyForm, label: string, opts: { step?: number | 'any'; hint?: string; suffix?: string } = {}) => (
    <Field label={opts.suffix ? `${label} (${opts.suffix})` : label} hint={opts.hint} error={err(k)}>
      <Input
        type="number"
        step={opts.step ?? 1}
        value={form[k] as string}
        onChange={(e) => set(k, e.target.value as never)}
        invalid={!!err(k)}
      />
    </Field>
  );
  const submit = () => {
    setSubmitted(true);
    if (!body) return;
    save.mutate(body, {
      onSuccess: () => {
        toast.success(t('proc.policy.savedToast'));
        onClose();
      },
    });
  };
  return (
    <form
      id={formId}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex flex-col gap-4"
    >
      {!editable && <Notice tone="neutral">{t('proc.common.readOnly')}</Notice>}
      {submitted && !body && <Notice tone="danger">{t('proc.form.fixErrors')}</Notice>}
      <fieldset disabled={!editable || save.isPending} className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title={t('proc.policy.sectionRisk')} hint={t('proc.policy.sectionRiskHint')}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('proc.policy.thresholdsCaption')}</caption>
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th scope="col" className="py-1 font-medium">{t('proc.policy.abcClass')}</th>
                  <th scope="col" className="py-1 font-medium">{t('proc.policy.critical')}</th>
                  <th scope="col" className="py-1 font-medium">{t('proc.policy.warning')}</th>
                </tr>
              </thead>
              <tbody>
                {(['A', 'B', 'C'] as const).map((c) => (
                  <tr key={c}>
                    <th scope="row" className="py-1 pr-2 text-left font-medium text-slate-800">{t('proc.policy.classLabel', { cls: c })}</th>
                    {(['critical', 'warning'] as const).map((lvl) => (
                      <td key={lvl} className="py-1 pr-2">
                        <Input
                          type="number"
                          size="sm"
                          step={1}
                          aria-label={t('proc.policy.thresholdAria', { cls: c, level: t(`proc.policy.${lvl}`) })}
                          value={form.thresholds[c][lvl]}
                          invalid={!!err(`th.${c}.${lvl}`)}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, thresholds: { ...f.thresholds, [c]: { ...f.thresholds[c], [lvl]: e.target.value } } }))
                          }
                        />
                        {err(`th.${c}.${lvl}`) && <p className="mt-0.5 text-xs text-red-700">{err(`th.${c}.${lvl}`)}</p>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {num('hysteresis_pp', t('proc.policy.hysteresis'), { suffix: '%', step: 1 })}
            {num('risk_interval_minutes', t('proc.policy.interval'), { suffix: t('proc.common.minutesShort') })}
          </div>
          <Switch
            checked={form.critical_on_expected_stockout}
            onChange={(v) => set('critical_on_expected_stockout', v)}
            label={t('proc.policy.criticalOnExpected')}
          />
          <Switch checked={form.auto_request} onChange={(v) => set('auto_request', v)} label={t('proc.policy.autoRequest')} />
        </Section>

        <Section title={t('proc.policy.sectionEmergency')} hint={t('proc.policy.sectionEmergencyHint')}>
          <div className="grid grid-cols-2 gap-3">
            {num('service_level_pct', t('proc.policy.serviceLevel'), { suffix: '%', step: 0.1 })}
            {num('auto_approve_max_value', t('proc.policy.autoApproveMax'), { suffix: 'Rp', step: 100000, hint: t('proc.policy.autoApproveHint') })}
            {num('lead_store_h', t('proc.policy.leadStore'), { suffix: t('proc.common.hoursShort'), step: 0.5 })}
            {num('lead_dark_h', t('proc.policy.leadDark'), { suffix: t('proc.common.hoursShort'), step: 0.5 })}
            {num('buffer_h', t('proc.policy.buffer'), { suffix: t('proc.common.hoursShort'), step: 0.5 })}
            {num('loading_minutes', t('proc.policy.loading'), { suffix: t('proc.common.minutesShort') })}
            {num('batch_cutoff_minutes', t('proc.policy.cutoff'), { suffix: t('proc.common.minutesShort'), hint: t('proc.policy.cutoffHint') })}
            {num('ack_escalation_minutes', t('proc.policy.escalation'), { suffix: t('proc.common.minutesShort'), hint: t('proc.policy.escalationHint') })}
          </div>
        </Section>

        <Section title={t('proc.policy.sectionSourcing')} hint={t('proc.policy.sectionSourcingHint')}>
          <Field label={t('proc.policy.sourcingLevel')}>
            <Select
              value={form.sourcing_level}
              onChange={(e) => set('sourcing_level', e.target.value as PolicyForm['sourcing_level'])}
              options={[
                { value: '0', label: t('proc.policy.level0') },
                { value: '1', label: t('proc.policy.level1') },
                { value: '2', label: t('proc.policy.level2') },
              ]}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {num('cost_per_case_km', t('proc.policy.costPerCaseKm'), { suffix: 'Rp', step: 'any' })}
            {num('drop_cost', t('proc.policy.dropCost'), { suffix: 'Rp', step: 1000 })}
            {num('deviation_penalty_per_case', t('proc.policy.deviation'), { suffix: 'Rp', hint: t('proc.policy.deviationHint') })}
            {num('dc_safety_days', t('proc.policy.dcSafetyDays'), { suffix: t('proc.common.daysShort'), step: 0.5 })}
          </div>
        </Section>

        <Section title={t('proc.policy.sectionPo')} hint={t('proc.policy.sectionPoHint')}>
          <div className="grid grid-cols-2 gap-3">
            {num('po_service_level_pct', t('proc.policy.poServiceLevel'), { suffix: '%', step: 0.1 })}
            {num('po_review_days', t('proc.policy.poReviewDays'), { suffix: t('proc.common.daysShort') })}
            {num('order_cost', t('proc.policy.orderCost'), { suffix: 'Rp', step: 10000 })}
            {num('holding_rate_pct', t('proc.policy.holdingRate'), { suffix: t('proc.policy.perYear'), step: 1 })}
          </div>
          <Switch checked={form.eoq_min_lot} onChange={(v) => set('eoq_min_lot', v)} label={t('proc.policy.eoqMinLot')} />
        </Section>

        <Section title={t('proc.policy.sectionStores')} hint={t('proc.policy.sectionStoresHint')}>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('proc.policy.storeOpen')} error={err('store_open')}>
              <Input type="time" value={form.store_open} onChange={(e) => set('store_open', e.target.value)} />
            </Field>
            <Field label={t('proc.policy.storeClose')} error={err('store_close')}>
              <Input type="time" value={form.store_close} onChange={(e) => set('store_close', e.target.value)} />
            </Field>
            <Field label={t('proc.policy.darkOpen')} error={err('dark_open')}>
              <Input type="time" value={form.dark_open} onChange={(e) => set('dark_open', e.target.value)} />
            </Field>
            <Field label={t('proc.policy.darkClose')} error={err('dark_close')}>
              <Input type="time" value={form.dark_close} onChange={(e) => set('dark_close', e.target.value)} />
            </Field>
            <Field label={t('proc.policy.arrivalTime')} hint={t('proc.policy.arrivalTimeHint')} error={err('regular_arrival_time')}>
              <Input type="time" value={form.regular_arrival_time} onChange={(e) => set('regular_arrival_time', e.target.value)} />
            </Field>
            {num('backroom_pct', t('proc.policy.backroom'), { suffix: '%', hint: t('proc.policy.backroomHint') })}
          </div>
        </Section>

        <Section title={t('proc.policy.sectionPeak')} hint={t('proc.policy.sectionPeakHint')}>
          {num('truck_ban_pct', t('proc.policy.truckBan'), { suffix: '%', hint: t('proc.policy.truckBanHint') })}
        </Section>
      </fieldset>
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
        <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
          {editable ? t('common.cancel') : t('common.close')}
        </Button>
        {editable && (
          <Button variant="primary" type="submit" loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        )}
      </div>
    </form>
  );
}
