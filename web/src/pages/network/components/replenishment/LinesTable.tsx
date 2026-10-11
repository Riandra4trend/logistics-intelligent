// Replenishment lines (LG-FR-90): quantity per destination × SKU, paginated, with filters in the URL.
import { useMemo } from 'react';
import { RotateCcwIcon } from 'lucide-react';
import { useReplenishmentLines } from '@/api/hooks/networkPlanning';
import type { ReplenishmentLine, ReplenishmentPlan, SiteKind } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, Select } from '@/components/ui/form';
import { Toolbar } from '@/components/ui/layout';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { CodeName, TempZoneBadge } from '../badges';
import { useSiteIndex, useSkuIndex, useUrlParams } from '../hooks';
import { intParam, PAGE_SIZES } from '../networkUtils';

const DEST_KIND: Record<ReplenishmentPlan['kind'], SiteKind[]> = {
  store_replenishment: ['store'],
  dark_store_restock: ['dark_store'],
  emergency: ['store', 'dark_store'],
};

export function LinesTable({ plan }: { plan: ReplenishmentPlan }) {
  const { t } = useI18n();
  const f = useFormat();
  const [params, update] = useUrlParams();
  const dest = params.get('dest') ?? '';
  const sku = params.get('sku') ?? '';
  const page = intParam(params.get('page'), 1);
  const pageSize = intParam(params.get('size'), 50, 1, 500);
  const query = useReplenishmentLines(plan.id, {
    destination_id: dest || undefined,
    sku_id: sku || undefined,
    page,
    page_size: pageSize,
  });
  const sites = useSiteIndex();
  const skus = useSkuIndex();
  const destOptions = useMemo(
    () => sites.sites.filter((s) => DEST_KIND[plan.kind].includes(s.kind) || s.id === dest).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
    [sites.sites, plan.kind, dest],
  );
  const filtered = !!dest || !!sku;

  const columns = useMemo<Column<ReplenishmentLine>[]>(() => {
    const n1 = (v: number | null | undefined) => f.number(v, 1);
    return [
      {
        key: 'dest',
        header: t('net.repl.colDestination'),
        cell: (r) => <CodeName code={r.destination_code} name={sites.byId.get(r.destination_id)?.name} className="max-w-48" />,
      },
      {
        key: 'source',
        header: t('net.repl.colSource'),
        cell: (r) => <CodeName code={r.source_code} name={r.source_id ? sites.byId.get(r.source_id)?.name : null} className="max-w-40" />,
      },
      {
        key: 'sku',
        header: t('net.common.sku'),
        cell: (r) => <CodeName code={r.sku_code} name={skus.byId.get(r.sku_id)?.name} className="max-w-56" />,
      },
      { key: 'zone', header: t('net.skus.tempZoneShort'), cell: (r) => <TempZoneBadge zone={r.temp_zone} /> },
      { key: 'forecast', header: t('net.repl.colForecast'), align: 'right', cell: (r) => n1(r.forecast) },
      { key: 'safety', header: t('net.repl.colSafety'), align: 'right', cell: (r) => n1(r.safety_stock) },
      { key: 'on_hand', header: t('net.inv.onHand'), align: 'right', cell: (r) => n1(r.on_hand) },
      { key: 'in_transit', header: t('net.inv.inTransit'), align: 'right', cell: (r) => n1(r.in_transit) },
      { key: 'raw', header: t('net.repl.colRawQty'), align: 'right', cell: (r) => n1(r.raw_qty) },
      {
        key: 'qty',
        header: t('net.repl.colQty'),
        align: 'right',
        cell: (r) => <span className={r.qty > 0 ? 'font-semibold text-slate-900' : 'text-slate-500'}>{f.number(r.qty)}</span>,
      },
      { key: 'cases', header: t('net.repl.colCases'), align: 'right', cell: (r) => f.number(r.cases) },
      {
        key: 'note',
        header: t('common.notes'),
        cell: (r) => (
          <span className="flex flex-wrap items-center gap-1.5">
            {r.capped_by_shelf && <Badge tone="warning">{t('net.repl.cappedByShelf')}</Badge>}
            {r.note && <span className="text-xs text-slate-600">{r.note}</span>}
          </span>
        ),
      },
    ];
  }, [t, f, sites.byId, skus.byId]);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-slate-600">{t('net.repl.linesFormula')}</p>
      <Toolbar>
        <Field label={t('net.repl.colDestination')} className="w-64">
          <Select
            value={dest}
            onChange={(e) => update({ dest: e.target.value, page: null })}
            placeholder={plan.kind === 'dark_store_restock' ? t('net.repl.allDarkStores') : t('net.repl.allStores')}
            disabled={sites.query.isPending}
            options={destOptions}
          />
        </Field>
        <Field label={t('net.common.sku')} className="w-64">
          <Select
            value={sku}
            onChange={(e) => update({ sku: e.target.value, page: null })}
            placeholder={t('net.common.allSkus')}
            disabled={skus.query.isPending}
            options={skus.skus.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </Field>
        {filtered && (
          <Button variant="ghost" className="mb-0.5" icon={<RotateCcwIcon className="size-3.5" />} onClick={() => update({ dest: null, sku: null, page: null })}>
            {t('common.reset')}
          </Button>
        )}
      </Toolbar>
      <DataTable
        dense
        columns={columns}
        rows={query.data?.items}
        rowKey={(r) => `${r.destination_id}:${r.sku_id}`}
        isLoading={query.isPending}
        isFetching={query.isFetching}
        error={query.error}
        onRetry={() => void query.refetch()}
        caption={t('net.repl.linesCaption')}
        emptyTitle={filtered ? t('common.emptyFiltered') : t('net.repl.linesEmpty')}
        className="max-h-[640px]"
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
    </div>
  );
}
