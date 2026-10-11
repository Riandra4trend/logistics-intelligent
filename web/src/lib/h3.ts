// H3 helpers (h3-js is ~250 kB, so it lives in its own module and is only loaded by pages that use hexagons).
import { cellToBoundary, isValidCell, latLngToCell } from 'h3-js';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import type { LatLng } from '@/api/types';
import { featureCollection, type LngLat } from './geo';

/** H3 cell → closed GeoJSON polygon ring ([lng, lat]); null for invalid cells. */
export function h3CellPolygon(h3: string): Polygon | null {
  if (!isValidCell(h3)) return null;
  const ring = cellToBoundary(h3, true) as LngLat[];
  if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
    ring.push(ring[0]);
  }
  return { type: 'Polygon', coordinates: [ring] };
}

export function h3Features<P extends Record<string, unknown>>(
  cells: { h3: string; properties: P }[],
): FeatureCollection<Polygon, P & { h3: string }> {
  const features: Feature<Polygon, P & { h3: string }>[] = [];
  for (const c of cells) {
    const poly = h3CellPolygon(c.h3);
    if (poly) features.push({ type: 'Feature', id: c.h3, geometry: poly, properties: { ...c.properties, h3: c.h3 } });
  }
  return featureCollection(features);
}

/** H3 cell containing a point at the given resolution. */
export function cellForPoint(p: LatLng, resolution: number): string {
  return latLngToCell(p.lat, p.lng, resolution);
}

export { isValidCell };
