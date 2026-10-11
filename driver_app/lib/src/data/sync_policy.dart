// Pure sync rules (no I/O) so they can be unit tested:
//  * exponential backoff with jitter,
//  * FIFO batch planning with POD dependencies and shift boundaries,
//  * mapping of per-event server results and HTTP failures to actions.

import 'dart:math' as math;

import '../api/api_exception.dart';
import '../api/models.dart';
import 'outbox_models.dart';

/// Exponential backoff with "equal jitter": half of the exponential delay is
/// fixed, the other half random, capped at [max].
class BackoffPolicy {
  const BackoffPolicy({
    this.base = const Duration(seconds: 5),
    this.max = const Duration(minutes: 10),
    this.multiplier = 2.0,
  });

  final Duration base;
  final Duration max;
  final double multiplier;

  /// Upper bound (before jitter) for the given number of consecutive
  /// failures. 0 failures → no delay.
  Duration ceilingFor(int failures) {
    if (failures <= 0) return Duration.zero;
    // Limit the exponent so pow() cannot overflow to infinity.
    final int exponent = math.min(failures - 1, 30);
    final double raw =
        base.inMilliseconds * math.pow(multiplier, exponent).toDouble();
    final double capped = math.min(raw, max.inMilliseconds.toDouble());
    return Duration(milliseconds: capped.round());
  }

  /// Delay before the next attempt: in [ceiling/2, ceiling].
  Duration delayFor(int failures, math.Random random) {
    final int ceiling = ceilingFor(failures).inMilliseconds;
    if (ceiling == 0) return Duration.zero;
    final double half = ceiling / 2;
    return Duration(milliseconds: (half + random.nextDouble() * half).round());
  }
}

/// What to send next from the event outbox.
class EventBatchPlan {
  const EventBatchPlan({
    required this.events,
    this.flushPingsUpTo,
    this.blockedByPods = false,
  });

  /// Consecutive FIFO events to send in one `POST /driver/events`.
  final List<OutboxEvent> events;

  /// Set when the batch starts with `shift_end`: pings recorded up to this
  /// instant must be uploaded first, otherwise the server would reject them
  /// as `off_duty`.
  final DateTime? flushPingsUpTo;

  /// The head of the queue waits for a POD upload (nothing can be sent).
  final bool blockedByPods;

  bool get isEmpty => events.isEmpty;
}

/// Plans the next batch from [pendingFifo] (pending events ordered by seq).
///
/// Rules:
///  * strictly FIFO: stop at the first event whose PODs are still pending
///    (head-of-line blocking keeps the original order on the server);
///  * at most [maxBatch] events (contract: ≤ 200);
///  * `shift_end` is always sent in a batch of its own, after the events
///    before it, so pings of the shift can be flushed in between.
EventBatchPlan planEventBatch(
  List<OutboxEvent> pendingFifo, {
  required Set<String> pendingPodIds,
  int maxBatch = 200,
}) {
  final int limit = maxBatch < 1 ? 1 : maxBatch;
  final List<OutboxEvent> batch = <OutboxEvent>[];
  for (final OutboxEvent e in pendingFifo) {
    final bool waitsForPod = e.dependsOn.any(pendingPodIds.contains);
    if (waitsForPod) {
      return EventBatchPlan(events: batch, blockedByPods: batch.isEmpty);
    }
    if (e.type == EventType.shiftEnd) {
      if (batch.isEmpty) {
        return EventBatchPlan(
          events: <OutboxEvent>[e],
          flushPingsUpTo: e.occurredAt,
        );
      }
      break;
    }
    batch.add(e);
    if (batch.length >= limit) break;
  }
  return EventBatchPlan(events: batch);
}

/// Pings are only accepted for an on-duty shift, so they are held back while
/// a `shift_start` has not reached the server yet.
bool canSendPings(List<OutboxEvent> pendingFifo) =>
    !pendingFifo.any((OutboxEvent e) => e.type == EventType.shiftStart);

/// `POST /driver/pings` → `{accepted: 0, rejected: n, reason: "off_duty"}`:
/// the server has no active shift for the driver. The app then stops
/// sending pings until the next `shift_start` is accepted.
bool isOffDutyResponse(PingsResponse response) =>
    response.accepted == 0 &&
    response.rejected > 0 &&
    response.reason == 'off_duty';

/// Action for one `DriverEventResult.status`.
enum ResultAction {
  /// accepted / duplicate → success, remove from the queue.
  ack,

  /// rejected → will never succeed: remove and show in "Sync problems".
  reject,

  /// conflict → stored but flagged: remove, refresh route, show notice.
  conflict,

  /// No/unknown result → keep and retry later.
  retry,
}

ResultAction actionForStatus(String status) {
  switch (status) {
    case EventResultStatus.accepted:
    case EventResultStatus.duplicate:
      return ResultAction.ack;
    case EventResultStatus.rejected:
      return ResultAction.reject;
    case EventResultStatus.conflict:
      return ResultAction.conflict;
    default:
      return ResultAction.retry;
  }
}

/// Classified results of one events batch.
class EventResultsOutcome {
  const EventResultsOutcome({
    required this.acked,
    required this.rejected,
    required this.conflicts,
    required this.retry,
  });

  final List<OutboxEvent> acked;
  final List<MapEntry<OutboxEvent, DriverEventResult>> rejected;
  final List<MapEntry<OutboxEvent, DriverEventResult>> conflicts;
  final List<OutboxEvent> retry;

  bool get needsRouteRefresh => conflicts.isNotEmpty;
}

EventResultsOutcome evaluateEventResults(
  List<OutboxEvent> sent,
  List<DriverEventResult> results,
) {
  final Map<String, DriverEventResult> byId = <String, DriverEventResult>{
    for (final DriverEventResult r in results) r.clientEventId: r,
  };
  final List<OutboxEvent> acked = <OutboxEvent>[];
  final List<MapEntry<OutboxEvent, DriverEventResult>> rejected =
      <MapEntry<OutboxEvent, DriverEventResult>>[];
  final List<MapEntry<OutboxEvent, DriverEventResult>> conflicts =
      <MapEntry<OutboxEvent, DriverEventResult>>[];
  final List<OutboxEvent> retry = <OutboxEvent>[];

  for (final OutboxEvent e in sent) {
    final DriverEventResult? r = byId[e.clientEventId];
    if (r == null) {
      retry.add(e);
      continue;
    }
    switch (actionForStatus(r.status)) {
      case ResultAction.ack:
        acked.add(e);
      case ResultAction.reject:
        rejected.add(MapEntry<OutboxEvent, DriverEventResult>(e, r));
      case ResultAction.conflict:
        conflicts.add(MapEntry<OutboxEvent, DriverEventResult>(e, r));
      case ResultAction.retry:
        retry.add(e);
    }
  }
  return EventResultsOutcome(
    acked: acked,
    rejected: rejected,
    conflicts: conflicts,
    retry: retry,
  );
}

/// How a failed HTTP call is handled by the sync loop.
enum FailureKind {
  /// No network, timeout, 408/425/429, 5xx → keep, back off, retry.
  transient,

  /// 401 after a failed refresh → stop syncing until the driver signs in.
  auth,

  /// 403 → account not allowed; stop and surface.
  forbidden,

  /// 413 → split the batch / mark the file as failed.
  tooLarge,

  /// 400/409/422 → the payload itself is invalid.
  invalidPayload,

  /// 404/405/other 4xx on a bulk endpoint usually means a wrong server URL:
  /// keep everything and retry with backoff (never drop data for it).
  endpoint,
}

FailureKind classifyFailure(ApiException e) {
  if (e.isTransient) return FailureKind.transient;
  final int? s = e.statusCode;
  if (s == 401) return FailureKind.auth;
  if (s == 403) return FailureKind.forbidden;
  if (s == 413) return FailureKind.tooLarge;
  if (s == 400 || s == 409 || s == 422) return FailureKind.invalidPayload;
  return FailureKind.endpoint;
}

/// POD uploads: these statuses mark the file as permanently failed
/// (kept on the device until the driver retries or discards it).
bool isPermanentPodFailure(ApiException e) {
  final int? s = e.statusCode;
  return s == 400 || s == 404 || s == 409 || s == 413 || s == 415 || s == 422;
}
