import 'dart:convert';

import 'package:driver_app/src/api/models.dart';
import 'package:driver_app/src/data/outbox_models.dart';
import 'package:flutter_test/flutter_test.dart';

/// Shapes below follow docs/API.md §1, §2, §4 and §7 (and the backend's
/// serializers): snake_case keys, UTC timestamps with `Z`.
Map<String, dynamic> decode(String json) =>
    jsonDecode(json) as Map<String, dynamic>;

const String driverMeJson = '''
{
  "driver": {
    "id": "d-1", "depot_id": "dep-1", "user_id": "u-1", "name": "Budi Santoso",
    "phone": "+6281234567890", "employee_code": "DRV-01",
    "skills": ["cod", "fragile"], "eligible_vehicle_types": ["motorbike"],
    "max_working_hours": 9,
    "break_rules": [{"name": "Istirahat siang", "earliest_start": "11:30",
                     "latest_end": "13:30", "duration_min": 45, "weekdays": []}],
    "home_area": {"lat": -6.91, "lng": 107.62},
    "default_vehicle_id": "v-1", "status": "active",
    "created_at": "2026-09-01T00:00:00Z", "updated_at": "2026-09-01T00:00:00Z"
  },
  "user": {
    "id": "u-1", "email": "driver01@demo.local", "name": "Budi Santoso",
    "role": "driver", "depot_ids": ["dep-1"], "driver_id": "d-1",
    "locale": "id", "is_active": true, "created_at": "2026-09-01T00:00:00Z"
  },
  "shift": {
    "id": "s-1", "driver_id": "d-1", "driver_name": "Budi Santoso",
    "vehicle_id": "v-1", "vehicle_plate": "D 1234 ABC", "depot_id": "dep-1",
    "date": "2026-10-05", "start_at": "2026-10-05T00:00:00Z",
    "end_at": "2026-10-05T09:00:00Z", "status": "scheduled",
    "actual_start_at": null, "actual_end_at": null
  },
  "vehicle": {
    "id": "v-1", "depot_id": "dep-1", "plate_number": "D 1234 ABC",
    "plate_parity": "even", "type": "motorbike", "capacity_kg": 30,
    "capacity_m3": 0.12, "capacity_parcels": 25, "cost_per_km": 600,
    "cost_per_hour": 25000, "fixed_cost": 0, "toll_allowed": false,
    "compartments": [], "status": "active", "gps_device_id": null,
    "home_site_id": null, "created_at": "2026-09-01T00:00:00Z",
    "updated_at": "2026-09-01T00:00:00Z"
  },
  "consent": {"required_version": "2026-10-01", "accepted_version": null,
              "text_url": "/api/v1/public/consent/driver"},
  "ping_interval_s": 20,
  "server_time": "2026-10-05T01:30:00Z"
}
''';

const String driverRouteJson = '''
{
  "route": {
    "id": "r-1", "plan_id": "p-1", "depot_id": "dep-1", "date": "2026-10-05",
    "wave_id": "w-1", "driver_id": "d-1", "driver_name": "Budi Santoso",
    "vehicle_id": "v-1", "vehicle_plate": "D 1234 ABC",
    "vehicle_type": "motorbike", "version": 3, "status": "in_progress",
    "locked": false, "start_at": "2026-10-05T00:00:00Z",
    "end_at": "2026-10-05T08:00:00Z", "planned_distance_m": 42150,
    "planned_duration_s": 21600, "planned_cost": 185000,
    "load": {"weight_kg": 21.5, "volume_m3": 0.08, "parcels": 18,
             "utilization": 0.72},
    "stats": {"stops": 2, "completed": 0, "failed": 0, "late": 0,
              "at_risk": 1},
    "color": "#e11d48",
    "geometry": "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
    "stops": [
      {
        "id": "rs-2", "route_id": "r-1", "order_id": "o-2",
        "order_ref": "ORD-002", "kind": "delivery", "sequence": 2,
        "status": "pending", "location": {"lat": -6.92, "lng": 107.63},
        "address": "Jl. Braga No. 2", "area_name": "Braga",
        "customer_name": "Siti", "service_type": "express",
        "window_start": "2026-10-05T03:00:00Z",
        "window_end": "2026-10-05T05:00:00Z",
        "deadline": "2026-10-05T05:00:00Z",
        "planned_arrival": "2026-10-05T03:10:00Z",
        "planned_departure": "2026-10-05T03:15:00Z",
        "eta": "2026-10-05T03:20:00Z", "eta_p10": "2026-10-05T03:05:00Z",
        "eta_p90": "2026-10-05T03:40:00Z", "sla_risk": 0.42,
        "risk_reason": "running_late", "service_time_s": 300,
        "weight_kg": 1, "volume_m3": 0.01, "parcel_count": 1,
        "cod_amount": 150000, "locked": false, "frozen": false,
        "actual_arrival": null, "actual_departure": null,
        "failure_reason": null,
        "customer_phone_masked": "+62 812-****-5678",
        "handling_notes": "Titip satpam",
        "items": [{"name": "Sepatu", "qty": 1}, {"name": "Kaos", "qty": 2}],
        "requires_pod": ["photo", "signature", "recipient_name"],
        "navigation": {
          "google_maps_url": "https://www.google.com/maps/dir/?api=1&destination=-6.920000,107.630000&travelmode=driving",
          "waze_url": "https://waze.com/ul?ll=-6.920000,107.630000&navigate=yes"
        },
        "can_contact": false
      },
      {
        "id": "rs-1", "route_id": "r-1", "order_id": "o-1",
        "order_ref": "ORD-001", "kind": "delivery", "sequence": 1,
        "status": "en_route", "location": {"lat": -6.91, "lng": 107.61},
        "address": "Jl. Asia Afrika No. 1", "area_name": null,
        "customer_name": "Andi", "service_type": "normal",
        "window_start": null, "window_end": null, "deadline": null,
        "planned_arrival": null, "planned_departure": null, "eta": null,
        "eta_p10": null, "eta_p90": null, "sla_risk": null,
        "risk_reason": null, "service_time_s": 240, "weight_kg": 2.5,
        "volume_m3": 0.02, "parcel_count": 2, "cod_amount": 0,
        "locked": true, "frozen": true, "actual_arrival": null,
        "actual_departure": null, "failure_reason": null,
        "customer_phone_masked": null, "handling_notes": null, "items": [],
        "requires_pod": ["photo", "signature", "recipient_name"],
        "navigation": {"google_maps_url": "https://g", "waze_url": "https://w"},
        "can_contact": true
      }
    ]
  },
  "depot": {"name": "Depot Bandung", "location": {"lat": -6.9175, "lng": 107.6191}},
  "changes": [
    {"version": 3, "at": "2026-10-05T02:00:00Z",
     "explanation": "Rute diubah: Jl. Asia Afrika macet, 3 stop dipindah ke Budi",
     "added": ["rs-2"], "removed": ["rs-9"]}
  ]
}
''';

void main() {
  group('DriverMe (GET /driver/me)', () {
    test('parses the contract shape', () {
      final DriverMe me = DriverMe.fromJson(decode(driverMeJson));
      expect(me.driver.name, 'Budi Santoso');
      expect(me.driver.employeeCode, 'DRV-01');
      expect(me.driver.maxWorkingHours, 9.0); // int → double
      expect(me.driver.breakRules.single.durationMin, 45);
      expect(me.driver.homeArea, const GeoPoint(-6.91, 107.62));
      expect(me.user.isDriver, isTrue);
      expect(me.user.depotIds, <String>['dep-1']);
      expect(me.shift?.status, 'scheduled');
      expect(me.shift?.vehiclePlate, 'D 1234 ABC');
      expect(me.shift?.startAt, DateTime.utc(2026, 10, 5));
      expect(me.shift?.actualStartAt, isNull);
      expect(me.vehicle?.plateNumber, 'D 1234 ABC');
      expect(me.vehicle?.capacityKg, 30.0);
      expect(me.consent.requiredVersion, '2026-10-01');
      expect(me.consent.acceptedVersion, isNull);
      expect(me.pingIntervalS, 20);
      expect(me.serverTime, DateTime.utc(2026, 10, 5, 1, 30));
      expect(me.serverTime!.isUtc, isTrue);
    });

    test('shift and vehicle may be null', () {
      final Map<String, dynamic> json = decode(driverMeJson)
        ..['shift'] = null
        ..['vehicle'] = null;
      final DriverMe me = DriverMe.fromJson(json);
      expect(me.shift, isNull);
      expect(me.vehicle, isNull);
    });
  });

  group('DriverRoute (GET /driver/route)', () {
    final DriverRoute route = DriverRoute.fromJson(decode(driverRouteJson));

    test('route summary', () {
      expect(route.route.id, 'r-1');
      expect(route.route.version, 3);
      expect(route.route.vehiclePlate, 'D 1234 ABC');
      expect(route.route.load.parcels, 18);
      expect(route.route.stats.atRisk, 1);
      expect(route.route.color, '#e11d48');
      expect(route.route.geometry, isNotNull);
      expect(route.depot.name, 'Depot Bandung');
      expect(route.depot.location, const GeoPoint(-6.9175, 107.6191));
    });

    test('stops are sorted by sequence', () {
      expect(route.route.stops.map((DriverStop s) => s.id),
          <String>['rs-1', 'rs-2']);
    });

    test('DriverStop fields (LG-FR-50, 55)', () {
      final DriverStop s = route.stopById('rs-2')!;
      expect(s.customerName, 'Siti');
      expect(s.customerPhoneMasked, '+62 812-****-5678');
      expect(s.handlingNotes, 'Titip satpam');
      expect(s.items.map((StopItem i) => i.qtyLabel), <String>['1', '2']);
      expect(s.requiresPod, <String>['photo', 'signature', 'recipient_name']);
      expect(s.navigation?.wazeUrl, contains('waze.com'));
      expect(s.canContact, isFalse);
      expect(s.codAmount, 150000);
      expect(s.hasCod, isTrue);
      expect(s.needsCodCollection, isTrue);
      expect(s.weightKg, 1.0);
      expect(s.slaRisk, closeTo(0.42, 1e-9));
      expect(s.windowStart, DateTime.utc(2026, 10, 5, 3));
      expect(s.eta, DateTime.utc(2026, 10, 5, 3, 20));
      expect(s.location, const GeoPoint(-6.92, 107.63));
      expect(s.title, 'Siti');
      expect(s.isRemaining, isTrue);
      expect(s.isOpen, isTrue);

      final DriverStop first = route.stopById('rs-1')!;
      expect(first.frozen, isTrue);
      expect(first.locked, isTrue);
      expect(first.status, StopStatus.enRoute);
      expect(first.windowStart, isNull);
      expect(first.items, isEmpty);
    });

    test('route changes', () {
      final RouteChange c = route.changes.single;
      expect(c.version, 3);
      expect(c.explanation, startsWith('Rute diubah'));
      expect(c.added, <String>['rs-2']);
      expect(c.removed, <String>['rs-9']);
      final RouteChange back = RouteChange.fromJson(c.toJson());
      expect(back.version, c.version);
      expect(back.at, c.at);
      expect(back.removed, c.removed);
    });

    test('missing optional keys do not crash', () {
      final DriverRoute minimal = DriverRoute.fromJson(<String, dynamic>{
        'route': <String, dynamic>{
          'id': 'r',
          'version': 1,
          'status': 'published',
          'stops': <dynamic>[
            <String, dynamic>{'id': 's', 'sequence': 1},
          ],
        },
        'depot': <String, dynamic>{'name': 'D'},
      });
      expect(minimal.route.stops.single.status, StopStatus.pending);
      expect(minimal.route.stops.single.kind, StopKind.delivery);
      expect(minimal.route.geometry, isNull);
      expect(minimal.depot.location, isNull);
      expect(minimal.changes, isEmpty);
    });
  });

  group('event / ping / POD responses (API.md §7)', () {
    test('POST /driver/events response', () {
      final EventsResponse r = EventsResponse.fromJson(decode('''
        {"results": [
          {"client_event_id": "a", "status": "accepted", "code": null, "message": null},
          {"client_event_id": "b", "status": "rejected", "code": "pod_required",
           "message": "photo, signature or recipient name is required"},
          {"client_event_id": "c", "status": "conflict", "code": "stop_cancelled",
           "message": "order was cancelled"}
        ], "route_version": 4}
      '''));
      expect(r.results, hasLength(3));
      expect(r.results[1].status, EventResultStatus.rejected);
      expect(r.results[1].code, 'pod_required');
      expect(r.results[2].code, 'stop_cancelled');
      expect(r.routeVersion, 4);
    });

    test('route_version may be null', () {
      final EventsResponse r = EventsResponse.fromJson(
          decode('{"results": [], "route_version": null}'));
      expect(r.routeVersion, isNull);
    });

    test('POST /driver/pings response (off duty)', () {
      final PingsResponse r = PingsResponse.fromJson(
          decode('{"accepted": 0, "rejected": 12, "reason": "off_duty"}'));
      expect(r.accepted, 0);
      expect(r.rejected, 12);
      expect(r.reason, 'off_duty');
    });

    test('POST /driver/pod response with quality issues', () {
      final PodUploadResult r = PodUploadResult.fromJson(decode('''
        {"pod_id": "pod-9", "client_pod_id": "0b6d6f7c-1111-4c3e-9b1e-123456789abc",
         "duplicate": true,
         "quality": {"ok": false, "issues": ["blurry", "too_dark"],
                     "blur_score": 41.5, "brightness": 22.0}}
      '''));
      expect(r.podId, 'pod-9');
      expect(r.duplicate, isTrue);
      expect(r.quality.ok, isFalse);
      expect(r.quality.hasIssues, isTrue);
      expect(r.quality.issues, <String>['blurry', 'too_dark']);
      expect(r.quality.blurScore, 41.5);
    });

    test('quality ok', () {
      final PodQuality q = PodQuality.fromJson(decode(
          '{"ok": true, "issues": [], "blur_score": 180, "brightness": 120}'));
      expect(q.hasIssues, isFalse);
      expect(PodQuality.fromJson(q.toJson()).blurScore, 180.0);
    });

    test('contact + notifications', () {
      final ContactResult c = ContactResult.fromJson(decode(
          '{"uri": "https://wa.me/6281234565678", "expires_at": "2026-10-05T01:35:00Z"}'));
      expect(c.uri, startsWith('https://wa.me/'));
      expect(c.expiresAt, DateTime.utc(2026, 10, 5, 1, 35));

      final DriverNotification n = DriverNotification.fromJson(decode('''
        {"id": "n-1", "kind": "route_changed", "title": "Rute diperbarui",
         "body": "2 stop ditambahkan", "created_at": "2026-10-05T02:00:00Z",
         "route_version": 4}
      '''));
      expect(n.kind, 'route_changed');
      expect(n.routeVersion, 4);
      expect(n.isRead, isFalse);
    });

    test('GET /public/consent/driver', () {
      final ConsentText t = ConsentText.fromJson(decode(
          '{"version": "2026-10-01", "title": "Persetujuan", "body_markdown": "# Judul"}'));
      expect(t.version, '2026-10-01');
      expect(t.bodyMarkdown, '# Judul');
    });
  });

  group('requests', () {
    test('DriverEventIn body uses the contract keys and UTC occurred_at', () {
      final Map<String, dynamic> body = OutboxEvent.buildBody(
        clientEventId: 'evt-12345678',
        type: EventType.delivered,
        occurredAt: DateTime.utc(2026, 10, 5, 3, 21, 7),
        stopId: 'rs-2',
        location: OutboxEvent.locationJson(-6.92, 107.63, 8.5),
        payload: <String, dynamic>{
          'recipient_name': 'Siti',
          'recipient_relation': 'self',
          'pod_ids': <String>['pod-a'],
        },
      );
      expect(body.keys.toSet(), <String>{
        'client_event_id',
        'type',
        'occurred_at',
        'stop_id',
        'location',
        'payload',
      });
      expect(body['occurred_at'], '2026-10-05T03:21:07.000Z');
      expect(body['location'],
          <String, dynamic>{'lat': -6.92, 'lng': 107.63, 'accuracy_m': 8.5});
      // Must survive JSON encoding (it is stored in SQLite as text).
      expect(() => jsonEncode(body), returnsNormally);
    });

    test('event without location/payload still has an (empty) payload', () {
      final Map<String, dynamic> body = OutboxEvent.buildBody(
        clientEventId: 'evt-12345678',
        type: EventType.breakEnd,
        occurredAt: DateTime.utc(2026, 10, 5),
      );
      expect(body['payload'], <String, dynamic>{});
      expect(body['location'], isNull);
      expect(OutboxEvent.locationJson(null, 107.6, null), isNull);
    });

    test('PingIn omits nulls and sends UTC', () {
      final PingIn p = PingIn(
        ts: DateTime.utc(2026, 10, 5, 1, 2, 3),
        lat: -6.9,
        lng: 107.6,
        accuracyM: 12,
      );
      expect(p.toJson(), <String, dynamic>{
        'ts': '2026-10-05T01:02:03.000Z',
        'lat': -6.9,
        'lng': 107.6,
        'accuracy_m': 12.0,
      });
      final PingIn back = PingIn.fromJson(p.toJson());
      expect(back.ts, p.ts);
      expect(back.speedMps, isNull);
    });

    test('User round trip (stored with the tokens)', () {
      final User u = DriverMe.fromJson(decode(driverMeJson)).user;
      final User back = User.fromJson(u.toJson());
      expect(back.id, u.id);
      expect(back.role, 'driver');
      expect(back.driverId, 'd-1');
      expect(back.createdAt, u.createdAt);
    });

    test('TokenPair (POST /auth/login)', () {
      final TokenPair pair = TokenPair.fromJson(<String, dynamic>{
        'access_token': 'a.b.c',
        'refresh_token': 'refresh-xyz',
        'token_type': 'bearer',
        'expires_in': 900,
        'user': decode(driverMeJson)['user'],
      });
      expect(pair.accessToken, 'a.b.c');
      expect(pair.expiresIn, 900);
      expect(pair.user.isDriver, isTrue);
    });
  });

  group('outbox rows', () {
    test('OutboxEvent.fromRow decodes the stored JSON columns', () {
      final Map<String, dynamic> body = OutboxEvent.buildBody(
        clientEventId: 'e1-abcdefgh',
        type: EventType.delivered,
        occurredAt: DateTime.utc(2026, 10, 5, 4),
        stopId: 's1',
        payload: <String, dynamic>{'pod_ids': <String>['p1']},
      );
      final OutboxEvent e = OutboxEvent.fromRow(<String, Object?>{
        'seq': 7,
        'client_event_id': 'e1-abcdefgh',
        'user_id': 'u1',
        'type': EventType.delivered,
        'stop_id': 's1',
        'occurred_ms': DateTime.utc(2026, 10, 5, 4).millisecondsSinceEpoch,
        'body': jsonEncode(body),
        'depends_on': jsonEncode(<String>['p1']),
        'state': OutboxEventState.pending,
        'attempts': 2,
        'last_error': '503 http_503',
        'created_ms': 0,
        'acked_ms': null,
      });
      expect(e.seq, 7);
      expect(e.dependsOn, <String>['p1']);
      expect(e.payload['pod_ids'], <dynamic>['p1']);
      expect(e.occurredAt, DateTime.utc(2026, 10, 5, 4));
      expect(e.isPending, isTrue);
      expect(e.ackedAt, isNull);
    });

    test('OutboxPod.fromRow', () {
      final OutboxPod p = OutboxPod.fromRow(<String, Object?>{
        'client_pod_id': 'pod-1',
        'user_id': 'u1',
        'stop_id': 's1',
        'kind': PodKind.photo,
        'file_path': '/data/pod/pod-1.jpg',
        'taken_ms': DateTime.utc(2026, 10, 5, 4).millisecondsSinceEpoch,
        'lat': -6.9,
        'lng': 107.6,
        'status': PodStatus.uploaded,
        'server_pod_id': 'srv-1',
        'quality': jsonEncode(<String, dynamic>{
          'ok': false,
          'issues': <String>['blurry'],
        }),
        'attempts': 1,
        'last_error': null,
        'created_ms': 0,
      });
      expect(p.status, PodStatus.uploaded);
      expect(p.quality?.issues, <String>['blurry']);
      expect(p.takenAt, DateTime.utc(2026, 10, 5, 4));
    });
  });
}
