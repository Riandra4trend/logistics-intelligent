import { CopyIcon, PlusIcon, XIcon } from 'lucide-react';
import type { OpeningHours, Weekday } from '@/api/types';
import { Button, IconButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { WEEKDAYS } from '@/lib/time';
import { InlineError, type ErrLookup } from './forms';
import { toMinutes } from './validation';

type Interval = { open: string; close: string };

const pad = (n: number) => String(n).padStart(2, '0');
const fromMinutes = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/** Default for a new interval: after the last one of the day (or a common 08:00–17:00 day). */
function nextInterval(list: Interval[]): Interval {
  const last = list[list.length - 1];
  const lastClose = last ? toMinutes(last.close) : null;
  if (lastClose === null) return { open: '08:00', close: '17:00' };
  const open = Math.min(lastClose + 60, 22 * 60);
  return { open: fromMinutes(open), close: fromMinutes(Math.min(open + 120, 23 * 60 + 59)) };
}

/**
 * Opening hours per weekday: several open/close intervals per day; a day without intervals is
 * closed (contract: missing day = closed). Errors are looked up as `${day}.${index}`.
 */
export function OpeningHoursEditor({
  value,
  onChange,
  errors,
  disabled,
}: {
  value: OpeningHours;
  onChange: (v: OpeningHours) => void;
  errors: ErrLookup;
  disabled?: boolean;
}) {
  const { t } = useI18n();

  const setDay = (day: Weekday, list: Interval[]) => onChange({ ...value, [day]: list });
  const monday = value.mon ?? [];
  const copyMondayToAll = () => {
    const next: OpeningHours = {};
    for (const d of WEEKDAYS) next[d] = monday.map((iv) => ({ ...iv }));
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-2">
      {!disabled && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">{t('master.hours.hint')}</p>
          <Button
            size="sm"
            variant="secondary"
            icon={<CopyIcon className="size-3.5" aria-hidden />}
            onClick={copyMondayToAll}
            disabled={monday.length === 0}
            title={monday.length === 0 ? t('master.hours.copyMondayDisabled') : undefined}
          >
            {t('master.hours.copyMonday')}
          </Button>
        </div>
      )}
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
        {WEEKDAYS.map((day) => {
          const list = value[day] ?? [];
          const dayLabel = t(`enum.weekday.${day}`);
          return (
            <li key={day} className="flex flex-wrap items-start gap-x-3 gap-y-1.5 px-3 py-2">
              <span className="w-16 shrink-0 pt-1 text-sm font-medium text-slate-800">{dayLabel}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                {list.length === 0 && (
                  <span className="inline-flex h-7 items-center text-sm text-slate-500">{t('master.hours.closed')}</span>
                )}
                {list.map((iv, i) => {
                  const err = errors(`${day}.${i}`);
                  const update = (patch: Partial<Interval>) => setDay(day, list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                  return (
                    <div key={i}>
                      <div className="flex items-center gap-1.5">
                        <Input
                          type="time"
                          size="sm"
                          step={60}
                          className={cn('num w-28')}
                          value={iv.open}
                          invalid={!!err}
                          disabled={disabled}
                          aria-label={t('master.hours.openAt', { day: dayLabel })}
                          onChange={(e) => update({ open: e.target.value })}
                        />
                        <span aria-hidden className="text-slate-500">
                          –
                        </span>
                        <Input
                          type="time"
                          size="sm"
                          step={60}
                          className="num w-28"
                          value={iv.close}
                          invalid={!!err}
                          disabled={disabled}
                          aria-label={t('master.hours.closeAt', { day: dayLabel })}
                          onChange={(e) => update({ close: e.target.value })}
                        />
                        {!disabled && (
                          <IconButton
                            size="sm"
                            label={t('master.hours.removeInterval', { day: dayLabel })}
                            icon={<XIcon className="size-3.5" />}
                            onClick={() => setDay(day, list.filter((_, j) => j !== i))}
                          />
                        )}
                      </div>
                      <InlineError>{err}</InlineError>
                    </div>
                  );
                })}
              </div>
              {!disabled && (
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<PlusIcon className="size-3.5" aria-hidden />}
                    onClick={() => setDay(day, [...list, nextInterval(list)])}
                    aria-label={t('master.hours.addIntervalFor', { day: dayLabel })}
                  >
                    {t('master.hours.addInterval')}
                  </Button>
                  {list.length > 0 && (
                    <Button size="xs" variant="ghost" onClick={() => setDay(day, [])} aria-label={t('master.hours.markClosedFor', { day: dayLabel })}>
                      {t('master.hours.markClosed')}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Compact summary for tables: "Sen–Sab 06:00–22:00 · Min 07:00–18:00" style, grouped by identical days. */
export function summarizeOpeningHours(hours: OpeningHours, dayShort: (d: Weekday) => string, closedLabel: string): string {
  const groups: { days: Weekday[]; text: string }[] = [];
  for (const d of WEEKDAYS) {
    const list = hours[d] ?? [];
    const text = list.length ? list.map((iv) => `${iv.open}–${iv.close}`).join(', ') : closedLabel;
    const last = groups[groups.length - 1];
    if (last && last.text === text && WEEKDAYS.indexOf(last.days[last.days.length - 1]) === WEEKDAYS.indexOf(d) - 1) last.days.push(d);
    else groups.push({ days: [d], text });
  }
  return groups
    .map((g) => {
      const label = g.days.length > 1 ? `${dayShort(g.days[0])}–${dayShort(g.days[g.days.length - 1])}` : dayShort(g.days[0]);
      return `${label} ${g.text}`;
    })
    .join(' · ');
}
