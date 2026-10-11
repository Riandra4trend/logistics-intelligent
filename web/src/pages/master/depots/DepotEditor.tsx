import { useId, useMemo, useState, type FormEvent } from 'react';
import { PowerIcon } from 'lucide-react';
import { useCreateDepot, useDeactivateDepot, useUpdateDepot } from '@/api/hooks/depots';
import type { Depot, LatLng, OpeningHours, WaveTemplate } from '@/api/types';
import type { DepotCreate } from '@/api/payloads';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { Drawer } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input, Segmented, Select, Switch, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { useFormat } from '@/lib/useFormat';
import { DEFAULT_TZ, isValidTimeZone } from '@/lib/time';
import { isValidLatLng } from '@/lib/geo';
import { FormSection, InlineError, UnmappedServerErrors, useErrLookup } from '../components/forms';
import { OpeningHoursEditor } from '../components/OpeningHoursEditor';
import { WaveTemplatesEditor } from '../components/WaveTemplatesEditor';
import { PinPicker } from '../components/PinPicker';
import {
  COMMON_TIMEZONES,
  changedFields,
  normalizeOpeningHours,
  numberOrNaN,
  numberValue,
  subErrors,
  validateOpeningHours,
  validateWaves,
  withPrefix,
} from '../components/validation';

const TZ_ABBR: Record<(typeof COMMON_TIMEZONES)[number], string> = {
  'Asia/Jakarta': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
};
const OTHER_TZ = '__other__';

const KNOWN_FIELDS = [
  'code',
  'name',
  'kind',
  'address',
  'location',
  'timezone',
  'opening_hours',
  'loading_docks',
  'dock_minutes_per_vehicle',
  'waves',
  'is_active',
];

interface FormState {
  code: string;
  name: string;
  kind: Depot['kind'];
  address: string;
  location: LatLng | null;
  timezone: string;
  opening_hours: OpeningHours;
  loading_docks: number;
  dock_minutes_per_vehicle: number;
  waves: WaveTemplate[];
  is_active: boolean;
}

function initialState(d: Depot | null): FormState {
  if (!d) {
    return {
      code: '',
      name: '',
      kind: 'depot',
      address: '',
      location: null,
      timezone: DEFAULT_TZ,
      opening_hours: {},
      loading_docks: 4,
      dock_minutes_per_vehicle: 10,
      waves: [],
      is_active: true,
    };
  }
  return {
    code: d.code,
    name: d.name,
    kind: d.kind,
    address: d.address ?? '',
    location: isValidLatLng(d.location) ? d.location : null,
    timezone: d.timezone,
    opening_hours: d.opening_hours ?? {},
    loading_docks: d.loading_docks,
    dock_minutes_per_vehicle: d.dock_minutes_per_vehicle,
    waves: d.waves ?? [],
    is_active: d.is_active,
  };
}

function toBody(s: FormState): DepotCreate {
  return {
    code: s.code.trim(),
    name: s.name.trim(),
    kind: s.kind,
    address: s.address.trim(),
    location: s.location ?? { lat: 0, lng: 0 },
    timezone: s.timezone.trim(),
    opening_hours: normalizeOpeningHours(s.opening_hours),
    loading_docks: s.loading_docks,
    dock_minutes_per_vehicle: s.dock_minutes_per_vehicle,
    waves: s.waves.map((w) => ({ name: w.name.trim(), cutoff: w.cutoff, start: w.start })),
    is_active: s.is_active,
  };
}

function validate(s: FormState): Record<string, TKey> {
  const e: Record<string, TKey> = {};
  if (!s.code.trim()) e.code = 'common.required';
  else if (s.code.trim().length > 40) e.code = 'master.val.tooLong40';
  if (!s.name.trim()) e.name = 'common.required';
  if (!s.location || !isValidLatLng(s.location)) e.location = 'master.depots.locationRequired';
  if (!s.timezone.trim() || !isValidTimeZone(s.timezone.trim())) e.timezone = 'master.depots.tzInvalid';
  if (!Number.isInteger(s.loading_docks) || s.loading_docks < 0 || s.loading_docks > 200) e.loading_docks = 'master.depots.docksRange';
  if (!Number.isInteger(s.dock_minutes_per_vehicle) || s.dock_minutes_per_vehicle < 0 || s.dock_minutes_per_vehicle > 240)
    e.dock_minutes_per_vehicle = 'master.depots.dockMinutesRange';
  return { ...e, ...withPrefix(validateOpeningHours(s.opening_hours), 'opening_hours'), ...withPrefix(validateWaves(s.waves), 'waves') };
}

/** Drawer to create / edit / view a depot (LG-FR-01). Mounted while open. */
export function DepotEditor({
  depot,
  readOnly,
  canDeactivate,
  onClose,
}: {
  depot: Depot | null;
  readOnly: boolean;
  /** DELETE /depots/{id} (deactivate) is admin-only on the server. */
  canDeactivate: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const confirm = useConfirm();
  const create = useCreateDepot();
  const update = useUpdateDepot();
  const deactivate = useDeactivateDepot();
  const mutation = depot ? update : create;
  const pending = create.isPending || update.isPending || deactivate.isPending;

  const initial = useMemo(() => initialState(depot), [depot]);
  const [s, setS] = useState<FormState>(initial);
  const [tzChoice, setTzChoice] = useState<string>(() =>
    (COMMON_TIMEZONES as readonly string[]).includes(initial.timezone) ? initial.timezone : OTHER_TZ,
  );
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setS((prev) => ({ ...prev, [k]: v }));

  const clientErrors = submitted ? validate(s) : {};
  const err = useErrLookup(clientErrors, mutation.error);
  const hoursErr = useErrLookup(subErrors(clientErrors, 'opening_hours'), mutation.error, 'opening_hours');
  const wavesErr = useErrLookup(subErrors(clientErrors, 'waves'), mutation.error, 'waves');

  const validTz = isValidTimeZone(s.timezone.trim()) ? s.timezone.trim() : DEFAULT_TZ;
  const fz = useFormat(validTz);
  const allClosed = Object.values(normalizeOpeningHours(s.opening_hours)).every((l) => !l || l.length === 0);
  const throughput =
    Number.isInteger(s.loading_docks) && s.dock_minutes_per_vehicle > 0 && s.loading_docks > 0
      ? (s.loading_docks * 60) / s.dock_minutes_per_vehicle
      : null;

  const body = toBody(s);
  const patch = depot ? changedFields(toBody(initial), body) : body;
  const dirty = Object.keys(patch).length > 0;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setSubmitted(true);
    if (Object.keys(validate(s)).length > 0) return;
    if (depot) {
      if (!dirty) return onClose();
      update.mutate(
        { id: depot.id, body: patch },
        {
          onSuccess: (d) => {
            toast.success(t('master.depots.saved', { code: d.code }));
            onClose();
          },
        },
      );
    } else {
      create.mutate(body, {
        onSuccess: (d) => {
          toast.success(t('master.depots.created', { code: d.code }));
          onClose();
        },
      });
    }
  };

  const onDeactivate = async () => {
    if (!depot) return;
    const ok = await confirm({
      title: t('master.depots.deactivateTitle', { code: depot.code }),
      message: t('master.depots.deactivateMessage'),
      tone: 'danger',
      confirmLabel: t('common.deactivate'),
    });
    if (!ok) return;
    deactivate.mutate(depot.id, {
      onSuccess: () => {
        toast.success(t('master.depots.deactivated', { code: depot.code }));
        onClose();
      },
    });
  };

  const title = !depot ? t('master.depots.createTitle') : readOnly ? t('master.depots.viewTitle', { code: depot.code }) : t('master.depots.editTitle', { code: depot.code });

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      dismissible={!pending}
      title={title}
      description={depot ? depot.name : t('master.depots.createHint')}
      footer={
        readOnly ? (
          <Button onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <>
            {depot && depot.is_active && canDeactivate && (
              <Button
                variant="secondary"
                className="mr-auto"
                icon={<PowerIcon className="size-3.5 text-red-600" aria-hidden />}
                onClick={onDeactivate}
                loading={deactivate.isPending}
                disabled={pending}
              >
                {t('common.deactivate')}
              </Button>
            )}
            <Button onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} loading={mutation.isPending} disabled={pending || (!!depot && !dirty)}>
              {depot ? t('common.saveChanges') : t('master.depots.create')}
            </Button>
          </>
        )
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <FormSection title={t('master.depots.sectionIdentity')} disabled={readOnly}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <Field label={t('master.depots.code')} required error={err('code')}>
              <Input value={s.code} maxLength={40} autoComplete="off" onChange={(e) => set('code', e.target.value)} />
            </Field>
            <Field label={t('master.depots.name')} required error={err('name')}>
              <Input value={s.name} maxLength={200} onChange={(e) => set('name', e.target.value)} />
            </Field>
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-700" aria-hidden>
                {t('master.depots.kind')}
              </span>
              <Segmented<Depot['kind']>
                label={t('master.depots.kind')}
                value={s.kind}
                onChange={(v) => set('kind', v)}
                options={[
                  { value: 'depot', label: t('enum.depotKind.depot') },
                  { value: 'hub', label: t('enum.depotKind.hub') },
                ]}
              />
              <InlineError>{err('kind')}</InlineError>
            </div>
            <Switch
              checked={s.is_active}
              onChange={(v) => set('is_active', v)}
              disabled={readOnly}
              label={s.is_active ? t('common.active') : t('common.inactive')}
            />
          </div>
          <Field label={t('master.depots.address')} error={err('address')} optionalLabel={t('common.optional')}>
            <Textarea rows={2} value={s.address} onChange={(e) => set('address', e.target.value)} />
          </Field>
        </FormSection>

        <FormSection title={t('master.depots.sectionLocation')} description={t('master.depots.sectionLocationHint')}>
          <PinPicker
            value={s.location}
            onChange={(v) => set('location', v)}
            disabled={readOnly}
            error={err('location')}
            mapLabel={t('master.depots.mapLabel')}
          />
        </FormSection>

        <FormSection title={t('master.depots.sectionTimezone')} disabled={readOnly}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('master.depots.timezone')} required error={tzChoice !== OTHER_TZ ? err('timezone') : null}>
              <Select
                value={tzChoice}
                onChange={(e) => {
                  setTzChoice(e.target.value);
                  if (e.target.value !== OTHER_TZ) set('timezone', e.target.value);
                }}
                options={[
                  ...COMMON_TIMEZONES.map((tz) => ({ value: tz, label: `${tz} (${TZ_ABBR[tz]})` })),
                  { value: OTHER_TZ, label: t('master.depots.tzOther') },
                ]}
              />
            </Field>
            {tzChoice === OTHER_TZ && (
              <Field label={t('master.depots.tzOtherLabel')} required error={err('timezone')}>
                <Input value={s.timezone} placeholder="Asia/Pontianak" autoComplete="off" spellCheck={false} onChange={(e) => set('timezone', e.target.value)} />
              </Field>
            )}
          </div>
          {isValidTimeZone(s.timezone.trim()) && (
            <p className="num text-xs text-slate-500">{t('master.depots.tzNow', { time: fz.time(new Date().toISOString()), tz: validTz })}</p>
          )}
        </FormSection>

        <FormSection title={t('master.depots.sectionHours')} disabled={readOnly}>
          <OpeningHoursEditor value={s.opening_hours} onChange={(v) => set('opening_hours', v)} errors={hoursErr} disabled={readOnly} />
          {allClosed && (
            <Notice tone="warning" className="text-xs">
              {t('master.depots.allClosedWarning')}
            </Notice>
          )}
        </FormSection>

        <FormSection title={t('master.depots.sectionDocks')} disabled={readOnly}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('master.depots.loadingDocks')} required error={err('loading_docks')} hint={t('master.depots.loadingDocksHint')}>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={200}
                step={1}
                className="num"
                value={numberValue(s.loading_docks)}
                onChange={(e) => set('loading_docks', numberOrNaN(e.target.value))}
              />
            </Field>
            <Field label={t('master.depots.dockMinutes')} required error={err('dock_minutes_per_vehicle')} hint={t('master.depots.dockMinutesHint')}>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={240}
                step={1}
                className="num"
                value={numberValue(s.dock_minutes_per_vehicle)}
                onChange={(e) => set('dock_minutes_per_vehicle', numberOrNaN(e.target.value))}
              />
            </Field>
          </div>
          {throughput !== null && (
            <p className="num text-xs text-slate-600">{t('master.depots.dockThroughput', { n: fz.number(throughput, 1) })}</p>
          )}
        </FormSection>

        <FormSection title={t('master.depots.sectionWaves')} description={t('master.depots.sectionWavesHint')} disabled={readOnly}>
          <WaveTemplatesEditor value={s.waves} onChange={(v) => set('waves', v)} errors={wavesErr} disabled={readOnly} />
        </FormSection>

        <UnmappedServerErrors error={mutation.error} known={KNOWN_FIELDS} />
      </form>
    </Drawer>
  );
}
