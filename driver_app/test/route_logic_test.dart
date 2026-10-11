import 'package:driver_app/src/api/models.dart';
import 'package:driver_app/src/data/outbox_models.dart';
import 'package:driver_app/src/data/route_logic.dart';
import 'package:flutter_test/flutter_test.dart';

DriverStop stop(
  String id,
  int seq, {
  String status = StopStatus.pending,
  String kind = StopKind.delivery,
  bool frozen = false,
  bool locked = false,
  int cod = 0,
  DateTime? departedAt,
}) {
  return DriverStop(
    id: id,
    routeId: 'r1',
    kind: kind,
    sequence: seq,
    status: status,
    location: GeoPoint(-6.9 - seq / 100, 107.6 + seq / 100),
    address: 'Jl. $id',
    customerName: 'Customer $id',
    frozen: frozen,
    locked: locked,
    codAmount: cod,
    actualDeparture: departedAt,
  );
}

DriverRoute routeOf(List<DriverStop> stops, {int version = 1, String id = 'r1'}) {
  return DriverRoute(
    route: RouteInfo(
      id: id,
      version: version,
      status: 'in_progress',
      stops: stops,
    ),
    depot: const DepotInfo(name: 'Depot', location: GeoPoint(-6.9, 107.6)),
  );
}

OutboxEvent ev(
  int seq,
  String type, {
  String? stopId,
  Map<String, dynamic>? payload,
  String state = OutboxEventState.pending,
}) {
  final DateTime at = DateTime.utc(2026, 10, 5, 2, seq);
  return OutboxEvent(
    seq: seq,
    clientEventId: 'e$seq',
    userId: 'u1',
    type: type,
    stopId: stopId,
    occurredAt: at,
    body: OutboxEvent.buildBody(
      clientEventId: 'e$seq',
      type: type,
      occurredAt: at,
      stopId: stopId,
      payload: payload,
    ),
    state: state,
  );
}

void main() {
  group('applyLocalEvents (optimistic offline view)', () {
    test('arrived marks the stop and flags it as not yet synced', () {
      final DriverRoute view = applyLocalEvents(
        routeOf(<DriverStop>[stop('a', 1), stop('b', 2)]),
        <OutboxEvent>[ev(1, EventType.arrived, stopId: 'a')],
      );
      final DriverStop a = view.stopById('a')!;
      expect(a.status, StopStatus.arrived);
      expect(a.actualArrival, DateTime.utc(2026, 10, 5, 2, 1));
      expect(a.hasPendingSync, isTrue);
      expect(view.stopById('b')!.hasPendingSync, isFalse);
    });

    test('acknowledged delivered keeps the stop completed without sync flag',
        () {
      final DriverRoute view = applyLocalEvents(
        routeOf(<DriverStop>[stop('a', 1)]),
        <OutboxEvent>[
          ev(1, EventType.delivered,
              stopId: 'a', state: OutboxEventState.acked),
        ],
      );
      expect(view.stopById('a')!.status, StopStatus.completed);
      expect(view.stopById('a')!.hasPendingSync, isFalse);
    });

    test('failed sets the failure reason', () {
      final DriverRoute view = applyLocalEvents(
        routeOf(<DriverStop>[stop('a', 1)]),
        <OutboxEvent>[
          ev(1, EventType.failed,
              stopId: 'a',
              payload: <String, dynamic>{'reason': 'customer_absent'}),
        ],
      );
      expect(view.stopById('a')!.status, StopStatus.failed);
      expect(view.stopById('a')!.failureReason, 'customer_absent');
    });

    test('cod_collected marks COD as collected locally', () {
      final DriverRoute base = routeOf(<DriverStop>[stop('a', 1, cod: 150000)]);
      expect(base.stopById('a')!.needsCodCollection, isTrue);
      final DriverRoute view = applyLocalEvents(base, <OutboxEvent>[
        ev(1, EventType.codCollected,
            stopId: 'a',
            payload: <String, dynamic>{'amount': 150000, 'method': 'cash'}),
      ]);
      expect(view.stopById('a')!.codCollectedLocally, isTrue);
      expect(view.stopById('a')!.needsCodCollection, isFalse);
    });

    test('a late local event never moves a finished stop backwards', () {
      final DriverRoute view = applyLocalEvents(
        routeOf(<DriverStop>[stop('a', 1, status: StopStatus.completed)]),
        <OutboxEvent>[ev(1, EventType.arrived, stopId: 'a')],
      );
      expect(view.stopById('a')!.status, StopStatus.completed);
    });

    test('events are applied in outbox (seq) order', () {
      final DriverRoute view = applyLocalEvents(
        routeOf(<DriverStop>[stop('a', 1)]),
        <OutboxEvent>[
          ev(2, EventType.delivered, stopId: 'a'),
          ev(1, EventType.arrived, stopId: 'a'),
        ],
      );
      expect(view.stopById('a')!.status, StopStatus.completed);
      expect(view.stopById('a')!.actualArrival, DateTime.utc(2026, 10, 5, 2, 1));
    });

    test('stop_swap reassigns the sequence slots of the listed stops', () {
      final DriverRoute view = applyLocalEvents(
        routeOf(<DriverStop>[
          stop('a', 1, status: StopStatus.completed),
          stop('b', 2),
          stop('c', 3),
          stop('d', 4),
        ]),
        <OutboxEvent>[
          ev(1, EventType.stopSwap, payload: <String, dynamic>{
            'sequence': <String>['d', 'b', 'c'],
            'reason_code': 'traffic',
          }),
        ],
      );
      expect(view.route.stops.map((DriverStop s) => s.id),
          <String>['a', 'd', 'b', 'c']);
      expect(view.route.stops.map((DriverStop s) => s.sequence),
          <int>[1, 2, 3, 4]);
    });

    test('events for stops that are no longer in the route are ignored', () {
      final DriverRoute view = applyLocalEvents(
        routeOf(<DriverStop>[stop('a', 1)]),
        <OutboxEvent>[ev(1, EventType.delivered, stopId: 'gone')],
      );
      expect(view.route.stops.single.status, StopStatus.pending);
    });

    test('departed finishes a depot reload stop locally', () {
      final DriverRoute view = applyLocalEvents(
        routeOf(<DriverStop>[
          stop('depot', 1,
              kind: StopKind.depotReload, status: StopStatus.arrived),
        ]),
        <OutboxEvent>[ev(1, EventType.departed, stopId: 'depot')],
      );
      expect(view.stopById('depot')!.status, StopStatus.completed);
    });
  });

  group('computeProgress', () {
    test('counts customer work only and finds the next open stop', () {
      final RouteProgress p = computeProgress(<DriverStop>[
        stop('a', 1, status: StopStatus.completed),
        stop('brk', 2, kind: StopKind.breakStop),
        stop('b', 3, status: StopStatus.failed),
        stop('c', 4),
        stop('x', 5, status: StopStatus.cancelled),
      ]);
      expect(p.total, 3);
      expect(p.done, 2);
      expect(p.next?.id, 'c');
      expect(p.allDone, isFalse);
    });

    test('a departed depot stop (server keeps it arrived) is not "next"', () {
      final RouteProgress p = computeProgress(<DriverStop>[
        stop('depot', 1,
            kind: StopKind.depotReload,
            status: StopStatus.arrived,
            departedAt: DateTime.utc(2026, 10, 5, 3)),
        stop('c', 2),
      ]);
      expect(p.next?.id, 'c');
    });

    test('all done', () {
      final RouteProgress p = computeProgress(<DriverStop>[
        stop('a', 1, status: StopStatus.completed),
        stop('b', 2, status: StopStatus.skipped),
      ]);
      expect(p.allDone, isTrue);
      expect(p.next, isNull);
    });
  });

  group('changesSince (LG-FR-35 banner)', () {
    test('first load shows nothing', () {
      expect(changesSince(null, routeOf(<DriverStop>[stop('a', 1)])), isEmpty);
    });

    test('same version shows nothing', () {
      final DriverRoute r = routeOf(<DriverStop>[stop('a', 1)], version: 3);
      expect(changesSince(r, r), isEmpty);
    });

    test('uses the server changes newer than the previous version', () {
      final DriverRoute previous =
          routeOf(<DriverStop>[stop('a', 1)], version: 2);
      final DriverRoute current = DriverRoute(
        route: RouteInfo(
          id: 'r1',
          version: 4,
          status: 'in_progress',
          stops: <DriverStop>[stop('a', 1), stop('b', 2)],
        ),
        depot: const DepotInfo(name: 'Depot'),
        changes: <RouteChange>[
          RouteChange(
              version: 4,
              at: DateTime.utc(2026, 10, 5, 4),
              explanation: 'Jl. Asia Afrika macet',
              added: const <String>['b']),
          RouteChange(version: 2, at: DateTime.utc(2026, 10, 5, 2)),
          RouteChange(version: 3, at: DateTime.utc(2026, 10, 5, 3)),
        ],
      );
      final List<RouteChange> changes = changesSince(previous, current);
      expect(changes.map((RouteChange c) => c.version), <int>[3, 4]);
      expect(changes.last.explanation, 'Jl. Asia Afrika macet');
    });

    test('derives added/removed stops when the server sent no changes', () {
      final DriverRoute previous =
          routeOf(<DriverStop>[stop('a', 1), stop('b', 2)], version: 1);
      final DriverRoute current =
          routeOf(<DriverStop>[stop('a', 1), stop('c', 2)], version: 2);
      final RouteChange change = changesSince(previous, current).single;
      expect(change.version, 2);
      expect(change.added, <String>['c']);
      expect(change.removed, <String>['b']);
    });
  });

  group('stop swap sequence', () {
    test('swap candidates are exactly the pending/en-route stops', () {
      final List<DriverStop> stops = <DriverStop>[
        stop('done', 1, status: StopStatus.completed),
        stop('here', 2, status: StopStatus.arrived),
        stop('next', 3, status: StopStatus.enRoute, frozen: true),
        stop('b', 4),
        stop('brk', 5, kind: StopKind.breakStop),
        stop('c', 6, locked: true),
        stop('d', 7),
      ];
      expect(swapCandidates(stops).map((DriverStop s) => s.id),
          <String>['next', 'b', 'brk', 'c', 'd']);
    });

    test('movable excludes frozen, locked, arrived, breaks and depot reloads',
        () {
      expect(isMovableStop(stop('a', 1)), isTrue);
      expect(isMovableStop(stop('a', 1, status: StopStatus.enRoute)), isTrue);
      expect(isMovableStop(stop('a', 1, frozen: true)), isFalse);
      expect(isMovableStop(stop('a', 1, locked: true)), isFalse);
      expect(isMovableStop(stop('a', 1, status: StopStatus.arrived)), isFalse);
      expect(isMovableStop(stop('a', 1, kind: StopKind.breakStop)), isFalse);
      expect(isMovableStop(stop('a', 1, kind: StopKind.depotReload)), isFalse);
      expect(isMovableStop(stop('a', 1, status: StopStatus.completed)), isFalse);
    });

    test('fixed stops keep their positions in the merged sequence', () {
      final List<String> merged = mergeSequence(
        remainingOrder: <String>['a', 'b', 'c', 'd', 'e'],
        fixedIds: <String>{'a', 'd'},
        newMovableOrder: <String>['e', 'c', 'b'],
      );
      expect(merged, <String>['a', 'e', 'c', 'd', 'b']);
    });

    test('merged sequence contains every candidate exactly once', () {
      final List<DriverStop> stops = <DriverStop>[
        stop('next', 1, status: StopStatus.enRoute, frozen: true),
        stop('b', 2),
        stop('brk', 3, kind: StopKind.breakStop),
        stop('c', 4),
        stop('d', 5),
      ];
      final List<DriverStop> candidates = swapCandidates(stops);
      final List<DriverStop> movable = candidates.where(isMovableStop).toList();
      final List<String> merged = mergeSequence(
        remainingOrder: candidates.map((DriverStop s) => s.id).toList(),
        fixedIds: candidates
            .where((DriverStop s) => !isMovableStop(s))
            .map((DriverStop s) => s.id)
            .toSet(),
        newMovableOrder:
            movable.reversed.map((DriverStop s) => s.id).toList(),
      );
      expect(merged, <String>['next', 'd', 'brk', 'c', 'b']);
      expect(merged.toSet(),
          candidates.map((DriverStop s) => s.id).toSet());
    });
  });
}
