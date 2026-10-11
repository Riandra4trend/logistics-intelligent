// Route of the order: driver, vehicle, position in the route and stops still ahead of it.
import type { ReactNode } from 'react';
import { RouteIcon } from 'lucide-react';
import type { OrderDetail } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { Card, DescriptionList } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { ButtonLink } from '../shared/ButtonLink';
import { isOrderClosed } from '../shared/orderUtils';

export function RouteCard({ order, f }: { order: OrderDetail; f: Formatters }) {
  const { t } = useI18n();
  const { can } = usePermissions();
  const route = order.route;

  if (!route) {
    const hint =
      order.status === 'needs_geocode'
        ? t('orders.detail.route.noneGeocode')
        : isOrderClosed(order.status) || order.status === 'failed'
          ? t('orders.detail.route.noneClosed')
          : t('orders.detail.route.nonePending');
    return (
      <Card title={t('orders.detail.route.title')}>
        <EmptyState compact icon={<RouteIcon className="size-6" aria-hidden />} title={t('orders.detail.route.none')} description={hint} />
      </Card>
    );
  }

  const live = !isOrderClosed(order.status) && order.status !== 'failed';
  const items: { label: ReactNode; value: ReactNode }[] = [
    { label: t('common.driver'), value: route.driver_name || order.driver_name || t('common.unknown') },
    { label: t('common.vehicle'), value: route.vehicle_plate || t('common.unknown') },
    { label: t('orders.detail.route.sequence'), value: <span className="num">{t('orders.detail.route.sequenceValue', { n: f.number(route.sequence) })}</span> },
  ];
  if (live) {
    items.push({
      label: t('orders.detail.route.stopsBefore'),
      value: (
        <span className="num">
          {route.stops_before === 0
            ? t('orders.detail.route.nextStop')
            : route.stops_before === 1
              ? t('orders.detail.route.stopsBeforeValueOne')
              : t('orders.detail.route.stopsBeforeValue', { count: f.number(route.stops_before) })}
        </span>
      ),
    });
  }

  return (
    <Card
      title={t('orders.detail.route.title')}
      actions={
        can('planning') ? (
          <ButtonLink to={`/planning?route=${encodeURIComponent(route.id)}`} size="sm" icon={<RouteIcon className="size-3.5" aria-hidden />}>
            {t('orders.detail.route.open')}
          </ButtonLink>
        ) : undefined
      }
    >
      <DescriptionList columns={2} items={items} />
    </Card>
  );
}
