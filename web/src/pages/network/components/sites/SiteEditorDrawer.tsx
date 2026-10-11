import { useId, useMemo, useState, type ReactNode } from 'react';
import { useCreateSite, useUpdateSite } from '@/api/hooks/networkCore';
import { isApiRequestError } from '@/api/client';
import type { Site, SiteKind, VehicleType } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Dialog';
import { Checkbox, Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { SITE_KINDS, TEMP_ZONES, TIMEZONE_OPTIONS, VEHICLE_TYPES } from '../networkUtils';
import { ContactsEditor } from './ContactsEditor';
import { OpeningHoursEditor, TimeWindowsEditor } from './HoursEditors';
import { LocationPicker } from './LocationPicker';
import { blankSiteForm, isFacility, siteToForm, validateSiteForm, type SiteForm } from './siteForm';

/** Labelled group for composite controls (checkbox sets, row editors); a <label> would have no target. */
function Group({ label, error, children }: { label: string; error?: string | null; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1">
      <p id={id} className="text-xs font-medium text-slate-700">
        {label}
      </p>
      {children}
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 text-sm font-semibold text-slate-900">{title}</legend>
      {hint && <p className="-mt-2 text-xs text-slate-500">{hint}</p>}
      {children}
    </fieldset>
  );
}

/** Create / edit a network site (LG-FR-80) with kind-specific fields. Mounted only while open. */
export function SiteEditorDrawer({
  site,
  regions,
  defaultKind,
  onClose,
  onSaved,
}: {
  site: Site | null;
  regions: string[];
  defaultKind?: SiteKind;
  onClose: () => void;
  onSaved: (site: Site) => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const regionListId = useId();
  const create = useCreateSite();
  const update = useUpdateSite();
  const pending = create.isPending || update.isPending;
  const error = site ? update.error : create.error;
  const [form, setForm] = useState<SiteForm>(() => (site ? siteToForm(site) : blankSiteForm(defaultKind)));
  const [submitted, setSubmitted] = useState(false);
  const { errors, body } = useMemo(() => validateSiteForm(form), [form]);
  const serverErrors = isApiRequestError(error) ? error.fieldErrors : {};
  const errorOf = (key: string): string | null => (submitted && errors[key] ? t(errors[key]) : (serverErrors[key] ?? null));
  const set = <K extends keyof SiteForm>(key: K, value: SiteForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  const submit = () => {
    setSubmitted(true);
    if (!body) return;
    if (site) {
      update.mutate(
        { id: site.id, body },
        {
          onSuccess: (s) => {
            toast.success(t('net.sites.savedToast', { code: s.code }));
            onSaved(s);
          },
        },
      );
    } else {
      create.mutate(body, {
        onSuccess: (s) => {
          toast.success(t('net.sites.createdToast', { code: s.code }));
          onSaved(s);
        },
      });
    }
  };

  const tzOptions = TIMEZONE_OPTIONS.some((o) => o.value === form.timezone)
    ? TIMEZONE_OPTIONS
    : [...TIMEZONE_OPTIONS, { value: form.timezone, abbr: '' }];
  const facility = isFacility(form.kind);
  const hasClientErrors = submitted && !body;

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      dismissible={!pending}
      title={site ? t('net.sites.editTitle', { code: site.code }) : t('net.sites.newTitle')}
      description={site ? site.name : t('net.sites.newDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={pending}>
            {site ? t('common.saveChanges') : t('net.sites.createAction')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {hasClientErrors && <Notice tone="danger">{t('net.form.fixErrors')}</Notice>}

        <Section title={t('net.sites.sectionIdentity')}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('common.code')} required error={errorOf('code')}>
              <Input value={form.code} onChange={(e) => set('code', e.target.value)} autoComplete="off" maxLength={40} />
            </Field>
            <Field label={t('common.name')} required error={errorOf('name')}>
              <Input value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={200} />
            </Field>
            <Field label={t('net.common.kind')} required error={errorOf('kind')}>
              <Select
                value={form.kind}
                onChange={(e) => set('kind', e.target.value as SiteKind)}
                options={SITE_KINDS.map((k) => ({ value: k, label: t(`enum.siteKind.${k}`) }))}
              />
            </Field>
            <Field label={t('common.region')} optionalLabel={t('common.optional')} error={errorOf('region')}>
              <Input value={form.region} onChange={(e) => set('region', e.target.value)} list={regionListId} maxLength={80} />
            </Field>
            <datalist id={regionListId}>
              {regions.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </div>
          <Switch checked={form.is_active} onChange={(v) => set('is_active', v)} label={t('net.sites.activeLabel')} />
        </Section>

        <Section title={t('net.sites.sectionLocation')}>
          <Field label={t('common.address')} optionalLabel={t('common.optional')} error={errorOf('address')}>
            <Textarea rows={2} value={form.address} onChange={(e) => set('address', e.target.value)} />
          </Field>
          <LocationPicker
            lat={form.lat}
            lng={form.lng}
            onChange={(lat, lng) => setForm((f) => ({ ...f, lat, lng }))}
            latError={errorOf('location.lat') ?? errorOf('location')}
            lngError={errorOf('location.lng')}
          />
          <Field label={t('net.sites.timezone')} required error={errorOf('timezone')} className="sm:w-1/2">
            <Select
              value={form.timezone}
              onChange={(e) => set('timezone', e.target.value)}
              options={tzOptions.map((o) => ({ value: o.value, label: o.abbr ? `${o.value} (${o.abbr})` : o.value }))}
            />
          </Field>
        </Section>

        <Section title={t('net.sites.sectionHours')}>
          <OpeningHoursEditor value={form.opening_hours} onChange={(v) => set('opening_hours', v)} errorOf={errorOf} />
        </Section>

        {form.kind === 'store' && (
          <Section title={t('net.sites.sectionStore')} hint={t('net.sites.sectionStoreHint')}>
            <Group label={t('net.sites.receivingWindows')}>
              <TimeWindowsEditor value={form.receiving_windows} onChange={(v) => set('receiving_windows', v)} errorOf={errorOf} />
            </Group>
            <Field label={t('net.sites.maxVehicleType')} hint={t('net.sites.maxVehicleTypeHint')} error={errorOf('max_vehicle_type')} className="sm:w-1/2">
              <Select
                value={form.max_vehicle_type}
                onChange={(e) => set('max_vehicle_type', e.target.value as VehicleType | '')}
                placeholder={t('net.sites.noVehicleLimit')}
                options={VEHICLE_TYPES.map((v) => ({ value: v, label: t(`enum.vehicleType.${v}`) }))}
              />
            </Field>
          </Section>
        )}

        {form.kind === 'dark_store' && (
          <Section title={t('net.sites.sectionDarkStore')} hint={t('net.sites.sectionDarkStoreHint')}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label={t('net.sites.pickers')} required error={errorOf('pickers')}>
                <Input type="number" min={0} step={1} value={form.pickers} onChange={(e) => set('pickers', e.target.value)} />
              </Field>
              <Field label={t('net.sites.avgPickMinutes')} required error={errorOf('avg_pick_minutes')}>
                <Input type="number" min={0} step={0.5} value={form.avg_pick_minutes} onChange={(e) => set('avg_pick_minutes', e.target.value)} />
              </Field>
              <Field label={t('net.sites.promiseMinutes')} optionalLabel={t('common.optional')} error={errorOf('promise_minutes')}>
                <Input type="number" min={1} step={1} value={form.promise_minutes} onChange={(e) => set('promise_minutes', e.target.value)} />
              </Field>
            </div>
          </Section>
        )}

        {facility && (
          <Section title={t('net.sites.sectionFacility')} hint={t('net.sites.sectionFacilityHint')}>
            <Group label={t('net.sites.temperatureZones')} error={errorOf('temperature_zones')}>
              <div className="flex flex-wrap gap-4 pt-0.5">
                {TEMP_ZONES.map((z) => (
                  <Checkbox
                    key={z}
                    label={t(`enum.tempZone.${z}`)}
                    checked={form.temperature_zones.includes(z)}
                    onChange={(e) =>
                      set(
                        'temperature_zones',
                        e.target.checked
                          ? TEMP_ZONES.filter((x) => x === z || form.temperature_zones.includes(x))
                          : form.temperature_zones.filter((x) => x !== z),
                      )
                    }
                  />
                ))}
              </div>
            </Group>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label={t('net.sites.dockCount')} required error={errorOf('dock_count')}>
                <Input type="number" min={0} step={1} value={form.dock_count} onChange={(e) => set('dock_count', e.target.value)} />
              </Field>
              <Field label={t('net.sites.storageCapacity')} optionalLabel={t('common.optional')} error={errorOf('storage_capacity_m3')}>
                <Input type="number" min={0} step="any" value={form.storage_capacity_m3} onChange={(e) => set('storage_capacity_m3', e.target.value)} />
              </Field>
              <Field label={t('net.sites.throughput')} optionalLabel={t('common.optional')} error={errorOf('throughput_cases_per_day')}>
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={form.throughput_cases_per_day}
                  onChange={(e) => set('throughput_cases_per_day', e.target.value)}
                />
              </Field>
            </div>
          </Section>
        )}

        <Section title={t('net.sites.sectionContacts')} hint={t('net.sites.sectionContactsHint')}>
          <ContactsEditor value={form.contacts} onChange={(v) => set('contacts', v)} errorOf={errorOf} />
        </Section>

        <Section title={t('net.sites.sectionCost')}>
          <Field
            label={t('net.sites.fixedCostPerDay')}
            optionalLabel={t('common.optional')}
            hint={t('net.sites.fixedCostHint')}
            error={errorOf('fixed_cost_per_day')}
            className="sm:w-1/2"
          >
            <Input type="number" min={0} step={1000} value={form.fixed_cost_per_day} onChange={(e) => set('fixed_cost_per_day', e.target.value)} />
          </Field>
        </Section>
      </form>
    </Drawer>
  );
}
