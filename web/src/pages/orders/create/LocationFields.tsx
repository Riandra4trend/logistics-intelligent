// Address block of the create form (drop-off, and pickup for P&D orders): address, pin, type, contact,
// plus the pickup window for P&D pickups.
import type { LatLng } from '@/api/types';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { LocationPicker } from '../shared/LocationPicker';
import { ADDRESS_TYPES, type FormErrors, type LocationDraft } from './formModel';

export function LocationFields({
  prefix,
  title,
  value,
  onChange,
  errors,
  depotId,
  depotLocation,
  timezone,
}: {
  prefix: 'dropoff' | 'pickup';
  /** Section title, used for the map's accessible name. */
  title: string;
  value: LocationDraft;
  onChange: (patch: Partial<LocationDraft>) => void;
  errors: FormErrors;
  depotId: string | undefined;
  depotLocation: LatLng | null;
  timezone: string;
}) {
  const { t } = useI18n();
  const err = (k: string) => errors[`${prefix}.${k}`];
  const addressTypeOptions = ADDRESS_TYPES.map((a) => ({ value: a, label: t(`enum.addressType.${a}`) }));

  return (
    <div className="flex flex-col gap-3">
      <Field label={t('common.address')} required error={err('address')}>
        <Textarea
          rows={2}
          value={value.address}
          onChange={(e) => onChange({ address: e.target.value })}
          autoComplete="street-address"
          placeholder={t('orders.create.addressPlaceholder')}
        />
      </Field>
      <LocationPicker
        idPrefix={`create-${prefix}`}
        label={title}
        address={value.address}
        lat={value.lat}
        lng={value.lng}
        onChange={(lat, lng) => onChange({ lat, lng })}
        errors={{ lat: err('lat'), lng: err('lng') }}
        depotId={depotId}
        depotLocation={depotLocation}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('orders.create.addressType')} error={err('address_type')} hint={t('orders.create.addressTypeHint')}>
          <Select
            value={value.address_type}
            onChange={(e) => onChange({ address_type: e.target.value as LocationDraft['address_type'] })}
            placeholder={t('orders.create.addressTypeUnset')}
            options={addressTypeOptions}
          />
        </Field>
        <Field label={t('orders.create.contactName')} optionalLabel={t('common.optional')} error={err('contact_name')}>
          <Input value={value.contact_name} onChange={(e) => onChange({ contact_name: e.target.value })} autoComplete="off" />
        </Field>
        <Field label={t('orders.create.contactPhone')} optionalLabel={t('common.optional')} error={err('contact_phone')}>
          <Input type="tel" inputMode="tel" value={value.contact_phone} onChange={(e) => onChange({ contact_phone: e.target.value })} autoComplete="off" />
        </Field>
      </div>
      {prefix === 'pickup' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('orders.create.pickupWindowStart')} optionalLabel={t('common.optional')} error={err('window_start')} hint={t('common.timezone', { tz: timezone })}>
            <Input type="datetime-local" value={value.window_start} onChange={(e) => onChange({ window_start: e.target.value })} />
          </Field>
          <Field label={t('orders.create.pickupWindowEnd')} optionalLabel={t('common.optional')} error={err('window_end')}>
            <Input type="datetime-local" value={value.window_end} onChange={(e) => onChange({ window_end: e.target.value })} />
          </Field>
        </div>
      )}
    </div>
  );
}
