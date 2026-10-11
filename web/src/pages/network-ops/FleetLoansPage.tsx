import { useMemo, useState } from 'react';
import { CheckIcon, CornerDownLeftIcon, PlusIcon, XIcon } from 'lucide-react';
import { useVehicles } from '@/api/hooks/master';
import { useDecideFleetLoan, useFleetLoans } from '@/api/hooks/networkPlanning';
import type { FleetLoan, Vehicle } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { FleetLoanStatusBadge } from '@/components/domain/statusBadges';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { SearchInput, Segmented } from '@/components/ui/form';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useSearchParamState } from '@/lib/hooks';
import { diffDays, todayInTz } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { RequestLoanDialog } from './components/fleet/RequestLoanDialog';
import { SiteLabel, siteCode, useSiteIndex } from './components/sites';
import { ReadOnlyBadge, SectionHeader } from './components/ui';

const FILTERS = ['all', 'requested', 'approved', 'rejected', 'returned'] as const;
type Filter = (typeof FILTERS)[number];
type Action = 'approve' | 'reject' | 'return';

/** LG-FR-83: shared fleet pool, vehicles lent from their home site to another site with approval. */
export default function FleetLoansPage() {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  // Contract roles table: approve / reject = admin, ops_manager; request and return = admin, ops_manager, fleet_admin.
  const canDecide = canEdit('fleetLoanDecide');
  const canRequest = canEdit('fleetLoanRequest');
  const canReturn = canRequest;
  const confirm = useConfirm();
  const loans = useFleetLoans();
  const vehicles = useVehicles({});
  const index = useSiteIndex();
  const decide = useDecideFleetLoan();
  const [filter, setFilter] = useSearchParamState<Filter>('status', 'all', FILTERS);
  const [search, setSearch] = useState('');
  const [requestOpen, setRequestOpen] = useState(false);

  const vehicleById = useMemo(() => new Map((vehicles.data ?? []).map((v) => [v.id, v])), [vehicles.data]);
  const counts = useMemo(() => {
    const c = new Map<FleetLoan['status'], number>();
    for (const l of loans.data ?? []) c.set(l.status, (c.get(l.status) ?? 0) + 1);
    return c;
  }, [loans.data]);

  const term = search.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!loans.data) return undefined;
    return loans.data.filter((l) => {
      if (filter !== 'all' && l.status !== filter) return false;
      if (!term) return true;
      const hay = [l.vehicle_plate, siteCode(index, l.from_site_id), siteCode(index, l.to_site_id), l.reason ?? '', l.requested_by ?? '']
        .join(' ')
        .toLowerCase();
      return hay.includes(term);
    });
  }, [loans.data, filter, term, index]);

  const run = (loan: FleetLoan, action: Action) =>
    decide.mutate(
      { id: loan.id, action },
      {
        onSuccess: (next) =>
          toast.success(
            t(action === 'approve' ? 'netops.fl.approvedToast' : action === 'reject' ? 'netops.fl.rejectedToast' : 'netops.fl.returnedToast', {
              plate: next.vehicle_plate,
            }),
          ),
      },
    );

  const onReject = async (loan: FleetLoan) => {
    const ok = await confirm({
      title: t('netops.fl.rejectTitle', { plate: loan.vehicle_plate }),
      message: t('netops.fl.rejectMessage', { site: siteCode(index, loan.to_site_id) }),
      tone: 'danger',
      confirmLabel: t('netops.fl.reject'),
    });
    if (ok) run(loan, 'reject');
  };

  const onReturn = async (loan: FleetLoan) => {
    const ok = await confirm({
      title: t('netops.fl.returnTitle', { plate: loan.vehicle_plate }),
      message: t('netops.fl.returnMessage', { site: siteCode(index, loan.from_site_id) }),
      confirmLabel: t('netops.fl.markReturned'),
    });
    if (ok) run(loan, 'return');
  };

  const today = todayInTz();
  const columns: Column<FleetLoan>[] = [
    {
      key: 'vehicle',
      header: t('netops.fl.vehicle'),
      cell: (l) => <VehicleCell plate={l.vehicle_plate} vehicle={vehicleById.get(l.vehicle_id)} />,
      sortValue: (l) => l.vehicle_plate,
    },
    {
      key: 'from',
      header: t('netops.fl.fromSite'),
      cell: (l) => <SiteLabel id={l.from_site_id} index={index} />,
      sortValue: (l) => siteCode(index, l.from_site_id),
    },
    {
      key: 'to',
      header: t('netops.fl.toSite'),
      cell: (l) => <SiteLabel id={l.to_site_id} index={index} />,
      sortValue: (l) => siteCode(index, l.to_site_id),
    },
    {
      key: 'period',
      header: t('netops.fl.period'),
      cell: (l) => (
        <span className="flex flex-col whitespace-nowrap">
          <span className="num">{`${f.date(l.start_date)} – ${f.date(l.end_date)}`}</span>
          <span className="text-xs text-slate-500">{t('netops.fl.durationDays', { count: f.number(diffDays(l.start_date, l.end_date) + 1) })}</span>
        </span>
      ),
      sortValue: (l) => l.start_date,
    },
    {
      key: 'status',
      header: t('common.status'),
      cell: (l) => (
        <span className="inline-flex flex-wrap items-center gap-1">
          <FleetLoanStatusBadge status={l.status} />
          {l.status === 'approved' && l.start_date <= today && today <= l.end_date && <Badge tone="accent">{t('netops.fl.ongoing')}</Badge>}
          {l.status === 'approved' && l.end_date < today && <Badge tone="warning">{t('netops.fl.overdue')}</Badge>}
        </span>
      ),
      sortValue: (l) => tOr(`enum.fleetLoanStatus.${l.status}`, l.status),
    },
    { key: 'reason', header: t('common.reason'), cell: (l) => (l.reason ? <span className="text-slate-700">{l.reason}</span> : <span className="text-slate-500">{EMPTY}</span>) },
    {
      key: 'people',
      header: t('netops.fl.requestedBy'),
      cell: (l) => (
        <span className="flex min-w-0 flex-col text-xs">
          <span className="truncate text-slate-800">{l.requested_by ?? EMPTY}</span>
          {l.decided_by && <span className="truncate text-slate-500">{t('netops.fl.decidedBy', { who: l.decided_by })}</span>}
        </span>
      ),
    },
    {
      key: 'created',
      header: t('common.createdAt'),
      cell: (l) => <span className="num whitespace-nowrap">{f.dateTime(l.created_at)}</span>,
      sortValue: (l) => l.created_at,
    },
    ...(canDecide || canReturn
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">{t('common.actions')}</span>,
            align: 'right' as const,
            cell: (l: FleetLoan) => (
              <LoanActions
                loan={l}
                canDecide={canDecide}
                canReturn={canReturn}
                busy={decide.isPending && decide.variables?.id === l.id}
                pendingAction={decide.variables?.action}
                onApprove={() => run(l, 'approve')}
                onReject={() => void onReject(l)}
                onReturn={() => void onReturn(l)}
              />
            ),
          },
        ]
      : []),
  ];

  const filtered = filter !== 'all' || !!term;
  return (
    <PageContainer>
      <PageHeader
        title={t('nav.fleetLoans')}
        subtitle={t('netops.fl.subtitle')}
        actions={
          <>
            {!canRequest && <ReadOnlyBadge />}
            {canRequest && (
              <Button variant="primary" icon={<PlusIcon className="size-4" aria-hidden />} onClick={() => setRequestOpen(true)}>
                {t('netops.fl.request')}
              </Button>
            )}
          </>
        }
      />
      <Toolbar>
        <Segmented
          label={t('common.status')}
          value={filter}
          onChange={setFilter}
          options={FILTERS.map((s) => ({
            value: s,
            label:
              s === 'all'
                ? `${t('common.all')} (${f.number(loans.data?.length ?? 0)})`
                : `${tOr(`enum.fleetLoanStatus.${s}`, s)} (${f.number(counts.get(s) ?? 0)})`,
          }))}
        />
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t('netops.fl.searchPlaceholder')}
          aria-label={t('netops.fl.searchPlaceholder')}
          clearLabel={t('common.clear')}
          className="w-72"
        />
      </Toolbar>
      <section className="flex flex-col gap-2" aria-labelledby="netops-fleet-loans">
        <SectionHeader
          id="netops-fleet-loans"
          title={t('netops.fl.listTitle')}
          subtitle={!canDecide && canRequest ? t('netops.fl.requestOnlyHint') : undefined}
        />
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(l) => l.id}
          isLoading={loans.isPending}
          isFetching={loans.isFetching}
          error={loans.error}
          onRetry={() => void loans.refetch()}
          caption={t('netops.fl.listTitle')}
          emptyTitle={filtered ? t('common.emptyFiltered') : t('netops.fl.empty')}
          emptyDescription={filtered ? undefined : canRequest ? t('netops.fl.emptyHint') : undefined}
        />
      </section>
      {canRequest && (
        <RequestLoanDialog
          open={requestOpen}
          onClose={() => setRequestOpen(false)}
          vehicles={vehicles.data ?? []}
          vehiclesPending={vehicles.isPending}
          index={index}
        />
      )}
    </PageContainer>
  );
}

function VehicleCell({ plate, vehicle }: { plate: string; vehicle: Vehicle | undefined }) {
  const { tOr } = useI18n();
  return (
    <span className="flex min-w-0 flex-col">
      <span className="font-medium whitespace-nowrap text-slate-900">{plate || EMPTY}</span>
      {vehicle && <span className="text-xs text-slate-500">{tOr(`enum.vehicleType.${vehicle.type}`, vehicle.type)}</span>}
    </span>
  );
}

function LoanActions({
  loan,
  canDecide,
  canReturn,
  busy,
  pendingAction,
  onApprove,
  onReject,
  onReturn,
}: {
  loan: FleetLoan;
  canDecide: boolean;
  canReturn: boolean;
  busy: boolean;
  pendingAction: Action | undefined;
  onApprove: () => void;
  onReject: () => void;
  onReturn: () => void;
}) {
  const { t } = useI18n();
  if (loan.status === 'requested' && canDecide) {
    return (
      <span className="inline-flex items-center justify-end gap-1">
        <Button
          size="xs"
          variant="secondary"
          icon={<CheckIcon className="size-3.5" aria-hidden />}
          loading={busy && pendingAction === 'approve'}
          disabled={busy}
          onClick={onApprove}
          aria-label={t('netops.fl.approveAria', { plate: loan.vehicle_plate })}
        >
          {t('netops.fl.approve')}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          icon={<XIcon className="size-3.5" aria-hidden />}
          loading={busy && pendingAction === 'reject'}
          disabled={busy}
          onClick={onReject}
          aria-label={t('netops.fl.rejectAria', { plate: loan.vehicle_plate })}
        >
          {t('netops.fl.reject')}
        </Button>
      </span>
    );
  }
  if (loan.status === 'approved' && canReturn) {
    return (
      <Button
        size="xs"
        variant="secondary"
        icon={<CornerDownLeftIcon className="size-3.5" aria-hidden />}
        loading={busy && pendingAction === 'return'}
        disabled={busy}
        onClick={onReturn}
        aria-label={t('netops.fl.returnAria', { plate: loan.vehicle_plate })}
      >
        {t('netops.fl.markReturned')}
      </Button>
    );
  }
  return null;
}
