import 'dart:async';
import 'dart:io' show FileSystemException;
import 'dart:math' as math;

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
import '../api/models.dart';
import '../config.dart';
import 'outbox.dart';
import 'outbox_models.dart';
import 'pod_files.dart';
import 'sync_policy.dart';

/// Upload outcome of one POD, broadcast so an open POD screen can offer a
/// retake when the server reports quality issues.
class PodUploadEvent {
  const PodUploadEvent({
    required this.clientPodId,
    this.result,
    this.errorCode,
    this.errorMessage,
    this.permanent = false,
  });

  final String clientPodId;
  final PodUploadResult? result;
  final String? errorCode;
  final String? errorMessage;

  /// The file was refused for good (413/422/...).
  final bool permanent;

  bool get uploaded => result != null;
  PodQuality? get quality => result?.quality;
}

enum SyncNoticeKind { conflict, rejected, forbidden }

/// One-off message for the UI (shown as a SnackBar on the home screen).
class SyncNotice {
  const SyncNotice(this.kind, {this.count = 1, this.message});

  final SyncNoticeKind kind;
  final int count;
  final String? message;
}

enum _Cycle { ok, transient, auth, forbidden }

enum _PodOutcome { uploaded, failed, transient, auth, forbidden, skipped }

/// Drains the outbox FIFO when online: POD files first, then events in
/// batches (≤ 200, original `occurred_at`), then pings in batches.
///
/// * accepted/duplicate → kept as optimistic overlay until the next route
///   fetch, then purged;
/// * rejected → removed, listed in "Sync problems";
/// * conflict → removed, listed, route refresh forced, notice shown;
/// * 401 → token refresh (ApiClient) then retry; 5xx/timeout/offline → kept,
///   exponential backoff with jitter; 413/422 on a POD → marked failed.
class SyncService extends ChangeNotifier {
  SyncService({
    required ApiClient api,
    required Outbox outbox,
    required PodFileStore files,
    Connectivity? connectivity,
    BackoffPolicy backoff = const BackoffPolicy(
      base: AppConfig.backoffBase,
      max: AppConfig.backoffMax,
    ),
    math.Random? random,
  })  : _api = api,
        _outbox = outbox,
        _files = files,
        _connectivity = connectivity ?? Connectivity(),
        _backoff = backoff,
        _random = random ?? math.Random();

  final ApiClient _api;
  final Outbox _outbox;
  final PodFileStore _files;
  final Connectivity _connectivity;
  final BackoffPolicy _backoff;
  final math.Random _random;

  StreamSubscription<List<ConnectivityResult>>? _connectivitySub;
  Timer? _tick;
  Timer? _retryTimer;
  Timer? _debounce;

  String? _userId;
  bool _hasConnectivity = true;
  bool _serverReachable = true;
  bool _running = false;
  bool _rerun = false;
  int _failures = 0;
  DateTime? _nextAttemptAt;
  DateTime? _lastSyncAt;
  ApiException? _lastError;
  bool _authBlocked = false;
  bool _forbidden = false;
  int _eventBatchSize = AppConfig.maxEventsPerBatch;
  int _pingBatchSize = AppConfig.maxPingsPerBatch;
  DateTime? _lastHousekeeping;
  OutboxCounts _counts = const OutboxCounts();
  final Set<String> _uploadingPods = <String>{};
  bool _disposed = false;

  /// Set when `POST /driver/pings` answered `reason: off_duty` (accepted 0):
  /// the server does not consider the driver on duty, so no pings are queued
  /// or sent until a `shift_start` is accepted again (or `/driver/me`
  /// confirms an active shift, see [resumePings]).
  bool _pingsPaused = false;

  final StreamController<PodUploadEvent> _podEvents =
      StreamController<PodUploadEvent>.broadcast();
  final StreamController<SyncNotice> _notices =
      StreamController<SyncNotice>.broadcast();

  // --------------------------------------------------------------- hooks

  /// Events were acknowledged/removed: rebuild the optimistic route view.
  void Function()? onOverlayChanged;

  /// A conflict was reported: the route must be fetched again.
  void Function()? onRouteRefreshNeeded;

  /// `route_version` returned by `POST /driver/events`.
  void Function(int routeVersion)? onRouteVersion;

  /// An event was rejected (e.g. `shift_start` → duty state reverts).
  void Function(OutboxEvent event, DriverEventResult result)? onEventRejected;

  /// Result of a ping batch (e.g. `reason: off_duty`).
  void Function(PingsResponse response)? onPingsResult;

  // --------------------------------------------------------------- state

  Stream<PodUploadEvent> get podEvents => _podEvents.stream;
  Stream<SyncNotice> get notices => _notices.stream;
  OutboxCounts get counts => _counts;
  bool get isSyncing => _running;
  bool get hasConnectivity => _hasConnectivity;

  /// Network up and the last request reached the server.
  bool get isOnline => _hasConnectivity && _serverReachable;
  DateTime? get lastSyncAt => _lastSyncAt;
  DateTime? get nextAttemptAt => _nextAttemptAt;
  ApiException? get lastError => _lastError;
  bool get authBlocked => _authBlocked;
  bool get forbidden => _forbidden;
  bool get pingsPaused => _pingsPaused;
  String? get userId => _userId;

  /// The server confirmed an active shift (`/driver/me`): send pings again.
  void resumePings() {
    if (!_pingsPaused) return;
    _pingsPaused = false;
    _notify();
  }

  // ----------------------------------------------------------- lifecycle

  Future<void> start() async {
    try {
      final List<ConnectivityResult> now =
          await _connectivity.checkConnectivity();
      _hasConnectivity = _isConnected(now);
    } on Object {
      _hasConnectivity = true; // unknown: optimistic, requests will tell
    }
    _connectivitySub =
        _connectivity.onConnectivityChanged.listen(_onConnectivity);
    _tick = Timer.periodic(AppConfig.syncTick, (_) => unawaited(_onTick()));
  }

  @override
  void dispose() {
    _disposed = true;
    _tick?.cancel();
    _retryTimer?.cancel();
    _debounce?.cancel();
    unawaited(_connectivitySub?.cancel());
    unawaited(_podEvents.close());
    unawaited(_notices.close());
    super.dispose();
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  static bool _isConnected(List<ConnectivityResult> results) =>
      results.any((ConnectivityResult r) => r != ConnectivityResult.none);

  void _onConnectivity(List<ConnectivityResult> results) {
    final bool was = _hasConnectivity;
    _hasConnectivity = _isConnected(results);
    if (_hasConnectivity && !was) {
      // Network is back: forget the backoff and sync right away.
      _failures = 0;
      _nextAttemptAt = null;
      _retryTimer?.cancel();
      requestSync(force: true);
    }
    _notify();
  }

  /// Wired to [ApiClient.onReachability].
  void markReachable(bool reachable) {
    if (_serverReachable == reachable) return;
    _serverReachable = reachable;
    if (reachable && _counts.unsynced > 0 && !_running) requestSync();
    _notify();
  }

  /// Switches the outbox owner (login/logout). Items of other users stay in
  /// the database and are synced when that user signs in again.
  void setUser(String? userId) {
    _userId = userId;
    _failures = 0;
    _nextAttemptAt = null;
    _authBlocked = false;
    _forbidden = false;
    _pingsPaused = false;
    _lastError = null;
    _retryTimer?.cancel();
    unawaited(refreshCounts());
    if (userId != null) requestSync(force: true);
  }

  // ------------------------------------------------------------- enqueue

  Future<void> enqueueEvents(List<NewEvent> events) async {
    final String? uid = _userId;
    if (uid == null) throw StateError('No signed-in driver');
    await _outbox.addEvents(uid, events);
    await refreshCounts();
    onOverlayChanged?.call();
    requestSync();
  }

  Future<void> addPod(OutboxPod pod) async {
    await _outbox.addPod(pod);
    await refreshCounts();
  }

  /// Removes a POD that is not referenced by any event (discarded on the POD
  /// screen, or discarded by the driver from "Sync problems").
  Future<void> discardPod(String clientPodId) async {
    final OutboxPod? row = await _outbox.deletePod(clientPodId);
    if (row != null) await _files.delete(row.filePath);
    await _outbox.deleteProblemsForRef(clientPodId);
    await refreshCounts();
  }

  Future<void> retryPod(String clientPodId) async {
    await _outbox.resetPod(clientPodId);
    await _outbox.deleteProblemsForRef(clientPodId);
    await refreshCounts();
    requestSync(force: true);
  }

  Future<void> dismissProblem(int problemId) async {
    await _outbox.deleteProblem(problemId);
    await refreshCounts();
  }

  Future<void> enqueuePing(PingIn ping) async {
    final String? uid = _userId;
    // While the server reports off duty, pings would only be rejected.
    if (uid == null || _pingsPaused) return;
    await _outbox.addPing(uid, ping);
    _counts = OutboxCounts(
      events: _counts.events,
      pods: _counts.pods,
      pings: _counts.pings + 1,
      problems: _counts.problems,
    );
    _notify();
    if (_counts.pings >= AppConfig.pingBatchThreshold) requestSync();
  }

  /// Uploads one POD right away so quality feedback reaches the POD screen
  /// while the driver is still there. Returns true when uploaded.
  Future<bool> uploadPodNow(String clientPodId) async {
    if (!_hasConnectivity || _userId == null) return false;
    final OutboxPod? pod = await _outbox.pod(clientPodId);
    if (pod == null || pod.status != PodStatus.pending) return false;
    final _PodOutcome outcome = await _uploadOne(pod);
    await refreshCounts();
    if (outcome == _PodOutcome.uploaded) requestSync();
    return outcome == _PodOutcome.uploaded;
  }

  Future<void> refreshCounts() async {
    final String? uid = _userId;
    _counts = uid == null ? const OutboxCounts() : await _outbox.counts(uid);
    _notify();
  }

  // ---------------------------------------------------------------- sync

  /// Debounced sync request (bursts of actions → one round trip).
  void requestSync({bool force = false}) {
    _pendingForce = _pendingForce || force;
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), () {
      final bool f = _pendingForce;
      _pendingForce = false;
      unawaited(syncNow(force: f));
    });
  }

  bool _pendingForce = false;

  void _emitPod(PodUploadEvent event) {
    if (!_podEvents.isClosed) _podEvents.add(event);
  }

  void _emitNotice(SyncNotice notice) {
    if (!_notices.isClosed) _notices.add(notice);
  }

  /// Runs a sync cycle now. [force] ignores the backoff window and the ping
  /// batching thresholds (manual "Sync now", logout, network regained).
  Future<void> syncNow({bool force = false}) async {
    final String? uid = _userId;
    if (uid == null || !_api.hasSession) {
      _authBlocked = uid != null;
      _notify();
      return;
    }
    if (_running) {
      _rerun = true;
      return;
    }
    final DateTime? next = _nextAttemptAt;
    if (!force && next != null && DateTime.now().isBefore(next)) return;
    if (!force && !_hasConnectivity) return;

    _running = true;
    _notify();
    _Cycle result = _Cycle.ok;
    try {
      bool forcePings = force;
      do {
        _rerun = false;
        _eventBatchSize = AppConfig.maxEventsPerBatch;
        _pingBatchSize = AppConfig.maxPingsPerBatch;
        result = await _runCycle(uid, forcePings: forcePings);
        forcePings = false;
      } while (_rerun && result == _Cycle.ok && _userId == uid);
    } on Object catch (e, st) {
      debugPrint('Sync cycle crashed: $e\n$st');
      result = _Cycle.transient;
    } finally {
      _running = false;
    }
    _finishCycle(result);
    await refreshCounts();
  }

  void _finishCycle(_Cycle result) {
    switch (result) {
      case _Cycle.ok:
        _failures = 0;
        _nextAttemptAt = null;
        _lastSyncAt = DateTime.now();
        _lastError = null;
        _authBlocked = false;
        _forbidden = false;
        _retryTimer?.cancel();
      case _Cycle.transient:
        _scheduleRetry();
      case _Cycle.auth:
        _authBlocked = true;
        _retryTimer?.cancel();
      case _Cycle.forbidden:
        _forbidden = true;
        _scheduleRetry();
        _emitNotice(const SyncNotice(SyncNoticeKind.forbidden));
    }
  }

  void _scheduleRetry() {
    _failures++;
    final Duration delay = _backoff.delayFor(_failures, _random);
    _nextAttemptAt = DateTime.now().add(delay);
    _retryTimer?.cancel();
    _retryTimer = Timer(delay, () => unawaited(syncNow()));
  }

  Future<void> _onTick() async {
    final String? uid = _userId;
    if (uid == null) return;
    await _housekeeping(uid);
    if (_running || _authBlocked) return;
    final DateTime? next = _nextAttemptAt;
    if (next != null && DateTime.now().isBefore(next)) return;
    await refreshCounts();
    if (_counts.events > 0 || _counts.pods > 0) {
      unawaited(syncNow());
    } else if (_counts.pings > 0 && await _pingsDue(uid)) {
      unawaited(syncNow());
    }
  }

  Future<void> _housekeeping(String uid) async {
    final DateTime now = DateTime.now();
    final DateTime? last = _lastHousekeeping;
    if (last != null && now.difference(last) < const Duration(minutes: 10)) {
      return;
    }
    _lastHousekeeping = now;
    try {
      final List<OutboxPod> done = await _outbox
          .uploadedPodsCreatedBefore(now.subtract(AppConfig.uploadedPodRetention));
      for (final OutboxPod pod in done) {
        await _files.delete(pod.filePath);
        await _outbox.deletePod(pod.clientPodId);
      }
      await _outbox.trimPings(uid, AppConfig.maxQueuedPings);
    } on Object catch (e) {
      debugPrint('Outbox housekeeping failed: $e');
    }
  }

  Future<bool> _pingsDue(String uid) async {
    if (_counts.pings >= AppConfig.pingBatchThreshold) return true;
    final DateTime? oldest = await _outbox.oldestPingTime(uid);
    return oldest != null &&
        DateTime.now().toUtc().difference(oldest) >= AppConfig.pingBatchMaxAge;
  }

  Future<_Cycle> _runCycle(String uid, {required bool forcePings}) async {
    final _Cycle pods = await _uploadPendingPods(uid);
    if (pods != _Cycle.ok) return pods;

    final _Cycle events = await _sendEvents(uid);
    if (events != _Cycle.ok) return events;

    final List<OutboxEvent> stillPending = await _outbox.pendingEvents(uid);
    if (canSendPings(stillPending) && (forcePings || await _pingsDue(uid))) {
      return _flushPings(uid);
    }
    return _Cycle.ok;
  }

  // ---------------------------------------------------------------- PODs

  Future<_Cycle> _uploadPendingPods(String uid) async {
    final List<OutboxPod> pods =
        await _outbox.podsWithStatus(uid, PodStatus.pending);
    for (final OutboxPod pod in pods) {
      if (_userId != uid) return _Cycle.ok;
      final _PodOutcome outcome = await _uploadOne(pod);
      if (outcome == _PodOutcome.transient) return _Cycle.transient;
      if (outcome == _PodOutcome.auth) {
        return _api.hasSession ? _Cycle.transient : _Cycle.auth;
      }
      if (outcome == _PodOutcome.forbidden) return _Cycle.forbidden;
    }
    return _Cycle.ok;
  }

  Future<_PodOutcome> _uploadOne(OutboxPod pod) async {
    if (!_uploadingPods.add(pod.clientPodId)) return _PodOutcome.skipped;
    try {
      if (!await _files.exists(pod.filePath)) {
        await _markPodFailed(pod, 'file_missing', 'File missing on device');
        return _PodOutcome.failed;
      }
      PodUploadResult result;
      try {
        result = await _upload(pod);
      } on ApiException catch (e) {
        if (e.isUnauthorized && e.authRefreshed) {
          result = await _upload(pod); // token refreshed: rebuild & retry
        } else {
          rethrow;
        }
      }
      await _outbox.markPodUploaded(
          pod.clientPodId, result.podId, result.quality);
      await _outbox.deleteProblemsForRef(pod.clientPodId);
      _emitPod(PodUploadEvent(clientPodId: pod.clientPodId, result: result));
      return _PodOutcome.uploaded;
    } on ApiException catch (e) {
      if (isPermanentPodFailure(e)) {
        await _markPodFailed(pod, e.code, e.message ?? e.code);
        return _PodOutcome.failed;
      }
      _lastError = e;
      await _outbox.recordPodAttempt(pod.clientPodId, e.toString());
      _emitPod(PodUploadEvent(
        clientPodId: pod.clientPodId,
        errorCode: e.code,
        errorMessage: e.message,
      ));
      final FailureKind kind = classifyFailure(e);
      if (kind == FailureKind.auth) return _PodOutcome.auth;
      if (kind == FailureKind.forbidden) return _PodOutcome.forbidden;
      return _PodOutcome.transient;
    } on FileSystemException catch (e) {
      await _markPodFailed(pod, 'file_error', e.message);
      return _PodOutcome.failed;
    } finally {
      _uploadingPods.remove(pod.clientPodId);
    }
  }

  Future<PodUploadResult> _upload(OutboxPod pod) => _api.uploadPod(
        clientPodId: pod.clientPodId,
        stopId: pod.stopId,
        kind: pod.kind,
        takenAt: pod.takenAt,
        filePath: pod.filePath,
        lat: pod.lat,
        lng: pod.lng,
      );

  Future<void> _markPodFailed(OutboxPod pod, String code, String message) async {
    await _outbox.markPodFailed(pod.clientPodId, '$code: $message');
    await _outbox.deleteProblemsForRef(pod.clientPodId);
    await _outbox.addProblem(
      userId: pod.userId,
      kind: ProblemKind.podFailed,
      refId: pod.clientPodId,
      stopId: pod.stopId,
      code: code,
      message: message,
    );
    _emitPod(PodUploadEvent(
      clientPodId: pod.clientPodId,
      errorCode: code,
      errorMessage: message,
      permanent: true,
    ));
  }

  // -------------------------------------------------------------- events

  Future<_Cycle> _sendEvents(String uid) async {
    for (int round = 0; round < 1000; round++) {
      if (_userId != uid) return _Cycle.ok;
      final List<OutboxEvent> pending = await _outbox.pendingEvents(uid);
      if (pending.isEmpty) return _Cycle.ok;
      final Set<String> pendingPods = await _outbox.pendingPodIds(uid);
      final EventBatchPlan plan = planEventBatch(
        pending,
        pendingPodIds: pendingPods,
        maxBatch: _eventBatchSize,
      );
      // Head waits for a POD that is being uploaded right now; the upload
      // triggers a new sync when it finishes.
      if (plan.isEmpty) return _Cycle.ok;

      final DateTime? pingsUpTo = plan.flushPingsUpTo;
      if (pingsUpTo != null) {
        final _Cycle pings = await _flushPings(uid, upTo: pingsUpTo);
        if (pings != _Cycle.ok) return pings;
      }

      final Set<String> dropped = await _outbox.failedPodIds(uid);
      final List<Map<String, dynamic>> bodies = plan.events
          .map((OutboxEvent e) => e.bodyForSend(dropped))
          .toList();
      final List<String> ids =
          plan.events.map((OutboxEvent e) => e.clientEventId).toList();

      EventsResponse response;
      try {
        response = await _api.postEvents(bodies);
      } on ApiException catch (e) {
        _lastError = e;
        await _outbox.recordEventFailure(ids, '${e.statusCode ?? '-'} ${e.code}');
        final FailureKind kind = classifyFailure(e);
        if (kind == FailureKind.transient || kind == FailureKind.endpoint) {
          return _Cycle.transient;
        }
        if (kind == FailureKind.auth) {
          return _api.hasSession ? _Cycle.transient : _Cycle.auth;
        }
        if (kind == FailureKind.forbidden) return _Cycle.forbidden;
        // tooLarge / invalidPayload: isolate the offending event.
        if (plan.events.length > 1) {
          _eventBatchSize = kind == FailureKind.tooLarge
              ? math.max(1, plan.events.length ~/ 2)
              : 1;
        } else {
          await _rejectLocally(plan.events.first, e);
        }
        continue;
      }

      final bool done = await _applyResults(uid, plan.events, response);
      if (!done) return _Cycle.transient;
    }
    return _Cycle.ok;
  }

  /// Returns false when some events got no result (retry later).
  Future<bool> _applyResults(
      String uid, List<OutboxEvent> sent, EventsResponse response) async {
    final EventResultsOutcome outcome =
        evaluateEventResults(sent, response.results);

    await _outbox.markAcked(
        outcome.acked.map((OutboxEvent e) => e.clientEventId).toList());
    if (outcome.acked.any((OutboxEvent e) => e.type == EventType.shiftStart)) {
      // The server has the driver on duty again: pings are accepted.
      _pingsPaused = false;
    }

    for (final MapEntry<OutboxEvent, DriverEventResult> r in outcome.rejected) {
      await _outbox.removeEvents(<String>[r.key.clientEventId]);
      await _outbox.addProblem(
        userId: uid,
        kind: ProblemKind.eventRejected,
        refId: r.key.clientEventId,
        eventType: r.key.type,
        stopId: r.key.stopId,
        code: r.value.code,
        message: r.value.message,
      );
      onEventRejected?.call(r.key, r.value);
    }
    for (final MapEntry<OutboxEvent, DriverEventResult> r
        in outcome.conflicts) {
      await _outbox.removeEvents(<String>[r.key.clientEventId]);
      await _outbox.addProblem(
        userId: uid,
        kind: ProblemKind.eventConflict,
        refId: r.key.clientEventId,
        eventType: r.key.type,
        stopId: r.key.stopId,
        code: r.value.code,
        message: r.value.message,
      );
    }
    if (outcome.retry.isNotEmpty) {
      await _outbox.recordEventFailure(
        outcome.retry.map((OutboxEvent e) => e.clientEventId).toList(),
        'no_result',
      );
    }

    onOverlayChanged?.call();
    if (outcome.rejected.isNotEmpty) {
      _emitNotice(SyncNotice(SyncNoticeKind.rejected,
          count: outcome.rejected.length));
    }
    if (outcome.needsRouteRefresh) {
      _emitNotice(SyncNotice(SyncNoticeKind.conflict,
          count: outcome.conflicts.length));
      onRouteRefreshNeeded?.call();
    }
    final int? version = response.routeVersion;
    if (version != null) onRouteVersion?.call(version);
    return outcome.retry.isEmpty;
  }

  /// A single event that the server refuses as a whole request (400/413/422).
  Future<void> _rejectLocally(OutboxEvent event, ApiException e) async {
    final DriverEventResult synthetic = DriverEventResult(
      clientEventId: event.clientEventId,
      status: EventResultStatus.rejected,
      code: e.code,
      message: e.message,
    );
    await _applyResults(
      event.userId,
      <OutboxEvent>[event],
      EventsResponse(results: <DriverEventResult>[synthetic]),
    );
  }

  // --------------------------------------------------------------- pings

  Future<_Cycle> _flushPings(String uid, {DateTime? upTo}) async {
    for (int round = 0; round < 100; round++) {
      if (_pingsPaused) return _Cycle.ok;
      final List<QueuedPing> batch =
          await _outbox.pings(uid, limit: _pingBatchSize, upTo: upTo);
      if (batch.isEmpty) return _Cycle.ok;
      final List<int> ids = batch.map((QueuedPing q) => q.id).toList();
      try {
        final PingsResponse res = await _api.postPings(
            batch.map((QueuedPing q) => q.ping.toJson()).toList());
        // Accepted or rejected - either way these pings are done.
        await _outbox.deletePings(ids);
        if (isOffDutyResponse(res)) {
          // Not on duty for the server: stop sending (and drop what is
          // queued, it would be rejected too) until the next accepted
          // shift_start.
          _pingsPaused = true;
          await _outbox.clearPings(uid);
          onPingsResult?.call(res);
          _notify();
          return _Cycle.ok;
        }
        onPingsResult?.call(res);
      } on ApiException catch (e) {
        _lastError = e;
        final FailureKind kind = classifyFailure(e);
        if (kind == FailureKind.transient || kind == FailureKind.endpoint) {
          return _Cycle.transient;
        }
        if (kind == FailureKind.auth) {
          return _api.hasSession ? _Cycle.transient : _Cycle.auth;
        }
        if (kind == FailureKind.forbidden) return _Cycle.forbidden;
        if (kind == FailureKind.tooLarge && batch.length > 1) {
          _pingBatchSize = math.max(1, batch.length ~/ 2);
          continue;
        }
        // Invalid pings will never be accepted: drop them (location data is
        // best effort; actions and PODs are never dropped this way).
        await _outbox.deletePings(ids);
      }
      if (batch.length < _pingBatchSize) return _Cycle.ok;
    }
    return _Cycle.ok;
  }
}
