// Selected depot + operating date for the whole staff app (top-bar selectors).
// Date defaults to "today" in the depot's time zone and follows midnight roll-over until the
// user picks another date.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useDepots } from '@/api/hooks/depots';
import { isApiRequestError } from '@/api/client';
import type { Depot, LocalDate, User } from '@/api/types';
import { DEFAULT_TZ, isValidTimeZone, todayInTz } from '@/lib/time';
import { DEFAULT_CENTER } from '@/lib/geo';
import { useNow } from '@/lib/hooks';
import { useAuth } from '@/auth/AuthProvider';

const DEPOT_KEY = 'lg.depot_id';

export interface DepotContextValue {
  depots: Depot[];
  depot: Depot | null;
  depotId: string | null;
  setDepotId: (id: string) => void;
  /** Operating date (LocalDate in the depot zone). */
  date: LocalDate;
  setDate: (d: LocalDate) => void;
  /** Reset the date to "today". */
  resetDate: () => void;
  today: LocalDate;
  isToday: boolean;
  /** IANA zone of the selected depot (default Asia/Jakarta). */
  timezone: string;
  status: 'loading' | 'ready' | 'empty' | 'error';
  error: unknown;
  refetch: () => void;
  /** true when GET /depots was forbidden and the list was synthesised from user.depot_ids. */
  synthetic: boolean;
}

const DepotContext = createContext<DepotContextValue | null>(null);

function readStored(): string | null {
  try {
    return window.localStorage.getItem(DEPOT_KEY);
  } catch {
    return null;
  }
}

/** Fallback when the role may not list depots (see CONTRACT_NOTES.md): ids only. */
function syntheticDepots(user: User | null): Depot[] {
  return (user?.depot_ids ?? []).map((id) => ({
    id,
    code: id.slice(0, 6).toUpperCase(),
    name: id.slice(0, 8),
    kind: 'depot',
    address: '',
    location: DEFAULT_CENTER,
    timezone: DEFAULT_TZ,
    opening_hours: {},
    loading_docks: 0,
    dock_minutes_per_vehicle: 0,
    waves: [],
    is_active: true,
    created_at: '',
    updated_at: '',
  }));
}

export function DepotProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const query = useDepots(!!user);
  const forbidden = isApiRequestError(query.error) && query.error.status === 403;
  const synthetic = forbidden;

  const depots = useMemo<Depot[]>(() => {
    if (synthetic) return syntheticDepots(user);
    const all = (query.data ?? []).filter((d) => d.is_active !== false);
    // Server already filters by user.depot_ids; filter again defensively for non-admin roles.
    const ids = user?.depot_ids ?? [];
    const unrestricted = (user?.role === 'admin' || user?.role === 'ops_manager') && ids.length === 0;
    return unrestricted || ids.length === 0 ? all : all.filter((d) => ids.includes(d.id));
  }, [query.data, user, synthetic]);

  const [selected, setSelected] = useState<string | null>(() => readStored());
  const depot = useMemo(() => depots.find((d) => d.id === selected) ?? depots[0] ?? null, [depots, selected]);
  const depotId = depot?.id ?? null;
  const timezone = depot && isValidTimeZone(depot.timezone) ? depot.timezone : DEFAULT_TZ;

  const now = useNow(60_000);
  const today = useMemo(() => todayInTz(timezone, new Date(now)), [timezone, now]);
  const [dateOverride, setDateOverride] = useState<LocalDate | null>(null);
  const date = dateOverride ?? today;

  useEffect(() => {
    if (depotId && depotId !== selected) setSelected(depotId);
  }, [depotId, selected]);

  const setDepotId = useCallback((id: string) => {
    setSelected(id);
    try {
      window.localStorage.setItem(DEPOT_KEY, id);
    } catch {
      // ignore
    }
  }, []);

  const setDate = useCallback(
    (d: LocalDate) => {
      setDateOverride(d && d !== today ? d : null);
    },
    [today],
  );

  const status: DepotContextValue['status'] =
    query.isPending && !synthetic ? 'loading' : query.isError && !synthetic ? 'error' : depots.length === 0 ? 'empty' : 'ready';

  const value = useMemo<DepotContextValue>(
    () => ({
      depots,
      depot,
      depotId,
      setDepotId,
      date,
      setDate,
      resetDate: () => setDateOverride(null),
      today,
      isToday: date === today,
      timezone,
      status,
      error: query.error,
      refetch: () => void query.refetch(),
      synthetic,
    }),
    [depots, depot, depotId, setDepotId, date, setDate, today, timezone, status, query, synthetic],
  );

  return <DepotContext.Provider value={value}>{children}</DepotContext.Provider>;
}

export function useDepot(): DepotContextValue {
  const ctx = useContext(DepotContext);
  if (!ctx) throw new Error('useDepot must be used inside <DepotProvider>');
  return ctx;
}

/** Optional variant for components that may render outside the staff shell (e.g. shared widgets). */
export function useOptionalDepot(): DepotContextValue | null {
  return useContext(DepotContext);
}
