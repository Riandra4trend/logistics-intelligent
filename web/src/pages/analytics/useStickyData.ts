import { useRef } from 'react';

/**
 * Keeps the last loaded data on screen while a new query key loads (date-range change), so charts
 * and tables hold their frame (dimmed) instead of flashing a skeleton. `scope` (e.g. the depot id)
 * drops the kept data when it changes: never show another depot's numbers.
 */
export function useStickyData<T>(data: T | undefined, scope: string): { data: T | undefined; stale: boolean } {
  const ref = useRef<{ scope: string; data: T | undefined }>({ scope, data: undefined });
  if (ref.current.scope !== scope) ref.current = { scope, data: undefined };
  if (data !== undefined) ref.current.data = data;
  const shown = data ?? ref.current.data;
  return { data: shown, stale: data === undefined && shown !== undefined };
}
