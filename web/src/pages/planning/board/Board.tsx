// Planning board: routes as columns, stops as cards, drag & drop between and within columns
// (POST /routes/move-stop with expected_versions), route / stop locks. Shared by the draft plan tab
// and the live routes tab.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type ScreenReaderInstructions,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { isKeyboardEvent } from '@dnd-kit/utilities';
import { useQueryClient } from '@tanstack/react-query';
import { XIcon } from 'lucide-react';
import { useLockRoute, useLockStop, useMoveStop } from '@/api/hooks/planning';
import { qk } from '@/api/keys';
import type { MoveStopResponse } from '@/api/payloads';
import type { Route, RouteStop } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { toast } from '@/components/ui/toast';
import { Notice } from '@/components/ui/misc';
import { IconButton } from '@/components/ui/Button';
import { applyMove, buildMoveRequest, isBelowMidpoint, isDropRef, isNoopDrop, resolveDrop, type ResolvedDrop } from '../logic/dnd';
import { stopLabel, type BoardMode } from '../logic/stops';
import { boardCollision } from './collision';
import { columnDomId, stopDomId, type ScrollRequest } from './ids';
import { RouteColumn } from './RouteColumn';
import { StopCardView } from './StopCard';

export type BoardChange = 'move' | 'lockRoute' | 'lockStop';

export interface BoardProps {
  mode: BoardMode;
  /** Routes with stops ordered by sequence (see normalizeRoutes). */
  routes: Route[];
  /** Write switch: permission and plan / route lifecycle allow edits. */
  editable: boolean;
  selectedRouteId: string | null;
  selectedStopId: string | null;
  onSelectRoute: (routeId: string) => void;
  onSelectStop: (stopId: string, routeId: string) => void;
  scrollRequest?: ScrollRequest | null;
  onScrollHandled?: () => void;
  /** Called after a successful move / lock (e.g. refresh plan metrics). */
  onChanged?: (kind: BoardChange, result?: MoveStopResponse) => void;
  /** Rendered instead of the columns when there are no routes. */
  empty?: ReactNode;
}

interface PendingMove {
  drop: ResolvedDrop;
  settled: boolean;
}

const NO_IDS: ReadonlySet<string> = new Set();
// Pointer drags start after 6 px so clicks (select card, lock buttons) keep working.
const POINTER_OPTIONS = { activationConstraint: { distance: 6 } };
const KEYBOARD_OPTIONS = { coordinateGetter: sortableKeyboardCoordinates };

export function Board({
  mode,
  routes,
  editable,
  selectedRouteId,
  selectedStopId,
  onSelectRoute,
  onSelectStop,
  scrollRequest,
  onScrollHandled,
  onChanged,
  empty,
}: BoardProps) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const moveStop = useMoveStop();
  const moveAsync = moveStop.mutateAsync;
  const lockRouteAsync = useLockRoute().mutateAsync;
  const lockStopAsync = useLockStop().mutateAsync;

  const [pending, setPending] = useState<PendingMove | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<ResolvedDrop | null>(null);
  const [warnings, setWarnings] = useState<{ stop: string; items: string[] } | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(NO_IDS);

  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const display = useMemo(() => (pending ? applyMove(routes, pending.drop) : routes), [routes, pending]);
  const displayRef = useRef(display);
  displayRef.current = display;

  // Once the server answered, drop the optimistic state as soon as fresh routes arrive.
  useEffect(() => {
    setPending((p) => (p?.settled ? null : p));
  }, [routes]);

  const stopIndex = useMemo(() => {
    const map = new Map<string, { stop: RouteStop; route: Route }>();
    for (const route of display) for (const stop of route.stops) map.set(stop.id, { stop, route });
    return map;
  }, [display]);
  const stopIndexRef = useRef(stopIndex);
  stopIndexRef.current = stopIndex;

  const markBusy = useCallback((id: string, on: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  // ---- scroll requests (map click, ?route=) --------------------------------------------------
  useEffect(() => {
    if (!scrollRequest) return;
    const column = document.getElementById(columnDomId(scrollRequest.routeId));
    if (!column) return; // not rendered yet: retried when routes change
    column.scrollIntoView({ block: 'nearest', inline: 'center' });
    if (scrollRequest.stopId) document.getElementById(stopDomId(scrollRequest.stopId))?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    onScrollHandled?.();
  }, [scrollRequest, display, onScrollHandled]);

  // ---- locks ---------------------------------------------------------------------------------
  const toggleRouteLock = useCallback(
    async (route: Route) => {
      const locked = !route.locked;
      markBusy(route.id, true);
      try {
        await lockRouteAsync({ id: route.id, locked });
        toast.success(t(locked ? 'plan.lock.routeLocked' : 'plan.lock.routeUnlocked', { driver: route.driver_name }));
        onChangedRef.current?.('lockRoute');
      } catch {
        // the global mutation handler already showed the server message
      } finally {
        markBusy(route.id, false);
      }
    },
    [lockRouteAsync, markBusy, t],
  );

  const toggleStopLock = useCallback(
    async (stop: RouteStop) => {
      const locked = !stop.locked;
      markBusy(stop.id, true);
      try {
        await lockStopAsync({ id: stop.id, locked });
        toast.success(t(locked ? 'plan.lock.stopLocked' : 'plan.lock.stopUnlocked', { stop: stopLabel(stop) }));
        onChangedRef.current?.('lockStop');
      } catch {
        // handled globally (stop_frozen → refetch + explanation)
      } finally {
        markBusy(stop.id, false);
      }
    },
    [lockStopAsync, markBusy, t],
  );

  // ---- drag & drop ---------------------------------------------------------------------------
  const sensors = useSensors(useSensor(PointerSensor, POINTER_OPTIONS), useSensor(KeyboardSensor, KEYBOARD_OPTIONS));

  const dropFromEvent = useCallback((e: DragMoveEvent | DragOverEvent | DragEndEvent): ResolvedDrop | null => {
    const ref: unknown = e.over?.data.current;
    if (!e.over || !isDropRef(ref)) return null;
    const placeAfter = !isKeyboardEvent(e.activatorEvent) && isBelowMidpoint(e.active.rect.current.translated, e.over.rect);
    return resolveDrop(displayRef.current, String(e.active.id), ref, placeAfter);
  }, []);

  const trackTarget = useCallback(
    (e: DragMoveEvent | DragOverEvent) => {
      const next = dropFromEvent(e);
      setDropTarget((prev) =>
        prev?.toRouteId === next?.toRouteId && prev?.toIndex === next?.toIndex && prev?.sameRoute === next?.sameRoute ? prev : next,
      );
    },
    [dropFromEvent],
  );

  const submitMove = useCallback(
    async (drop: ResolvedDrop) => {
      const current = displayRef.current;
      const fromRoute = current.find((r) => r.id === drop.fromRouteId);
      const toRoute = current.find((r) => r.id === drop.toRouteId);
      const stop = fromRoute?.stops[drop.fromIndex];
      if (!fromRoute || !toRoute || !stop) return;
      const label = stopLabel(stop);
      setWarnings(null);
      setPending({ drop, settled: false });
      try {
        const res = await moveAsync(buildMoveRequest(drop, current));
        setPending((p) => (p && p.drop === drop ? { ...p, settled: true } : p));
        // fallback when the response did not change any cached data
        window.setTimeout(() => setPending((p) => (p && p.drop === drop ? null : p)), 1500);
        // the server may adjust the position (served / frozen head) and locks moved stops
        const moved = res.routes.flatMap((r) => r.stops ?? []).find((s) => s.id === drop.stopId);
        toast.success(t('plan.move.done', { stop: label, driver: toRoute.driver_name, position: moved?.sequence ?? drop.toIndex + 1 }), {
          description: moved?.locked ? t('plan.move.lockedHint') : undefined,
        });
        if (res.warnings?.length) setWarnings({ stop: label, items: res.warnings });
        if (res.routes.some((r) => (r.stops?.length ?? 0) === 0 && r.stats.stops > 0)) {
          // ASSUMPTION fallback: routes came back without stops → refetch the board data
          void qc.invalidateQueries({ queryKey: qk.routes.lists() });
          void qc.invalidateQueries({ queryKey: qk.plans.details() });
        }
        onChangedRef.current?.('move', res);
      } catch {
        // 409 version_conflict / stop_frozen: the global handler refetches and explains
        setPending(null);
      }
    },
    [moveAsync, qc, t],
  );

  const onDragStart = useCallback((e: DragStartEvent) => {
    setActiveId(String(e.active.id));
    setDropTarget(null);
  }, []);

  const onDragEnd = useCallback(
    (e: DragEndEvent) => {
      const drop = dropFromEvent(e);
      setActiveId(null);
      setDropTarget(null);
      if (!drop || isNoopDrop(drop)) return;
      void submitMove(drop);
    },
    [dropFromEvent, submitMove],
  );

  const onDragCancel = useCallback(() => {
    setActiveId(null);
    setDropTarget(null);
  }, []);

  // ---- screen reader texts ---------------------------------------------------------------------
  const describe = useCallback(
    (id: UniqueIdentifier) => {
      const hit = stopIndexRef.current.get(String(id));
      return hit ? stopLabel(hit.stop) : String(id);
    },
    [],
  );
  const announceTarget = useCallback(
    (activeIdValue: UniqueIdentifier, overData: unknown): string | null => {
      if (!isDropRef(overData)) return null;
      const drop = resolveDrop(displayRef.current, String(activeIdValue), overData, false);
      const route = drop && displayRef.current.find((r) => r.id === drop.toRouteId);
      return drop && route ? t('plan.dnd.target', { driver: route.driver_name, position: drop.toIndex + 1 }) : null;
    },
    [t],
  );
  const accessibility = useMemo<{ announcements: Announcements; screenReaderInstructions: ScreenReaderInstructions }>(
    () => ({
      screenReaderInstructions: { draggable: t('plan.dnd.instructions') },
      announcements: {
        onDragStart: ({ active }) => t('plan.dnd.pickedUp', { stop: describe(active.id) }),
        onDragOver: ({ active, over }) => {
          const target = over ? announceTarget(active.id, over.data.current) : null;
          return target ? t('plan.dnd.over', { stop: describe(active.id), target }) : t('plan.dnd.noTarget', { stop: describe(active.id) });
        },
        onDragEnd: ({ active, over }) => {
          const target = over ? announceTarget(active.id, over.data.current) : null;
          return target ? t('plan.dnd.dropped', { stop: describe(active.id), target }) : t('plan.dnd.cancelled', { stop: describe(active.id) });
        },
        onDragCancel: ({ active }) => t('plan.dnd.cancelled', { stop: describe(active.id) }),
      },
    }),
    [t, describe, announceTarget],
  );

  const active = activeId ? stopIndex.get(activeId) : undefined;
  const interactionLocked = moveStop.isPending || !!pending;
  const movingStopId = pending && !pending.settled ? pending.drop.stopId : null;

  if (routes.length === 0) return <>{empty}</>;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {warnings && (
        <div className="shrink-0 px-3 pt-2">
          <Notice
            tone="warning"
            title={t('plan.move.warningsTitle', { stop: warnings.stop })}
            action={<IconButton size="xs" label={t('common.close')} icon={<XIcon className="size-3.5" />} onClick={() => setWarnings(null)} />}
          >
            <ul className="list-disc pl-4">
              {warnings.items.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Notice>
        </div>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={boardCollision}
        onDragStart={onDragStart}
        onDragMove={trackTarget}
        onDragOver={trackTarget}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
        accessibility={accessibility}
      >
        <div
          className="scrollbar-thin flex min-h-0 flex-1 items-stretch gap-2.5 overflow-x-auto overflow-y-hidden p-3"
          role="list"
          aria-label={t('plan.board.ariaLabel')}
        >
          {display.map((route) => (
            <div role="listitem" key={route.id} className="flex max-h-full min-h-0">
              <RouteColumn
                route={route}
                mode={mode}
                editable={editable}
                interactionLocked={interactionLocked}
                dragging={!!activeId}
                movingStopId={movingStopId}
                selected={selectedRouteId === route.id}
                selectedStopId={selectedStopId}
                dropIndicatorIndex={dropTarget && !dropTarget.sameRoute && dropTarget.toRouteId === route.id ? dropTarget.toIndex : null}
                routeLockBusy={busyIds.has(route.id)}
                busyStopIds={busyIds}
                onSelect={onSelectRoute}
                onSelectStop={onSelectStop}
                onToggleRouteLock={toggleRouteLock}
                onToggleStopLock={toggleStopLock}
              />
            </div>
          ))}
        </div>
        <DragOverlay dropAnimation={null}>
          {active ? (
            <div className="w-[16.5rem]">
              <StopCardView stop={active.stop} routeColor={active.route.color} mode={mode} overlay />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
