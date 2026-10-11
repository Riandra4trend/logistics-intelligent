import { PlusIcon, Trash2Icon } from 'lucide-react';
import type { WaveTemplate } from '@/api/types';
import { Button, IconButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { InlineError, type ErrLookup } from './forms';
import { toMinutes } from './validation';

const pad = (n: number) => String(n).padStart(2, '0');
const fromMinutes = (m: number) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;

/** Planning wave templates of a depot (name, order cut-off, wave start). Errors: `${i}.name|cutoff|start`. */
export function WaveTemplatesEditor({
  value,
  onChange,
  errors,
  disabled,
}: {
  value: WaveTemplate[];
  onChange: (v: WaveTemplate[]) => void;
  errors: ErrLookup;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const update = (i: number, patch: Partial<WaveTemplate>) => onChange(value.map((w, j) => (j === i ? { ...w, ...patch } : w)));

  const add = () => {
    const last = value[value.length - 1];
    const lastStart = last ? toMinutes(last.start) : null;
    const start = lastStart === null ? 7 * 60 : Math.min(lastStart + 4 * 60, 23 * 60);
    onChange([...value, { name: '', cutoff: fromMinutes(Math.max(start - 60, 0)), start: fromMinutes(start) }]);
  };

  return (
    <div className="flex flex-col gap-2">
      {value.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-300 px-3 py-3 text-sm text-slate-500">{t('master.waves.empty')}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th scope="col" className="pb-1 font-medium">
                {t('master.waves.name')}
              </th>
              <th scope="col" className="w-32 pb-1 font-medium">
                {t('master.waves.cutoff')}
              </th>
              <th scope="col" className="w-32 pb-1 font-medium">
                {t('master.waves.start')}
              </th>
              {!disabled && (
                <th scope="col" className="w-9 pb-1">
                  <span className="sr-only">{t('common.actions')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {value.map((w, i) => {
              const eName = errors(`${i}.name`);
              const eCut = errors(`${i}.cutoff`);
              const eStart = errors(`${i}.start`);
              const eRow = errors(`${i}`);
              return (
                <tr key={i} className="align-top">
                  <td className="py-1 pr-2">
                    <Input
                      size="sm"
                      value={w.name}
                      invalid={!!eName}
                      disabled={disabled}
                      maxLength={60}
                      placeholder={t('master.waves.namePlaceholder')}
                      aria-label={t('master.waves.nameOf', { n: i + 1 })}
                      onChange={(e) => update(i, { name: e.target.value })}
                    />
                    <InlineError>{eName ?? (eCut || eStart ? null : eRow)}</InlineError>
                  </td>
                  <td className="py-1 pr-2">
                    <Input
                      size="sm"
                      type="time"
                      step={60}
                      className="num"
                      value={w.cutoff}
                      invalid={!!eCut}
                      disabled={disabled}
                      aria-label={t('master.waves.cutoffOf', { n: i + 1 })}
                      onChange={(e) => update(i, { cutoff: e.target.value })}
                    />
                    <InlineError>{eCut}</InlineError>
                  </td>
                  <td className="py-1 pr-2">
                    <Input
                      size="sm"
                      type="time"
                      step={60}
                      className="num"
                      value={w.start}
                      invalid={!!eStart}
                      disabled={disabled}
                      aria-label={t('master.waves.startOf', { n: i + 1 })}
                      onChange={(e) => update(i, { start: e.target.value })}
                    />
                    <InlineError>{eStart}</InlineError>
                  </td>
                  {!disabled && (
                    <td className="py-1">
                      <IconButton
                        size="sm"
                        label={t('master.waves.remove', { n: i + 1 })}
                        icon={<Trash2Icon className="size-3.5" />}
                        onClick={() => onChange(value.filter((_, j) => j !== i))}
                      />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {!disabled && (
        <div>
          <Button size="sm" variant="secondary" icon={<PlusIcon className="size-3.5" aria-hidden />} onClick={add}>
            {t('master.waves.add')}
          </Button>
        </div>
      )}
    </div>
  );
}
