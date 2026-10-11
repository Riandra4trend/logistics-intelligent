// Live quick-commerce orders board: one column per QcOrderStatus (flow order), cancelled and
// rejected folded into a collapsible column. Cards open the order drawer.
// The board shows the newest orders of the selected dark store (GET /network/qc/orders, 200 per
// page, newest first); the status filter queries one status so older orders of that status appear too.
import { useId, useMemo, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { BikeIcon, ChevronLeftIcon, ChevronRightIcon, PackageIcon } from 'lucide-react';
import type { ID, Page, QcOrder, QcOrderStatus } from '@/api/types';
import { Badge, StatusDot } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { QcOrderStatusBadge } from '@/components/domain/statusBadges';
import { Field, SearchInput, Select } from '@/components/ui/form';
import { Toolbar } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { QC_ORDER_STATUS_COLORS } from '@/lib/status';
import { useFormat } from '@/lib/useFormat';
import { ALL_QC_STATUSES, BOARD_STATUSES, CLOSED_STATUSES, OnTimeMark, itemQty } from './qcShared';

/** Cards rendered per column before "show more" (finished columns can hold hundreds). */
const CARD_STEP = 30;

const ts = (iso: string | null) => (iso ? Date.parse(iso) : 0);

export function OrdersBoard({
  query,
  formatFor,
  onOpen,
  showStore,
  status,
  onStatusChange,
}: {
  query: UseQueryResult<Page<QcOrder>>;
  formatFor: (siteId: ID | null | undefined) => Formatters;
  onOpen: (o: QcOrder) => void;
  showStore: boolean;
  /** Server-side status filter ('' = all statuses). */
  status: QcOrderStatus | '';
  onStatusChange: (s: QcOrderStatus | '') => void;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const [search, setSearch] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const term = search.trim().toLowerCase();

  const groups = useMemo(() => {
    const m = new Map<QcOrderStatus, QcOrder[]>();
    for (const o of query.data?.items ?? []) {
      if (status && o.status !== status) continue;
      if (
        term &&
        !o.external_ref.toLowerCase().includes(term) &&
        !(o.rider_name ?? '').toLowerCase().includes(term) &&
        !(o.dark_store_code ?? '').toLowerCase().includes(term)
      ) {
        continue;
      }
      const list = m.get(o.status) ?? [];
      list.push(o);
      m.set(o.status, list);
    }
    // Oldest first while in progress (FIFO); newest first once finished.
    for (const [s, list] of m) {
      if (s === 'delivered') list.sort((a, b) => ts(b.delivered_at ?? b.created_at) - ts(a.delivered_at ?? a.created_at));
      else if (CLOSED_STATUSES.includes(s)) list.sort((a, b) => ts(b.created_at) - ts(a.created_at));
      else list.sort((a, b) => ts(a.created_at) - ts(b.created_at));
    }
    return m;
  }, [query.data, term, status]);

  const toolbar = (
    <Toolbar>
      <Field label={t('common.search')}>
        <SearchInput value={search} onChange={setSearch} placeholder={t('netops.qc.searchOrders')} clearLabel={t('common.clear')} className="w-72" />
      </Field>
      <Field label={t('common.status')}>
        <Select
          className="w-52"
          value={status}
          onChange={(e) => {
            const v = e.target.value;
            onStatusChange(ALL_QC_STATUSES.find((s) => s === v) ?? '');
          }}
          placeholder={t('netops.qc.allStatuses')}
          options={ALL_QC_STATUSES.map((s) => ({ value: s, label: tOr(`enum.qcOrderStatus.${s}`, s) }))}
        />
      </Field>
    </Toolbar>
  );

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-2">
        {toolbar}
        <div className="flex gap-2 overflow-hidden" role="status" aria-label={t('common.loading')}>
          {BOARD_STATUSES.slice(0, 5).map((s) => (
            <Skeleton key={s} className="h-72 w-60 shrink-0 rounded-lg" />
          ))}
        </div>
      </div>
    );
  }
  if (query.isError && !query.data) {
    return (
      <div className="flex flex-col gap-2">
        {toolbar}
        <div className="rounded-lg border border-slate-200 bg-white">
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </div>
      </div>
    );
  }

  const page = query.data;
  const loaded = page?.items.length ?? 0;
  const truncated = !!page && page.total > loaded;
  const closed = CLOSED_STATUSES.flatMap((s) => groups.get(s) ?? []).sort((a, b) => ts(b.created_at) - ts(a.created_at));
  const openColumns = status ? BOARD_STATUSES.filter((s) => s === status) : BOARD_STATUSES;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        {toolbar}
        <span className="pb-1.5 text-xs text-slate-500">
          {truncated
            ? t('netops.qc.showingOrders', { shown: f.number(loaded), total: f.number(page?.total) })
            : t('netops.qc.ordersCount', { count: f.number(loaded) })}
        </span>
      </div>
      {truncated && <Notice tone="neutral">{status ? t('netops.qc.statusTruncated') : t('netops.qc.boardTruncated')}</Notice>}
      {loaded === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white">
          <EmptyState
            icon={<PackageIcon className="size-8" aria-hidden />}
            title={status ? t('netops.qc.noOrdersStatus') : t('netops.qc.noOrders')}
            description={status ? undefined : t('netops.qc.noOrdersHint')}
          />
        </div>
      ) : (
        <div className="scrollbar-thin flex items-start gap-2 overflow-x-auto pb-2">
          {openColumns.map((s) => (
            <BoardColumn key={s} status={s} orders={groups.get(s) ?? []} formatFor={formatFor} onOpen={onOpen} showStore={showStore} />
          ))}
          {status !== '' && CLOSED_STATUSES.includes(status) ? (
            <BoardColumn status={status} orders={closed} formatFor={formatFor} onOpen={onOpen} showStore={showStore} />
          ) : status !== '' ? null : showClosed ? (
            <BoardColumn
              status="cancelled"
              title={t('netops.qc.closedColumn')}
              orders={closed}
              formatFor={formatFor}
              onOpen={onOpen}
              showStore={showStore}
              showStatus
              onCollapse={() => setShowClosed(false)}
            />
          ) : (
            <button
              type="button"
              onClick={() => setShowClosed(true)}
              aria-expanded={false}
              aria-label={t('netops.qc.showClosedCount', { count: closed.length })}
              className="flex w-11 shrink-0 flex-col items-center gap-2 self-stretch rounded-lg border border-slate-200 bg-slate-50 py-2.5 text-xs text-slate-700 hover:bg-slate-100"
              title={t('netops.qc.showClosed')}
            >
              <ChevronLeftIcon className="size-4" aria-hidden />
              <span className="num rounded-full bg-white px-1.5 text-2xs ring-1 ring-slate-200">{closed.length}</span>
              <span className="[writing-mode:vertical-rl]">{t('netops.qc.closedColumn')}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function BoardColumn({
  status,
  title,
  orders,
  formatFor,
  onOpen,
  showStore,
  showStatus,
  onCollapse,
}: {
  status: QcOrderStatus;
  title?: string;
  orders: QcOrder[];
  formatFor: (siteId: ID | null | undefined) => Formatters;
  onOpen: (o: QcOrder) => void;
  showStore: boolean;
  showStatus?: boolean;
  onCollapse?: () => void;
}) {
  const { t, tOr } = useI18n();
  const headingId = useId();
  const [limit, setLimit] = useState(CARD_STEP);
  const shown = orders.slice(0, limit);
  const more = orders.length - shown.length;
  return (
    <section aria-labelledby={headingId} className="flex w-60 shrink-0 flex-col rounded-lg border border-slate-200 bg-slate-50">
      <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-2.5 py-2">
        <h3 id={headingId} className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-slate-800">
          {!showStatus && <StatusDot color={QC_ORDER_STATUS_COLORS[status]} />}
          <span className="truncate">{title ?? tOr(`enum.qcOrderStatus.${status}`, status)}</span>
        </h3>
        <span className="flex items-center gap-1">
          <span className="num rounded-full bg-white px-1.5 text-2xs text-slate-700 ring-1 ring-slate-200">{orders.length}</span>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-expanded
              aria-label={t('netops.qc.hideClosed')}
              title={t('netops.qc.hideClosed')}
              className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
            >
              <ChevronRightIcon className="size-3.5" aria-hidden />
            </button>
          )}
        </span>
      </header>
      <ul className="scrollbar-thin flex max-h-[calc(100vh-430px)] min-h-24 flex-col gap-1.5 overflow-y-auto p-1.5">
        {shown.map((o) => (
          <li key={o.id}>
            <OrderCard order={o} f={formatFor(o.dark_store_id)} onOpen={onOpen} showStore={showStore} showStatus={showStatus} />
          </li>
        ))}
        {orders.length === 0 && <li className="px-1 py-4 text-center text-xs text-slate-500">{t('netops.qc.columnEmpty')}</li>}
        {more > 0 && (
          <li className="flex justify-center py-1">
            <Button size="xs" variant="ghost" onClick={() => setLimit((n) => n + CARD_STEP)}>
              {t('netops.qc.showMoreCards', { count: Math.min(CARD_STEP, more) })}
            </Button>
          </li>
        )}
      </ul>
    </section>
  );
}

function OrderCard({
  order: o,
  f,
  onOpen,
  showStore,
  showStatus,
}: {
  order: QcOrder;
  f: Formatters;
  onOpen: (o: QcOrder) => void;
  showStore: boolean;
  showStatus?: boolean;
}) {
  const { t } = useI18n();
  const subs = o.allocation?.substitutions.length ?? 0;
  return (
    <button
      type="button"
      onClick={() => onOpen(o)}
      className="flex w-full flex-col gap-0.5 rounded-md border border-slate-200 bg-white p-2 text-left text-xs text-slate-600 transition-colors hover:border-slate-400"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium text-slate-900">{o.external_ref}</span>
        <OnTimeMark order={o} />
      </span>
      {showStatus && <QcOrderStatusBadge status={o.status} className="self-start" />}
      <span className="num">
        {t('netops.qc.itemsCount', { count: f.number(itemQty(o)) })} · {t('netops.qc.promiseShort', { min: f.number(o.promise_minutes) })}
        {showStore && o.dark_store_code && <> · {o.dark_store_code}</>}
      </span>
      <span className="num">
        {t('netops.qc.etaShort', { time: f.time(o.eta_at) })} · {t('netops.qc.promisedShort', { time: f.time(o.promised_at) })}
      </span>
      {(o.rider_name || o.batch_id) && (
        <span className="flex min-w-0 items-center gap-1">
          <BikeIcon className="size-3 shrink-0 text-slate-400" aria-hidden />
          <span className="truncate">{o.rider_name ?? t('netops.qc.noRider')}</span>
          {o.batch_id && <span className="shrink-0 font-mono text-2xs text-slate-500">#{o.batch_id.slice(0, 6)}</span>}
        </span>
      )}
      {(o.parent_order_id || o.allocation?.split || subs > 0) && (
        <span className="mt-0.5 flex flex-wrap gap-1">
          {(o.parent_order_id || o.allocation?.split) && <Badge tone="violet">{t('netops.qc.split')}</Badge>}
          {subs > 0 && <Badge tone="info">{t('netops.qc.substitutionsCount', { count: subs })}</Badge>}
        </span>
      )}
    </button>
  );
}
