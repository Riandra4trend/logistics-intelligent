import type { Weekday } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { cn } from '@/components/ui/cn';
import { WEEKDAYS } from '@/lib/time';

/**
 * Seven toggle buttons (Sen … Min). Keeps the value in weekday order. An empty selection is
 * meaningful in the contract ("every day"), so the caller shows that hint via `emptyHint`.
 */
export function WeekdayPicker({
  value,
  onChange,
  label,
  disabled,
  emptyHint,
  id,
}: {
  value: Weekday[];
  onChange: (v: Weekday[]) => void;
  /** Accessible group name, e.g. "Hari berlaku". */
  label: string;
  disabled?: boolean;
  /** Shown next to the buttons when nothing is selected (e.g. "Setiap hari"). */
  emptyHint?: string;
  id?: string;
}) {
  const { t } = useI18n();
  const toggle = (d: Weekday) => {
    const on = value.includes(d);
    onChange(on ? value.filter((x) => x !== d) : WEEKDAYS.filter((x) => x === d || value.includes(x)));
  };
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <div id={id} role="group" aria-label={label} className="inline-flex flex-wrap gap-0.5">
        {WEEKDAYS.map((d) => {
          const on = value.includes(d);
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              disabled={disabled}
              title={t(`enum.weekday.${d}`)}
              onClick={() => toggle(d)}
              className={cn(
                'h-7 min-w-9 rounded border px-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                on ? 'border-blue-700 bg-blue-700 text-white hover:bg-blue-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
              )}
            >
              <span aria-hidden>{t(`enum.weekdayShort.${d}`)}</span>
              <span className="sr-only">{t(`enum.weekday.${d}`)}</span>
            </button>
          );
        })}
      </div>
      {value.length === 0 && emptyHint && <span className="text-xs text-slate-500">{emptyHint}</span>}
    </div>
  );
}

/** "Sen, Rab, Jum" / "Setiap hari" summary of a weekday list. */
export function useWeekdaySummary() {
  const { t } = useI18n();
  return (days: Weekday[], everyDayLabel: string) =>
    days.length === 0 || days.length === 7 ? everyDayLabel : WEEKDAYS.filter((d) => days.includes(d)).map((d) => t(`enum.weekdayShort.${d}`)).join(', ');
}
