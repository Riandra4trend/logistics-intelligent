// Domain map layers built on <GeoJsonLayers>. Colours always come from src/lib/status.ts
// (vehicles/stops/risk) or from the API (`route.color`), so map, tables and legends agree.
import { useEffect, useMemo } from 'react';
import type { Feature, LineString, MultiPolygon, Point, Polygon } from 'geojson';
import type { LatLng, StopKind, StopStatus, VehicleLive } from '@/api/types';
import { STOP_STATUS_COLORS, VEHICLE_STATUS_COLORS, riskColor, riskLevel } from '@/lib/status';
import { featureCollection, isValidLatLng, routeLineCoords, toLngLat, type LngLat } from '@/lib/geo';
import { GeoJsonLayers, type LayerSpecNoSource } from './GeoJsonLayers';
import { useMap } from './BaseMap';
import { styleHasGlyphs } from './style';

const TEXT_FONT = ['Noto Sans Regular'];

// ---- routes ---------------------------------------------------------------------------------------

export interface RouteLine {
  id: string;
  color: string;
  /** Encoded polyline (precision 5); null → straight segments through `points`. */
  geometry: string | null;
  points?: LatLng[];
  dashed?: boolean;
}

export function RoutesLayer({
  routes,
  selectedId,
  onRouteClick,
  idPrefix = 'routes',
  width = 4,
  dimOthers = true,
}: {
  routes: RouteLine[];
  selectedId?: string | null;
  onRouteClick?: (id: string) => void;
  idPrefix?: string;
  width?: number;
  dimOthers?: boolean;
}) {
  const data = useMemo(() => {
    const features: Feature<LineString>[] = [];
    for (const r of routes) {
      const coords = routeLineCoords(r.geometry, r.points ?? []);
      if (coords.length < 2) continue;
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { id: r.id, color: r.color || '#2563eb', selected: r.id === selectedId, dashed: !!r.dashed },
      });
    }
    return featureCollection(features);
  }, [routes, selectedId]);

  const anySelected = !!selectedId;
  const opacity = dimOthers && anySelected ? ['case', ['get', 'selected'], 0.95, 0.25] : 0.85;
  const layers = useMemo<LayerSpecNoSource[]>(
    () => [
      {
        id: `${idPrefix}-casing`,
        type: 'line',
        filter: ['!', ['get', 'dashed']],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': ['case', ['get', 'selected'], width + 5, width + 2.5], 'line-opacity': opacity },
      } as LayerSpecNoSource,
      {
        id: `${idPrefix}-line`,
        type: 'line',
        filter: ['!', ['get', 'dashed']],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], width + 2, width], 'line-opacity': opacity },
      } as LayerSpecNoSource,
      {
        id: `${idPrefix}-dashed`,
        type: 'line',
        filter: ['get', 'dashed'],
        layout: { 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': width - 1, 'line-dasharray': [2, 1.5], 'line-opacity': opacity },
      } as LayerSpecNoSource,
    ],
    [idPrefix, width, JSON.stringify(opacity)], // eslint-disable-line react-hooks/exhaustive-deps
  );

  return (
    <GeoJsonLayers
      id={idPrefix}
      data={data}
      layers={layers}
      interactiveLayerIds={[`${idPrefix}-line`, `${idPrefix}-dashed`]}
      onFeatureClick={onRouteClick ? (f) => onRouteClick(String(f.properties?.id)) : undefined}
    />
  );
}

// ---- stops ----------------------------------------------------------------------------------------

export interface StopPoint {
  id: string;
  location: LatLng;
  status: StopStatus;
  sla_risk?: number | null;
  sequence?: number | null;
  kind?: StopKind;
  /** Optional route colour for the outline (planning map). */
  routeColor?: string | null;
}

/** Stops coloured by status; pending/en-route stops with an SLA risk get a risk-coloured ring. */
export function StopsLayer({
  stops,
  selectedId,
  onStopClick,
  idPrefix = 'stops',
  showSequence = true,
  radius = 6,
}: {
  stops: StopPoint[];
  selectedId?: string | null;
  onStopClick?: (id: string) => void;
  idPrefix?: string;
  showSequence?: boolean;
  radius?: number;
}) {
  const map = useMap();
  const glyphs = styleHasGlyphs(map);
  const data = useMemo(() => {
    const features: Feature<Point>[] = [];
    for (const s of stops) {
      if (!isValidLatLng(s.location)) continue;
      const open = s.status === 'pending' || s.status === 'en_route';
      const level = riskLevel(s.sla_risk);
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: toLngLat(s.location) },
        properties: {
          id: s.id,
          color: STOP_STATUS_COLORS[s.status] ?? '#94a3b8',
          ring: open && level !== null,
          ringColor: riskColor(s.sla_risk),
          outline: s.routeColor ?? '#ffffff',
          seq: s.sequence ?? '',
          selected: s.id === selectedId,
          isBreak: s.kind === 'break' || s.kind === 'depot_reload',
        },
      });
    }
    return featureCollection(features);
  }, [stops, selectedId]);

  const layers = useMemo<LayerSpecNoSource[]>(() => {
    const base: LayerSpecNoSource[] = [
      {
        id: `${idPrefix}-ring`,
        type: 'circle',
        filter: ['get', 'ring'],
        paint: {
          'circle-radius': radius + 4,
          'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': ['get', 'ringColor'],
          'circle-stroke-width': 2.5,
        },
      } as LayerSpecNoSource,
      {
        id: `${idPrefix}-circle`,
        type: 'circle',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], radius + 2, radius],
          'circle-color': ['get', 'color'],
          'circle-stroke-color': ['case', ['get', 'selected'], '#0f172a', ['get', 'outline']],
          'circle-stroke-width': ['case', ['get', 'selected'], 2.5, 1.5],
        },
      } as LayerSpecNoSource,
    ];
    if (showSequence && glyphs) {
      base.push({
        id: `${idPrefix}-seq`,
        type: 'symbol',
        minzoom: 12.5,
        layout: {
          'text-field': ['to-string', ['get', 'seq']],
          'text-font': TEXT_FONT,
          'text-size': 10,
          'text-offset': [0, -1.35],
          'text-allow-overlap': false,
        },
        paint: { 'text-color': '#0f172a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      } as LayerSpecNoSource);
    }
    return base;
  }, [idPrefix, radius, showSequence, glyphs]);

  return (
    <GeoJsonLayers
      id={idPrefix}
      data={data}
      layers={layers}
      interactiveLayerIds={[`${idPrefix}-circle`]}
      onFeatureClick={onStopClick ? (f) => onStopClick(String(f.properties?.id)) : undefined}
    />
  );
}

// ---- vehicles -------------------------------------------------------------------------------------

const ARROW_IMAGE = 'lg-heading-arrow';

/** Adds a white navigation-arrow image (drawn on a canvas) used for vehicle headings. */
function useArrowImage() {
  const map = useMap();
  useEffect(() => {
    if (map.hasImage(ARROW_IMAGE)) return;
    const size = 32;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(16, 5);
    ctx.lineTo(25, 26);
    ctx.lineTo(16, 21);
    ctx.lineTo(7, 26);
    ctx.closePath();
    ctx.fill();
    const img = ctx.getImageData(0, 0, size, size);
    try {
      map.addImage(ARROW_IMAGE, { width: size, height: size, data: new Uint8Array(img.data.buffer) }, { pixelRatio: 2 });
    } catch {
      // already added by another layer instance
    }
  }, [map]);
}

export function VehiclesLayer({
  vehicles,
  selectedId,
  onVehicleClick,
  idPrefix = 'vehicles',
  showLabels = true,
}: {
  vehicles: VehicleLive[];
  selectedId?: string | null;
  onVehicleClick?: (vehicleId: string) => void;
  idPrefix?: string;
  showLabels?: boolean;
}) {
  const map = useMap();
  const glyphs = styleHasGlyphs(map);
  useArrowImage();
  const data = useMemo(() => {
    const features: Feature<Point>[] = [];
    for (const v of vehicles) {
      if (!isValidLatLng(v.location)) continue;
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: toLngLat(v.location) },
        properties: {
          id: v.vehicle_id,
          color: VEHICLE_STATUS_COLORS[v.status] ?? '#6b7280',
          heading: v.heading ?? 0,
          hasHeading: v.heading !== null && v.heading !== undefined && v.status !== 'offline',
          plate: v.plate_number,
          selected: v.vehicle_id === selectedId,
        },
      });
    }
    return featureCollection(features);
  }, [vehicles, selectedId]);

  const layers = useMemo<LayerSpecNoSource[]>(() => {
    const out: LayerSpecNoSource[] = [
      {
        id: `${idPrefix}-halo`,
        type: 'circle',
        filter: ['get', 'selected'],
        paint: { 'circle-radius': 18, 'circle-color': ['get', 'color'], 'circle-opacity': 0.22 },
      } as LayerSpecNoSource,
      {
        id: `${idPrefix}-body`,
        type: 'circle',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 11, 9],
          'circle-color': ['get', 'color'],
          'circle-stroke-color': ['case', ['get', 'selected'], '#0f172a', '#ffffff'],
          'circle-stroke-width': 2,
        },
      } as LayerSpecNoSource,
      {
        id: `${idPrefix}-arrow`,
        type: 'symbol',
        filter: ['get', 'hasHeading'],
        layout: {
          'icon-image': ARROW_IMAGE,
          'icon-size': 0.9,
          'icon-rotate': ['get', 'heading'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      } as LayerSpecNoSource,
    ];
    if (showLabels && glyphs) {
      out.push({
        id: `${idPrefix}-label`,
        type: 'symbol',
        minzoom: 12,
        layout: {
          'text-field': ['get', 'plate'],
          'text-font': TEXT_FONT,
          'text-size': 10,
          'text-offset': [0, 1.6],
          'text-anchor': 'top',
          'text-allow-overlap': false,
        },
        paint: { 'text-color': '#0f172a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      } as LayerSpecNoSource);
    }
    return out;
  }, [idPrefix, showLabels, glyphs]);

  return (
    <GeoJsonLayers
      id={idPrefix}
      data={data}
      layers={layers}
      interactiveLayerIds={[`${idPrefix}-body`, `${idPrefix}-arrow`]}
      onFeatureClick={onVehicleClick ? (f) => onVehicleClick(String(f.properties?.id)) : undefined}
    />
  );
}

// ---- polygons (restriction zones, isochrones, coverage) -------------------------------------------

export interface PolygonShape {
  id: string;
  geometry: Polygon | MultiPolygon;
  color: string;
  fillOpacity?: number;
  /** Draw outline dashed (e.g. inactive zones). */
  dashed?: boolean;
}

export function PolygonsLayer({
  polygons,
  selectedId,
  onPolygonClick,
  idPrefix = 'polygons',
  beforeId,
}: {
  polygons: PolygonShape[];
  selectedId?: string | null;
  onPolygonClick?: (id: string) => void;
  idPrefix?: string;
  beforeId?: string;
}) {
  const data = useMemo(
    () =>
      featureCollection(
        polygons.map(
          (p): Feature<Polygon | MultiPolygon> => ({
            type: 'Feature',
            geometry: p.geometry,
            properties: { id: p.id, color: p.color, opacity: p.fillOpacity ?? 0.2, dashed: !!p.dashed, selected: p.id === selectedId },
          }),
        ),
      ),
    [polygons, selectedId],
  );
  const layers = useMemo<LayerSpecNoSource[]>(
    () => [
      {
        id: `${idPrefix}-fill`,
        type: 'fill',
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['get', 'selected'], 0.4, ['get', 'opacity']] },
      } as LayerSpecNoSource,
      {
        id: `${idPrefix}-line`,
        type: 'line',
        filter: ['!', ['get', 'dashed']],
        paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 3, 1.5] },
      } as LayerSpecNoSource,
      {
        id: `${idPrefix}-line-dashed`,
        type: 'line',
        filter: ['get', 'dashed'],
        paint: { 'line-color': ['get', 'color'], 'line-width': 1.5, 'line-dasharray': [2, 2] },
      } as LayerSpecNoSource,
    ],
    [idPrefix],
  );
  return (
    <GeoJsonLayers
      id={idPrefix}
      data={data}
      layers={layers}
      beforeId={beforeId}
      interactiveLayerIds={[`${idPrefix}-fill`]}
      onFeatureClick={onPolygonClick ? (f) => onPolygonClick(String(f.properties?.id)) : undefined}
    />
  );
}

// ---- generic points (sites, depots, pins, QC orders) ----------------------------------------------

export interface MapPoint {
  id: string;
  location: LatLng;
  color: string;
  radius?: number;
  label?: string;
  /** Square-ish marker for facilities (drawn as a bigger circle with dark stroke). */
  emphasis?: boolean;
}

export function PointsLayer({
  points,
  selectedId,
  onPointClick,
  idPrefix = 'points',
  showLabels = true,
}: {
  points: MapPoint[];
  selectedId?: string | null;
  onPointClick?: (id: string) => void;
  idPrefix?: string;
  showLabels?: boolean;
}) {
  const map = useMap();
  const glyphs = styleHasGlyphs(map);
  const data = useMemo(() => {
    const features: Feature<Point>[] = [];
    for (const p of points) {
      if (!isValidLatLng(p.location)) continue;
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: toLngLat(p.location) },
        properties: {
          id: p.id,
          color: p.color,
          radius: p.radius ?? (p.emphasis ? 8 : 6),
          label: p.label ?? '',
          emphasis: !!p.emphasis,
          selected: p.id === selectedId,
        },
      });
    }
    return featureCollection(features);
  }, [points, selectedId]);
  const layers = useMemo<LayerSpecNoSource[]>(() => {
    const out: LayerSpecNoSource[] = [
      {
        id: `${idPrefix}-circle`,
        type: 'circle',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], ['+', ['get', 'radius'], 3], ['get', 'radius']],
          'circle-color': ['get', 'color'],
          'circle-stroke-color': ['case', ['any', ['get', 'selected'], ['get', 'emphasis']], '#0f172a', '#ffffff'],
          'circle-stroke-width': ['case', ['get', 'selected'], 3, 2],
        },
      } as LayerSpecNoSource,
    ];
    if (showLabels && glyphs) {
      out.push({
        id: `${idPrefix}-label`,
        type: 'symbol',
        minzoom: 10,
        layout: {
          'text-field': ['get', 'label'],
          'text-font': TEXT_FONT,
          'text-size': 11,
          'text-offset': [0, 1.3],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: { 'text-color': '#0f172a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      } as LayerSpecNoSource);
    }
    return out;
  }, [idPrefix, showLabels, glyphs]);
  return (
    <GeoJsonLayers
      id={idPrefix}
      data={data}
      layers={layers}
      interactiveLayerIds={[`${idPrefix}-circle`]}
      onFeatureClick={onPointClick ? (f) => onPointClick(String(f.properties?.id)) : undefined}
    />
  );
}

// ---- plain polyline (GPS traces, draft polygons) ---------------------------------------------------

export function TraceLayer({
  coordinates,
  color = '#0f172a',
  width = 3,
  dashed = false,
  opacity = 0.9,
  idPrefix = 'trace',
}: {
  coordinates: LngLat[];
  color?: string;
  width?: number;
  dashed?: boolean;
  opacity?: number;
  idPrefix?: string;
}) {
  const data = useMemo(
    () =>
      featureCollection<LineString>(
        coordinates.length >= 2 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: {} }] : [],
      ),
    [coordinates],
  );
  const layers = useMemo<LayerSpecNoSource[]>(
    () => [
      {
        id: `${idPrefix}-line`,
        type: 'line',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': color,
          'line-width': width,
          'line-opacity': opacity,
          ...(dashed ? { 'line-dasharray': [1.5, 1.5] } : {}),
        },
      } as LayerSpecNoSource,
    ],
    [idPrefix, color, width, dashed, opacity],
  );
  return <GeoJsonLayers id={idPrefix} data={data} layers={layers} />;
}
