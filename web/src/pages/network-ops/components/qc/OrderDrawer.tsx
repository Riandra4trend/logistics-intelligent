// Quick-commerce order details: summary, allocation decision, items and status actions.
import { useQueryClient } from '@tanstack/react-query';
import { BanIcon, CheckIcon } from 'lucide-react';
import { useUpdateQcOrderStatus } from '@/api/hooks/networkQc';
import { qk } from '@/api/keys';
import type { QcOrderStatusUpdate } from '@/api/payloads';
import type { ID, Page, QcOrder } from '@/api/types';
import { QcOrderStatusBadge } from '@/components/domain/statusBadges';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Drawer } from '@/components/ui/Dialog';
import { DescriptionList } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY, type Formatters } from '@/lib/format';
import { SiteLabel, type SiteIndex, type SkuIndex } from '../sites';
import { ShortId, YesNo } from '../ui';
import { AllocationDetails, OrderItems } from './AllocationDetails';
import { canCancel, isOpenOrder, isSplitParent, nextStatusOf, useReasonLabel } from './qcShared';

export function OrderDrawer({
  order,
  onClose,
  editable,
  index,
  skus,
  formatFor,
  refOf,
  onUpdated,
}: {
  order: QcOrder | null;
  onClose: () => void;
  editable: boolean;
  index: SiteIndex;
  skus: SkuIndex;
  formatFor: (siteId: ID | null | undefined) => Formatters;
  /** external_ref of another order on the board (split parent), when known. */
  refOf: (id: ID) => string | undefined;
  /** Fresh order returned by a status change (the drawer may show an order that is not on the board). */
  onUpdated?: (order: QcOrder) => void;
}) {
  const { t, tOr } = useI18n();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const update = useUpdateQcOrderStatus();
  const reasonLabel = useReasonLabel();
  const f = formatFor(order?.dark_store_id);

  const send = (o: QcOrder, body: QcOrderStatusUpdate) =>
    update.mutate(
      { id: o.id, body },
      {
        onSuccess: (next) => {
          // Patch every cached board page right away; the invalidation refetch follows.
          qc.setQueriesData<Page<QcOrder>>({ queryKey: [...qk.network.qc.all, 'orders'] }, (old) =>
            old ? { ...old, items: old.items.map((x) => (x.id === next.id ? next : x)) } : old,
          );
          onUpdated?.(next);
          toast.success(
            t('netops.qc.statusUpdated', { ref: next.external_ref, status: tOr(`enum.qcOrderStatus.${next.status}`, next.status) }),
          );
        },
      },
    );

  const cancel = async (o: QcOrder) => {
    const r = await confirm({
      title: t('netops.qc.cancelTitle', { ref: o.external_ref }),
      message: isSplitParent(o) ? t('netops.qc.cancelSplitMessage') : t('netops.qc.cancelMessage'),
      tone: 'danger',
      confirmLabel: t('netops.qc.cancelOrder'),
      input: { label: t('common.reason'), placeholder: t('common.reasonPlaceholder'), required: true },
    });
    if (!r) return;
    send(o, { status: 'cancelled', reason: r.value });
  };

  const next = order ? nextStatusOf(order) : undefined;
  const cancellable = order ? canCancel(order) : false;
  const open = order ? isOpenOrder(order) : false;
  const pendingThis = update.isPending && update.variables?.id === order?.id;
  const reason = order ? reasonLabel(order.reject_reason ?? order.cancel_reason) : null;

  return (
    <Drawer
      open={!!order}
      onClose={onClose}
      width="lg"
      dismissible={!pendingThis}
      title={order?.external_ref ?? ''}
      description={order ? t('netops.qc.drawerSubtitle', { store: order.dark_store_code ?? EMPTY }) : undefined}
      footer={
        order && editable && (cancellable || next) ? (
          <>
            {cancellable && (
              <Button variant="danger" icon={<BanIcon className="size-4" aria-hidden />} disabled={pendingThis} onClick={() => void cancel(order)}>
                {t('netops.qc.cancelOrder')}
              </Button>
            )}
            {next && (
              <Button
                variant="primary"
                icon={<CheckIcon className="size-4" aria-hidden />}
                loading={pendingThis && update.variables?.body.status === next}
                disabled={pendingThis}
                onClick={() => send(order, { status: next })}
              >
                {t(`netops.qc.action.${next}`)}
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {order && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <QcOrderStatusBadge status={order.status} />
            {order.on_time !== null && <YesNo value={order.on_time} yes={t('netops.qc.onTime')} no={t('netops.qc.late')} />}
          </div>
          {reason && (
            <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              <span className="font-medium">{order.status === 'rejected' ? t('netops.qc.rejectReason') : t('netops.qc.cancelReason')}: </span>
              {reason}
            </p>
          )}
          {isSplitParent(order) && open && <Notice tone="info">{t('netops.qc.splitParentHint')}</Notice>}
          <DescriptionList
            columns={2}
            items={[
              { label: t('netops.qc.darkStore'), value: <SiteLabel id={order.dark_store_id} code={order.dark_store_code} index={index} /> },
              { label: t('netops.qc.promise'), value: f.minutes(order.promise_minutes) },
              { label: t('netops.qc.promisedAt'), value: <span className="num">{f.dateTime(order.promised_at)}</span> },
              { label: t('common.eta'), value: <span className="num">{f.dateTime(order.eta_at)}</span> },
              { label: t('netops.qc.rider'), value: order.rider_name ?? EMPTY },
              { label: t('netops.qc.batch'), value: <ShortId id={order.batch_id} /> },
              { label: t('common.createdAt'), value: <span className="num">{f.dateTime(order.created_at)}</span> },
              { label: t('netops.qc.allocatedAt'), value: <span className="num">{f.dateTime(order.allocated_at)}</span> },
              { label: t('netops.qc.pickedUpAt'), value: <span className="num">{f.dateTime(order.picked_up_at)}</span> },
              { label: t('netops.qc.deliveredAt'), value: <span className="num">{f.dateTime(order.delivered_at)}</span> },
              {
                label: t('netops.qc.parentOrder'),
                value: order.parent_order_id ? (refOf(order.parent_order_id) ?? <ShortId id={order.parent_order_id} />) : EMPTY,
              },
              { label: t('netops.qc.areaCell'), value: <span className="font-mono text-xs">{order.area_h3 || EMPTY}</span> },
              {
                label: t('common.location'),
                value: <span className="num">{`${order.location.lat.toFixed(5)}, ${order.location.lng.toFixed(5)}`}</span>,
                full: true,
              },
            ]}
          />
          <section className="flex flex-col gap-2" aria-labelledby="qc-drawer-allocation">
            <h3 id="qc-drawer-allocation" className="text-sm font-semibold text-slate-900">
              {t('netops.qc.allocation')}
            </h3>
            <AllocationDetails order={order} index={index} />
          </section>
          <section className="flex flex-col gap-2" aria-labelledby="qc-drawer-items">
            <h3 id="qc-drawer-items" className="text-sm font-semibold text-slate-900">
              {t('netops.qc.items')}
            </h3>
            <OrderItems order={order} skus={skus} />
          </section>
          {!editable && open && <p className="text-xs text-slate-500">{t('common.readOnlyHint')}</p>}
        </div>
      )}
    </Drawer>
  );
}
