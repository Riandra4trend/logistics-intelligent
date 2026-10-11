import { describe, expect, it } from 'vitest';
import { decodePolyline, decodePolylineLngLat, encodePolyline } from './polyline';

describe('decodePolyline (precision 5)', () => {
  it('decodes the canonical Google example', () => {
    const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(pts).toEqual([
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ]);
  });

  it('returns [] for empty / null input', () => {
    expect(decodePolyline('')).toEqual([]);
    expect(decodePolyline(null)).toEqual([]);
    expect(decodePolyline(undefined)).toEqual([]);
  });

  it('round-trips Bandung coordinates (southern hemisphere, negative latitudes)', () => {
    const route: [number, number][] = [
      [-6.9175, 107.6191],
      [-6.92112, 107.60701],
      [-6.9031, 107.61873],
      [-6.88888, 107.6],
    ];
    const encoded = encodePolyline(route);
    const decoded = decodePolyline(encoded);
    decoded.forEach(([lat, lng], i) => {
      expect(lat).toBeCloseTo(route[i][0], 5);
      expect(lng).toBeCloseTo(route[i][1], 5);
    });
  });

  it('returns GeoJSON order with decodePolylineLngLat', () => {
    expect(decodePolylineLngLat('_p~iF~ps|U')).toEqual([[-120.2, 38.5]]);
  });

  it('stops at truncated input instead of throwing', () => {
    const full = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
    const truncated = full.slice(0, full.length - 3);
    const pts = decodePolyline(truncated);
    expect(pts.length).toBe(2);
    expect(pts[1]).toEqual([40.7, -120.95]);
  });

  it('ignores invalid characters gracefully', () => {
    expect(() => decodePolyline('~~~\u0001')).not.toThrow();
  });

  it('handles a single point and repeated points (zero deltas)', () => {
    const enc = encodePolyline([
      [1, 1],
      [1, 1],
    ]);
    expect(decodePolyline(enc)).toEqual([
      [1, 1],
      [1, 1],
    ]);
  });
});
