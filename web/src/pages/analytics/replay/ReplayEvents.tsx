import { memo } from 'react';
import type { RouteStop } from '@/api/types';
import { StatusDot } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/states';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { STOP_STATUS_COLORS } from '@/lib/status';
import { clockLabel, type TimedEvent } from './replayMath';

/** Driver event → colour of the stop status it produces (other events stay neutral). */
const EVENT_COLORS: Record<string, string> = {
  arrived: STOP_STATUS_COLORS.arrived,
  delivered: STOP_STATUS_COLORS.completed,
  picked_up: STOP_STATUS_COLORS.completed,
  cod_collected: STOP_STATUS_COLORS.completed,
  failed: STOP_STATUS_COLORS.failed,
  departed: STOP_STATUS_COLORS.en_route,
  incident: STOP_STATUS_COLORS.failed,
};
const NEUTRAL = '#94a3b8';

/** Delivery events in time order; choosing one moves the replay clock to that moment. */
export const ReplayEvents = memo(function ReplayEvents({
  events,
  currentIndex,
  stopsById,
  tz,
  onSeek,
}: {
  events: readonly TimedEvent[];
  /** Index of the last event at or before the clock (−1 = none yet). */
  currentIndex: number;
  stopsById: ReadonlyMap<string, RouteStop>;
  tz: string;
  onSeek: (t: number) => void;
}) {
  const { t, tOr } = useI18n();
  if (events.length === 0) return <EmptyState compact title={t('replay.noEvents')} description={t('replay.noEventsDesc')} />;
  return (
    <ol className="scrollbar-thin max-h-[560px] divide-y divide-slate-100 overflow-y-auto" aria-label={t('replay.eventsTitle')}>
      {events.map((e, i) => {
        const stop = e.stop_id ? stopsById.get(e.stop_id) : undefined;
        const time = clockLabel(e.t, tz);
        const label = tOr(`replay.event.${e.type}`, e.type);
        const where = stop ? t('replay.eventStop', { seq: stop.sequence, name: stop.order_ref ?? stop.address }) : null;
        const current = i === currentIndex;
        return (
          <li key={`${e.ts}-${i}`}>
            <button
              type="button"
              onClick={() => onSeek(e.t)}
              aria-current={current ? 'step' : undefined}
              className={cn(
                'flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-slate-50 focus-visible:bg-blue-50',
                current && 'bg-blue-50/70',
              )}
            >
              <span className="num w-16 shrink-0 pt-0.5 text-xs text-slate-500">{time}</span>
              <StatusDot color={EVENT_COLORS[e.type] ?? NEUTRAL} className="mt-1" />
              <span className="min-w-0 flex-1">
                <span className={cn('block text-sm', current ? 'font-semibold text-slate-900' : i > currentIndex ? 'text-slate-600' : 'text-slate-800')}>
                  {label}
                </span>
                {where && <span className="block truncate text-xs text-slate-500">{where}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
});
