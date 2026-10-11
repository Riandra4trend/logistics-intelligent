import { useId, useMemo, useState } from 'react';
import { Building2Icon, CalendarPlusIcon, CalendarRangeIcon, ChevronLeftIcon, ChevronRightIcon, MoonIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useDeleteShift, useDrivers, useShifts } from '@/api/hooks/master';
import type { Shift } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { Button, IconButton } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, Input, SearchInput, Switch } from '@/components/ui/form';
import { EmptyState } from '@/components/ui/states';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { ShiftStatusBadge } from '@/components/domain/statusBadges';
import { useSearchParamState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { EMPTY } from '@/lib/format';
import { DEFAULT_TZ, addDays, isValidTimeZone, isoToLocalDate, minutesBetween, parseLocalDate, todayInTz } from '@/lib/time';
import { DepotSelect, useDepotLookup } from './components/fields';
import { ReadOnlyNote } from './components/forms';
import { SHIFT_STATUSES } from './components/validation';
import { BulkShiftsDialog } from './shifts/BulkShiftsDialog';
import { ShiftDialog } from './shifts/ShiftDialog';

type DialogState = { kind: 'single'; shift: Shift | null } | { kind: 'bulk' } | null;

/** Shifts that are running cannot be removed (server rule); cancelled ones are already removed. */
const NOT_REMOVABLE: Shift['status'][] = ['on_duty', 'on_break', 'cancelled'];

/** LG-FR-03: driver shifts per depot and date (times in the depot time zone), single and bulk creation. */
export default function ShiftsPage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  // Contract roles table: shifts are writable by admin, fleet_admin and dispatcher (ops_manager reads).
  const writable = canEdit('shifts');
  const confirm = useConfirm();
  const dateId = useId();
  const { depotId: topDepotId, date: topDate } = useDepot();
  const { depots, byId: depotById, isPending: depotsPending } = useDepotLookup();

  const [depotParam, setDepotParam] = useSearchParamState('depot', topDepotId ?? '');
  const [dateParam, setDateParam] = useSearchParamState('date', topDate);
  const depotId = depotParam || topDepotId || depots.find((d) => d.is_active)?.id || '';
  const date = parseLocalDate(dateParam) ? dateParam : topDate;
  const depot = depotById.get(depotId) ?? null;
  const tz = depot && isValidTimeZone(depot.timezone) ? depot.timezone : DEFAULT_TZ;
  const f = useFormat(tz);
  const today = todayInTz(tz);

  const [search, setSearch] = useState('');
  const [showCancelled, setShowCancelled] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);

  const shifts = useShifts({ depot_id: depotId || undefined, date }, !!depotId);
  const drivers = useDrivers({ depot_id: depotId || undefined }, !!depotId);
  const remove = useDeleteShift();
  const codeByDriver = useMemo(() => new Map((drivers.data ?? []).map((d) => [d.id, d.employee_code ?? ''])), [drivers.data]);

  const all = shifts.data;
  const rows = useMemo(() => {
    if (!all) return undefined;
    const needle = search.trim().toLowerCase();
    return all.filter(
      (s) =>
        (showCancelled || s.status !== 'cancelled') &&
        (!needle || [s.driver_name, s.vehicle_plate ?? '', codeByDriver.get(s.driver_id) ?? ''].some((v) => v.toLowerCase().includes(needle))),
    );
  }, [all, search, showCancelled, codeByDriver]);

  const counts = useMemo(() => {
    const m = new Map<Shift['status'], number>();
    for (const s of all ?? []) m.set(s.status, (m.get(s.status) ?? 0) + 1);
    return m;
  }, [all]);
  const plannedMinutes = useMemo(
    () => (all ?? []).filter((s) => s.status !== 'cancelled').reduce((sum, s) => sum + Math.max(0, minutesBetween(s.start_at, s.end_at) ?? 0), 0),
    [all],
  );
  const cancelledCount = counts.get('cancelled') ?? 0;

  const onDelete = async (s: Shift) => {
    const ok = await confirm({
      title: t('master.shifts.deleteTitle', { name: s.driver_name }),
      message: t('master.shifts.deleteMessage', { date: f.date(s.date, 'long'), time: f.timeRange(s.start_at, s.end_at) }),
      tone: 'danger',
      confirmLabel: t('master.shifts.deleteConfirm'),
    });
    if (!ok) return;
    remove.mutate(s.id, { onSuccess: () => toast.success(t('master.shifts.deleted', { name: s.driver_name })) });
  };

  const columns: Column<Shift>[] = [
    {
      key: 'driver',
      header: t('common.driver'),
      sortValue: (s) => s.driver_name,
      cell: (s) => {
        const code = codeByDriver.get(s.driver_id);
        return (
          <div className="min-w-40">
            <p className="font-medium text-slate-900">{s.driver_name}</p>
            {code && <p className="text-xs text-slate-500">{code}</p>}
          </div>
        );
      },
    },
    {
      key: 'vehicle',
      header: t('common.vehicle'),
      sortValue: (s) => s.vehicle_plate,
      className: 'whitespace-nowrap',
      cell: (s) => (s.vehicle_plate ? <span className="font-medium text-slate-800">{s.vehicle_plate}</span> : <span className="text-slate-500">{t('master.shifts.noVehicle')}</span>),
    },
    {
      key: 'time',
      header: t('master.shifts.colTime'),
      sortValue: (s) => s.start_at,
      className: 'whitespace-nowrap',
      cell: (s) => {
        const endDate = isoToLocalDate(s.end_at, tz);
        const overnight = endDate > s.date;
        return (
          <span className="num inline-flex items-center gap-1.5">
            {f.time(s.start_at)}–{f.time(s.end_at)}
            {overnight && (
              <span className="inline-flex items-center gap-0.5 text-xs text-slate-600" title={t('master.shifts.endsOn', { date: f.date(endDate, 'weekday') })}>
                <MoonIcon className="size-3.5 text-slate-400" aria-hidden />
                <span aria-hidden>+1</span>
                <span className="sr-only">{t('master.shifts.endsOn', { date: f.date(endDate, 'weekday') })}</span>
              </span>
            )}
          </span>
        );
      },
    },
    {
      key: 'duration',
      header: t('common.duration'),
      align: 'right',
      sortValue: (s) => minutesBetween(s.start_at, s.end_at),
      className: 'whitespace-nowrap',
      cell: (s) => f.minutes(minutesBetween(s.start_at, s.end_at)),
    },
    {
      key: 'status',
      header: t('common.status'),
      sortValue: (s) => SHIFT_STATUSES.indexOf(s.status),
      cell: (s) => <ShiftStatusBadge status={s.status} />,
    },
    {
      key: 'actual',
      header: t('master.shifts.colActual'),
      className: 'whitespace-nowrap',
      cell: (s) =>
        !s.actual_start_at && !s.actual_end_at ? (
          <span className="text-slate-500">{EMPTY}</span>
        ) : (
          <span className="num">
            {s.actual_start_at ? f.time(s.actual_start_at) : EMPTY}
            {' – '}
            {s.actual_end_at ? f.time(s.actual_end_at) : <span className="text-slate-500">{t('master.shifts.ongoing')}</span>}
          </span>
        ),
    },
  ];
  if (writable) {
    columns.push({
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      className: 'w-20',
      cell: (s) => (
        <div className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {s.status !== 'cancelled' && (
            <IconButton
              size="sm"
              label={t('master.shifts.editAria', { name: s.driver_name })}
              icon={<PencilIcon className="size-3.5" />}
              onClick={() => setDialog({ kind: 'single', shift: s })}
            />
          )}
          {!NOT_REMOVABLE.includes(s.status) ? (
            <IconButton
              size="sm"
              label={t('master.shifts.deleteAria', { name: s.driver_name })}
              icon={<Trash2Icon className="size-3.5 text-red-600" />}
              disabled={remove.isPending}
              onClick={() => void onDelete(s)}
            />
          ) : (
            s.status !== 'cancelled' && (
              <IconButton size="sm" label={t('master.shifts.deleteRunning')} icon={<Trash2Icon className="size-3.5" />} disabled />
            )
          )}
        </div>
      ),
    });
  }

  const noDepot = !depotId && !depotsPending;
  const total = all?.length ?? 0;

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.shifts')}
        subtitle={t('master.shifts.subtitle')}
        actions={
          writable ? (
            <>
              <Button icon={<CalendarRangeIcon className="size-4" aria-hidden />} disabled={!depot} onClick={() => setDialog({ kind: 'bulk' })}>
                {t('master.bulk.open')}
              </Button>
              <Button variant="primary" icon={<PlusIcon className="size-4" aria-hidden />} disabled={!depot} onClick={() => setDialog({ kind: 'single', shift: null })}>
                {t('master.shifts.add')}
              </Button>
            </>
          ) : (
            <ReadOnlyNote />
          )
        }
      />

      {noDepot ? (
        <EmptyState icon={<Building2Icon className="size-8" aria-hidden />} title={t('master.shifts.noDepot')} description={t('master.shifts.noDepotHint')} />
      ) : (
        <>
          <Toolbar>
            <Field label={t('common.depot')} className="w-56">
              <DepotSelect value={depotId} onChange={setDepotParam} />
            </Field>
            <div className="flex flex-col gap-1">
              <label htmlFor={dateId} className="text-xs font-medium text-slate-700">
                {t('common.date')}
              </label>
              <div className="flex items-center gap-1">
                <IconButton
                  variant="secondary"
                  label={t('master.shifts.prevDay')}
                  icon={<ChevronLeftIcon className="size-4" />}
                  onClick={() => setDateParam(addDays(date, -1))}
                />
                <Input id={dateId} type="date" className="num w-40" value={date} onChange={(e) => e.target.value && setDateParam(e.target.value)} />
                <IconButton
                  variant="secondary"
                  label={t('master.shifts.nextDay')}
                  icon={<ChevronRightIcon className="size-4" />}
                  onClick={() => setDateParam(addDays(date, 1))}
                />
                {date !== today && (
                  <Button variant="ghost" onClick={() => setDateParam(today)}>
                    {t('common.today')}
                  </Button>
                )}
              </div>
            </div>
            <Field label={t('common.search')} className="w-full max-w-xs">
              <SearchInput value={search} onChange={setSearch} placeholder={t('master.shifts.searchPlaceholder')} clearLabel={t('common.clear')} />
            </Field>
            <Switch
              checked={showCancelled}
              onChange={setShowCancelled}
              label={t('master.shifts.showCancelled', { count: cancelledCount })}
              size="sm"
              className="mb-1.5"
            />
          </Toolbar>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-slate-800">{f.date(date, 'long')}</p>
            {total > 0 && (
              <ul className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-label={t('master.shifts.summaryLabel')}>
                {SHIFT_STATUSES.filter((st) => counts.get(st)).map((st) => (
                  <li key={st} className="inline-flex items-center gap-1 text-xs text-slate-600">
                    <ShiftStatusBadge status={st} />
                    <span className="num">{f.number(counts.get(st))}</span>
                  </li>
                ))}
                <li className="num text-xs text-slate-600">{t('master.shifts.plannedHours', { duration: f.minutes(plannedMinutes) })}</li>
              </ul>
            )}
          </div>

          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(s) => s.id}
            isLoading={shifts.isPending}
            error={shifts.error}
            onRetry={() => void shifts.refetch()}
            isFetching={shifts.isFetching}
            onRowClick={
              writable
                ? (s) => {
                    if (s.status !== 'cancelled') setDialog({ kind: 'single', shift: s });
                  }
                : undefined
            }
            rowClassName={(s) => (s.status === 'cancelled' ? 'text-slate-500' : undefined)}
            caption={t('master.shifts.caption', { date: f.date(date, 'long') })}
            dense
            emptyTitle={total === 0 ? t('master.shifts.empty') : t('common.emptyFiltered')}
            emptyDescription={total === 0 ? (writable ? t('master.shifts.emptyHint') : t('master.shifts.emptyHintReadOnly')) : undefined}
            emptyAction={
              writable && total === 0 && depot ? (
                <Button size="sm" variant="primary" icon={<CalendarPlusIcon className="size-3.5" aria-hidden />} onClick={() => setDialog({ kind: 'bulk' })}>
                  {t('master.bulk.open')}
                </Button>
              ) : undefined
            }
          />
        </>
      )}

      {dialog?.kind === 'single' && (
        <ShiftDialog key={dialog.shift?.id ?? 'new'} shift={dialog.shift} depot={depot} timezone={tz} defaultDate={date} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'bulk' && depot && <BulkShiftsDialog depot={depot} timezone={tz} defaultDate={date} onClose={() => setDialog(null)} />}
    </PageContainer>
  );
}
