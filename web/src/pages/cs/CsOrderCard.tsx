// One order found by the CS lookup: live ETA window, status, deadline / risk, stops still ahead of the
// customer (GET /orders/{id} → route.stops_before) and the driver's progress (GET /monitor/vehicles,
// matched by route_id; CS may read monitoring but not /routes), plus copy link / send ETA update.
import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BanIcon, CircleCheckIcon, CircleXIcon, ClockIcon, FileTextIcon, SendIcon, TruckIcon, Undo2Icon } from 'lucide-react';
import type { Order, OrderDetail, VehicleLive } from '@/api/types';
import { useLiveVehicles } from '@/api/hooks/monitor';
import { useNotifyOrder, useOrder } from '@/api/hooks/orders';
import { usePermissions } from '@/auth/usePermissions';
import { Badge, RiskBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { ProgressBar } from '@/components/ui/metrics';
import { Skeleton } from '@/components/ui/states';
import { OrderStatusBadge, VehicleStatusBadge } from '@/components/domain/statusBadges';
import { ServiceTypeLabel } from '@/components/domain/pickers';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { useInterval, useNow } from '@/lib/hooks';
import { ORDER_STATUS_COLORS, VEHICLE_STATUS_COLORS } from '@/lib/status';
import { isoToLocalDate, secondsSince, todayInTz } from '@/lib/time';
import { ButtonLink } from '@/pages/orders/shared/ButtonLink';
import { TrackingLinkActions } from '@/pages/orders/shared/TrackingLinkActions';
import { useDepotTimezone, useRiskLabels } from '@/pages/orders/shared/hooks';
import { toastNotificationResult } from '@/pages/orders/shared/notify';
import { canNotifyEta, isOrderClosed, isOrderLive } from '@/pages/orders/shared/orderUtils';

const DETAIL_REFRESH_MS = 60_000;

function Headline({ icon, color, title, children }: { icon: ReactNode; color: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <span className="mt-1 shrink-0" style={{ color }} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-lg leading-7 font-semibold text-slate-900">{title}</p>
        {children && <div className="text-sm text-slate-600">{children}</div>}
      </div>
    </div>
  );
}

function EtaBlock({ order, detail, f, tz }: { order: Order; detail: OrderDetail | undefined; f: Formatters; tz: string }) {
  const { t, tOr } = useI18n();
  const reason = detail?.failure_reason ? tOr(`enum.failureReason.${detail.failure_reason}`, detail.failure_reason) : null;
  switch (order.status) {
    case 'delivered':
      return (
        <Headline
          icon={<CircleCheckIcon className="size-5" />}
          color={ORDER_STATUS_COLORS.delivered}
          title={detail?.delivered_at ? t('cs.card.delivered', { time: f.dateTime(detail.delivered_at) }) : t('enum.orderStatus.delivered')}
        >
          {detail?.recipient_name && <p>{t('cs.card.recipient', { name: detail.recipient_name })}</p>}
        </Headline>
      );
    case 'failed':
    case 'returned':
      return (
        <Headline
          icon={order.status === 'failed' ? <CircleXIcon className="size-5" /> : <Undo2Icon className="size-5" />}
          color={ORDER_STATUS_COLORS[order.status]}
          title={order.status === 'failed' ? t('cs.card.failed') : t('cs.card.returned')}
        >
          {reason && <p>{t('cs.card.reason', { reason })}</p>}
        </Headline>
      );
    case 'cancelled':
      return <Headline icon={<BanIcon className="size-5" />} color={ORDER_STATUS_COLORS.cancelled} title={t('cs.card.cancelled')} />;
    default:
      if (!order.eta) {
        return (
          <Headline icon={<ClockIcon className="size-5" />} color={ORDER_STATUS_COLORS.pending} title={t('cs.card.noEta')}>
            <p>{t('cs.card.noEtaHint')}</p>
          </Headline>
        );
      }
      return (
        <div className="min-w-0">
          <p className="text-xs text-slate-500">{t('cs.card.eta')}</p>
          <p className="num text-2xl leading-8 font-semibold text-slate-900">{f.timeRange(order.eta.window_start, order.eta.window_end)}</p>
          {isoToLocalDate(order.eta.window_start, tz) !== todayInTz(tz) && <p className="text-sm text-slate-700">{f.dateOfInstant(order.eta.window_start)}</p>}
          <p className="text-xs text-slate-500">{t('cs.card.etaUpdated', { time: f.relative(order.eta.updated_at) })}</p>
        </div>
      );
  }
}

function DriverProgress({ vehicle, f }: { vehicle: VehicleLive; f: Formatters }) {
  const { t } = useI18n();
  const now = useNow(15_000);
  const age = secondsSince(vehicle.last_ping_at, now);
  const ratio = vehicle.stops_total > 0 ? vehicle.stops_done / vehicle.stops_total : 0;
  const label = t('cs.card.stopsDone', { done: f.number(vehicle.stops_done), total: f.number(vehicle.stops_total) });
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <TruckIcon className="size-4 shrink-0 text-slate-400" aria-hidden />
        <span className="font-medium text-slate-900">{vehicle.driver_name ?? t('common.unknown')}</span>
        <span className="num text-slate-600">{vehicle.plate_number}</span>
        <VehicleStatusBadge status={vehicle.status} />
      </div>
      <ProgressBar value={ratio} color={VEHICLE_STATUS_COLORS.en_route} label={label} />
      <p className="num flex flex-wrap justify-between gap-x-3 text-xs text-slate-600">
        <span>{label}</span>
        <span>{age === null ? t('cs.card.noPing') : t('cs.card.lastPing', { age: f.age(age) })}</span>
      </p>
    </div>
  );
}

export function CsOrderCard({ order }: { order: Order }) {
  const { t, locale } = useI18n();
  const titleId = useId();
  const { can, canEdit } = usePermissions();
  const tz = useDepotTimezone(order.depot_id);
  const f = useFormat(tz);
  const riskLabels = useRiskLabels();
  const confirm = useConfirm();
  const notify = useNotifyOrder();
  const now = useNow(60_000);

  const live = isOrderLive(order.status);
  const detailQuery = useOrder(order.id);
  useInterval(() => void detailQuery.refetch(), live ? DETAIL_REFRESH_MS : null);
  const detail = detailQuery.data;
  const vehicles = useLiveVehicles(order.depot_id, live && !!order.route_id);
  const vehicle = order.route_id ? vehicles.data?.find((v) => v.route_id === order.route_id) : undefined;
  const stopsBefore = detail?.route?.stops_before ?? null;
  const overdue = !isOrderClosed(order.status) && order.status !== 'failed' && Date.parse(order.deadline) < now;

  const etaSendable = canNotifyEta(order);
  const sendEta = async () => {
    if (!order.eta) return;
    const ok = await confirm({
      title: t('cs.confirm.title'),
      message: t('cs.confirm.message', { customer: order.customer_name, window: f.timeRange(order.eta.window_start, order.eta.window_end) }),
      confirmLabel: t('cs.confirm.send'),
    });
    if (!ok) return;
    notify.mutate({ id: order.id, body: { template: 'eta_changed' } }, { onSuccess: (n) => toastNotificationResult(n, t) });
  };

  return (
    <article aria-labelledby={titleId} className="flex min-w-0 flex-col rounded-lg border border-slate-200 bg-white">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-sm font-semibold break-all text-slate-900">
            {can('orders') ? (
              <Link to={`/orders/${encodeURIComponent(order.id)}`} className="text-blue-700 hover:underline">
                {order.external_ref}
              </Link>
            ) : (
              order.external_ref
            )}
          </h2>
          <p className="text-xs text-slate-500">
            {t('orders.detail.trackingCode')} <span className="font-mono text-slate-700">{order.tracking_code}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <OrderStatusBadge status={order.status} />
          <ServiceTypeLabel code={order.service_type} />
        </div>
      </header>

      <div className="grid gap-4 px-4 py-3 sm:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-2" aria-label={t('cs.card.eta')}>
          <EtaBlock order={order} detail={detail} f={f} tz={tz} />
          <p className="flex flex-wrap items-center gap-1.5 text-sm text-slate-700">
            <span className={overdue ? 'num font-medium text-red-700' : 'num'}>{t('cs.card.deadline', { time: f.dateTime(order.deadline) })}</span>
            {overdue && <Badge tone="danger">{t('orders.overdue')}</Badge>}
          </p>
          {!isOrderClosed(order.status) && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              <span>{t('common.risk')}</span>
              <RiskBadge risk={order.sla_risk} locale={locale} labels={riskLabels} />
              {order.risk_reason && <span className="min-w-0 break-words">{order.risk_reason}</span>}
            </div>
          )}
        </section>
        <section className="flex min-w-0 flex-col gap-0.5" aria-label={t('orders.detail.customer')}>
          <p className="text-xs text-slate-500">{t('orders.detail.customer')}</p>
          <p className="text-sm font-medium break-words text-slate-900">{order.customer_name}</p>
          <p className="num text-sm text-slate-600">{order.customer_phone}</p>
          {order.dropoff.area_name && <p className="mt-1 text-sm text-slate-800">{order.dropoff.area_name}</p>}
          <p className="text-xs break-words text-slate-500">{order.dropoff.address}</p>
        </section>
      </div>

      {live && order.route_id && (
        <section className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 text-sm" aria-label={t('cs.card.driverProgress')}>
          {detailQuery.isPending ? (
            <Skeleton className="h-4 w-48" />
          ) : stopsBefore !== null ? (
            <p className="font-medium text-slate-900">
              {stopsBefore === 0
                ? t('cs.card.nextStop')
                : stopsBefore === 1
                  ? t('cs.card.stopsBeforeOne')
                  : t('cs.card.stopsBefore', { count: f.number(stopsBefore) })}
            </p>
          ) : null}
          {vehicle ? (
            <DriverProgress vehicle={vehicle} f={f} />
          ) : vehicles.isPending ? (
            <Skeleton className="h-4 w-64" />
          ) : (
            <div className="flex flex-col gap-0.5">
              {order.driver_name && (
                <p className="flex items-center gap-2">
                  <TruckIcon className="size-4 shrink-0 text-slate-400" aria-hidden />
                  <span className="font-medium text-slate-900">{order.driver_name}</span>
                </p>
              )}
              <p className="text-xs text-slate-600">{t('cs.card.noVehicle')}</p>
            </div>
          )}
        </section>
      )}

      <footer className="mt-auto flex flex-wrap items-center gap-2 border-t border-slate-100 px-4 py-2.5">
        {canEdit('ordersNotify') && (
          <Button
            size="sm"
            icon={<SendIcon className="size-3.5" aria-hidden />}
            disabled={!etaSendable}
            title={etaSendable ? undefined : t('cs.card.sendEtaDisabled')}
            loading={notify.isPending}
            onClick={() => void sendEta()}
          >
            {t('cs.card.sendEta')}
          </Button>
        )}
        <TrackingLinkActions url={order.tracking_url} />
        {can('orders') && (
          <ButtonLink to={`/orders/${encodeURIComponent(order.id)}`} size="sm" variant="ghost" icon={<FileTextIcon className="size-3.5" aria-hidden />} className="ml-auto">
            {t('cs.card.openDetail')}
          </ButtonLink>
        )}
      </footer>
    </article>
  );
}
