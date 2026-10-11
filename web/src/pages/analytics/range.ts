// Date-range logic for /analytics (pure, unit-tested in range.test.ts).
import type { LocalDate } from '@/api/types';
import { addDays, diffDays, parseLocalDate, startOfWeek } from '@/lib/time';

export type RangePreset = '7d' | '30d' | 'week';
export const RANGE_PRESETS: readonly RangePreset[] = ['7d', '30d', 'week'];

export interface DateRange {
  from: LocalDate;
  to: LocalDate;
}

/** Longest span between `from` and `to` the analytics endpoints accept (server: 422 "range too long"). */
export const MAX_RANGE_DAYS = 366;

/** Strict YYYY-MM-DD check (rejects 2026-02-30, 2026-13-01). */
export function isValidLocalDate(value: string | null | undefined): value is LocalDate {
  if (!value) return false;
  const p = parseLocalDate(value);
  if (!p) return false;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day));
  return d.toISOString().slice(0, 10) === value;
}

/** Preset ranges are anchored on the top-bar operating date (inclusive on both ends). */
export function presetRange(preset: RangePreset, anchor: LocalDate): DateRange {
  switch (preset) {
    case '7d':
      return { from: addDays(anchor, -6), to: anchor };
    case '30d':
      return { from: addDays(anchor, -29), to: anchor };
    case 'week':
      return { from: startOfWeek(anchor), to: anchor };
  }
}

export function matchPreset(range: DateRange, anchor: LocalDate): RangePreset | 'custom' {
  for (const p of RANGE_PRESETS) {
    const r = presetRange(p, anchor);
    if (r.from === range.from && r.to === range.to) return p;
  }
  return 'custom';
}

export type RangeError = 'invalid' | 'order' | 'tooLong';

export function validateRange(range: DateRange): RangeError | null {
  if (!isValidLocalDate(range.from) || !isValidLocalDate(range.to)) return 'invalid';
  if (range.from > range.to) return 'order';
  if (diffDays(range.from, range.to) > MAX_RANGE_DAYS) return 'tooLong';
  return null;
}

/** Inclusive number of days in a valid range. */
export function rangeDays(range: DateRange): number {
  return diffDays(range.from, range.to) + 1;
}
