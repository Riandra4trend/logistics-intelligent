import { useMemo, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, CircleCheckIcon } from 'lucide-react';
import { isApiRequestError } from '@/api/client';
import { useApproveReplenishmentPlan, useReplenishmentPlan } from '@/api/hooks/networkPlanning';
import { qk } from '@/api/keys';
import type { ReplenishmentPlanDetail } from '@/api/payloads';
import { usePermissions } from '@/auth/usePermissions';
import { JobProgress } from '@/components/JobProgress';
import { ReplenishmentStatusBadge } from '@/components/domain/statusBadges';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Card, PageContainer, PageHeader } from '@/components/ui/layout';
import { ProgressBar } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { useSearchParamState } from '@/lib/hooks';
import { REPLENISHMENT_STATUS_COLORS } from '@/lib/status';
import { useFormat } from '@/lib/useFormat';
import { CodeName } from './components/badges';
import { useSiteIndex, useUrlParams } from './components/hooks';
import { DockGantt } from './components/replenishment/DockGantt';
import { LinesTable } from './components/replenishment/LinesTable';
import { ExplanationCard, PlanMetrics, PlanParams, planIsRunning, planIsSolved } from './components/replenishment/PlanSummary';
import { sortTrips, tripColors } from './components/replenishment/tripModel';
import { TripsMap } from './components/replenishment/TripsMap';
import { TripsTable } from './components/replenishment/TripsTable';

const TABS = ['trips', 'docks', 'lines', 'unserved'] as const;
type Tab = (typeof TABS)[number];
type Unserved = ReplenishmentPlanDetail['unserved'][number];

/** LG-FR-90/92/95/104/114: one replenishment plan (polls while the optimizer runs). */
export default function ReplenishmentDetailPage() {
  const { planId } = useParams();
  const { t } = useI18n();
  const query = useReplenishmentPlan(planId);
  const plan = query.data;

  const back = (
    <Link to="/network/replenishment" className="inline-flex items-center gap-1 hover:text-slate-800 hover:underline">
      <ArrowLeftIcon className="size-3" aria-hidden />
      {t('nav.replenishment')}
    </Link>
  );

  if (!plan) {
    const notFound = isApiRequestError(query.error) && query.error.status === 404;
    return (
      <PageContainer>
        <PageHeader title={t('net.repl.detailTitleFallback')} breadcrumb={back} />
        <Card>
          {query.isError ? (
            notFound ? (
              <EmptyState
                title={t('net.repl.notFound')}
                description={t('net.repl.notFoundHint')}
                action={
                  <Link to="/network/replenishment" className="text-sm font-medium text-blue-700 hover:underline">
                    {t('net.repl.backToList')}
                  </Link>
                }
              />
            ) : (
              <ErrorState error={query.error} onRetry={() => void query.refetch()} />
            )
          ) : (
            <SkeletonBlock lines={6} />
          )}
        </Card>
      </PageContainer>
    );
  }
  return <PlanDetail plan={plan} back={back} />;
}

function PlanDetail({ plan, back }: { plan: ReplenishmentPlanDetail; back: ReactNode }) {
  const { t } = useI18n();
  const f = useFormat();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const approve = useApproveReplenishmentPlan();
  const { byId } = useSiteIndex();
  const [tab, setTab] = useSearchParamState<Tab>('tab', 'trips', TABS);
  const [params, update] = useUrlParams();
  const selectedTrip = params.get('trip');
  const selectTrip = (id: string | null) => update({ trip: id });

  const trips = useMemo(() => sortTrips(plan.trips), [plan.trips]);
  const colors = useMemo(() => tripColors(trips), [trips]);
  const selectedId = trips.some((tr) => tr.id === selectedTrip) ? selectedTrip : null;
  const running = planIsRunning(plan);
  const solved = planIsSolved(plan);
  const m = plan.metrics;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.network.replenishment.all });
  };

  const onApprove = async () => {
    const ok = await confirm({
      title: t('net.repl.approveTitle'),
      message: t('net.repl.approveMessage', { cases: f.number(m?.cases), destinations: f.number(m?.destinations) }),
      confirmLabel: t('net.repl.approveAction'),
    });
    if (!ok) return;
    approve.mutate(plan.id, { onSuccess: () => toast.success(t('net.repl.approvedToast')) });
  };

  const unservedColumns = useMemo<Column<Unserved>[]>(
    () => [
      {
        key: 'site',
        header: t('net.repl.colDestination'),
        cell: (u) => <CodeName code={u.site_code} name={byId.get(u.site_id)?.name} />,
        sortValue: (u) => u.site_code,
      },
      {
        key: 'reason',
        header: t('common.reason'),
        cell: (u) => <UnservedReason reason={u.reason} />,
        sortValue: (u) => u.reason,
      },
    ],
    [t, byId],
  );

  const title = `${t(`enum.replenishmentKind.${plan.kind}`)} · ${f.date(plan.plan_date)}`;

  return (
    <PageContainer>
      <PageHeader
        breadcrumb={back}
        title={
          <span className="inline-flex items-center gap-2">
            <span className="truncate">{title}</span>
            <ReplenishmentStatusBadge status={plan.status} />
          </span>
        }
        subtitle={t('net.repl.detailSubtitle', { date: f.date(plan.delivery_date) })}
        actions={
          editable &&
          plan.status === 'completed' && (
            <Button variant="primary" icon={<CircleCheckIcon className="size-4" />} loading={approve.isPending} onClick={() => void onApprove()}>
              {t('net.repl.approveAction')}
            </Button>
          )
        }
      />

      {running && (
        <Card>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-slate-900">{t('net.repl.runningTitle')}</p>
            {plan.job_id ? (
              <JobProgress jobId={plan.job_id} onDone={refresh} onFailed={refresh} />
            ) : (
              <ProgressBar
                value={plan.progress}
                color={REPLENISHMENT_STATUS_COLORS.running}
                label={t('net.repl.progressLabel', { pct: f.percent(plan.progress) })}
              />
            )}
            <p className="text-xs text-slate-500">{t('net.repl.runningHint')}</p>
          </div>
        </Card>
      )}
      {plan.status === 'failed' && (
        <Notice tone="danger" title={t('net.repl.failedTitle')}>
          {plan.error ?? t('net.repl.failedNoReason')}
        </Notice>
      )}
      {plan.status === 'approved' && (
        <Notice tone="success" title={t('net.repl.approvedTitle')}>
          {t('net.repl.approvedBy', { time: f.dateTime(plan.approved_at), by: plan.approved_by ?? t('common.unknown') })}
        </Notice>
      )}
      {plan.status === 'completed' && editable && <Notice tone="info">{t('net.repl.reviewHint')}</Notice>}

      <PlanMetrics plan={plan} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ExplanationCard plan={plan} />
        <PlanParams plan={plan} sitesById={byId} />
      </div>

      <div className="flex flex-col gap-3">
        <Tabs<Tab>
          idBase="repl"
          label={t('net.repl.tabsLabel')}
          value={tab}
          onChange={setTab}
          items={[
            { value: 'trips', label: t('net.repl.tabTrips'), count: trips.length },
            { value: 'docks', label: t('net.repl.tabDocks') },
            { value: 'lines', label: t('net.repl.tabLines') },
            { value: 'unserved', label: t('net.repl.tabUnserved'), count: plan.unserved.length },
          ]}
        />

        {tab === 'trips' && (
          <TabPanel idBase="repl" value="trips">
            {!plan.params.include_routing ? (
              <Notice tone="neutral">{t('net.repl.noRouting')}</Notice>
            ) : trips.length === 0 ? (
              <Card>
                <EmptyState compact title={running ? t('net.repl.tripsPending') : t('net.repl.tripsEmpty')} />
              </Card>
            ) : (
              <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <Card padded={false} bodyClassName="scrollbar-thin max-h-[560px] overflow-auto" title={t('net.repl.tripsTitle')} subtitle={t('net.repl.tripsSubtitle')}>
                  <TripsTable trips={trips} colors={colors} sitesById={byId} selectedId={selectedId} onSelect={selectTrip} />
                </Card>
                <Card padded={false} title={t('net.repl.mapTitle')} bodyClassName="h-[420px] 2xl:h-[560px]">
                  <TripsMap planId={plan.id} trips={trips} colors={colors} sitesById={byId} selectedId={selectedId} onSelect={selectTrip} />
                </Card>
              </div>
            )}
          </TabPanel>
        )}

        {tab === 'docks' && (
          <TabPanel idBase="repl" value="docks">
            {!plan.params.include_routing ? (
              <Notice tone="neutral">{t('net.repl.noRouting')}</Notice>
            ) : (
              <DockGantt trips={trips} colors={colors} sitesById={byId} selectedId={selectedId} onSelect={selectTrip} />
            )}
          </TabPanel>
        )}

        {tab === 'lines' && (
          <TabPanel idBase="repl" value="lines">
            {solved || plan.status === 'failed' ? (
              <LinesTable plan={plan} />
            ) : (
              <Card>
                <EmptyState compact title={t('net.repl.linesPending')} />
              </Card>
            )}
          </TabPanel>
        )}

        {tab === 'unserved' && (
          <TabPanel idBase="repl" value="unserved">
            <DataTable
              dense
              columns={unservedColumns}
              rows={plan.unserved}
              rowKey={(u) => u.site_id}
              caption={t('net.repl.tabUnserved')}
              emptyTitle={running ? t('net.repl.tripsPending') : t('net.repl.unservedEmpty')}
              initialSort={{ key: 'site', dir: 'asc' }}
            />
            {plan.unserved.length > 0 && <p className="mt-2 text-xs text-slate-500">{t('net.repl.unservedHint')}</p>}
          </TabPanel>
        )}
      </div>
    </PageContainer>
  );
}

/** Solver reason codes (e.g. penalty_tradeoff) are translated; server-written text is shown as-is. */
function UnservedReason({ reason }: { reason: string }) {
  const { tOr } = useI18n();
  return <span>{tOr(`enum.unassignedReason.${reason}`, reason)}</span>;
}
