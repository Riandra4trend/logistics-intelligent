// Live map (LG-FR-60): route lines in route colours, stops by status with SLA-risk ring, vehicles by
// status with heading arrows. Fits once per depot+date (never on live updates).
import { useMemo, useState } from 'react';
import { BaseMap, FitBounds, FlyTo, RoutesLayer, StopsLayer, VehiclesLayer, type RouteLine, type StopPoint } from '@/components/map';
import { DEFAULT_MIN_RISK } from '@/api/hooks/eta';
import type { LatLng, VehicleLive } from '@/api/types';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { boundsOfPoints, isValidLatLng } from '@/lib/geo';
import { useLocalStorageState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { countByStatus, hasLocation, isAtRiskStop, mappableStops } from './ctUtils';
import type { MapFilters } from './filters';
import { LegendToggle, MapFilterCard, MapStatusBanners } from './MapOverlays';
import type { ControlTowerData, Selection } from './useControlTowerData';

const NO_ROUTES: RouteLine[] = [];
const NO_STOPS: StopPoint[] = [];

export interface FlyRequest {
  target: LatLng;
  nonce: number;
}

export function LiveMap({
  data,
  filters,
  onFiltersChange,
  visibleVehicles,
  selection,
  onSelect,
  flyRequest,
}: {
  data: ControlTowerData;
  filters: MapFilters;
  onFiltersChange: (next: MapFilters) => void;
  visibleVehicles: VehicleLive[];
  selection: Selection | null;
  onSelect: (sel: Selection | null) => void;
  flyRequest: FlyRequest | null;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const { depot, depotId, date, isToday } = useDepot();
  const { liveRoutes, vehicles, routesQuery, vehiclesQuery, vehicleById, stopById } = data;
  const [fitNonce, setFitNonce] = useState(0);
  const [filtersCollapsed, setFiltersCollapsed] = useLocalStorageState('lg.ct.filtersCollapsed', false);
  const [legendOpen, setLegendOpen] = useLocalStorageState('lg.ct.legendOpen', false);

  const routeLines = useMemo<RouteLine[]>(
    () =>
      liveRoutes.map((r) => ({
        id: r.id,
        color: r.color,
        geometry: r.geometry,
        points: mappableStops(r).map((s) => s.location),
      })),
    [liveRoutes],
  );

  const stopPoints = useMemo<StopPoint[]>(
    () =>
      liveRoutes.flatMap((r) =>
        mappableStops(r).map((s) => ({
          id: s.id,
          location: s.location,
          status: s.status,
          sla_risk: s.sla_risk,
          sequence: s.sequence,
          kind: s.kind,
          routeColor: r.color,
        })),
      ),
    [liveRoutes],
  );

  const atRiskStops = useMemo(() => stopPoints.filter((s) => isAtRiskStop(s, DEFAULT_MIN_RISK)), [stopPoints]);
  const shownStops = !filters.showStops ? NO_STOPS : filters.onlyAtRisk ? atRiskStops : stopPoints;
  const shownRoutes = filters.showRoutes ? routeLines : NO_ROUTES;

  const counts = useMemo(
    () => ({
      byStatus: countByStatus(vehicles ?? []),
      routes: routeLines.length,
      stops: stopPoints.length,
      atRiskStops: atRiskStops.length,
      withoutLocation: (vehicles ?? []).filter((v) => !hasLocation(v)).length,
    }),
    [vehicles, routeLines.length, stopPoints.length, atRiskStops.length],
  );

  // Fit once both snapshots have settled, so the first fit covers routes AND vehicles.
  const settled = !routesQuery.isPending && !vehiclesQuery.isPending;
  const bounds = useMemo(() => {
    if (!settled) return null;
    const pts: (LatLng | null | undefined)[] = stopPoints.map((s) => s.location);
    // Positions are "now": only include them when the routes are for today.
    if (isToday) for (const v of vehicles ?? []) pts.push(v.location);
    if (pts.some(isValidLatLng) && depot) pts.push(depot.location);
    return boundsOfPoints(pts);
  }, [settled, stopPoints, vehicles, isToday, depot]);

  const selectedVehicleId = selection?.kind === 'vehicle' ? selection.id : null;
  const selectedStopId = selection?.kind === 'stop' ? selection.id : null;
  const selectedRouteId =
    selection?.kind === 'vehicle'
      ? (vehicleById.get(selection.id)?.route_id ?? null)
      : selection?.kind === 'stop'
        ? (stopById.get(selection.id)?.route.id ?? null)
        : null;

  const draftRoutes = (routesQuery.data ?? []).filter((r) => r.status === 'draft').length;

  return (
    <div className="relative h-full min-h-0">
      <BaseMap
        key={depotId ?? 'none'}
        center={depot?.location ?? null}
        zoom={12}
        ariaLabel={t('ct.map.aria')}
        onClick={() => onSelect(null)}
      >
        {/* Layers stay mounted (empty data when hidden) so their stacking order never changes. */}
        <RoutesLayer idPrefix="ct-routes" routes={shownRoutes} selectedId={selectedRouteId} />
        <StopsLayer
          idPrefix="ct-stops"
          stops={shownStops}
          selectedId={selectedStopId}
          onStopClick={(id) => onSelect({ kind: 'stop', id })}
        />
        <VehiclesLayer
          idPrefix="ct-vehicles"
          vehicles={visibleVehicles}
          selectedId={selectedVehicleId}
          onVehicleClick={(id) => onSelect({ kind: 'vehicle', id })}
        />
        <FitBounds bounds={bounds} fitKey={`${depotId ?? ''}|${date}|${fitNonce}`} />
        {flyRequest && <FlyTo key={flyRequest.nonce} target={flyRequest.target} />}
      </BaseMap>

      <div className="pointer-events-none absolute top-2 left-2 z-10 flex max-h-[calc(100%-3.5rem)] w-60 flex-col gap-2 overflow-y-auto">
        <MapFilterCard
          filters={filters}
          onChange={onFiltersChange}
          counts={counts}
          minRiskLabel={f.percent(DEFAULT_MIN_RISK)}
          onFit={() => setFitNonce((n) => n + 1)}
          collapsed={filtersCollapsed}
          onToggleCollapsed={() => setFiltersCollapsed((c) => !c)}
        />
        <LegendToggle open={legendOpen} onOpenChange={setLegendOpen} />
      </div>

      <MapStatusBanners
        loading={routesQuery.isFetching && routesQuery.isPending}
        routesError={routesQuery.isError && !routesQuery.data}
        vehiclesError={vehiclesQuery.isError && !vehiclesQuery.data}
        onRetryRoutes={() => void routesQuery.refetch()}
        onRetryVehicles={() => void vehiclesQuery.refetch()}
        noRoutes={routesQuery.isSuccess && liveRoutes.length === 0}
        draftRoutes={draftRoutes}
        dateLabel={f.date(date)}
      />
    </div>
  );
}
