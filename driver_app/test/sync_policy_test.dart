import 'dart:math' as math;

import 'package:driver_app/src/api/api_exception.dart';
import 'package:driver_app/src/api/models.dart';
import 'package:driver_app/src/data/outbox_models.dart';
import 'package:driver_app/src/data/sync_policy.dart';
import 'package:flutter_test/flutter_test.dart';

OutboxEvent ev(
  int seq,
  String type, {
  List<String> dependsOn = const <String>[],
  Map<String, dynamic>? payload,
}) {
  final DateTime at = DateTime.utc(2026, 10, 5, 1, 0, seq);
  return OutboxEvent(
    seq: seq,
    clientEventId: 'e$seq',
    userId: 'u1',
    type: type,
    stopId: 's$seq',
    occurredAt: at,
    body: OutboxEvent.buildBody(
      clientEventId: 'e$seq',
      type: type,
      occurredAt: at,
      stopId: 's$seq',
      payload: payload,
    ),
    dependsOn: dependsOn,
  );
}

DriverEventResult result(String id, String status) =>
    DriverEventResult(clientEventId: id, status: status);

void main() {
  group('BackoffPolicy', () {
    const BackoffPolicy policy = BackoffPolicy(
      base: Duration(seconds: 5),
      max: Duration(minutes: 10),
    );

    test('no failures means no delay', () {
      expect(policy.ceilingFor(0), Duration.zero);
      expect(policy.delayFor(0, math.Random(1)), Duration.zero);
    });

    test('ceiling doubles per failure and is capped', () {
      expect(policy.ceilingFor(1), const Duration(seconds: 5));
      expect(policy.ceilingFor(2), const Duration(seconds: 10));
      expect(policy.ceilingFor(3), const Duration(seconds: 20));
      expect(policy.ceilingFor(7), const Duration(seconds: 320));
      expect(policy.ceilingFor(8), const Duration(minutes: 10));
      expect(policy.ceilingFor(1000), const Duration(minutes: 10));
    });

    test('jittered delay stays within [ceiling/2, ceiling]', () {
      final math.Random random = math.Random(42);
      for (int failures = 1; failures <= 12; failures++) {
        final int ceiling = policy.ceilingFor(failures).inMilliseconds;
        for (int i = 0; i < 50; i++) {
          final int d = policy.delayFor(failures, random).inMilliseconds;
          expect(d, greaterThanOrEqualTo(ceiling ~/ 2));
          expect(d, lessThanOrEqualTo(ceiling));
        }
      }
    });

    test('jitter actually varies', () {
      final math.Random random = math.Random(7);
      final Set<int> values = <int>{
        for (int i = 0; i < 20; i++) policy.delayFor(4, random).inMilliseconds,
      };
      expect(values.length, greaterThan(1));
    });
  });

  group('planEventBatch', () {
    test('sends everything FIFO in one batch when possible', () {
      final List<OutboxEvent> fifo = <OutboxEvent>[
        ev(1, EventType.shiftStart),
        ev(2, EventType.arrived),
        ev(3, EventType.delivered),
      ];
      final EventBatchPlan plan =
          planEventBatch(fifo, pendingPodIds: <String>{});
      expect(plan.events.map((OutboxEvent e) => e.seq), <int>[1, 2, 3]);
      expect(plan.flushPingsUpTo, isNull);
      expect(plan.blockedByPods, isFalse);
    });

    test('respects the 200 events limit', () {
      final List<OutboxEvent> fifo = <OutboxEvent>[
        for (int i = 1; i <= 250; i++) ev(i, EventType.arrived),
      ];
      final EventBatchPlan plan =
          planEventBatch(fifo, pendingPodIds: <String>{}, maxBatch: 200);
      expect(plan.events, hasLength(200));
      expect(plan.events.first.seq, 1);
      expect(plan.events.last.seq, 200);
    });

    test('stops before an event that waits for a POD upload', () {
      final List<OutboxEvent> fifo = <OutboxEvent>[
        ev(1, EventType.arrived),
        ev(2, EventType.delivered, dependsOn: <String>['pod-a']),
        ev(3, EventType.arrived),
      ];
      final EventBatchPlan plan =
          planEventBatch(fifo, pendingPodIds: <String>{'pod-a'});
      expect(plan.events.map((OutboxEvent e) => e.seq), <int>[1]);
      expect(plan.blockedByPods, isFalse);
    });

    test('head of the queue waiting for a POD blocks everything', () {
      final List<OutboxEvent> fifo = <OutboxEvent>[
        ev(1, EventType.delivered, dependsOn: <String>['pod-a']),
        ev(2, EventType.arrived),
      ];
      final EventBatchPlan plan =
          planEventBatch(fifo, pendingPodIds: <String>{'pod-a'});
      expect(plan.isEmpty, isTrue);
      expect(plan.blockedByPods, isTrue);
    });

    test('uploaded or failed PODs do not block', () {
      final List<OutboxEvent> fifo = <OutboxEvent>[
        ev(1, EventType.delivered, dependsOn: <String>['pod-a', 'pod-b']),
      ];
      final EventBatchPlan plan =
          planEventBatch(fifo, pendingPodIds: <String>{'other'});
      expect(plan.events, hasLength(1));
    });

    test('shift_end is sent alone, after flushing its pings', () {
      final List<OutboxEvent> fifo = <OutboxEvent>[
        ev(1, EventType.delivered),
        ev(2, EventType.shiftEnd),
        ev(3, EventType.shiftStart),
      ];
      final EventBatchPlan first =
          planEventBatch(fifo, pendingPodIds: <String>{});
      expect(first.events.map((OutboxEvent e) => e.seq), <int>[1]);
      expect(first.flushPingsUpTo, isNull);

      final EventBatchPlan second =
          planEventBatch(fifo.sublist(1), pendingPodIds: <String>{});
      expect(second.events.map((OutboxEvent e) => e.seq), <int>[2]);
      expect(second.flushPingsUpTo, fifo[1].occurredAt);
    });

    test('a batch size below one is treated as one', () {
      final EventBatchPlan plan = planEventBatch(
        <OutboxEvent>[ev(1, EventType.arrived), ev(2, EventType.arrived)],
        pendingPodIds: <String>{},
        maxBatch: 0,
      );
      expect(plan.events, hasLength(1));
    });
  });

  group('canSendPings', () {
    test('pings wait for a pending shift_start', () {
      expect(canSendPings(<OutboxEvent>[ev(1, EventType.shiftStart)]), isFalse);
      expect(canSendPings(<OutboxEvent>[ev(1, EventType.arrived)]), isTrue);
      expect(canSendPings(const <OutboxEvent>[]), isTrue);
    });
  });

  group('evaluateEventResults', () {
    test('maps every status to the right action', () {
      final List<OutboxEvent> sent = <OutboxEvent>[
        ev(1, EventType.arrived),
        ev(2, EventType.delivered),
        ev(3, EventType.failed),
        ev(4, EventType.arrived),
        ev(5, EventType.arrived),
        ev(6, EventType.arrived),
      ];
      final EventResultsOutcome outcome = evaluateEventResults(
        sent,
        <DriverEventResult>[
          result('e1', 'accepted'),
          result('e2', 'duplicate'),
          result('e3', 'rejected'),
          result('e4', 'conflict'),
          result('e6', 'something_new'),
          // e5: no result at all
        ],
      );
      expect(outcome.acked.map((OutboxEvent e) => e.seq), <int>[1, 2]);
      expect(outcome.rejected.single.key.seq, 3);
      expect(outcome.conflicts.single.key.seq, 4);
      expect(outcome.retry.map((OutboxEvent e) => e.seq), <int>[5, 6]);
      expect(outcome.needsRouteRefresh, isTrue);
    });

    test('no conflict means no forced refresh', () {
      final EventResultsOutcome outcome = evaluateEventResults(
        <OutboxEvent>[ev(1, EventType.arrived)],
        <DriverEventResult>[result('e1', 'accepted')],
      );
      expect(outcome.needsRouteRefresh, isFalse);
      expect(outcome.retry, isEmpty);
    });

    test('actionForStatus', () {
      expect(actionForStatus('accepted'), ResultAction.ack);
      expect(actionForStatus('duplicate'), ResultAction.ack);
      expect(actionForStatus('rejected'), ResultAction.reject);
      expect(actionForStatus('conflict'), ResultAction.conflict);
      expect(actionForStatus(''), ResultAction.retry);
    });
  });

  group('classifyFailure', () {
    test('transport problems and 5xx are transient', () {
      expect(classifyFailure(const ApiException.network()),
          FailureKind.transient);
      expect(classifyFailure(const ApiException.timeout()),
          FailureKind.transient);
      for (final int s in <int>[408, 429, 500, 502, 503]) {
        expect(classifyFailure(ApiException(code: 'x', statusCode: s)),
            FailureKind.transient,
            reason: 'status $s');
      }
    });

    test('client errors', () {
      expect(classifyFailure(const ApiException(code: 'x', statusCode: 401)),
          FailureKind.auth);
      expect(classifyFailure(const ApiException(code: 'x', statusCode: 403)),
          FailureKind.forbidden);
      expect(classifyFailure(const ApiException(code: 'x', statusCode: 413)),
          FailureKind.tooLarge);
      for (final int s in <int>[400, 409, 422]) {
        expect(classifyFailure(ApiException(code: 'x', statusCode: s)),
            FailureKind.invalidPayload);
      }
      // A wrong base URL must never make the app drop queued data.
      expect(classifyFailure(const ApiException(code: 'x', statusCode: 404)),
          FailureKind.endpoint);
    });

    test('POD failures that mark the file as failed', () {
      expect(isPermanentPodFailure(const ApiException(code: 'x', statusCode: 413)),
          isTrue);
      expect(isPermanentPodFailure(const ApiException(code: 'x', statusCode: 422)),
          isTrue);
      expect(isPermanentPodFailure(const ApiException(code: 'x', statusCode: 500)),
          isFalse);
      expect(isPermanentPodFailure(const ApiException.network()), isFalse);
    });
  });

  group('OutboxEvent.bodyForSend', () {
    test('drops refused POD ids but keeps the rest of the payload', () {
      final OutboxEvent e = ev(
        1,
        EventType.delivered,
        dependsOn: <String>['a', 'b'],
        payload: <String, dynamic>{
          'recipient_name': 'Budi',
          'pod_ids': <String>['a', 'b'],
        },
      );
      final Map<String, dynamic> body = e.bodyForSend(<String>{'b'});
      final Map<String, dynamic> payload =
          body['payload'] as Map<String, dynamic>;
      expect(payload['pod_ids'], <String>['a']);
      expect(payload['recipient_name'], 'Budi');
      // The stored body is not modified.
      expect((e.payload['pod_ids'] as List<dynamic>).length, 2);
    });

    test('keeps the original occurred_at', () {
      final OutboxEvent e = ev(9, EventType.arrived);
      expect(e.bodyForSend(<String>{})['occurred_at'],
          '2026-10-05T01:00:09.000Z');
    });
  });
}
