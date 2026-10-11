import { CalendarRangeIcon } from 'lucide-react';
import { Field, Input, Segmented } from '@/components/ui/form';
import { Toolbar } from '@/components/ui/layout';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { MAX_RANGE_DAYS, isValidLocalDate, matchPreset, presetRange, rangeDays, type RangePreset } from './range';
import type { DateRangeState } from './useDateRange';

type PresetValue = RangePreset | 'custom';

/** Range presets (anchored on the top-bar date) + custom from/to, all kept in the URL by useDateRange. */
export function DateRangeBar({ range }: { range: DateRangeState }) {
  const { t } = useI18n();
  const f = useFormat();
  const preset: PresetValue = range.error ? 'custom' : matchPreset(range, range.anchor);

  const errorText =
    range.error === 'order'
      ? t('an.range.errorOrder')
      : range.error === 'tooLong'
        ? t('an.range.errorTooLong', { days: MAX_RANGE_DAYS })
        : range.error === 'invalid'
          ? t('an.range.errorInvalid')
          : null;

  // Native date inputs report '' while a date is incomplete: only commit complete, valid dates.
  const onFrom = (v: string) => {
    if (isValidLocalDate(v)) range.setRange({ from: v, to: isValidLocalDate(range.to) ? range.to : v });
  };
  const onTo = (v: string) => {
    if (isValidLocalDate(v)) range.setRange({ from: isValidLocalDate(range.from) ? range.from : v, to: v });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <Toolbar>
        <Segmented<PresetValue>
          label={t('common.dateRange')}
          value={preset}
          onChange={(p) => {
            if (p !== 'custom') range.setRange(presetRange(p, range.anchor));
          }}
          options={[
            { value: '7d', label: t('common.last7Days') },
            { value: '30d', label: t('common.last30Days') },
            { value: 'week', label: t('common.thisWeek') },
          ]}
        />
        <Field label={t('common.from')} className="w-40">
          <Input type="date" value={isValidLocalDate(range.from) ? range.from : ''} onChange={(e) => onFrom(e.target.value)} invalid={!!range.error} />
        </Field>
        <Field label={t('common.to')} className="w-40">
          <Input type="date" value={isValidLocalDate(range.to) ? range.to : ''} onChange={(e) => onTo(e.target.value)} invalid={!!range.error} />
        </Field>
        {!range.error && (
          <p className="flex items-center gap-1.5 self-center text-xs text-slate-500">
            <CalendarRangeIcon className="size-3.5 text-slate-400" aria-hidden />
            <span className="num">
              {t('an.range.summary', { from: f.date(range.from), to: f.date(range.to), days: rangeDays(range) })}
            </span>
          </p>
        )}
      </Toolbar>
      {errorText && (
        <p role="alert" className="text-xs text-red-700">
          {errorText}
        </p>
      )}
    </div>
  );
}
