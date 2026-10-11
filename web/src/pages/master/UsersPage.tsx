import { useEffect, useMemo, useState } from 'react';
import { EyeIcon, PencilIcon, PowerIcon, RotateCcwIcon, UserPlusIcon } from 'lucide-react';
import { useDeactivateUser, useUpdateUser, useUsers } from '@/api/hooks/auth';
import { useDrivers } from '@/api/hooks/master';
import type { Role, User } from '@/api/types';
import { useAuth } from '@/auth/AuthProvider';
import { usePermissions } from '@/auth/usePermissions';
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
import { useDepotLookup } from './components/fields';
import { ActiveBadge, ReadOnlyNote } from './components/forms';
import { ROLES } from './components/validation';
import { ALL_DEPOT_ROLES, UserDialog } from './users/UserDialog';

type DialogState = { user: User | null } | null;

const MAX_DEPOT_CODES = 3;

/** User accounts (admin RW, ops_manager R): roles, depot access, linked driver, language, active flag. */
export default function UsersPage() {
  const { t } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const writable = canEdit('users');
  const { user: me } = useAuth();
  const confirm = useConfirm();
  const { byId: depotById } = useDepotLookup();
  const drivers = useDrivers({});
  const driverById = useMemo(() => new Map((drivers.data ?? []).map((d) => [d.id, d])), [drivers.data]);

  const [role, setRole] = useSearchParamState<Role | ''>('role', '', ['', ...ROLES]);
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 300);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [dialog, setDialog] = useState<DialogState>(null);

  useEffect(() => setPage(1), [role, q]);

  const users = useUsers({ role: role || undefined, q: q || undefined, page, page_size: pageSize });
  const deactivate = useDeactivateUser();
  const reactivate = useUpdateUser();
  const filtered = !!role || !!q;

  const onDeactivate = async (u: User) => {
    const ok = await confirm({
      title: t('master.users.deactivateTitle', { name: u.name }),
      message: t('master.users.deactivateMessage', { email: u.email }),
      tone: 'danger',
      confirmLabel: t('common.deactivate'),
    });
    if (!ok) return;
    deactivate.mutate(u.id, { onSuccess: () => toast.success(t('master.users.deactivated', { email: u.email })) });
  };

  const onReactivate = (u: User) =>
    reactivate.mutate({ id: u.id, body: { is_active: true } }, { onSuccess: () => toast.success(t('master.users.reactivated', { email: u.email })) });

  const depotsText = (u: User) => {
    if (u.depot_ids.length === 0) {
      if (ALL_DEPOT_ROLES.includes(u.role)) return <span className="text-slate-600">{t('shell.allDepots')}</span>;
      // Staff roles without depots see no operational data; driver accounts work through their driver record.
      return u.role === 'driver' ? <span className="text-slate-500">{EMPTY}</span> : <span className="text-amber-800">{t('master.users.depotsNoneShort')}</span>;
    }
    const codes = u.depot_ids.map((id) => depotById.get(id)?.code ?? id.slice(0, 8));
    const shown = codes.slice(0, MAX_DEPOT_CODES).join(', ');
    return (
      <span title={codes.join(', ')}>
        {codes.length > MAX_DEPOT_CODES ? t('master.users.depotsMore', { list: shown, count: codes.length - MAX_DEPOT_CODES }) : shown}
      </span>
    );
  };

  const columns: Column<User>[] = [
    {
      key: 'name',
      header: t('common.name'),
      cell: (u) => (
        <div className="min-w-44">
          <p className="flex items-center gap-1.5 font-medium text-slate-900">
            <span className="truncate">{u.name}</span>
            {u.id === me?.id && <Badge tone="accent">{t('master.users.you')}</Badge>}
          </p>
          <p className="text-xs text-slate-500">{u.email}</p>
        </div>
      ),
    },
    { key: 'role', header: t('master.users.role'), cell: (u) => <Badge tone="neutral">{t(`enum.role.${u.role}`)}</Badge> },
    { key: 'depots', header: t('master.users.depots'), cell: (u) => <span className="text-xs">{depotsText(u)}</span> },
    {
      key: 'driver',
      header: t('common.driver'),
      className: 'whitespace-nowrap',
      cell: (u) => {
        if (!u.driver_id) return <span className="text-slate-500">{EMPTY}</span>;
        const d = driverById.get(u.driver_id);
        return d ? (
          <span>
            {d.name}
            {d.employee_code && <span className="ml-1 text-xs text-slate-500">{d.employee_code}</span>}
          </span>
        ) : (
          <span className="font-mono text-xs">{u.driver_id.slice(0, 8)}</span>
        );
      },
    },
    { key: 'locale', header: t('master.users.localeShort'), cell: (u) => <span className="text-xs font-medium">{u.locale.toUpperCase()}</span> },
    { key: 'status', header: t('common.status'), cell: (u) => <ActiveBadge active={u.is_active} /> },
    { key: 'created', header: t('common.createdAt'), className: 'whitespace-nowrap', cell: (u) => <span className="num text-xs">{f.dateTime(u.created_at)}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      className: 'w-20',
      cell: (u) => {
        const self = u.id === me?.id;
        return (
          <div className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            {writable ? (
              <>
                <IconButton size="sm" label={t('master.users.editAria', { name: u.name })} icon={<PencilIcon className="size-3.5" />} onClick={() => setDialog({ user: u })} />
                {u.is_active ? (
                  <IconButton
                    size="sm"
                    label={self ? t('master.users.cannotDeactivateSelf') : t('master.users.deactivateAria', { name: u.name })}
                    icon={<PowerIcon className={self ? 'size-3.5' : 'size-3.5 text-red-600'} />}
                    disabled={self || deactivate.isPending}
                    onClick={() => void onDeactivate(u)}
                  />
                ) : (
                  <IconButton
                    size="sm"
                    label={t('master.users.reactivateAria', { name: u.name })}
                    icon={<RotateCcwIcon className="size-3.5 text-green-700" />}
                    disabled={reactivate.isPending}
                    onClick={() => onReactivate(u)}
                  />
                )}
              </>
            ) : (
              <IconButton size="sm" label={t('master.viewDetails')} icon={<EyeIcon className="size-3.5" />} onClick={() => setDialog({ user: u })} />
            )}
          </div>
        );
      },
    },
  ];

  const data = users.data;

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.users')}
        subtitle={t('master.users.subtitle')}
        actions={
          writable ? (
            <Button variant="primary" icon={<UserPlusIcon className="size-4" aria-hidden />} onClick={() => setDialog({ user: null })}>
              {t('master.users.create')}
            </Button>
          ) : (
            <ReadOnlyNote />
          )
        }
      />
      <Toolbar>
        <Field label={t('master.users.role')} className="w-48">
          <Select
            value={role}
            onChange={(e) => setRole(e.target.value as Role | '')}
            placeholder={t('master.users.allRoles')}
            options={ROLES.map((r) => ({ value: r, label: t(`enum.role.${r}`) }))}
          />
        </Field>
        <Field label={t('common.search')} className="w-full max-w-xs">
          <SearchInput value={search} onChange={setSearch} placeholder={t('master.users.searchPlaceholder')} clearLabel={t('common.clear')} />
        </Field>
        {data && (
          <p className="num mb-1.5 ml-auto text-xs text-slate-500" aria-live="polite">
            {t('master.users.count', { count: data.total })}
          </p>
        )}
      </Toolbar>
      <p className="text-xs text-slate-500">{t('master.users.depotNote')}</p>
      <DataTable
        columns={columns}
        rows={data?.items}
        rowKey={(u) => u.id}
        isLoading={users.isPending}
        error={users.error}
        onRetry={() => void users.refetch()}
        isFetching={users.isFetching}
        onRowClick={(u) => setDialog({ user: u })}
        rowClassName={(u) => (u.is_active ? undefined : 'text-slate-500')}
        caption={t('nav.users')}
        dense
        emptyTitle={filtered ? t('common.emptyFiltered') : t('master.users.empty')}
        pagination={
          data
            ? {
                page,
                pageSize,
                total: data.total,
                onPageChange: setPage,
                onPageSizeChange: (size) => {
                  setPageSize(size);
                  setPage(1);
                },
              }
            : undefined
        }
      />
      {dialog && (
        <UserDialog key={dialog.user?.id ?? 'new'} user={dialog.user} readOnly={!writable} currentUserId={me?.id ?? null} onClose={() => setDialog(null)} />
      )}
    </PageContainer>
  );
}
