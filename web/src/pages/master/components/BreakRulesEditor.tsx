import { useId } from 'react';
import { CoffeeIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import type { BreakRule } from '@/api/types';
import { Button, IconButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { InlineError, type ErrLookup } from './forms';
import { WeekdayPicker } from './WeekdayPicker';
import { BREAK_MAX_MINUTES, BREAK_MIN_MINUTES, numberOrNaN, numberValue } from './validation';

/**
 * Driver break rules: a break of `duration_min` must be taken between `earliest_start` and
 * `latest_end` on the chosen weekdays ([] = every day). Errors: `${i}.<field>` and `${i}` (row).
 */
export function BreakRulesEditor({
  value,
  onChange,
  errors,
  disabled,
}: {
  value: BreakRule[];
  onChange: (v: BreakRule[]) => void;
  errors: ErrLookup;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const update = (i: number, patch: Partial<BreakRule>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () =>
    onChange([...value, { name: value.length === 0 ? t('master.breaks.defaultName') : '', earliest_start: '11:30', latest_end: '13:30', duration_min: 30, weekdays: [] }]);

  return (
    <div className="flex flex-col gap-2">
      {value.length === 0 && (
        <p className="rounded-md border border-dashed border-slate-300 px-3 py-3 text-sm text-slate-500">{t('master.breaks.empty')}</p>
      )}
      {value.map((r, i) => (
        <BreakRuleRow
          key={i}
          index={i}
          rule={r}
          errors={errors}
          disabled={disabled}
          onChange={(patch) => update(i, patch)}
          onRemove={() => onChange(value.filter((_, j) => j !== i))}
        />
      ))}
      {!disabled && (
        <div>
          <Button size="sm" variant="secondary" icon={<PlusIcon className="size-3.5" aria-hidden />} onClick={add}>
            {t('master.breaks.add')}
          </Button>
        </div>
      )}
    </div>
  );
}

function BreakRuleRow({
  index: i,
  rule: r,
  errors,
  disabled,
  onChange,
  onRemove,
}: {
  index: number;
  rule: BreakRule;
  errors: ErrLookup;
  disabled?: boolean;
  onChange: (patch: Partial<BreakRule>) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const base = useId();
  const eName = errors(`${i}.name`);
  const eStart = errors(`${i}.earliest_start`);
  const eEnd = errors(`${i}.latest_end`);
  const eDur = errors(`${i}.duration_min`);
  const eDays = errors(`${i}.weekdays`);
  const eRow = !eName && !eStart && !eEnd && !eDur && !eDays ? errors(`${i}`) : null;
  return (
    <fieldset className="rounded-md border border-slate-200 p-3">
      <legend className="sr-only">{t('master.breaks.ruleN', { n: i + 1 })}</legend>
      <div className="flex items-start gap-2">
        <CoffeeIcon className="mt-1.5 size-4 shrink-0 text-slate-400" aria-hidden />
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_7rem_6rem]">
          <div className="col-span-2 flex flex-col gap-1 sm:col-span-1">
            <label htmlFor={`${base}-name`} className="text-xs font-medium text-slate-700">
              {t('master.breaks.name')}
            </label>
            <Input
              id={`${base}-name`}
              size="sm"
              value={r.name}
              maxLength={60}
              invalid={!!eName}
              disabled={disabled}
              placeholder={t('master.breaks.namePlaceholder')}
              onChange={(e) => onChange({ name: e.target.value })}
            />
            <InlineError>{eName}</InlineError>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${base}-start`} className="text-xs font-medium text-slate-700">
              {t('master.breaks.earliestStart')}
            </label>
            <Input
              id={`${base}-start`}
              size="sm"
              type="time"
              step={60}
              className="num"
              value={r.earliest_start}
              invalid={!!eStart}
              disabled={disabled}
              onChange={(e) => onChange({ earliest_start: e.target.value })}
            />
            <InlineError>{eStart}</InlineError>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${base}-end`} className="text-xs font-medium text-slate-700">
              {t('master.breaks.latestEnd')}
            </label>
            <Input
              id={`${base}-end`}
              size="sm"
              type="time"
              step={60}
              className="num"
              value={r.latest_end}
              invalid={!!eEnd}
              disabled={disabled}
              onChange={(e) => onChange({ latest_end: e.target.value })}
            />
            <InlineError>{eEnd}</InlineError>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${base}-dur`} className="text-xs font-medium text-slate-700">
              {t('master.breaks.duration')}
            </label>
            <Input
              id={`${base}-dur`}
              size="sm"
              type="number"
              inputMode="numeric"
              min={BREAK_MIN_MINUTES}
              max={BREAK_MAX_MINUTES}
              step={5}
              className="num text-right"
              value={numberValue(r.duration_min)}
              invalid={!!eDur}
              disabled={disabled}
              onChange={(e) => onChange({ duration_min: numberOrNaN(e.target.value) })}
            />
            <InlineError>{eDur}</InlineError>
          </div>
          <div className="col-span-2 flex flex-col gap-1 sm:col-span-4">
            <span id={`${base}-days`} className="text-xs font-medium text-slate-700">
              {t('master.breaks.weekdays')}
            </span>
            <WeekdayPicker
              value={r.weekdays}
              onChange={(weekdays) => onChange({ weekdays })}
              label={t('master.breaks.weekdaysOf', { n: i + 1 })}
              disabled={disabled}
              emptyHint={t('master.everyDay')}
            />
            <InlineError>{eDays ?? eRow}</InlineError>
          </div>
        </div>
        {!disabled && (
          <IconButton size="sm" label={t('master.breaks.remove', { n: i + 1 })} icon={<Trash2Icon className="size-3.5" />} onClick={onRemove} />
        )}
      </div>
    </fieldset>
  );
}
