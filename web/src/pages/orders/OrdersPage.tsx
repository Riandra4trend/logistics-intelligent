// /orders: filterable, paginated order list (LG-FR-04/05/10). All filters live in the URL.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileUpIcon, PlusIcon, RefreshCwIcon } from 'lucide-react';
import { useOrders } from '@/api/hooks/orders';
import { useWaves } from '@/api/hooks/planning';
import type { OrderListQuery } from '@/api/payloads';
import { useDepot } from '@/context/DepotContext';
import { usePermissions } from '@/auth/usePermissions';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { useDebouncedValue } from '@/lib/hooks';
import { PageContainer, PageHeader } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { Notice } from '@/components/ui/misc';
import { Button } from '@/components/ui/Button';
import { ButtonLink } from './shared/ButtonLink';
import { OrderFilters } from './list/OrderFilters';
import { useOrderColumns } from './list/orderColumns';
import { PAGE_SIZE_OPTIONS, hasActiveFilters, useOrderListParams, type ParamPatch } from './list/listParams';

export default function OrdersPage() {
  const { t } = useI18n();
  const f = useFormat();
  const navigate = useNavigate();
  const { canEdit } = usePermissions();
  const { depotId, date, setDate } = useDepot();
  const { params, update } = useOrderListParams();
  const columns = useOrderColumns();

  // A shared link carries ?date=…: apply it to the top-bar date once, and hold the query until it is applied.
  const urlDateRef = useRef<string | null>(params.date);
  const waitingForUrlDate = urlDateRef.current !== null && urlDateRef.current !== date;
  useEffect(() => {
    if (urlDateRef.current && urlDateRef.current !== date) setDate(urlDateRef.current);
    // Mount only: later top-bar changes win over the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const waves = useWaves(depotId ?? undefined, date);

  const query: OrderListQuery = {
    depot_id: depotId ?? undefined,
    date: params.allDates ? undefined : date,
    status: params.statuses,
    service_type: params.serviceType || undefined,
    q: params.q || undefined,
    at_risk: params.atRisk || undefined,
    wave_id: params.waveId || undefined,
    page: params.page,
    page_size: params.pageSize,
  };
  const orders = useOrders(query, !!depotId && !waitingForUrlDate);
  const total = orders.data?.total ?? 0;

  // Keep the URL consistent with the top-bar date, drop a wave that does not exist on that date and
  // clamp the page after the result shrank. One effect → one URL update per commit.
  useEffect(() => {
    if (waitingForUrlDate) return;
    urlDateRef.current = null;
    const patch: ParamPatch = {};
    let keepPage = true;
    const wantDate = params.allDates ? null : date;
    if (params.date !== wantDate) {
      patch.date = wantDate;
      if (params.date !== null && wantDate !== null) keepPage = false;
    }
    if (params.waveId && (params.allDates || (waves.data && !waves.data.some((w) => w.id === params.waveId)))) {
      patch.wave_id = null;
      keepPage = false;
    }
    const data = orders.data;
    if (keepPage && data && !orders.isPlaceholderData && data.total > 0) {
      const lastPage = Math.max(1, Math.ceil(data.total / params.pageSize));
      if (params.page > lastPage) patch.page = String(lastPage);
    }
    if (Object.keys(patch).length > 0) update(patch, keepPage);
  }, [waitingForUrlDate, date, params.allDates, params.date, params.waveId, params.page, params.pageSize, waves.data, orders.data, orders.isPlaceholderData, update]);

  // Debounced free-text search → URL.
  const [searchText, setSearchText] = useState(params.q);
  const debouncedSearch = useDebouncedValue(searchText.trim(), 350);
  useEffect(() => {
    if (debouncedSearch !== params.q) update({ q: debouncedSearch });
    // Only react to typing; the URL is the source of truth otherwise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const resetFilters = () => {
    setSearchText('');
    update({ status: null, service_type: null, q: null, at_risk: null, wave_id: null, all_dates: null });
  };

  const filtered = hasActiveFilters(params);
  const scope = params.allDates ? t('orders.subtitleAllDates') : t('orders.subtitleDate', { date: f.date(date, 'long') });
  const countLabel = total === 1 ? t('orders.totalCountOne') : t('orders.totalCount', { count: f.number(total) });
  const subtitle = orders.data ? `${scope} · ${countLabel}` : scope;

  return (
    <PageContainer className="h-full min-h-0">
      <PageHeader
        title={t('orders.title')}
        subtitle={subtitle}
        actions={
          canEdit('orders') && (
            <>
              <ButtonLink to="/orders/import" icon={<FileUpIcon className="size-4" aria-hidden />}>
                {t('orders.importCsv')}
              </ButtonLink>
              <ButtonLink to="/orders/new" variant="primary" icon={<PlusIcon className="size-4" aria-hidden />}>
                {t('orders.new')}
              </ButtonLink>
            </>
          )
        }
      />
      <OrderFilters
        params={params}
        update={update}
        searchText={searchText}
        onSearchTextChange={setSearchText}
        waves={waves}
        onReset={resetFilters}
      />
      {orders.isError && orders.data && (
        <Notice
          tone="warning"
          title={t('orders.refreshFailed')}
          action={
            <Button size="sm" variant="secondary" icon={<RefreshCwIcon className="size-3.5" aria-hidden />} onClick={() => void orders.refetch()}>
              {t('common.retry')}
            </Button>
          }
        />
      )}
      <DataTable
        className="min-h-[320px] flex-1"
        columns={columns}
        rows={orders.data?.items}
        rowKey={(o) => o.id}
        isLoading={orders.isPending}
        isFetching={orders.isFetching}
        error={orders.error}
        onRetry={() => void orders.refetch()}
        onRowClick={(o) => navigate(`/orders/${encodeURIComponent(o.id)}`)}
        caption={t('orders.tableCaption')}
        emptyTitle={
          filtered ? t('orders.empty.filtered') : params.allDates ? t('orders.empty.titleAll') : t('orders.empty.title', { date: f.date(date, 'long') })
        }
        emptyDescription={filtered ? t('orders.empty.filteredHint') : canEdit('orders') ? t('orders.empty.hint') : undefined}
        emptyAction={
          filtered ? (
            <Button size="sm" variant="secondary" onClick={resetFilters}>
              {t('orders.filter.reset')}
            </Button>
          ) : canEdit('orders') ? (
            <ButtonLink to="/orders/new" size="sm" variant="primary" icon={<PlusIcon className="size-3.5" aria-hidden />}>
              {t('orders.new')}
            </ButtonLink>
          ) : undefined
        }
        pagination={{
          page: params.page,
          pageSize: params.pageSize,
          total,
          onPageChange: (p) => update({ page: String(p) }, true),
          onPageSizeChange: (size) => update({ page_size: String(size) }),
          pageSizeOptions: PAGE_SIZE_OPTIONS,
        }}
      />
    </PageContainer>
  );
}
