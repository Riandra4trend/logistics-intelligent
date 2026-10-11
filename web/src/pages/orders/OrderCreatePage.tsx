// /orders/new: create one order by hand (LG-FR-04/05/10). Client validation + 422 field errors on the
// same fields; idempotent create (created=false → existing order); live insertion notice (LG-FR-30).
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { HashIcon } from 'lucide-react';
import { useCreateOrder } from '@/api/hooks/orders';
import { useServiceTypes } from '@/api/hooks/master';
import { isApiRequestError } from '@/api/client';
import { useDepot } from '@/context/DepotContext';
import { usePermissions } from '@/auth/usePermissions';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { Card, PageContainer, PageHeader } from '@/components/ui/layout';
import { Field, Input, Switch, Textarea } from '@/components/ui/form';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { ServiceTypeSelect } from '@/components/domain/pickers';
import { ButtonLink } from './shared/ButtonLink';
import { NoWriteAccess, OrdersBreadcrumb } from './shared/NoWriteAccess';
import { useReoptNotice } from './shared/hooks';
import { parseNum } from './shared/orderUtils';
import {
  draftToPayload,
  emptyDraft,
  generateExternalRef,
  renderedFieldKeys,
  validateDraft,
  type FormErrors,
  type LocationDraft,
  type OrderDraft,
} from './create/formModel';
import { ServiceTypeHint } from './create/ServiceTypeHint';
import { LocationFields } from './create/LocationFields';
import { ItemsEditor } from './create/ItemsEditor';
import { SkillsField } from './create/SkillsField';

export default function OrderCreatePage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  if (!canEdit('orders')) return <NoWriteAccess title={t('orders.create.title')} message={t('orders.create.forbidden')} />;
  return <OrderCreateForm />;
}

function OrderCreateForm() {
  const { t } = useI18n();
  const f = useFormat();
  const navigate = useNavigate();
  const { depot, depotId, timezone, today } = useDepot();
  const serviceTypes = useServiceTypes();
  const create = useCreateOrder();
  const reoptNotice = useReoptNotice();
  const formRef = useRef<HTMLFormElement>(null);
  const refId = useId();

  const [draft, setDraft] = useState<OrderDraft>(emptyDraft);
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FormErrors>({});

  const serviceType = serviceTypes.data?.find((s) => s.code === draft.service_type) ?? null;
  const impliedSkills = serviceType?.required_skills ?? [];
  const windowEndRequired = serviceType?.deadline_rule.kind === 'customer_window';
  const pending = create.isPending;

  const clientErrors = useMemo(
    () => (attempted ? validateDraft(draft, { t, timezone, windowEndRequired }) : {}),
    [attempted, draft, t, timezone, windowEndRequired],
  );
  const errors: FormErrors = { ...serverErrors, ...clientErrors };
  const errorCount = Object.keys(clientErrors).length;
  const rendered = renderedFieldKeys(draft);
  const otherServerErrors = Object.entries(serverErrors).filter(([key]) => !rendered.has(key));

  const clearServerErrors = (keys: string[]) =>
    setServerErrors((prev) => {
      if (!keys.some((k) => k in prev)) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
  const set = <K extends keyof OrderDraft>(key: K, value: OrderDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    clearServerErrors([key]);
  };
  const setLocation = (which: 'dropoff' | 'pickup', patch: Partial<LocationDraft>) => {
    setDraft((d) => ({ ...d, [which]: { ...d[which], ...patch } }));
    clearServerErrors([which, ...Object.keys(patch).map((k) => `${which}.${k}`)]);
  };

  const focusFirstError = () =>
    window.requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!depotId || pending) return;
    setAttempted(true);
    const found = validateDraft(draft, { t, timezone, windowEndRequired });
    if (Object.keys(found).length > 0) {
      focusFirstError();
      return;
    }
    create.mutate(draftToPayload(draft, { timezone, depotId, impliedSkills }), {
      onSuccess: (res) => {
        const ref = res.order.external_ref;
        if (res.created) toast.success(t('orders.create.created', { ref }));
        else toast.info(t('orders.create.existing', { ref }));
        reoptNotice(res.reopt_event_id, t('orders.create.insertedLive'));
        navigate(`/orders/${encodeURIComponent(res.order.id)}`);
      },
      onError: (err) => {
        if (isApiRequestError(err) && Object.keys(err.fieldErrors).length > 0) {
          setServerErrors(err.fieldErrors);
          focusFirstError();
        }
      },
    });
  };

  const cod = parseNum(draft.cod_amount);
  const depotLabel = depot ? `${depot.code} · ${depot.name}` : '';
  const depotLocation = depot?.location ?? null;

  return (
    <PageContainer>
      <PageHeader breadcrumb={<OrdersBreadcrumb />} title={t('orders.create.title')} subtitle={t('orders.create.subtitle', { depot: depotLabel })} />
      <form ref={formRef} onSubmit={onSubmit} noValidate aria-label={t('orders.create.title')}>
        <fieldset disabled={pending} className="flex min-w-0 flex-col gap-4">
          {otherServerErrors.length > 0 && (
            <Notice tone="danger" title={t('orders.create.otherErrors')}>
              <ul className="list-disc pl-4">
                {otherServerErrors.map(([key, msg]) => (
                  <li key={key}>
                    <span className="font-mono text-xs">{key}</span>: {msg}
                  </li>
                ))}
              </ul>
            </Notice>
          )}

          <div className="grid items-start gap-4 xl:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-4">
              <Card title={t('orders.create.sectionRef')}>
                <div className="flex flex-col gap-3">
                  <Field label={t('orders.create.externalRef')} required error={errors.external_ref} hint={t('orders.create.externalRefHint')} htmlFor={refId}>
                    <div className="flex gap-2">
                      <Input
                        id={refId}
                        value={draft.external_ref}
                        onChange={(e) => set('external_ref', e.target.value)}
                        invalid={!!errors.external_ref}
                        aria-required
                        aria-describedby={errors.external_ref ? `${refId}-error` : `${refId}-hint`}
                        autoComplete="off"
                        className="font-mono"
                      />
                      <Button icon={<HashIcon className="size-3.5" aria-hidden />} onClick={() => set('external_ref', generateExternalRef(today))}>
                        {t('orders.create.generateRef')}
                      </Button>
                    </div>
                  </Field>
                  <Field label={t('orders.create.serviceType')} required error={errors.service_type}>
                    <ServiceTypeSelect
                      value={draft.service_type}
                      onChange={(v) => set('service_type', v)}
                      placeholder={t('orders.create.serviceTypePlaceholder')}
                    />
                  </Field>
                  {serviceType && <ServiceTypeHint serviceType={serviceType} />}
                </div>
              </Card>

              <Card title={t('orders.create.sectionCustomer')}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('orders.create.customerName')} required error={errors.customer_name}>
                    <Input value={draft.customer_name} onChange={(e) => set('customer_name', e.target.value)} autoComplete="off" />
                  </Field>
                  <Field label={t('orders.create.customerPhone')} required error={errors.customer_phone} hint={t('orders.create.phoneHint')}>
                    <Input
                      type="tel"
                      inputMode="tel"
                      value={draft.customer_phone}
                      onChange={(e) => set('customer_phone', e.target.value)}
                      autoComplete="off"
                      placeholder="0812 3456 7890"
                    />
                  </Field>
                </div>
              </Card>

              <Card title={t('orders.create.sectionWindow')} subtitle={t('common.timezone', { tz: timezone })}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('orders.create.windowStart')} optionalLabel={t('common.optional')} error={errors.window_start}>
                    <Input type="datetime-local" value={draft.window_start} onChange={(e) => set('window_start', e.target.value)} />
                  </Field>
                  <Field
                    label={t('orders.create.windowEnd')}
                    required={windowEndRequired}
                    optionalLabel={windowEndRequired ? undefined : t('common.optional')}
                    error={errors.window_end}
                    hint={windowEndRequired ? t('orders.create.windowRequiredByService') : undefined}
                  >
                    <Input type="datetime-local" value={draft.window_end} onChange={(e) => set('window_end', e.target.value)} />
                  </Field>
                </div>
                <p className="mt-2 text-xs text-slate-500">{t('orders.create.windowHint')}</p>
              </Card>

              <Card title={t('orders.create.sectionLoad')}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('orders.create.weight')} error={errors.weight_kg} hint={t('orders.create.defaultHint', { value: f.weight(1) })}>
                    <Input type="number" min={0} step="any" inputMode="decimal" value={draft.weight_kg} onChange={(e) => set('weight_kg', e.target.value)} placeholder="1" />
                  </Field>
                  <Field label={t('orders.create.volume')} error={errors.volume_m3} hint={t('orders.create.defaultHint', { value: f.volume(0.01) })}>
                    <Input type="number" min={0} step="any" inputMode="decimal" value={draft.volume_m3} onChange={(e) => set('volume_m3', e.target.value)} placeholder="0.01" />
                  </Field>
                  <Field label={t('orders.create.parcels')} error={errors.parcel_count} hint={t('orders.create.defaultHint', { value: '1' })}>
                    <Input type="number" min={1} step={1} inputMode="numeric" value={draft.parcel_count} onChange={(e) => set('parcel_count', e.target.value)} placeholder="1" />
                  </Field>
                  <Field
                    label={t('orders.create.cod')}
                    error={errors.cod_amount}
                    hint={cod !== null && cod > 0 ? f.money(cod) : t('orders.create.codHint')}
                  >
                    <Input type="number" min={0} step="any" inputMode="numeric" value={draft.cod_amount} onChange={(e) => set('cod_amount', e.target.value)} placeholder="0" />
                  </Field>
                </div>
                <Field label={t('orders.create.handlingNotes')} optionalLabel={t('common.optional')} error={errors.handling_notes} hint={t('orders.create.handlingNotesHint')} className="mt-3">
                  <Textarea rows={2} value={draft.handling_notes} onChange={(e) => set('handling_notes', e.target.value)} />
                </Field>
              </Card>

              <Card title={t('orders.create.sectionItems')} subtitle={t('common.optional')}>
                <ItemsEditor
                  items={draft.items}
                  onChange={(items) => setDraft((d) => ({ ...d, items }))}
                  errors={errors}
                  onFieldEdited={clearServerErrors}
                />
              </Card>

              <Card title={t('orders.create.sectionSkills')} subtitle={t('orders.create.skillsHint')}>
                <SkillsField value={draft.required_skills} onChange={(v) => set('required_skills', v)} impliedSkills={impliedSkills} />
              </Card>
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              <Card title={t('orders.create.sectionDropoff')}>
                <LocationFields
                  prefix="dropoff"
                  title={t('orders.create.sectionDropoff')}
                  value={draft.dropoff}
                  onChange={(p) => setLocation('dropoff', p)}
                  errors={errors}
                  depotId={depotId ?? undefined}
                  depotLocation={depotLocation}
                  timezone={timezone}
                />
              </Card>

              <Card
                title={t('orders.create.sectionPickup')}
                actions={
                  <Switch
                    checked={draft.isPickupDelivery}
                    onChange={(v) => set('isPickupDelivery', v)}
                    label={t('orders.create.pdToggle')}
                    disabled={pending}
                  />
                }
              >
                {draft.isPickupDelivery ? (
                  <LocationFields
                    prefix="pickup"
                    title={t('orders.create.sectionPickup')}
                    value={draft.pickup}
                    onChange={(p) => setLocation('pickup', p)}
                    errors={errors}
                    depotId={depotId ?? undefined}
                    depotLocation={depotLocation}
                    timezone={timezone}
                  />
                ) : (
                  <p className="text-sm text-slate-500">{t('orders.create.pdHint')}</p>
                )}
              </Card>
            </div>
          </div>
        </fieldset>

        <div className="sticky bottom-0 z-10 -mx-4 mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 py-3 lg:-mx-5 lg:px-5">
          {attempted && errorCount > 0 && (
            <p role="alert" className="mr-auto text-sm text-red-700">
              {errorCount === 1 ? t('orders.v.fixErrorsOne') : t('orders.v.fixErrors', { count: errorCount })}
            </p>
          )}
          <ButtonLink to="/orders">{t('common.cancel')}</ButtonLink>
          <Button type="submit" variant="primary" loading={pending}>
            {t('orders.create.submit')}
          </Button>
        </div>
      </form>
    </PageContainer>
  );
}
