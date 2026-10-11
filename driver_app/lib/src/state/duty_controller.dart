import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart' show Position;

import '../api/models.dart';
import '../config.dart';
import '../data/database.dart';
import '../data/outbox.dart';
import '../data/outbox_models.dart';
import '../data/sync_service.dart';
import '../location/tracking_service.dart';
import '../util/json.dart';
import 'session_controller.dart';

enum DutyStatus { offDuty, onDuty, onBreak }

enum DutyNoticeKind { endedByServer, shiftStartRejected, breakRejected }

class DutyNotice {
  const DutyNotice(this.kind, [this.message]);

  final DutyNoticeKind kind;
  final String? message;
}

/// Shift / break state machine. GPS tracking is started ONLY by
/// [startShift]/[resumeShift] and stopped by [endShift], sign-out or a
/// server-side end of the shift (LG-FR-53, UU PDP).
///
/// Every transition is written to the outbox first (`shift_start` with the
/// accepted `consent_version`, `break_start`, `break_end`, `shift_end`) and
/// persisted locally so the state survives app restarts and offline use.
class DutyController extends ChangeNotifier {
  DutyController({
    required KvStore kv,
    required Outbox outbox,
    required TrackingService tracking,
    required SyncService sync,
    required SessionController session,
  })  : _kv = kv,
        _outbox = outbox,
        _tracking = tracking,
        _sync = sync,
        _session = session;

  final KvStore _kv;
  final Outbox _outbox;
  final TrackingService _tracking;
  final SyncService _sync;
  final SessionController _session;

  DutyStatus _status = DutyStatus.offDuty;
  String? _breakKind;
  DateTime? _shiftStartedAt;
  DateTime? _breakStartedAt;
  String? _shiftStartEventId;
  String? _userId;
  bool _busy = false;
  bool _disposed = false;

  final StreamController<DutyNotice> _notices =
      StreamController<DutyNotice>.broadcast();

  DutyStatus get status => _status;
  bool get isOnDuty => _status != DutyStatus.offDuty;
  String? get breakKind => _breakKind;
  DateTime? get shiftStartedAt => _shiftStartedAt;
  DateTime? get breakStartedAt => _breakStartedAt;
  bool get busy => _busy;
  Stream<DutyNotice> get notices => _notices.stream;

  /// The server reports a running shift while this device is off duty
  /// (e.g. app reinstalled mid-shift). The UI offers "resume" instead of
  /// "start" so no second `shift_start` is sent.
  bool get serverShiftActive {
    if (_status != DutyStatus.offDuty) return false;
    final String? s = _session.me?.shift?.status;
    return s == 'on_duty' || s == 'on_break';
  }

  int get _intervalS =>
      _session.me?.pingIntervalS ?? AppConfig.defaultPingIntervalS;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  void _emit(DutyNotice notice) {
    if (!_notices.isClosed) _notices.add(notice);
  }

  @override
  void dispose() {
    _disposed = true;
    unawaited(_notices.close());
    super.dispose();
  }

  // ------------------------------------------------------------ persistence

  String _key(String uid) => 'duty_state:$uid';

  Future<void> _persist() async {
    final String? uid = _userId;
    if (uid == null) return;
    await _kv.setJson(_key(uid), <String, dynamic>{
      'status': _status.name,
      'break_kind': _breakKind,
      'shift_started_at': isoOrNull(_shiftStartedAt),
      'break_started_at': isoOrNull(_breakStartedAt),
      'shift_start_event_id': _shiftStartEventId,
    });
  }

  static DutyStatus _parseStatus(Object? raw) {
    for (final DutyStatus s in DutyStatus.values) {
      if (s.name == raw) return s;
    }
    return DutyStatus.offDuty;
  }

  /// Called on sign-in/out. Resumes GPS after an app restart when the
  /// driver was on duty; stops it when nobody is signed in (the persisted
  /// state is kept so the same driver continues after signing in again).
  Future<void> restoreForUser(String? userId) async {
    _userId = userId;
    if (userId == null) {
      await _tracking.stop();
      _status = DutyStatus.offDuty;
      _breakKind = null;
      _shiftStartedAt = null;
      _breakStartedAt = null;
      _shiftStartEventId = null;
      _notify();
      return;
    }
    final Map<String, dynamic>? json = await _kv.getJson(_key(userId));
    if (_userId != userId) return;
    _status = _parseStatus(json?['status']);
    _breakKind = asStringOrNull(json?['break_kind']);
    _shiftStartedAt = asDateTimeOrNull(json?['shift_started_at']);
    _breakStartedAt = asDateTimeOrNull(json?['break_started_at']);
    _shiftStartEventId = asStringOrNull(json?['shift_start_event_id']);
    _notify();
    if (_status == DutyStatus.offDuty) {
      await _tracking.stop();
    } else {
      await _startTracking(requestPermission: false);
    }
  }

  Future<LocationAccess> _startTracking({required bool requestPermission}) {
    return _tracking.start(
      mode: _status == DutyStatus.onBreak
          ? TrackingMode.onBreak
          : TrackingMode.onDuty,
      intervalS: _intervalS,
      requestPermission: requestPermission,
    );
  }

  static Map<String, dynamic>? _loc(Position? p) => p == null
      ? null
      : OutboxEvent.locationJson(p.latitude, p.longitude, p.accuracy);

  // ------------------------------------------------------------ transitions

  /// Shift start. The caller has already ensured the consent is accepted and
  /// location permission is granted.
  Future<void> startShift() async {
    final String? uid = _userId;
    if (uid == null || _status != DutyStatus.offDuty || _busy) return;
    _busy = true;
    _notify();
    try {
      final DriverMe? me = _session.me;
      final DateTime now = DateTime.now().toUtc();
      final String consentVersion = _session.acceptedConsentVersion ??
          me?.consent.requiredVersion ??
          '';
      final String? vehicleId = me?.shift?.vehicleId ?? me?.vehicle?.id;
      final NewEvent event = NewEvent(
        type: EventType.shiftStart,
        occurredAt: now,
        location: _loc(_tracking.lastPosition),
        payload: <String, dynamic>{
          'consent_version': consentVersion,
          if (vehicleId != null) 'vehicle_id': vehicleId,
        },
      );
      await _sync.enqueueEvents(<NewEvent>[event]);
      // Queue pings again after an earlier `off_duty` pause; they are only
      // sent once this shift_start has been accepted (canSendPings).
      _sync.resumePings();
      _status = DutyStatus.onDuty;
      _shiftStartedAt = now;
      _breakKind = null;
      _breakStartedAt = null;
      _shiftStartEventId = event.clientEventId;
      await _persist();
      _notify();
      await _startTracking(requestPermission: true);
    } finally {
      _busy = false;
      _notify();
    }
  }

  /// Continue a shift that the server already has as running (no new
  /// `shift_start`). Requires consent + permission like [startShift].
  Future<void> resumeShift() async {
    final String? uid = _userId;
    if (uid == null || _status != DutyStatus.offDuty || _busy) return;
    final Shift? shift = _session.me?.shift;
    _status = shift?.status == 'on_break'
        ? DutyStatus.onBreak
        : DutyStatus.onDuty;
    _shiftStartedAt = shift?.actualStartAt ?? DateTime.now().toUtc();
    _breakStartedAt =
        _status == DutyStatus.onBreak ? DateTime.now().toUtc() : null;
    _shiftStartEventId = null;
    // The server already has this shift on duty: pings are accepted.
    _sync.resumePings();
    await _persist();
    _notify();
    await _startTracking(requestPermission: true);
  }

  Future<void> startBreak(String kind) async {
    if (_status != DutyStatus.onDuty || _busy) return;
    _busy = true;
    _notify();
    try {
      final DateTime now = DateTime.now().toUtc();
      final Position? pos = await _tracking.locationForStamp();
      await _sync.enqueueEvents(<NewEvent>[
        NewEvent(
          type: EventType.breakStart,
          occurredAt: now,
          location: _loc(pos),
          payload: <String, dynamic>{'kind': kind},
        ),
      ]);
      _status = DutyStatus.onBreak;
      _breakKind = kind;
      _breakStartedAt = now;
      await _persist();
      _notify();
      await _tracking.setMode(TrackingMode.onBreak);
    } finally {
      _busy = false;
      _notify();
    }
  }

  Future<void> endBreak() async {
    if (_status != DutyStatus.onBreak || _busy) return;
    _busy = true;
    _notify();
    try {
      final DateTime now = DateTime.now().toUtc();
      final Position? pos = await _tracking.locationForStamp();
      await _sync.enqueueEvents(<NewEvent>[
        NewEvent(
          type: EventType.breakEnd,
          occurredAt: now,
          location: _loc(pos),
        ),
      ]);
      _status = DutyStatus.onDuty;
      _breakKind = null;
      _breakStartedAt = null;
      await _persist();
      _notify();
      await _tracking.setMode(TrackingMode.onDuty);
    } finally {
      _busy = false;
      _notify();
    }
  }

  /// Shift end: GPS stops FIRST, so no ping is newer than `shift_end`.
  Future<void> endShift() async {
    if (_status == DutyStatus.offDuty || _busy) return;
    _busy = true;
    _notify();
    try {
      final Position? pos = _tracking.lastPosition;
      await _tracking.stop();
      final DateTime now = DateTime.now().toUtc();
      await _sync.enqueueEvents(<NewEvent>[
        if (_status == DutyStatus.onBreak)
          NewEvent(
            type: EventType.breakEnd,
            occurredAt: now.subtract(const Duration(milliseconds: 1)),
            location: _loc(pos),
          ),
        NewEvent(
          type: EventType.shiftEnd,
          occurredAt: now,
          location: _loc(pos),
        ),
      ]);
      _status = DutyStatus.offDuty;
      _breakKind = null;
      _breakStartedAt = null;
      _shiftStartedAt = null;
      _shiftStartEventId = null;
      await _persist();
      _sync.requestSync(force: true);
    } finally {
      _busy = false;
      _notify();
    }
  }

  // ------------------------------------------------------- server feedback

  /// Applies the server's view of the shift from `/driver/me`. Never starts
  /// GPS on its own (see [serverShiftActive]); only stops it when the server
  /// recorded an end of this shift or the shift was cancelled.
  Future<void> reconcile(DriverMe me) async {
    final String? uid = _userId;
    if (uid == null || _busy || _status == DutyStatus.offDuty) {
      _notify(); // serverShiftActive may have changed
      return;
    }
    final Shift? shift = me.shift;
    if (shift == null) return;
    final List<OutboxEvent> pending = await _outbox.pendingEvents(uid);
    const Set<String> dutyTypes = <String>{
      EventType.shiftStart,
      EventType.shiftEnd,
      EventType.breakStart,
      EventType.breakEnd,
    };
    if (pending.any((OutboxEvent e) => dutyTypes.contains(e.type))) return;

    final DateTime? endedAt = shift.actualEndAt;
    final DateTime? startedAt = _shiftStartedAt;
    final bool endedAfterOurStart = shift.status == 'off_duty' &&
        endedAt != null &&
        (startedAt == null || endedAt.isAfter(startedAt));
    final bool cancelled =
        shift.status == 'cancelled' || shift.status == 'unavailable';
    if (endedAfterOurStart || cancelled) {
      await _forceOffDuty();
      _emit(const DutyNotice(DutyNoticeKind.endedByServer));
    }
  }

  Future<void> _forceOffDuty() async {
    await _tracking.stop();
    _status = DutyStatus.offDuty;
    _breakKind = null;
    _breakStartedAt = null;
    _shiftStartedAt = null;
    _shiftStartEventId = null;
    await _persist();
    _notify();
  }

  /// Wired to [SyncService.onEventRejected].
  void onEventRejected(OutboxEvent event, DriverEventResult result) {
    if (event.userId != _userId) return;
    if (event.type == EventType.shiftStart &&
        _status != DutyStatus.offDuty &&
        event.clientEventId == _shiftStartEventId) {
      unawaited(_revertShiftStart(result));
    } else if (event.type == EventType.breakStart &&
        _status == DutyStatus.onBreak) {
      unawaited(_revertBreak(result));
    }
  }

  Future<void> _revertShiftStart(DriverEventResult result) async {
    await _forceOffDuty();
    _emit(DutyNotice(
        DutyNoticeKind.shiftStartRejected, result.message ?? result.code));
  }

  Future<void> _revertBreak(DriverEventResult result) async {
    _status = DutyStatus.onDuty;
    _breakKind = null;
    _breakStartedAt = null;
    await _persist();
    _notify();
    await _tracking.setMode(TrackingMode.onDuty);
    _emit(DutyNotice(DutyNoticeKind.breakRejected, result.message ?? result.code));
  }

  /// Sign-out while on duty: end the shift first (queued for sync).
  Future<void> endShiftForLogout() async {
    if (_status != DutyStatus.offDuty) await endShift();
    await _tracking.stop();
  }
}
