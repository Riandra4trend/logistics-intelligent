import { describe, expect, it } from 'vitest';
import {
  bearingDeg,
  boundsOfCoords,
  boundsOfPoints,
  closeRing,
  geometryCoords,
  haversineMeters,
  isValidLatLng,
  lerpLatLng,
  parsePolygonGeoJson,
  routeLineCoords,
  toLngLat,
} from './geo';
import { cellForPoint, h3CellPolygon, h3Features } from './h3';
import { encodePolyline } from './polyline';

describe('geo helpers', () => {
  it('converts {lat,lng} to GeoJSON order', () => {
    expect(toLngLat({ lat: -6.9, lng: 107.6 })).toEqual([107.6, -6.9]);
  });

  it('validates coordinates', () => {
    expect(isValidLatLng({ lat: -6.9, lng: 107.6 })).toBe(true);
    expect(isValidLatLng({ lat: 91, lng: 0 })).toBe(false);
    expect(isValidLatLng({ lat: Number.NaN, lng: 0 })).toBe(false);
    expect(isValidLatLng(null)).toBe(false);
  });

  it('decodes route geometry and falls back to straight segments through stops', () => {
    const enc = encodePolyline([
      [-6.9, 107.6],
      [-6.91, 107.61],
    ]);
    expect(routeLineCoords(enc)).toEqual([
      [107.6, -6.9],
      [107.61, -6.91],
    ]);
    expect(
      routeLineCoords(null, [
        { lat: -6.9, lng: 107.6 },
        { lat: 999, lng: 0 }, // invalid points are skipped
        { lat: -6.95, lng: 107.65 },
      ]),
    ).toEqual([
      [107.6, -6.9],
      [107.65, -6.95],
    ]);
  });

  it('computes bounds and ignores invalid points', () => {
    expect(boundsOfCoords([])).toBeNull();
    expect(
      boundsOfPoints([
        { lat: -6.9, lng: 107.6 },
        null,
        { lat: -7, lng: 107.7 },
      ]),
    ).toEqual([
      [107.6, -7],
      [107.7, -6.9],
    ]);
  });

  it('collects coordinates of nested geometries', () => {
    expect(
      geometryCoords({
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 0],
            ],
          ],
        ],
      }),
    ).toHaveLength(4);
    expect(geometryCoords(null)).toEqual([]);
  });

  it('measures distance and bearing', () => {
    // ~1.11 km per 0.01° latitude
    expect(haversineMeters({ lat: -6.9, lng: 107.6 }, { lat: -6.91, lng: 107.6 })).toBeGreaterThan(1100);
    expect(haversineMeters({ lat: -6.9, lng: 107.6 }, { lat: -6.91, lng: 107.6 })).toBeLessThan(1120);
    expect(Math.round(bearingDeg({ lat: 0, lng: 0 }, { lat: 1, lng: 0 }))).toBe(0);
    expect(Math.round(bearingDeg({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }))).toBe(90);
    expect(Math.round(bearingDeg({ lat: 0, lng: 0 }, { lat: -1, lng: 0 }))).toBe(180);
    expect(lerpLatLng({ lat: 0, lng: 0 }, { lat: 2, lng: 4 }, 0.5)).toEqual({ lat: 1, lng: 2 });
  });

  it('parses pasted GeoJSON polygons (geometry, Feature, FeatureCollection) and rejects junk', () => {
    const ring = [
      [107.6, -6.9],
      [107.62, -6.9],
      [107.62, -6.92],
      [107.6, -6.9],
    ];
    const poly = { type: 'Polygon', coordinates: [ring] };
    expect(parsePolygonGeoJson(JSON.stringify(poly))).toEqual(poly);
    expect(parsePolygonGeoJson(JSON.stringify({ type: 'Feature', geometry: poly, properties: {} }))).toEqual(poly);
    expect(parsePolygonGeoJson(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: poly }] }))).toEqual(poly);
    expect(parsePolygonGeoJson('not json')).toBeNull();
    expect(parsePolygonGeoJson(JSON.stringify({ type: 'Point', coordinates: [1, 2] }))).toBeNull();
    expect(parsePolygonGeoJson(JSON.stringify({ type: 'Polygon', coordinates: [[[0, 0], [1, 1]]] }))).toBeNull(); // < 4 points
    expect(parsePolygonGeoJson(JSON.stringify({ type: 'Polygon', coordinates: [[[0, 0], [200, 0], [1, 1], [0, 0]]] }))).toBeNull();
  });

  it('closes polygon rings once', () => {
    expect(
      closeRing([
        [0, 0],
        [1, 0],
        [1, 1],
      ]),
    ).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ]);
    const closed: [number, number][] = [
      [0, 0],
      [1, 0],
      [0, 0],
    ];
    expect(closeRing(closed)).toBe(closed);
    expect(closeRing([])).toEqual([]);
  });
});

describe('h3 helpers', () => {
  const cell = cellForPoint({ lat: -6.9175, lng: 107.6191 }, 8);

  it('builds a closed [lng,lat] hexagon ring for a cell', () => {
    const poly = h3CellPolygon(cell)!;
    const ring = poly.coordinates[0];
    expect(ring.length).toBe(7); // 6 vertices + closing point
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    // GeoJSON order: longitude first (Bandung ≈ 107.6, -6.9)
    expect(ring[0][0]).toBeGreaterThan(100);
    expect(ring[0][1]).toBeLessThan(0);
  });

  it('skips invalid cells', () => {
    expect(h3CellPolygon('not-a-cell')).toBeNull();
    const fc = h3Features([
      { h3: cell, properties: { site: 'A' } },
      { h3: 'bogus', properties: { site: 'B' } },
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].properties).toEqual({ site: 'A', h3: cell });
  });
});
