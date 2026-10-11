import { useId } from 'react';
import { MoonIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import type { RestrictionZone } from '@/api/types';
import { Button, IconButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { InlineError, type ErrLookup } from './forms';
import { WeekdayPicker } from './WeekdayPicker';
import { isOvernight } from './validation';

type ScheduleRow = RestrictionZone['schedule'][number];

/**
 * Restriction-zone schedule rows: weekdays ([] = every day) + start/end. An end before the start
 * means the window runs past midnight. Errors: `${i}.start|end|weekdays` and `${i}` (row).
 */
export function ScheduleEditor({
  value,
  onChange,
  errors,
  disabled,
}: {
  value: ScheduleRow[];
  onChange: (v: ScheduleRow[]) => void;
  errors: ErrLookup;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const update = (i: number, patch: Partial<ScheduleRow>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-2">
      {value.map((r, i) => (
        <ScheduleRowEditor
          key={i}
          index={i}
          row={r}
          errors={errors}
          disabled={disabled}
          onChange={(patch) => update(i, patch)}
          onRemove={() => onChange(value.filter((_, j) => j !== i))}
        />
      ))}
      {!disabled && (
        <div>
          <Button
            size="sm"
            variant="secondary"
            icon={<PlusIcon className="size-3.5" aria-hidden />}
            onClick={() => onChange([...value, { weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '10:00' }])}
          >
            {t('master.schedule.add')}
          </Button>
        </div>
      )}
    </div>
  );
}

function ScheduleRowEditor({
  index: i,
  row,
  errors,
  disabled,
  onChange,
  onRemove,
}: {
  index: number;
  row: ScheduleRow;
  errors: ErrLookup;
  disabled?: boolean;
  onChange: (patch: Partial<ScheduleRow>) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const base = useId();
  const eStart = errors(`${i}.start`);
  const eEnd = errors(`${i}.end`);
  const eDays = errors(`${i}.weekdays`);
  const eRow = !eStart && !eEnd && !eDays ? errors(`${i}`) : null;
  const overnight = !eStart && !eEnd && isOvernight(row.start, row.end);
  return (
    <fieldset className="rounded-md border border-slate-200 p-2.5">
      <legend className="sr-only">{t('master.schedule.rowN', { n: i + 1 })}</legend>
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <WeekdayPicker
            value={row.weekdays}
            onChange={(weekdays) => onChange({ weekdays })}
            label={t('master.schedule.weekdaysOf', { n: i + 1 })}
            disabled={disabled}
            emptyHint={t('master.everyDay')}
          />
          <InlineError>{eDays}</InlineError>
          <div className="flex flex-wrap items-start gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor={`${base}-s`} className="text-xs font-medium text-slate-700">
                {t('master.schedule.start')}
              </label>
              <Input
                id={`${base}-s`}
                size="sm"
                type="time"
                step={60}
                className="num w-28"
                value={row.start}
                invalid={!!eStart}
                disabled={disabled}
                onChange={(e) => onChange({ start: e.target.value })}
              />
              <InlineError>{eStart}</InlineError>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${base}-e`} className="text-xs font-medium text-slate-700">
                {t('master.schedule.end')}
              </label>
              <Input
                id={`${base}-e`}
                size="sm"
                type="time"
                step={60}
                className="num w-28"
                value={row.end}
                invalid={!!eEnd}
                disabled={disabled}
                onChange={(e) => onChange({ end: e.target.value })}
              />
              <InlineError>{eEnd}</InlineError>
            </div>
            {overnight && (
              <span className="mt-6 inline-flex items-center gap-1 text-xs text-slate-600">
                <MoonIcon className="size-3.5 text-slate-400" aria-hidden />
                {t('master.schedule.overnight')}
              </span>
            )}
          </div>
          <InlineError>{eRow}</InlineError>
        </div>
        {!disabled && (
          <IconButton size="sm" label={t('master.schedule.remove', { n: i + 1 })} icon={<Trash2Icon className="size-3.5" />} onClick={onRemove} />
        )}
      </div>
    </fieldset>
  );
}
