// Weekly report helpers (pure, unit-tested in weekly.test.ts).
import type { MetricsSummary } from '@/api/types';
import type { Better } from './compare';

/** Split generated text into paragraphs (blank-line separated); single newlines stay inside a paragraph. */
export function toParagraphs(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

/** Plain-text export of a report (narrative + highlights) for the clipboard. */
export function reportClipboardText(narrative: string, highlights: string[], heading?: string): string {
  const parts = [heading, ...toParagraphs(narrative)].filter((p): p is string => !!p);
  const bullets = highlights.map((h) => h.trim()).filter(Boolean).map((h) => `- ${h}`);
  return [parts.join('\n\n'), bullets.join('\n')].filter(Boolean).join('\n\n');
}

/** How a metric is formatted (see useMetricFormat): ratios compare in percentage points. */
export type MetricKind = 'count' | 'ratio' | 'minutes' | 'km' | 'km2' | 'money' | 'decimal' | 'meters' | 'seconds' | 'hours';

export type ReportMetricKey =
  | 'orders'
  | 'delivered'
  | 'failed'
  | 'late'
  | 'onTimeRate'
  | 'avgDeliveryTime'
  | 'deliveriesPerShift'
  | 'driverUtilization'
  | 'distance'
  | 'kmPerDelivery'
  | 'routeEfficiency'
  | 'totalCost'
  | 'costPerDelivery';

export interface ReportMetric {
  key: ReportMetricKey;
  kind: MetricKind;
  better: Better;
  get: (m: MetricsSummary) => number | null;
}

/** Rows of the "this week vs previous week" table (labels: an.weekly.metric.<key>). */
export const REPORT_METRICS: ReportMetric[] = [
  { key: 'orders', kind: 'count', better: 'neutral', get: (m) => m.orders },
  { key: 'delivered', kind: 'count', better: 'higher', get: (m) => m.delivered },
  { key: 'failed', kind: 'count', better: 'lower', get: (m) => m.failed },
  { key: 'late', kind: 'count', better: 'lower', get: (m) => m.late },
  { key: 'onTimeRate', kind: 'ratio', better: 'higher', get: (m) => m.on_time_rate },
  { key: 'avgDeliveryTime', kind: 'minutes', better: 'lower', get: (m) => m.avg_delivery_time_min },
  { key: 'deliveriesPerShift', kind: 'decimal', better: 'higher', get: (m) => m.deliveries_per_driver_shift },
  { key: 'driverUtilization', kind: 'ratio', better: 'neutral', get: (m) => m.driver_utilization },
  { key: 'distance', kind: 'km', better: 'neutral', get: (m) => m.total_distance_km },
  { key: 'kmPerDelivery', kind: 'km2', better: 'lower', get: (m) => m.km_per_delivery },
  { key: 'routeEfficiency', kind: 'ratio', better: 'higher', get: (m) => m.route_efficiency },
  { key: 'totalCost', kind: 'money', better: 'neutral', get: (m) => m.total_cost },
  { key: 'costPerDelivery', kind: 'money', better: 'lower', get: (m) => m.cost_per_delivery },
];
