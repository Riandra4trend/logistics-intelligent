import { useMemo, useState } from 'react';
import { ArrowLeftRightIcon, ArrowRightIcon, CheckIcon, XIcon } from 'lucide-react';
import { useDecideTransfer, useSuggestTransfers, useTransfers } from '@/api/hooks/networkPlanning';
import type { ID, TransferSuggestion } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { TransferStatusBadge } from '@/components/domain/statusBadges';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Dialog } from '@/components/ui/Dialog';
import { SearchInput, Segmented } from '@/components/ui/form';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { MultiSelect } from '@/components/ui/Popover';
import { toast } from '@/components/ui/toast';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { useSearchParamState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { SiteLabel, useSiteIndex, useSkuIndex, type SiteIndex, type SkuIndex } from './components/sites';
import { ReadOnlyBadge, SectionHeader } from './components/ui';

const FILTERS = ['suggested', 'approved', 'rejected', 'done', 'all'] as const;
type Filter = (typeof FILTERS)[number];

interface Totals {
  count: number;
  qty: number;
  cost: number;
  lost: number;
  saving: number;
}
type Row = { kind: 'item'; t: TransferSuggestion } | { kind: 'total'; totals: Totals };

/** Positive saving = transfer is cheaper than the expected lost sales. */
function savingClass(v: number) {
  return v > 0 ? 'text-green-700' : v < 0 ? 'text-red-700' : 'text-slate-600';
}

/** LG-FR-110: inter-site stock transfer suggestions (suggest, review saving, approve / reject). */
export default function TransfersPage() {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const confirm = useConfirm();
  const [filter, setFilter] = useSearchParamState<Filter>('status', 'suggested', FILTERS);
  const [search, setSearch] = useState('');
  const [suggestOpen, setSuggestOpen] = useState(false);
  const index = useSiteIndex();
  const skus = useSkuIndex();
  const list = useTransfers(filter === 'all' ? {} : { status: filter });
  const decide = useDecideTransfer();

  const term = search.trim().toLowerCase();
  const items = useMemo(() => {
    if (!list.data) return undefined;
    if (!term) return list.data;
    return list.data.filter((x) => {
      const hay = [
        x.sku_code,
        skus.byId.get(x.sku_id)?.name ?? '',
        x.from_site_code,
        index.byId.get(x.from_site_id)?.name ?? '',
        x.to_site_code,
        index.byId.get(x.to_site_id)?.name ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(term);
    });
  }, [list.data, term, skus, index]);

  const rows = useMemo<Row[] | undefined>(() => {
    if (!items) return undefined;
    if (items.length === 0) return [];
    const totals = items.reduce<Totals>(
      (a, x) => ({ count: a.count + 1, qty: a.qty + x.qty, cost: a.cost + x.transfer_cost, lost: a.lost + x.expected_lost_sales, saving: a.saving + x.saving }),
      { count: 0, qty: 0, cost: 0, lost: 0, saving: 0 },
    );
    return [...items.map((x): Row => ({ kind: 'item', t: x })), { kind: 'total', totals }];
  }, [items]);

  const run = (x: TransferSuggestion, decision: 'approve' | 'reject') =>
    decide.mutate(
      { id: x.id, decision },
      {
        onSuccess: (next) =>
          toast.success(
            t(decision === 'approve' ? 'netops.tr.approvedToast' : 'netops.tr.rejectedToast', {
              sku: next.sku_code,
              from: next.from_site_code,
              to: next.to_site_code,
            }),
          ),
      },
    );

  const onReject = async (x: TransferSuggestion) => {
    const ok = await confirm({
      title: t('netops.tr.rejectTitle'),
      message: t('netops.tr.rejectMessage', { qty: f.number(x.qty), sku: x.sku_code, from: x.from_site_code, to: x.to_site_code }),
      tone: 'danger',
      confirmLabel: t('netops.tr.reject'),
    });
    if (ok) run(x, 'reject');
  };

  const num = (r: Row, pick: (x: TransferSuggestion) => number) => (r.kind === 'item' ? pick(r.t) : null);

  const columns: Column<Row>[] = [
    {
      key: 'route',
      header: t('netops.tr.route'),
      cell: (r) =>
        r.kind === 'total' ? (
          <span className="font-semibold text-slate-900">{t('netops.tr.totalRow', { count: f.number(r.totals.count) })}</span>
        ) : (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <SiteLabel id={r.t.from_site_id} code={r.t.from_site_code} index={index} showName={false} />
            <ArrowRightIcon className="size-3.5 text-slate-400" aria-hidden />
            <span className="sr-only">{t('netops.common.to')}</span>
            <SiteLabel id={r.t.to_site_id} code={r.t.to_site_code} index={index} showName={false} />
          </span>
        ),
      sortValue: (r) => (r.kind === 'item' ? `${r.t.from_site_code}>${r.t.to_site_code}` : null),
    },
    {
      key: 'sku',
      header: t('netops.tr.sku'),
      cell: (r) => (r.kind === 'item' ? <SkuCell id={r.t.sku_id} code={r.t.sku_code} skus={skus} /> : null),
      sortValue: (r) => (r.kind === 'item' ? r.t.sku_code : null),
    },
    {
      key: 'qty',
      header: t('netops.tr.qty'),
      align: 'right',
      cell: (r) => <span className={cn(r.kind === 'total' && 'font-semibold')}>{f.number(r.kind === 'item' ? r.t.qty : r.totals.qty)}</span>,
      sortValue: (r) => num(r, (x) => x.qty),
    },
    {
      key: 'cost',
      header: t('netops.tr.transferCost'),
      align: 'right',
      cell: (r) => <span className={cn(r.kind === 'total' && 'font-semibold')}>{f.money(r.kind === 'item' ? r.t.transfer_cost : r.totals.cost)}</span>,
      sortValue: (r) => num(r, (x) => x.transfer_cost),
    },
    {
      key: 'lost',
      header: t('netops.tr.lostSales'),
      align: 'right',
      cell: (r) => <span className={cn(r.kind === 'total' && 'font-semibold')}>{f.money(r.kind === 'item' ? r.t.expected_lost_sales : r.totals.lost)}</span>,
      sortValue: (r) => num(r, (x) => x.expected_lost_sales),
    },
    {
      key: 'saving',
      header: t('netops.tr.saving'),
      align: 'right',
      cell: (r) => {
        const v = r.kind === 'item' ? r.t.saving : r.totals.saving;
        return <span className={cn('font-medium', savingClass(v), r.kind === 'total' && 'font-semibold')}>{f.moneyDelta(v)}</span>;
      },
      sortValue: (r) => num(r, (x) => x.saving),
    },
    {
      key: 'status',
      header: t('common.status'),
      cell: (r) => (r.kind === 'item' ? <TransferStatusBadge status={r.t.status} /> : null),
      sortValue: (r) => (r.kind === 'item' ? tOr(`enum.transferStatus.${r.t.status}`, r.t.status) : null),
    },
    {
      key: 'created',
      header: t('common.createdAt'),
      cell: (r) => (r.kind === 'item' ? <span className="num whitespace-nowrap">{f.dateTime(r.t.created_at)}</span> : null),
      sortValue: (r) => (r.kind === 'item' ? r.t.created_at : null),
    },
    ...(editable
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">{t('common.actions')}</span>,
            align: 'right' as const,
            cell: (r: Row) => {
              if (r.kind !== 'item' || r.t.status !== 'suggested') return null;
              const busy = decide.isPending && decide.variables?.id === r.t.id;
              return (
                <span className="inline-flex items-center justify-end gap-1">
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<CheckIcon className="size-3.5" aria-hidden />}
                    loading={busy && decide.variables?.decision === 'approve'}
                    disabled={busy}
                    onClick={() => run(r.t, 'approve')}
                    aria-label={t('netops.tr.approveAria', { sku: r.t.sku_code, from: r.t.from_site_code, to: r.t.to_site_code })}
                  >
                    {t('netops.tr.approve')}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<XIcon className="size-3.5" aria-hidden />}
                    loading={busy && decide.variables?.decision === 'reject'}
                    disabled={busy}
                    onClick={() => void onReject(r.t)}
                    aria-label={t('netops.tr.rejectAria', { sku: r.t.sku_code, from: r.t.from_site_code, to: r.t.to_site_code })}
                  >
                    {t('netops.tr.reject')}
                  </Button>
                </span>
              );
            },
          },
        ]
      : []),
  ];

  const filtered = !!term;
  return (
    <PageContainer>
      <PageHeader
        title={t('nav.transfers')}
        subtitle={t('netops.tr.subtitle')}
        actions={
          editable ? (
            <Button variant="primary" icon={<ArrowLeftRightIcon className="size-4" aria-hidden />} onClick={() => setSuggestOpen(true)}>
              {t('netops.tr.suggest')}
            </Button>
          ) : (
            <ReadOnlyBadge />
          )
        }
      />
      <Toolbar>
        <Segmented
          label={t('common.status')}
          value={filter}
          onChange={setFilter}
          options={FILTERS.map((s) => ({ value: s, label: s === 'all' ? t('common.all') : tOr(`enum.transferStatus.${s}`, s) }))}
        />
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t('netops.tr.searchPlaceholder')}
          aria-label={t('netops.tr.searchPlaceholder')}
          clearLabel={t('common.clear')}
          className="w-72"
        />
      </Toolbar>
      <section className="flex flex-col gap-2" aria-labelledby="netops-transfers">
        <SectionHeader
          id="netops-transfers"
          title={t('netops.tr.listTitle')}
          subtitle={items ? t('netops.tr.count', { count: f.number(items.length) }) : undefined}
        />
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => (r.kind === 'item' ? r.t.id : 'total')}
          rowClassName={(r) => (r.kind === 'total' ? 'bg-slate-50 border-t-2 border-t-slate-200' : undefined)}
          isLoading={list.isPending}
          isFetching={list.isFetching}
          error={list.error}
          onRetry={() => void list.refetch()}
          caption={t('netops.tr.listTitle')}
          emptyTitle={filtered ? t('common.emptyFiltered') : filter === 'suggested' ? t('netops.tr.emptySuggested') : t('netops.tr.empty')}
          emptyDescription={!filtered && filter === 'suggested' ? (editable ? t('netops.tr.emptySuggestedHint') : t('netops.tr.emptyReadOnlyHint')) : undefined}
          emptyAction={
            !filtered && filter === 'suggested' && editable ? (
              <Button size="sm" icon={<ArrowLeftRightIcon className="size-3.5" aria-hidden />} onClick={() => setSuggestOpen(true)}>
                {t('netops.tr.suggest')}
              </Button>
            ) : undefined
          }
        />
        {rows && rows.length > 0 && <p className="text-xs text-slate-500">{t('netops.tr.savingHint')}</p>}
      </section>
      {editable && (
        <SuggestDialog
          open={suggestOpen}
          onClose={() => setSuggestOpen(false)}
          index={index}
          skus={skus}
          onDone={() => {
            setSuggestOpen(false);
            setFilter('suggested');
          }}
        />
      )}
    </PageContainer>
  );
}

function SkuCell({ id, code, skus }: { id: ID; code: string; skus: SkuIndex }) {
  const name = skus.byId.get(id)?.name;
  return (
    <span className="flex min-w-0 flex-col">
      <span className="font-medium whitespace-nowrap text-slate-900">{code}</span>
      {name && <span className="truncate text-xs text-slate-500">{name}</span>}
    </span>
  );
}

/** POST /network/transfers/suggest with optional SKU / site filters. */
function SuggestDialog({
  open,
  onClose,
  index,
  skus,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  index: SiteIndex;
  skus: SkuIndex;
  onDone: () => void;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const suggest = useSuggestTransfers();
  const [skuIds, setSkuIds] = useState<string[]>([]);
  const [siteIds, setSiteIds] = useState<string[]>([]);

  // The optimizer moves stock between stores and between dark stores.
  const siteOptions = useMemo(
    () =>
      index.list
        .filter((s) => s.is_active && (s.kind === 'store' || s.kind === 'dark_store'))
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.code.localeCompare(b.code))
        .map((s) => ({ value: s.id, label: `${s.code} · ${s.name} (${tOr(`enum.siteKind.${s.kind}`, s.kind)})` })),
    [index.list, tOr],
  );
  const skuOptions = useMemo(
    () =>
      skus.list
        .filter((s) => s.is_active)
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
    [skus.list],
  );

  const submit = () =>
    suggest.mutate(
      { ...(skuIds.length ? { sku_ids: skuIds } : {}), ...(siteIds.length ? { site_ids: siteIds } : {}) },
      {
        onSuccess: (list) => {
          if (list.length > 0) {
            const saving = list.reduce((s, x) => s + x.saving, 0);
            toast.success(t('netops.tr.suggestedToast', { count: f.number(list.length), saving: f.money(saving) }));
          } else {
            toast.info(t('netops.tr.suggestedNone'));
          }
          onDone();
        },
      },
    );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!suggest.isPending}
      title={t('netops.tr.suggestTitle')}
      description={t('netops.tr.suggestDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={suggest.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={<ArrowLeftRightIcon className="size-4" aria-hidden />} loading={suggest.isPending} onClick={submit}>
            {t('netops.tr.suggestRun')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-700" aria-hidden>
            {t('netops.tr.sku')} <span className="font-normal text-slate-500">({t('common.optional')})</span>
          </span>
          <MultiSelect
            label={t('netops.tr.sku')}
            options={skuOptions}
            value={skuIds}
            onChange={setSkuIds}
            allLabel={t('netops.tr.allSkus')}
            clearLabel={t('common.clearSelection')}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-700" aria-hidden>
            {t('netops.tr.sites')} <span className="font-normal text-slate-500">({t('common.optional')})</span>
          </span>
          <MultiSelect
            label={t('netops.tr.sites')}
            options={siteOptions}
            value={siteIds}
            onChange={setSiteIds}
            allLabel={t('netops.tr.allSites')}
            clearLabel={t('common.clearSelection')}
          />
        </div>
        <Notice tone="neutral" title={t('netops.tr.ruleLabel')}>
          {t('netops.tr.rule')}
        </Notice>
      </div>
    </Dialog>
  );
}
