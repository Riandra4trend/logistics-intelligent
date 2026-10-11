import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, Tooltip, XAxis, YAxis } from 'recharts';
import type { MetricsSummary } from '@/api/types';
import { Card } from '@/components/ui/layout';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { STOP_STATUS_COLORS } from '@/lib/status';
import { AXIS_TICK, CHART_INK, ChartBox, TooltipCard, ViewToggle, tooltipRow, type ChartView } from './chartKit';

interface ReasonRow {
  reason: string;
  label: string;
  count: number;
  share: number | null;
}

const BAR_COLOR = STOP_STATUS_COLORS.failed;

/** Failed deliveries by reason (horizontal bars, labels via enum.failureReason.*). */
export function FailureReasonsChart({
  reasons,
  stale,
}: {
  reasons: MetricsSummary['failure_reasons'];
  stale?: boolean;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const [view, setView] = useState<ChartView>('chart');

  const rows = useMemo<ReasonRow[]>(() => {
    const total = reasons.reduce((s, r) => s + r.count, 0);
    return [...reasons]
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count)
      .map((r) => ({
        reason: r.reason,
        label: tOr(`enum.failureReason.${r.reason}`, r.reason),
        count: r.count,
        share: total > 0 ? r.count / total : null,
      }));
  }, [reasons, tOr]);

  const total = rows.reduce((s, r) => s + r.count, 0);
  const labelWidth = Math.min(200, Math.max(90, Math.max(0, ...rows.map((r) => r.label.length)) * 6.4 + 12));
  const height = Math.max(120, rows.length * 30 + 24);

  const columns: Column<ReasonRow>[] = [
    { key: 'reason', header: t('common.reason'), cell: (r) => r.label, sortValue: (r) => r.label },
    { key: 'count', header: t('an.failure.count'), align: 'right', cell: (r) => f.number(r.count), sortValue: (r) => r.count },
    { key: 'share', header: t('an.failure.share'), align: 'right', cell: (r) => f.percent(r.share, 1), sortValue: (r) => r.share },
  ];

  return (
    <Card
      title={t('an.chart.failureReasons')}
      subtitle={total > 0 ? t('an.chart.failureReasonsSub', { count: f.number(total) }) : undefined}
      actions={rows.length > 0 ? <ViewToggle value={view} onChange={setView} label={t('an.view.label')} /> : undefined}
    >
      {rows.length === 0 ? (
        <EmptyState compact title={t('an.chart.noFailures')} description={t('an.chart.noFailuresDesc')} />
      ) : view === 'table' ? (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => r.reason}
          dense
          caption={t('an.chart.failureReasons')}
          initialSort={{ key: 'count', dir: 'desc' }}
        />
      ) : (
        <ChartBox
          height={height}
          stale={stale}
          label={t('an.chart.failureReasonsAria', {
            list: rows.map((r) => `${r.label} ${f.number(r.count)}`).join(', '),
          })}
        >
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 40, bottom: 4, left: 4 }} accessibilityLayer={false}>
            <CartesianGrid horizontal={false} stroke={CHART_INK.grid} />
            <XAxis type="number" allowDecimals={false} tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={(v: number) => f.number(v)} />
            <YAxis type="category" dataKey="label" width={labelWidth} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: CHART_INK.axis }} />
            <Tooltip
              cursor={{ fill: CHART_INK.cursor }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                const r = tooltipRow<ReasonRow>(active, payload);
                if (!r) return null;
                return (
                  <TooltipCard
                    title={r.label}
                    lines={[
                      { key: 'count', label: t('an.failure.count'), value: f.number(r.count), color: BAR_COLOR },
                      { key: 'share', label: t('an.failure.share'), value: f.percent(r.share, 1) },
                    ]}
                  />
                );
              }}
            />
            <Bar dataKey="count" fill={BAR_COLOR} radius={[0, 4, 4, 0]} maxBarSize={18} isAnimationActive={false}>
              <LabelList
                dataKey="count"
                position="right"
                fill={CHART_INK.line}
                fontSize={11}
                formatter={(v) => (typeof v === 'number' ? f.number(v) : v)}
              />
            </Bar>
          </BarChart>
        </ChartBox>
      )}
    </Card>
  );
}
