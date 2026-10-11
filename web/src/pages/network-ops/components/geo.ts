// Pure geometry helpers for the network-ops maps (no map / React dependencies, unit tested).
import type { Polygon } from 'geojson';
import type { LatLng } from '@/api/types';

/** [lng, lat] (GeoJSON order). */
export type Pt = [number, number];

const EARTH_RADIUS_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/**
 * Approximate circle around `center` (geodesic destination points) as a closed GeoJSON polygon.
 * Used for dark-store serviceable radii, which the API gives as a distance, not a shape.
 */
export function circlePolygon(center: LatLng, radiusKm: number, steps = 64): Polygon {
  const lat1 = rad(center.lat);
  const lng1 = rad(center.lng);
  const d = Math.max(0, radiusKm) / EARTH_RADIUS_KM;
  const ring: Pt[] = [];
  for (let i = 0; i < steps; i++) {
    const brng = (2 * Math.PI * i) / steps;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng));
    const lng2 = lng1 + Math.atan2(Math.sin(brng) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    ring.push([deg(lng2), deg(lat2)]);
  }
  ring.push([ring[0][0], ring[0][1]]);
  return { type: 'Polygon', coordinates: [ring] };
}

/** Ray casting; points exactly on an edge may fall either side. */
export function pointInRing(pt: Pt, ring: number[][]): boolean {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inside the outer ring and outside every hole. */
export function pointInPolygon(pt: Pt, rings: number[][][]): boolean {
  if (rings.length === 0 || !pointInRing(pt, rings[0])) return false;
  for (let h = 1; h < rings.length; h++) if (pointInRing(pt, rings[h])) return false;
  return true;
}

export interface PreparedMultiPolygon {
  /** [minLng, minLat, maxLng, maxLat]; null when there are no coordinates. */
  bbox: [number, number, number, number] | null;
  polygons: number[][][][];
}

/** Pre-computes the bounding box so most points are rejected without a ring walk. */
export function prepareMultiPolygon(polygons: number[][][][]): PreparedMultiPolygon {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const poly of polygons) {
    const outer = poly[0] ?? [];
    for (const c of outer) {
      if (c[0] < minLng) minLng = c[0];
      if (c[1] < minLat) minLat = c[1];
      if (c[0] > maxLng) maxLng = c[0];
      if (c[1] > maxLat) maxLat = c[1];
    }
  }
  return { bbox: minLng === Infinity ? null : [minLng, minLat, maxLng, maxLat], polygons };
}

export function pointInPrepared(pt: Pt, p: PreparedMultiPolygon): boolean {
  if (!p.bbox) return false;
  const [minLng, minLat, maxLng, maxLat] = p.bbox;
  if (pt[0] < minLng || pt[0] > maxLng || pt[1] < minLat || pt[1] > maxLat) return false;
  return p.polygons.some((poly) => pointInPolygon(pt, poly));
}
