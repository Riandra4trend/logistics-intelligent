import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis, type DotItemDotProps } from 'recharts';
import { Card } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import {
  AXIS_TICK,
  CHART_INK,
  ChartBox,
  ChartLegend,
  SERIES_COLORS,
  TooltipCard,
  ViewToggle,
  formatDayMonth,
  tooltipRow,
  type ChartView,
} from './chartKit';
import { SeriesTable, type SeriesRow } from './SeriesTable';
import { ON_TIME_TARGET } from './targets';

const Y_WIDTH = 44;
const MARGIN = { top: 8, right: 12, bottom: 0, left: 0 };

/**
 * Deliveries per day (delivered / failed / late, grouped bars) with the on-time rate drawn in a
 * synced panel underneath on its own percent axis (one y-scale per panel, shared x-axis and tooltip).
 */
export function DeliveriesChart({ series, stale, from, to }: { series: SeriesRow[]; stale?: boolean; from: string; to: string }) {
  const { t, locale } = useI18n();
  const f = useFormat();
  const [view, setView] = useState<ChartView>('chart');
  const rows = useMemo(() => [...series].sort((a, b) => a.date.localeCompare(b.date)), [series]);

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, r) => ({ delivered: acc.delivered + r.delivered, failed: acc.failed + r.failed, late: acc.late + r.late }),
        { delivered: 0, failed: 0, late: 0 },
      ),
    [rows],
  );
  const rates = rows.map((r) => r.on_time_rate).filter((v): v is number => v !== null && Number.isFinite(v));
  const daysBelow = rates.filter((v) => v < ON_TIME_TARGET).length;
  // Zoom the percent axis to where the data is, but always keep the 95 % target in view.
  const rateFloor = rates.length ? Math.max(0, Math.floor(Math.min(0.9, ...rates) * 10) / 10) : 0.8;

  const dayTick = (d: string) => formatDayMonth(d, locale);
  const targetLabel = t('an.chart.targetLine', { value: f.percent(ON_TIME_TARGET) });

  const renderDot = (p: DotItemDotProps) => {
    const v = typeof p.value === 'number' ? p.value : null;
    if (v === null || p.cx === undefined || p.cy === undefined) return <g key={`ot-${p.index}`} />;
    const below = v < ON_TIME_TARGET;
    return <circle key={`ot-${p.index}`} cx={p.cx} cy={p.cy} r={4} fill={below ? SERIES_COLORS.bad : CHART_INK.line} stroke="#ffffff" strokeWidth={2} />;
  };

  return (
    <Card
      title={t('an.chart.deliveries')}
      subtitle={t('an.chart.deliveriesSub')}
      actions={<ViewToggle value={view} onChange={setView} label={t('an.view.label')} />}
    >
      {rows.length === 0 ? (
        <EmptyState compact title={t('an.chart.noSeries')} />
      ) : view === 'table' ? (
        <SeriesTable rows={rows} caption={t('an.chart.deliveries')} />
      ) : (
        <div className="flex flex-col gap-2">
          <ChartLegend
            items={[
              { label: t('an.series.delivered'), color: SERIES_COLORS.primary },
              { label: t('an.series.failed'), color: SERIES_COLORS.failed },
              { label: t('an.series.late'), color: SERIES_COLORS.late },
              { label: t('an.series.onTimeRate'), color: CHART_INK.line, shape: 'line' },
              { label: t('an.chart.belowTarget'), color: SERIES_COLORS.bad, shape: 'dot' },
              { label: targetLabel, color: CHART_INK.reference, shape: 'dashed' },
            ]}
          />
          <ChartBox
            height={210}
            stale={stale}
            label={t('an.chart.deliveriesAria', {
              from: f.date(from),
              to: f.date(to),
              delivered: f.number(totals.delivered),
              failed: f.number(totals.failed),
              late: f.number(totals.late),
            })}
          >
            <BarChart data={rows} syncId="an-deliveries" margin={MARGIN} barCategoryGap="22%" barGap={2} accessibilityLayer={false}>
              <CartesianGrid vertical={false} stroke={CHART_INK.grid} />
              <XAxis dataKey="date" hide />
              <YAxis
                width={Y_WIDTH}
                allowDecimals={false}
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => f.number(v)}
              />
              <Tooltip
                cursor={{ fill: CHART_INK.cursor }}
                isAnimationActive={false}
                content={({ active, payload }) => {
                  const r = tooltipRow<SeriesRow>(active, payload);
                  if (!r) return null;
                  const below = r.on_time_rate !== null && r.on_time_rate < ON_TIME_TARGET;
                  return (
                    <TooltipCard
                      title={f.date(r.date, 'weekday')}
                      lines={[
                        { key: 'delivered', label: t('an.series.delivered'), value: f.number(r.delivered), color: SERIES_COLORS.primary },
                        { key: 'failed', label: t('an.series.failed'), value: f.number(r.failed), color: SERIES_COLORS.failed },
                        { key: 'late', label: t('an.series.late'), value: f.number(r.late), color: SERIES_COLORS.late },
                        {
                          key: 'onTime',
                          label: t('an.series.onTimeRate'),
                          value: f.percent(r.on_time_rate, 1),
                          color: CHART_INK.line,
                          emphasis: below ? 'bad' : undefined,
                        },
                      ]}
                    />
                  );
                }}
              />
              <Bar dataKey="delivered" fill={SERIES_COLORS.primary} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
              <Bar dataKey="failed" fill={SERIES_COLORS.failed} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
              <Bar dataKey="late" fill={SERIES_COLORS.late} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ChartBox>
          <p className="text-xs font-medium text-slate-600">{t('an.series.onTimeRate')}</p>
          {rates.length === 0 ? (
            <p className="text-xs text-slate-500">{t('an.chart.noOnTime')}</p>
          ) : (
            <ChartBox
              height={130}
              stale={stale}
              label={t('an.chart.onTimeAria', { below: daysBelow, days: rates.length, target: f.percent(ON_TIME_TARGET) })}
            >
              <LineChart data={rows} syncId="an-deliveries" margin={MARGIN} accessibilityLayer={false}>
                <CartesianGrid vertical={false} stroke={CHART_INK.grid} />
                <XAxis
                  dataKey="date"
                  scale="band"
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={{ stroke: CHART_INK.axis }}
                  tickFormatter={dayTick}
                  minTickGap={12}
                />
                <YAxis
                  width={Y_WIDTH}
                  domain={[rateFloor, 1]}
                  tickCount={3}
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) => f.percent(v)}
                />
                <ReferenceLine
                  y={ON_TIME_TARGET}
                  stroke={CHART_INK.reference}
                  strokeDasharray="4 3"
                  label={{ value: targetLabel, position: 'insideBottomRight', fill: CHART_INK.tick, fontSize: 10 }}
                />
                <Tooltip cursor={{ stroke: CHART_INK.axis }} isAnimationActive={false} content={() => null} />
                <Line
                  dataKey="on_time_rate"
                  type="linear"
                  stroke={CHART_INK.line}
                  strokeWidth={2}
                  dot={renderDot}
                  activeDot={{ r: 5, stroke: '#ffffff', strokeWidth: 2, fill: CHART_INK.line }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ChartBox>
          )}
        </div>
      )}
    </Card>
  );
}
