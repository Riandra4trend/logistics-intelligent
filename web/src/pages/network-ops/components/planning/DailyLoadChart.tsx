import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Weekday } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { AFTER_COLOR, BEFORE_COLOR } from '../colors';

export interface DailyLoadRow {
  weekday: Weekday;
  before: number | null;
  after: number | null;
}

/** Grouped columns: cases per weekday before vs after the delivery-day optimisation. */
export function DailyLoadChart({ rows }: { rows: DailyLoadRow[] }) {
  const { t } = useI18n();
  const f = useFormat();
  const data = rows.map((r) => ({ label: t(`enum.weekdayShort.${r.weekday}`), before: r.before, after: r.after }));
  const fmt = (v: unknown) => (typeof v === 'number' ? f.number(v) : EMPTY);
  return (
    <div role="img" aria-label={t('netops.days.chartAria')} className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke="#e2e8f0" />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#cbd5e1' }} tick={{ fontSize: 11, fill: '#475569' }} />
          <YAxis
            width={56}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11, fill: '#475569' }}
            tickFormatter={(v: number) => f.number(v)}
            allowDecimals={false}
          />
          <Tooltip
            cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
            formatter={(v) => fmt(v)}
            contentStyle={{ borderRadius: 6, borderColor: '#e2e8f0', fontSize: 12 }}
            labelStyle={{ color: '#0f172a', fontWeight: 600 }}
          />
          <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: '#334155' }} />
          <Bar dataKey="before" name={t('netops.days.seriesBefore')} fill={BEFORE_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} />
          <Bar dataKey="after" name={t('netops.days.seriesAfter')} fill={AFTER_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
