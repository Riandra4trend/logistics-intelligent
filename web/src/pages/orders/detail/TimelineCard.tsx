// Order history: creation, driver events (arrived, delivered, failed, COD…), cancellation.
import { useMemo } from 'react';
import type { OrderDetail } from '@/api/types';
import { Card } from '@/components/ui/layout';
import { Badge } from '@/components/ui/Badge';
import { Timeline, type TimelineEntry } from '@/components/ui/misc';
import { EmptyState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { ORDER_STATUS_COLORS, STOP_STATUS_COLORS } from '@/lib/status';
import { eventDetails, isDriverEventType, isRawLabel, sortTimeline } from './timeline';

const TYPE_COLORS: Record<string, string> = {
  created: ORDER_STATUS_COLORS.pending,
  assigned: ORDER_STATUS_COLORS.assigned,
  out_for_delivery: ORDER_STATUS_COLORS.out_for_delivery,
  arrived: STOP_STATUS_COLORS.arrived,
  delivered: ORDER_STATUS_COLORS.delivered,
  failed: ORDER_STATUS_COLORS.failed,
  cancelled: ORDER_STATUS_COLORS.cancelled,
  returned: ORDER_STATUS_COLORS.returned,
};

export function TimelineCard({ order, f }: { order: OrderDetail; f: Formatters }) {
  const { t, tOr } = useI18n();

  const items = useMemo<TimelineEntry[]>(() => {
    const sorted = sortTimeline(order.timeline);
    return sorted.map((e, i) => {
      const title = isRawLabel(e.type, e.label) && isDriverEventType(e.type) ? t(`orders.detail.event.${e.type}`) : e.label || e.type;
      const d = eventDetails(e.data);
      const meta: string[] = [];
      if (e.actor) meta.push(t('orders.detail.timeline.by', { actor: e.actor === 'driver' ? t('orders.detail.timeline.driver') : e.actor }));
      if (d.reason) meta.push(t('orders.detail.timeline.reason', { reason: tOr(`enum.failureReason.${d.reason}`, d.reason) }));
      if (d.recipient) meta.push(t('orders.detail.timeline.recipient', { name: d.recipient }));
      if (d.amount !== null) meta.push(t('orders.detail.timeline.amount', { amount: f.money(d.amount) }));
      if (d.method) meta.push(t('orders.detail.timeline.method', { method: tOr(`orders.detail.codMethod.${d.method}`, d.method) }));
      if (d.note) meta.push(t('orders.detail.timeline.note', { note: d.note }));
      const flagged = d.status === 'rejected' || d.status === 'conflict' || d.status === 'duplicate';
      return {
        key: `${e.at}-${e.type}-${i}`,
        title: (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{title}</span>
            {flagged && d.status && <Badge tone={d.status === 'duplicate' ? 'neutral' : 'warning'}>{tOr(`orders.detail.eventStatus.${d.status}`, d.status)}</Badge>}
          </span>
        ),
        time: f.dateTime(e.at),
        meta: meta.length > 0 ? meta.join(' · ') : undefined,
        color: TYPE_COLORS[e.type],
        current: i === sorted.length - 1,
        muted: d.status === 'rejected' || d.status === 'duplicate',
      };
    });
  }, [order.timeline, t, tOr, f]);

  return (
    <Card title={t('orders.detail.timeline.title')}>
      {items.length === 0 ? <EmptyState compact title={t('orders.detail.timeline.empty')} /> : <Timeline items={items} />}
    </Card>
  );
}
