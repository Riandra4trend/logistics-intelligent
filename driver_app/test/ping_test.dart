import 'package:driver_app/src/api/models.dart';
import 'package:driver_app/src/data/sync_policy.dart';
import 'package:driver_app/src/location/tracking_service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('isOffDutyResponse (POST /driver/pings)', () {
    test('all rejected with reason off_duty pauses pings', () {
      expect(
        isOffDutyResponse(
            const PingsResponse(accepted: 0, rejected: 5, reason: 'off_duty')),
        isTrue,
      );
    });

    test('partial acceptance or other reasons do not pause', () {
      expect(
        isOffDutyResponse(
            const PingsResponse(accepted: 3, rejected: 2, reason: null)),
        isFalse,
      );
      expect(
        isOffDutyResponse(
            const PingsResponse(accepted: 0, rejected: 0, reason: 'off_duty')),
        isFalse,
      );
      expect(
        isOffDutyResponse(
            const PingsResponse(accepted: 0, rejected: 4, reason: 'other')),
        isFalse,
      );
    });
  });

  group('TrackingService.pingFromFix', () {
    final DateTime ts = DateTime.utc(2026, 10, 5, 2, 0, 0);

    test('builds a contract-valid ping', () {
      final PingIn? p = TrackingService.pingFromFix(
        ts: ts,
        lat: -6.9175,
        lng: 107.6191,
        speed: 8.3,
        heading: 270,
        accuracy: 6.5,
      );
      expect(p, isNotNull);
      expect(p!.toJson(), <String, dynamic>{
        'ts': '2026-10-05T02:00:00.000Z',
        'lat': -6.9175,
        'lng': 107.6191,
        'speed_mps': 8.3,
        'heading': 270.0,
        'accuracy_m': 6.5,
      });
    });

    test('drops fixes less accurate than 500 m (server would reject them)',
        () {
      expect(
        TrackingService.pingFromFix(
            ts: ts,
            lat: -6.9,
            lng: 107.6,
            speed: 0,
            heading: 0,
            accuracy: 800),
        isNull,
      );
    });

    test('omits out-of-range speed/heading instead of failing the batch', () {
      final PingIn? p = TrackingService.pingFromFix(
        ts: ts,
        lat: -6.9,
        lng: 107.6,
        speed: 250, // GPS glitch, server limit is 120 m/s
        heading: -1, // unknown heading on Android
        accuracy: 0,
      );
      expect(p, isNotNull);
      expect(p!.speedMps, isNull);
      expect(p.heading, isNull);
      expect(p.accuracyM, isNull);
      expect(p.toJson().containsKey('speed_mps'), isFalse);
    });

    test('rejects impossible coordinates', () {
      expect(
        TrackingService.pingFromFix(
            ts: ts,
            lat: 91,
            lng: 107.6,
            speed: 0,
            heading: 0,
            accuracy: 5),
        isNull,
      );
    });
  });
}
