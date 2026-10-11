import { PlusIcon, Trash2Icon } from 'lucide-react';
import type { Compartment, TempZone } from '@/api/types';
import { Button, IconButton } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { InlineError, type ErrLookup } from './forms';
import { TEMP_ZONES, numberOrNaN, numberValue } from './validation';

/**
 * Temperature compartments of a truck (dry / chilled / frozen sections): zone + kg + m³ per row.
 * Errors: `${i}.capacity_kg|capacity_m3|zone` and `${i}` (row). Shows the totals against the
 * vehicle capacity as a non-blocking check.
 */
export function CompartmentsEditor({
  value,
  onChange,
  errors,
  disabled,
  vehicleCapacityKg,
  vehicleCapacityM3,
}: {
  value: Compartment[];
  onChange: (v: Compartment[]) => void;
  errors: ErrLookup;
  disabled?: boolean;
  vehicleCapacityKg: number;
  vehicleCapacityM3: number;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const update = (i: number, patch: Partial<Compartment>) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const totalKg = value.reduce((s, c) => s + (Number.isFinite(c.capacity_kg) ? c.capacity_kg : 0), 0);
  const totalM3 = value.reduce((s, c) => s + (Number.isFinite(c.capacity_m3) ? c.capacity_m3 : 0), 0);
  const overKg = Number.isFinite(vehicleCapacityKg) && vehicleCapacityKg > 0 && totalKg > vehicleCapacityKg + 1e-9;
  const overM3 = Number.isFinite(vehicleCapacityM3) && vehicleCapacityM3 > 0 && totalM3 > vehicleCapacityM3 + 1e-9;

  return (
    <div className="flex flex-col gap-2">
      {value.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-300 px-3 py-3 text-sm text-slate-500">{t('master.compartments.empty')}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th scope="col" className="pb-1 font-medium">
                {t('master.compartments.zone')}
              </th>
              <th scope="col" className="w-36 pb-1 text-right font-medium">
                {t('master.compartments.kg')}
              </th>
              <th scope="col" className="w-36 pb-1 text-right font-medium">
                {t('master.compartments.m3')}
              </th>
              {!disabled && (
                <th scope="col" className="w-9 pb-1">
                  <span className="sr-only">{t('common.actions')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {value.map((c, i) => {
              const eKg = errors(`${i}.capacity_kg`);
              const eM3 = errors(`${i}.capacity_m3`);
              const eZone = errors(`${i}.zone`) ?? (!eKg && !eM3 ? errors(`${i}`) : null);
              return (
                <tr key={i} className="align-top">
                  <td className="py-1 pr-2">
                    <Select
                      size="sm"
                      value={c.zone}
                      disabled={disabled}
                      invalid={!!eZone}
                      aria-label={t('master.compartments.zoneOf', { n: i + 1 })}
                      onChange={(e) => update(i, { zone: e.target.value as TempZone })}
                      options={TEMP_ZONES.map((z) => ({ value: z, label: t(`enum.tempZone.${z}`) }))}
                    />
                    <InlineError>{eZone}</InlineError>
                  </td>
                  <td className="py-1 pr-2">
                    <Input
                      size="sm"
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      className="num text-right"
                      value={numberValue(c.capacity_kg)}
                      invalid={!!eKg}
                      disabled={disabled}
                      aria-label={t('master.compartments.kgOf', { n: i + 1 })}
                      onChange={(e) => update(i, { capacity_kg: numberOrNaN(e.target.value) })}
                    />
                    <InlineError>{eKg}</InlineError>
                  </td>
                  <td className="py-1 pr-2">
                    <Input
                      size="sm"
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      className="num text-right"
                      value={numberValue(c.capacity_m3)}
                      invalid={!!eM3}
                      disabled={disabled}
                      aria-label={t('master.compartments.m3Of', { n: i + 1 })}
                      onChange={(e) => update(i, { capacity_m3: numberOrNaN(e.target.value) })}
                    />
                    <InlineError>{eM3}</InlineError>
                  </td>
                  {!disabled && (
                    <td className="py-1">
                      <IconButton
                        size="sm"
                        label={t('master.compartments.remove', { n: i + 1 })}
                        icon={<Trash2Icon className="size-3.5" />}
                        onClick={() => onChange(value.filter((_, j) => j !== i))}
                      />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-slate-200 text-xs text-slate-600">
              <td className="pt-1.5">{t('common.total')}</td>
              <td className={overKg ? 'num pt-1.5 pr-2 text-right font-medium text-amber-800' : 'num pt-1.5 pr-2 text-right'}>{f.weight(totalKg)}</td>
              <td className={overM3 ? 'num pt-1.5 pr-2 text-right font-medium text-amber-800' : 'num pt-1.5 pr-2 text-right'}>{f.volume(totalM3)}</td>
              {!disabled && <td />}
            </tr>
          </tfoot>
        </table>
      )}
      {(overKg || overM3) && <p className="text-xs text-amber-800">{t('master.compartments.overCapacity')}</p>}
      {!disabled && (
        <div>
          <Button
            size="sm"
            variant="secondary"
            icon={<PlusIcon className="size-3.5" aria-hidden />}
            onClick={() => onChange([...value, { zone: value.length === 0 ? 'dry' : 'chilled', capacity_kg: Number.NaN, capacity_m3: Number.NaN }])}
          >
            {t('master.compartments.add')}
          </Button>
        </div>
      )}
    </div>
  );
}
