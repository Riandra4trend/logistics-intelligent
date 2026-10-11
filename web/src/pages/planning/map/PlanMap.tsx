// Map preview of the board (split view): route lines in the API route colour, stops with their route
// colour as outline and sequence labels, the depot. Clicking a route / stop selects it on the board
// (the board itself is the keyboard-accessible alternative).
import { useMemo } from 'react';
import type { Depot, Route } from '@/api/types';
import { BaseMap, FitBounds, MapLegend, MapOverlay, PointsLayer, RoutesLayer, StopsLayer, type RouteLine, type StopPoint } from '@/components/map';
import type { LegendItem } from '@/components/map';
import { boundsOfPoints } from '@/lib/geo';
import { RISK_COLORS, STOP_STATUS_COLORS } from '@/lib/status';
import { useI18n } from '@/i18n/I18nProvider';
import type { BoardMode } from '../logic/stops';

/** Neutral facility marker (not a status colour). */
const DEPOT_MARKER_COLOR = '#0f172a';

export interface PlanMapProps {
  routes: Route[];
  depot: Depot | null;
  mode: BoardMode;
  selectedRouteId: string | null;
  selectedStopId: string | null;
  onSelectRoute: (routeId: string) => void;
  onSelectStop: (stopId: string, routeId: string) => void;
  /** Re-fit the viewport only when this changes (plan id / live board key). */
  fitKey: string;
}

export function PlanMap({ routes, depot, mode, selectedRouteId, selectedStopId, onSelectRoute, onSelectStop, fitKey }: PlanMapProps) {
  const { t } = useI18n();

  const lines = useMemo<RouteLine[]>(
    () =>
      routes.map((r) => ({
        id: r.id,
        color: r.color,
        geometry: r.geometry,
        points: [...(depot ? [depot.location] : []), ...r.stops.map((s) => s.location)],
      })),
    [routes, depot],
  );

  const stops = useMemo<StopPoint[]>(
    () =>
      routes.flatMap((r) =>
        r.stops.map((s) => ({
          id: s.id,
          location: s.location,
          status: s.status,
          sla_risk: s.sla_risk,
          sequence: s.sequence,
          kind: s.kind,
          routeColor: r.color,
        })),
      ),
    [routes],
  );

  const routeOfStop = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of routes) for (const s of r.stops) map.set(s.id, r.id);
    return map;
  }, [routes]);

  const bounds = useMemo(
    () => boundsOfPoints([...(depot ? [depot.location] : []), ...routes.flatMap((r) => r.stops.map((s) => s.location))]),
    [routes, depot],
  );
  const selectedRoute = routes.find((r) => r.id === selectedRouteId) ?? null;
  const selectedBounds = useMemo(() => (selectedRoute ? boundsOfPoints(selectedRoute.stops.map((s) => s.location)) : null), [selectedRoute]);
  // Fit the selected route, or everything when the selection is cleared; never on data refreshes.
  const fitTarget = selectedBounds ?? bounds;
  const fitTargetKey = `${fitKey}|${selectedRoute ? selectedRoute.id : '*'}`;

  const depotPoints = useMemo(
    () => (depot ? [{ id: depot.id, location: depot.location, color: DEPOT_MARKER_COLOR, emphasis: true, label: depot.code }] : []),
    [depot],
  );

  const legendItems: LegendItem[] =
    mode === 'live'
      ? [
          { label: t('enum.stopStatus.pending'), color: STOP_STATUS_COLORS.pending },
          { label: t('enum.stopStatus.en_route'), color: STOP_STATUS_COLORS.en_route },
          { label: t('enum.stopStatus.completed'), color: STOP_STATUS_COLORS.completed },
          { label: t('enum.stopStatus.failed'), color: STOP_STATUS_COLORS.failed },
          { label: t('plan.map.riskRing'), color: RISK_COLORS.high, shape: 'ring', fill: STOP_STATUS_COLORS.pending },
          { label: t('plan.map.depot'), color: DEPOT_MARKER_COLOR, shape: 'square' },
        ]
      : [
          { label: t('plan.map.stop'), color: STOP_STATUS_COLORS.pending },
          { label: t('plan.map.routeLine'), color: '#64748b', shape: 'line' },
          { label: t('plan.map.depot'), color: DEPOT_MARKER_COLOR, shape: 'square' },
        ];

  return (
    <BaseMap center={depot?.location ?? null} ariaLabel={t('plan.map.ariaLabel')} className="h-full">
      <RoutesLayer idPrefix="plan-routes" routes={lines} selectedId={selectedRouteId} onRouteClick={onSelectRoute} />
      <StopsLayer
        idPrefix="plan-stops"
        stops={stops}
        selectedId={selectedStopId}
        onStopClick={(id) => {
          const routeId = routeOfStop.get(id);
          if (routeId) onSelectStop(id, routeId);
        }}
      />
      <PointsLayer idPrefix="plan-depot" points={depotPoints} />
      <FitBounds bounds={fitTarget} fitKey={fitTargetKey} />
      <MapOverlay position="bottom-left">
        <MapLegend groups={[{ items: legendItems }]} />
      </MapOverlay>
    </BaseMap>
  );
}
