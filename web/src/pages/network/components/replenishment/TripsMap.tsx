// Map of the truck trips of a replenishment plan: one colour per trip (same as the table and the
// dock schedule), source sites as dark points. Selecting a trip zooms to it and hides other stops.
import { useMemo } from 'react';
import type { ID, Site, TruckTrip } from '@/api/types';
import {
  BaseMap,
  FitBounds,
  MapLegend,
  MapOverlay,
  PointsLayer,
  RoutesLayer,
  type LegendItem,
  type MapPoint,
  type RouteLine,
} from '@/components/map';
import { useI18n } from '@/i18n/I18nProvider';
import { boundsOfCoords, boundsOfPoints, routeLineCoords } from '@/lib/geo';
import { orderedStops, tripPoints } from './tripModel';

const SOURCE_COLOR = '#0f172a';
const LEGEND_MAX_TRIPS = 8;

export function TripsMap({
  planId,
  trips,
  colors,
  sitesById,
  selectedId,
  onSelect,
}: {
  planId: ID;
  trips: TruckTrip[];
  colors: ReadonlyMap<ID, string>;
  sitesById: ReadonlyMap<ID, Site>;
  selectedId: ID | null;
  onSelect: (tripId: ID | null) => void;
}) {
  const { t } = useI18n();
  const selected = trips.find((tr) => tr.id === selectedId) ?? null;

  const routes = useMemo<RouteLine[]>(
    () =>
      trips.map((trip) => ({
        id: trip.id,
        color: colors.get(trip.id) ?? '#2563eb',
        geometry: trip.geometry,
        points: tripPoints(trip, sitesById.get(trip.source_site_id)?.location),
      })),
    [trips, colors, sitesById],
  );

  const stopPoints = useMemo<MapPoint[]>(() => {
    const shown = selected ? [selected] : trips;
    return shown.flatMap((trip) =>
      orderedStops(trip).map((s) => ({
        id: `${trip.id}|${s.sequence}`,
        location: s.location,
        color: colors.get(trip.id) ?? '#2563eb',
        radius: selected ? 7 : 5,
        label: selected ? `${s.sequence}. ${s.site_code}` : s.site_code,
      })),
    );
  }, [trips, selected, colors]);

  const sourcePoints = useMemo<MapPoint[]>(() => {
    const ids = [...new Set(trips.map((tr) => tr.source_site_id))];
    const out: MapPoint[] = [];
    for (const id of ids) {
      const s = sitesById.get(id);
      if (s) out.push({ id, location: s.location, color: SOURCE_COLOR, radius: 8, label: s.code, emphasis: true });
    }
    return out;
  }, [trips, sitesById]);

  const bounds = useMemo(() => {
    if (selected) {
      const route = routes.find((r) => r.id === selected.id);
      const coords = route ? routeLineCoords(route.geometry, route.points ?? []) : [];
      return boundsOfCoords(coords) ?? boundsOfPoints(tripPoints(selected, sitesById.get(selected.source_site_id)?.location));
    }
    return boundsOfPoints([...trips.flatMap((tr) => tr.stops.map((s) => s.location)), ...sourcePoints.map((p) => p.location)]);
  }, [selected, routes, trips, sourcePoints, sitesById]);

  const legendItems = useMemo<LegendItem[]>(() => {
    const items: LegendItem[] = trips.slice(0, LEGEND_MAX_TRIPS).map((trip) => ({
      label: t('net.repl.legendTrip', { plate: trip.vehicle_plate, no: trip.trip_no }),
      color: colors.get(trip.id) ?? '#2563eb',
      shape: 'line',
    }));
    if (trips.length > LEGEND_MAX_TRIPS) {
      items.push({ label: t('net.repl.legendMoreTrips', { count: trips.length - LEGEND_MAX_TRIPS }), color: '#94a3b8', shape: 'line' });
    }
    return items;
  }, [trips, colors, t]);

  return (
    <div className="relative h-full min-h-[360px]">
      <BaseMap ariaLabel={t('net.repl.mapAria')} onClick={() => onSelect(null)}>
        <RoutesLayer idPrefix="repl-routes" routes={routes} selectedId={selectedId} onRouteClick={(id) => onSelect(id)} />
        <PointsLayer idPrefix="repl-stops" points={stopPoints} onPointClick={(id) => onSelect(id.slice(0, id.indexOf('|')))} />
        <PointsLayer idPrefix="repl-sources" points={sourcePoints} />
        <FitBounds bounds={bounds} fitKey={`${planId}|${selectedId ?? 'all'}`} />
      </BaseMap>
      {trips.length > 0 && (
        <MapOverlay position="bottom-right" className="max-h-[calc(100%-4rem)] overflow-y-auto">
          <MapLegend
            groups={[
              { title: t('net.repl.legendTrips'), items: legendItems },
              {
                items: [
                  { label: t('net.repl.legendSource'), color: SOURCE_COLOR, shape: 'dot' },
                  { label: t('net.repl.legendStop'), color: '#64748b', shape: 'ring', fill: '#ffffff' },
                ],
              },
            ]}
          />
        </MapOverlay>
      )}
    </div>
  );
}
