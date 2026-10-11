// Plan vs actual map: planned polyline + planned stops (route colour / stop status), the full GPS trace
// (faint, dashed), the part driven so far (solid) and the animated vehicle with its heading.
import { useMemo } from 'react';
import {
  BaseMap,
  FitBounds,
  FlyTo,
  MapLegend,
  MapOverlay,
  RoutesLayer,
  StopsLayer,
  TraceLayer,
  VehiclesLayer,
  type LegendItem,
  type RouteLine,
  type StopPoint,
} from '@/components/map';
import type { LatLng, Route, StopStatus, VehicleLive } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { boundsOfCoords, isValidLatLng, routeLineCoords, toLngLat, type LngLat } from '@/lib/geo';
import { STOP_STATUS_COLORS, VEHICLE_STATUS_COLORS } from '@/lib/status';
import type { ReplayPosition, TrackPoint } from './replayMath';

/** Neutral ink for the actual GPS trace (route colours are used by the planned line). */
export const TRACE_COLOR = '#0f172a';

const NO_VEHICLES: VehicleLive[] = [];

export function ReplayMap({
  route,
  depotLocation,
  track,
  travelled,
  position,
  atStop,
  selectedStopId,
  onStopClick,
  flyTarget,
}: {
  route: Route;
  depotLocation: LatLng | null;
  track: readonly TrackPoint[];
  travelled: LngLat[];
  position: ReplayPosition | null;
  atStop: boolean;
  selectedStopId: string | null;
  onStopClick: (stopId: string) => void;
  flyTarget: LatLng | null;
}) {
  const { t, tOr } = useI18n();
  const stops = useMemo(() => [...route.stops].sort((a, b) => a.sequence - b.sequence), [route]);

  const plannedLine = useMemo<RouteLine[]>(() => {
    const pts = stops.map((s) => s.location).filter(isValidLatLng);
    const withDepot = depotLocation && isValidLatLng(depotLocation) ? [depotLocation, ...pts, depotLocation] : pts;
    return [{ id: route.id, color: route.color, geometry: route.geometry, points: withDepot }];
  }, [route, stops, depotLocation]);

  // Historical replay: no live SLA-risk rings, only the final stop status.
  const stopPoints = useMemo<StopPoint[]>(
    () =>
      stops
        .filter((s) => isValidLatLng(s.location))
        .map((s) => ({ id: s.id, location: s.location, status: s.status, sla_risk: null, sequence: s.sequence, kind: s.kind, routeColor: route.color })),
    [stops, route.color],
  );

  const fullTrace = useMemo<LngLat[]>(() => track.map((p): LngLat => [p.lng, p.lat]), [track]);

  const bounds = useMemo(() => {
    const coords: LngLat[] = [...routeLineCoords(route.geometry, []), ...fullTrace, ...stopPoints.map((s) => toLngLat(s.location))];
    return boundsOfCoords(coords);
  }, [route.geometry, fullTrace, stopPoints]);

  const vehicles = useMemo<VehicleLive[]>(() => {
    if (!position) return NO_VEHICLES;
    return [
      {
        vehicle_id: route.vehicle_id,
        plate_number: route.vehicle_plate,
        vehicle_type: route.vehicle_type,
        driver_id: route.driver_id,
        driver_name: route.driver_name,
        route_id: route.id,
        route_color: route.color,
        status: atStop ? 'at_stop' : 'en_route',
        location: { lat: position.lat, lng: position.lng },
        heading: position.heading,
        speed_kmh: position.speedKmh,
        battery_pct: null,
        last_ping_at: null,
        next_stop_id: null,
        next_stop_eta: null,
        stops_done: route.stats.completed,
        stops_total: route.stats.stops,
        load_utilization: route.load.utilization,
      },
    ];
  }, [position, atStop, route]);

  const statuses = useMemo(() => [...new Set(stopPoints.map((s) => s.status))] as StopStatus[], [stopPoints]);
  const legend: { title?: string; items: LegendItem[] }[] = [
    {
      items: [
        { label: t('replay.legend.planned'), color: route.color, shape: 'line' },
        { label: t('replay.legend.actual'), color: TRACE_COLOR, shape: 'line' },
        { label: t('replay.legend.vehicle'), color: VEHICLE_STATUS_COLORS.en_route },
        { label: t('replay.legend.atStop'), color: VEHICLE_STATUS_COLORS.at_stop },
      ],
    },
    ...(statuses.length > 0
      ? [{ title: t('replay.legend.stops'), items: statuses.map((s) => ({ label: tOr(`enum.stopStatus.${s}`, s), color: STOP_STATUS_COLORS[s] ?? '#94a3b8' })) }]
      : []),
  ];

  return (
    <div className="relative h-[460px]">
      <BaseMap
        center={depotLocation}
        zoom={12}
        initialBounds={bounds}
        ariaLabel={t('replay.mapAria', { driver: route.driver_name, plate: route.vehicle_plate })}
      >
        <RoutesLayer idPrefix="rp-planned" routes={plannedLine} dimOthers={false} />
        <TraceLayer idPrefix="rp-trace-all" coordinates={fullTrace} color={TRACE_COLOR} width={2} dashed opacity={0.45} />
        <TraceLayer idPrefix="rp-trace-done" coordinates={travelled} color={TRACE_COLOR} width={3.5} opacity={0.9} />
        <StopsLayer idPrefix="rp-stops" stops={stopPoints} selectedId={selectedStopId} onStopClick={onStopClick} />
        <VehiclesLayer idPrefix="rp-vehicle" vehicles={vehicles} showLabels={false} />
        <FitBounds bounds={bounds} fitKey={route.id} />
        <FlyTo target={flyTarget} />
      </BaseMap>
      <MapOverlay position="top-left">
        <MapLegend groups={legend} />
      </MapOverlay>
    </div>
  );
}
