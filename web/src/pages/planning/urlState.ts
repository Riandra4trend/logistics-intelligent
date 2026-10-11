// URL state of the planning page: ?tab=plan|live|shadow&wave=&plan=&route=
// One setter that patches several params at once (react-router's setSearchParams reads the params of
// the last render, so two separate setters in the same tick would overwrite each other).
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

export const PLANNING_TABS = ['plan', 'live', 'shadow'] as const;
export type PlanningTab = (typeof PLANNING_TABS)[number];

type ParamKey = 'tab' | 'wave' | 'plan' | 'route';
export type PlanningUrlPatch = Partial<Record<ParamKey, string | null | undefined>>;

export interface PlanningUrlState {
  tab: PlanningTab;
  /** The URL names the tab (a bare /planning?route=<id> link does not: the page picks the tab). */
  hasTab: boolean;
  waveId: string;
  planId: string;
  /** Route to focus (control tower links to /planning?route=<id>); consumed once handled. */
  routeId: string;
  update: (patch: PlanningUrlPatch) => void;
}

function isTab(v: string | null): v is PlanningTab {
  return v !== null && (PLANNING_TABS as readonly string[]).includes(v);
}

export function usePlanningUrlState(): PlanningUrlState {
  const [params, setParams] = useSearchParams();
  const rawTab = params.get('tab');
  const hasTab = isTab(rawTab);
  const tab: PlanningTab = isTab(rawTab) ? rawTab : 'plan';
  const waveId = params.get('wave') ?? '';
  const planId = params.get('plan') ?? '';
  const routeId = params.get('route') ?? '';

  const update = useCallback(
    (patch: PlanningUrlPatch) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(patch)) {
            if (value === undefined) continue;
            if (!value || (key === 'tab' && value === 'plan')) next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  return useMemo(() => ({ tab, hasTab, waveId, planId, routeId, update }), [tab, hasTab, waveId, planId, routeId, update]);
}
