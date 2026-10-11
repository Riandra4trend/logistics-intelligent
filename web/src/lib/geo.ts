// GeoJSON helpers. The API uses {lat, lng}; GeoJSON / MapLibre use [lng, lat].
import type { Feature, FeatureCollection, Geometry, LineString, Point, Polygon, MultiPolygon } from 'geojson';
import type { LatLng } from '@/api/types';
import { decodePolylineLngLat } from './polyline';

/** Default map centre: Bandung. */
export const DEFAULT_CENTER: LatLng = { lat: -6.9175, lng: 107.6191 };
export const DEFAULT_ZOOM = 11;

export type LngLat = [number, number];
export type Bounds = [LngLat, LngLat];

export function toLngLat(p: LatLng): LngLat {
  return [p.lng, p.lat];
}

export function isValidLatLng(p: LatLng | null | undefined): p is LatLng {
  return (
    !!p &&
    typeof p.lat === 'number' &&
    typeof p.lng === 'number' &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180
  );
}

export function featureCollection<G extends Geometry = Geometry, P = Record<string, unknown>>(
  features: Feature<G, P>[],
): FeatureCollection<G, P> {
  return { type: 'FeatureCollection', features };
}

export const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function pointFeature<P>(p: LatLng, properties: P, id?: string | number): Feature<Point, P> {
  return { type: 'Feature', id, geometry: { type: 'Point', coordinates: toLngLat(p) }, properties };
}

export function lineFeature<P>(coords: LngLat[], properties: P, id?: string | number): Feature<LineString, P> {
  return { type: 'Feature', id, geometry: { type: 'LineString', coordinates: coords }, properties };
}

/** Route geometry → line coordinates; falls back to straight segments through the stops when geometry is null. */
export function routeLineCoords(geometry: string | null | undefined, fallbackPoints: LatLng[] = []): LngLat[] {
  const decoded = decodePolylineLngLat(geometry);
  if (decoded.length >= 2) return decoded;
  return fallbackPoints.filter(isValidLatLng).map(toLngLat);
}

/** Bounding box of a set of [lng, lat] coordinates (null when empty). */
export function boundsOfCoords(coords: LngLat[]): Bounds | null {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  if (minLng === Infinity) return null;
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

export function boundsOfPoints(points: (LatLng | null | undefined)[]): Bounds | null {
  return boundsOfCoords(points.filter(isValidLatLng).map(toLngLat));
}

/** Collect every coordinate of a GeoJSON geometry (for fitting bounds). */
export function geometryCoords(geom: Geometry | null | undefined): LngLat[] {
  if (!geom) return [];
  switch (geom.type) {
    case 'Point':
      return [geom.coordinates as LngLat];
    case 'MultiPoint':
    case 'LineString':
      return geom.coordinates as LngLat[];
    case 'MultiLineString':
    case 'Polygon':
      return (geom.coordinates as LngLat[][]).flat();
    case 'MultiPolygon':
      return (geom.coordinates as LngLat[][][]).flat(2);
    case 'GeometryCollection':
      return geom.geometries.flatMap(geometryCoords);
    default:
      return [];
  }
}

export function polygonFeature<P>(geometry: Polygon | MultiPolygon, properties: P, id?: string | number): Feature<Polygon | MultiPolygon, P> {
  return { type: 'Feature', id, geometry, properties };
}

/** Great-circle distance in metres. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Linear interpolation between two coordinates (t in 0..1). */
export function lerpLatLng(a: LatLng, b: LatLng, t: number): LatLng {
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

/** Initial bearing a→b in degrees (0 = north, clockwise). */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const φ1 = (a.lat * Math.PI) / 180;
  const φ2 = (b.lat * Math.PI) / 180;
  const Δλ = ((b.lng - a.lng) * Math.PI) / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Validates a pasted GeoJSON Polygon (or a Feature wrapping one); returns null when invalid. */
export function parsePolygonGeoJson(text: string): Polygon | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const candidate = (() => {
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as { type?: string; geometry?: unknown; features?: unknown[] };
    if (obj.type === 'Feature') return obj.geometry;
    if (obj.type === 'FeatureCollection' && Array.isArray(obj.features) && obj.features.length > 0) {
      return (obj.features[0] as { geometry?: unknown }).geometry;
    }
    return obj;
  })() as { type?: string; coordinates?: unknown } | null;
  if (!candidate || candidate.type !== 'Polygon' || !Array.isArray(candidate.coordinates)) return null;
  const rings = candidate.coordinates as unknown[];
  const valid = rings.every(
    (ring) =>
      Array.isArray(ring) &&
      ring.length >= 4 &&
      ring.every(
        (pt) =>
          Array.isArray(pt) &&
          pt.length >= 2 &&
          typeof pt[0] === 'number' &&
          typeof pt[1] === 'number' &&
          Math.abs(pt[0]) <= 180 &&
          Math.abs(pt[1]) <= 90,
      ),
  );
  if (!valid || rings.length === 0) return null;
  return { type: 'Polygon', coordinates: rings as number[][][] };
}

/** Close a ring of [lng, lat] vertices (first == last) for a Polygon. */
export function closeRing(vertices: LngLat[]): LngLat[] {
  if (vertices.length === 0) return vertices;
  const [f, l] = [vertices[0], vertices[vertices.length - 1]];
  return f[0] === l[0] && f[1] === l[1] ? vertices : [...vertices, f];
}
