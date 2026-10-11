import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

export type ParamPatch = Record<string, string | null | undefined>;

/**
 * Several URL search params as state, updated atomically.
 * react-router's functional `setSearchParams` receives the params of the last render, so two
 * separate setters fired in the same event would overwrite each other: `patch()` sets them in one go.
 * `null`/`undefined`/'' removes a param. Uses `replace` so filters do not flood the history.
 */
export function useUrlParams() {
  const [params, setParams] = useSearchParams();
  const get = useCallback((name: string): string | null => params.get(name), [params]);
  const patch = useCallback(
    (changes: ParamPatch) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(changes)) {
            if (v === null || v === undefined || v === '') next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return { get, patch, params };
}

/** "a,b,c" → ['a','b','c'] (empty → []). */
export function parseList(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
