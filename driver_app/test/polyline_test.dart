import 'package:driver_app/src/api/models.dart';
import 'package:driver_app/src/util/polyline.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('decodePolyline', () {
    // Reference example from Google's "Encoded Polyline Algorithm Format".
    const String reference = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';

    test('decodes the Google reference example', () {
      final List<GeoPoint> points = decodePolyline(reference);
      expect(points, hasLength(3));
      expect(points[0].lat, closeTo(38.5, 1e-9));
      expect(points[0].lng, closeTo(-120.2, 1e-9));
      expect(points[1].lat, closeTo(40.7, 1e-9));
      expect(points[1].lng, closeTo(-120.95, 1e-9));
      expect(points[2].lat, closeTo(43.252, 1e-9));
      expect(points[2].lng, closeTo(-126.453, 1e-9));
    });

    test('encodes the reference example back to the same string', () {
      const List<GeoPoint> points = <GeoPoint>[
        GeoPoint(38.5, -120.2),
        GeoPoint(40.7, -120.95),
        GeoPoint(43.252, -126.453),
      ];
      expect(encodePolyline(points), reference);
    });

    test('empty input gives no points', () {
      expect(decodePolyline(''), isEmpty);
    });

    test('round-trips Indonesian (southern hemisphere) coordinates', () {
      const List<GeoPoint> points = <GeoPoint>[
        GeoPoint(-6.9175, 107.6191),
        GeoPoint(-6.91234, 107.60987),
        GeoPoint(-6.2, 106.81667),
        GeoPoint(-6.20001, 106.81668),
      ];
      final List<GeoPoint> decoded = decodePolyline(encodePolyline(points));
      expect(decoded, hasLength(points.length));
      for (int i = 0; i < points.length; i++) {
        expect(decoded[i].lat, closeTo(points[i].lat, 1e-5));
        expect(decoded[i].lng, closeTo(points[i].lng, 1e-5));
      }
    });

    test('truncated input returns the decoded prefix without throwing', () {
      const List<GeoPoint> points = <GeoPoint>[
        GeoPoint(-6.9175, 107.6191),
        GeoPoint(-6.91234, 107.60987),
        GeoPoint(-6.90001, 107.6),
      ];
      final String encoded = encodePolyline(points);
      final String truncated = encoded.substring(0, encoded.length - 2);
      expect(() => decodePolyline(truncated), returnsNormally);
      final List<GeoPoint> decoded = decodePolyline(truncated);
      expect(decoded.length, lessThan(points.length));
      expect(decoded.first.lat, closeTo(-6.9175, 1e-5));
    });

    test('invalid characters do not throw', () {
      expect(() => decodePolyline(' !!\n'), returnsNormally);
      expect(decodePolyline(' !!\n'), isEmpty);
    });
  });

  group('routePath', () {
    const GeoPoint depot = GeoPoint(-6.9, 107.6);
    const List<GeoPoint> stops = <GeoPoint>[
      GeoPoint(-6.91, 107.61),
      GeoPoint(-6.92, 107.62),
    ];

    test('uses the encoded geometry when it has at least two points', () {
      final String geometry = encodePolyline(const <GeoPoint>[
        GeoPoint(-6.9, 107.6),
        GeoPoint(-6.905, 107.605),
        GeoPoint(-6.92, 107.62),
      ]);
      final List<GeoPoint> path =
          routePath(geometry: geometry, start: depot, stopsInSequence: stops);
      expect(path, hasLength(3));
      expect(path[1].lat, closeTo(-6.905, 1e-5));
    });

    test('falls back to straight segments depot → stops when null', () {
      final List<GeoPoint> path =
          routePath(geometry: null, start: depot, stopsInSequence: stops);
      expect(path, <GeoPoint>[depot, ...stops]);
    });

    test('skips missing (0,0) coordinates', () {
      final List<GeoPoint> path = routePath(
        geometry: '',
        start: null,
        stopsInSequence: const <GeoPoint>[
          GeoPoint(0, 0),
          GeoPoint(-6.91, 107.61),
          GeoPoint(-6.92, 107.62),
        ],
      );
      expect(path, hasLength(2));
    });

    test('returns nothing when fewer than two points exist', () {
      expect(
        routePath(
          geometry: null,
          start: null,
          stopsInSequence: const <GeoPoint>[GeoPoint(-6.91, 107.61)],
        ),
        isEmpty,
      );
    });
  });
}
