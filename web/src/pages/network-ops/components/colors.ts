// Colour roles used only by the network-ops pages. These are data-encoding roles, not statuses
// (statuses always come from @/lib/status). Candidates to move into @/lib/status.
import { categoricalColor } from '@/lib/status';

/** Before / after series: the baseline recedes (neutral slate), the proposal carries the accent. */
export const BEFORE_COLOR = '#94a3b8';
export const AFTER_COLOR = categoricalColor(0);

/** Network-design scenario map: site state in the scenario. */
export const SCENARIO_SITE_COLORS = {
  open: categoricalColor(0),
  closed: '#94a3b8',
  merged: categoricalColor(4),
  new: categoricalColor(3),
} as const;

/** Clicked point for the promise check. */
export const PIN_COLOR = '#0f172a';

/**
 * Site colours on the coverage map: the categorical palette without its warm hues (orange, amber,
 * red, brown), so isochrones never read as part of the amber → orange demand heat scale below them.
 */
const COOL_CATEGORICAL = [0, 1, 4, 5, 7, 8, 10, 11, 14, 2, 13, 12];
export function coverageSiteColor(index: number): string {
  const n = COOL_CATEGORICAL.length;
  return categoricalColor(COOL_CATEGORICAL[((index % n) + n) % n]);
}

/** Isochrone fill per band: the shortest travel time is the most opaque. */
export function isochroneOpacity(minutes: number, bands: number[]): number {
  const sorted = [...bands].sort((a, b) => a - b);
  const i = Math.max(0, sorted.indexOf(minutes));
  const steps = [0.3, 0.17, 0.08, 0.05];
  return steps[Math.min(i, steps.length - 1)];
}

/**
 * Demand heat (sequential, one warm family light → dark). Discrete classes keep the map and the
 * legend in exact agreement.
 */
const HEAT_STOPS: [number, number, number][] = [
  [254, 243, 199], // amber-100
  [252, 211, 77], // amber-300
  [245, 158, 11], // amber-500
  [234, 88, 12], // orange-600
  [154, 52, 18], // orange-800
];

/** t in 0..1 → interpolated heat colour (hex). */
export function heatColor(t: number): string {
  const x = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0)) * (HEAT_STOPS.length - 1);
  const i = Math.min(HEAT_STOPS.length - 2, Math.floor(x));
  const f = x - i;
  const a = HEAT_STOPS[i];
  const b = HEAT_STOPS[i + 1];
  const mix = (k: number) => Math.round(a[k] + (b[k] - a[k]) * f);
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hex(mix(0))}${hex(mix(1))}${hex(mix(2))}`;
}

export interface HeatBin {
  /** Inclusive lower / upper weight bound of the class. */
  from: number;
  to: number;
  color: string;
}

export const HEAT_CLASSES = 5;

/**
 * Square-root classes (demand is skewed: a few hot cells, a long tail), `HEAT_CLASSES` equal steps
 * on sqrt(weight / max). Returns the class bins and a weight → colour function.
 */
export function heatScale(weights: number[]): { max: number; bins: HeatBin[]; colorOf: (w: number) => string } {
  const max = weights.reduce((m, w) => (Number.isFinite(w) && w > m ? w : m), 0);
  const bins: HeatBin[] = [];
  for (let i = 0; i < HEAT_CLASSES; i++) {
    const t0 = i / HEAT_CLASSES;
    const t1 = (i + 1) / HEAT_CLASSES;
    bins.push({ from: max * t0 * t0, to: max * t1 * t1, color: heatColor((i + 0.5) / HEAT_CLASSES) });
  }
  const colorOf = (w: number) => {
    if (!(max > 0) || !Number.isFinite(w) || w <= 0) return bins[0].color;
    const t = Math.sqrt(Math.min(1, w / max));
    return bins[Math.min(HEAT_CLASSES - 1, Math.floor(t * HEAT_CLASSES))].color;
  };
  return { max, bins, colorOf };
}
