// Pure route helpers: optimistic offline overlay, progress, change diff and
// the stop-swap sequence merge. No I/O, unit tested.

import '../api/models.dart';
import '../util/json.dart';
import 'outbox_models.dart';

/// Ranking used so a local event never moves a stop "backwards"
/// (e.g. a late `arrived` must not undo a server-side `completed`).
int _statusRank(String status) {
  switch (status) {
    case StopStatus.arrived:
      return 1;
    case StopStatus.completed:
    case StopStatus.failed:
    case StopStatus.skipped:
    case StopStatus.cancelled:
      return 2;
    default:
      return 0;
  }
}

/// Applies outbox events (pending and recently acknowledged, ordered by seq)
/// on top of the last server route so the driver sees their own actions
/// immediately, also while offline.
DriverRoute applyLocalEvents(DriverRoute route, List<OutboxEvent> events) {
  if (events.isEmpty) return route;
  final Map<String, DriverStop> byId = <String, DriverStop>{
    for (final DriverStop s in route.route.stops) s.id: s,
  };
  final List<OutboxEvent> ordered = List<OutboxEvent>.of(events)
    ..sort((OutboxEvent a, OutboxEvent b) => a.seq.compareTo(b.seq));

  for (final OutboxEvent e in ordered) {
    if (e.type == EventType.stopSwap) {
      _applySwap(byId, asStringList(e.payload['sequence']));
      continue;
    }
    final String? stopId = e.stopId;
    if (stopId == null) continue;
    final DriverStop? stop = byId[stopId];
    if (stop == null) continue; // stop no longer in this route version

    DriverStop updated = stop;
    switch (e.type) {
      case EventType.arrived:
        if (_statusRank(stop.status) < 1) {
          updated = stop.copyWith(
            status: StopStatus.arrived,
            actualArrival: e.occurredAt,
          );
        }
      case EventType.delivered:
      case EventType.pickedUp:
        if (_statusRank(stop.status) < 2) {
          updated = stop.copyWith(
            status: StopStatus.completed,
            actualDeparture: e.occurredAt,
          );
        }
      case EventType.failed:
        if (_statusRank(stop.status) < 2) {
          updated = stop.copyWith(
            status: StopStatus.failed,
            failureReason: asStringOrNull(e.payload['reason']),
            actualDeparture: e.occurredAt,
          );
        }
      case EventType.departed:
        // Depot reload / transfer stops are finished by `departed`.
        if (!stop.isCustomerWork && _statusRank(stop.status) < 2) {
          updated = stop.copyWith(
            status: StopStatus.completed,
            actualDeparture: e.occurredAt,
          );
        } else {
          updated = stop.copyWith(actualDeparture: e.occurredAt);
        }
      case EventType.codCollected:
        updated = stop.copyWith(codCollectedLocally: true);
      default:
        break;
    }
    if (e.isPending) updated = updated.copyWith(hasPendingSync: true);
    byId[stopId] = updated;
  }

  final List<DriverStop> stops = byId.values.toList()
    ..sort((DriverStop a, DriverStop b) => a.sequence.compareTo(b.sequence));
  return route.copyWithStops(stops);
}

/// Re-assigns the sequence numbers currently held by the stops in
/// [newOrder] so that they follow the new order.
void _applySwap(Map<String, DriverStop> byId, List<String> newOrder) {
  final List<String> ids =
      newOrder.where((String id) => byId.containsKey(id)).toList();
  if (ids.length < 2) return;
  final List<int> slots = ids.map((String id) => byId[id]!.sequence).toList()
    ..sort();
  for (int i = 0; i < ids.length; i++) {
    final DriverStop s = byId[ids[i]]!;
    // Do not reorder stops that are already finished on the server.
    if (_statusRank(s.status) >= 2) continue;
    byId[ids[i]] = s.copyWith(sequence: slots[i]);
  }
}

/// Progress summary for the route header.
class RouteProgress {
  const RouteProgress({
    required this.done,
    required this.total,
    this.next,
  });

  final int done;
  final int total;

  /// First remaining stop (by sequence) that is not a planned break.
  final DriverStop? next;

  bool get allDone => total > 0 && done >= total;
}

RouteProgress computeProgress(List<DriverStop> stops) {
  int done = 0;
  int total = 0;
  DriverStop? next;
  for (final DriverStop s in stops) {
    if (s.isCustomerWork && s.status != StopStatus.cancelled) {
      total++;
      if (s.isFinished) done++;
    }
    if (next == null && s.isOpen && s.kind != StopKind.breakStop) {
      next = s;
    }
  }
  return RouteProgress(done: done, total: total, next: next);
}

/// Changes to show when a newer route version arrives (LG-FR-35).
///
/// Uses the server's `changes` newer than [previousVersion]; when the server
/// sent none, a change is derived by comparing the stop ids.
List<RouteChange> changesSince(
  DriverRoute? previous,
  DriverRoute current,
) {
  if (previous == null) return const <RouteChange>[];
  final int previousVersion = previous.route.version;
  if (current.route.version <= previousVersion &&
      current.route.id == previous.route.id) {
    return const <RouteChange>[];
  }
  final List<RouteChange> fromServer = current.changes
      .where((RouteChange c) => c.version > previousVersion)
      .toList()
    ..sort((RouteChange a, RouteChange b) => a.version.compareTo(b.version));
  if (fromServer.isNotEmpty) return fromServer;

  final Set<String> before =
      previous.route.stops.map((DriverStop s) => s.id).toSet();
  final Set<String> after =
      current.route.stops.map((DriverStop s) => s.id).toSet();
  return <RouteChange>[
    RouteChange(
      version: current.route.version,
      at: DateTime.now().toUtc(),
      added: after.difference(before).toList(),
      removed: before.difference(after).toList(),
    ),
  ];
}

/// The stops a `stop_swap.sequence` must contain, in current order.
///
/// The backend validates the sequence as exactly the set of the route's
/// stops that are neither done (completed/failed/cancelled/skipped) nor
/// `arrived`, i.e. status `pending` or `en_route`.
List<DriverStop> swapCandidates(List<DriverStop> stopsInSequence) => stopsInSequence
    .where((DriverStop s) =>
        s.status == StopStatus.pending || s.status == StopStatus.enRoute)
    .toList();

/// A stop the driver may move in "Reorder stops" (UI policy: frozen, locked,
/// planned breaks and depot reloads keep their position).
bool isMovableStop(DriverStop s) =>
    (s.status == StopStatus.pending || s.status == StopStatus.enRoute) &&
    !s.frozen &&
    !s.locked &&
    s.kind != StopKind.breakStop &&
    s.kind != StopKind.depotReload;

/// Full new sequence for the `stop_swap` payload.
///
/// [remainingOrder] is the current order of all swap candidates
/// ([swapCandidates]); fixed stops keep their positions, and the free
/// positions are filled with [newMovableOrder].
List<String> mergeSequence({
  required List<String> remainingOrder,
  required Set<String> fixedIds,
  required List<String> newMovableOrder,
}) {
  final List<String> result = <String>[];
  int next = 0;
  for (final String id in remainingOrder) {
    if (fixedIds.contains(id)) {
      result.add(id);
    } else if (next < newMovableOrder.length) {
      result.add(newMovableOrder[next++]);
    }
  }
  // Defensive: append movable ids that did not fit (should not happen).
  while (next < newMovableOrder.length) {
    result.add(newMovableOrder[next++]);
  }
  return result;
}
