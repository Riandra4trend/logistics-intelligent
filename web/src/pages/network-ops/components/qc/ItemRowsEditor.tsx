import { useId } from 'react';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { Input, parseNumberInput } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import type { SkuIndex } from '../sites';

export interface ItemRow {
  key: number;
  sku: string;
  qty: string;
}

let rowSeq = 1;
export const newItemRow = (): ItemRow => ({ key: rowSeq++, sku: '', qty: '1' });

/** Rows with a usable SKU code and a positive whole quantity. */
export function validItems(rows: ItemRow[]): { sku_code: string; qty: number }[] {
  const out: { sku_code: string; qty: number }[] = [];
  for (const r of rows) {
    const qty = parseNumberInput(r.qty);
    if (r.sku.trim() && qty !== null && qty > 0) out.push({ sku_code: r.sku.trim(), qty: Math.round(qty) });
  }
  return out;
}

/** SKU code + quantity rows (SKU codes suggested from GET /network/skus). */
export function ItemRowsEditor({
  rows,
  onChange,
  skus,
  disabled,
  errors,
}: {
  rows: ItemRow[];
  onChange: (rows: ItemRow[]) => void;
  skus: SkuIndex;
  disabled?: boolean;
  /** Server field errors keyed by row index (`items.<i>.sku_code` / `.qty`). */
  errors?: Record<string, string>;
}) {
  const { t } = useI18n();
  const listId = useId();
  const set = (key: number, patch: Partial<ItemRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-1.5">
      <datalist id={listId}>
        {skus.list.map((s) => (
          <option key={s.id} value={s.code}>
            {s.name}
          </option>
        ))}
      </datalist>
      <div className="grid grid-cols-[minmax(0,1fr)_72px_28px] gap-x-1.5 text-xs font-medium text-slate-700" aria-hidden>
        <span>{t('netops.qc.skuCode')}</span>
        <span>{t('netops.qc.qty')}</span>
        <span />
      </div>
      {rows.map((r, i) => {
        const skuErr = errors?.[`items.${i}.sku_code`];
        const qtyErr = errors?.[`items.${i}.qty`];
        const known = r.sku.trim() ? skus.byCode.get(r.sku.trim()) : undefined;
        return (
          <div key={r.key} className="flex flex-col gap-0.5">
            <div className="grid grid-cols-[minmax(0,1fr)_72px_28px] items-center gap-x-1.5">
              <Input
                size="sm"
                list={listId}
                value={r.sku}
                disabled={disabled}
                invalid={!!skuErr}
                aria-label={t('netops.qc.skuRow', { n: i + 1 })}
                placeholder={t('netops.qc.skuPlaceholder')}
                onChange={(e) => set(r.key, { sku: e.target.value })}
              />
              <Input
                size="sm"
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                value={r.qty}
                disabled={disabled}
                invalid={!!qtyErr}
                aria-label={t('netops.qc.qtyRow', { n: i + 1 })}
                onChange={(e) => set(r.key, { qty: e.target.value })}
                className="text-right"
              />
              <IconButton
                size="sm"
                label={t('netops.qc.removeItem', { n: i + 1 })}
                icon={<Trash2Icon className="size-3.5" aria-hidden />}
                disabled={disabled || rows.length <= 1}
                onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
              />
            </div>
            {known && <span className="truncate pl-0.5 text-2xs text-slate-500">{known.name}</span>}
            {(skuErr || qtyErr) && (
              <span role="alert" className="text-2xs text-red-700">
                {[skuErr, qtyErr].filter(Boolean).join('; ')}
              </span>
            )}
          </div>
        );
      })}
      <div>
        <Button size="xs" variant="ghost" icon={<PlusIcon className="size-3.5" aria-hidden />} disabled={disabled} onClick={() => onChange([...rows, newItemRow()])}>
          {t('netops.qc.addItem')}
        </Button>
      </div>
    </div>
  );
}
