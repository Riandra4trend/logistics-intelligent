// Google encoded polyline codec (https://developers.google.com/maps/documentation/utilities/polylinealgorithm).
// The API contract uses precision 5 for every `geometry` field.

export type LatLngTuple = [lat: number, lng: number];
export type LngLatTuple = [lng: number, lat: number];

/**
 * Decode an encoded polyline into `[lat, lng]` pairs.
 * Malformed / truncated input never throws: decoding stops at the last complete coordinate.
 */
export function decodePolyline(encoded: string | null | undefined, precision = 5): LatLngTuple[] {
  if (!encoded) return [];
  const factor = 10 ** precision;
  const points: LatLngTuple[] = [];
  const len = encoded.length;
  let index = 0;
  let lat = 0;
  let lng = 0;

  // Reads one zig-zag + 5-bit-chunk encoded signed integer; returns null on truncated / invalid input.
  const readValue = (): number | null => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= len) return null;
      byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (shift > 35) return null; // corrupted: value would overflow 32 bits
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };

  while (index < len) {
    const dLat = readValue();
    if (dLat === null) break;
    const dLng = readValue();
    if (dLng === null) break;
    lat += dLat;
    lng += dLng;
    points.push([lat / factor, lng / factor]);
  }
  return points;
}

/** Decode straight into GeoJSON coordinate order (`[lng, lat]`). */
export function decodePolylineLngLat(encoded: string | null | undefined, precision = 5): LngLatTuple[] {
  return decodePolyline(encoded, precision).map(([lat, lng]) => [lng, lat]);
}

/** Encode `[lat, lng]` pairs (used by tests and for client-side previews). */
export function encodePolyline(points: LatLngTuple[], precision = 5): string {
  const factor = 10 ** precision;
  let out = '';
  let prevLat = 0;
  let prevLng = 0;
  const writeValue = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lat, lng] of points) {
    const iLat = Math.round(lat * factor);
    const iLng = Math.round(lng * factor);
    writeValue(iLat - prevLat);
    writeValue(iLng - prevLng);
    prevLat = iLat;
    prevLng = iLng;
  }
  return out;
}
