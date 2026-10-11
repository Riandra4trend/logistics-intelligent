import { useMemo, useState } from 'react';
import { CloudRainIcon, GaugeIcon, SunIcon } from 'lucide-react';
import { useDarkStores, useQcBatches, useQcConditions, useQcOrders, useRiders } from '@/api/hooks/networkQc';
import type { QcConditions } from '@/api/payloads';
import type { ID, QcOrder, QcOrderStatus } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { Badge } from '@/components/ui/Badge';
import { PageContainer, PageHeader } from '@/components/ui/layout';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { useI18n } from '@/i18n/I18nProvider';
import { useSearchParamState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { BatchesPanel } from './components/qc/BatchesPanel';
import { DarkStoreStrip } from './components/qc/DarkStoreStrip';
import { OrderDrawer } from './components/qc/OrderDrawer';
import { OrdersBoard } from './components/qc/OrdersBoard';
import { PromiseWorkspace, usePromiseDraft } from './components/qc/PromiseWorkspace';
import { RebalancingPanel } from './components/qc/RebalancingPanel';
import { RidersPanel } from './components/qc/RidersPanel';
import { isOpenOrder, isQcStatus, useStoreColors } from './components/qc/qcShared';
import { useSiteFormatters, useSiteIndex, useSkuIndex, type SiteIndex } from './components/sites';
import { ReadOnlyBadge } from './components/ui';
import { useUrlParams } from './components/urlParams';
import type { Formatters } from '@/lib/format';

const TABS = ['orders', 'map', 'riders'] as const;
type QcTab = (typeof TABS)[number];

/** Newest orders loaded on the board (the API caps page_size at 500). */
const BOARD_PAGE_SIZE = 200;

/** LG-FR-100..105: dark-store status, live orders, promise engine, riders, batches, conditions, rebalancing. */
export default function QuickCommercePage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  const canOperate = canEdit('networkQcOps');
  const [tab, setTab] = useSearchParamState<QcTab>('tab', 'orders', TABS);
  const { get, patch } = useUrlParams();

  const stores = useDarkStores();
  const colors = useStoreColors(stores.data);
  const siteParam = get('site');
  // A stale ?site= (store removed / not a dark store) falls back to every store.
  const siteId = siteParam && (!stores.data || stores.data.some((s) => s.site.id === siteParam)) ? siteParam : undefined;
  const statusParam = get('qstatus');
  const status: QcOrderStatus | '' = isQcStatus(statusParam) ? statusParam : '';

  const index = useSiteIndex();
  const skus = useSkuIndex();
  const formatFor = useSiteFormatters(index);
  const orders = useQcOrders({ site_id: siteId, status: status || undefined, page_size: BOARD_PAGE_SIZE });
  const conditions = useQcConditions();
  const draft = usePromiseDraft();

  // The drawer may show an order that is not on the board (e.g. a test order of another store).
  const [drawerOrder, setDrawerOrder] = useState<QcOrder | null>(null);
  const boardById = useMemo(() => new Map((orders.data?.items ?? []).map((o) => [o.id, o])), [orders.data]);
  const liveDrawerOrder = drawerOrder ? (boardById.get(drawerOrder.id) ?? drawerOrder) : null;
  const refOf = (id: ID) => boardById.get(id)?.external_ref;
  const openCount = orders.data ? orders.data.items.filter(isOpenOrder).length : null;

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.quickCommerce')}
        subtitle={t('netops.qc.subtitle')}
        actions={
          <>
            <ConditionsSummary conditions={conditions.data} />
            {!canOperate && <ReadOnlyBadge />}
          </>
        }
      />
      <DarkStoreStrip query={stores} selectedId={siteId} onSelect={(id) => patch({ site: id })} colors={colors} />
      <div className="flex flex-col">
        <Tabs
          idBase="qc"
          label={t('netops.qc.tabsLabel')}
          value={tab}
          onChange={setTab}
          items={[
            { value: 'orders', label: t('netops.qc.tabOrders'), count: openCount },
            { value: 'map', label: t('netops.qc.tabMap') },
            { value: 'riders', label: t('netops.qc.tabRiders') },
          ]}
        />
        <TabPanel idBase="qc" value={tab} className="pt-4">
          {tab === 'orders' && (
            <OrdersBoard
              query={orders}
              formatFor={formatFor}
              onOpen={setDrawerOrder}
              showStore={!siteId}
              status={status}
              onStatusChange={(s) => patch({ qstatus: s || null })}
            />
          )}
          {tab === 'map' && (
            <PromiseWorkspace
              draft={draft}
              stores={stores.data ?? []}
              colors={colors}
              selectedId={siteId}
              onSelectStore={(id) => patch({ site: id })}
              conditions={conditions}
              editable={canOperate}
              index={index}
              skus={skus}
              formatFor={formatFor}
              onOpenOrder={setDrawerOrder}
            />
          )}
          {tab === 'riders' && <RidersWorkspace siteId={siteId} editable={canOperate} index={index} formatFor={formatFor} refOf={refOf} />}
        </TabPanel>
      </div>
      <OrderDrawer
        order={liveDrawerOrder}
        onClose={() => setDrawerOrder(null)}
        editable={canOperate}
        index={index}
        skus={skus}
        formatFor={formatFor}
        refOf={refOf}
        onUpdated={(o) => setDrawerOrder((cur) => (cur && cur.id === o.id ? o : cur))}
      />
    </PageContainer>
  );
}

/** Rain / peak override at a glance (details and editing in the "Map & promise" tab). */
function ConditionsSummary({ conditions: c }: { conditions: QcConditions | undefined }) {
  const { t } = useI18n();
  const f = useFormat();
  if (!c) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {c.raining ? (
        <Badge tone="info" icon={<CloudRainIcon className="size-3" aria-hidden />}>
          {c.rain_mm_h !== undefined ? t('netops.qc.rainingBadge', { value: f.number(c.rain_mm_h, 1) }) : t('netops.qc.raining')}
        </Badge>
      ) : (
        <Badge tone="neutral" icon={<SunIcon className="size-3" aria-hidden />}>
          {t('netops.qc.noRainBadge')}
        </Badge>
      )}
      {c.peak_override !== null && c.peak_override !== undefined && (
        <Badge tone="warning" icon={<GaugeIcon className="size-3" aria-hidden />}>
          {t('netops.qc.peakBadge', { value: f.number(c.peak_override, 2) })}
        </Badge>
      )}
    </span>
  );
}

function RidersWorkspace({
  siteId,
  editable,
  index,
  formatFor,
  refOf,
}: {
  siteId: ID | undefined;
  editable: boolean;
  index: SiteIndex;
  formatFor: (siteId: ID | null | undefined) => Formatters;
  refOf: (id: ID) => string | undefined;
}) {
  const riders = useRiders(siteId);
  const batches = useQcBatches(siteId);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_440px]">
      <div className="flex min-w-0 flex-col gap-5">
        <RidersPanel query={riders} editable={editable} showStore={!siteId} index={index} formatFor={formatFor} />
        <BatchesPanel query={batches} editable={editable} siteId={siteId} showStore={!siteId} index={index} formatFor={formatFor} refOf={refOf} />
      </div>
      <div className="min-w-0">
        <RebalancingPanel editable={editable} index={index} />
      </div>
    </div>
  );
}
