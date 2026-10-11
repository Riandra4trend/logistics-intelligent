// Allocation decision of a QcOrder (LG-FR-100/101): candidates with ETA and feasibility,
// substitutions and the split flag, plus the order lines.
import type { QcOrder } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { SiteLabel, type SiteIndex, type SkuIndex } from '../sites';
import { YesNo } from '../ui';
import { useReasonLabel } from './qcShared';

type Candidate = NonNullable<QcOrder['allocation']>['candidates'][number];
type Substitution = NonNullable<QcOrder['allocation']>['substitutions'][number];
type Item = QcOrder['items'][number];

export function AllocationDetails({ order, index }: { order: QcOrder; index: SiteIndex }) {
  const { t } = useI18n();
  const f = useFormat();
  const reasonLabel = useReasonLabel();
  const a = order.allocation;
  if (!a) return <p className="text-xs text-slate-500">{t('netops.qc.noAllocation')}</p>;

  const candidateCols: Column<Candidate>[] = [
    {
      key: 'site',
      header: t('netops.qc.darkStore'),
      cell: (c) => (
        <span className="inline-flex items-center gap-1.5">
          <SiteLabel id={c.site_id} code={c.site_code} index={index} showName={false} />
          {c.site_id === order.dark_store_id && <Badge tone="accent">{t('netops.qc.chosen')}</Badge>}
        </span>
      ),
    },
    { key: 'eta', header: t('netops.qc.etaMin'), align: 'right', cell: (c) => (c.eta_min !== null ? f.number(c.eta_min, 1) : EMPTY) },
    { key: 'feasible', header: t('netops.qc.feasible'), cell: (c) => <YesNo value={c.feasible} /> },
    { key: 'reason', header: t('common.reason'), cell: (c) => <span className="text-slate-700">{reasonLabel(c.reason) ?? EMPTY}</span> },
  ];
  const subCols: Column<Substitution>[] = [
    { key: 'sku', header: t('netops.qc.requestedSku'), cell: (s) => <span className="font-medium">{s.sku_code}</span> },
    { key: 'sub', header: t('netops.qc.substituteSku'), cell: (s) => s.substitute_code },
    { key: 'qty', header: t('netops.qc.qty'), align: 'right', cell: (s) => f.number(s.qty) },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <span className="num">{t('common.computeTime', { ms: f.number(a.decided_in_ms) })}</span>
        {a.split && <Badge tone="violet">{t('netops.qc.splitAcrossStores')}</Badge>}
      </div>
      <DataTable
        columns={candidateCols}
        rows={a.candidates}
        rowKey={(c) => c.site_id}
        dense
        stickyHeader={false}
        caption={t('netops.qc.candidates')}
        emptyTitle={t('netops.qc.noCandidates')}
      />
      {a.substitutions.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 className="text-xs font-semibold text-slate-700">{t('netops.qc.substitutions')}</h4>
          <DataTable
            columns={subCols}
            rows={a.substitutions}
            rowKey={(s) => `${s.sku_code}:${s.substitute_code}`}
            dense
            stickyHeader={false}
            caption={t('netops.qc.substitutions')}
          />
        </div>
      )}
    </div>
  );
}

export function OrderItems({ order, skus }: { order: QcOrder; skus: SkuIndex }) {
  const { t } = useI18n();
  const f = useFormat();
  // Lines carry no id: the position keeps row keys unique even for repeated SKU codes.
  const rows = order.items.map((i, n) => ({ ...i, n }));
  const cols: Column<Item & { n: number }>[] = [
    {
      key: 'sku',
      header: t('netops.qc.sku'),
      cell: (i) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium text-slate-900">{i.sku_code}</span>
          {skus.byCode.get(i.sku_code) && <span className="truncate text-xs text-slate-500">{skus.byCode.get(i.sku_code)?.name}</span>}
        </span>
      ),
    },
    { key: 'qty', header: t('netops.qc.qty'), align: 'right', cell: (i) => f.number(i.qty) },
    {
      key: 'sub',
      header: t('netops.qc.substitution'),
      cell: (i) => (i.substituted_from ? t('netops.qc.substitutedFrom', { sku: i.substituted_from }) : <span className="text-slate-500">{EMPTY}</span>),
    },
  ];
  return (
    <DataTable
      columns={cols}
      rows={rows}
      rowKey={(i) => `${i.n}:${i.sku_code}`}
      dense
      stickyHeader={false}
      caption={t('netops.qc.items')}
      emptyTitle={t('netops.qc.noItems')}
    />
  );
}
