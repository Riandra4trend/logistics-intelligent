// Board + optional map preview (split view) with shared selection: a column / card selects on the
// board, a route line / stop on the map selects the same entity and scrolls its column into view.
// Also handles an incoming focus request (?route=<id>): select + scroll once the route is on screen.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Depot, Route } from '@/api/types';
import { cn } from '@/components/ui/cn';
import type { BoardMode } from '../logic/stops';
import { PlanMap } from '../map/PlanMap';
import { Board, type BoardProps } from './Board';
import type { ScrollRequest } from './ids';

interface Selection {
  routeId: string | null;
  stopId: string | null;
}

export interface BoardWorkspaceProps {
  mode: BoardMode;
  /** Routes with stops ordered by sequence (normalizeRoutes). */
  routes: Route[];
  editable: boolean;
  showMap: boolean;
  depot: Depot | null;
  /** Identity of the board content (plan id, live board key): selection resets and the map re-fits when it changes. */
  fitKey: string;
  /** Route to bring into view (from ?route=<id>). */
  focusRouteId?: string | null;
  /** The routes are loaded: a focus request for a route that is not on the board is dropped. */
  focusReady?: boolean;
  onFocusHandled?: (found: boolean) => void;
  onChanged?: BoardProps['onChanged'];
  /** Shown instead of the board when there are no routes. */
  empty: ReactNode;
  className?: string;
}

export function BoardWorkspace({
  mode,
  routes,
  editable,
  showMap,
  depot,
  fitKey,
  focusRouteId,
  focusReady = false,
  onFocusHandled,
  onChanged,
  empty,
  className,
}: BoardWorkspaceProps) {
  const [selection, setSelection] = useState<Selection>(() => ({ routeId: focusRouteId || null, stopId: null }));
  const [scrollRequest, setScrollRequest] = useState<ScrollRequest | null>(() => (focusRouteId ? { routeId: focusRouteId, seq: 0 } : null));
  const seq = useRef(0);

  // Another plan / depot / date: the previous selection means nothing on the new board.
  const shownKey = useRef(fitKey);
  useEffect(() => {
    if (shownKey.current === fitKey) return;
    shownKey.current = fitKey;
    setSelection({ routeId: null, stopId: null });
    setScrollRequest(null);
  }, [fitKey]);

  const onFocusHandledRef = useRef(onFocusHandled);
  onFocusHandledRef.current = onFocusHandled;
  useEffect(() => {
    if (!focusRouteId || !focusReady) return;
    const found = routes.some((r) => r.id === focusRouteId);
    if (found) {
      setSelection({ routeId: focusRouteId, stopId: null });
      setScrollRequest({ routeId: focusRouteId, seq: ++seq.current });
    }
    onFocusHandledRef.current?.(found);
  }, [focusRouteId, focusReady, routes]);

  // Board clicks: toggle, no scrolling (the column is already in view).
  const selectRouteOnBoard = useCallback((routeId: string) => {
    setSelection((s) => (s.routeId === routeId && !s.stopId ? { routeId: null, stopId: null } : { routeId, stopId: null }));
  }, []);
  const selectStopOnBoard = useCallback((stopId: string, routeId: string) => {
    setSelection((s) => (s.stopId === stopId ? { routeId, stopId: null } : { routeId, stopId }));
  }, []);
  // Map clicks: select and bring the column (and card) into view.
  const selectRouteOnMap = useCallback((routeId: string) => {
    setSelection({ routeId, stopId: null });
    setScrollRequest({ routeId, seq: ++seq.current });
  }, []);
  const selectStopOnMap = useCallback((stopId: string, routeId: string) => {
    setSelection({ routeId, stopId });
    setScrollRequest({ routeId, stopId, seq: ++seq.current });
  }, []);
  const onScrollHandled = useCallback(() => setScrollRequest(null), []);

  const mapVisible = showMap && routes.length > 0;

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col lg:flex-row', className)}>
      {/* keeps a usable board on short screens: the page scrolls instead of squeezing the columns */}
      <div className="flex min-h-[320px] min-w-0 flex-1 flex-col">
        <Board
          mode={mode}
          routes={routes}
          editable={editable}
          selectedRouteId={selection.routeId}
          selectedStopId={selection.stopId}
          onSelectRoute={selectRouteOnBoard}
          onSelectStop={selectStopOnBoard}
          scrollRequest={scrollRequest}
          onScrollHandled={onScrollHandled}
          onChanged={onChanged}
          empty={empty}
        />
      </div>
      {mapVisible && (
        <div className="h-80 shrink-0 border-t border-slate-200 lg:h-auto lg:w-[38%] lg:border-t-0 lg:border-l xl:w-[42%]">
          <PlanMap
            routes={routes}
            depot={depot}
            mode={mode}
            selectedRouteId={selection.routeId}
            selectedStopId={selection.stopId}
            onSelectRoute={selectRouteOnMap}
            onSelectStop={selectStopOnMap}
            fitKey={fitKey}
          />
        </div>
      )}
    </div>
  );
}
