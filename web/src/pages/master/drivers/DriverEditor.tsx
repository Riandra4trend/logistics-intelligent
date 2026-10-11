import { useId, useMemo, useState, type FormEvent } from 'react';
import { KeyRoundIcon, PowerIcon } from 'lucide-react';
import { useCreateDriver, useDeleteDriver, useUpdateDriver, useVehicles } from '@/api/hooks/master';
import type { BreakRule, Driver, LatLng, VehicleType } from '@/api/types';
import type { DriverCreate } from '@/api/payloads';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { Drawer } from '@/components/ui/Dialog';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select, Switch } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { VehicleSelect } from '@/components/domain/pickers';
import { isValidLatLng } from '@/lib/geo';
import { DepotSelect, NumberInput, SkillsEditor, VehicleTypeChecks, useDepotLookup } from '../components/fields';
import { FormSection, InlineError, UnmappedServerErrors, useErrLookup } from '../components/forms';
import { BreakRulesEditor } from '../components/BreakRulesEditor';
import { PinPicker } from '../components/PinPicker';
import {
  DRIVER_STATUSES,
  MIN_PASSWORD,
  blankToNull,
  changedFields,
  isValidEmail,
  subErrors,
  uniqueStrings,
  validateBreakRules,
  withPrefix,
} from '../components/validation';

const KNOWN_FIELDS = [
  'depot_id',
  'name',
  'phone',
  'employee_code',
  'skills',
  'eligible_vehicle_types',
  'max_working_hours',
  'break_rules',
  'home_area',
  'default_vehicle_id',
  'status',
  'create_login',
];

interface FormState {
  depot_id: string;
  name: string;
  phone: string;
  employee_code: string;
  skills: string[];
  eligible_vehicle_types: VehicleType[];
  max_working_hours: number;
  break_rules: BreakRule[];
  home_area: LatLng | null;
  default_vehicle_id: string;
  status: Driver['status'];
  createLogin: boolean;
  loginEmail: string;
  loginPassword: string;
}

function initialState(d: Driver | null, defaultDepotId: string): FormState {
  return {
    depot_id: d?.depot_id ?? defaultDepotId,
    name: d?.name ?? '',
    phone: d?.phone ?? '',
    employee_code: d?.employee_code ?? '',
    skills: d?.skills ?? [],
    eligible_vehicle_types: d?.eligible_vehicle_types ?? [],
    max_working_hours: d?.max_working_hours ?? 9,
    break_rules: d?.break_rules ?? [],
    home_area: d?.home_area && isValidLatLng(d.home_area) ? d.home_area : null,
    default_vehicle_id: d?.default_vehicle_id ?? '',
    status: d?.status ?? 'active',
    createLogin: false,
    loginEmail: '',
    loginPassword: '',
  };
}

function toBody(s: FormState): Omit<DriverCreate, 'create_login'> {
  return {
    depot_id: s.depot_id,
    name: s.name.trim(),
    phone: s.phone.trim(),
    employee_code: blankToNull(s.employee_code),
    skills: uniqueStrings(s.skills),
    eligible_vehicle_types: s.eligible_vehicle_types,
    max_working_hours: s.max_working_hours,
    break_rules: s.break_rules.map((r) => ({ ...r, name: r.name.trim() })),
    home_area: s.home_area,
    default_vehicle_id: s.default_vehicle_id || null,
    status: s.status,
  };
}

function validate(s: FormState, creating: boolean): Record<string, TKey> {
  const e: Record<string, TKey> = {};
  if (!s.depot_id) e.depot_id = 'common.required';
  if (!s.name.trim()) e.name = 'common.required';
  if (!(Number.isFinite(s.max_working_hours) && s.max_working_hours > 0 && s.max_working_hours <= 16)) e.max_working_hours = 'master.drivers.maxHoursRange';
  Object.assign(e, withPrefix(validateBreakRules(s.break_rules), 'break_rules'));
  if (creating && s.createLogin) {
    if (!isValidEmail(s.loginEmail)) e['create_login.email'] = 'master.val.email';
    if (s.loginPassword.length < MIN_PASSWORD) e['create_login.password'] = 'master.val.passwordShort';
  }
  return e;
}

/** Drawer to create / edit / view a driver (LG-FR-03). Mounted while open. */
export function DriverEditor({
  driver,
  defaultDepotId,
  readOnly,
  skillSuggestions,
  onClose,
}: {
  driver: Driver | null;
  defaultDepotId: string;
  readOnly: boolean;
  skillSuggestions: string[];
  onClose: () => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const confirm = useConfirm();
  const create = useCreateDriver();
  const update = useUpdateDriver();
  const remove = useDeleteDriver();
  const mutation = driver ? update : create;
  const pending = create.isPending || update.isPending || remove.isPending;
  const { byId: depotById } = useDepotLookup();

  const initial = useMemo(() => initialState(driver, defaultDepotId), [driver, defaultDepotId]);
  const [s, setS] = useState<FormState>(initial);
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setS((prev) => ({ ...prev, [k]: v }));

  const clientErrors = submitted ? validate(s, !driver) : {};
  const err = useErrLookup(clientErrors, mutation.error);
  const breakErr = useErrLookup(subErrors(clientErrors, 'break_rules'), mutation.error, 'break_rules');

  const vehicles = useVehicles({ depot_id: s.depot_id || undefined }, !!s.depot_id);
  const defaultVehicle = (vehicles.data ?? []).find((v) => v.id === s.default_vehicle_id);
  const vehicleNotEligible =
    !!defaultVehicle && s.eligible_vehicle_types.length > 0 && !s.eligible_vehicle_types.includes(defaultVehicle.type);

  const body = toBody(s);
  const patch = driver ? changedFields(toBody(initial), body) : body;
  const dirty = Object.keys(patch).length > 0;
  const depot = depotById.get(s.depot_id);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setSubmitted(true);
    if (Object.keys(validate(s, !driver)).length > 0) return;
    if (driver) {
      if (!dirty) return onClose();
      update.mutate(
        { id: driver.id, body: patch },
        {
          onSuccess: (d) => {
            toast.success(t('master.drivers.saved', { name: d.name }));
            onClose();
          },
        },
      );
    } else {
      const createBody: DriverCreate = s.createLogin
        ? { ...body, create_login: { email: s.loginEmail.trim().toLowerCase(), password: s.loginPassword } }
        : body;
      create.mutate(createBody, {
        onSuccess: (d) => {
          toast.success(s.createLogin ? t('master.drivers.createdWithLogin', { name: d.name }) : t('master.drivers.created', { name: d.name }));
          onClose();
        },
      });
    }
  };

  const onDeactivate = async () => {
    if (!driver) return;
    const ok = await confirm({
      title: t('master.drivers.deactivateTitle', { name: driver.name }),
      message: t('master.drivers.deactivateMessage'),
      tone: 'danger',
      confirmLabel: t('common.deactivate'),
    });
    if (!ok) return;
    remove.mutate(driver.id, {
      onSuccess: () => {
        toast.success(t('master.drivers.deactivated', { name: driver.name }));
        onClose();
      },
    });
  };

  const title = !driver ? t('master.drivers.createTitle') : readOnly ? t('master.drivers.viewTitle', { name: driver.name }) : t('master.drivers.editTitle', { name: driver.name });

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      dismissible={!pending}
      title={title}
      description={driver?.employee_code ?? undefined}
      footer={
        readOnly ? (
          <Button onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <>
            {driver && driver.status !== 'inactive' && (
              <Button className="mr-auto" icon={<PowerIcon className="size-3.5 text-red-600" aria-hidden />} onClick={onDeactivate} loading={remove.isPending} disabled={pending}>
                {t('common.deactivate')}
              </Button>
            )}
            <Button onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} loading={mutation.isPending} disabled={pending || (!!driver && !dirty)}>
              {driver ? t('common.saveChanges') : t('master.drivers.create')}
            </Button>
          </>
        )
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <FormSection title={t('master.drivers.sectionIdentity')} disabled={readOnly}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('master.drivers.name')} required error={err('name')} className="sm:col-span-2">
              <Input value={s.name} maxLength={200} autoComplete="off" onChange={(e) => set('name', e.target.value)} />
            </Field>
            <Field label={t('common.phone')} error={err('phone')} optionalLabel={t('common.optional')}>
              <Input type="tel" value={s.phone} maxLength={40} placeholder="+62812…" autoComplete="off" onChange={(e) => set('phone', e.target.value)} />
            </Field>
            <Field label={t('master.drivers.employeeCode')} error={err('employee_code')} optionalLabel={t('common.optional')}>
              <Input value={s.employee_code} maxLength={60} autoComplete="off" onChange={(e) => set('employee_code', e.target.value)} />
            </Field>
            <Field label={t('common.depot')} required error={err('depot_id')}>
              <DepotSelect
                value={s.depot_id}
                placeholder={t('common.select')}
                activeOnly
                onChange={(v) => setS((prev) => ({ ...prev, depot_id: v, default_vehicle_id: v === prev.depot_id ? prev.default_vehicle_id : '' }))}
              />
            </Field>
            <Field label={t('common.status')} error={err('status')}>
              <Select
                value={s.status}
                onChange={(e) => set('status', e.target.value as Driver['status'])}
                options={DRIVER_STATUSES.map((st) => ({ value: st, label: st === 'active' ? t('common.active') : t('common.inactive') }))}
              />
            </Field>
          </div>
        </FormSection>

        <FormSection title={t('master.drivers.sectionCapabilities')} disabled={readOnly}>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-700">{t('master.drivers.skills')}</span>
            <SkillsEditor value={s.skills} onChange={(v) => set('skills', v)} disabled={readOnly} label={t('master.drivers.skills')} suggestions={skillSuggestions} />
            <InlineError>{err('skills')}</InlineError>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-700">{t('master.drivers.eligibleTypes')}</span>
            <VehicleTypeChecks
              value={s.eligible_vehicle_types}
              onChange={(v) => set('eligible_vehicle_types', v)}
              disabled={readOnly}
              label={t('master.drivers.eligibleTypes')}
              emptyHint={t('master.drivers.eligibleEmptyHint')}
            />
            <InlineError>{err('eligible_vehicle_types')}</InlineError>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('master.drivers.maxHours')} required error={err('max_working_hours')} hint={t('master.drivers.maxHoursHint')}>
              <NumberInput value={s.max_working_hours} onChange={(v) => set('max_working_hours', v)} step={0.5} />
            </Field>
            <Field label={t('master.drivers.defaultVehicle')} error={err('default_vehicle_id')} optionalLabel={t('common.optional')}>
              <VehicleSelect
                depotId={s.depot_id || null}
                value={s.default_vehicle_id}
                onChange={(v) => set('default_vehicle_id', v)}
                placeholder={s.depot_id ? t('common.none') : t('master.drivers.pickDepotFirst')}
                disabled={!s.depot_id}
              />
            </Field>
          </div>
          {vehicleNotEligible && defaultVehicle && (
            <Notice tone="warning">
              {t('master.drivers.vehicleNotEligible', { plate: defaultVehicle.plate_number, type: t(`enum.vehicleType.${defaultVehicle.type}`) })}
            </Notice>
          )}
        </FormSection>

        <FormSection title={t('master.drivers.sectionBreaks')} description={t('master.drivers.sectionBreaksHint')} disabled={readOnly}>
          <BreakRulesEditor value={s.break_rules} onChange={(v) => set('break_rules', v)} errors={breakErr} disabled={readOnly} />
        </FormSection>

        <FormSection title={t('master.drivers.sectionHomeArea')} description={t('master.drivers.sectionHomeAreaHint')}>
          <PinPicker
            value={s.home_area}
            onChange={(v) => set('home_area', v)}
            disabled={readOnly}
            clearable
            fallbackCenter={depot && isValidLatLng(depot.location) ? depot.location : null}
            error={err('home_area')}
            mapLabel={t('master.drivers.homeAreaMap')}
          />
        </FormSection>

        {driver ? (
          <FormSection title={t('master.drivers.sectionLogin')}>
            <div className="flex items-center gap-2 text-sm">
              <KeyRoundIcon className="size-4 text-slate-400" aria-hidden />
              {driver.user_id ? (
                <Badge tone="success">{t('master.drivers.loginLinked')}</Badge>
              ) : (
                <span className="text-slate-600">{t('master.drivers.noLogin')}</span>
              )}
            </div>
            <p className="text-xs text-slate-500">{t('master.drivers.loginManagedInUsers')}</p>
          </FormSection>
        ) : (
          <FormSection title={t('master.drivers.sectionLogin')} description={t('master.drivers.createLoginHint')} disabled={readOnly}>
            <Switch checked={s.createLogin} onChange={(v) => set('createLogin', v)} label={t('master.drivers.createLogin')} />
            {s.createLogin && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label={t('common.email')} required error={err('create_login.email')}>
                  <Input type="email" value={s.loginEmail} autoComplete="off" spellCheck={false} onChange={(e) => set('loginEmail', e.target.value)} />
                </Field>
                <Field label={t('master.password')} required error={err('create_login.password')} hint={t('master.passwordHint')}>
                  <Input type="password" value={s.loginPassword} autoComplete="new-password" onChange={(e) => set('loginPassword', e.target.value)} />
                </Field>
              </div>
            )}
          </FormSection>
        )}

        <UnmappedServerErrors error={mutation.error} known={KNOWN_FIELDS} />
      </form>
    </Drawer>
  );
}
