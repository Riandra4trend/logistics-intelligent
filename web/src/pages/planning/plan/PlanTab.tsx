// "Rencana wave" tab (LG-FR-20/21/22/24/25/26): pick a wave, plan it (PlanParams dialog → POST /plans),
// follow the solver, review metrics, edit the draft on the board (drag & drop, locks), re-optimise the
// unlocked rest, publish or discard; unassigned orders drawer and map preview.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  CalendarPlusIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  PackageXIcon,
  PlayIcon,
  RefreshCwIcon,
  RouteIcon,
  SendIcon,
  Trash2Icon,
  WavesIcon,
} from 'lucide-react';
import { isPlanActive, useDiscardPlan, usePlan, usePlans, usePublishPlan, useWaves } from '@/api/hooks/planning';
import { useShifts } from '@/api/hooks/master';
import { qk } from '@/api/keys';
import type { Plan, Wave } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { usePrevious } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, Skeleton, SkeletonBlock } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import type { BoardChange } from '../board/Board';
import { BoardWorkspace } from '../board/BoardWorkspace';
import { SplitToggle, useSplitView } from '../board/SplitToggle';
import { normalizeRoutes, orderStopCount } from '../logic/stops';
import { pickDefaultPlanId, pickDefaultWave, plansOfWave, shiftsOnDuty, sortWaves } from '../logic/waves';
import type { PlanningUrlState } from '../urlState';
import { CreateWaveDialog } from './CreateWaveDialog';
import { DriversOnShift } from './DriversOnShift';
import { PlanHeader, PlanProgress } from './PlanHeader';
import { PlanMetricsBar } from './PlanMetricsBar';
import { PlanWaveDialog } from './PlanWaveDialog';
import { ReoptimizePlanDialog } from './ReoptimizePlanDialog';
import { UnassignedDrawer } from './UnassignedDrawer';
import { WaveBar } from './WaveBar';

const MAX_WARNINGS_COLLAPSED = 3;

function WarningsNotice({ warnings }: { warnings: string[] }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (warnings.length === 0) return null;
  const shown = expanded ? warnings : warnings.slice(0, MAX_WARNINGS_COLLAPSED);
  return (
    <Notice
      tone="warning"
      title={t('plan.warnings.title', { count: warnings.length })}
      action={
        warnings.length > MAX_WARNINGS_COLLAPSED ? (
          <Button size="xs" variant="link" onClick={() => setExpanded((v) => !v)}>
            {expanded ? t('common.showLess') : t('plan.warnings.showAll', { count: warnings.length })}
          </Button>
        ) : undefined
      }
    >
      <ul className="list-disc pl-4">
        {shown.map((w, i) => (
          <li key={`${i}-${w}`}>{w}</li>
        ))}
      </ul>
    </Notice>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex min-h-[360px] flex-1 gap-2.5 overflow-hidden p-3" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex w-[17.5rem] shrink-0 flex-col gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
          <Skeleton className="h-1.5 w-full" />
          {[0, 1, 2].map((j) => (
            <Skeleton key={j} className="h-16 w-full" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function PlanTab({ url, focusRouteId, onOpenLive }: { url: PlanningUrlState; focusRouteId: string | null; onOpenLive: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { canEdit, can } = usePermissions();
  const { depotId, depot, date } = useDepot();
  const editAllowed = canEdit('planning');

  const wavesQ = useWaves(depotId ?? undefined, date);
  const plansQ = usePlans(depotId ?? undefined, date);
  const shiftsQ = useShifts({ depot_id: depotId ?? undefined, date }, !!depotId);

  const waves = useMemo(() => sortWaves(wavesQ.data), [wavesQ.data]);
  // Wave and plan come from the URL when they belong to this depot / date, else the defaults.
  const urlWave = waves.find((w) => w.id === url.waveId) ?? null;
  const defaultWave = urlWave ?? pickDefaultWave(waves);
  const planId = url.planId || pickDefaultPlanId(defaultWave, plansOfWave(plansQ.data, defaultWave?.id));
  const planQ = usePlan(planId);
  // A plan named by the URL but made for another depot / date (the top-bar date changed) is dropped.
  const foreignPlan = !!url.planId && !!planQ.data && (planQ.data.depot_id !== depotId || planQ.data.date !== date);
  const plan: Plan | undefined = planId && !foreignPlan ? planQ.data : undefined;
  // ?plan= without ?wave= (reload, route link): the plan's own wave is the selected one.
  const wave: Wave | null = urlWave ?? (url.planId && plan?.wave_id ? (waves.find((w) => w.id === plan.wave_id) ?? null) : null) ?? defaultWave;
  const wavePlans = useMemo(() => plansOfWave(plansQ.data, wave?.id), [plansQ.data, wave?.id]);
  const drivers = useMemo(() => shiftsOnDuty(shiftsQ.data), [shiftsQ.data]);
  const routes = useMemo(() => normalizeRoutes(plan?.routes), [plan?.routes]);

  useEffect(() => {
    if (foreignPlan) url.update({ plan: null, wave: null, route: null });
  }, [foreignPlan, url]);

  const [dialog, setDialog] = useState<'plan' | 'reopt' | 'wave' | null>(null);
  const [unassignedOpen, setUnassignedOpen] = useState(false);
  const [showMap, setShowMap] = useSplitView();
  const publish = usePublishPlan();
  const discard = useDiscardPlan();

  // Tell the dispatcher when the plan they are watching finishes.
  const watched = plan ? `${plan.id}|${plan.status}` : null;
  const previous = usePrevious(watched);
  useEffect(() => {
    if (!plan || !previous || previous === watched) return;
    const [prevId, prevStatus] = previous.split('|');
    if (prevId !== plan.id || (prevStatus !== 'queued' && prevStatus !== 'running')) return;
    if (plan.status === 'completed') {
      toast.success(t('plan.progress.done', { routes: plan.routes.length, unassigned: plan.unassigned.length }));
    } else if (plan.status === 'failed') {
      toast.error(t('plan.progress.failedToast'), { description: plan.error ?? undefined });
    }
  }, [watched]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectWave = useCallback((id: string) => url.update({ wave: id, plan: null, route: null }), [url]);
  const selectPlan = useCallback((id: string) => url.update({ plan: id, route: null }), [url]);
  const onPlanCreated = useCallback(
    (p: Plan) => {
      setDialog(null);
      url.update({ wave: p.wave_id ?? wave?.id ?? null, plan: p.id, route: null });
    },
    [url, wave?.id],
  );
  const onWaveCreated = useCallback(
    (w: Wave) => {
      setDialog(null);
      url.update({ wave: w.id, plan: null, route: null });
    },
    [url],
  );

  // Moves change the plan's server-side metrics: refetch the plan (routes are already patched).
  const onBoardChanged = useCallback(
    (kind: BoardChange) => {
      if (kind === 'move' && plan) void qc.invalidateQueries({ queryKey: qk.plans.detail(plan.id), exact: true });
    },
    [qc, plan],
  );
  const onFocusHandled = useCallback(() => url.update({ route: null }), [url]);

  const onPublish = async () => {
    if (!plan) return;
    const nonEmpty = routes.filter((r) => orderStopCount(r) > 0).length;
    const ok = await confirm({
      title: t('plan.publish.confirmTitle'),
      message: (
        <div className="flex flex-col gap-2">
          <p>{t('plan.publish.confirmMessage', { routes: nonEmpty })}</p>
          {plan.unassigned.length > 0 && <p className="text-amber-800">{t('plan.publish.confirmUnassigned', { count: plan.unassigned.length })}</p>}
        </div>
      ),
      confirmLabel: t('plan.publish.confirm'),
    });
    if (!ok) return;
    publish.mutate(plan.id, {
      onSuccess: (p) =>
        toast.success(t('plan.publish.done', { routes: p.routes.length }), { action: { label: t('plan.publish.openLive'), onClick: onOpenLive } }),
    });
  };

  const onDiscard = async () => {
    if (!plan) return;
    const active = isPlanActive(plan);
    const ok = await confirm({
      title: active ? t('plan.discard.cancelTitle') : t('plan.discard.confirmTitle'),
      message: active ? t('plan.discard.cancelMessage') : t('plan.discard.confirmMessage'),
      tone: 'danger',
      confirmLabel: active ? t('plan.discard.cancelConfirm') : t('plan.discard.confirm'),
    });
    if (!ok) return;
    discard.mutate(plan.id, { onSuccess: () => toast.success(active ? t('plan.discard.cancelled') : t('plan.discard.done')) });
  };

  // ---- waves: loading / error / none ------------------------------------------------------------
  if (wavesQ.isPending) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 gap-2 border-b border-slate-200 bg-white px-4 py-2.5" role="status" aria-label={t('common.loading')}>
          <Skeleton className="h-12 w-44" />
          <Skeleton className="h-12 w-44" />
          <Skeleton className="h-12 w-44" />
        </div>
        <BoardSkeleton />
      </div>
    );
  }
  if (wavesQ.isError && !wavesQ.data) {
    return <ErrorState error={wavesQ.error} onRetry={() => void wavesQ.refetch()} />;
  }
  if (!wave) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-6">
        <EmptyState
          icon={<WavesIcon className="size-8" aria-hidden />}
          title={t('plan.empty.noWavesTitle')}
          description={t('plan.empty.noWavesBody', { date: f.date(date, 'long') })}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {editAllowed && (
                <Button variant="primary" icon={<CalendarPlusIcon className="size-4" aria-hidden />} onClick={() => setDialog('wave')}>
                  {t('plan.wave.createTitle')}
                </Button>
              )}
              {can('masterData') && (
                <Link to="/master/depots" className="text-sm font-medium text-blue-700 hover:underline">
                  {t('plan.empty.waveTemplates')}
                </Link>
              )}
            </div>
          }
        />
        <CreateWaveDialog open={dialog === 'wave'} onClose={() => setDialog(null)} onCreated={onWaveCreated} />
      </div>
    );
  }

  // ---- plan state ---------------------------------------------------------------------------------
  const active = !!plan && isPlanActive(plan);
  const isDraft = plan?.status === 'completed';
  const usable = !!plan && plan.status !== 'failed' && plan.status !== 'discarded';
  const plansLoading = !planId && plansQ.isPending;
  const planLoading = !!planId && (planQ.isPending || foreignPlan);
  const waveClosed = wave.status === 'closed';
  const planDisabledReason = active
    ? t('plan.wave.busy')
    : waveClosed
      ? t('plan.wave.closed')
      : wave.orders_count === 0
        ? t('plan.wave.noOrders')
        : null;
  const planButton = editAllowed ? (
    <Button
      size="sm"
      variant={usable ? 'secondary' : 'primary'}
      icon={<PlayIcon className="size-3.5" aria-hidden />}
      disabled={!!planDisabledReason}
      title={planDisabledReason ?? undefined}
      onClick={() => setDialog('plan')}
    >
      {usable ? t('plan.wave.replan') : t('plan.wave.plan')}
    </Button>
  ) : null;

  let emptyBoard = (
    <div className="flex flex-1 items-center justify-center p-6">
      <EmptyState icon={<RouteIcon className="size-8" aria-hidden />} title={t('plan.empty.noRoutesTitle')} />
    </div>
  );
  if (plan && active) {
    emptyBoard = (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState
          icon={<LoaderCircleIcon className="size-8 animate-spin text-blue-600" aria-hidden />}
          title={t('plan.empty.solvingTitle')}
          description={t('plan.empty.solvingBody')}
        />
      </div>
    );
  } else if (plan && plan.status === 'discarded') {
    emptyBoard = (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState icon={<Trash2Icon className="size-8" aria-hidden />} title={t('plan.empty.discardedTitle')} description={t('plan.empty.discardedBody')} />
      </div>
    );
  } else if (plan && plan.status === 'failed') {
    emptyBoard = (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState icon={<CircleAlertIcon className="size-8" aria-hidden />} title={t('plan.empty.failedTitle')} description={t('plan.empty.failedBody')} />
      </div>
    );
  } else if (plan) {
    emptyBoard = (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState
          icon={<RouteIcon className="size-8" aria-hidden />}
          title={t('plan.empty.noRoutesTitle')}
          description={t('plan.empty.noRoutesBody', { count: plan.unassigned.length })}
          action={
            plan.unassigned.length > 0 ? (
              <Button size="sm" variant="secondary" icon={<PackageXIcon className="size-3.5" aria-hidden />} onClick={() => setUnassignedOpen(true)}>
                {t('plan.unassigned.open', { count: plan.unassigned.length })}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* waves + drivers on shift + plan action */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <WaveBar waves={waves} selectedId={wave.id} onSelect={selectWave} />
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <DriversOnShift drivers={drivers} loading={shiftsQ.isPending} error={shiftsQ.isError && !shiftsQ.data} />
          {planButton}
        </div>
      </div>

      {plansLoading || planLoading ? (
        <>
          <div className="shrink-0 px-4 py-2.5">
            <SkeletonBlock lines={2} />
          </div>
          <BoardSkeleton />
        </>
      ) : planId && planQ.isError && !planQ.data ? (
        <ErrorState error={planQ.error} onRetry={() => void planQ.refetch()} />
      ) : !plan ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState
            icon={<RouteIcon className="size-8" aria-hidden />}
            title={t('plan.empty.noPlanTitle', { wave: wave.name })}
            description={
              drivers.length === 0 && !shiftsQ.isPending
                ? t('plan.empty.noPlanNoDrivers', { orders: wave.orders_count })
                : t('plan.empty.noPlanBody', { orders: wave.orders_count, drivers: drivers.length })
            }
            action={
              editAllowed ? (
                <Button
                  variant="primary"
                  icon={<PlayIcon className="size-4" aria-hidden />}
                  disabled={!!planDisabledReason}
                  title={planDisabledReason ?? undefined}
                  onClick={() => setDialog('plan')}
                >
                  {t('plan.wave.plan')}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <>
          {/* plan identity + actions */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pt-2.5">
            <PlanHeader plan={plan} options={wavePlans} onSelectPlan={selectPlan} />
            <div className="flex flex-wrap items-center gap-2">
              {(plan.unassigned.length > 0 || isDraft) && (
                <Button size="sm" variant="secondary" icon={<PackageXIcon className="size-3.5" aria-hidden />} onClick={() => setUnassignedOpen(true)}>
                  {t('plan.unassigned.open', { count: plan.unassigned.length })}
                </Button>
              )}
              {routes.length > 0 && <SplitToggle value={showMap} onChange={setShowMap} />}
              {editAllowed && isDraft && (
                <>
                  <Button size="sm" variant="secondary" icon={<RefreshCwIcon className="size-3.5" aria-hidden />} onClick={() => setDialog('reopt')} disabled={routes.length === 0}>
                    {t('plan.reopt.open')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="text-red-700 hover:text-red-800"
                    icon={<Trash2Icon className="size-3.5" aria-hidden />}
                    loading={discard.isPending}
                    onClick={() => void onDiscard()}
                  >
                    {t('plan.discard.open')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<SendIcon className="size-3.5" aria-hidden />}
                    loading={publish.isPending}
                    disabled={routes.length === 0}
                    onClick={() => void onPublish()}
                  >
                    {t('plan.publish.open')}
                  </Button>
                </>
              )}
              {editAllowed && plan.status === 'failed' && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="text-red-700 hover:text-red-800"
                  icon={<Trash2Icon className="size-3.5" aria-hidden />}
                  loading={discard.isPending}
                  onClick={() => void onDiscard()}
                >
                  {t('plan.discard.open')}
                </Button>
              )}
            </div>
          </div>

          {/* status, solver progress, warnings, metrics */}
          <div className="flex shrink-0 flex-col gap-2 px-4 py-2.5">
            <PlanProgress plan={plan} onCancel={editAllowed ? () => void onDiscard() : undefined} cancelling={discard.isPending} />
            {plan.status === 'failed' && (
              <Notice
                tone="danger"
                title={t('plan.status.failedTitle')}
                action={
                  editAllowed && !planDisabledReason ? (
                    <Button size="xs" variant="secondary" onClick={() => setDialog('plan')}>
                      {t('plan.wave.replan')}
                    </Button>
                  ) : undefined
                }
              >
                {plan.error ?? t('plan.status.failedNoReason')}
              </Notice>
            )}
            {plan.status === 'published' && (
              <Notice
                tone="success"
                title={plan.published_at ? t('plan.status.publishedTitle', { time: f.dateTime(plan.published_at) }) : t('plan.status.publishedTitleNoTime')}
                action={
                  <Button size="xs" variant="secondary" onClick={onOpenLive}>
                    {t('plan.publish.openLive')}
                  </Button>
                }
              >
                {t('plan.status.publishedBody')}
              </Notice>
            )}
            {plan.status === 'discarded' && <Notice tone="neutral">{t('plan.status.discardedBody')}</Notice>}
            {isDraft && !editAllowed && <Notice tone="neutral">{t('common.readOnlyHint')}</Notice>}
            <WarningsNotice warnings={plan.warnings ?? []} />
            {plan.metrics && <PlanMetricsBar metrics={plan.metrics} onOpenUnassigned={() => setUnassignedOpen(true)} />}
          </div>

          <BoardWorkspace
            mode="plan"
            routes={routes}
            editable={editAllowed && isDraft}
            showMap={showMap}
            depot={depot}
            fitKey={`plan:${plan.id}`}
            focusRouteId={focusRouteId}
            focusReady={planQ.isSuccess}
            onFocusHandled={onFocusHandled}
            onChanged={onBoardChanged}
            empty={emptyBoard}
            className="border-t border-slate-200"
          />

          <UnassignedDrawer
            open={unassignedOpen}
            onClose={() => setUnassignedOpen(false)}
            items={plan.unassigned}
            subtitle={t('plan.unassigned.subtitle', { wave: wave.name, time: f.time(plan.created_at) })}
          />
          {isDraft && <ReoptimizePlanDialog open={dialog === 'reopt'} onClose={() => setDialog(null)} plan={plan} routes={routes} />}
        </>
      )}

      {editAllowed && (
        <PlanWaveDialog
          open={dialog === 'plan'}
          onClose={() => setDialog(null)}
          wave={wave}
          drivers={drivers}
          initialParams={plan && plan.source === 'optimizer' ? plan.params : null}
          onCreated={onPlanCreated}
        />
      )}
    </div>
  );
}
