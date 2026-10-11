// Restriction-zone helpers (no React): kind colours, polygon size / bounds.
import type { Polygon } from 'geojson';
import type { RestrictionZone } from '@/api/types';
import { categoricalColor } from '@/lib/status';
import { boundsOfCoords, geometryCoords, type Bounds } from '@/lib/geo';

/** Map / legend colour per zone kind (from the shared categorical palette). */
export const ZONE_KIND_COLORS: Record<RestrictionZone['kind'], string> = {
  odd_even: categoricalColor(4),
  truck_ban: categoricalColor(3),
  no_entry: categoricalColor(9),
};

/** Colour of the zone being drawn / edited (accent blue, distinct from every kind colour). */
export const DRAFT_COLOR = '#1d4ed8';

export type ZonePolygon = RestrictionZone['polygon'] | Polygon;

/** Distinct vertices of the outer ring (the closing position is not counted). */
export function vertexCount(p: ZonePolygon | null | undefined): number {
  const ring = p?.coordinates?.[0] ?? [];
  if (ring.length === 0) return 0;
  const first = ring[0];
  const last = ring[ring.length - 1];
  const closed = ring.length > 1 && first[0] === last[0] && first[1] === last[1];
  return closed ? ring.length - 1 : ring.length;
}

export function polygonBounds(p: ZonePolygon | null | undefined): Bounds | null {
  if (!p) return null;
  return boundsOfCoords(geometryCoords({ type: 'Polygon', coordinates: p.coordinates }));
}

/** Smallest box containing every given box (null when none). */
export function unionBounds(list: (Bounds | null)[]): Bounds | null {
  const boxes = list.filter((b): b is Bounds => !!b);
  if (boxes.length === 0) return null;
  return boundsOfCoords(boxes.flatMap((b) => [b[0], b[1]]));
}

/** Contract polygon from a GeoJSON polygon (drops `bbox` and other extras). */
export function toZonePolygon(p: Polygon): RestrictionZone['polygon'] {
  return { type: 'Polygon', coordinates: p.coordinates.map((ring) => ring.map((pos) => [pos[0], pos[1]])) };
}
