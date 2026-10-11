// Repeater for order items (name, qty, sku). Error keys: items.<i>.name|qty|sku (same as the API).
import { useId } from 'react';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { newItem, type FormErrors, type ItemDraft } from './formModel';

export function ItemsEditor({
  items,
  onChange,
  errors,
  onFieldEdited,
}: {
  items: ItemDraft[];
  onChange: (items: ItemDraft[]) => void;
  errors: FormErrors;
  /** Clears server errors of edited fields. */
  onFieldEdited: (keys: string[]) => void;
}) {
  const { t } = useI18n();
  const base = useId();

  const patch = (index: number, p: Partial<ItemDraft>) => {
    onChange(items.map((it, i) => (i === index ? { ...it, ...p } : it)));
    onFieldEdited(Object.keys(p).map((k) => `items.${index}.${k}`));
  };
  const remove = (index: number) => {
    onChange(items.filter((_, i) => i !== index));
    // Indices shift after a removal: server errors of every row are stale.
    onFieldEdited(items.flatMap((_, i) => [`items.${i}.name`, `items.${i}.qty`, `items.${i}.sku`, `items.${i}`]));
  };

  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 ? (
        <p className="text-sm text-slate-500">{t('orders.create.noItems')}</p>
      ) : (
        <>
          <div className="hidden gap-2 text-xs font-medium text-slate-700 sm:flex" aria-hidden>
            <span className="min-w-40 flex-1">{t('orders.create.itemName')}</span>
            <span className="w-20">{t('orders.create.itemQty')}</span>
            <span className="w-32">{t('orders.create.itemSku')}</span>
            <span className="w-8" />
          </div>
          <ol className="flex flex-col gap-2">
            {items.map((it, i) => {
              const n = i + 1;
              const rowErrors = [errors[`items.${i}.name`], errors[`items.${i}.qty`], errors[`items.${i}.sku`], errors[`items.${i}`]].filter(Boolean);
              const errId = `${base}-item-${it.key}-error`;
              const describedBy = rowErrors.length ? errId : undefined;
              return (
                <li key={it.key} className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-40 flex-1">
                      <Input
                        value={it.name}
                        onChange={(e) => patch(i, { name: e.target.value })}
                        aria-label={t('orders.create.itemNameN', { n })}
                        placeholder={t('orders.create.itemName')}
                        invalid={!!errors[`items.${i}.name`]}
                        aria-describedby={describedBy}
                      />
                    </div>
                    <div className="w-20">
                      <Input
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={it.qty}
                        onChange={(e) => patch(i, { qty: e.target.value })}
                        aria-label={t('orders.create.itemQtyN', { n })}
                        invalid={!!errors[`items.${i}.qty`]}
                        aria-describedby={describedBy}
                      />
                    </div>
                    <div className="w-32">
                      <Input
                        value={it.sku}
                        onChange={(e) => patch(i, { sku: e.target.value })}
                        aria-label={t('orders.create.itemSkuN', { n })}
                        placeholder={t('orders.create.itemSku')}
                        invalid={!!errors[`items.${i}.sku`]}
                        aria-describedby={describedBy}
                      />
                    </div>
                    <IconButton
                      label={t('orders.create.removeItem', { n })}
                      icon={<Trash2Icon className="size-4" />}
                      onClick={() => remove(i)}
                    />
                  </div>
                  {rowErrors.length > 0 && (
                    <p id={errId} role="alert" className="text-xs text-red-700">
                      {rowErrors.join(' · ')}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
      <div>
        <Button size="sm" icon={<PlusIcon className="size-3.5" aria-hidden />} onClick={() => onChange([...items, newItem()])}>
          {t('orders.create.addItem')}
        </Button>
      </div>
    </div>
  );
}
