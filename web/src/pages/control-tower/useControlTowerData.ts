// Queries + derived indices shared by the map, the right rail and the detail panels.
import { useMemo, useRef } from 'react';
import { useKpis, useLiveVehicles } from '@/api/hooks/monitor';
import { useRoutes } from '@/api/hooks/planning';
import type { LatLng, Route, RouteStop, VehicleLive } from '@/api/types';
import { useDepot } from '@/context/DepotContext';
import { isValidLatLng } from '@/lib/geo';
import { isLiveRoute, mergeVehicle } from './ctUtils';

export type Selection = { kind: 'vehicle'; id: string } | { kind: 'stop'; id: string };

export interface StopRef {
  stop: RouteStop;
  route: Route;
}

/** Live vehicles with partial frames merged over the last complete record (see mergeVehicle). */
function useMergedVehicles(list: VehicleLive[] | undefined): VehicleLive[] | undefined {
  const last = useRef(new Map<string, VehicleLive>());
  return useMemo(() => {
    if (!list) return undefined;
    const prev = last.current;
    const merged = list.map((v) => mergeVehicle(prev.get(v.vehicle_id), v));
    last.current = new Map(merged.map((v) => [v.vehicle_id, v]));
    return merged;
  }, [list]);
}

export function useControlTowerData() {
  const { depotId, date } = useDepot();
  const depot = depotId ?? undefined;
  const vehiclesQuery = useLiveVehicles(depot);
  const routesQuery = useRoutes({ depot_id: depot, date, include_stops: true });
  const kpisQuery = useKpis(depot, date);

  const vehicles = useMergedVehicles(vehiclesQuery.data);

  const liveRoutes = useMemo(() => (routesQuery.data ?? []).filter(isLiveRoute), [routesQuery.data]);

  const routeIndex = useMemo(() => {
    const routeById = new Map<string, Route>();
    const stopById = new Map<string, StopRef>();
    for (const route of liveRoutes) {
      routeById.set(route.id, route);
      for (const stop of route.stops ?? []) stopById.set(stop.id, { stop, route });
    }
    return { routeById, stopById };
  }, [liveRoutes]);

  const vehicleIndex = useMemo(() => {
    const byId = new Map<string, VehicleLive>();
    const byRoute = new Map<string, VehicleLive>();
    const byDriver = new Map<string, VehicleLive>();
    for (const v of vehicles ?? []) {
      byId.set(v.vehicle_id, v);
      if (v.route_id) byRoute.set(v.route_id, v);
      if (v.driver_id) byDriver.set(v.driver_id, v);
    }
    return { byId, byRoute, byDriver };
  }, [vehicles]);

  /** Current map position of a selection (vehicle GPS position or stop location). */
  const locate = (sel: Selection | null): LatLng | null => {
    if (!sel) return null;
    const loc = sel.kind === 'vehicle' ? vehicleIndex.byId.get(sel.id)?.location : routeIndex.stopById.get(sel.id)?.stop.location;
    return isValidLatLng(loc) ? loc : null;
  };

  return {
    vehiclesQuery,
    routesQuery,
    kpisQuery,
    vehicles,
    liveRoutes,
    ...routeIndex,
    vehicleById: vehicleIndex.byId,
    vehicleByRoute: vehicleIndex.byRoute,
    vehicleByDriver: vehicleIndex.byDriver,
    locate,
  };
}

export type ControlTowerData = ReturnType<typeof useControlTowerData>;
