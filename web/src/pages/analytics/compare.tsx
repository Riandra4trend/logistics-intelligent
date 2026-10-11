// Before / after comparison helpers shared by the weekly report and the what-if result.
import { cn } from '@/components/ui/cn';
import { EMPTY } from '@/lib/format';

/** Which direction is an improvement; `neutral` = volume-like metrics that are neither good nor bad. */
export type Better = 'lower' | 'higher' | 'neutral';
export type DeltaTone = 'good' | 'bad' | 'neutral';

export function delta(before: number | null | undefined, after: number | null | undefined): number | null {
  if (before === null || before === undefined || after === null || after === undefined) return null;
  if (!Number.isFinite(before) || !Number.isFinite(after)) return null;
  return after - before;
}

export function deltaTone(value: number | null | undefined, better: Better): DeltaTone {
  if (value === null || value === undefined || Number.isNaN(value) || value === 0 || better === 'neutral') return 'neutral';
  return (better === 'lower' ? value < 0 : value > 0) ? 'good' : 'bad';
}

/** "+12", "−3,5", "0" given a formatter for the absolute value (U+2212 minus, as in formatIDRDelta). */
export function signed(value: number | null | undefined, formatAbs: (abs: number) => string): string {
  if (value === null || value === undefined || Number.isNaN(value)) return EMPTY;
  if (value === 0) return formatAbs(0);
  return `${value > 0 ? '+' : '−'}${formatAbs(Math.abs(value))}`;
}

const TONE_CLASS: Record<DeltaTone, string> = {
  good: 'text-green-700',
  bad: 'text-red-700',
  neutral: 'text-slate-700',
};

/** Signed delta coloured by whether the change is an improvement. */
export function DeltaText({
  value,
  better,
  formatAbs,
  className,
}: {
  value: number | null | undefined;
  better: Better;
  formatAbs: (abs: number) => string;
  className?: string;
}) {
  const tone = deltaTone(value, better);
  return <span className={cn('num font-medium whitespace-nowrap', TONE_CLASS[tone], className)}>{signed(value, formatAbs)}</span>;
}
