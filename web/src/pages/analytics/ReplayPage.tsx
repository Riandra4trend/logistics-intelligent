// Plan-vs-actual replay of one route (LG-FR-71): planned polyline and stops vs the actual GPS trace, a
// playback clock that animates the vehicle along its pings, the event list and arrival delays per stop.
import { memo, useCallback, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeftIcon, SearchXIcon } from 'lucide-react';
import { useReplay } from '@/api/hooks/analytics';
import { isApiRequestError } from '@/api/client';
import type { LatLng, ReplayData } from '@/api/types';
import { RouteStatusBadge } from '@/components/domain/statusBadges';
import { Card, PageContainer, PageHeader } from '@/components/ui/layout';
import { BeforeAfter, KpiCard, KpiGrid } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, Skeleton, SkeletonBlock } from '@/components/ui/states';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { isValidLatLng } from '@/lib/geo';
import { isValidTimeZone } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { ReplayEvents } from './replay/ReplayEvents';
import { ReplayMap } from './replay/ReplayMap';
import { ReplayPlayer } from './replay/ReplayPlayer';
import { ReplayStopsTable } from './replay/ReplayStopsTable';
import {
  buildTrack,
  joinReplayStops,
  lastIndexAtOrBefore,
  parseTs,
  positionAt,
  sortEvents,
  stopVisits,
  timeBounds,
  travelledPath,
  visitAt,
  type ReplayStopRow,
  type TimeBounds,
} from './replay/replayMath';
import { useReplayClock } from './replay/useReplayClock';
import { ON_TIME_TARGET, onTimeTone } from './targets';

const DEFAULT_BACK = '/analytics?tab=routes';
const NO_BOUNDS: TimeBounds = { start: 0, end: 0 };

/** Back link target: the analytics view the user came from (tab + date range), else the routes tab. */
function backTarget(state: unknown): string {
  if (state && typeof state === 'object' && 'from' in state) {
    const from = (state as { from?: unknown }).from;
    if (typeof from === 'string' && from.startsWith('/analytics')) return from;
  }
  return DEFAULT_BACK;
}

function BackLink({ to }: { to: string }) {
  const { t } = useI18n();
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">
      <ArrowLeftIcon className="size-3.5" aria-hidden />
      {t('replay.back')}
    </Link>
  );
}

const ReplaySummary = memo(function ReplaySummary({ data, tz, pings, events }: { data: ReplayData; tz: string; pings: number; events: number }) {
  const { t } = useI18n();
  const f = useFormat(tz);
  const s = data.summary;
  const st = data.route.stats;
  return (
    <KpiGrid cols={6}>
      <KpiCard
        label={t('replay.kpi.distance')}
        value={<BeforeAfter before={s.planned_km} after={s.actual_km} format={(v) => f.km(v)} />}
        sub={t('replay.kpi.plannedVsActual')}
      />
      <KpiCard
        label={t('replay.kpi.duration')}
        value={<BeforeAfter before={s.planned_duration_min} after={s.actual_duration_min} format={(v) => f.minutes(v)} />}
        sub={t('replay.kpi.plannedVsActual')}
      />
      <KpiCard
        label={t('replay.kpi.onTime')}
        value={f.percent(s.on_time_rate, 1)}
        tone={onTimeTone(s.on_time_rate)}
        sub={t('an.kpi.targetAtLeast', { value: f.percent(ON_TIME_TARGET) })}
      />
      <KpiCard label={t('replay.kpi.sequence')} value={f.percent(s.sequence_adherence, 1)} sub={t('replay.kpi.sequenceSub')} />
      <KpiCard
        label={t('replay.kpi.stops')}
        value={t('replay.kpi.stopsValue', { done: f.number(st.completed), total: f.number(st.stops) })}
        sub={t('replay.kpi.stopsSub', { failed: f.number(st.failed), late: f.number(st.late) })}
      />
      <KpiCard label={t('replay.kpi.gps')} value={f.number(pings)} sub={t('replay.kpi.gpsSub', { count: f.number(events) })} />
    </KpiGrid>
  );
});

function ReplayView({ data, backTo }: { data: ReplayData; backTo: string }) {
  const { t } = useI18n();
  const { depots, timezone } = useDepot();
  const route = data.route;
  // Times render in the route's depot zone (the replay may belong to another depot than the selected one).
  const routeDepot = depots.find((d) => d.id === route.depot_id) ?? null;
  const tz = routeDepot && isValidTimeZone(routeDepot.timezone) ? routeDepot.timezone : timezone;
  const f = useFormat(tz);

  const track = useMemo(() => buildTrack(data.actual.pings), [data.actual.pings]);
  const events = useMemo(() => sortEvents(data.actual.events), [data.actual.events]);
  const visits = useMemo(() => stopVisits(events), [events]);
  const bounds = useMemo(() => timeBounds(track, data.actual.events), [track, data.actual.events]);
  const rows = useMemo(() => joinReplayStops(route.stops, data.actual.stops), [route.stops, data.actual.stops]);
  const stopsById = useMemo(() => new Map(route.stops.map((s) => [s.id, s])), [route.stops]);

  const clock = useReplayClock(bounds ?? NO_BOUNDS);
  const { seek } = clock;
  const time = clock.time;
  const position = bounds ? positionAt(track, time) : null;
  const pingIndex = position?.index ?? -1;
  const travelled = useMemo(() => travelledPath(track, pingIndex), [track, pingIndex]);
  const atStop = !!visitAt(visits, time);
  const currentEvent = bounds ? lastIndexAtOrBefore(events, time) : -1;

  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [flyTarget, setFlyTarget] = useState<LatLng | null>(null);

  /** Select a stop (table or map) and move the clock to its actual arrival. */
  const selectStop = useCallback(
    (stopId: string, fly: boolean) => {
      setSelectedStopId(stopId);
      const stop = stopsById.get(stopId);
      if (fly && stop && isValidLatLng(stop.location)) setFlyTarget(stop.location);
      const arrival = parseTs(rows.find((r) => r.route_stop_id === stopId)?.actual_arrival ?? stop?.actual_arrival);
      if (arrival !== null) seek(arrival);
    },
    [rows, stopsById, seek],
  );
  const onRowSelect = useCallback((row: ReplayStopRow) => selectStop(row.route_stop_id, true), [selectStop]);
  const onMapStop = useCallback((id: string) => selectStop(id, false), [selectStop]);

  return (
    <PageContainer>
      <PageHeader
        breadcrumb={<BackLink to={backTo} />}
        title={t('replay.title')}
        subtitle={t('replay.subtitle', { driver: route.driver_name, plate: route.vehicle_plate, date: f.date(route.date, 'long') })}
        actions={<RouteStatusBadge status={route.status} />}
      />
      <ReplaySummary data={data} tz={tz} pings={track.length} events={events.length} />
      {track.length === 0 && (
        <Notice tone="warning" title={t('replay.noPingsTitle')}>
          {t('replay.noPingsBody')}
        </Notice>
      )}
      {track.length === 1 && <Notice tone="info">{t('replay.singlePing')}</Notice>}
      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card
          padded={false}
          title={t('replay.mapTitle')}
          subtitle={t('replay.mapSubtitle', { planned: data.planned_version, current: route.version })}
        >
          <ReplayMap
            route={route}
            depotLocation={routeDepot?.location ?? null}
            track={track}
            travelled={travelled}
            position={position}
            atStop={atStop}
            selectedStopId={selectedStopId}
            onStopClick={onMapStop}
            flyTarget={flyTarget}
          />
          <div className="border-t border-slate-100 p-3">
            {bounds ? (
              <ReplayPlayer clock={clock} bounds={bounds} tz={tz} />
            ) : (
              <p className="text-xs text-slate-500">{t('replay.noTimeline')}</p>
            )}
          </div>
        </Card>
        <Card title={t('replay.eventsTitle')} subtitle={t('replay.eventsSubtitle')} padded={false}>
          <ReplayEvents events={events} currentIndex={currentEvent} stopsById={stopsById} tz={tz} onSeek={seek} />
        </Card>
      </div>
      <Card title={t('replay.stopsTitle')} subtitle={t('replay.stopsSubtitle')} padded={false}>
        <ReplayStopsTable rows={rows} tz={tz} selectedId={selectedStopId} onSelect={onRowSelect} />
      </Card>
    </PageContainer>
  );
}

/** LG-FR-71 */
export default function ReplayPage() {
  const { t } = useI18n();
  const { routeId } = useParams();
  const location = useLocation();
  const backTo = backTarget(location.state);
  const query = useReplay(routeId);
  const data = query.data;

  if (data) return <ReplayView key={data.route.id} data={data} backTo={backTo} />;

  if (query.isError) {
    const notFound = isApiRequestError(query.error) && query.error.status === 404;
    return (
      <PageContainer>
        <PageHeader breadcrumb={<BackLink to={backTo} />} title={t('replay.title')} />
        <Card>
          {notFound ? (
            <EmptyState
              icon={<SearchXIcon className="size-8" aria-hidden />}
              title={t('replay.notFoundTitle')}
              description={t('replay.notFoundDesc')}
              action={
                <Link to={backTo} className="text-sm font-medium text-blue-700 hover:underline">
                  {t('replay.backToRoutes')}
                </Link>
              }
            />
          ) : (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          )}
        </Card>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader breadcrumb={<BackLink to={backTo} />} title={t('replay.title')} subtitle={t('common.loading')} />
      <Card>
        <SkeletonBlock lines={2} />
      </Card>
      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card padded={false}>
          <Skeleton className="h-[460px] w-full rounded-none" />
        </Card>
        <Card>
          <SkeletonBlock lines={8} />
        </Card>
      </div>
    </PageContainer>
  );
}
