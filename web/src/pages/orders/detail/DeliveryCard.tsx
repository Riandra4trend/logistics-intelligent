// Delivery status: ETA window (customer-facing) with P10–P90, or the outcome (delivered / failed /
// returned / cancelled); deadline, SLA risk, failed-delivery risk (LG-FR-40..45).
import type { ReactNode } from 'react';
import { BanIcon, CircleCheckIcon, CircleXIcon, ClockIcon, Undo2Icon } from 'lucide-react';
import type { OrderDetail } from '@/api/types';
import { Card, DescriptionList } from '@/components/ui/layout';
import { Badge, RiskBadge } from '@/components/ui/Badge';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { EMPTY } from '@/lib/format';
import { ORDER_STATUS_COLORS } from '@/lib/status';
import { useNow } from '@/lib/hooks';
import { useRiskLabels } from '../shared/hooks';
import { isOrderClosed } from '../shared/orderUtils';

function Outcome({ icon, color, title, children }: { icon: ReactNode; color: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="mt-0.5 shrink-0" style={{ color }} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-lg leading-7 font-semibold text-slate-900">{title}</p>
        {children && <div className="mt-0.5 flex flex-col gap-0.5 text-sm text-slate-600">{children}</div>}
      </div>
    </div>
  );
}

export function DeliveryCard({ order, f }: { order: OrderDetail; f: Formatters }) {
  const { t, tOr, locale } = useI18n();
  const riskLabels = useRiskLabels();
  const now = useNow(60_000);
  const reason = order.failure_reason ? tOr(`enum.failureReason.${order.failure_reason}`, order.failure_reason) : null;
  // Delivered / cancelled / returned. Failed orders keep their risks: they inform the re-attempt decision.
  const finished = isOrderClosed(order.status);
  const overdue = !finished && order.status !== 'failed' && Date.parse(order.deadline) < now;

  let headline: ReactNode;
  switch (order.status) {
    case 'delivered':
      headline = (
        <Outcome
          icon={<CircleCheckIcon className="size-6" />}
          color={ORDER_STATUS_COLORS.delivered}
          title={order.delivered_at ? t('orders.detail.deliveredAt', { time: f.dateTime(order.delivered_at) }) : t('enum.orderStatus.delivered')}
        >
          {order.recipient_name && <p>{t('orders.detail.recipient', { name: order.recipient_name })}</p>}
        </Outcome>
      );
      break;
    case 'failed':
      headline = (
        <Outcome icon={<CircleXIcon className="size-6" />} color={ORDER_STATUS_COLORS.failed} title={t('orders.detail.failed')}>
          {reason && <p>{t('orders.detail.failureReason', { reason })}</p>}
          <p>{t('orders.detail.failedNext')}</p>
        </Outcome>
      );
      break;
    case 'returned':
      headline = (
        <Outcome icon={<Undo2Icon className="size-6" />} color={ORDER_STATUS_COLORS.returned} title={t('orders.detail.returned')}>
          {reason && <p>{t('orders.detail.failureReason', { reason })}</p>}
        </Outcome>
      );
      break;
    case 'cancelled':
      headline = <Outcome icon={<BanIcon className="size-6" />} color={ORDER_STATUS_COLORS.cancelled} title={t('orders.detail.cancelled')} />;
      break;
    default:
      headline = order.eta ? (
        <div className="min-w-0">
          <p className="text-xs text-slate-500">{t('orders.detail.eta.label')}</p>
          <p className="num text-2xl leading-8 font-semibold text-slate-900">{f.timeRange(order.eta.window_start, order.eta.window_end)}</p>
          <p className="num mt-0.5 text-sm text-slate-600">
            {t('orders.detail.eta.p50', { time: f.time(order.eta.eta) })}
            <span aria-hidden> · </span>
            {t('orders.detail.eta.range', { range: f.timeRange(order.eta.p10, order.eta.p90) })}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">{t('orders.detail.eta.updated', { time: f.relative(order.eta.updated_at) })}</p>
        </div>
      ) : (
        <Outcome icon={<ClockIcon className="size-6" />} color={ORDER_STATUS_COLORS.pending} title={t('orders.detail.eta.none')}>
          <p>{t('orders.detail.eta.noneHint')}</p>
        </Outcome>
      );
  }

  return (
    <Card title={t('orders.detail.delivery.title')}>
      <div className="flex flex-col gap-4">
        {headline}
        <DescriptionList
          columns={3}
          items={[
            {
              label: t('orders.detail.customerWindow'),
              value: order.window_start || order.window_end ? <span className="num">{f.timeRange(order.window_start, order.window_end)}</span> : t('orders.detail.noWindow'),
            },
            {
              label: t('common.deadline'),
              value: (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <span className={overdue ? 'num font-medium text-red-700' : 'num'}>{f.dateTime(order.deadline)}</span>
                  {overdue && <Badge tone="danger">{t('orders.overdue')}</Badge>}
                </span>
              ),
            },
            { label: t('orders.detail.attempts'), value: <span className="num">{f.number(order.attempts)}</span> },
            // Risks only matter while the delivery is still ahead (stale scores on finished orders mislead).
            ...(finished
              ? []
              : [
                  {
                    label: t('orders.detail.slaRisk'),
                    value: (
                      <span className="flex flex-col gap-0.5">
                        <span>
                          <RiskBadge risk={order.sla_risk} locale={locale} labels={riskLabels} />
                        </span>
                        {order.risk_reason && <span className="text-xs text-slate-600">{order.risk_reason}</span>}
                      </span>
                    ),
                  },
                  {
                    label: t('orders.detail.failedRisk'),
                    value:
                      order.failed_delivery_risk === null ? (
                        EMPTY
                      ) : (
                        <span className="flex flex-col gap-0.5">
                          <span>
                            <RiskBadge risk={order.failed_delivery_risk} locale={locale} labels={riskLabels} />
                          </span>
                          <span className="text-xs text-slate-500">{t('orders.detail.failedRiskHint')}</span>
                        </span>
                      ),
                  },
                ]),
          ]}
        />
      </div>
    </Card>
  );
}
