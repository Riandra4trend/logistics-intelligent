import { useId, useMemo, useState, type FormEvent } from 'react';
import { PowerIcon } from 'lucide-react';
import { useCreateVehicle, useDeleteVehicle, useUpdateVehicle } from '@/api/hooks/master';
import type { Compartment, Vehicle, VehicleType } from '@/api/types';
import type { VehicleCreate } from '@/api/payloads';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { Drawer } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select, Switch } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { SiteSelect } from '@/components/domain/pickers';
import { useFormat } from '@/lib/useFormat';
import { EMPTY } from '@/lib/format';
import { DepotSelect, NumberInput } from '../components/fields';
import { FormSection, UnmappedServerErrors, useErrLookup } from '../components/forms';
import { CompartmentsEditor } from '../components/CompartmentsEditor';
import {
  VEHICLE_RECORD_STATUSES,
  VEHICLE_TYPES,
  blankToNull,
  changedFields,
  isNonNegativeInt,
  isPositive,
  isTruckType,
  normalizePlate,
  subErrors,
  validateCompartments,
  withPrefix,
} from '../components/validation';

const KNOWN_FIELDS = [
  'depot_id',
  'plate_number',
  'type',
  'capacity_kg',
  'capacity_m3',
  'capacity_parcels',
  'cost_per_km',
  'cost_per_hour',
  'fixed_cost',
  'toll_allowed',
  'compartments',
  'status',
  'gps_device_id',
  'home_site_id',
];

interface FormState {
  depot_id: string;
  plate_number: string;
  type: VehicleType | '';
  capacity_kg: number;
  capacity_m3: number;
  capacity_parcels: number;
  cost_per_km: number;
  cost_per_hour: number;
  fixed_cost: number;
  toll_allowed: boolean;
  compartments: Compartment[];
  status: Vehicle['status'];
  gps_device_id: string;
  home_site_id: string;
}

function initialState(v: Vehicle | null, defaultDepotId: string): FormState {
  if (!v) {
    return {
      depot_id: defaultDepotId,
      plate_number: '',
      type: '',
      capacity_kg: Number.NaN,
      capacity_m3: Number.NaN,
      capacity_parcels: Number.NaN,
      cost_per_km: Number.NaN,
      cost_per_hour: Number.NaN,
      fixed_cost: 0,
      toll_allowed: false,
      compartments: [],
      status: 'active',
      gps_device_id: '',
      home_site_id: '',
    };
  }
  return {
    depot_id: v.depot_id,
    plate_number: v.plate_number,
    type: v.type,
    capacity_kg: v.capacity_kg,
    capacity_m3: v.capacity_m3,
    capacity_parcels: v.capacity_parcels,
    cost_per_km: v.cost_per_km,
    cost_per_hour: v.cost_per_hour,
    fixed_cost: v.fixed_cost,
    toll_allowed: v.toll_allowed,
    compartments: v.compartments ?? [],
    status: v.status,
    gps_device_id: v.gps_device_id ?? '',
    home_site_id: v.home_site_id ?? '',
  };
}

function toBody(s: FormState): VehicleCreate {
  return {
    depot_id: s.depot_id,
    plate_number: normalizePlate(s.plate_number),
    type: (s.type || 'motorbike') as VehicleType,
    capacity_kg: s.capacity_kg,
    capacity_m3: s.capacity_m3,
    capacity_parcels: s.capacity_parcels,
    cost_per_km: s.cost_per_km,
    cost_per_hour: s.cost_per_hour,
    fixed_cost: s.fixed_cost,
    toll_allowed: s.toll_allowed,
    compartments: isTruckType(s.type || null) ? s.compartments : [],
    status: s.status,
    gps_device_id: blankToNull(s.gps_device_id),
    home_site_id: s.home_site_id || null,
  };
}

function validate(s: FormState): Record<string, TKey> {
  const e: Record<string, TKey> = {};
  if (!s.depot_id) e.depot_id = 'common.required';
  const plate = normalizePlate(s.plate_number);
  if (!plate) e.plate_number = 'common.required';
  else if (plate.length < 2 || plate.length > 20) e.plate_number = 'master.vehicles.plateLength';
  if (!s.type) e.type = 'common.required';
  if (!isPositive(s.capacity_kg) || s.capacity_kg > 40000) e.capacity_kg = 'master.vehicles.kgRange';
  if (!isPositive(s.capacity_m3) || s.capacity_m3 > 120) e.capacity_m3 = 'master.vehicles.m3Range';
  if (!Number.isInteger(s.capacity_parcels) || s.capacity_parcels <= 0 || s.capacity_parcels > 10000) e.capacity_parcels = 'master.vehicles.parcelsRange';
  for (const k of ['cost_per_km', 'cost_per_hour', 'fixed_cost'] as const) if (!isNonNegativeInt(s[k])) e[k] = 'master.val.moneyInt';
  if (isTruckType(s.type || null)) Object.assign(e, withPrefix(validateCompartments(s.compartments), 'compartments'));
  return e;
}

/** Drawer to create / edit / view a vehicle (LG-FR-02). Mounted while open. */
export function VehicleEditor({
  vehicle,
  defaultDepotId,
  readOnly,
  onClose,
}: {
  vehicle: Vehicle | null;
  defaultDepotId: string;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const formId = useId();
  const confirm = useConfirm();
  const create = useCreateVehicle();
  const update = useUpdateVehicle();
  const remove = useDeleteVehicle();
  const mutation = vehicle ? update : create;
  const pending = create.isPending || update.isPending || remove.isPending;

  const initial = useMemo(() => initialState(vehicle, defaultDepotId), [vehicle, defaultDepotId]);
  const [s, setS] = useState<FormState>(initial);
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setS((prev) => ({ ...prev, [k]: v }));

  const clientErrors = submitted ? validate(s) : {};
  const err = useErrLookup(clientErrors, mutation.error);
  const compErr = useErrLookup(subErrors(clientErrors, 'compartments'), mutation.error, 'compartments');

  const body = toBody(s);
  const patch = vehicle ? changedFields(toBody(initial), body) : body;
  const dirty = Object.keys(patch).length > 0;
  const truck = isTruckType(s.type || null);
  const droppingCompartments = !truck && s.compartments.length > 0;
  const plateChanged = !!vehicle && normalizePlate(s.plate_number) !== vehicle.plate_number;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setSubmitted(true);
    if (Object.keys(validate(s)).length > 0) return;
    if (vehicle) {
      if (!dirty) return onClose();
      update.mutate(
        { id: vehicle.id, body: patch },
        {
          onSuccess: (v) => {
            toast.success(t('master.vehicles.saved', { plate: v.plate_number }));
            onClose();
          },
        },
      );
    } else {
      create.mutate(body, {
        onSuccess: (v) => {
          toast.success(t('master.vehicles.created', { plate: v.plate_number }));
          onClose();
        },
      });
    }
  };

  const onDeactivate = async () => {
    if (!vehicle) return;
    const ok = await confirm({
      title: t('master.vehicles.deactivateTitle', { plate: vehicle.plate_number }),
      message: t('master.vehicles.deactivateMessage'),
      tone: 'danger',
      confirmLabel: t('common.deactivate'),
    });
    if (!ok) return;
    remove.mutate(vehicle.id, {
      onSuccess: () => {
        toast.success(t('master.vehicles.deactivated', { plate: vehicle.plate_number }));
        onClose();
      },
    });
  };

  const moneyHint = (n: number) => (Number.isFinite(n) ? f.money(n) : undefined);
  const title = !vehicle
    ? t('master.vehicles.createTitle')
    : readOnly
      ? t('master.vehicles.viewTitle', { plate: vehicle.plate_number })
      : t('master.vehicles.editTitle', { plate: vehicle.plate_number });

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      dismissible={!pending}
      title={title}
      description={vehicle ? t(`enum.vehicleType.${vehicle.type}`) : undefined}
      footer={
        readOnly ? (
          <Button onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <>
            {vehicle && vehicle.status !== 'inactive' && (
              <Button
                className="mr-auto"
                icon={<PowerIcon className="size-3.5 text-red-600" aria-hidden />}
                onClick={onDeactivate}
                loading={remove.isPending}
                disabled={pending}
              >
                {t('common.deactivate')}
              </Button>
            )}
            <Button onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} loading={mutation.isPending} disabled={pending || (!!vehicle && !dirty)}>
              {vehicle ? t('common.saveChanges') : t('master.vehicles.create')}
            </Button>
          </>
        )
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <FormSection title={t('master.vehicles.sectionIdentity')} disabled={readOnly}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('master.vehicles.plate')} required error={err('plate_number')} hint={t('master.vehicles.plateHint')}>
              <Input
                value={s.plate_number}
                maxLength={20}
                autoComplete="off"
                spellCheck={false}
                className="uppercase"
                onChange={(e) => set('plate_number', e.target.value)}
                onBlur={() => set('plate_number', normalizePlate(s.plate_number))}
              />
            </Field>
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-700">{t('master.vehicles.parity')}</span>
              <p className="flex h-8 items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 text-sm text-slate-800">
                {vehicle && !plateChanged
                  ? vehicle.plate_parity
                    ? t(`enum.plateParity.${vehicle.plate_parity}`)
                    : t('master.vehicles.parityNone')
                  : EMPTY}
              </p>
              <p className="text-xs text-slate-500">{plateChanged || !vehicle ? t('master.vehicles.parityAfterSave') : t('master.vehicles.parityHint')}</p>
            </div>
            <Field label={t('master.vehicles.type')} required error={err('type')}>
              <Select
                value={s.type}
                placeholder={t('common.select')}
                onChange={(e) => set('type', e.target.value as VehicleType | '')}
                options={VEHICLE_TYPES.map((vt) => ({ value: vt, label: t(`enum.vehicleType.${vt}`) }))}
              />
            </Field>
            <Field label={t('common.depot')} required error={err('depot_id')}>
              <DepotSelect value={s.depot_id} onChange={(v) => set('depot_id', v)} placeholder={t('common.select')} activeOnly />
            </Field>
            <Field label={t('common.status')} error={err('status')}>
              <Select
                value={s.status}
                onChange={(e) => set('status', e.target.value as Vehicle['status'])}
                options={VEHICLE_RECORD_STATUSES.map((st) => ({ value: st, label: t(`enum.vehicleRecordStatus.${st}`) }))}
              />
            </Field>
            <Field label={t('master.vehicles.gps')} error={err('gps_device_id')} optionalLabel={t('common.optional')} hint={t('master.vehicles.gpsHint')}>
              <Input value={s.gps_device_id} maxLength={100} autoComplete="off" spellCheck={false} className="font-mono" onChange={(e) => set('gps_device_id', e.target.value)} />
            </Field>
            <Field label={t('master.vehicles.homeSite')} error={err('home_site_id')} optionalLabel={t('common.optional')} hint={t('master.vehicles.homeSiteHint')}>
              <SiteSelect value={s.home_site_id} onChange={(v) => set('home_site_id', v)} placeholder={t('common.none')} />
            </Field>
          </div>
        </FormSection>

        <FormSection title={t('master.vehicles.sectionCapacity')} disabled={readOnly}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t('master.vehicles.capacityKg')} required error={err('capacity_kg')}>
              <NumberInput value={s.capacity_kg} onChange={(v) => set('capacity_kg', v)} step="any" />
            </Field>
            <Field label={t('master.vehicles.capacityM3')} required error={err('capacity_m3')}>
              <NumberInput value={s.capacity_m3} onChange={(v) => set('capacity_m3', v)} step="any" />
            </Field>
            <Field label={t('master.vehicles.capacityParcels')} required error={err('capacity_parcels')}>
              <NumberInput value={s.capacity_parcels} onChange={(v) => set('capacity_parcels', v)} step={1} />
            </Field>
          </div>
        </FormSection>

        <FormSection title={t('master.vehicles.sectionCost')} description={t('master.vehicles.sectionCostHint')} disabled={readOnly}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t('master.vehicles.costPerKm')} required error={err('cost_per_km')} hint={moneyHint(s.cost_per_km)}>
              <NumberInput value={s.cost_per_km} onChange={(v) => set('cost_per_km', v)} step={100} />
            </Field>
            <Field label={t('master.vehicles.costPerHour')} required error={err('cost_per_hour')} hint={moneyHint(s.cost_per_hour)}>
              <NumberInput value={s.cost_per_hour} onChange={(v) => set('cost_per_hour', v)} step={1000} />
            </Field>
            <Field label={t('master.vehicles.fixedCost')} required error={err('fixed_cost')} hint={moneyHint(s.fixed_cost)}>
              <NumberInput value={s.fixed_cost} onChange={(v) => set('fixed_cost', v)} step={1000} />
            </Field>
          </div>
        </FormSection>

        <FormSection title={t('master.vehicles.sectionRestrictions')} disabled={readOnly}>
          <div className="flex flex-col gap-1">
            <Switch checked={s.toll_allowed} onChange={(v) => set('toll_allowed', v)} label={t('master.vehicles.tollAllowed')} disabled={readOnly} />
            <p className="text-xs text-slate-500">{t('master.vehicles.tollHint')}</p>
          </div>
          <p className="text-xs text-slate-500">{t('master.vehicles.oddEvenHint')}</p>
        </FormSection>

        {truck && (
          <FormSection title={t('master.vehicles.sectionCompartments')} description={t('master.vehicles.sectionCompartmentsHint')} disabled={readOnly}>
            <CompartmentsEditor
              value={s.compartments}
              onChange={(v) => set('compartments', v)}
              errors={compErr}
              disabled={readOnly}
              vehicleCapacityKg={s.capacity_kg}
              vehicleCapacityM3={s.capacity_m3}
            />
          </FormSection>
        )}
        {droppingCompartments && !readOnly && (
          <Notice tone="warning">{t('master.vehicles.compartmentsDropped', { count: s.compartments.length })}</Notice>
        )}

        <UnmappedServerErrors error={mutation.error} known={KNOWN_FIELDS} />
      </form>
    </Drawer>
  );
}
