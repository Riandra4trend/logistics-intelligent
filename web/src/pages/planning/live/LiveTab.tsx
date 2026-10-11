// "Rute live" tab: the same board for today's published routes (GET /routes?include_stops=true).
// Dispatchers move stops between / within live routes (frozen and served stops stay put), lock
// routes and stops, and trigger a live re-optimisation that returns a ReoptEvent (LG-FR-22/30..33).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCwIcon, RouteIcon } from 'lucide-react';
import { useRoutes, useWaves } from '@/api/hooks/planning';
import { usePermissions } from '@/auth/usePermissions';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { BoardWorkspace } from '../board/BoardWorkspace';
import { SplitToggle, useSplitView } from '../board/SplitToggle';
import { isLiveRoute, normalizeRoutes, reoptCandidates, sortLiveRoutes } from '../logic/stops';
import { sortWaves } from '../logic/waves';
import { LiveReoptDialog } from './LiveReoptDialog';

const ALL = 'all';

export function LiveTab({
  focusRouteId,
  onFocusHandled,
  onOpenPlan,
}: {
  focusRouteId: string | null;
  onFocusHandled: () => void;
  onOpenPlan: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const { depotId, depot, date, isToday } = useDepot();
  const editAllowed = canEdit('planning');
  // Same query (and cache entry) as the page's tab counter.
  const routesQ = useRoutes({ depot_id: depotId ?? undefined, date, include_stops: true });
  const wavesQ = useWaves(depotId ?? undefined, date);
  const [waveFilter, setWaveFilter] = useState<string>(ALL);
  const [reoptOpen, setReoptOpen] = useState(false);
  const [showMap, setShowMap] = useSplitView();

  const allRoutes = useMemo(() => sortLiveRoutes(normalizeRoutes(routesQ.data)), [routesQ.data]);
  const routes = useMemo(() => (waveFilter === ALL ? allRoutes : allRoutes.filter((r) => r.wave_id === waveFilter)), [allRoutes, waveFilter]);
  const waves = useMemo(() => sortWaves(wavesQ.data).filter((w) => allRoutes.some((r) => r.wave_id === w.id)), [wavesQ.data, allRoutes]);

  // A route link (?route=) always shows the whole day so the route cannot be filtered away.
  useEffect(() => {
    if (focusRouteId) setWaveFilter(ALL);
  }, [focusRouteId]);

  const handleFocus = useCallback(
    (found: boolean) => {
      if (!found) toast.info(t('plan.live.routeNotFound'));
      onFocusHandled();
    },
    [onFocusHandled, t],
  );

  const liveCount = allRoutes.filter(isLiveRoute).length;
  const inProgress = allRoutes.filter((r) => r.status === 'in_progress').length;
  const finished = allRoutes.length - liveCount;
  const candidates = reoptCandidates(allRoutes, 'live');
  const reoptBlocked = !isToday ? t('plan.liveReopt.notToday') : candidates.length === 0 ? t('plan.liveReopt.noCandidates') : null;

  if (routesQ.isPending) {
    return (
      <div className="flex min-h-[360px] flex-1 gap-2.5 overflow-hidden p-3" role="status" aria-label={t('common.loading')}>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-full min-h-80 w-[17.5rem] shrink-0" />
        ))}
      </div>
    );
  }
  if (routesQ.isError && !routesQ.data) return <ErrorState error={routesQ.error} onRetry={() => void routesQ.refetch()} />;

  const empty = (
    <div className="flex flex-1 items-center justify-center p-6">
      <EmptyState
        icon={<RouteIcon className="size-8" aria-hidden />}
        title={allRoutes.length === 0 ? t('plan.live.emptyTitle') : t('plan.live.emptyFilteredTitle')}
        description={allRoutes.length === 0 ? t('plan.live.emptyBody', { date: f.date(date, 'long') }) : undefined}
        action={
          allRoutes.length === 0 ? (
            <Button size="sm" variant="secondary" onClick={onOpenPlan}>
              {t('plan.live.openPlan')}
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => setWaveFilter(ALL)}>
              {t('plan.live.showAll')}
            </Button>
          )
        }
      />
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {waves.length > 1 && (
            <Select
              size="sm"
              aria-label={t('plan.live.waveFilter')}
              value={waveFilter}
              onChange={(e) => setWaveFilter(e.target.value)}
              className="w-auto!"
              options={[{ value: ALL, label: t('plan.live.allWaves') }, ...waves.map((w) => ({ value: w.id, label: `${w.name} · ${f.time(w.start_at)}` }))]}
            />
          )}
          <p className="num text-sm text-slate-700">{t('plan.live.summary', { live: liveCount, running: inProgress, done: finished })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {routes.length > 0 && <SplitToggle value={showMap} onChange={setShowMap} />}
          {editAllowed && (
            <Button
              size="sm"
              variant="primary"
              icon={<RefreshCwIcon className="size-3.5" aria-hidden />}
              disabled={!!reoptBlocked}
              title={reoptBlocked ?? undefined}
              onClick={() => setReoptOpen(true)}
            >
              {t('plan.liveReopt.open')}
            </Button>
          )}
        </div>
      </div>
      {!isToday && allRoutes.length > 0 && (
        <div className="shrink-0 px-4 pt-2.5">
          <Notice tone="info">{t('plan.live.notToday', { date: f.date(date, 'long') })}</Notice>
        </div>
      )}

      <BoardWorkspace
        mode="live"
        routes={routes}
        editable={editAllowed}
        showMap={showMap}
        depot={depot}
        fitKey={`live:${depotId ?? ''}:${date}:${waveFilter}`}
        focusRouteId={focusRouteId}
        focusReady={routesQ.isSuccess && waveFilter === ALL}
        onFocusHandled={handleFocus}
        empty={empty}
      />

      {editAllowed && <LiveReoptDialog open={reoptOpen} onClose={() => setReoptOpen(false)} routes={allRoutes} />}
    </div>
  );
}
