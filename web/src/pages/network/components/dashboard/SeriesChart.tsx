import { useMemo } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { NetworkDashboard } from '@/api/payloads';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { categoricalColor } from '@/lib/status';
import { ChartTooltipBox, tooltipRow } from '../ChartTooltipBox';

type SeriesRow = NetworkDashboard['series'][number];
type SeriesKey = 'cost_per_case' | 'truck_fill' | 'on_shelf_availability' | 'promise_hit_rate';

const AXIS_TICK = { fontSize: 11, fill: '#475569' };

/** "2026-10-05" → "5/10" (day/month, valid for both UI languages). */
export function dayMonth(d: string): string {
  return `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
}

/**
 * Daily series of the four network KPIs. Ratios share the left axis (percent);
 * cost per case is in IDR on its own right axis.
 */
export function SeriesChart({ series }: { series: SeriesRow[] }) {
  const { t } = useI18n();
  const f = useFormat();
  const defs = useMemo(
    () =>
      [
        { key: 'cost_per_case', label: t('net.kpi.costPerCase'), color: categoricalColor(0), axis: 'money' },
        { key: 'truck_fill', label: t('net.kpi.truckFill'), color: categoricalColor(1), axis: 'ratio' },
        { key: 'on_shelf_availability', label: t('net.kpi.osa'), color: categoricalColor(4), axis: 'ratio' },
        { key: 'promise_hit_rate', label: t('net.kpi.promiseHit'), color: categoricalColor(3), axis: 'ratio' },
      ] as { key: SeriesKey; label: string; color: string; axis: 'money' | 'ratio' }[],
    [t],
  );
  const data = useMemo(() => [...series].sort((a, b) => a.date.localeCompare(b.date)), [series]);
  const fmtValue = (key: SeriesKey, v: number | null | undefined) => (key === 'cost_per_case' ? f.money(v) : f.percent(v, 1));
  const first = data[0]?.date;
  const last = data[data.length - 1]?.date;

  return (
    <div
      role="img"
      aria-label={t('net.dash.chartAria', { from: f.date(first), to: f.date(last) })}
      className="h-72 w-full"
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="date" tickFormatter={dayMonth} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} minTickGap={16} />
          <YAxis
            yAxisId="ratio"
            domain={[(min: number) => Math.max(0, Math.floor(min * 10) / 10), 1]}
            tickFormatter={(v: number) => f.percent(v)}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <YAxis
            yAxisId="money"
            orientation="right"
            tickFormatter={(v: number) => f.moneyCompact(v)}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            width={72}
          />
          <Tooltip
            content={(p) => {
              const row = tooltipRow<SeriesRow>(p.payload);
              if (!p.active || !row) return null;
              return (
                <ChartTooltipBox
                  title={f.date(row.date, 'long')}
                  rows={defs.map((d) => ({ key: d.key, label: d.label, color: d.color, value: fmtValue(d.key, row[d.key]) }))}
                />
              );
            }}
          />
          <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: '#334155' }} />
          {defs.map((d) => (
            <Line
              key={d.key}
              yAxisId={d.axis}
              type="monotone"
              dataKey={d.key}
              name={d.label}
              stroke={d.color}
              strokeWidth={d.axis === 'money' ? 2.5 : 2}
              strokeDasharray={d.axis === 'money' ? '6 3' : undefined}
              dot={data.length <= 14 ? { r: 2 } : false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
