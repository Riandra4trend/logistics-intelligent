import { useMemo, useState } from 'react';
import { Building2Icon, EyeIcon, PencilIcon, PlusIcon, PowerIcon } from 'lucide-react';
import { useDeactivateDepot, useDepots } from '@/api/hooks/depots';
import type { Depot, Weekday } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { useI18n } from '@/i18n/I18nProvider';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { Button, IconButton } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { SearchInput, Switch } from '@/components/ui/form';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { useFormat } from '@/lib/useFormat';
import { ActiveBadge, ReadOnlyNote } from './components/forms';
import { summarizeOpeningHours } from './components/OpeningHoursEditor';
import { DepotEditor } from './depots/DepotEditor';

type EditorState = { depot: Depot | null } | null;

/** LG-FR-01: depots and hubs with opening hours, loading-dock capacity and wave templates. */
export default function DepotsPage() {
  const { t } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  // Contract roles table: PATCH /depots = admin, fleet_admin; POST / DELETE (create / deactivate) = admin only.
  const writable = canEdit('depotEdit');
  const canCreate = canEdit('depotLifecycle');
  const confirm = useConfirm();
  const q = useDepots();
  const deactivate = useDeactivateDepot();
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(true);
  const [editor, setEditor] = useState<EditorState>(null);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (q.data ?? []).filter(
      (d) =>
        (showInactive || d.is_active) &&
        (!needle || [d.code, d.name, d.address].some((v) => (v ?? '').toLowerCase().includes(needle))),
    );
  }, [q.data, search, showInactive]);

  const onDeactivate = async (d: Depot) => {
    const ok = await confirm({
      title: t('master.depots.deactivateTitle', { code: d.code }),
      message: t('master.depots.deactivateMessage'),
      tone: 'danger',
      confirmLabel: t('common.deactivate'),
    });
    if (!ok) return;
    deactivate.mutate(d.id, { onSuccess: () => toast.success(t('master.depots.deactivated', { code: d.code })) });
  };

  const dayShort = (d: Weekday) => t(`enum.weekdayShort.${d}`);

  const columns: Column<Depot>[] = [
    {
      key: 'code',
      header: t('master.depots.code'),
      sortValue: (d) => d.code,
      className: 'whitespace-nowrap',
      cell: (d) => <span className="font-medium text-slate-900">{d.code}</span>,
    },
    {
      key: 'name',
      header: t('master.depots.name'),
      sortValue: (d) => d.name,
      cell: (d) => (
        <div className="min-w-48">
          <p className="text-slate-900">{d.name}</p>
          {d.address && <p className="max-w-72 truncate text-xs text-slate-500" title={d.address}>{d.address}</p>}
        </div>
      ),
    },
    { key: 'kind', header: t('master.depots.kind'), sortValue: (d) => d.kind, cell: (d) => t(`enum.depotKind.${d.kind}`) },
    { key: 'tz', header: t('master.depots.timezone'), sortValue: (d) => d.timezone, className: 'whitespace-nowrap', cell: (d) => d.timezone },
    {
      key: 'hours',
      header: t('master.depots.sectionHours'),
      cell: (d) => {
        const text = summarizeOpeningHours(d.opening_hours ?? {}, dayShort, t('master.hours.closed'));
        return (
          <span className="num block max-w-64 truncate text-xs text-slate-700" title={text}>
            {text}
          </span>
        );
      },
    },
    {
      key: 'docks',
      header: t('master.depots.docks'),
      align: 'right',
      sortValue: (d) => d.loading_docks,
      cell: (d) => (
        <div className="whitespace-nowrap">
          <p>{f.number(d.loading_docks)}</p>
          <p className="text-xs text-slate-500">{t('master.depots.dockMinutesShort', { min: f.number(d.dock_minutes_per_vehicle) })}</p>
        </div>
      ),
    },
    {
      key: 'waves',
      header: t('master.depots.waves'),
      cell: (d) =>
        d.waves.length === 0 ? (
          <span className="text-xs text-slate-500">{t('master.depots.noWaves')}</span>
        ) : (
          <ul className="flex flex-wrap gap-1">
            {d.waves.map((w) => (
              <li
                key={`${w.name}-${w.start}`}
                className="num rounded border border-slate-200 bg-slate-50 px-1.5 text-2xs leading-5 whitespace-nowrap text-slate-700"
                title={t('master.waves.tooltip', { cutoff: w.cutoff, start: w.start })}
              >
                {w.name} {w.start}
              </li>
            ))}
          </ul>
        ),
    },
    { key: 'active', header: t('common.status'), sortValue: (d) => (d.is_active ? 0 : 1), cell: (d) => <ActiveBadge active={d.is_active} /> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      className: 'w-20',
      cell: (d) => (
        <div className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {writable ? (
            <>
              <IconButton size="sm" label={t('master.depots.editAria', { code: d.code })} icon={<PencilIcon className="size-3.5" />} onClick={() => setEditor({ depot: d })} />
              {canCreate && d.is_active && (
                <IconButton
                  size="sm"
                  label={t('master.depots.deactivateAria', { code: d.code })}
                  icon={<PowerIcon className="size-3.5 text-red-600" />}
                  onClick={() => void onDeactivate(d)}
                  disabled={deactivate.isPending}
                />
              )}
            </>
          ) : (
            <IconButton size="sm" label={t('master.viewDetails')} icon={<EyeIcon className="size-3.5" />} onClick={() => setEditor({ depot: d })} />
          )}
        </div>
      ),
    },
  ];

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.depots')}
        subtitle={t('master.depots.subtitle')}
        actions={
          writable ? (
            canCreate && (
              <Button variant="primary" icon={<PlusIcon className="size-4" aria-hidden />} onClick={() => setEditor({ depot: null })}>
                {t('master.depots.create')}
              </Button>
            )
          ) : (
            <ReadOnlyNote />
          )
        }
      />
      <Toolbar>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t('master.depots.searchPlaceholder')}
          aria-label={t('common.search')}
          clearLabel={t('common.clear')}
          className="w-full max-w-sm"
        />
        <Switch checked={showInactive} onChange={setShowInactive} label={t('master.showInactive')} size="sm" className="mb-1.5" />
      </Toolbar>
      <DataTable
        columns={columns}
        rows={q.data ? rows : undefined}
        rowKey={(d) => d.id}
        isLoading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        isFetching={q.isFetching}
        onRowClick={(d) => setEditor({ depot: d })}
        caption={t('nav.depots')}
        emptyTitle={(q.data ?? []).length === 0 ? t('master.depots.empty') : t('common.emptyFiltered')}
        emptyDescription={(q.data ?? []).length === 0 ? t('master.depots.emptyHint') : undefined}
        emptyAction={
          canCreate && (q.data ?? []).length === 0 ? (
            <Button size="sm" variant="primary" icon={<Building2Icon className="size-3.5" aria-hidden />} onClick={() => setEditor({ depot: null })}>
              {t('master.depots.create')}
            </Button>
          ) : undefined
        }
      />
      {editor && (
        <DepotEditor key={editor.depot?.id ?? 'new'} depot={editor.depot} readOnly={!writable} canDeactivate={canCreate} onClose={() => setEditor(null)} />
      )}
    </PageContainer>
  );
}
