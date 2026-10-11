import { useMemo, useState } from 'react';
import { EyeIcon, PencilIcon, PlusIcon, PowerIcon, TruckIcon } from 'lucide-react';
import { useDeleteVehicle, useVehicles } from '@/api/hooks/master';
import { useSites } from '@/api/hooks/networkCore';
import type { Vehicle, VehicleType } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, SearchInput, Select } from '@/components/ui/form';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { useDebouncedValue, useSearchParamState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { EMPTY } from '@/lib/format';
import { DepotSelect, useDepotLookup } from './components/fields';
import { ReadOnlyNote } from './components/forms';
import { VEHICLE_RECORD_STATUSES, VEHICLE_TYPES } from './components/validation';
import { VehicleEditor } from './vehicles/VehicleEditor';

const STATUS_TONE: Record<Vehicle['status'], BadgeTone> = { active: 'success', maintenance: 'warning', inactive: 'neutral' };

function VehicleRecordStatusBadge({ status }: { status: Vehicle['status'] }) {
  const { t } = useI18n();
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{t(`enum.vehicleRecordStatus.${status}`)}</Badge>;
}

type EditorState = { vehicle: Vehicle | null } | null;

/** LG-FR-02: vehicles with capacities, costs, restrictions (toll, odd-even plate) and compartments. */
export default function VehiclesPage() {
  const { t } = useI18n();
  const f = useFormat();
  const { can, canEdit } = usePermissions();
  const writable = canEdit('masterData');
  const confirm = useConfirm();
  const { depotId: topDepotId } = useDepot();
  const { byId: depotById } = useDepotLookup();

  const [depotFilter, setDepotFilter] = useSearchParamState('depot', topDepotId ?? '');
  const [typeFilter, setTypeFilter] = useSearchParamState<VehicleType | ''>('type', '', ['', ...VEHICLE_TYPES]);
  const [statusFilter, setStatusFilter] = useSearchParamState<Vehicle['status'] | ''>('status', '', ['', ...VEHICLE_RECORD_STATUSES]);
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 300);
  const [editor, setEditor] = useState<EditorState>(null);

  const vehicles = useVehicles({
    depot_id: depotFilter || undefined,
    type: typeFilter || undefined,
    status: statusFilter || undefined,
    q: q || undefined,
  });
  const sites = useSites({}, can('network'));
  const siteById = useMemo(() => new Map((sites.data ?? []).map((s) => [s.id, s])), [sites.data]);
  const remove = useDeleteVehicle();
  const filtered = !!(typeFilter || statusFilter || q);

  const onDeactivate = async (v: Vehicle) => {
    const ok = await confirm({
      title: t('master.vehicles.deactivateTitle', { plate: v.plate_number }),
      message: t('master.vehicles.deactivateMessage'),
      tone: 'danger',
      confirmLabel: t('common.deactivate'),
    });
    if (!ok) return;
    remove.mutate(v.id, { onSuccess: () => toast.success(t('master.vehicles.deactivated', { plate: v.plate_number })) });
  };

  const columns: Column<Vehicle>[] = [
    {
      key: 'plate',
      header: t('master.vehicles.plate'),
      sortValue: (v) => v.plate_number,
      className: 'whitespace-nowrap',
      cell: (v) => (
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-slate-900">{v.plate_number}</span>
          {v.plate_parity && (
            <Badge tone="neutral" title={t('master.vehicles.parity')}>
              {t(`enum.plateParity.${v.plate_parity}`)}
            </Badge>
          )}
        </div>
      ),
    },
    ...(!depotFilter
      ? [
          {
            key: 'depot',
            header: t('common.depot'),
            sortValue: (v: Vehicle) => depotById.get(v.depot_id)?.code ?? v.depot_id,
            cell: (v: Vehicle) => depotById.get(v.depot_id)?.code ?? EMPTY,
          } satisfies Column<Vehicle>,
        ]
      : []),
    { key: 'type', header: t('master.vehicles.type'), sortValue: (v) => v.type, cell: (v) => t(`enum.vehicleType.${v.type}`) },
    { key: 'kg', header: t('master.vehicles.colKg'), align: 'right', sortValue: (v) => v.capacity_kg, cell: (v) => f.weight(v.capacity_kg) },
    { key: 'm3', header: t('master.vehicles.colM3'), align: 'right', sortValue: (v) => v.capacity_m3, cell: (v) => f.volume(v.capacity_m3) },
    {
      key: 'parcels',
      header: t('master.vehicles.colParcels'),
      align: 'right',
      sortValue: (v) => v.capacity_parcels,
      cell: (v) => t('master.vehicles.parcelsValue', { n: f.number(v.capacity_parcels) }),
    },
    { key: 'km', header: t('master.vehicles.colCostKm'), align: 'right', sortValue: (v) => v.cost_per_km, cell: (v) => f.money(v.cost_per_km) },
    { key: 'hour', header: t('master.vehicles.colCostHour'), align: 'right', sortValue: (v) => v.cost_per_hour, cell: (v) => f.money(v.cost_per_hour) },
    { key: 'fixed', header: t('master.vehicles.colFixed'), align: 'right', sortValue: (v) => v.fixed_cost, cell: (v) => f.money(v.fixed_cost) },
    {
      key: 'toll',
      header: t('master.vehicles.colToll'),
      sortValue: (v) => (v.toll_allowed ? 0 : 1),
      cell: (v) => (v.toll_allowed ? t('common.yes') : t('common.no')),
    },
    {
      key: 'compartments',
      header: t('master.vehicles.colCompartments'),
      cell: (v) =>
        v.compartments.length === 0 ? (
          <span className="text-slate-500">{EMPTY}</span>
        ) : (
          <ul className="flex flex-col gap-0.5 text-xs whitespace-nowrap">
            {v.compartments.map((c, i) => (
              <li key={i} className="num">
                {t(`enum.tempZone.${c.zone}`)} · {f.weight(c.capacity_kg)} · {f.volume(c.capacity_m3)}
              </li>
            ))}
          </ul>
        ),
    },
    { key: 'status', header: t('common.status'), sortValue: (v) => v.status, cell: (v) => <VehicleRecordStatusBadge status={v.status} /> },
    {
      key: 'gps',
      header: t('master.vehicles.colGps'),
      sortValue: (v) => v.gps_device_id,
      cell: (v) => (v.gps_device_id ? <span className="font-mono text-xs">{v.gps_device_id}</span> : <span className="text-slate-500">{EMPTY}</span>),
    },
    {
      key: 'site',
      header: t('master.vehicles.homeSite'),
      cell: (v) => {
        if (!v.home_site_id) return <span className="text-slate-500">{EMPTY}</span>;
        const site = siteById.get(v.home_site_id);
        return site ? <span title={site.name}>{site.code}</span> : <span className="font-mono text-xs" title={v.home_site_id}>{v.home_site_id.slice(0, 8)}</span>;
      },
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      className: 'w-20',
      cell: (v) => (
        <div className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {writable ? (
            <>
              <IconButton size="sm" label={t('master.vehicles.editAria', { plate: v.plate_number })} icon={<PencilIcon className="size-3.5" />} onClick={() => setEditor({ vehicle: v })} />
              {v.status !== 'inactive' && (
                <IconButton
                  size="sm"
                  label={t('master.vehicles.deactivateAria', { plate: v.plate_number })}
                  icon={<PowerIcon className="size-3.5 text-red-600" />}
                  disabled={remove.isPending}
                  onClick={() => void onDeactivate(v)}
                />
              )}
            </>
          ) : (
            <IconButton size="sm" label={t('master.viewDetails')} icon={<EyeIcon className="size-3.5" />} onClick={() => setEditor({ vehicle: v })} />
          )}
        </div>
      ),
    },
  ];

  const count = vehicles.data?.length;

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.vehicles')}
        subtitle={t('master.vehicles.subtitle')}
        actions={
          writable ? (
            <Button variant="primary" icon={<PlusIcon className="size-4" aria-hidden />} onClick={() => setEditor({ vehicle: null })}>
              {t('master.vehicles.create')}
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
        <Field label={t('master.vehicles.type')} className="w-40">
          <Select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as VehicleType | '')}
            placeholder={t('master.allTypes')}
            options={VEHICLE_TYPES.map((vt) => ({ value: vt, label: t(`enum.vehicleType.${vt}`) }))}
          />
        </Field>
        <Field label={t('common.status')} className="w-40">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as Vehicle['status'] | '')}
            placeholder={t('master.allStatuses')}
            options={VEHICLE_RECORD_STATUSES.map((st) => ({ value: st, label: t(`enum.vehicleRecordStatus.${st}`) }))}
          />
        </Field>
        <Field label={t('common.search')} className="w-full max-w-xs">
          <SearchInput value={search} onChange={setSearch} placeholder={t('master.vehicles.searchPlaceholder')} clearLabel={t('common.clear')} />
        </Field>
        {count !== undefined && (
          <p className="num mb-1.5 ml-auto text-xs text-slate-500" aria-live="polite">
            {t('master.vehicles.count', { count })}
          </p>
        )}
      </Toolbar>
      <DataTable
        columns={columns}
        rows={vehicles.data}
        rowKey={(v) => v.id}
        isLoading={vehicles.isPending}
        error={vehicles.error}
        onRetry={() => void vehicles.refetch()}
        isFetching={vehicles.isFetching}
        onRowClick={(v) => setEditor({ vehicle: v })}
        caption={t('nav.vehicles')}
        dense
        emptyTitle={filtered ? t('common.emptyFiltered') : t('master.vehicles.empty')}
        emptyDescription={filtered ? undefined : t('master.vehicles.emptyHint')}
        emptyAction={
          writable && !filtered ? (
            <Button size="sm" variant="primary" icon={<TruckIcon className="size-3.5" aria-hidden />} onClick={() => setEditor({ vehicle: null })}>
              {t('master.vehicles.create')}
            </Button>
          ) : undefined
        }
      />
      {editor && (
        <VehicleEditor
          key={editor.vehicle?.id ?? 'new'}
          vehicle={editor.vehicle}
          defaultDepotId={depotFilter || topDepotId || ''}
          readOnly={!writable}
          onClose={() => setEditor(null)}
        />
      )}
    </PageContainer>
  );
}
