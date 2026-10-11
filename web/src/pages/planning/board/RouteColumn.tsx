// One route as a board column: header (driver, vehicle, load, totals, lock) and its stops as a
// sortable list with an end-of-route drop zone.
import { memo, useMemo } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { LockIcon, LockOpenIcon } from 'lucide-react';
import type { Route, RouteStop } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { RISK_COLORS, STOP_STATUS_COLORS } from '@/lib/status';
import { cn } from '@/components/ui/cn';
import { IconButton } from '@/components/ui/Button';
import { Badge, StatusDot } from '@/components/ui/Badge';
import { UtilizationBar } from '@/components/ui/metrics';
import { RouteStatusBadge } from '@/components/domain/statusBadges';
import type { DropRef } from '../logic/dnd';
import { canDragStop, canDropOnStop, isFixedStop, isLiveRoute, isOrderStop, isRouteEditable, type BoardMode } from '../logic/stops';
import { columnDomId, columnDroppableId, endDroppableId } from './ids';
import { SortableStopCard } from './StopCard';

export interface RouteColumnProps {
  route: Route;
  mode: BoardMode;
  /** Board-level write switch (permission + plan state). */
  editable: boolean;
  /** A move request is in flight: no new drags. */
  interactionLocked: boolean;
  dragging: boolean;
  movingStopId: string | null;
  selected: boolean;
  selectedStopId: string | null;
  /** Cross-route insertion index to draw (null = none). */
  dropIndicatorIndex: number | null;
  routeLockBusy: boolean;
  busyStopIds: ReadonlySet<string>;
  onSelect: (routeId: string) => void;
  onSelectStop: (stopId: string, routeId: string) => void;
  onToggleRouteLock: (route: Route) => void;
  onToggleStopLock: (stop: RouteStop) => void;
}

function EndZone({ routeId, enabled, dragging, empty, indicator }: { routeId: string; enabled: boolean; dragging: boolean; empty: boolean; indicator: boolean }) {
  const { t } = useI18n();
  const data = useMemo<DropRef>(() => ({ type: 'end', routeId }), [routeId]);
  const { setNodeRef, isOver } = useDroppable({ id: endDroppableId(routeId), data, disabled: !enabled });
  const showHint = empty || (dragging && enabled);
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'relative mt-1.5 flex items-center justify-center rounded-md text-center text-2xs text-slate-500',
        empty ? 'min-h-20 border border-dashed border-slate-300 px-2' : 'min-h-8',
        showHint && !empty && 'border border-dashed border-slate-300',
        isOver && enabled && 'border-blue-500 bg-blue-50 text-blue-800',
      )}
    >
      {indicator && <span aria-hidden className="pointer-events-none absolute inset-x-0 -top-[4px] h-0.5 rounded-full bg-blue-600" />}
      {showHint && <span>{empty ? (enabled ? t('plan.board.emptyRouteDrop') : t('plan.board.emptyRoute')) : t('plan.board.dropAtEnd')}</span>}
    </div>
  );
}

export const RouteColumn = memo(function RouteColumn({
  route,
  mode,
  editable,
  interactionLocked,
  dragging,
  movingStopId,
  selected,
  selectedStopId,
  dropIndicatorIndex,
  routeLockBusy,
  busyStopIds,
  onSelect,
  onSelectStop,
  onToggleRouteLock,
  onToggleStopLock,
}: RouteColumnProps) {
  const { t } = useI18n();
  const f = useFormat();
  const droppable = editable && isRouteEditable(route, mode);
  // locks can be toggled on any route of the right lifecycle stage (also to unlock a locked one)
  const lockable = editable && (mode === 'plan' ? route.status === 'draft' : isLiveRoute(route));
  const columnData = useMemo<DropRef>(() => ({ type: 'column', routeId: route.id }), [route.id]);
  const { setNodeRef } = useDroppable({ id: columnDroppableId(route.id), data: columnData, disabled: !droppable });
  const stopIds = useMemo(() => route.stops.map((s) => s.id), [route.stops]);
  const orderStops = route.stops.filter(isOrderStop).length;
  const load = route.load;
  const loadTitle = t('plan.board.loadTooltip', {
    weight: f.weight(load.weight_kg),
    volume: f.volume(load.volume_m3),
    parcels: f.number(load.parcels),
    pct: f.percent(load.utilization),
  });

  return (
    <section
      ref={setNodeRef}
      id={columnDomId(route.id)}
      aria-label={t('plan.board.columnLabel', { driver: route.driver_name, plate: route.vehicle_plate })}
      className={cn(
        'flex max-h-full w-[17.5rem] shrink-0 flex-col rounded-lg border bg-slate-100/70',
        selected ? 'border-blue-600 ring-2 ring-blue-600/70' : 'border-slate-200',
      )}
    >
      <header className="rounded-t-lg border-b border-slate-200 bg-white px-2.5 py-2">
        <div className="flex items-start gap-1.5">
          <button
            type="button"
            onClick={() => onSelect(route.id)}
            aria-pressed={selected}
            className="flex min-w-0 flex-1 flex-col items-start rounded text-left hover:bg-slate-50"
          >
            <span className="flex w-full min-w-0 items-center gap-1.5">
              <StatusDot color={route.color} />
              <span className="truncate text-sm font-semibold text-slate-900">{route.driver_name}</span>
            </span>
            <span className="truncate text-xs text-slate-600">
              {route.vehicle_plate} · {t(`enum.vehicleType.${route.vehicle_type}`)}
            </span>
          </button>
          <div className="flex shrink-0 items-center gap-0.5">
            <RouteStatusBadge status={route.status} />
            {lockable ? (
              <IconButton
                size="xs"
                label={route.locked ? t('plan.board.unlockRoute', { driver: route.driver_name }) : t('plan.board.lockRoute', { driver: route.driver_name })}
                aria-pressed={route.locked}
                loading={routeLockBusy}
                icon={route.locked ? <LockIcon className="size-3.5 text-blue-700" aria-hidden /> : <LockOpenIcon className="size-3.5 text-slate-400" aria-hidden />}
                onClick={() => onToggleRouteLock(route)}
              />
            ) : (
              route.locked && <LockIcon className="size-3.5 text-slate-500" aria-label={t('common.locked')} />
            )}
          </div>
        </div>
        <div className="mt-1.5 flex items-center gap-2" title={loadTitle}>
          <UtilizationBar value={load.utilization} label={loadTitle} className="flex-1" />
          <span className="num w-9 shrink-0 text-right text-2xs font-medium text-slate-700">{f.percent(load.utilization)}</span>
        </div>
        <p className="num mt-1 text-2xs text-slate-600">
          {t('plan.board.stopCount', { count: orderStops })} · {f.duration(route.planned_duration_s)} · {f.distance(route.planned_distance_m)} ·{' '}
          {f.money(route.planned_cost)}
        </p>
        {(route.start_at || route.end_at) && <p className="num text-2xs text-slate-500">{f.timeRange(route.start_at, route.end_at)}</p>}
        {mode === 'live' && (
          <p className="num mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-slate-700">
            <span className="inline-flex items-center gap-1" title={t('enum.stopStatus.completed')}>
              <StatusDot color={STOP_STATUS_COLORS.completed} className="size-2" />
              {t('plan.board.statDone', { count: route.stats.completed, total: route.stats.stops })}
            </span>
            <span className="inline-flex items-center gap-1">
              <StatusDot color={STOP_STATUS_COLORS.failed} className="size-2" />
              {t('plan.board.statFailed', { count: route.stats.failed })}
            </span>
            <span className={cn(route.stats.late > 0 && 'font-semibold text-red-700')}>{t('plan.board.statLate', { count: route.stats.late })}</span>
            <span className="inline-flex items-center gap-1">
              <StatusDot color={RISK_COLORS.medium} className="size-2" />
              {t('plan.board.statAtRisk', { count: route.stats.at_risk })}
            </span>
          </p>
        )}
        {route.locked && (
          <Badge tone="neutral" className="mt-1" icon={<LockIcon className="size-3" aria-hidden />}>
            {t('plan.board.routeLockedHint')}
          </Badge>
        )}
      </header>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-1.5">
        <SortableContext id={route.id} items={stopIds} strategy={verticalListSortingStrategy}>
          <ol className="flex flex-col gap-1.5">
            {route.stops.map((stop, i) => {
              const stopLockable = lockable && isOrderStop(stop) && !isFixedStop(stop);
              return (
                <SortableStopCard
                  key={stop.id}
                  stop={stop}
                  routeId={route.id}
                  routeColor={route.color}
                  mode={mode}
                  draggable={droppable && !interactionLocked && canDragStop(stop)}
                  droppable={droppable && canDropOnStop(stop)}
                  selected={selectedStopId === stop.id}
                  moving={movingStopId === stop.id}
                  indicatorBefore={dropIndicatorIndex === i}
                  lockable={stopLockable}
                  lockBusy={busyStopIds.has(stop.id)}
                  onToggleLock={onToggleStopLock}
                  onSelect={onSelectStop}
                />
              );
            })}
          </ol>
        </SortableContext>
        <EndZone
          routeId={route.id}
          enabled={droppable}
          dragging={dragging}
          empty={route.stops.length === 0}
          indicator={dropIndicatorIndex !== null && dropIndicatorIndex >= route.stops.length}
        />
      </div>
    </section>
  );
});
