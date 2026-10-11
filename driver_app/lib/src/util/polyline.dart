import 'dart:math' as math;

import '../api/models.dart';

/// Decodes a Google encoded polyline (precision 5 per API.md section 0).
///
/// Malformed input never throws: decoding stops at the first truncated or
/// invalid value and returns the points decoded so far.
List<GeoPoint> decodePolyline(String encoded, {int precision = 5}) {
  final List<GeoPoint> points = <GeoPoint>[];
  final double factor = math.pow(10, precision).toDouble();
  final _PolylineReader reader = _PolylineReader(encoded);
  int lat = 0;
  int lng = 0;
  while (!reader.isDone) {
    final int? dLat = reader.next();
    if (dLat == null) break;
    final int? dLng = reader.next();
    if (dLng == null) break;
    lat += dLat;
    lng += dLng;
    points.add(GeoPoint(lat / factor, lng / factor));
  }
  return points;
}

class _PolylineReader {
  _PolylineReader(this.source);

  final String source;
  int index = 0;

  bool get isDone => index >= source.length;

  /// Reads one signed varint; null when the input is truncated/invalid.
  int? next() {
    int result = 0;
    int shift = 0;
    int b;
    do {
      if (index >= source.length || shift > 60) return null;
      b = source.codeUnitAt(index++) - 63;
      if (b < 0) return null;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return (result & 1) != 0 ? ~(result >> 1) : (result >> 1);
  }
}

/// Encodes points as a Google polyline (used by tests and debugging).
String encodePolyline(List<GeoPoint> points, {int precision = 5}) {
  final double factor = math.pow(10, precision).toDouble();
  final StringBuffer out = StringBuffer();
  int prevLat = 0;
  int prevLng = 0;
  for (final GeoPoint p in points) {
    final int lat = (p.lat * factor).round();
    final int lng = (p.lng * factor).round();
    _writeValue(lat - prevLat, out);
    _writeValue(lng - prevLng, out);
    prevLat = lat;
    prevLng = lng;
  }
  return out.toString();
}

void _writeValue(int value, StringBuffer out) {
  int v = value < 0 ? ~(value << 1) : (value << 1);
  while (v >= 0x20) {
    out.writeCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  out.writeCharCode(v + 63);
}

/// True for coordinates that are present and plausible.
bool isValidPoint(GeoPoint p) =>
    !(p.lat == 0 && p.lng == 0) &&
    p.lat >= -90 &&
    p.lat <= 90 &&
    p.lng >= -180 &&
    p.lng <= 180;

/// The line to draw for a route: the decoded `geometry` when available,
/// otherwise straight segments from [start] (depot) through the stops in
/// sequence order. Returns an empty list when fewer than two points exist.
List<GeoPoint> routePath({
  required String? geometry,
  required GeoPoint? start,
  required List<GeoPoint> stopsInSequence,
}) {
  if (geometry != null && geometry.isNotEmpty) {
    final List<GeoPoint> decoded =
        decodePolyline(geometry).where(isValidPoint).toList();
    if (decoded.length >= 2) return decoded;
  }
  final List<GeoPoint> path = <GeoPoint>[
    if (start != null && isValidPoint(start)) start,
    ...stopsInSequence.where(isValidPoint),
  ];
  return path.length >= 2 ? path : const <GeoPoint>[];
}
