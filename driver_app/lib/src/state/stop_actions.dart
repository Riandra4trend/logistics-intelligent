import 'dart:async';
import 'dart:typed_data';

import 'package:geolocator/geolocator.dart' show Position;
import 'package:uuid/uuid.dart';

import '../api/models.dart';
import '../data/outbox.dart';
import '../data/outbox_models.dart';
import '../data/pod_files.dart';
import '../data/sync_service.dart';
import '../location/tracking_service.dart';
import 'session_controller.dart';

/// COD confirmation captured on the POD screen or the "Collect COD" dialog.
class CodPayment {
  const CodPayment({required this.amount, required this.method});

  final int amount;

  /// 'cash' | 'qris' | 'transfer'
  final String method;
}

/// Stop-level driver actions (LG-FR-50..54). Each action is written to the
/// outbox FIRST (with device time and a location stamp) and synced later;
/// the route view updates optimistically from the outbox.
class StopActions {
  StopActions({
    required SyncService sync,
    required TrackingService tracking,
    required PodFileStore files,
    required SessionController session,
  })  : _sync = sync,
        _tracking = tracking,
        _files = files,
        _session = session;

  final SyncService _sync;
  final TrackingService _tracking;
  final PodFileStore _files;
  final SessionController _session;

  String get _userId {
    final String? uid = _session.userId;
    if (uid == null) throw StateError('No signed-in driver');
    return uid;
  }

  Future<Map<String, dynamic>?> _location() async {
    final Position? p = await _tracking.locationForStamp();
    return p == null
        ? null
        : OutboxEvent.locationJson(p.latitude, p.longitude, p.accuracy);
  }

  Future<void> _enqueue(List<NewEvent> events) => _sync.enqueueEvents(events);

  // ------------------------------------------------------------ stop status

  Future<void> arrived(DriverStop stop) async {
    await _enqueue(<NewEvent>[
      NewEvent(
        type: EventType.arrived,
        occurredAt: DateTime.now().toUtc(),
        stopId: stop.id,
        location: await _location(),
      ),
    ]);
  }

  Future<void> departed(DriverStop stop) async {
    await _enqueue(<NewEvent>[
      NewEvent(
        type: EventType.departed,
        occurredAt: DateTime.now().toUtc(),
        stopId: stop.id,
        location: await _location(),
      ),
    ]);
  }

  Future<void> pickedUp(DriverStop stop, {int? parcels}) async {
    await _enqueue(<NewEvent>[
      NewEvent(
        type: EventType.pickedUp,
        occurredAt: DateTime.now().toUtc(),
        stopId: stop.id,
        location: await _location(),
        payload: <String, dynamic>{if (parcels != null) 'parcels': parcels},
      ),
    ]);
  }

  Future<void> collectCod(DriverStop stop, CodPayment payment) async {
    await _enqueue(<NewEvent>[
      NewEvent(
        type: EventType.codCollected,
        occurredAt: DateTime.now().toUtc(),
        stopId: stop.id,
        location: await _location(),
        payload: <String, dynamic>{
          'amount': payment.amount,
          'method': payment.method,
        },
      ),
    ]);
  }

  // ------------------------------------------------------ proof of delivery

  /// Stores a camera capture as a POD (client_pod_id, time + location stamp)
  /// and starts uploading it immediately when online, so quality feedback
  /// can reach the POD screen.
  Future<OutboxPod> addPhoto(DriverStop stop, String capturedPath) async {
    final String id = const Uuid().v4();
    final String path = await _files.importPhoto(capturedPath, id);
    return _addPod(stop, id, PodKind.photo, path);
  }

  Future<OutboxPod> addSignature(DriverStop stop, Uint8List png) async {
    final String id = const Uuid().v4();
    final String path = await _files.writeSignature(png, id);
    return _addPod(stop, id, PodKind.signature, path);
  }

  Future<OutboxPod> _addPod(
      DriverStop stop, String id, String kind, String path) async {
    final Position? p = await _tracking.locationForStamp();
    final OutboxPod pod = OutboxPod(
      clientPodId: id,
      userId: _userId,
      stopId: stop.id,
      kind: kind,
      filePath: path,
      takenAt: DateTime.now().toUtc(),
      lat: p?.latitude,
      lng: p?.longitude,
    );
    await _sync.addPod(pod);
    unawaited(_sync.uploadPodNow(id));
    return pod;
  }

  /// Removes a POD that the driver retook/removed before submitting.
  Future<void> discardPod(String clientPodId) => _sync.discardPod(clientPodId);

  /// `cod_collected` (when needed) followed by `delivered` referencing the
  /// POD ids. Both are written in one transaction.
  Future<void> deliver({
    required DriverStop stop,
    required List<String> podIds,
    String? recipientName,
    String? recipientRelation,
    CodPayment? cod,
  }) async {
    final DateTime now = DateTime.now().toUtc();
    final Map<String, dynamic>? location = await _location();
    final String? name =
        recipientName == null || recipientName.trim().isEmpty
            ? null
            : recipientName.trim();
    await _enqueue(<NewEvent>[
      if (cod != null)
        NewEvent(
          type: EventType.codCollected,
          occurredAt: now,
          stopId: stop.id,
          location: location,
          payload: <String, dynamic>{
            'amount': cod.amount,
            'method': cod.method,
          },
        ),
      NewEvent(
        type: stop.isPickup ? EventType.pickedUp : EventType.delivered,
        // Strictly after cod_collected (the server sorts by occurred_at).
        occurredAt: now.add(const Duration(milliseconds: 1)),
        stopId: stop.id,
        location: location,
        dependsOn: podIds,
        payload: <String, dynamic>{
          if (name != null) 'recipient_name': name,
          if (name != null && recipientRelation != null)
            'recipient_relation': recipientRelation,
          'pod_ids': podIds,
        },
      ),
    ]);
  }

  Future<void> fail({
    required DriverStop stop,
    required String reason,
    String? note,
    List<String> podIds = const <String>[],
  }) async {
    final String? cleanNote =
        note == null || note.trim().isEmpty ? null : note.trim();
    await _enqueue(<NewEvent>[
      NewEvent(
        type: EventType.failed,
        occurredAt: DateTime.now().toUtc(),
        stopId: stop.id,
        location: await _location(),
        dependsOn: podIds,
        payload: <String, dynamic>{
          'reason': reason,
          if (cleanNote != null) 'note': cleanNote,
          if (podIds.isNotEmpty) 'pod_ids': podIds,
        },
      ),
    ]);
  }

  // --------------------------------------------------------------- reports

  /// LG-FR-54: vehicle problem, road blockage, ... (triggers re-optimization
  /// on the server).
  Future<void> reportIncident({
    required String kind,
    required bool canContinue,
    String? description,
    String? stopId,
  }) async {
    final String? text = description == null || description.trim().isEmpty
        ? null
        : description.trim();
    await _enqueue(<NewEvent>[
      NewEvent(
        type: EventType.incident,
        occurredAt: DateTime.now().toUtc(),
        stopId: stopId,
        location: await _location(),
        payload: <String, dynamic>{
          'kind': kind,
          if (text != null) 'description': text,
          'can_continue': canContinue,
        },
      ),
    ]);
  }

  /// `stop_swap` with the complete new order of the remaining stops.
  Future<void> swapStops({
    required List<String> sequence,
    required String reasonCode,
    String? note,
  }) async {
    final String? cleanNote =
        note == null || note.trim().isEmpty ? null : note.trim();
    await _enqueue(<NewEvent>[
      NewEvent(
        type: EventType.stopSwap,
        occurredAt: DateTime.now().toUtc(),
        location: await _location(),
        payload: <String, dynamic>{
          'sequence': sequence,
          'reason_code': reasonCode,
          if (cleanNote != null) 'note': cleanNote,
        },
      ),
    ]);
  }
}
