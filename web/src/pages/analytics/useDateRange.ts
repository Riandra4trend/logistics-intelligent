import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { DateRangeQuery } from '@/api/payloads';
import { useDepot } from '@/context/DepotContext';
import { presetRange, validateRange, type DateRange, type RangeError } from './range';

export interface DateRangeState extends DateRange {
  /** Top-bar operating date the presets are anchored on. */
  anchor: string;
  error: RangeError | null;
  setRange: (next: DateRange) => void;
  /** Query for the analytics hooks; null while the range is invalid (queries stay disabled). */
  query: DateRangeQuery | null;
}

/**
 * Analytics date range kept in the URL (?from=YYYY-MM-DD&to=YYYY-MM-DD) so views are linkable.
 * Without params it is the 7 days ending at the top-bar date (and follows that date).
 */
export function useDateRange(): DateRangeState {
  const { date, depotId } = useDepot();
  const [params, setParams] = useSearchParams();
  const fallback = presetRange('7d', date);
  const from = params.get('from') ?? fallback.from;
  const to = params.get('to') ?? fallback.to;
  const error = validateRange({ from, to });

  const setRange = useCallback(
    (next: DateRange) => {
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.set('from', next.from);
          p.set('to', next.to);
          return p;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const query = useMemo<DateRangeQuery | null>(
    () => (error || !depotId ? null : { depot_id: depotId, from, to }),
    [error, depotId, from, to],
  );

  return { from, to, anchor: date, error, setRange, query };
}
