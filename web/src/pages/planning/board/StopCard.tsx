// Stop card on the planning board: a presentational view (also used in the drag overlay) and the
// sortable wrapper. The whole card can be dragged with the pointer; keyboard dragging starts from the
// grip handle (Space / Enter), so the lock button inside the card stays a normal button.
import { memo, useMemo, type KeyboardEventHandler, type PointerEventHandler, type ReactNode } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  BanknoteIcon,
  ClockIcon,
  CoffeeIcon,
  GripVerticalIcon,
  LoaderCircleIcon,
  LockIcon,
  LockOpenIcon,
  PackageOpenIcon,
  SnowflakeIcon,
  TimerIcon,
  WarehouseIcon,
} from 'lucide-react';
import type { RouteStop } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { riskLevel, withAlpha } from '@/lib/status';
import { cn } from '@/components/ui/cn';
import { Badge, RiskBadge } from '@/components/ui/Badge';
import { IconButton } from '@/components/ui/Button';
import { ServiceTypeLabel } from '@/components/domain/pickers';
import { StopStatusBadge } from '@/components/domain/statusBadges';
import type { DropRef } from '../logic/dnd';
import { lateMinutes, stopLabel, type BoardMode } from '../logic/stops';
import { stopDomId } from './ids';

export interface StopCardViewProps {
  stop: RouteStop;
  routeColor: string;
  mode: BoardMode;
  selected?: boolean;
  /** Move request in flight for this stop. */
  moving?: boolean;
  /** Drag source while the overlay follows the pointer. */
  placeholder?: boolean;
  /** Rendered inside <DragOverlay>. */
  overlay?: boolean;
  handle?: ReactNode;
  lockControl?: ReactNode;
}

function SequencePill({ sequence, color, moving }: { sequence: number; color: string; moving?: boolean }) {
  return (
    <span
      className="num inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 text-2xs font-semibold text-slate-900"
      style={{ backgroundColor: withAlpha(color, 0.16), boxShadow: `inset 0 0 0 1px ${withAlpha(color, 0.45)}` }}
    >
      {moving ? <LoaderCircleIcon className="size-3 animate-spin text-slate-700" aria-hidden /> : sequence}
    </span>
  );
}

export function StopCardView({ stop, routeColor, mode, selected, moving, placeholder, overlay, handle, lockControl }: StopCardViewProps) {
  const { t, tOr, locale } = useI18n();
  const f = useFormat();

  if (stop.kind === 'break' || stop.kind === 'depot_reload') {
    const Icon = stop.kind === 'break' ? CoffeeIcon : WarehouseIcon;
    return (
      <div
        className={cn(
          'flex items-center gap-1.5 rounded-md border border-dashed border-slate-300 bg-slate-100/70 px-2 py-1 text-xs text-slate-600',
          selected && 'border-blue-600',
        )}
      >
        <span className="num w-5 shrink-0 text-center text-2xs font-semibold text-slate-500">{stop.sequence}</span>
        <Icon className="size-3.5 shrink-0 text-slate-500" aria-hidden />
        <span className="truncate font-medium">{t(`enum.stopKind.${stop.kind}`)}</span>
        <span className="num ml-auto shrink-0">{f.timeRange(stop.planned_arrival, stop.planned_departure)}</span>
      </div>
    );
  }

  const late = lateMinutes(stop, mode);
  // Anything but pending (served, en route, cancelled…) shows its status, on either board.
  const served = stop.status !== 'pending';
  const hasWindow = !!(stop.window_start || stop.window_end);
  // Risk matters while the stop is still ahead (pending / en route, same rule as the map's risk ring);
  // low risk is the normal state, so only medium / high risk earns a chip.
  const open = stop.status === 'pending' || stop.status === 'en_route';
  const level = open ? riskLevel(stop.sla_risk) : null;
  const showRisk = level === 'medium' || level === 'high';
  let arrival: string;
  if (stop.actual_arrival) arrival = t('plan.card.arrivedAt', { time: f.time(stop.actual_arrival) });
  else if (mode === 'live' && stop.eta) arrival = t('plan.card.etaAt', { time: f.time(stop.eta) });
  else arrival = t('plan.card.plannedAt', { time: f.time(stop.planned_arrival) });

  return (
    <div
      aria-busy={moving || undefined}
      className={cn(
        'rounded-md border px-2 py-1.5 text-xs transition-colors',
        served ? 'bg-slate-50' : 'bg-white',
        selected ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200',
        placeholder && 'border-dashed border-slate-400 opacity-40',
        overlay && 'cursor-grabbing border-slate-300 shadow-lg',
        moving && 'opacity-70',
      )}
    >
      <div className="flex items-start gap-1.5">
        {handle}
        <SequencePill sequence={stop.sequence} color={routeColor} moving={moving} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={cn('truncate font-semibold', served ? 'text-slate-600' : 'text-slate-900')}>{stopLabel(stop)}</span>
            {stop.kind !== 'delivery' && (
              <Badge tone="violet" icon={<PackageOpenIcon className="size-3" aria-hidden />}>
                {t(`enum.stopKind.${stop.kind}`)}
              </Badge>
            )}
            <span className="ml-auto shrink-0">
              <ServiceTypeLabel code={stop.service_type} />
            </span>
          </div>
          <p className="truncate text-slate-600" title={stop.address}>
            {stop.area_name ?? stop.address}
          </p>
          <p className="num mt-0.5 flex flex-wrap items-center gap-x-2 text-slate-600">
            <span className="inline-flex items-center gap-1" title={hasWindow ? t('common.window') : t('common.deadline')}>
              <ClockIcon className="size-3 text-slate-400" aria-hidden />
              {hasWindow ? f.timeRange(stop.window_start, stop.window_end) : f.timeRange(null, stop.deadline)}
            </span>
            <span>{arrival}</span>
          </p>
          {(late !== null || stop.cod_amount > 0 || showRisk || stop.frozen || served || (stop.locked && !lockControl)) && (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {served && <StopStatusBadge status={stop.status} />}
              {late !== null && (
                <Badge tone="danger" icon={<TimerIcon className="size-3" aria-hidden />}>
                  {t('plan.card.late', { min: late })}
                </Badge>
              )}
              {stop.cod_amount > 0 && (
                <Badge tone="warning" icon={<BanknoteIcon className="size-3" aria-hidden />} title={t('common.cod')}>
                  {t('plan.card.cod', { amount: f.money(stop.cod_amount) })}
                </Badge>
              )}
              {showRisk && (
                <span title={stop.risk_reason ?? undefined}>
                  <RiskBadge
                    risk={stop.sla_risk}
                    locale={locale}
                    labels={{ low: t('common.lowRisk'), medium: t('common.mediumRisk'), high: t('common.highRisk'), none: t('common.noRisk') }}
                  />
                </span>
              )}
              {stop.frozen && (
                <Badge tone="info" icon={<SnowflakeIcon className="size-3" aria-hidden />} title={t('plan.card.frozenHint')}>
                  {t('plan.card.frozen')}
                </Badge>
              )}
              {stop.locked && !lockControl && (
                <Badge tone="neutral" icon={<LockIcon className="size-3" aria-hidden />}>
                  {t('common.locked')}
                </Badge>
              )}
              {stop.status === 'failed' && stop.failure_reason && (
                <span className="text-2xs text-red-800">{tOr(`enum.failureReason.${stop.failure_reason}`, stop.failure_reason)}</span>
              )}
            </div>
          )}
        </div>
        {lockControl}
      </div>
    </div>
  );
}

export interface SortableStopCardProps {
  stop: RouteStop;
  routeId: string;
  routeColor: string;
  mode: BoardMode;
  draggable: boolean;
  droppable: boolean;
  selected: boolean;
  moving: boolean;
  /** Cross-route drop indicator above this card. */
  indicatorBefore: boolean;
  lockable: boolean;
  lockBusy: boolean;
  onToggleLock: (stop: RouteStop) => void;
  onSelect: (stopId: string, routeId: string) => void;
}

export const SortableStopCard = memo(function SortableStopCard({
  stop,
  routeId,
  routeColor,
  mode,
  draggable,
  droppable,
  selected,
  moving,
  indicatorBefore,
  lockable,
  lockBusy,
  onToggleLock,
  onSelect,
}: SortableStopCardProps) {
  const { t } = useI18n();
  const data = useMemo<DropRef>(() => ({ type: 'stop', routeId, stopId: stop.id }), [routeId, stop.id]);
  const roleDescription = t('plan.dnd.roleDescription');
  const attributesOption = useMemo(() => ({ roleDescription }), [roleDescription]);
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: stop.id,
    data,
    disabled: { draggable: !draggable, droppable: !droppable },
    attributes: attributesOption,
  });
  const onPointerDown = listeners?.onPointerDown as PointerEventHandler<HTMLElement> | undefined;
  const onKeyDown = listeners?.onKeyDown as KeyboardEventHandler<HTMLElement> | undefined;
  const label = stopLabel(stop);

  const handle = draggable ? (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      onKeyDown={onKeyDown}
      aria-label={t('plan.card.dragHandle', { stop: label })}
      title={t('plan.card.dragHandle', { stop: label })}
      className="-ml-1 flex h-5 w-4 shrink-0 cursor-grab touch-none items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
    >
      <GripVerticalIcon className="size-3.5" aria-hidden />
    </button>
  ) : null;

  const lockControl = lockable ? (
    <IconButton
      size="xs"
      variant="ghost"
      label={stop.locked ? t('plan.card.unlockStop', { stop: label }) : t('plan.card.lockStop', { stop: label })}
      aria-pressed={stop.locked}
      loading={lockBusy}
      icon={stop.locked ? <LockIcon className="size-3.5 text-blue-700" aria-hidden /> : <LockOpenIcon className="size-3.5 text-slate-400" aria-hidden />}
      onClick={(e) => {
        e.stopPropagation();
        onToggleLock(stop);
      }}
    />
  ) : null;

  return (
    <li
      ref={setNodeRef}
      id={stopDomId(stop.id)}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('relative', draggable && 'cursor-grab')}
      onPointerDown={onPointerDown}
      onClick={() => onSelect(stop.id, routeId)}
    >
      {indicatorBefore && <span aria-hidden className="pointer-events-none absolute inset-x-0 -top-[4px] h-0.5 rounded-full bg-blue-600" />}
      <StopCardView
        stop={stop}
        routeColor={routeColor}
        mode={mode}
        selected={selected}
        moving={moving}
        placeholder={isDragging}
        handle={handle}
        lockControl={lockControl}
      />
    </li>
  );
});
