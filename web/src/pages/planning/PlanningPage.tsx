// Planning board /planning (LG-FR-20/21/22/24/25/26): wave planning with a draft board, the live board
// for published routes, and shadow planning. URL state: ?tab=plan|live|shadow&wave=&plan=&route=.
// A bare /planning?route=<id> link (control tower) opens the tab that holds the route and focuses it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRoute, useRoutes } from '@/api/hooks/planning';
import type { LocalDate, Route } from '@/api/types';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { TabPanel, Tabs, type TabItem } from '@/components/ui/Tabs';
import { toast } from '@/components/ui/toast';
import { LiveTab } from './live/LiveTab';
import { isLiveRoute } from './logic/stops';
import { PlanTab } from './plan/PlanTab';
import { ShadowTab } from './shadow/ShadowTab';
import { usePlanningUrlState, type PlanningTab, type PlanningUrlState } from './urlState';

const TABS_ID = 'planning';

/**
 * Decides which tab handles the ?route=<id> focus request. With an explicit tab the request is for
 * that tab; a bare link is resolved first: live routes of the day → live tab, otherwise the route is
 * fetched (other date → switch date; draft → its wave and plan on the plan tab).
 */
function useRouteLink(
  url: PlanningUrlState,
  live: { routes: Route[] | undefined; settled: boolean },
  date: LocalDate,
  setDate: (d: LocalDate) => void,
): PlanningTab | null {
  const { t } = useI18n();
  const needsLookup = !!url.routeId && !url.hasTab;
  const inLive = needsLookup && !!live.routes?.some((r) => r.id === url.routeId);
  const detail = useRoute(needsLookup && live.settled && !inLive ? url.routeId : null);
  const [resolved, setResolved] = useState<{ routeId: string; tab: PlanningTab } | null>(null);
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!needsLookup || handled.current === url.routeId) return;
    if (inLive) {
      handled.current = url.routeId;
      url.update({ tab: 'live' });
      return;
    }
    if (detail.isError) {
      handled.current = url.routeId;
      toast.info(t('plan.live.routeNotFound'));
      url.update({ route: null });
      return;
    }
    const r = detail.data;
    if (!r || r.id !== url.routeId) return;
    handled.current = url.routeId;
    if (r.date !== date) setDate(r.date);
    if (r.status === 'draft') {
      setResolved({ routeId: r.id, tab: 'plan' });
      url.update({ wave: r.wave_id, plan: r.plan_id });
    } else {
      url.update({ tab: 'live' });
    }
  }, [needsLookup, inLive, detail.data, detail.isError, url, date, setDate, t]);

  if (!url.routeId) return null;
  if (url.hasTab) return url.tab;
  return resolved?.routeId === url.routeId ? resolved.tab : null;
}

/** LG-FR-20/21/22/24/25/26 */
export default function PlanningPage() {
  const { t } = useI18n();
  const f = useFormat();
  const { depotId, depot, date, setDate } = useDepot();
  const url = usePlanningUrlState();
  // Live routes of the day: tab counter + route-link lookup (same cache entry as the live tab).
  const liveQ = useRoutes({ depot_id: depotId ?? undefined, date, include_stops: true });
  const focusTab = useRouteLink(url, { routes: liveQ.data, settled: liveQ.data !== undefined || liveQ.isError }, date, setDate);
  const focusFor = (tab: PlanningTab) => (focusTab === tab && url.routeId ? url.routeId : null);

  const setTab = useCallback((v: PlanningTab) => url.update({ tab: v, route: null }), [url]);
  const consumeFocus = useCallback(() => url.update({ route: null }), [url]);
  const openLive = useCallback(() => url.update({ tab: 'live', route: null }), [url]);
  const openPlan = useCallback(() => url.update({ tab: 'plan', route: null }), [url]);

  // The shadow tab has no board: a route link there has nothing to focus.
  useEffect(() => {
    if (focusTab === 'shadow') consumeFocus();
  }, [focusTab, consumeFocus]);

  const liveCount = liveQ.data ? liveQ.data.filter(isLiveRoute).length : null;
  const tabs: TabItem<PlanningTab>[] = [
    { value: 'plan', label: t('plan.tab.plan') },
    { value: 'live', label: t('plan.tab.live'), count: liveCount },
    { value: 'shadow', label: t('plan.tab.shadow') },
  ];

  return (
    <div className="flex flex-col lg:h-full lg:min-h-0">
      <div className="shrink-0 bg-white">
        <div className="px-4 pt-3">
          <h1 className="truncate text-lg leading-7 font-semibold text-slate-900">{t('plan.title')}</h1>
          <p className="truncate text-sm text-slate-500">
            {depot ? t('plan.subtitle', { depot: depot.name, date: f.date(date, 'long') }) : f.date(date, 'long')}
          </p>
        </div>
        <Tabs idBase={TABS_ID} label={t('plan.tabs.label')} items={tabs} value={url.tab} onChange={setTab} className="mt-2 px-4" />
      </div>
      <TabPanel idBase={TABS_ID} value={url.tab} className="flex min-h-[560px] flex-1 flex-col lg:min-h-0">
        {url.tab === 'plan' && <PlanTab url={url} focusRouteId={focusFor('plan')} onOpenLive={openLive} />}
        {url.tab === 'live' && <LiveTab focusRouteId={focusFor('live')} onFocusHandled={consumeFocus} onOpenPlan={openPlan} />}
        {url.tab === 'shadow' && <ShadowTab />}
      </TabPanel>
    </div>
  );
}
