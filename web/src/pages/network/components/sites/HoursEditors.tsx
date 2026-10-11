// Opening hours (per weekday, several intervals) and receiving-window editors for the site form.
import { CopyIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import type { Weekday } from '@/api/types';
import { Button, IconButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { WEEKDAYS } from '@/lib/time';
import type { OpenInterval, TimeWindow } from './siteForm';

type ErrorOf = (key: string) => string | null;

function FieldError({ messages }: { messages: (string | null)[] }) {
  const list = messages.filter((m): m is string => !!m);
  if (list.length === 0) return null;
  return (
    <p role="alert" className="mt-1 text-xs text-red-700">
      {[...new Set(list)].join(' ')}
    </p>
  );
}

export function OpeningHoursEditor({
  value,
  onChange,
  errorOf,
  disabled,
}: {
  value: Record<Weekday, OpenInterval[]>;
  onChange: (v: Record<Weekday, OpenInterval[]>) => void;
  errorOf: ErrorOf;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const setDay = (d: Weekday, list: OpenInterval[]) => onChange({ ...value, [d]: list });
  const copyMondayToAll = () => {
    const mon = value.mon.map((iv) => ({ ...iv }));
    const next = { ...value };
    for (const d of WEEKDAYS) next[d] = mon.map((iv) => ({ ...iv }));
    onChange(next);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-slate-500">{t('net.sites.hoursHint')}</p>
        {!disabled && (
          <Button size="xs" variant="ghost" icon={<CopyIcon className="size-3" />} onClick={copyMondayToAll}>
            {t('net.sites.copyMonday')}
          </Button>
        )}
      </div>
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
        {WEEKDAYS.map((d) => {
          const list = value[d];
          const dayLabel = t(`enum.weekday.${d}`);
          return (
            <li key={d} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-2.5 py-1.5">
              <span className="w-16 shrink-0 pt-1 text-xs font-medium text-slate-700">{dayLabel}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                {list.length === 0 && <span className="pt-1 text-xs text-slate-500">{t('net.sites.closed')}</span>}
                {list.map((iv, i) => (
                  <div key={i}>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="time"
                        size="sm"
                        className="w-28"
                        value={iv.open}
                        disabled={disabled}
                        aria-label={t('net.sites.openAt', { day: dayLabel, n: i + 1 })}
                        invalid={!!errorOf(`opening_hours.${d}.${i}.open`)}
                        onChange={(e) => setDay(d, list.map((x, j) => (j === i ? { ...x, open: e.target.value } : x)))}
                      />
                      <span className="text-xs text-slate-500" aria-hidden>
                        {t('net.sites.until')}
                      </span>
                      <Input
                        type="time"
                        size="sm"
                        className="w-28"
                        value={iv.close}
                        disabled={disabled}
                        aria-label={t('net.sites.closeAt', { day: dayLabel, n: i + 1 })}
                        invalid={!!errorOf(`opening_hours.${d}.${i}.close`)}
                        onChange={(e) => setDay(d, list.map((x, j) => (j === i ? { ...x, close: e.target.value } : x)))}
                      />
                      {!disabled && (
                        <IconButton
                          size="xs"
                          label={t('net.sites.removeInterval', { day: dayLabel, n: i + 1 })}
                          icon={<Trash2Icon className="size-3.5" />}
                          onClick={() => setDay(d, list.filter((_, j) => j !== i))}
                        />
                      )}
                    </div>
                    <FieldError messages={[errorOf(`opening_hours.${d}.${i}.open`), errorOf(`opening_hours.${d}.${i}.close`)]} />
                  </div>
                ))}
              </div>
              {!disabled && (
                <Button
                  size="xs"
                  variant="ghost"
                  icon={<PlusIcon className="size-3" />}
                  aria-label={t('net.sites.addIntervalFor', { day: dayLabel })}
                  onClick={() => setDay(d, [...list, list.length === 0 ? { open: '08:00', close: '17:00' } : { open: '', close: '' }])}
                >
                  {t('net.sites.addInterval')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <FieldError messages={[errorOf('opening_hours')]} />
    </div>
  );
}

export function TimeWindowsEditor({
  value,
  onChange,
  errorOf,
  disabled,
}: {
  value: TimeWindow[];
  onChange: (v: TimeWindow[]) => void;
  errorOf: ErrorOf;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-1.5">
      {value.length === 0 && <p className="text-xs text-slate-500">{t('net.sites.noWindows')}</p>}
      {value.map((w, i) => (
        <div key={i}>
          <div className="flex items-center gap-1.5">
            <span className="w-14 text-xs text-slate-500">{t('net.sites.windowN', { n: i + 1 })}</span>
            <Input
              type="time"
              size="sm"
              className="w-28"
              value={w.start}
              disabled={disabled}
              aria-label={t('net.sites.windowStart', { n: i + 1 })}
              invalid={!!errorOf(`receiving_windows.${i}.start`)}
              onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))}
            />
            <span className="text-xs text-slate-500" aria-hidden>
              {t('net.sites.until')}
            </span>
            <Input
              type="time"
              size="sm"
              className="w-28"
              value={w.end}
              disabled={disabled}
              aria-label={t('net.sites.windowEnd', { n: i + 1 })}
              invalid={!!errorOf(`receiving_windows.${i}.end`)}
              onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))}
            />
            {!disabled && (
              <IconButton
                size="xs"
                label={t('net.sites.removeWindow', { n: i + 1 })}
                icon={<Trash2Icon className="size-3.5" />}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              />
            )}
          </div>
          <FieldError messages={[errorOf(`receiving_windows.${i}.start`), errorOf(`receiving_windows.${i}.end`)]} />
        </div>
      ))}
      {!disabled && (
        <div>
          <Button
            size="xs"
            variant="secondary"
            icon={<PlusIcon className="size-3" />}
            onClick={() => onChange([...value, value.length === 0 ? { start: '05:00', end: '09:00' } : { start: '', end: '' }])}
          >
            {t('net.sites.addWindow')}
          </Button>
        </div>
      )}
      <FieldError messages={[errorOf('receiving_windows')]} />
    </div>
  );
}
