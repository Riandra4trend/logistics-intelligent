import { describe, expect, it } from 'vitest';
import { haversineMeters } from '@/lib/geo';
import { circlePolygon, pointInPolygon, pointInPrepared, prepareMultiPolygon, type Pt } from './geo';
import { HEAT_CLASSES, heatColor, heatScale } from './colors';
import { computeCoverageShares } from './coverage';

const square = (x0: number, y0: number, x1: number, y1: number): number[][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
  [x0, y0],
];

describe('circlePolygon', () => {
  it('builds a closed ring whose vertices sit at the radius', () => {
    const center = { lat: -6.9175, lng: 107.6191 };
    const poly = circlePolygon(center, 3, 32);
    const ring = poly.coordinates[0];
    expect(ring).toHaveLength(33);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    for (const [lng, lat] of ring) {
      expect(Math.abs(haversineMeters(center, { lat, lng }) - 3000)).toBeLessThan(5);
    }
  });

  it('treats a negative radius as zero', () => {
    const ring = circlePolygon({ lat: 0, lng: 0 }, -1, 8).coordinates[0];
    for (const [lng, lat] of ring) {
      expect(Math.abs(lng)).toBeLessThan(1e-9);
      expect(Math.abs(lat)).toBeLessThan(1e-9);
    }
  });
});

describe('point in polygon', () => {
  const withHole = [square(0, 0, 10, 10), square(4, 4, 6, 6)];
  it('respects holes', () => {
    expect(pointInPolygon([1, 1], withHole)).toBe(true);
    expect(pointInPolygon([5, 5], withHole)).toBe(false);
    expect(pointInPolygon([11, 5], withHole)).toBe(false);
  });
  it('checks every polygon of a multipolygon behind a bbox test', () => {
    const p = prepareMultiPolygon([[square(0, 0, 1, 1)], [square(5, 5, 6, 6)]]);
    expect(p.bbox).toEqual([0, 0, 6, 6]);
    expect(pointInPrepared([0.5, 0.5], p)).toBe(true);
    expect(pointInPrepared([5.5, 5.5], p)).toBe(true);
    expect(pointInPrepared([3, 3], p)).toBe(false);
    expect(pointInPrepared([7, 7], p)).toBe(false);
    expect(pointInPrepared([0, 0], prepareMultiPolygon([]))).toBe(false);
  });
});

describe('heat scale', () => {
  it('interpolates between the end stops', () => {
    expect(heatColor(0)).toBe('#fef3c7');
    expect(heatColor(1)).toBe('#9a3412');
    expect(heatColor(-2)).toBe('#fef3c7');
  });
  it('uses square-root classes that match the legend bins', () => {
    const s = heatScale([1, 4, 100]);
    expect(s.max).toBe(100);
    expect(s.bins).toHaveLength(HEAT_CLASSES);
    expect(s.bins[0].from).toBe(0);
    expect(s.bins[HEAT_CLASSES - 1].to).toBeCloseTo(100);
    expect(s.colorOf(100)).toBe(s.bins[HEAT_CLASSES - 1].color);
    // sqrt(9/100) = 0.3 → second class
    expect(s.colorOf(9)).toBe(s.bins[1].color);
    expect(s.colorOf(0)).toBe(s.bins[0].color);
    expect(heatScale([]).colorOf(5)).toBe(heatScale([]).bins[0].color);
  });
});

describe('computeCoverageShares', () => {
  const centers: Record<string, Pt> = { a: [0.5, 0.5], b: [2.5, 0.5], c: [9, 9] };
  const cellCenter = (h3: string) => centers[h3] ?? null;
  const sites = [
    {
      site_id: 's1',
      site_code: 'S1',
      isochrones: [
        { minutes: 10, geometry: { type: 'MultiPolygon' as const, coordinates: [[square(0, 0, 1, 1)]] } },
        { minutes: 20, geometry: { type: 'MultiPolygon' as const, coordinates: [[square(0, 0, 3, 1)]] } },
      ],
    },
    {
      site_id: 's2',
      site_code: 'S2',
      isochrones: [{ minutes: 10, geometry: { type: 'MultiPolygon' as const, coordinates: [[square(2, 0, 3, 1)]] } }],
    },
  ];
  const demand = [
    { h3: 'a', weight: 2 },
    { h3: 'b', weight: 1 },
    { h3: 'c', weight: 1 },
    { h3: 'unknown', weight: 50 },
    { h3: 'a', weight: -3 },
  ];

  it('shares are covered weight over located demand', () => {
    const r = computeCoverageShares(sites, demand, [10, 20, 30], cellCenter);
    expect(r).not.toBeNull();
    expect(r!.totalWeight).toBe(4);
    expect(r!.bySite.get('s1')!.get(10)).toBeCloseTo(0.5);
    expect(r!.bySite.get('s1')!.get(20)).toBeCloseTo(0.75);
    expect(r!.bySite.get('s1')!.has(30)).toBe(false);
    expect(r!.bySite.get('s2')!.get(10)).toBeCloseTo(0.25);
    // union of 10-min bands: a (2) + b (1)
    expect(r!.union.get(10)).toBeCloseTo(0.75);
    expect(r!.union.get(20)).toBeCloseTo(0.75);
    expect(r!.union.has(30)).toBe(false);
  });

  it('ignores bands that are not requested and returns null without demand', () => {
    const r = computeCoverageShares(sites, demand, [20], cellCenter);
    expect(r!.bySite.get('s1')!.has(10)).toBe(false);
    expect(computeCoverageShares(sites, [], [10], cellCenter)).toBeNull();
  });
});
