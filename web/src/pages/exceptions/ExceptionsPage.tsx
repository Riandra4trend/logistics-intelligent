// Exceptions (LG-FR-42/32/33/05): at-risk queue with one-click suggested actions, re-optimization
// approvals with history, geocode review, and driver / vehicle disruption reports. The active tab lives
// in the URL (?tab=at-risk|approvals|geocode|actions); tab counts come from the same live queries.
import { useMemo, useState } from 'react';
import { useAtRisk } from '@/api/hooks/eta';
import { useGeocodeReview } from '@/api/hooks/orders';
import { useReoptEvents } from '@/api/hooks/reopt';
import { usePermissions } from '@/auth/usePermissions';
import { PageContainer, PageHeader } from '@/components/ui/layout';
import { TabPanel, Tabs, type TabItem } from '@/components/ui/Tabs';
import { cn } from '@/components/ui/cn';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useSearchParamState } from '@/lib/hooks';
import { ActionsTab } from './ActionsTab';
import { ApprovalsTab } from './ApprovalsTab';
import { AtRiskTab } from './AtRiskTab';
import { DEFAULT_MIN_RISK_PARAM, EXC_TABS, MIN_RISK_PARAMS, pendingEvents, type ExcTab, type MinRiskParam } from './excUtils';
import { GeocodeTab } from './GeocodeTab';
import { useReoptDecision } from './useReoptDecision';

const ID_BASE = 'exc';
const READ_ONLY_TABS: readonly ExcTab[] = EXC_TABS.filter((v) => v !== 'actions');

/** LG-FR-42/32/33 */
export default function ExceptionsPage() {
  const { t } = useI18n();
  const { depotId, depot } = useDepot();
  const { canEdit } = usePermissions();
  const canPlan = canEdit('planning');
  const tabs: readonly ExcTab[] = canPlan ? EXC_TABS : READ_ONLY_TABS;
  const [tab, setTab] = useSearchParamState<ExcTab>('tab', 'at-risk', tabs);
  const [minRisk, setMinRisk] = useSearchParamState<MinRiskParam>('risk', DEFAULT_MIN_RISK_PARAM, MIN_RISK_PARAMS);
  const depotKey = depotId ?? undefined;

  // Shared by the tab counts and the tabs themselves (same query keys: no extra requests).
  const atRisk = useAtRisk(depotKey, Number(minRisk));
  const pendingQuery = useReoptEvents({ depot_id: depotKey, status: 'pending_approval' });
  const geocode = useGeocodeReview(depotKey);
  const pending = useMemo(() => pendingEvents(pendingQuery.data), [pendingQuery.data]);
  // One decision flow for the whole page: its callbacks survive cards that unmount after a decision.
  const decision = useReoptDecision();

  // Visited panels stay mounted (hidden) so running actions, results and the map survive tab switches.
  const [visited, setVisited] = useState<ReadonlySet<ExcTab>>(() => new Set([tab]));
  if (!visited.has(tab)) setVisited(new Set(visited).add(tab));

  const openApprovals = () => setTab('approvals');

  const items: TabItem<ExcTab>[] = [
    { value: 'at-risk', label: t('exc.tab.atRisk'), count: atRisk.data ? atRisk.data.length : null },
    { value: 'approvals', label: t('exc.tab.approvals'), count: pendingQuery.data ? pending.length : null },
    { value: 'geocode', label: t('exc.tab.geocode'), count: geocode.data ? geocode.data.length : null },
  ];
  if (canPlan) items.push({ value: 'actions', label: t('exc.tab.actions') });

  return (
    <PageContainer>
      <PageHeader title={t('exc.title')} subtitle={t('exc.subtitle', { depot: depot?.name ?? EMPTY })} />
      <div className="flex flex-col gap-4">
        <div className="overflow-x-auto">
          <Tabs<ExcTab> idBase={ID_BASE} label={t('exc.tabsLabel')} value={tab} onChange={setTab} items={items} />
        </div>
        {/* Keyed by depot: results and selections of another depot must not linger. */}
        <div key={depotKey ?? 'none'}>
          {tabs
            .filter((v) => visited.has(v))
            .map((v) => (
              <TabPanel key={v} idBase={ID_BASE} value={v} className={cn(v !== tab && 'hidden')}>
                {v === 'at-risk' && (
                  <AtRiskTab query={atRisk} minRisk={minRisk} onMinRiskChange={setMinRisk} decision={decision} onOpenApprovals={openApprovals} />
                )}
                {v === 'approvals' && <ApprovalsTab pendingQuery={pendingQuery} pending={pending} decision={decision} />}
                {v === 'geocode' && <GeocodeTab query={geocode} />}
                {v === 'actions' && <ActionsTab decision={decision} onOpenApprovals={openApprovals} />}
              </TabPanel>
            ))}
        </div>
      </div>
    </PageContainer>
  );
}
