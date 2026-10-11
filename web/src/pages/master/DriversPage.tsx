import { useMemo, useState } from 'react';
import { EyeIcon, KeyRoundIcon, PencilIcon, PlusIcon, PowerIcon, UserPlusIcon } from 'lucide-react';
import { useDeleteDriver, useDrivers, useServiceTypes, useVehicles } from '@/api/hooks/master';
import type { Driver } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, SearchInput, Select } from '@/components/ui/form';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { useDebouncedValue, useSearchParamState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { EMPTY } from '@/lib/format';
import { DepotSelect, SkillBadges, useDepotLookup, useVehicleTypesText } from './components/fields';
import { ActiveBadge, ReadOnlyNote } from './components/forms';
import { DRIVER_STATUSES, isKnownSkill, uniqueStrings } from './components/validation';
import { DriverEditor } from './drivers/DriverEditor';

type EditorState = { driver: Driver | null } | null;

/** LG-FR-03: drivers with skills, eligible vehicle types, working hours, breaks and home area. */
export default function DriversPage() {
  const { t } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const writable = canEdit('masterData');
  const confirm = useConfirm();
  const { depotId: topDepotId } = useDepot();
  const { byId: depotById } = useDepotLookup();
  const typesText = useVehicleTypesText();

  const [depotFilter, setDepotFilter] = useSearchParamState('depot', topDepotId ?? '');
  const [statusFilter, setStatusFilter] = useSearchParamState<Driver['status'] | ''>('status', '', ['', ...DRIVER_STATUSES]);
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 300);
  const [editor, setEditor] = useState<EditorState>(null);

  const drivers = useDrivers({ depot_id: depotFilter || undefined, status: statusFilter || undefined, q: q || undefined });
  const vehicles = useVehicles({ depot_id: depotFilter || undefined });
  const serviceTypes = useServiceTypes();
  const plateById = useMemo(() => new Map((vehicles.data ?? []).map((v) => [v.id, v.plate_number])), [vehicles.data]);
  const remove = useDeleteDriver();
  const filtered = !!(statusFilter || q);

  // Custom (non-standard) skills already in use, offered as suggestions in the editor.
  const skillSuggestions = useMemo(
    () =>
      uniqueStrings([...(drivers.data ?? []).flatMap((d) => d.skills), ...(serviceTypes.data ?? []).flatMap((s) => s.required_skills)]).filter(
        (s) => !isKnownSkill(s),
      ),
    [drivers.data, serviceTypes.data],
  );

  const onDeactivate = async (d: Driver) => {
    const ok = await confirm({
      title: t('master.drivers.deactivateTitle', { name: d.name }),
      message: t('master.drivers.deactivateMessage'),
      tone: 'danger',
      confirmLabel: t('common.deactivate'),
    });
    if (!ok) return;
    remove.mutate(d.id, { onSuccess: () => toast.success(t('master.drivers.deactivated', { name: d.name })) });
  };

  const columns: Column<Driver>[] = [
    {
      key: 'name',
      header: t('master.drivers.name'),
      sortValue: (d) => d.name,
      cell: (d) => <span className="font-medium whitespace-nowrap text-slate-900">{d.name}</span>,
    },
    {
      key: 'code',
      header: t('master.drivers.employeeCode'),
      sortValue: (d) => d.employee_code,
      className: 'whitespace-nowrap',
      cell: (d) => d.employee_code ?? <span className="text-slate-500">{EMPTY}</span>,
    },
    ...(!depotFilter
      ? [
          {
            key: 'depot',
            header: t('common.depot'),
            sortValue: (d: Driver) => depotById.get(d.depot_id)?.code ?? d.depot_id,
            cell: (d: Driver) => depotById.get(d.depot_id)?.code ?? EMPTY,
          } satisfies Column<Driver>,
        ]
      : []),
    {
      key: 'phone',
      header: t('common.phone'),
      className: 'whitespace-nowrap',
      cell: (d) => (d.phone ? <span className="num">{d.phone}</span> : <span className="text-slate-500">{EMPTY}</span>),
    },
    { key: 'skills', header: t('master.drivers.skills'), cell: (d) => <SkillBadges skills={d.skills} /> },
    {
      key: 'types',
      header: t('master.drivers.eligibleTypes'),
      cell: (d) => <span className="text-xs">{typesText(d.eligible_vehicle_types, t('master.allTypes'))}</span>,
    },
    {
      key: 'hours',
      header: t('master.drivers.maxHoursShort'),
      align: 'right',
      sortValue: (d) => d.max_working_hours,
      cell: (d) => t('master.drivers.hoursValue', { n: f.number(d.max_working_hours, 1) }),
    },
    {
      key: 'breaks',
      header: t('master.drivers.breaksShort'),
      align: 'right',
      sortValue: (d) => d.break_rules.length,
      cell: (d) => (
        <span title={d.break_rules.map((b) => `${b.name} ${b.earliest_start}–${b.latest_end} (${b.duration_min})`).join('\n') || undefined}>
          {f.number(d.break_rules.length)}
        </span>
      ),
    },
    {
      key: 'vehicle',
      header: t('master.drivers.defaultVehicle'),
      sortValue: (d) => (d.default_vehicle_id ? plateById.get(d.default_vehicle_id) ?? '' : null),
      className: 'whitespace-nowrap',
      cell: (d) =>
        d.default_vehicle_id ? plateById.get(d.default_vehicle_id) ?? <span className="font-mono text-xs">{d.default_vehicle_id.slice(0, 8)}</span> : <span className="text-slate-500">{EMPTY}</span>,
    },
    {
      key: 'login',
      header: t('master.drivers.login'),
      sortValue: (d) => (d.user_id ? 0 : 1),
      cell: (d) =>
        d.user_id ? (
          <Badge tone="success" icon={<KeyRoundIcon className="size-3" aria-hidden />}>
            {t('master.drivers.loginLinked')}
          </Badge>
        ) : (
          <span className="text-slate-500">{EMPTY}</span>
        ),
    },
    { key: 'status', header: t('common.status'), sortValue: (d) => d.status, cell: (d) => <ActiveBadge active={d.status === 'active'} /> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      className: 'w-20',
      cell: (d) => (
        <div className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {writable ? (
            <>
              <IconButton size="sm" label={t('master.drivers.editAria', { name: d.name })} icon={<PencilIcon className="size-3.5" />} onClick={() => setEditor({ driver: d })} />
              {d.status !== 'inactive' && (
                <IconButton
                  size="sm"
                  label={t('master.drivers.deactivateAria', { name: d.name })}
                  icon={<PowerIcon className="size-3.5 text-red-600" />}
                  disabled={remove.isPending}
                  onClick={() => void onDeactivate(d)}
                />
              )}
            </>
          ) : (
            <IconButton size="sm" label={t('master.viewDetails')} icon={<EyeIcon className="size-3.5" />} onClick={() => setEditor({ driver: d })} />
          )}
        </div>
      ),
    },
  ];

  const count = drivers.data?.length;

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.drivers')}
        subtitle={t('master.drivers.subtitle')}
        actions={
          writable ? (
            <Button variant="primary" icon={<PlusIcon className="size-4" aria-hidden />} onClick={() => setEditor({ driver: null })}>
              {t('master.drivers.create')}
            </Button>
          ) : (
            <ReadOnlyNote />
          )
        }
      />
      <Toolbar>
        <Field label={t('common.depot')} className="w-56">
          <DepotSelect value={depotFilter} onChange={setDepotFilter} placeholder={t('shell.allDepots')} />
        </Field>
        <Field label={t('common.status')} className="w-40">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as Driver['status'] | '')}
            placeholder={t('master.allStatuses')}
            options={DRIVER_STATUSES.map((st) => ({ value: st, label: st === 'active' ? t('common.active') : t('common.inactive') }))}
          />
        </Field>
        <Field label={t('common.search')} className="w-full max-w-xs">
          <SearchInput value={search} onChange={setSearch} placeholder={t('master.drivers.searchPlaceholder')} clearLabel={t('common.clear')} />
        </Field>
        {count !== undefined && (
          <p className="num mb-1.5 ml-auto text-xs text-slate-500" aria-live="polite">
            {t('master.drivers.count', { count })}
          </p>
        )}
      </Toolbar>
      <DataTable
        columns={columns}
        rows={drivers.data}
        rowKey={(d) => d.id}
        isLoading={drivers.isPending}
        error={drivers.error}
        onRetry={() => void drivers.refetch()}
        isFetching={drivers.isFetching}
        onRowClick={(d) => setEditor({ driver: d })}
        caption={t('nav.drivers')}
        dense
        emptyTitle={filtered ? t('common.emptyFiltered') : t('master.drivers.empty')}
        emptyDescription={filtered ? undefined : t('master.drivers.emptyHint')}
        emptyAction={
          writable && !filtered ? (
            <Button size="sm" variant="primary" icon={<UserPlusIcon className="size-3.5" aria-hidden />} onClick={() => setEditor({ driver: null })}>
              {t('master.drivers.create')}
            </Button>
          ) : undefined
        }
      />
      {editor && (
        <DriverEditor
          key={editor.driver?.id ?? 'new'}
          driver={editor.driver}
          defaultDepotId={depotFilter || topDepotId || ''}
          readOnly={!writable}
          skillSuggestions={skillSuggestions}
          onClose={() => setEditor(null)}
        />
      )}
    </PageContainer>
  );
}
