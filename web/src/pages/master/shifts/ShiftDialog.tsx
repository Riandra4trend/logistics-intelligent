import { useId, useMemo, useState, type FormEvent } from 'react';
import { MoonIcon } from 'lucide-react';
import { useCreateShift, useDrivers, useUpdateShift, useVehicles } from '@/api/hooks/master';
import type { Depot, LocalDate, Shift } from '@/api/types';
import type { ShiftUpdate } from '@/api/payloads';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { DriverSelect, VehicleSelect } from '@/components/domain/pickers';
import { useFormat } from '@/lib/useFormat';
import { addDays, isoToLocalTime, parseLocalDate } from '@/lib/time';
import { UnmappedServerErrors, useErrLookup } from '../components/forms';
import { SHIFT_STATUSES, changedFields, defaultTimesFromHours, isOvernight, spanMinutes, validateShiftTimes } from '../components/validation';

const KNOWN_FIELDS = ['driver_id', 'vehicle_id', 'date', 'start_time', 'end_time', 'status'];
/** A shift that has started cannot move to another date (server rule). */
const STARTED_STATUSES: Shift['status'][] = ['on_duty', 'on_break', 'off_duty'];

/** Overnight / duration line under the time inputs. Without `date` (bulk) the end day is described generically. */
export function ShiftSpanHint({ start, end, date }: { start: string; end: string; date?: LocalDate }) {
  const { t } = useI18n();
  const f = useFormat();
  const span = spanMinutes(start, end);
  if (span === null || start === end) return null;
  const overnight = isOvernight(start, end);
  let text: string;
  if (!overnight) text = t('master.shifts.durationHint', { duration: f.minutes(span) });
  else if (date && parseLocalDate(date)) text = t('master.shifts.overnightHint', { duration: f.minutes(span), date: f.date(addDays(date, 1), 'weekday') });
  else text = t('master.shifts.overnightHintGeneric', { duration: f.minutes(span) });
  return (
    <p className="num flex items-center gap-1.5 text-xs text-slate-600">
      {overnight && <MoonIcon className="size-3.5 text-slate-400" aria-hidden />}
      {text}
    </p>
  );
}

/**
 * Create one shift (driver, optional vehicle, date, start/end; end before start = overnight) or
 * edit an existing one (vehicle, date, times, status). Times are wall-clock times of the depot zone.
 */
export function ShiftDialog({
  shift,
  depot,
  timezone,
  defaultDate,
  onClose,
}: {
  shift: Shift | null;
  depot: Depot | null;
  timezone: string;
  defaultDate: LocalDate;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const create = useCreateShift();
  const update = useUpdateShift();
  const mutation = shift ? update : create;
  const depotId = shift?.depot_id ?? depot?.id ?? null;
  const started = !!shift && STARTED_STATUSES.includes(shift.status);

  const initial = useMemo(() => {
    if (shift) {
      return {
        driver_id: shift.driver_id,
        vehicle_id: shift.vehicle_id ?? '',
        date: shift.date,
        start_time: isoToLocalTime(shift.start_at, timezone),
        end_time: isoToLocalTime(shift.end_at, timezone),
        status: shift.status,
      };
    }
    const times = defaultTimesFromHours(depot?.opening_hours, defaultDate);
    return { driver_id: '', vehicle_id: '', date: defaultDate, start_time: times.start, end_time: times.end, status: 'scheduled' as Shift['status'] };
  }, [shift, depot, defaultDate, timezone]);

  const [s, setS] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  // New shifts: suggested times follow the date / driver until the user edits a time.
  const [timesTouched, setTimesTouched] = useState(false);
  const set = <K extends keyof typeof initial>(k: K, v: (typeof initial)[K]) => setS((prev) => ({ ...prev, [k]: v }));

  const drivers = useDrivers({ depot_id: depotId ?? undefined, status: 'active' }, !!depotId);
  const suggestedTimes = (date: LocalDate, maxHours: number | undefined) => {
    const times = defaultTimesFromHours(depot?.opening_hours, date, maxHours ? maxHours * 60 : undefined);
    return { start_time: times.start, end_time: times.end };
  };
  const vehicles = useVehicles({ depot_id: depotId ?? undefined }, !!depotId);
  const driver = (drivers.data ?? []).find((d) => d.id === s.driver_id);
  const vehicle = (vehicles.data ?? []).find((v) => v.id === s.vehicle_id);
  const notEligible = !!driver && !!vehicle && driver.eligible_vehicle_types.length > 0 && !driver.eligible_vehicle_types.includes(vehicle.type);

  const validate = (): Record<string, TKey> => {
    const e: Record<string, TKey> = { ...validateShiftTimes(s.start_time, s.end_time) };
    if (!shift && !s.driver_id) e.driver_id = 'common.required';
    if (!s.date || !parseLocalDate(s.date)) e.date = 'common.required';
    return e;
  };
  const clientErrors = submitted ? validate() : {};
  const err = useErrLookup(clientErrors, mutation.error);

  const editable = (v: typeof initial): ShiftUpdate => ({
    vehicle_id: v.vehicle_id || null,
    date: v.date,
    start_time: v.start_time,
    end_time: v.end_time,
    status: v.status,
  });
  const patch = shift ? changedFields(editable(initial), editable(s)) : null;
  const dirty = !shift || Object.keys(patch ?? {}).length > 0;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(validate()).length > 0) return;
    if (shift) {
      if (!patch || Object.keys(patch).length === 0) return onClose();
      update.mutate(
        { id: shift.id, body: patch },
        {
          onSuccess: (sh) => {
            toast.success(t('master.shifts.saved', { name: sh.driver_name }));
            onClose();
          },
        },
      );
    } else {
      create.mutate(
        { driver_id: s.driver_id, vehicle_id: s.vehicle_id || null, date: s.date, start_time: s.start_time, end_time: s.end_time },
        {
          onSuccess: (sh) => {
            toast.success(t('master.shifts.created', { name: sh.driver_name }));
            onClose();
          },
        },
      );
    }
  };

  // Status choices: "unavailable" is set through the driver-unavailable flow (it re-plans stops).
  const statusOptions = SHIFT_STATUSES.filter((st) => st !== 'unavailable' || initial.status === 'unavailable').map((st) => ({
    value: st,
    label: t(`enum.shiftStatus.${st}`),
    disabled: st === 'unavailable',
  }));

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      dismissible={!mutation.isPending}
      title={shift ? t('master.shifts.editTitle', { name: shift.driver_name }) : t('master.shifts.createTitle')}
      description={depot ? `${depot.code} · ${t('master.shifts.tzNote', { tz: timezone })}` : t('master.shifts.tzNote', { tz: timezone })}
      footer={
        <>
          <Button onClick={onClose} disabled={mutation.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={mutation.isPending} disabled={!dirty}>
            {shift ? t('common.saveChanges') : t('master.shifts.create')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {shift ? (
            <Field label={t('common.driver')}>
              <Input value={shift.driver_name} readOnly />
            </Field>
          ) : (
            <Field label={t('common.driver')} required error={err('driver_id')}>
              <DriverSelect
                depotId={depotId}
                value={s.driver_id}
                placeholder={t('common.select')}
                onChange={(id) => {
                  const d = (drivers.data ?? []).find((x) => x.id === id);
                  setS((prev) => ({
                    ...prev,
                    driver_id: id,
                    vehicle_id: d?.default_vehicle_id ?? prev.vehicle_id,
                    ...(timesTouched ? {} : suggestedTimes(prev.date, d?.max_working_hours)),
                  }));
                }}
              />
            </Field>
          )}
          <Field label={t('common.date')} required error={err('date')} hint={started ? t('master.shifts.dateLocked') : undefined}>
            <Input
              type="date"
              className="num"
              value={s.date}
              readOnly={started}
              onChange={(e) => {
                const date = e.target.value;
                setS((prev) => ({ ...prev, date, ...(shift || timesTouched || !parseLocalDate(date) ? {} : suggestedTimes(date, driver?.max_working_hours)) }));
              }}
            />
          </Field>
          <Field label={t('common.vehicle')} error={err('vehicle_id')} optionalLabel={t('common.optional')} className="sm:col-span-2">
            <VehicleSelect depotId={depotId} value={s.vehicle_id} placeholder={t('master.shifts.noVehicle')} onChange={(v) => set('vehicle_id', v)} />
          </Field>
          <Field label={t('master.shifts.start')} required error={err('start_time')}>
            <Input
              type="time"
              step={60}
              className="num"
              value={s.start_time}
              onChange={(e) => {
                setTimesTouched(true);
                set('start_time', e.target.value);
              }}
            />
          </Field>
          <Field label={t('master.shifts.end')} required error={err('end_time')}>
            <Input
              type="time"
              step={60}
              className="num"
              value={s.end_time}
              onChange={(e) => {
                setTimesTouched(true);
                set('end_time', e.target.value);
              }}
            />
          </Field>
        </div>
        <ShiftSpanHint start={s.start_time} end={s.end_time} date={s.date} />
        {notEligible && vehicle && (
          <Notice tone="warning">{t('master.shifts.vehicleNotEligible', { plate: vehicle.plate_number, type: t(`enum.vehicleType.${vehicle.type}`) })}</Notice>
        )}
        {shift && (
          <Field label={t('common.status')} error={err('status')} hint={t('master.shifts.unavailableHint')}>
            <Select value={s.status} onChange={(e) => set('status', e.target.value as Shift['status'])} options={statusOptions} />
          </Field>
        )}
        <UnmappedServerErrors error={mutation.error} known={KNOWN_FIELDS} />
      </form>
    </Dialog>
  );
}
