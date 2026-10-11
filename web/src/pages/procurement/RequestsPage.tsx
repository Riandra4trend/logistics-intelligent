import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckIcon, EyeIcon, PackageCheckIcon, PackagePlusIcon, RotateCcwIcon, SendIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react';
import {
  useCancelRequest,
  useDispatchRequests,
  useRejectRequest,
  useReplenishmentRequests,
  useRequestAction,
} from '@/api/hooks/networkProcurement';
import type { RequestAction } from '@/api/payloads';
import type { ReplenishmentRequest, RequestStatus } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { RequestStatusBadge } from '@/components/domain/statusBadges';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Drawer } from '@/components/ui/Dialog';
import { Field, Segmented, Select } from '@/components/ui/form';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { CodeName } from '@/pages/network/components/badges';
import { useSiteIndex, useTzFormat, useUrlParams } from '@/pages/network/components/hooks';
import { intParam, PAGE_SIZES } from '@/pages/network/components/networkUtils';
import { ReadOnlyBadge } from '@/pages/network-ops/components/ui';
import { CreateRequestDialog } from './components/CreateRequestDialog';
import { ProbabilityBar, Stat } from './components/display';
import { PolicyDialog } from './components/PolicyDialog';
import { StaffMessages } from './components/StaffMessages';

const FILTERS = ['pending_approval', 'approved', 'dispatched', 'unfulfillable', 'all'] as const;
type Filter = (typeof FILTERS)[number];
const isFilter = (v: string | null): v is Filter => !!v && (FILTERS as readonly string[]).includes(v);
const OPEN: RequestStatus[] = ['requested', 'pending_approval', 'approved', 'dispatched', 'unfulfillable'];

/**
 * UC-03: emergency requests to the warehouse (automatic from CRITICAL stock-out risks, or manual). The warehouse
 * PIC approves or rejects; approved requests of a warehouse are routed together at each cut-off (or now).
 */
export default function RequestsPage() {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const fmt = useTzFormat();
  const confirm = useConfirm();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const [params, update] = useUrlParams();
  const statusRaw = params.get('status');
  const filter: Filter = isFilter(statusRaw) ? statusRaw : 'pending_approval';
  const sourceId = params.get('source') ?? '';
  const siteId = params.get('site') ?? '';
  const page = intParam(params.get('page'), 1);
  const pageSize = intParam(params.get('size'), 50, 1, 500);
  const [selected, setSelected] = useState<ReplenishmentRequest | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const sites = useSiteIndex();
  const list = useReplenishmentRequests({
    status: filter === 'all' ? undefined : filter,
    source_site_id: sourceId || undefined,
    site_id: siteId || undefined,
    page,
    page_size: pageSize,
  });
  const action = useRequestAction();
  const reject = useRejectRequest();
  const cancel = useCancelRequest();
  const dispatch = useDispatchRequests();
  const busyId = action.isPending ? action.variables?.id : reject.isPending ? reject.variables?.id : cancel.isPending ? cancel.variables?.id : null;
  const filtered = filter !== 'pending_approval' || !!sourceId || !!siteId;
  const sources = useMemo(() => sites.sites.filter((s) => s.kind === 'dc' || s.kind === 'central_warehouse' || s.kind === 'cross_dock'), [sites.sites]);
  const merchants = useMemo(() => sites.sites.filter((s) => s.kind === 'store' || s.kind === 'dark_store'), [sites.sites]);

  const run = (r: ReplenishmentRequest, a: RequestAction) =>
    action.mutate(
      { id: r.id, action: a },
      { onSuccess: (next) => toast.success(t(`proc.req.${a}Toast`, { site: next.site_code, sku: next.sku_code })) },
    );
  const onReject = async (r: ReplenishmentRequest) => {
    const res = await confirm({
      title: t('proc.req.rejectTitle'),
      message: r.message,
      tone: 'danger',
      confirmLabel: t('proc.req.reject'),
      input: { label: t('proc.req.rejectReason'), required: true, placeholder: t('proc.req.rejectPlaceholder') },
    });
    if (res) reject.mutate({ id: r.id, reason: res.value }, { onSuccess: () => toast.success(t('proc.req.rejectedToast')) });
  };
  const onCancel = async (r: ReplenishmentRequest) => {
    const res = await confirm({
      title: t('proc.req.cancelTitle'),
      message: t('proc.req.cancelMessage', { site: r.site_code, sku: r.sku_code }),
      tone: 'danger',
      confirmLabel: t('proc.req.cancel'),
      input: { label: t('proc.req.cancelReason'), required: false },
    });
    if (res) cancel.mutate({ id: r.id, reason: res.value || undefined }, { onSuccess: () => toast.success(t('proc.req.cancelledToast')) });
  };
  const dispatchNow = (srcId?: string) =>
    dispatch.mutate(srcId, {
      onSuccess: (res) =>
        res.plans.length
          ? toast.success(t('proc.req.dispatchedToast', { n: res.plans.length }))
          : toast.info(t('proc.req.nothingToDispatch')),
    });

  const columns = useMemo<Column<ReplenishmentRequest>[]>(() => {
    const cols: Column<ReplenishmentRequest>[] = [
      {
        key: 'created',
        header: t('common.createdAt'),
        cell: (r) => (
          <span className="flex flex-col leading-tight">
            <span className="num whitespace-nowrap">{fmt(sites.byId.get(r.site_id)?.timezone).dateTime(r.created_at)}</span>
            <span className="text-xs text-slate-500">{r.created_by === 'system' ? t('proc.req.bySystem') : r.created_by}</span>
          </span>
        ),
      },
      { key: 'site', header: t('proc.common.merchant'), cell: (r) => <CodeName code={r.site_code} name={r.site_name} className="max-w-44" /> },
      { key: 'sku', header: t('net.common.sku'), cell: (r) => <CodeName code={r.sku_code} name={r.sku_name} className="max-w-48" /> },
      {
        key: 'qty',
        header: t('proc.req.colQty'),
        align: 'right',
        cell: (r) => (
          <span className="flex flex-col items-end leading-tight">
            <span className="num font-medium">{t('proc.common.casesN', { n: f.number(r.cases) })}</span>
            <span className="num text-xs text-slate-500">{t('proc.common.unitsN', { n: f.number(r.qty) })}</span>
          </span>
        ),
      },
      { key: 'value', header: t('proc.req.colValue'), align: 'right', cell: (r) => <span className="num">{f.money(r.value)}</span> },
      {
        key: 'source',
        header: t('proc.req.colSource'),
        cell: (r) => (
          <span className="flex flex-col gap-0.5">
            <CodeName code={r.source_code} name={r.source_name} className="max-w-40" />
            <span className="flex flex-wrap gap-1">
              {r.transfer_id && <Badge tone="violet">{t('proc.req.transferBadge')}</Badge>}
              {r.late && <Badge tone="warning">{t('proc.req.lateBadge')}</Badge>}
            </span>
          </span>
        ),
      },
      {
        key: 'needed',
        header: t('proc.req.colNeededBy'),
        cell: (r) => {
          const tz = sites.byId.get(r.site_id)?.timezone;
          return (
            <span className="flex flex-col leading-tight">
              <span className="num whitespace-nowrap">{fmt(tz).dateTime(r.needed_by)}</span>
              {r.eta && <span className="num text-xs text-slate-500">{t('proc.req.etaShort', { eta: fmt(tz).dateTime(r.eta) })}</span>}
            </span>
          );
        },
      },
      {
        key: 'status',
        header: t('common.status'),
        cell: (r) => (
          <span className="flex flex-wrap items-center gap-1">
            <RequestStatusBadge status={r.status} />
            {r.auto_approved && <Badge tone="success">{t('proc.req.autoBadge')}</Badge>}
            {r.escalated_at && <Badge tone="danger">{t('proc.req.escalatedBadge')}</Badge>}
            {r.urgency === 'manual' && <Badge tone="neutral">{tOr('enum.requestUrgency.manual', 'manual')}</Badge>}
          </span>
        ),
      },
    ];
    if (editable) {
      cols.push({
        key: 'actions',
        header: <span className="sr-only">{t('common.actions')}</span>,
        align: 'right',
        cell: (r) => {
          const busy = busyId === r.id;
          return (
            <span className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              {r.status === 'pending_approval' && (
                <>
                  {!r.acknowledged_at && (
                    <IconButton size="xs" label={t('proc.req.ackAria', { site: r.site_code, sku: r.sku_code })} icon={<EyeIcon className="size-3.5" />} disabled={busy} onClick={() => run(r, 'ack')} />
                  )}
                  <Button size="xs" variant="secondary" icon={<CheckIcon className="size-3.5" aria-hidden />} disabled={busy} loading={busy && action.variables?.action === 'approve'} onClick={() => run(r, 'approve')}>
                    {t('proc.req.approve')}
                  </Button>
                  <Button size="xs" variant="ghost" icon={<XIcon className="size-3.5" aria-hidden />} disabled={busy} onClick={() => void onReject(r)}>
                    {t('proc.req.reject')}
                  </Button>
                </>
              )}
              {r.status === 'approved' && (
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => void onCancel(r)}>
                  {t('proc.req.cancel')}
                </Button>
              )}
              {r.status === 'unfulfillable' && (
                <Button size="xs" variant="ghost" icon={<XIcon className="size-3.5" aria-hidden />} disabled={busy} onClick={() => void onReject(r)}>
                  {t('proc.req.close')}
                </Button>
              )}
              {r.status === 'dispatched' && (
                <Button size="xs" variant="secondary" icon={<PackageCheckIcon className="size-3.5" aria-hidden />} disabled={busy} onClick={() => run(r, 'deliver')}>
                  {t('proc.req.deliver')}
                </Button>
              )}
            </span>
          );
        },
      });
    }
    return cols;
  }, [t, tOr, f, fmt, sites.byId, editable, busyId, action.variables, onReject, onCancel, run]);

  return (
    <PageContainer wide>
      <PageHeader
        title={t('nav.requests')}
        subtitle={t('proc.req.subtitle')}
        actions={
          <>
            <Button variant="secondary" icon={<SlidersHorizontalIcon className="size-4" aria-hidden />} onClick={() => setPolicyOpen(true)}>
              {t('proc.policy.open')}
            </Button>
            {editable ? (
              <>
                <Button variant="secondary" icon={<SendIcon className="size-4" aria-hidden />} loading={dispatch.isPending} onClick={() => dispatchNow(sourceId || undefined)}>
                  {sourceId ? t('proc.req.dispatchSource') : t('proc.req.dispatchAll')}
                </Button>
                <Button variant="primary" icon={<PackagePlusIcon className="size-4" aria-hidden />} onClick={() => setCreateOpen(true)}>
                  {t('proc.req.createAction')}
                </Button>
              </>
            ) : (
              <ReadOnlyBadge />
            )}
          </>
        }
      />
      <Toolbar>
        <Segmented
          label={t('common.status')}
          value={filter}
          onChange={(v) => update({ status: v === 'pending_approval' ? null : v, page: null })}
          options={FILTERS.map((v) => ({ value: v, label: v === 'all' ? t('common.all') : tOr(`enum.requestStatus.${v}`, v) }))}
        />
        <Field label={t('proc.req.colSource')} className="w-56">
          <Select
            value={sourceId}
            onChange={(e) => update({ source: e.target.value, page: null })}
            placeholder={t('proc.req.allSources')}
            options={sources.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </Field>
        <Field label={t('proc.common.merchant')} className="w-56">
          <Select
            value={siteId}
            onChange={(e) => update({ site: e.target.value, page: null })}
            placeholder={t('net.common.allSites')}
            options={merchants.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </Field>
        {filtered && (
          <Button variant="ghost" icon={<RotateCcwIcon className="size-3.5" />} onClick={() => update({ status: null, source: null, site: null, page: null })}>
            {t('common.reset')}
          </Button>
        )}
      </Toolbar>
      <DataTable
        dense
        columns={columns}
        rows={list.data?.items}
        rowKey={(r) => r.id}
        isLoading={list.isPending}
        isFetching={list.isFetching}
        error={list.error}
        onRetry={() => void list.refetch()}
        onRowClick={setSelected}
        selectedKey={selected?.id ?? null}
        caption={t('nav.requests')}
        emptyTitle={filtered ? t('common.emptyFiltered') : t('proc.req.empty')}
        emptyDescription={filtered ? undefined : t('proc.req.emptyHint')}
        pagination={
          list.data
            ? {
                page,
                pageSize,
                total: list.data.total,
                pageSizeOptions: PAGE_SIZES,
                onPageChange: (p) => update({ page: p === 1 ? null : p }),
                onPageSizeChange: (sz) => update({ size: sz === 50 ? null : sz, page: null }),
              }
            : undefined
        }
      />
      <p className="text-xs text-slate-500">{t('proc.req.rulesHint')}</p>
      {selected && <RequestDrawer request={list.data?.items.find((x) => x.id === selected.id) ?? selected} onClose={() => setSelected(null)} />}
      <PolicyDialog open={policyOpen} onClose={() => setPolicyOpen(false)} editable={editable} />
      {createOpen && <CreateRequestDialog open onClose={() => setCreateOpen(false)} onCreated={(r) => update({ status: OPEN.includes(r.status) && r.status !== 'pending_approval' ? r.status : null })} />}
    </PageContainer>
  );
}

function RequestDrawer({ request: r, onClose }: { request: ReplenishmentRequest; onClose: () => void }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const fmt = useTzFormat();
  const sites = useSiteIndex();
  const tz = sites.byId.get(r.site_id)?.timezone;
  const b = r.breakdown;
  const n1 = (v: number | undefined) => (v === undefined ? EMPTY : f.number(v, 1));
  const events: { label: string; at: string | null; by?: string | null }[] = [
    { label: t('proc.req.evCreated'), at: r.created_at, by: r.created_by === 'system' ? t('proc.req.bySystem') : r.created_by },
    { label: t('proc.req.evAcknowledged'), at: r.acknowledged_at, by: r.acknowledged_by },
    { label: r.status === 'rejected' ? t('proc.req.evRejected') : r.status === 'cancelled' ? t('proc.req.evCancelled') : t('proc.req.evDecided'), at: r.decided_at, by: r.auto_approved ? t('proc.req.bySystem') : r.decided_by },
    { label: t('proc.req.evEscalated'), at: r.escalated_at },
    { label: t('proc.req.evDispatched'), at: r.dispatched_at },
    { label: t('proc.req.evDelivered'), at: r.delivered_at },
  ];
  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={`${r.site_code} · ${r.sku_code}`}
      description={`${r.site_name} · ${r.sku_name}`}
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <RequestStatusBadge status={r.status} />
          <Badge tone={r.urgency === 'critical' ? 'danger' : 'neutral'}>{tOr(`enum.requestUrgency.${r.urgency}`, r.urgency)}</Badge>
          {r.auto_approved && <Badge tone="success">{t('proc.req.autoBadge')}</Badge>}
          {r.late && <Badge tone="warning">{t('proc.req.lateBadge')}</Badge>}
          {r.transfer_id && <Badge tone="violet">{t('proc.req.transferBadge')}</Badge>}
        </div>
        <Notice tone="neutral" title={t('proc.req.messageTitle')}>
          {r.message}
        </Notice>
        {r.reason && <Notice tone="warning" title={t('proc.req.reasonTitle')}>{r.reason}</Notice>}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label={t('proc.req.colQty')} value={t('proc.common.casesN', { n: f.number(r.cases) })} hint={t('proc.req.qtyDetail', { qty: f.number(r.qty), pack: r.case_pack })} />
          <Stat label={t('proc.req.colValue')} value={f.money(r.value)} />
          <Stat label={t('proc.req.colSource')} value={r.source_code ?? EMPTY} hint={r.sourcing_reason || undefined} />
          <Stat label={t('proc.req.colNeededBy')} value={fmt(tz).dateTime(r.needed_by)} />
          <Stat label={t('proc.req.eta')} value={fmt(tz).dateTime(r.eta)} />
          <Stat label={t('proc.req.nextRegular')} value={b.next_delivery_at ? fmt(tz).dateTime(b.next_delivery_at) : EMPTY} />
        </dl>
        <section aria-labelledby="req-formula" className="flex flex-col gap-2 rounded-md border border-slate-200 p-3">
          <h3 id="req-formula" className="text-sm font-semibold text-slate-900">
            {t('proc.req.formulaTitle')}
          </h3>
          <p className="text-xs text-slate-500">{t('proc.req.formula')}</p>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={t('proc.req.fAvailable')} value={n1(b.available)} hint={t('proc.req.fAvailableHint', { onHand: n1(b.on_hand), inbound: n1(b.inbound) })} />
            <Stat label={t('proc.req.fAtEta')} value={n1(b.available_at_eta)} hint={t('proc.req.fBeforeEta', { mu: n1(b.mu_pre) })} />
            <Stat label={t('proc.req.fDemand')} value={`${n1(b.mu_t)} ± ${n1(b.sigma_t)}`} />
            <Stat label="z" value={b.z === undefined ? EMPTY : f.number(b.z, 3)} />
            <Stat label={t('proc.req.fRaw')} value={n1(b.raw_qty)} />
            <Stat label={t('proc.req.fRounded')} value={t('proc.req.casesTimesPack', { cases: f.number(b.cases ?? r.cases), pack: b.case_pack ?? r.case_pack })} hint={b.capped ? tOr(`enum.noRequestReason.${b.capped}`, b.capped) : undefined} />
            <Stat label={t('proc.req.fBefore')} value={<ProbabilityBar p={b.p_stockout ?? 0} />} />
            <Stat label={t('proc.req.fAfter')} value={<ProbabilityBar p={b.p_after ?? 0} />} />
          </dl>
          {b.partial && <Notice tone="warning">{t('proc.req.partial')}</Notice>}
        </section>
        {b.substitutes && b.substitutes.length > 0 && (
          <section aria-labelledby="req-subs" className="flex flex-col gap-1">
            <h3 id="req-subs" className="text-sm font-semibold text-slate-900">
              {t('proc.req.substitutesTitle')}
            </h3>
            <ul className="text-sm">
              {b.substitutes.map((s) => (
                <li key={s.sku_id} className="flex justify-between gap-2">
                  <CodeName code={s.sku_code} name={s.sku_name} />
                  <span className="num text-slate-700">{t('proc.common.unitsN', { n: f.number(s.available) })}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="req-timeline" className="flex flex-col gap-1">
          <h3 id="req-timeline" className="text-sm font-semibold text-slate-900">
            {t('proc.req.timelineTitle')}
          </h3>
          <ol className="flex flex-col gap-1 text-sm">
            {events
              .filter((e) => e.at)
              .map((e) => (
                <li key={e.label} className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-700">{e.label}</span>
                  <span className="num text-xs text-slate-500">
                    {fmt(tz).dateTime(e.at)}
                    {e.by ? ` · ${e.by}` : ''}
                  </span>
                </li>
              ))}
          </ol>
          <div className="flex flex-wrap gap-3 text-sm">
            {r.plan_id && (
              <Link className="font-medium text-blue-700 hover:underline" to={`/network/replenishment/${r.plan_id}`}>
                {t('proc.req.openPlan')}
              </Link>
            )}
            {r.transfer_id && (
              <Link className="font-medium text-blue-700 hover:underline" to="/network/transfers?status=all">
                {t('proc.req.openTransfers')}
              </Link>
            )}
            <Link className="font-medium text-blue-700 hover:underline" to={`/network/stock-risk?site=${r.site_id}&severity=all`}>
              {t('proc.req.openRisk')}
            </Link>
          </div>
        </section>
        {r.source_site_id && (
          <StaffMessages
            idBase="req-msgs"
            query={{ site_id: r.source_site_id, limit: 5 }}
            title={t('proc.msg.sourceTitle', { site: r.source_code ?? r.source_site_id })}
            tz={tz}
          />
        )}
      </div>
    </Drawer>
  );
}
