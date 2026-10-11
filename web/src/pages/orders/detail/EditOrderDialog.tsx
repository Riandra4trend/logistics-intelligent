// Edit the delivery window and the drop-off address / pin of an order (LG-FR-04/05).
// Mounted only while open, so every opening starts from the current order.
import { useId, useMemo, useState, type FormEvent } from 'react';
import type { LatLng, OrderDetail } from '@/api/types';
import { useSetOrderLocation, useUpdateOrder } from '@/api/hooks/orders';
import { useServiceTypeLookup } from '@/api/hooks/master';
import { isApiRequestError } from '@/api/client';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { LocationPicker } from '../shared/LocationPicker';
import { useReoptNotice } from '../shared/hooks';
import { ADDRESS_TYPES, type FormErrors } from '../create/formModel';
import {
  ADDRESS_MAX,
  EDIT_FIELD_KEYS,
  draftFromOrder,
  locationErrorsToDraftKeys,
  planEdit,
  validateEdit,
  type EditDraft,
} from './editModel';

export function EditOrderDialog({
  order,
  timezone,
  depotLocation,
  focus,
  onClose,
}: {
  order: OrderDetail;
  timezone: string;
  depotLocation: LatLng | null;
  /** Which section gets the initial focus ("Tetapkan pin" opens the address part). */
  focus: 'window' | 'address';
  onClose: () => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const update = useUpdateOrder();
  const setLocation = useSetOrderLocation();
  const reoptNotice = useReoptNotice();
  const serviceType = useServiceTypeLookup()(order.service_type);
  const windowEndRequired = serviceType?.deadline_rule.kind === 'customer_window';

  const initial = useMemo(() => draftFromOrder(order, timezone), [order, timezone]);
  const [draft, setDraft] = useState<EditDraft>(initial);
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FormErrors>({});
  const pending = update.isPending || setLocation.isPending;

  const ctx = { t, timezone, windowEndRequired };
  const clientErrors = attempted ? validateEdit(draft, initial, ctx) : {};
  const errors: FormErrors = { ...serverErrors, ...clientErrors };
  const otherServerErrors = Object.entries(serverErrors).filter(([key]) => !EDIT_FIELD_KEYS.has(key));
  const dirty = planEdit(draft, initial, timezone).kind !== 'none';
  const addressChangedPinKept =
    draft.address.trim() !== initial.address.trim() && draft.lat === initial.lat && draft.lng === initial.lng && draft.lat !== '';

  const set = (patch: Partial<EditDraft>, keys: string[]) => {
    setDraft((d) => ({ ...d, ...patch }));
    setServerErrors((prev) => {
      if (!keys.some((k) => k in prev)) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setAttempted(true);
    if (Object.keys(validateEdit(draft, initial, ctx)).length > 0) return;
    const plan = planEdit(draft, initial, timezone);
    const ref = order.external_ref;
    if (plan.kind === 'none') {
      onClose();
      return;
    }
    if (plan.kind === 'location') {
      setLocation.mutate(
        { id: order.id, body: plan.body },
        {
          onSuccess: () => {
            toast.success(t('orders.edit.pinSaved', { ref }));
            onClose();
          },
          onError: (err) => {
            if (isApiRequestError(err)) setServerErrors(locationErrorsToDraftKeys(err.fieldErrors));
          },
        },
      );
      return;
    }
    update.mutate(
      { id: order.id, body: plan.body },
      {
        onSuccess: (res) => {
          toast.success(t('orders.edit.saved', { ref }));
          reoptNotice(res.reopt_event_id, t('orders.edit.reopt'));
          onClose();
        },
        onError: (err) => {
          if (isApiRequestError(err)) setServerErrors(err.fieldErrors);
        },
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!pending}
      size="lg"
      title={t('orders.edit.title', { ref: order.external_ref })}
      description={t('orders.edit.description')}
      footer={
        <>
          {!dirty && <span className="mr-auto text-xs text-slate-500">{t('orders.edit.noChanges')}</span>}
          <Button onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={pending} disabled={!dirty}>
            {t('common.saveChanges')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate aria-label={t('orders.edit.title', { ref: order.external_ref })}>
        <fieldset disabled={pending} className="flex min-w-0 flex-col gap-5">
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

          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-slate-900">{t('orders.edit.windowSection')}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('orders.create.windowStart')} optionalLabel={initial.window_start ? undefined : t('common.optional')} error={errors.window_start}>
                <Input
                  type="datetime-local"
                  autoFocus={focus === 'window'}
                  value={draft.window_start}
                  onChange={(e) => set({ window_start: e.target.value }, ['window_start'])}
                />
              </Field>
              <Field
                label={t('orders.create.windowEnd')}
                required={windowEndRequired}
                optionalLabel={windowEndRequired || initial.window_end ? undefined : t('common.optional')}
                error={errors.window_end}
              >
                <Input type="datetime-local" value={draft.window_end} onChange={(e) => set({ window_end: e.target.value }, ['window_end'])} />
              </Field>
            </div>
            <p className="text-xs text-slate-500">{t('common.timezone', { tz: timezone })}</p>
          </section>

          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold text-slate-900">{t('orders.edit.addressSection')}</h3>
            <Field label={t('common.address')} required error={errors['dropoff.address']}>
              <Textarea
                rows={2}
                maxLength={ADDRESS_MAX}
                autoFocus={focus === 'address'}
                value={draft.address}
                onChange={(e) => set({ address: e.target.value }, ['dropoff.address', 'dropoff'])}
                autoComplete="street-address"
              />
            </Field>
            {addressChangedPinKept && <Notice tone="info">{t('orders.edit.addressChangedHint')}</Notice>}
            <LocationPicker
              idPrefix="edit-dropoff"
              label={t('orders.create.sectionDropoff')}
              address={draft.address}
              lat={draft.lat}
              lng={draft.lng}
              onChange={(lat, lng) => set({ lat, lng }, ['dropoff.lat', 'dropoff.lng', 'dropoff'])}
              errors={{ lat: errors['dropoff.lat'], lng: errors['dropoff.lng'] }}
              depotId={order.depot_id}
              depotLocation={depotLocation}
              disabled={pending}
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t('orders.create.addressType')} error={errors['dropoff.address_type']}>
                <Select
                  value={draft.address_type}
                  onChange={(e) => {
                    const v = ADDRESS_TYPES.find((a) => a === e.target.value);
                    if (v) set({ address_type: v }, ['dropoff.address_type']);
                  }}
                  options={ADDRESS_TYPES.map((a) => ({ value: a, label: t(`enum.addressType.${a}`) }))}
                />
              </Field>
              <Field label={t('orders.create.contactName')} optionalLabel={t('common.optional')} error={errors['dropoff.contact_name']}>
                <Input value={draft.contact_name} onChange={(e) => set({ contact_name: e.target.value }, ['dropoff.contact_name'])} autoComplete="off" />
              </Field>
              <Field label={t('orders.create.contactPhone')} optionalLabel={t('common.optional')} error={errors['dropoff.contact_phone']}>
                <Input
                  type="tel"
                  inputMode="tel"
                  value={draft.contact_phone}
                  onChange={(e) => set({ contact_phone: e.target.value }, ['dropoff.contact_phone'])}
                  autoComplete="off"
                />
              </Field>
            </div>
          </section>
        </fieldset>
      </form>
    </Dialog>
  );
}
