// Order detail (LG-FR-04/05/40..45): header + actions, delivery status / ETA, route, addresses with map,
// load, notifications, history and proof of delivery.
import { useRef, useState } from 'react';
import { MessageSquareTextIcon, PencilIcon, RefreshCwIcon, RotateCcwIcon, XCircleIcon } from 'lucide-react';
import type { OrderDetail } from '@/api/types';
import { useCancelOrder } from '@/api/hooks/orders';
import { usePermissions } from '@/auth/usePermissions';
import { useDepot } from '@/context/DepotContext';
import { PageContainer, PageHeader } from '@/components/ui/layout';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/misc';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { OrderStatusBadge } from '@/components/domain/statusBadges';
import { ServiceTypeLabel } from '@/components/domain/pickers';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { OrdersBreadcrumb } from '../shared/NoWriteAccess';
import { TrackingLinkActions } from '../shared/TrackingLinkActions';
import { useDepotTimezone, useReoptNotice } from '../shared/hooks';
import { isOrderCancellable, isOrderClosed } from '../shared/orderUtils';
import { DeliveryCard } from './DeliveryCard';
import { RouteCard } from './RouteCard';
import { AddressCard } from './AddressCard';
import { LoadCard } from './LoadCard';
import { TimelineCard } from './TimelineCard';
import { PodCard } from './PodCard';
import { NotificationsCard } from './NotificationsCard';
import { EditOrderDialog } from './EditOrderDialog';
import { ReattemptDialog } from './ReattemptDialog';
import { NotifyDialog } from './NotifyDialog';

type OpenDialog = { kind: 'edit'; focus: 'window' | 'address' } | { kind: 'reattempt' } | { kind: 'notify' } | null;

export function OrderDetailView({ order, refreshError, onRetry }: { order: OrderDetail; refreshError: boolean; onRetry: () => void }) {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  const { depots } = useDepot();
  const timezone = useDepotTimezone(order.depot_id);
  const f = useFormat(timezone);
  const confirm = useConfirm();
  const cancel = useCancelOrder();
  const reoptNotice = useReoptNotice();
  const [dialog, setDialogState] = useState<OpenDialog>(null);
  // Dialogs unmount when closed, so focus is handed back to the button that opened them.
  const opener = useRef<HTMLElement | null>(null);
  const setDialog = (next: OpenDialog) => {
    if (next) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    } else {
      const el = opener.current;
      window.requestAnimationFrame(() => {
        if (el?.isConnected) el.focus();
      });
    }
    setDialogState(next);
  };

  const depotLocation = depots.find((d) => d.id === order.depot_id)?.location ?? null;
  const closed = isOrderClosed(order.status);
  const canWrite = canEdit('orders');
  const canNotify = canEdit('ordersNotify');
  const ref = order.external_ref;

  const onCancel = async () => {
    const r = await confirm({
      title: t('orders.detail.cancel.title', { ref }),
      message: t('orders.detail.cancel.message'),
      tone: 'danger',
      confirmLabel: t('orders.detail.cancel.confirm'),
      cancelLabel: t('common.back'),
      input: { label: t('orders.detail.cancel.reason'), placeholder: t('orders.detail.cancel.reasonPlaceholder'), required: true },
    });
    if (!r) return;
    cancel.mutate(
      { id: order.id, body: { reason: r.value } },
      {
        onSuccess: (res) => {
          toast.success(t('orders.detail.cancel.done', { ref }));
          reoptNotice(res.reopt_event_id, t('orders.detail.cancel.reopt'));
        },
      },
    );
  };

  const notifyButton = canNotify ? (
    <Button size="sm" icon={<MessageSquareTextIcon className="size-3.5" aria-hidden />} onClick={() => setDialog({ kind: 'notify' })}>
      {t('orders.detail.actions.notify')}
    </Button>
  ) : undefined;

  return (
    <PageContainer>
      <PageHeader
        breadcrumb={<OrdersBreadcrumb />}
        title={ref}
        actions={
          <>
            {canNotify && (
              <Button icon={<MessageSquareTextIcon className="size-4" aria-hidden />} onClick={() => setDialog({ kind: 'notify' })}>
                {t('orders.detail.actions.notify')}
              </Button>
            )}
            {canWrite && (
              <>
                <Button
                  icon={<PencilIcon className="size-4" aria-hidden />}
                  disabled={closed}
                  title={closed ? t('orders.detail.actions.closedHint') : undefined}
                  onClick={() => setDialog({ kind: 'edit', focus: 'window' })}
                >
                  {t('orders.detail.actions.edit')}
                </Button>
                {order.status === 'failed' && (
                  <Button variant="primary" icon={<RotateCcwIcon className="size-4" aria-hidden />} onClick={() => setDialog({ kind: 'reattempt' })}>
                    {t('orders.detail.actions.reattempt')}
                  </Button>
                )}
                <Button
                  icon={<XCircleIcon className="size-4 text-red-600" aria-hidden />}
                  disabled={!isOrderCancellable(order.status)}
                  title={!isOrderCancellable(order.status) ? t('orders.detail.actions.closedHint') : undefined}
                  loading={cancel.isPending}
                  onClick={() => void onCancel()}
                >
                  {t('orders.detail.actions.cancel')}
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="-mt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <OrderStatusBadge status={order.status} />
          <ServiceTypeLabel code={order.service_type} />
          {order.pickup && (
            <Badge tone="violet" title={t('orders.pdLong')}>
              {t('orders.pd')}
            </Badge>
          )}
        </span>
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="text-slate-600">
            {t('orders.detail.trackingCode')} <span className="font-mono font-medium text-slate-900">{order.tracking_code}</span>
          </span>
          <TrackingLinkActions url={order.tracking_url} />
        </span>
        <span className="text-xs text-slate-500">{t('orders.detail.createdMeta', { time: f.dateTime(order.created_at), source: order.source })}</span>
      </div>

      {refreshError && (
        <Notice
          tone="warning"
          title={t('orders.detail.refreshFailed')}
          action={
            <Button size="sm" icon={<RefreshCwIcon className="size-3.5" aria-hidden />} onClick={onRetry}>
              {t('common.retry')}
            </Button>
          }
        />
      )}

      <div className="grid items-start gap-4 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-2">
          <DeliveryCard order={order} f={f} />
          <AddressCard
            order={order}
            f={f}
            depotLocation={depotLocation}
            onSetPin={canWrite && !closed ? () => setDialog({ kind: 'edit', focus: 'address' }) : undefined}
          />
          <LoadCard order={order} f={f} />
          <NotificationsCard notifications={order.notifications} f={f} actions={notifyButton} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <RouteCard order={order} f={f} />
          <TimelineCard order={order} f={f} />
          <PodCard order={order} f={f} />
        </div>
      </div>

      {dialog?.kind === 'edit' && (
        <EditOrderDialog order={order} timezone={timezone} depotLocation={depotLocation} focus={dialog.focus} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'reattempt' && <ReattemptDialog order={order} timezone={timezone} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'notify' && <NotifyDialog order={order} f={f} onClose={() => setDialog(null)} />}
    </PageContainer>
  );
}
