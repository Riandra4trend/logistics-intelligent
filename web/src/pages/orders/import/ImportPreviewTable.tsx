// Preview of the parsed rows (ImportResult.preview = first 20 OrderCreate rows).
import type { OrderCreate } from '@/api/types';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Badge';
import { ServiceTypeLabel } from '@/components/domain/pickers';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { EMPTY } from '@/lib/format';
import { formatLatLng } from '../shared/orderUtils';

interface Row {
  idx: number;
  order: OrderCreate;
}

export function ImportPreviewTable({ preview }: { preview: OrderCreate[] }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const rows: Row[] = preview.map((order, idx) => ({ idx, order }));

  const columns: Column<Row>[] = [
    { key: 'n', header: '#', align: 'right', className: 'w-10', cell: (r) => r.idx + 1 },
    { key: 'ref', header: t('orders.col.ref'), cell: (r) => <span className="font-mono text-xs whitespace-nowrap">{r.order.external_ref}</span> },
    { key: 'service', header: t('orders.col.service'), cell: (r) => <ServiceTypeLabel code={r.order.service_type} /> },
    {
      key: 'customer',
      header: t('orders.col.customer'),
      cell: (r) => (
        <div className="max-w-44 min-w-0">
          <div className="truncate">{r.order.customer_name}</div>
          <div className="num truncate text-xs text-slate-500">{r.order.customer_phone}</div>
        </div>
      ),
    },
    {
      key: 'address',
      header: t('common.address'),
      cell: (r) => (
        <div className="max-w-64 min-w-0" title={r.order.dropoff.address}>
          <div className="truncate">{r.order.dropoff.address}</div>
          <div className="text-xs text-slate-500">
            {r.order.dropoff.address_type ? tOr(`enum.addressType.${r.order.dropoff.address_type}`, r.order.dropoff.address_type) : null}
          </div>
        </div>
      ),
    },
    {
      key: 'pin',
      header: t('orders.import.pin'),
      className: 'whitespace-nowrap',
      cell: (r) =>
        typeof r.order.dropoff.lat === 'number' && typeof r.order.dropoff.lng === 'number' ? (
          <span className="num text-xs">{formatLatLng({ lat: r.order.dropoff.lat, lng: r.order.dropoff.lng })}</span>
        ) : (
          <span className="text-xs text-slate-500">{t('orders.import.geocodeLater')}</span>
        ),
    },
    {
      key: 'window',
      header: t('common.window'),
      className: 'whitespace-nowrap',
      cell: (r) => <span className="num">{f.timeRange(r.order.window_start, r.order.window_end)}</span>,
    },
    { key: 'weight', header: t('common.weight'), align: 'right', cell: (r) => (r.order.weight_kg !== undefined ? f.weight(r.order.weight_kg) : EMPTY) },
    { key: 'volume', header: t('common.volume'), align: 'right', cell: (r) => (r.order.volume_m3 !== undefined ? f.volume(r.order.volume_m3) : EMPTY) },
    { key: 'parcels', header: t('common.parcels'), align: 'right', cell: (r) => (r.order.parcel_count !== undefined ? f.number(r.order.parcel_count) : EMPTY) },
    {
      key: 'cod',
      header: t('common.cod'),
      align: 'right',
      className: 'whitespace-nowrap',
      cell: (r) => (r.order.cod_amount ? f.money(r.order.cod_amount) : EMPTY),
    },
    {
      key: 'pd',
      header: t('orders.pd'),
      cell: (r) =>
        r.order.pickup ? (
          <Badge tone="violet" title={r.order.pickup.address}>
            {t('orders.pd')}
          </Badge>
        ) : (
          EMPTY
        ),
    },
  ];

  return (
    <DataTable
      dense
      stickyHeader={false}
      columns={columns}
      rows={rows}
      rowKey={(r) => String(r.idx)}
      caption={t('orders.import.previewTitle', { count: preview.length })}
      emptyTitle={t('orders.import.previewEmpty')}
    />
  );
}
