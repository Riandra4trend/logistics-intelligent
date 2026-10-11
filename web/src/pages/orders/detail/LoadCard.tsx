// Load, COD, handling notes, required skills and the item list of an order.
import type { OrderDetail } from '@/api/types';
import { Card, DescriptionList } from '@/components/ui/layout';
import { Badge } from '@/components/ui/Badge';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { EMPTY } from '@/lib/format';

type Item = OrderDetail['items'][number];
interface ItemRow {
  idx: number;
  item: Item;
}

export function LoadCard({ order, f }: { order: OrderDetail; f: Formatters }) {
  const { t, tOr } = useI18n();
  const rows: ItemRow[] = order.items.map((item, idx) => ({ idx, item }));
  const columns: Column<ItemRow>[] = [
    { key: 'name', header: t('orders.create.itemName'), cell: (r) => <span className="break-words">{r.item.name}</span> },
    { key: 'sku', header: t('orders.create.itemSku'), cell: (r) => (r.item.sku ? <span className="font-mono text-xs">{r.item.sku}</span> : EMPTY) },
    { key: 'qty', header: t('orders.create.itemQty'), align: 'right', className: 'w-20', cell: (r) => f.number(r.item.qty, 2) },
  ];

  return (
    <Card title={t('orders.detail.load.title')}>
      <div className="flex flex-col gap-4">
        <DescriptionList
          columns={2}
          items={[
            { label: t('common.weight'), value: <span className="num">{f.weight(order.weight_kg)}</span> },
            { label: t('common.volume'), value: <span className="num">{f.volume(order.volume_m3)}</span> },
            { label: t('common.parcels'), value: <span className="num">{f.number(order.parcel_count)}</span> },
            { label: t('common.cod'), value: <span className="num">{order.cod_amount > 0 ? f.money(order.cod_amount) : t('orders.detail.noCod')}</span> },
            {
              label: t('orders.detail.skills'),
              full: true,
              value:
                order.required_skills.length > 0 ? (
                  <span className="flex flex-wrap gap-1">
                    {order.required_skills.map((s) => (
                      <Badge key={s}>{tOr(`enum.skill.${s}`, s)}</Badge>
                    ))}
                  </span>
                ) : (
                  EMPTY
                ),
            },
            { label: t('orders.detail.handlingNotes'), full: true, value: order.handling_notes || EMPTY },
          ]}
        />
        <DataTable
          dense
          stickyHeader={false}
          columns={columns}
          rows={rows}
          rowKey={(r) => String(r.idx)}
          caption={t('orders.detail.items')}
          emptyTitle={t('orders.detail.itemsEmpty')}
        />
      </div>
    </Card>
  );
}
