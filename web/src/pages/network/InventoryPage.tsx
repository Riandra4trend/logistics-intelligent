import { useMemo } from 'react';
import { RotateCcwIcon } from 'lucide-react';
import { useInventory } from '@/api/hooks/networkCore';
import type { InventoryLevel } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Checkbox, Field, Input, Select } from '@/components/ui/form';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { useNow } from '@/lib/hooks';
import { CodeName, FreshnessBadge } from './components/badges';
import { useSiteIndex, useSkuIndex, useTzFormat, useUrlParams } from './components/hooks';
import { FreshnessPanel } from './components/inventory/FreshnessPanel';
import { intParam, numParam, PAGE_SIZES } from './components/networkUtils';

const DEFAULT_LOW_COVER = 2;

/** LG-FR-81: stock per site × SKU with freshness of the WMS / ERP feed. Filters live in the URL. */
export default function InventoryPage() {
  const { t } = useI18n();
  const fmt = useTzFormat();
  const [params, update] = useUrlParams();
  const siteId = params.get('site') ?? '';
  const skuId = params.get('sku') ?? '';
  const staleRaw = params.get('stale');
  const stale = staleRaw === 'true' ? true : staleRaw === 'false' ? false : undefined;
  const lowThreshold = Math.max(0, numParam(params.get('low')) ?? DEFAULT_LOW_COVER);
  const lowOnly = params.get('lowonly') === '1';
  const page = intParam(params.get('page'), 1);
  const pageSize = intParam(params.get('size'), 50, 1, 500);

  const query = useInventory({
    site_id: siteId || undefined,
    sku_id: skuId || undefined,
    stale,
    below_cover_days: lowOnly ? lowThreshold : undefined,
    page,
    page_size: pageSize,
  });
  const sites = useSiteIndex();
  const skus = useSkuIndex();
  const now = useNow(15_000);
  const elapsed = query.dataUpdatedAt ? Math.max(0, (now - query.dataUpdatedAt) / 1000) : 0;
  const filtered = !!siteId || !!skuId || staleRaw !== null || lowOnly;

  const columns = useMemo<Column<InventoryLevel>[]>(() => {
    const n = (v: number | null | undefined) => fmt().number(v, 1);
    const isLow = (r: InventoryLevel) => r.days_of_cover !== null && r.days_of_cover < lowThreshold;
    return [
      {
        key: 'site',
        header: t('common.site'),
        cell: (r) => <CodeName code={r.site_code} name={sites.byId.get(r.site_id)?.name} className="max-w-48" />,
      },
      { key: 'sku', header: t('net.common.sku'), cell: (r) => <CodeName code={r.sku_code} name={r.sku_name} className="max-w-64" /> },
      { key: 'on_hand', header: t('net.inv.onHand'), align: 'right', cell: (r) => n(r.on_hand) },
      { key: 'in_transit', header: t('net.inv.inTransit'), align: 'right', cell: (r) => n(r.in_transit) },
      { key: 'reserved', header: t('net.inv.reserved'), align: 'right', cell: (r) => n(r.reserved) },
      { key: 'available', header: t('net.inv.available'), align: 'right', cell: (r) => <span className="font-medium text-slate-900">{n(r.available)}</span> },
      { key: 'shelf', header: t('net.inv.shelfCapacity'), align: 'right', cell: (r) => n(r.shelf_capacity) },
      {
        key: 'cover',
        header: t('net.inv.daysOfCover'),
        align: 'right',
        cell: (r) => (
          <span className={cn(isLow(r) && 'font-semibold text-red-700')} title={isLow(r) ? t('net.inv.lowCoverTitle', { days: lowThreshold }) : undefined}>
            {fmt().number(r.days_of_cover, 1)}
          </span>
        ),
      },
      {
        key: 'updated',
        header: t('net.inv.updatedAt'),
        cell: (r) => {
          const f = fmt(sites.byId.get(r.site_id)?.timezone);
          return (
            <span className="flex flex-col leading-tight">
              <span className="num whitespace-nowrap">{f.dateTime(r.updated_at)}</span>
              <span className="num text-xs text-slate-500">{t('net.inv.ageAgo', { age: f.age(r.age_s + elapsed) })}</span>
            </span>
          );
        },
      },
      { key: 'fresh', header: t('net.inv.freshness'), cell: (r) => <FreshnessBadge stale={r.stale} /> },
    ];
  }, [t, fmt, sites.byId, elapsed, lowThreshold]);

  return (
    <PageContainer wide>
      <PageHeader title={t('nav.inventory')} subtitle={t('net.inv.subtitle')} />
      <Toolbar>
        <Field label={t('common.site')} className="w-60">
          <Select
            value={siteId}
            onChange={(e) => update({ site: e.target.value, page: null })}
            placeholder={t('net.common.allSites')}
            disabled={sites.query.isPending}
            options={sites.sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </Field>
        <Field label={t('net.common.sku')} className="w-60">
          <Select
            value={skuId}
            onChange={(e) => update({ sku: e.target.value, page: null })}
            placeholder={t('net.common.allSkus')}
            disabled={skus.query.isPending}
            options={skus.skus.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </Field>
        <Field label={t('net.inv.freshness')} className="w-44">
          <Select
            value={staleRaw === 'true' || staleRaw === 'false' ? staleRaw : ''}
            onChange={(e) => update({ stale: e.target.value, page: null })}
            placeholder={t('net.inv.freshAll')}
            options={[
              { value: 'true', label: t('net.inv.staleOnlyOption') },
              { value: 'false', label: t('net.inv.freshOnlyOption') },
            ]}
          />
        </Field>
        <Field label={t('net.inv.lowCoverThreshold')} className="w-36">
          <Input
            type="number"
            min={0}
            step={0.5}
            value={params.get('low') ?? String(DEFAULT_LOW_COVER)}
            onChange={(e) => {
              const low = e.target.value === String(DEFAULT_LOW_COVER) ? null : e.target.value;
              // the threshold only changes the result set (and so the page) when it is used as a filter
              update(lowOnly ? { low, page: null } : { low });
            }}
          />
        </Field>
        <div className="pb-1.5">
          <Checkbox
            checked={lowOnly}
            onChange={(e) => update({ lowonly: e.target.checked ? '1' : null, page: null })}
            label={t('net.inv.lowCoverOnly', { days: lowThreshold })}
          />
        </div>
        {filtered && (
          <Button
            variant="ghost"
            icon={<RotateCcwIcon className="size-3.5" />}
            onClick={() => update({ site: null, sku: null, stale: null, lowonly: null, low: null, page: null })}
          >
            {t('common.reset')}
          </Button>
        )}
      </Toolbar>
      <p className="-mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
        <span>
          <span className="font-semibold text-red-700">{t('net.inv.legendLowCoverLabel')}</span>
          {': '}
          {t('net.inv.legendLowCover', { days: lowThreshold })}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-5 rounded-sm border border-red-100 bg-red-50" />
          {t('net.inv.legendStaleRow')}
        </span>
      </p>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <DataTable
          dense
          columns={columns}
          rows={query.data?.items}
          rowKey={(r) => `${r.site_id}:${r.sku_id}`}
          isLoading={query.isPending}
          isFetching={query.isFetching}
          error={query.error}
          onRetry={() => void query.refetch()}
          rowClassName={(r) => (r.stale ? 'bg-red-50/60' : undefined)}
          caption={t('nav.inventory')}
          emptyTitle={filtered ? t('common.emptyFiltered') : t('net.inv.empty')}
          emptyDescription={filtered ? undefined : t('net.inv.emptyHint')}
          className="max-h-[calc(100vh-14rem)]"
          pagination={
            query.data
              ? {
                  page,
                  pageSize,
                  total: query.data.total,
                  pageSizeOptions: PAGE_SIZES,
                  onPageChange: (p) => update({ page: p === 1 ? null : p }),
                  onPageSizeChange: (s) => update({ size: s === 50 ? null : s, page: null }),
                }
              : undefined
          }
        />
        <FreshnessPanel sitesById={sites.byId} selectedSiteId={siteId} onSelectSite={(id) => update({ site: id, page: null })} />
      </div>
    </PageContainer>
  );
}
