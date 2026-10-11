// Columns of the order list (LG-FR-04/05/10).
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { Order } from '@/api/types';
import type { Column } from '@/components/ui/DataTable';
import { Badge, RiskBadge } from '@/components/ui/Badge';
import { OrderStatusBadge } from '@/components/domain/statusBadges';
import { ServiceTypeLabel } from '@/components/domain/pickers';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { useNow } from '@/lib/hooks';
import { EMPTY } from '@/lib/format';
import { useRiskLabels } from '../shared/hooks';
import { isOrderClosed } from '../shared/orderUtils';

export function useOrderColumns(): Column<Order>[] {
  const { t, locale } = useI18n();
  const f = useFormat();
  const riskLabels = useRiskLabels();
  const now = useNow(60_000);

  return useMemo<Column<Order>[]>(
    () => [
      {
        key: 'ref',
        header: t('orders.col.ref'),
        cell: (o) => (
          <div className="min-w-0">
            <Link
              to={`/orders/${encodeURIComponent(o.id)}`}
              onClick={(e) => e.stopPropagation()}
              className="font-medium whitespace-nowrap text-blue-700 hover:underline"
            >
              {o.external_ref}
            </Link>
            <div className="num font-mono text-2xs whitespace-nowrap text-slate-500">{o.tracking_code}</div>
          </div>
        ),
      },
      {
        key: 'customer',
        header: t('orders.col.customer'),
        cell: (o) => (
          <div className="max-w-44 min-w-0">
            <div className="truncate" title={o.customer_name}>
              {o.customer_name}
            </div>
            <div className="num truncate text-xs text-slate-500">{o.customer_phone}</div>
          </div>
        ),
      },
      {
        key: 'area',
        header: t('orders.col.area'),
        cell: (o) => (
          <div className="max-w-64 min-w-0" title={o.dropoff.address}>
            <div className="truncate">{o.dropoff.area_name ?? o.dropoff.address}</div>
            {o.dropoff.area_name && <div className="truncate text-xs text-slate-500">{o.dropoff.address}</div>}
          </div>
        ),
      },
      { key: 'service', header: t('orders.col.service'), cell: (o) => <ServiceTypeLabel code={o.service_type} /> },
      {
        key: 'status',
        header: t('common.status'),
        cell: (o) => (
          <span className="inline-flex items-center gap-1">
            <OrderStatusBadge status={o.status} />
            {o.pickup && (
              <Badge tone="violet" title={t('orders.pdLong')}>
                {t('orders.pd')}
              </Badge>
            )}
          </span>
        ),
      },
      {
        key: 'window',
        header: t('common.window'),
        className: 'whitespace-nowrap',
        cell: (o) => <span className="num">{f.timeRange(o.window_start, o.window_end)}</span>,
      },
      {
        key: 'deadline',
        header: t('common.deadline'),
        className: 'whitespace-nowrap',
        cell: (o) => {
          const overdue = !isOrderClosed(o.status) && o.status !== 'failed' && Date.parse(o.deadline) < now;
          return (
            <span className={overdue ? 'num font-medium text-red-700' : 'num'} title={overdue ? t('orders.overdue') : undefined}>
              {f.dateTime(o.deadline)}
            </span>
          );
        },
      },
      {
        key: 'eta',
        header: t('orders.col.eta'),
        className: 'whitespace-nowrap',
        cell: (o) =>
          o.eta ? (
            <span className="num" title={t('orders.etaP50Title', { time: f.time(o.eta.eta) })}>
              {f.timeRange(o.eta.window_start, o.eta.window_end)}
            </span>
          ) : (
            <span className="text-slate-500">{EMPTY}</span>
          ),
      },
      {
        key: 'risk',
        header: t('common.risk'),
        cell: (o) => (
          <span title={o.risk_reason ?? undefined}>
            <RiskBadge risk={o.sla_risk} locale={locale} labels={riskLabels} />
          </span>
        ),
      },
      {
        key: 'driver',
        header: t('common.driver'),
        cell: (o) => <span className="whitespace-nowrap">{o.driver_name ?? EMPTY}</span>,
      },
      {
        key: 'cod',
        header: t('common.cod'),
        align: 'right',
        className: 'whitespace-nowrap',
        cell: (o) => (o.cod_amount > 0 ? f.money(o.cod_amount) : EMPTY),
      },
      { key: 'attempts', header: t('orders.col.attempts'), align: 'right', cell: (o) => f.number(o.attempts) },
    ],
    [t, f, locale, riskLabels, now],
  );
}
