import 'dart:convert';

import '../api/models.dart';
import '../util/json.dart';

/// Lifecycle of an outbox event row.
abstract final class OutboxEventState {
  /// Not yet acknowledged by the server; will be (re)sent.
  static const String pending = 'pending';

  /// Accepted/duplicate on the server. Kept only as an optimistic overlay
  /// until the next successful route fetch, then deleted.
  static const String acked = 'acked';
}

/// Lifecycle of a proof-of-delivery file.
abstract final class PodStatus {
  static const String pending = 'pending';
  static const String uploaded = 'uploaded';

  /// Permanently refused (400/404/413/422). File kept until the driver
  /// retries or discards it in "Sync problems".
  static const String failed = 'failed';
}

/// Kinds of entries in the "Sync problems" screen.
abstract final class ProblemKind {
  static const String eventRejected = 'event_rejected';
  static const String eventConflict = 'event_conflict';
  static const String podFailed = 'pod_failed';
}

/// One driver event waiting in (or acknowledged from) the outbox.
///
/// [body] is the complete `DriverEventIn` JSON exactly as it will be sent
/// (with the original `occurred_at`).
class OutboxEvent {
  const OutboxEvent({
    required this.seq,
    required this.clientEventId,
    required this.userId,
    required this.type,
    required this.occurredAt,
    required this.body,
    this.stopId,
    this.dependsOn = const <String>[],
    this.state = OutboxEventState.pending,
    this.attempts = 0,
    this.lastError,
    this.createdAt,
    this.ackedAt,
  });

  factory OutboxEvent.fromRow(Map<String, Object?> row) {
    return OutboxEvent(
      seq: asInt(row['seq']),
      clientEventId: asString(row['client_event_id']),
      userId: asString(row['user_id']),
      type: asString(row['type']),
      stopId: asStringOrNull(row['stop_id']),
      occurredAt: DateTime.fromMillisecondsSinceEpoch(
          asInt(row['occurred_ms']),
          isUtc: true),
      body: _decodeMap(row['body']),
      dependsOn: _decodeList(row['depends_on']),
      state: asString(row['state'], OutboxEventState.pending),
      attempts: asInt(row['attempts']),
      lastError: asStringOrNull(row['last_error']),
      createdAt: _msOrNull(row['created_ms']),
      ackedAt: _msOrNull(row['acked_ms']),
    );
  }

  /// FIFO position (SQLite AUTOINCREMENT).
  final int seq;
  final String clientEventId;
  final String userId;
  final String type;
  final String? stopId;
  final DateTime occurredAt;
  final Map<String, dynamic> body;

  /// client_pod_ids that must be uploaded before this event is sent.
  final List<String> dependsOn;
  final String state;
  final int attempts;
  final String? lastError;
  final DateTime? createdAt;
  final DateTime? ackedAt;

  bool get isPending => state == OutboxEventState.pending;

  Map<String, dynamic> get payload => asMap(body['payload']);

  /// The body to send. `pod_ids` that were permanently refused (or whose
  /// file was discarded) are removed so the server can still evaluate the
  /// remaining proof (e.g. recipient_name).
  Map<String, dynamic> bodyForSend(Set<String> droppedPodIds) {
    if (droppedPodIds.isEmpty) return body;
    final Map<String, dynamic> p = Map<String, dynamic>.of(payload);
    final List<String> podIds = asStringList(p['pod_ids']);
    if (podIds.isEmpty) return body;
    p['pod_ids'] =
        podIds.where((String id) => !droppedPodIds.contains(id)).toList();
    return Map<String, dynamic>.of(body)..['payload'] = p;
  }

  /// Builds a contract `DriverEventIn` JSON map.
  static Map<String, dynamic> buildBody({
    required String clientEventId,
    required String type,
    required DateTime occurredAt,
    String? stopId,
    Map<String, dynamic>? location,
    Map<String, dynamic>? payload,
  }) {
    return <String, dynamic>{
      'client_event_id': clientEventId,
      'type': type,
      'occurred_at': iso(occurredAt),
      'stop_id': stopId,
      'location': location,
      'payload': payload ?? <String, dynamic>{},
    };
  }

  /// `{ lat, lng, accuracy_m? }` for [DriverEventIn.location].
  static Map<String, dynamic>? locationJson(
      double? lat, double? lng, double? accuracyM) {
    if (lat == null || lng == null) return null;
    return <String, dynamic>{
      'lat': lat,
      'lng': lng,
      if (accuracyM != null) 'accuracy_m': accuracyM,
    };
  }
}

/// A photo or signature file waiting for `POST /driver/pod`.
class OutboxPod {
  const OutboxPod({
    required this.clientPodId,
    required this.userId,
    required this.stopId,
    required this.kind,
    required this.filePath,
    required this.takenAt,
    this.lat,
    this.lng,
    this.status = PodStatus.pending,
    this.serverPodId,
    this.quality,
    this.attempts = 0,
    this.lastError,
    this.createdAt,
  });

  factory OutboxPod.fromRow(Map<String, Object?> row) {
    final Object? q = row['quality'];
    return OutboxPod(
      clientPodId: asString(row['client_pod_id']),
      userId: asString(row['user_id']),
      stopId: asString(row['stop_id']),
      kind: asString(row['kind']),
      filePath: asString(row['file_path']),
      takenAt: DateTime.fromMillisecondsSinceEpoch(asInt(row['taken_ms']),
          isUtc: true),
      lat: asDoubleOrNull(row['lat']),
      lng: asDoubleOrNull(row['lng']),
      status: asString(row['status'], PodStatus.pending),
      serverPodId: asStringOrNull(row['server_pod_id']),
      quality: q is String && q.isNotEmpty
          ? PodQuality.fromJson(_decodeMap(q))
          : null,
      attempts: asInt(row['attempts']),
      lastError: asStringOrNull(row['last_error']),
      createdAt: _msOrNull(row['created_ms']),
    );
  }

  final String clientPodId;
  final String userId;
  final String stopId;

  /// 'photo' | 'signature'
  final String kind;
  final String filePath;
  final DateTime takenAt;
  final double? lat;
  final double? lng;
  final String status;
  final String? serverPodId;
  final PodQuality? quality;
  final int attempts;
  final String? lastError;
  final DateTime? createdAt;
}

/// An entry of the "Sync problems" screen.
class SyncProblem {
  const SyncProblem({
    required this.id,
    required this.userId,
    required this.kind,
    required this.createdAt,
    this.refId,
    this.eventType,
    this.stopId,
    this.code,
    this.message,
  });

  factory SyncProblem.fromRow(Map<String, Object?> row) => SyncProblem(
        id: asInt(row['id']),
        userId: asString(row['user_id']),
        kind: asString(row['kind']),
        refId: asStringOrNull(row['ref_id']),
        eventType: asStringOrNull(row['event_type']),
        stopId: asStringOrNull(row['stop_id']),
        code: asStringOrNull(row['code']),
        message: asStringOrNull(row['message']),
        createdAt: DateTime.fromMillisecondsSinceEpoch(
            asInt(row['created_ms']),
            isUtc: true),
      );

  final int id;
  final String userId;
  final String kind;

  /// client_event_id or client_pod_id.
  final String? refId;
  final String? eventType;
  final String? stopId;
  final String? code;
  final String? message;
  final DateTime createdAt;
}

/// Counts shown by the sync indicator.
class OutboxCounts {
  const OutboxCounts({
    this.events = 0,
    this.pods = 0,
    this.pings = 0,
    this.problems = 0,
  });

  final int events;
  final int pods;
  final int pings;
  final int problems;

  /// Items that still need to reach the server.
  int get unsynced => events + pods + pings;
}

Map<String, dynamic> _decodeMap(Object? raw) {
  if (raw is String && raw.isNotEmpty) {
    try {
      return asMap(jsonDecode(raw));
    } on FormatException {
      return <String, dynamic>{};
    }
  }
  return asMap(raw);
}

List<String> _decodeList(Object? raw) {
  if (raw is String && raw.isNotEmpty) {
    try {
      return asStringList(jsonDecode(raw));
    } on FormatException {
      return const <String>[];
    }
  }
  return asStringList(raw);
}

DateTime? _msOrNull(Object? raw) {
  final int? ms = asIntOrNull(raw);
  return ms == null ? null : DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true);
}
