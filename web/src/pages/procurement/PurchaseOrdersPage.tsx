import { useEffect, useMemo, useState } from 'react';
import { CheckIcon, PencilIcon, PlusIcon, RotateCcwIcon, SendIcon, ShoppingCartIcon, Trash2Icon, XIcon } from 'lucide-react';
import {
  useDeleteSupplierSku,
  usePatchPurchaseOrder,
  usePoAction,
  usePurchaseOrder,
  usePurchaseOrders,
  useReceivePurchaseOrder,
  useSaveSupplierSkus,
  useSuggestPurchaseOrders,
  useSupplierSkus,
} from '@/api/hooks/networkProcurement';
import type { PoAction } from '@/api/payloads';
import type { ID, PurchaseOrder, PurchaseOrderLine, SupplierSku, Weekday } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { PoStatusBadge } from '@/components/domain/statusBadges';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Dialog, Drawer } from '@/components/ui/Dialog';
import { Checkbox, Field, Input, Segmented, Select, Switch, Textarea } from '@/components/ui/form';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { MultiSelect } from '@/components/ui/Popover';
import { SkeletonBlock } from '@/components/ui/states';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useSearchParamState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { WeekdayPicker } from '@/pages/master/components/WeekdayPicker';
import { CodeName } from '@/pages/network/components/badges';
import { useSiteIndex, useSkuIndex, useUrlParams } from '@/pages/network/components/hooks';
import { ReadOnlyBadge, WeekdayChips } from '@/pages/network-ops/components/ui';
import { Stat } from './components/display';
import { StaffMessages } from './components/StaffMessages';

const TABS = ['orders', 'suppliers'] as const;
type Tab = (typeof TABS)[number];
const FILTERS = ['suggested', 'approved', 'sent', 'partially_received', 'received', 'all'] as const;
type Filter = (typeof FILTERS)[number];
const isFilter = (v: string | null): v is Filter => !!v && (FILTERS as readonly string[]).includes(v);
const OPEN_FOR_RECEIPT = ['approved', 'sent', 'partially_received'];

/** UC-07: purchase orders to suppliers ((R, S) policy per DC) and the supplier catalog (lead time, MOQ, order days). */
export default function PurchaseOrdersPage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const [tab, setTab] = useSearchParamState<Tab>('tab', 'orders', TABS);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [linkEdit, setLinkEdit] = useState<SupplierSku | 'new' | null>(null);
  return (
    <PageContainer wide>
      <PageHeader
        title={t('nav.purchaseOrders')}
        subtitle={t('proc.po.subtitle')}
        actions={
          editable ? (
            tab === 'orders' ? (
              <Button variant="primary" icon={<ShoppingCartIcon className="size-4" aria-hidden />} onClick={() => setSuggestOpen(true)}>
                {t('proc.po.suggest')}
              </Button>
            ) : (
              <Button variant="primary" icon={<PlusIcon className="size-4" aria-hidden />} onClick={() => setLinkEdit('new')}>
                {t('proc.sup.add')}
              </Button>
            )
          ) : (
            <ReadOnlyBadge />
          )
        }
      />
      <Tabs
        idBase="po"
        label={t('proc.po.tabsLabel')}
        value={tab}
        onChange={setTab}
        items={[
          { value: 'orders', label: t('proc.po.tabOrders') },
          { value: 'suppliers', label: t('proc.po.tabSuppliers') },
        ]}
      />
      <TabPanel idBase="po" value={tab}>
        {tab === 'orders' ? <OrdersTab editable={editable} /> : <SuppliersTab editable={editable} onEdit={setLinkEdit} />}
      </TabPanel>
      {suggestOpen && <SuggestDialog onClose={() => setSuggestOpen(false)} />}
      {linkEdit && <SupplierSkuDialog link={linkEdit === 'new' ? null : linkEdit} onClose={() => setLinkEdit(null)} />}
    </PageContainer>
  );
}

// ---- purchase orders ---------------------------------------------------------------------------------

function OrdersTab({ editable }: { editable: boolean }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const confirm = useConfirm();
  const [params, update] = useUrlParams();
  const statusRaw = params.get('status');
  const filter: Filter = isFilter(statusRaw) ? statusRaw : 'suggested';
  const dcId = params.get('dc') ?? '';
  const supplierId = params.get('supplier') ?? '';
  const [openId, setOpenId] = useState<ID | null>(null);
  const sites = useSiteIndex();
  const list = usePurchaseOrders({ status: filter === 'all' ? undefined : filter, dc_id: dcId || undefined, supplier_id: supplierId || undefined });
  const act = usePoAction();
  const dcs = useMemo(() => sites.sites.filter((s) => s.kind === 'dc' || s.kind === 'central_warehouse'), [sites.sites]);
  const suppliers = useMemo(() => sites.sites.filter((s) => s.kind === 'supplier'), [sites.sites]);
  const filtered = filter !== 'suggested' || !!dcId || !!supplierId;

  const run = async (po: PurchaseOrder, action: PoAction) => {
    if (action === 'cancel') {
      const ok = await confirm({ title: t('proc.po.cancelTitle'), message: t('proc.po.cancelMessage', { code: po.code }), tone: 'danger', confirmLabel: t('proc.po.cancel') });
      if (!ok) return;
    }
    act.mutate({ id: po.id, action }, { onSuccess: (next) => toast.success(t(`proc.po.${action}Toast`, { code: next.code })) });
  };

  const columns = useMemo<Column<PurchaseOrder>[]>(() => {
    const cols: Column<PurchaseOrder>[] = [
      { key: 'code', header: t('proc.po.colCode'), cell: (p) => <span className="font-medium whitespace-nowrap text-slate-900">{p.code}</span> },
      { key: 'supplier', header: t('proc.common.supplier'), cell: (p) => <CodeName code={p.supplier_code} name={p.supplier_name} className="max-w-48" /> },
      { key: 'dc', header: t('proc.po.colDc'), cell: (p) => <CodeName code={p.dc_code} name={p.dc_name} className="max-w-40" /> },
      {
        key: 'status',
        header: t('common.status'),
        cell: (p) => (
          <span className="flex flex-wrap items-center gap-1">
            <PoStatusBadge status={p.status} />
            {p.status === 'suggested' && <Badge tone="neutral">{tOr(`enum.poTrigger.${p.trigger}`, p.trigger)}</Badge>}
          </span>
        ),
      },
      { key: 'order', header: t('proc.po.colOrderDate'), cell: (p) => <span className="num whitespace-nowrap">{f.date(p.order_date)}</span> },
      { key: 'expected', header: t('proc.po.colExpected'), cell: (p) => <span className="num whitespace-nowrap">{f.date(p.expected_date)}</span> },
      {
        key: 'units',
        header: t('proc.po.colUnits'),
        align: 'right',
        cell: (p) => (
          <span className="flex flex-col items-end leading-tight">
            <span className="num">{t('proc.common.unitsN', { n: f.number(p.units) })}</span>
            <span className="text-xs text-slate-500">
              {p.received_units > 0 ? t('proc.po.receivedOf', { n: f.number(p.received_units) }) : t('proc.po.lineCount', { n: p.line_count })}
            </span>
          </span>
        ),
      },
      { key: 'value', header: t('proc.po.colValue'), align: 'right', cell: (p) => <span className="num font-medium">{f.money(p.total_value)}</span> },
    ];
    if (editable) {
      cols.push({
        key: 'actions',
        header: <span className="sr-only">{t('common.actions')}</span>,
        align: 'right',
        cell: (p) => {
          const busy = act.isPending && act.variables?.id === p.id;
          return (
            <span className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              {p.status === 'suggested' && (
                <Button size="xs" variant="secondary" icon={<CheckIcon className="size-3.5" aria-hidden />} disabled={busy} onClick={() => void run(p, 'approve')}>
                  {t('proc.po.approve')}
                </Button>
              )}
              {p.status === 'approved' && (
                <Button size="xs" variant="secondary" icon={<SendIcon className="size-3.5" aria-hidden />} disabled={busy} onClick={() => void run(p, 'send')}>
                  {t('proc.po.send')}
                </Button>
              )}
              {['suggested', 'approved', 'sent'].includes(p.status) && (
                <IconButton size="xs" label={t('proc.po.cancelAria', { code: p.code })} icon={<XIcon className="size-3.5" />} disabled={busy} onClick={() => void run(p, 'cancel')} />
              )}
            </span>
          );
        },
      });
    }
    return cols;
  }, [t, tOr, f, editable, act.isPending, act.variables]);

  return (
    <div className="flex flex-col gap-3">
      <Toolbar>
        <Segmented
          label={t('common.status')}
          value={filter}
          onChange={(v) => update({ status: v === 'suggested' ? null : v })}
          options={FILTERS.map((v) => ({ value: v, label: v === 'all' ? t('common.all') : tOr(`enum.poStatus.${v}`, v) }))}
        />
        <Field label={t('proc.po.colDc')} className="w-52">
          <Select value={dcId} onChange={(e) => update({ dc: e.target.value })} placeholder={t('proc.po.allDcs')} options={dcs.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />
        </Field>
        <Field label={t('proc.common.supplier')} className="w-60">
          <Select
            value={supplierId}
            onChange={(e) => update({ supplier: e.target.value })}
            placeholder={t('proc.po.allSuppliers')}
            options={suppliers.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </Field>
        {filtered && (
          <Button variant="ghost" icon={<RotateCcwIcon className="size-3.5" />} onClick={() => update({ status: null, dc: null, supplier: null })}>
            {t('common.reset')}
          </Button>
        )}
      </Toolbar>
      <DataTable
        dense
        columns={columns}
        rows={list.data}
        rowKey={(p) => p.id}
        isLoading={list.isPending}
        isFetching={list.isFetching}
        error={list.error}
        onRetry={() => void list.refetch()}
        onRowClick={(p) => setOpenId(p.id)}
        selectedKey={openId}
        caption={t('proc.po.tabOrders')}
        emptyTitle={filtered ? t('common.emptyFiltered') : t('proc.po.empty')}
        emptyDescription={filtered ? undefined : t('proc.po.emptyHint')}
      />
      <p className="text-xs text-slate-500">{t('proc.po.policyHint')}</p>
      {openId && <PoDrawer id={openId} editable={editable} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function breakdownText(ln: PurchaseOrderLine, t: ReturnType<typeof useI18n>['t'], num: (v: number | null | undefined, d?: number) => string): string {
  const b = ln.breakdown;
  return t('proc.po.breakdown', {
    s: num(b.order_up_to, 0),
    ip: num(b.inventory_position, 0),
    mu: num(b.mu_p, 0),
    sigma: num(b.sigma_p, 0),
    rop: num(b.reorder_point, 0),
    eoq: num(b.eoq, 0),
    lt: num(b.lead_time_days, 1),
    review: num(b.review_days, 0),
  });
}

function PoDrawer({ id, editable, onClose }: { id: ID; editable: boolean; onClose: () => void }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const query = usePurchaseOrder(id);
  const patch = usePatchPurchaseOrder();
  const act = usePoAction();
  const receive = useReceivePurchaseOrder();
  const po = query.data;
  const [qty, setQty] = useState<Record<string, string>>({});
  const [recv, setRecv] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [receivedDate, setReceivedDate] = useState('');
  useEffect(() => {
    if (!po) return;
    setQty(Object.fromEntries((po.lines ?? []).map((ln) => [ln.sku_id, String(ln.qty)])));
    setRecv(Object.fromEntries((po.lines ?? []).map((ln) => [ln.sku_id, String(Math.max(0, ln.qty - ln.received_qty))])));
    setNote(po.note ?? '');
  }, [po]);
  const lines = po?.lines ?? [];
  const canEditLines = editable && po?.status === 'suggested';
  const canReceive = editable && !!po && OPEN_FOR_RECEIPT.includes(po.status);
  const dirty = lines.some((ln) => qty[ln.sku_id] !== undefined && Number(qty[ln.sku_id]) !== ln.qty) || (po?.note ?? '') !== note;
  const qtyInvalid = lines.some((ln) => !Number.isFinite(Number(qty[ln.sku_id])) || Number(qty[ln.sku_id]) < 0);
  const save = () =>
    po &&
    patch.mutate(
      { id: po.id, body: { ...(canEditLines ? { lines: lines.map((ln) => ({ sku_id: ln.sku_id, qty: Number(qty[ln.sku_id] ?? ln.qty) })) } : {}), note } },
      { onSuccess: () => toast.success(t('proc.po.savedToast')) },
    );
  const doReceive = () =>
    po &&
    receive.mutate(
      {
        id: po.id,
        body: {
          lines: lines.map((ln) => ({ sku_id: ln.sku_id, qty: Math.max(0, Number(recv[ln.sku_id] ?? 0) || 0) })).filter((x) => x.qty > 0),
          ...(receivedDate ? { received_date: receivedDate } : {}),
        },
      },
      { onSuccess: (next) => toast.success(t('proc.po.receivedToast', { code: next.code })) },
    );
  const nothingToReceive = lines.every((ln) => !(Number(recv[ln.sku_id]) > 0));

  return (
    <Drawer
      open
      onClose={onClose}
      width="xl"
      title={po ? `${po.code} · ${po.supplier_code} → ${po.dc_code}` : t('proc.po.loading')}
      description={po ? `${po.supplier_name} → ${po.dc_name}` : undefined}
      footer={
        po ? (
          <>
            {editable && (canEditLines || ['approved'].includes(po.status)) && (
              <Button variant="secondary" disabled={!dirty || qtyInvalid} loading={patch.isPending} onClick={save}>
                {t('common.saveChanges')}
              </Button>
            )}
            {editable && po.status === 'suggested' && (
              <Button variant="primary" icon={<CheckIcon className="size-4" aria-hidden />} disabled={dirty} loading={act.isPending} onClick={() => act.mutate({ id: po.id, action: 'approve' }, { onSuccess: (n) => toast.success(t('proc.po.approveToast', { code: n.code })) })}>
                {t('proc.po.approve')}
              </Button>
            )}
            {editable && po.status === 'approved' && (
              <Button variant="primary" icon={<SendIcon className="size-4" aria-hidden />} loading={act.isPending} onClick={() => act.mutate({ id: po.id, action: 'send' }, { onSuccess: (n) => toast.success(t('proc.po.sendToast', { code: n.code })) })}>
                {t('proc.po.send')}
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              {t('common.close')}
            </Button>
          </>
        ) : undefined
      }
    >
      {!po ? (
        <SkeletonBlock lines={6} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <PoStatusBadge status={po.status} />
            <Badge tone="neutral">{tOr(`enum.poTrigger.${po.trigger}`, po.trigger)}</Badge>
          </div>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={t('proc.po.colOrderDate')} value={f.date(po.order_date)} />
            <Stat label={t('proc.po.colExpected')} value={f.date(po.expected_date)} />
            <Stat label={t('proc.po.receivedDate')} value={po.received_date ? f.date(po.received_date) : EMPTY} />
            <Stat label={t('proc.po.colValue')} value={f.money(po.total_value)} />
            <Stat label={t('proc.po.createdBy')} value={po.created_by === 'system' ? t('proc.req.bySystem') : po.created_by} hint={f.dateTime(po.created_at)} />
            <Stat label={t('proc.po.approvedBy')} value={po.approved_by ?? EMPTY} hint={po.approved_at ? f.dateTime(po.approved_at) : undefined} />
            <Stat label={t('proc.po.sentAt')} value={po.sent_at ? f.dateTime(po.sent_at) : EMPTY} />
            <Stat label={t('proc.po.colUnits')} value={t('proc.common.unitsN', { n: f.number(po.units) })} hint={t('proc.po.receivedOf', { n: f.number(po.received_units) })} />
          </dl>
          {po.status === 'suggested' && <Notice tone="info">{t('proc.po.approvalNotice')}</Notice>}
          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('proc.po.linesCaption')}</caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th scope="col" className="px-2 py-1.5 font-medium">{t('net.common.sku')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.po.colQty')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.po.colCases')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.po.colPrice')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.po.colValue')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.po.colReceived')}</th>
                  {canReceive && <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.po.colReceiveNow')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((ln) => (
                  <tr key={ln.id} className="align-top">
                    <td className="px-2 py-1.5">
                      <CodeName code={ln.sku_code} name={ln.sku_name} className="max-w-64" />
                      <p className="mt-0.5 text-[11px] text-slate-500">{breakdownText(ln, t, f.number)}</p>
                      {ln.breakdown.capped && <Badge tone="warning">{t('proc.po.cappedShelfLife')}</Badge>}
                      {(ln.breakdown.prebuild_units ?? 0) > 0 && <Badge tone="violet">{t('proc.po.prebuildUnits', { n: f.number(ln.breakdown.prebuild_units) })}</Badge>}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {canEditLines ? (
                        <Input
                          type="number"
                          size="sm"
                          min={0}
                          step={ln.breakdown.pack ?? ln.case_pack}
                          className="ml-auto w-24 text-right"
                          aria-label={t('proc.po.qtyAria', { sku: ln.sku_code })}
                          value={qty[ln.sku_id] ?? String(ln.qty)}
                          onChange={(e) => setQty((q) => ({ ...q, [ln.sku_id]: e.target.value }))}
                        />
                      ) : (
                        <span className="num">{f.number(ln.qty)}</span>
                      )}
                    </td>
                    <td className="num px-2 py-1.5 text-right">{f.number(ln.qty / Math.max(1, ln.case_pack), 1)}</td>
                    <td className="num px-2 py-1.5 text-right">{f.money(ln.unit_price)}</td>
                    <td className="num px-2 py-1.5 text-right">{f.money(ln.value)}</td>
                    <td className="num px-2 py-1.5 text-right">{f.number(ln.received_qty)}</td>
                    {canReceive && (
                      <td className="px-2 py-1.5 text-right">
                        <Input
                          type="number"
                          size="sm"
                          min={0}
                          className="ml-auto w-24 text-right"
                          aria-label={t('proc.po.receiveAria', { sku: ln.sku_code })}
                          value={recv[ln.sku_id] ?? ''}
                          onChange={(e) => setRecv((r) => ({ ...r, [ln.sku_id]: e.target.value }))}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canReceive && (
            <div className="flex flex-wrap items-end gap-3 rounded-md border border-slate-200 p-3">
              <Field label={t('proc.po.receivedDate')} hint={t('proc.po.receivedDateHint')} className="w-48">
                <Input type="date" value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} />
              </Field>
              <Button variant="primary" disabled={nothingToReceive} loading={receive.isPending} onClick={doReceive}>
                {t('proc.po.receive')}
              </Button>
            </div>
          )}
          <Field label={t('proc.po.note')} optionalLabel={t('common.optional')}>
            <Textarea rows={2} maxLength={1000} value={note} disabled={!editable || !['suggested', 'approved'].includes(po.status)} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <StaffMessages idBase="po-msgs" query={{ ref_id: po.id }} title={t('proc.msg.poTitle')} />
        </div>
      )}
    </Drawer>
  );
}

function SuggestDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const [, update] = useUrlParams();
  const sites = useSiteIndex();
  const suggest = useSuggestPurchaseOrders();
  const [dcIds, setDcIds] = useState<string[]>([]);
  const [supplierIds, setSupplierIds] = useState<string[]>([]);
  const [force, setForce] = useState(false);
  const dcOptions = sites.sites.filter((s) => s.is_active && (s.kind === 'dc' || s.kind === 'central_warehouse')).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }));
  const supOptions = sites.sites.filter((s) => s.is_active && s.kind === 'supplier').map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }));
  const submit = () =>
    suggest.mutate(
      { ...(dcIds.length ? { dc_ids: dcIds } : {}), ...(supplierIds.length ? { supplier_ids: supplierIds } : {}), force },
      {
        onSuccess: (pos) => {
          if (pos.length) toast.success(t('proc.po.suggestedToast', { n: pos.length, value: f.money(pos.reduce((s, p) => s + p.total_value, 0)) }));
          else toast.info(t('proc.po.suggestedNone'));
          update({ status: null });
          onClose();
        },
      },
    );
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!suggest.isPending}
      title={t('proc.po.suggestTitle')}
      description={t('proc.po.suggestDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={suggest.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={<ShoppingCartIcon className="size-4" aria-hidden />} loading={suggest.isPending} onClick={submit}>
            {t('proc.po.suggestRun')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-700" aria-hidden>
            {t('proc.po.colDc')} <span className="font-normal text-slate-500">({t('common.optional')})</span>
          </span>
          <MultiSelect label={t('proc.po.colDc')} options={dcOptions} value={dcIds} onChange={setDcIds} allLabel={t('proc.po.allDcs')} clearLabel={t('common.clearSelection')} />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-700" aria-hidden>
            {t('proc.common.supplier')} <span className="font-normal text-slate-500">({t('common.optional')})</span>
          </span>
          <MultiSelect label={t('proc.common.supplier')} options={supOptions} value={supplierIds} onChange={setSupplierIds} allLabel={t('proc.po.allSuppliers')} clearLabel={t('common.clearSelection')} />
        </div>
        <Checkbox checked={force} onChange={(e) => setForce(e.target.checked)} label={t('proc.po.force')} description={t('proc.po.forceHint')} />
        <Notice tone="neutral" title={t('proc.po.formulaTitle')}>
          {t('proc.po.formula')}
        </Notice>
      </div>
    </Dialog>
  );
}

// ---- supplier catalog ----------------------------------------------------------------------------------

function SuppliersTab({ editable, onEdit }: { editable: boolean; onEdit: (l: SupplierSku) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const confirm = useConfirm();
  const [params, update] = useUrlParams();
  const supplierId = params.get('supplier') ?? '';
  const sites = useSiteIndex();
  const list = useSupplierSkus(supplierId ? { supplier_id: supplierId } : {});
  const del = useDeleteSupplierSku();
  const suppliers = useMemo(() => sites.sites.filter((s) => s.kind === 'supplier'), [sites.sites]);
  const columns = useMemo<Column<SupplierSku>[]>(() => {
    const cols: Column<SupplierSku>[] = [
      { key: 'supplier', header: t('proc.common.supplier'), cell: (l) => <CodeName code={l.supplier_code} name={l.supplier_name} className="max-w-48" />, sortValue: (l) => l.supplier_code },
      { key: 'sku', header: t('net.common.sku'), cell: (l) => <CodeName code={l.sku_code} name={l.sku_name} className="max-w-56" />, sortValue: (l) => l.sku_code },
      {
        key: 'lead',
        header: t('proc.sup.colLeadTime'),
        align: 'right',
        cell: (l) => (
          <span className="flex flex-col items-end leading-tight">
            <span className="num">
              {f.number(l.lead_time_days, 1)} ± {f.number(l.lead_time_sd, 1)} {t('proc.common.daysShort')}
            </span>
            <span className="text-xs text-slate-500">{l.lead_time_samples ? t('proc.sup.samples', { n: l.lead_time_samples }) : t('proc.sup.noSamples')}</span>
          </span>
        ),
        sortValue: (l) => l.lead_time_days,
      },
      { key: 'moq', header: t('proc.sup.colMoq'), align: 'right', cell: (l) => <span className="num">{f.number(l.moq)}</span>, sortValue: (l) => l.moq },
      { key: 'pack', header: t('proc.sup.colPack'), align: 'right', cell: (l) => <span className="num">{f.number(l.effective_pack)}</span> },
      { key: 'price', header: t('proc.sup.colPrice'), align: 'right', cell: (l) => <span className="num">{f.money(l.effective_price)}</span> },
      { key: 'days', header: t('proc.sup.colOrderDays'), cell: (l) => (l.order_weekdays.length ? <WeekdayChips days={l.order_weekdays} /> : <span className="text-xs text-slate-500">{t('proc.sup.anyDay')}</span>) },
      {
        key: 'flags',
        header: <span className="sr-only">{t('proc.sup.colFlags')}</span>,
        cell: (l) => (
          <span className="flex gap-1">
            {l.is_primary && <Badge tone="accent">{t('proc.sup.primary')}</Badge>}
            {!l.is_active && <Badge tone="neutral">{t('common.inactive')}</Badge>}
          </span>
        ),
      },
    ];
    if (editable) {
      cols.push({
        key: 'actions',
        header: <span className="sr-only">{t('common.actions')}</span>,
        align: 'right',
        cell: (l) => (
          <span className="inline-flex gap-1">
            <IconButton size="xs" label={t('proc.sup.editAria', { sku: l.sku_code, supplier: l.supplier_code })} icon={<PencilIcon className="size-3.5" />} onClick={() => onEdit(l)} />
            <IconButton
              size="xs"
              label={t('proc.sup.deleteAria', { sku: l.sku_code, supplier: l.supplier_code })}
              icon={<Trash2Icon className="size-3.5" />}
              onClick={async () => {
                const ok = await confirm({ title: t('proc.sup.deleteTitle'), message: t('proc.sup.deleteMessage', { sku: l.sku_code, supplier: l.supplier_code }), tone: 'danger', confirmLabel: t('common.delete') });
                if (ok) del.mutate(l.id, { onSuccess: () => toast.success(t('proc.sup.deletedToast')) });
              }}
            />
          </span>
        ),
      });
    }
    return cols;
  }, [t, f, editable, onEdit, confirm, del]);
  return (
    <div className="flex flex-col gap-3">
      <Toolbar>
        <Field label={t('proc.common.supplier')} className="w-64">
          <Select value={supplierId} onChange={(e) => update({ supplier: e.target.value })} placeholder={t('proc.po.allSuppliers')} options={suppliers.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />
        </Field>
      </Toolbar>
      <DataTable
        dense
        columns={columns}
        rows={list.data}
        rowKey={(l) => l.id}
        isLoading={list.isPending}
        isFetching={list.isFetching}
        error={list.error}
        onRetry={() => void list.refetch()}
        caption={t('proc.po.tabSuppliers')}
        emptyTitle={t('proc.sup.empty')}
        emptyDescription={t('proc.sup.emptyHint')}
        initialSort={{ key: 'supplier', dir: 'asc' }}
      />
      <p className="text-xs text-slate-500">{t('proc.sup.leadTimeHint')}</p>
    </div>
  );
}

function SupplierSkuDialog({ link, onClose }: { link: SupplierSku | null; onClose: () => void }) {
  const { t } = useI18n();
  const sites = useSiteIndex();
  const skus = useSkuIndex();
  const save = useSaveSupplierSkus();
  const [supplierId, setSupplierId] = useState(link?.supplier_id ?? '');
  const [skuId, setSkuId] = useState(link?.sku_id ?? '');
  const [lead, setLead] = useState(String(link?.lead_time_days ?? 3));
  const [sd, setSd] = useState(String(link?.lead_time_sd ?? 1));
  const [moq, setMoq] = useState(String(link?.moq ?? 0));
  const [pack, setPack] = useState(link?.pack ? String(link.pack) : '');
  const [price, setPrice] = useState(link?.price !== null && link?.price !== undefined ? String(link.price) : '');
  const [days, setDays] = useState<Weekday[]>(link?.order_weekdays ?? []);
  const [dcIds, setDcIds] = useState<string[]>(link?.dc_ids ?? []);
  const [primary, setPrimary] = useState(link?.is_primary ?? true);
  const [active, setActive] = useState(link?.is_active ?? true);
  const [submitted, setSubmitted] = useState(false);
  const n = (v: string) => (v.trim() === '' ? null : Number(v));
  const errors = {
    supplier: !supplierId ? t('common.required') : null,
    sku: !skuId ? t('common.required') : null,
    lead: !(Number(lead) >= 0 && Number(lead) <= 180) ? t('proc.form.errRange') : null,
    sd: !(Number(sd) >= 0 && Number(sd) <= 90) ? t('proc.form.errRange') : null,
    moq: !(Number.isInteger(Number(moq)) && Number(moq) >= 0) ? t('proc.form.errInteger') : null,
    pack: pack.trim() !== '' && !(Number.isInteger(Number(pack)) && Number(pack) >= 1) ? t('proc.form.errInteger') : null,
    price: price.trim() !== '' && !(Number.isInteger(Number(price)) && Number(price) >= 0) ? t('proc.form.errInteger') : null,
  };
  const valid = Object.values(errors).every((e) => !e);
  const submit = () => {
    setSubmitted(true);
    if (!valid) return;
    save.mutate(
      [{ supplier_id: supplierId, sku_id: skuId, lead_time_days: Number(lead), lead_time_sd: Number(sd), moq: Number(moq), pack: n(pack), price: n(price), order_weekdays: days, dc_ids: dcIds, is_primary: primary, is_active: active }],
      {
        onSuccess: () => {
          toast.success(t('proc.sup.savedToast'));
          onClose();
        },
      },
    );
  };
  const err = (k: keyof typeof errors) => (submitted ? errors[k] : null);
  const dcOptions = sites.sites.filter((s) => s.kind === 'dc' || s.kind === 'central_warehouse').map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }));
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      dismissible={!save.isPending}
      title={link ? t('proc.sup.editTitle', { sku: link.sku_code, supplier: link.supplier_code }) : t('proc.sup.newTitle')}
      description={t('proc.sup.dialogDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {t('common.saveChanges')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('proc.common.supplier')} required error={err('supplier')}>
          <Select value={supplierId} disabled={!!link} onChange={(e) => setSupplierId(e.target.value)} placeholder={t('net.common.selectSite')} options={sites.sites.filter((s) => s.kind === 'supplier').map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />
        </Field>
        <Field label={t('net.common.sku')} required error={err('sku')}>
          <Select value={skuId} disabled={!!link} onChange={(e) => setSkuId(e.target.value)} placeholder={t('net.common.selectSku')} options={skus.skus.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />
        </Field>
        <Field label={t('proc.sup.leadTime')} error={err('lead')}>
          <Input type="number" min={0} step={0.5} value={lead} onChange={(e) => setLead(e.target.value)} />
        </Field>
        <Field label={t('proc.sup.leadTimeSd')} hint={t('proc.sup.leadTimeSdHint')} error={err('sd')}>
          <Input type="number" min={0} step={0.5} value={sd} onChange={(e) => setSd(e.target.value)} />
        </Field>
        <Field label={t('proc.sup.colMoq')} error={err('moq')}>
          <Input type="number" min={0} step={1} value={moq} onChange={(e) => setMoq(e.target.value)} />
        </Field>
        <Field label={t('proc.sup.colPack')} optionalLabel={t('common.optional')} hint={t('proc.sup.packHint')} error={err('pack')}>
          <Input type="number" min={1} step={1} value={pack} onChange={(e) => setPack(e.target.value)} />
        </Field>
        <Field label={t('proc.sup.colPrice')} optionalLabel={t('common.optional')} hint={t('proc.sup.priceHint')} error={err('price')}>
          <Input type="number" min={0} step={100} value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-700">{t('proc.sup.colOrderDays')}</span>
          <WeekdayPicker value={days} onChange={setDays} label={t('proc.sup.colOrderDays')} emptyHint={t('proc.sup.anyDay')} />
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs font-medium text-slate-700" aria-hidden>
            {t('proc.sup.dcs')}
          </span>
          <MultiSelect label={t('proc.sup.dcs')} options={dcOptions} value={dcIds} onChange={setDcIds} allLabel={t('proc.sup.allDcs')} clearLabel={t('common.clearSelection')} />
        </div>
        <Switch checked={primary} onChange={setPrimary} label={t('proc.sup.primaryLabel')} />
        <Switch checked={active} onChange={setActive} label={t('proc.sup.activeLabel')} />
      </div>
    </Dialog>
  );
}
