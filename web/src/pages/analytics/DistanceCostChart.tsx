import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';
import { Card } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { AXIS_TICK, CHART_INK, ChartBox, SERIES_COLORS, TooltipCard, ViewToggle, formatDayMonth, tooltipRow, type ChartView } from './chartKit';
import { SeriesTable, type SeriesRow } from './SeriesTable';

const Y_WIDTH = 68;
const MARGIN = { top: 8, right: 12, bottom: 0, left: 0 };

/** Kilometres and cost per day as two synced panels (one y-scale each, shared x-axis and tooltip). */
export function DistanceCostChart({ series, stale, from, to }: { series: SeriesRow[]; stale?: boolean; from: string; to: string }) {
  const { t, locale } = useI18n();
  const f = useFormat();
  const [view, setView] = useState<ChartView>('chart');
  const rows = useMemo(() => [...series].sort((a, b) => a.date.localeCompare(b.date)), [series]);
  const totals = useMemo(() => rows.reduce((acc, r) => ({ km: acc.km + r.km, cost: acc.cost + r.cost }), { km: 0, cost: 0 }), [rows]);
  const dayTick = (d: string) => formatDayMonth(d, locale);

  const tooltip = (
    <Tooltip
      cursor={{ fill: CHART_INK.cursor }}
      isAnimationActive={false}
      content={({ active, payload }) => {
        const r = tooltipRow<SeriesRow>(active, payload);
        if (!r) return null;
        return (
          <TooltipCard
            title={f.date(r.date, 'weekday')}
            lines={[
              { key: 'km', label: t('an.series.km'), value: f.km(r.km), color: SERIES_COLORS.primary },
              { key: 'cost', label: t('an.series.cost'), value: f.money(r.cost), color: SERIES_COLORS.primary },
              { key: 'costPerKm', label: t('an.series.costPerKm'), value: r.km > 0 ? f.money(r.cost / r.km) : f.money(null) },
            ]}
          />
        );
      }}
    />
  );

  return (
    <Card
      title={t('an.chart.kmCost')}
      subtitle={t('an.chart.kmCostSub')}
      actions={<ViewToggle value={view} onChange={setView} label={t('an.view.label')} />}
    >
      {rows.length === 0 ? (
        <EmptyState compact title={t('an.chart.noSeries')} />
      ) : view === 'table' ? (
        <SeriesTable rows={rows} caption={t('an.chart.kmCost')} />
      ) : (
        <div
          className="flex flex-col gap-2"
          aria-label={t('an.chart.kmCostAria', { from: f.date(from), to: f.date(to), km: f.km(totals.km), cost: f.money(totals.cost) })}
          role="group"
        >
          <p className="text-xs font-medium text-slate-600">{t('an.chart.kmPanel', { total: f.km(totals.km) })}</p>
          <ChartBox height={150} stale={stale} label={t('an.chart.kmPanelAria', { total: f.km(totals.km) })}>
            <BarChart data={rows} syncId="an-km-cost" margin={MARGIN} barCategoryGap="22%" accessibilityLayer={false}>
              <CartesianGrid vertical={false} stroke={CHART_INK.grid} />
              <XAxis dataKey="date" hide />
              <YAxis width={Y_WIDTH} tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={(v: number) => f.number(v)} />
              {tooltip}
              <Bar dataKey="km" fill={SERIES_COLORS.primary} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ChartBox>
          <p className="text-xs font-medium text-slate-600">{t('an.chart.costPanel', { total: f.money(totals.cost) })}</p>
          <ChartBox height={160} stale={stale} label={t('an.chart.costPanelAria', { total: f.money(totals.cost) })}>
            <BarChart data={rows} syncId="an-km-cost" margin={MARGIN} barCategoryGap="22%" accessibilityLayer={false}>
              <CartesianGrid vertical={false} stroke={CHART_INK.grid} />
              <XAxis
                dataKey="date"
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={{ stroke: CHART_INK.axis }}
                tickFormatter={dayTick}
                minTickGap={12}
              />
              <YAxis width={Y_WIDTH} tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={(v: number) => f.moneyCompact(v)} />
              <Tooltip cursor={{ fill: CHART_INK.cursor }} isAnimationActive={false} content={() => null} />
              <Bar dataKey="cost" fill={SERIES_COLORS.primary} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ChartBox>
        </div>
      )}
    </Card>
  );
}
