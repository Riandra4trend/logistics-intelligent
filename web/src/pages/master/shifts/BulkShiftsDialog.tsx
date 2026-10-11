import { useId, useMemo, useState, type FormEvent } from 'react';
import { CalendarCheck2Icon, TriangleAlertIcon } from 'lucide-react';
import { useBulkCreateShifts, useDrivers, useVehicles } from '@/api/hooks/master';
import type { Depot, Driver, LocalDate, Vehicle, Weekday } from '@/api/types';
import type { ShiftBulkCreate, ShiftBulkResult } from '@/api/payloads';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input, SearchInput, Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, InlineLoading } from '@/components/ui/states';
import { cn } from '@/components/ui/cn';
import { toast } from '@/components/ui/toast';
import { useFormat } from '@/lib/useFormat';
import type { Formatters } from '@/lib/format';
import { addDays, parseLocalDate } from '@/lib/time';
import { useVehicleTypesText } from '../components/fields';
import { FormSection, InlineError, UnmappedServerErrors, useErrLookup } from '../components/forms';
import { WeekdayPicker } from '../components/WeekdayPicker';
import { MAX_BULK_DATES, buildDates, defaultTimesFromHours, validateShiftTimes } from '../components/validation';
import { ShiftSpanHint } from './ShiftDialog';

/** Select value for an explicit "no vehicle" choice (sent as null in vehicle_by_driver). */
const NO_VEHICLE = '__none__';
const KNOWN_FIELDS = ['driver_ids', 'dates', 'start_time', 'end_time', 'vehicle_by_driver'];

/**
 * POST /shifts/bulk: many drivers × many dates with the same start/end time. Each driver gets a
 * vehicle: an explicit choice is sent in `vehicle_by_driver`; otherwise the server uses the
 * driver's default vehicle. The result lists created shifts and the skipped (driver, date) pairs.
 */
export function BulkShiftsDialog({
  depot,
  timezone,
  defaultDate,
  onClose,
}: {
  depot: Depot;
  timezone: string;
  defaultDate: LocalDate;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat(timezone);
  const formId = useId();
  const listId = useId();
  const typesText = useVehicleTypesText();
  const bulk = useBulkCreateShifts();
  const drivers = useDrivers({ depot_id: depot.id, status: 'active' });
  const vehicles = useVehicles({ depot_id: depot.id });

  const initialTimes = useMemo(() => defaultTimesFromHours(depot.opening_hours, defaultDate), [depot.opening_hours, defaultDate]);
  const [selected, setSelected] = useState<string[]>([]);
  const [vehicleChoice, setVehicleChoice] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState<LocalDate>(defaultDate);
  const [to, setTo] = useState<LocalDate>(addDays(defaultDate, 6));
  const [weekdays, setWeekdays] = useState<Weekday[]>([]);
  const [start, setStart] = useState(initialTimes.start);
  const [end, setEnd] = useState(initialTimes.end);
  const [submitted, setSubmitted] = useState(false);

  const driverList = useMemo(() => drivers.data ?? [], [drivers.data]);
  const driverById = useMemo(() => new Map(driverList.map((d) => [d.id, d])), [driverList]);
  const vehicleList = useMemo(() => (vehicles.data ?? []).filter((v) => v.status !== 'inactive'), [vehicles.data]);
  const vehicleById = useMemo(() => new Map((vehicles.data ?? []).map((v) => [v.id, v])), [vehicles.data]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const validRange = !!parseLocalDate(from) && !!parseLocalDate(to) && to >= from;
  const dates = useMemo(() => (validRange ? buildDates(from, to, weekdays) : []), [validRange, from, to, weekdays]);
  const orderedSelection = driverList.filter((d) => selectedSet.has(d.id)).map((d) => d.id);
  const total = orderedSelection.length * dates.length;

  /** Explicit choice ('' = server default). */
  const choiceOf = (d: Driver) => vehicleChoice[d.id] ?? '';
  /** Explicit "no vehicle" for a driver who has a default vehicle (sent as null). */
  const isNoVehicle = (d: Driver) => choiceOf(d) === NO_VEHICLE;
  /** Vehicle the shift will get (explicit choice or the driver's default). */
  const effectiveVehicle = (d: Driver): Vehicle | undefined => {
    if (isNoVehicle(d)) return undefined;
    const id = choiceOf(d) || d.default_vehicle_id || '';
    return id ? vehicleById.get(id) : undefined;
  };

  // A vehicle chosen for several selected drivers would be double-booked on the same dates.
  const vehicleUse = new Map<string, number>();
  for (const id of orderedSelection) {
    const d = driverById.get(id);
    const vid = d && !isNoVehicle(d) ? vehicleChoice[d.id] || d.default_vehicle_id : null;
    if (vid) vehicleUse.set(vid, (vehicleUse.get(vid) ?? 0) + 1);
  }

  const needle = search.trim().toLowerCase();
  const visible = needle
    ? driverList.filter((d) => d.name.toLowerCase().includes(needle) || (d.employee_code ?? '').toLowerCase().includes(needle))
    : driverList;

  const validate = (): Record<string, TKey> => {
    const e: Record<string, TKey> = { ...validateShiftTimes(start, end) };
    if (orderedSelection.length === 0) e.driver_ids = 'master.bulk.pickDrivers';
    if (!validRange) e.dates = 'master.bulk.rangeInvalid';
    else if (dates.length === 0) e.dates = 'master.bulk.noDates';
    else if (dates.length > MAX_BULK_DATES) e.dates = 'master.bulk.tooManyDates';
    return e;
  };
  const clientErrors = submitted ? validate() : {};
  const err = useErrLookup(clientErrors, bulk.error);

  const toggle = (id: string, on: boolean) => setSelected((prev) => (on ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)));
  const selectVisible = () => setSelected((prev) => [...new Set([...prev, ...visible.map((d) => d.id)])]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(validate()).length > 0) return;
    // Contract: an explicit null means "no vehicle"; drivers not listed get their default vehicle.
    const vehicleByDriver: Record<string, string | null> = {};
    for (const id of orderedSelection) {
      const choice = vehicleChoice[id];
      if (choice === NO_VEHICLE) vehicleByDriver[id] = null;
      else if (choice) vehicleByDriver[id] = choice;
    }
    const body: ShiftBulkCreate = { driver_ids: orderedSelection, dates, start_time: start, end_time: end };
    if (Object.keys(vehicleByDriver).length > 0) body.vehicle_by_driver = vehicleByDriver;
    bulk.mutate(body, { onSuccess: (r) => toast.success(t('master.bulk.createdToast', { count: r.created.length })) });
  };

  const result = bulk.data;

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      dismissible={!bulk.isPending}
      title={t('master.bulk.title')}
      description={`${depot.code} · ${depot.name} · ${t('master.shifts.tzNote', { tz: timezone })}`}
      footer={
        result ? (
          <>
            <Button
              onClick={() => {
                bulk.reset();
                setSubmitted(false);
              }}
            >
              {t('master.bulk.again')}
            </Button>
            <Button variant="primary" onClick={onClose}>
              {t('common.close')}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onClose} disabled={bulk.isPending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} loading={bulk.isPending}>
              {total > 0 ? t('master.bulk.submitCount', { count: total }) : t('master.bulk.submit')}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <BulkResultView result={result} driverName={(id) => driverById.get(id)?.name ?? id} f={f} />
      ) : (
        <form id={formId} onSubmit={onSubmit} noValidate className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <FormSection title={t('master.bulk.sectionDrivers')} description={t('master.bulk.sectionDriversHint')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SearchInput
                size="sm"
                value={search}
                onChange={setSearch}
                placeholder={t('master.drivers.searchPlaceholder')}
                aria-label={t('master.bulk.searchDrivers')}
                clearLabel={t('common.clear')}
                className="w-full max-w-60"
              />
              <div className="flex items-center gap-1">
                <Button size="xs" variant="ghost" onClick={selectVisible} disabled={visible.length === 0}>
                  {needle ? t('master.bulk.selectShown') : t('common.selectAll')}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setSelected([])} disabled={selected.length === 0}>
                  {t('common.clearSelection')}
                </Button>
              </div>
            </div>
            <div className="max-h-80 min-h-32 overflow-y-auto rounded-md border border-slate-200" aria-describedby={`${listId}-count`}>
              {drivers.isPending ? (
                <InlineLoading />
              ) : drivers.error && !drivers.data ? (
                <ErrorState error={drivers.error} onRetry={() => void drivers.refetch()} compact />
              ) : visible.length === 0 ? (
                <EmptyState compact title={driverList.length === 0 ? t('master.bulk.noDrivers') : t('common.emptyFiltered')} />
              ) : (
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('master.bulk.sectionDrivers')}</caption>
                  <thead className="sticky top-0 z-[1] bg-slate-50 text-left text-xs text-slate-500">
                    <tr>
                      <th scope="col" className="w-8 px-2 py-1.5">
                        <span className="sr-only">{t('master.bulk.pick')}</span>
                      </th>
                      <th scope="col" className="px-2 py-1.5 font-medium">
                        {t('common.driver')}
                      </th>
                      <th scope="col" className="w-52 px-2 py-1.5 font-medium">
                        {t('common.vehicle')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((d) => {
                      const on = selectedSet.has(d.id);
                      const cbId = `${listId}-${d.id}`;
                      const veh = effectiveVehicle(d);
                      const defaultPlate = d.default_vehicle_id ? vehicleById.get(d.default_vehicle_id)?.plate_number : undefined;
                      const notEligible = !!veh && d.eligible_vehicle_types.length > 0 && !d.eligible_vehicle_types.includes(veh.type);
                      const useCount = veh ? (vehicleUse.get(veh.id) ?? 0) : 0;
                      const shared = useCount > 1;
                      return (
                        <tr key={d.id} className={cn('border-t border-slate-100 align-top', on && 'bg-blue-50/60')}>
                          <td className="px-2 py-1.5">
                            <input
                              id={cbId}
                              type="checkbox"
                              className="mt-0.5 size-4 accent-blue-700"
                              checked={on}
                              onChange={(e) => toggle(d.id, e.target.checked)}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <label htmlFor={cbId} className="block cursor-pointer">
                              <span className="font-medium text-slate-900">{d.name}</span>
                              {d.employee_code && <span className="ml-1.5 text-xs text-slate-500">{d.employee_code}</span>}
                              <span className="block text-xs text-slate-500">{typesText(d.eligible_vehicle_types, t('master.allTypes'))}</span>
                            </label>
                          </td>
                          <td className="px-2 py-1.5">
                            <Select
                              size="sm"
                              value={choiceOf(d)}
                              disabled={!on || vehicles.isPending}
                              aria-label={t('master.bulk.vehicleFor', { name: d.name })}
                              onChange={(e) => setVehicleChoice((prev) => ({ ...prev, [d.id]: e.target.value }))}
                              placeholder={
                                d.default_vehicle_id
                                  ? t('master.bulk.defaultVehicle', { plate: defaultPlate ?? t('master.bulk.defaultVehicleUnknown') })
                                  : t('master.shifts.noVehicle')
                              }
                              options={[
                                ...(d.default_vehicle_id ? [{ value: NO_VEHICLE, label: t('master.bulk.noVehicleOption') }] : []),
                                ...vehicleList.map((v) => ({
                                  value: v.id,
                                  label: `${v.plate_number} · ${t(`enum.vehicleType.${v.type}`)}${v.status === 'maintenance' ? ` (${t('enum.vehicleRecordStatus.maintenance')})` : ''}`,
                                })),
                              ]}
                            />
                            {on && (notEligible || shared) && (
                              <p className="mt-0.5 flex items-start gap-1 text-xs text-amber-800">
                                <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
                                {notEligible ? t('master.bulk.notEligible') : t('master.bulk.sharedVehicle', { count: useCount })}
                              </p>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <p id={`${listId}-count`} className="num text-xs text-slate-600" aria-live="polite">
              {t('master.bulk.selectedCount', { count: orderedSelection.length, total: driverList.length })}
            </p>
            <InlineError>{err('driver_ids') ?? err('vehicle_by_driver')}</InlineError>
          </FormSection>

          <div className="flex min-w-0 flex-col gap-5">
            <FormSection title={t('master.bulk.sectionDates')}>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('common.from')} required>
                  <Input type="date" className="num" value={from} onChange={(e) => setFrom(e.target.value)} />
                </Field>
                <Field label={t('common.to')} required>
                  <Input type="date" className="num" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
                </Field>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-slate-700">{t('master.bulk.weekdays')}</span>
                <WeekdayPicker value={weekdays} onChange={setWeekdays} label={t('master.bulk.weekdays')} emptyHint={t('master.everyDay')} />
              </div>
              <DatesPreview dates={dates} f={f} />
              <InlineError>{err('dates')}</InlineError>
            </FormSection>

            <FormSection title={t('master.bulk.sectionTimes')}>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('master.shifts.start')} required error={err('start_time')}>
                  <Input type="time" step={60} className="num" value={start} onChange={(e) => setStart(e.target.value)} />
                </Field>
                <Field label={t('master.shifts.end')} required error={err('end_time')}>
                  <Input type="time" step={60} className="num" value={end} onChange={(e) => setEnd(e.target.value)} />
                </Field>
              </div>
              <ShiftSpanHint start={start} end={end} />
            </FormSection>

            <Notice tone="info" icon={<CalendarCheck2Icon className="size-4" aria-hidden />}>
              <span className="num">{t('master.bulk.summary', { drivers: orderedSelection.length, dates: dates.length, total })}</span>
            </Notice>
            <UnmappedServerErrors error={bulk.error} known={KNOWN_FIELDS} />
          </div>
        </form>
      )}
    </Dialog>
  );
}

function DatesPreview({ dates, f }: { dates: LocalDate[]; f: Formatters }) {
  const { t } = useI18n();
  if (dates.length === 0) return <p className="text-xs text-slate-500">{t('master.bulk.noDates')}</p>;
  const over = dates.length > MAX_BULK_DATES;
  return (
    <div className="flex flex-col gap-1.5">
      <p className={cn('num text-xs', over ? 'font-medium text-red-700' : 'text-slate-600')}>{t('master.bulk.datesCount', { count: dates.length })}</p>
      <ul className="flex max-h-28 flex-wrap gap-1 overflow-y-auto" aria-label={t('master.bulk.datesList')}>
        {dates.map((d) => (
          <li key={d} className="num rounded border border-slate-200 bg-slate-50 px-1.5 text-2xs leading-5 whitespace-nowrap text-slate-700">
            {f.date(d, 'weekday')}
          </li>
        ))}
      </ul>
    </div>
  );
}

function BulkResultView({ result, driverName, f }: { result: ShiftBulkResult; driverName: (id: string) => string; f: Formatters }) {
  const { t, tOr } = useI18n();
  const created = result.created.length;
  const skipped = result.skipped.length;
  return (
    <div className="flex flex-col gap-3" role="status">
      <Notice tone={created > 0 ? 'success' : 'warning'} title={t('master.bulk.resultCreated', { count: created })}>
        {skipped > 0 ? t('master.bulk.resultSkipped', { count: skipped }) : t('master.bulk.resultAllCreated')}
      </Notice>
      {skipped > 0 && (
        <div className="max-h-80 overflow-y-auto rounded-md border border-slate-200">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('master.bulk.skippedCaption')}</caption>
            <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th scope="col" className="px-3 py-1.5 font-medium">
                  {t('common.driver')}
                </th>
                <th scope="col" className="px-3 py-1.5 font-medium">
                  {t('common.date')}
                </th>
                <th scope="col" className="px-3 py-1.5 font-medium">
                  {t('common.reason')}
                </th>
              </tr>
            </thead>
            <tbody>
              {result.skipped.map((s, i) => (
                <tr key={`${s.driver_id}-${s.date}-${i}`} className="border-t border-slate-100">
                  <td className="px-3 py-1.5 text-slate-900">{driverName(s.driver_id)}</td>
                  <td className="num px-3 py-1.5 whitespace-nowrap">{f.date(s.date, 'weekday')}</td>
                  {/* `reason` is localized by the server; the code is the fallback */}
                  <td className="px-3 py-1.5 text-slate-700">{s.reason || tOr(`master.bulk.skip.${s.reason_code}`, s.reason_code)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
