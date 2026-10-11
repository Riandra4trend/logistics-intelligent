import 'dart:convert';

import 'package:sqflite/sqflite.dart';
import 'package:uuid/uuid.dart';

import '../api/models.dart';
import '../util/json.dart';
import 'outbox_models.dart';

/// A driver event to be written to the outbox.
class NewEvent {
  NewEvent({
    required this.type,
    required this.occurredAt,
    this.stopId,
    this.location,
    this.payload,
    this.dependsOn = const <String>[],
    String? clientEventId,
  }) : clientEventId = clientEventId ?? const Uuid().v4();

  final String clientEventId;
  final String type;
  final DateTime occurredAt;
  final String? stopId;
  final Map<String, dynamic>? location;
  final Map<String, dynamic>? payload;

  /// client_pod_ids that must be uploaded before this event is sent.
  final List<String> dependsOn;

  Map<String, dynamic> toBody() => OutboxEvent.buildBody(
        clientEventId: clientEventId,
        type: type,
        occurredAt: occurredAt,
        stopId: stopId,
        location: location,
        payload: payload,
      );
}

/// A queued ping row.
class QueuedPing {
  const QueuedPing(this.id, this.ping);

  final int id;
  final PingIn ping;
}

/// Data access for the offline outbox. Every driver action is written here
/// FIRST; the [SyncService] drains it FIFO when online.
class Outbox {
  Outbox(this._db);

  final Database _db;

  int get _nowMs => DateTime.now().millisecondsSinceEpoch;

  static String _placeholders(int n) => List<String>.filled(n, '?').join(',');

  // ------------------------------------------------------------------ events

  /// Inserts [events] atomically (all or nothing), in the given order.
  Future<void> addEvents(String userId, List<NewEvent> events) async {
    if (events.isEmpty) return;
    await _db.transaction((Transaction txn) async {
      for (final NewEvent e in events) {
        await txn.insert(
          'outbox_events',
          <String, Object?>{
            'client_event_id': e.clientEventId,
            'user_id': userId,
            'type': e.type,
            'stop_id': e.stopId,
            'occurred_ms': e.occurredAt.millisecondsSinceEpoch,
            'body': jsonEncode(e.toBody()),
            'depends_on': jsonEncode(e.dependsOn),
            'state': OutboxEventState.pending,
            'attempts': 0,
            'created_ms': _nowMs,
          },
          conflictAlgorithm: ConflictAlgorithm.ignore,
        );
      }
    });
  }

  Future<List<OutboxEvent>> pendingEvents(String userId, {int? limit}) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'outbox_events',
      where: 'user_id = ? AND state = ?',
      whereArgs: <Object?>[userId, OutboxEventState.pending],
      orderBy: 'seq ASC',
      limit: limit,
    );
    return rows.map(OutboxEvent.fromRow).toList();
  }

  /// Pending + acknowledged-but-not-yet-refreshed events (optimistic view).
  Future<List<OutboxEvent>> overlayEvents(String userId) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'outbox_events',
      where: 'user_id = ?',
      whereArgs: <Object?>[userId],
      orderBy: 'seq ASC',
    );
    return rows.map(OutboxEvent.fromRow).toList();
  }

  Future<void> markAcked(List<String> clientEventIds) async {
    if (clientEventIds.isEmpty) return;
    await _db.update(
      'outbox_events',
      <String, Object?>{
        'state': OutboxEventState.acked,
        'acked_ms': _nowMs,
        'last_error': null,
      },
      where: 'client_event_id IN (${_placeholders(clientEventIds.length)})',
      whereArgs: clientEventIds,
    );
  }

  Future<void> removeEvents(List<String> clientEventIds) async {
    if (clientEventIds.isEmpty) return;
    await _db.delete(
      'outbox_events',
      where: 'client_event_id IN (${_placeholders(clientEventIds.length)})',
      whereArgs: clientEventIds,
    );
  }

  Future<void> recordEventFailure(
      List<String> clientEventIds, String error) async {
    if (clientEventIds.isEmpty) return;
    await _db.rawUpdate(
      'UPDATE outbox_events SET attempts = attempts + 1, last_error = ? '
      'WHERE client_event_id IN (${_placeholders(clientEventIds.length)})',
      <Object?>[error, ...clientEventIds],
    );
  }

  /// Drops acknowledged events once a route fetched after them is cached.
  Future<void> purgeAckedBefore(String userId, DateTime before) async {
    await _db.delete(
      'outbox_events',
      where: 'user_id = ? AND state = ? AND acked_ms <= ?',
      whereArgs: <Object?>[
        userId,
        OutboxEventState.acked,
        before.millisecondsSinceEpoch,
      ],
    );
  }

  // -------------------------------------------------------------------- pods

  Future<void> addPod(OutboxPod pod) async {
    await _db.insert(
      'outbox_pods',
      <String, Object?>{
        'client_pod_id': pod.clientPodId,
        'user_id': pod.userId,
        'stop_id': pod.stopId,
        'kind': pod.kind,
        'file_path': pod.filePath,
        'taken_ms': pod.takenAt.millisecondsSinceEpoch,
        'lat': pod.lat,
        'lng': pod.lng,
        'status': PodStatus.pending,
        'attempts': 0,
        'created_ms': _nowMs,
      },
      conflictAlgorithm: ConflictAlgorithm.ignore,
    );
  }

  Future<OutboxPod?> pod(String clientPodId) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'outbox_pods',
      where: 'client_pod_id = ?',
      whereArgs: <Object?>[clientPodId],
      limit: 1,
    );
    return rows.isEmpty ? null : OutboxPod.fromRow(rows.first);
  }

  Future<List<OutboxPod>> podsWithStatus(String userId, String status) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'outbox_pods',
      where: 'user_id = ? AND status = ?',
      whereArgs: <Object?>[userId, status],
      orderBy: 'created_ms ASC',
    );
    return rows.map(OutboxPod.fromRow).toList();
  }

  Future<List<OutboxPod>> allPods(String userId) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'outbox_pods',
      where: 'user_id = ?',
      whereArgs: <Object?>[userId],
      orderBy: 'created_ms ASC',
    );
    return rows.map(OutboxPod.fromRow).toList();
  }

  Future<Set<String>> pendingPodIds(String userId) async =>
      (await podsWithStatus(userId, PodStatus.pending))
          .map((OutboxPod p) => p.clientPodId)
          .toSet();

  Future<Set<String>> failedPodIds(String userId) async =>
      (await podsWithStatus(userId, PodStatus.failed))
          .map((OutboxPod p) => p.clientPodId)
          .toSet();

  Future<void> markPodUploaded(
      String clientPodId, String serverPodId, PodQuality quality) async {
    await _db.update(
      'outbox_pods',
      <String, Object?>{
        'status': PodStatus.uploaded,
        'server_pod_id': serverPodId,
        'quality': jsonEncode(quality.toJson()),
        'last_error': null,
      },
      where: 'client_pod_id = ?',
      whereArgs: <Object?>[clientPodId],
    );
  }

  Future<void> markPodFailed(String clientPodId, String error) async {
    await _db.rawUpdate(
      'UPDATE outbox_pods SET status = ?, attempts = attempts + 1, '
      'last_error = ? WHERE client_pod_id = ?',
      <Object?>[PodStatus.failed, error, clientPodId],
    );
  }

  Future<void> recordPodAttempt(String clientPodId, String error) async {
    await _db.rawUpdate(
      'UPDATE outbox_pods SET attempts = attempts + 1, last_error = ? '
      'WHERE client_pod_id = ?',
      <Object?>[error, clientPodId],
    );
  }

  /// Failed → pending again (driver tapped "Retry upload").
  Future<void> resetPod(String clientPodId) async {
    await _db.update(
      'outbox_pods',
      <String, Object?>{
        'status': PodStatus.pending,
        'attempts': 0,
        'last_error': null,
      },
      where: 'client_pod_id = ?',
      whereArgs: <Object?>[clientPodId],
    );
  }

  /// Deletes the row and returns it (the caller deletes the file).
  Future<OutboxPod?> deletePod(String clientPodId) async {
    final OutboxPod? existing = await pod(clientPodId);
    if (existing == null) return null;
    await _db.delete(
      'outbox_pods',
      where: 'client_pod_id = ?',
      whereArgs: <Object?>[clientPodId],
    );
    return existing;
  }

  Future<List<OutboxPod>> uploadedPodsCreatedBefore(DateTime before) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'outbox_pods',
      where: 'status = ? AND created_ms <= ?',
      whereArgs: <Object?>[
        PodStatus.uploaded,
        before.millisecondsSinceEpoch,
      ],
    );
    return rows.map(OutboxPod.fromRow).toList();
  }

  // ------------------------------------------------------------------- pings

  Future<void> addPing(String userId, PingIn ping) async {
    await _db.insert('ping_queue', <String, Object?>{
      'user_id': userId,
      'ts_ms': ping.ts.millisecondsSinceEpoch,
      'body': jsonEncode(ping.toJson()),
    });
  }

  /// Oldest-first pings, optionally only those recorded up to [upTo].
  Future<List<QueuedPing>> pings(String userId,
      {required int limit, DateTime? upTo}) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'ping_queue',
      where: upTo == null ? 'user_id = ?' : 'user_id = ? AND ts_ms <= ?',
      whereArgs: upTo == null
          ? <Object?>[userId]
          : <Object?>[userId, upTo.millisecondsSinceEpoch],
      orderBy: 'id ASC',
      limit: limit,
    );
    return rows.map((Map<String, Object?> r) {
      Map<String, dynamic> body;
      try {
        body = asMap(jsonDecode(asString(r['body'])));
      } on FormatException {
        body = <String, dynamic>{};
      }
      return QueuedPing(asInt(r['id']), PingIn.fromJson(body));
    }).toList();
  }

  Future<void> deletePings(List<int> ids) async {
    if (ids.isEmpty) return;
    await _db.delete(
      'ping_queue',
      where: 'id IN (${_placeholders(ids.length)})',
      whereArgs: ids,
    );
  }

  Future<DateTime?> oldestPingTime(String userId) async {
    final List<Map<String, Object?>> rows = await _db.rawQuery(
      'SELECT MIN(ts_ms) AS t FROM ping_queue WHERE user_id = ?',
      <Object?>[userId],
    );
    final int? ms = rows.isEmpty ? null : asIntOrNull(rows.first['t']);
    return ms == null
        ? null
        : DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true);
  }

  /// Drops every queued ping of [userId] (server reported off duty).
  Future<void> clearPings(String userId) async {
    await _db.delete('ping_queue',
        where: 'user_id = ?', whereArgs: <Object?>[userId]);
  }

  /// Keeps at most [max] pings per user (drops the oldest).
  Future<void> trimPings(String userId, int max) async {
    await _db.rawDelete(
      'DELETE FROM ping_queue WHERE user_id = ? AND id NOT IN '
      '(SELECT id FROM ping_queue WHERE user_id = ? ORDER BY id DESC LIMIT ?)',
      <Object?>[userId, userId, max],
    );
  }

  // ---------------------------------------------------------------- problems

  Future<void> addProblem({
    required String userId,
    required String kind,
    String? refId,
    String? eventType,
    String? stopId,
    String? code,
    String? message,
  }) async {
    await _db.insert('sync_problems', <String, Object?>{
      'user_id': userId,
      'kind': kind,
      'ref_id': refId,
      'event_type': eventType,
      'stop_id': stopId,
      'code': code,
      'message': message,
      'created_ms': _nowMs,
    });
  }

  Future<List<SyncProblem>> problems(String userId) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'sync_problems',
      where: 'user_id = ?',
      whereArgs: <Object?>[userId],
      orderBy: 'id DESC',
    );
    return rows.map(SyncProblem.fromRow).toList();
  }

  Future<void> deleteProblem(int id) async {
    await _db.delete('sync_problems', where: 'id = ?', whereArgs: <Object?>[id]);
  }

  Future<void> deleteProblemsForRef(String refId) async {
    await _db.delete('sync_problems',
        where: 'ref_id = ?', whereArgs: <Object?>[refId]);
  }

  // ------------------------------------------------------------------ counts

  Future<OutboxCounts> counts(String userId) async {
    final List<Map<String, Object?>> rows = await _db.rawQuery(
      'SELECT '
      '(SELECT COUNT(*) FROM outbox_events WHERE user_id = ? AND state = ?) AS events, '
      '(SELECT COUNT(*) FROM outbox_pods WHERE user_id = ? AND status = ?) AS pods, '
      '(SELECT COUNT(*) FROM ping_queue WHERE user_id = ?) AS pings, '
      '(SELECT COUNT(*) FROM sync_problems WHERE user_id = ?) AS problems',
      <Object?>[
        userId,
        OutboxEventState.pending,
        userId,
        PodStatus.pending,
        userId,
        userId,
      ],
    );
    if (rows.isEmpty) return const OutboxCounts();
    final Map<String, Object?> r = rows.first;
    return OutboxCounts(
      events: asInt(r['events']),
      pods: asInt(r['pods']),
      pings: asInt(r['pings']),
      problems: asInt(r['problems']),
    );
  }
}
