import type { ReactNode } from 'react';
import { cn } from './cn';
import { Skeleton } from './states';
import { utilizationColor } from '@/lib/status';

export type KpiTone = 'default' | 'good' | 'warn' | 'bad' | 'info';

const toneText: Record<KpiTone, string> = {
  default: 'text-slate-900',
  good: 'text-green-700',
  warn: 'text-amber-700',
  bad: 'text-red-700',
  info: 'text-blue-800',
};

/** KPI tile: label, big tabular value, optional sub-line / delta. */
export function KpiCard({
  label,
  value,
  sub,
  tone = 'default',
  icon,
  loading,
  className,
  title,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: KpiTone;
  icon?: ReactNode;
  loading?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <div className={cn('min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2.5', className)} title={title}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      {loading ? (
        <Skeleton className="mt-1.5 h-6 w-16" />
      ) : (
        <div className={cn('num mt-0.5 truncate text-xl leading-7 font-semibold', toneText[tone])}>{value}</div>
      )}
      {sub && !loading && <div className="num mt-0.5 truncate text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

/** Responsive KPI grid. */
export function KpiGrid({ children, className, cols = 6 }: { children: ReactNode; className?: string; cols?: 3 | 4 | 5 | 6 | 7 | 8 }) {
  const map: Record<number, string> = {
    3: 'sm:grid-cols-3',
    4: 'sm:grid-cols-2 lg:grid-cols-4',
    5: 'sm:grid-cols-3 lg:grid-cols-5',
    6: 'sm:grid-cols-3 lg:grid-cols-6',
    7: 'sm:grid-cols-4 lg:grid-cols-7',
    8: 'sm:grid-cols-4 lg:grid-cols-8',
  };
  return <div className={cn('grid grid-cols-2 gap-2', map[cols], className)}>{children}</div>;
}

/** Horizontal bar 0..1 (clamped visually; label can show >100%). */
export function ProgressBar({
  value,
  color,
  className,
  label,
  height = 'h-1.5',
  track = 'bg-slate-200',
}: {
  value: number | null | undefined;
  color?: string;
  className?: string;
  /** Accessible label (e.g. "Load 85%"). */
  label?: string;
  height?: string;
  track?: string;
}) {
  const v = value === null || value === undefined || Number.isNaN(value) ? 0 : value;
  const pct = Math.max(0, Math.min(1, v)) * 100;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      className={cn('w-full overflow-hidden rounded-full', height, track, className)}
    >
      <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, backgroundColor: color ?? '#1d4ed8' }} />
    </div>
  );
}

/** Load utilisation bar coloured by thresholds (≥85% amber, ≥100% red). */
export function UtilizationBar({ value, label, className }: { value: number | null | undefined; label?: string; className?: string }) {
  return <ProgressBar value={value} color={utilizationColor(value)} label={label} className={className} />;
}

/** Before → after comparison cell with delta colouring (lower is better by default). */
export function BeforeAfter({
  before,
  after,
  format,
  lowerIsBetter = true,
}: {
  before: number | null | undefined;
  after: number | null | undefined;
  format: (v: number | null | undefined) => string;
  lowerIsBetter?: boolean;
}) {
  const delta = before !== null && before !== undefined && after !== null && after !== undefined ? after - before : null;
  const improved = delta !== null && delta !== 0 && (lowerIsBetter ? delta < 0 : delta > 0);
  const worse = delta !== null && delta !== 0 && !improved;
  return (
    <span className="num inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="text-slate-500">{format(before)}</span>
      <span aria-hidden className="text-slate-500">
        →
      </span>
      <span className={cn('font-medium', improved && 'text-green-700', worse && 'text-red-700', !improved && !worse && 'text-slate-900')}>
        {format(after)}
      </span>
    </span>
  );
}
