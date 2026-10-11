// History + forecast chart for one site × SKU (LG-FR-91): observed sales, median forecast and the
// P10–P90 band, with a marker for today in the site's time zone.
import { Area, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useI18n } from '@/i18n/I18nProvider';
import { categoricalColor } from '@/lib/status';
import { useFormat } from '@/lib/useFormat';
import { ChartTooltipBox, tooltipRow, type ChartTooltipRow } from '../ChartTooltipBox';
import { dayMonth } from '../dashboard/SeriesChart';
import type { ForecastRow } from './forecastModel';

const AXIS_TICK = { fontSize: 11, fill: '#475569' };
const FORECAST_COLOR = categoricalColor(0);
const ACTUAL_COLOR = '#334155';
const TODAY_COLOR = '#b91c1c';

export function ForecastChart({ rows, today, tz, ariaLabel }: { rows: ForecastRow[]; today: string; tz: string; ariaLabel: string }) {
  const { t } = useI18n();
  const f = useFormat(tz);
  const todayInRange = rows.some((r) => r.date === today);
  return (
    <div role="img" aria-label={ariaLabel} className="h-80 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 18, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="date" tickFormatter={dayMonth} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} minTickGap={16} />
          <YAxis tickFormatter={(v: number) => f.number(v)} tick={AXIS_TICK} tickLine={false} axisLine={false} width={48} allowDecimals={false} />
          <Tooltip
            content={(p) => {
              const row = tooltipRow<ForecastRow>(p.payload);
              if (!p.active || !row) return null;
              const items: ChartTooltipRow[] = [];
              if (row.actual !== null) items.push({ key: 'actual', label: t('net.fc.actual'), value: f.number(row.actual, 1), color: ACTUAL_COLOR });
              if (row.forecast !== null) items.push({ key: 'forecast', label: t('net.fc.forecastLine'), value: f.number(row.forecast, 1), color: FORECAST_COLOR });
              if (row.lo !== null && row.hi !== null) {
                items.push({ key: 'band', label: t('net.fc.band'), value: `${f.number(row.lo, 1)} – ${f.number(row.hi, 1)}`, color: FORECAST_COLOR });
              }
              return <ChartTooltipBox title={f.date(row.date, 'long')} rows={items} />;
            }}
          />
          <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: '#334155' }} />
          <Area
            type="monotone"
            dataKey="band"
            name={t('net.fc.band')}
            stroke="none"
            fill={FORECAST_COLOR}
            fillOpacity={0.16}
            legendType="square"
            activeDot={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="actual"
            name={t('net.fc.actual')}
            stroke={ACTUAL_COLOR}
            strokeWidth={2}
            dot={rows.length <= 31 ? { r: 2 } : false}
            connectNulls={false}
            legendType="plainline"
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="forecast"
            name={t('net.fc.forecastLine')}
            stroke={FORECAST_COLOR}
            strokeWidth={2}
            strokeDasharray="5 3"
            dot={{ r: 2 }}
            connectNulls={false}
            legendType="plainline"
            isAnimationActive={false}
          />
          {todayInRange && (
            <ReferenceLine
              x={today}
              stroke={TODAY_COLOR}
              strokeDasharray="3 3"
              label={{ value: t('common.today'), position: 'insideTopLeft', fill: TODAY_COLOR, fontSize: 11 }}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
