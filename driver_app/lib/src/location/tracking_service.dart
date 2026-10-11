import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
// Prefixed: permission_handler also exports a `ServiceStatus` enum that
// clashes with geolocator's.
import 'package:permission_handler/permission_handler.dart' as ph;

import '../api/models.dart';
import '../config.dart';

/// What the tracker is doing. GPS runs ONLY between shift start and shift
/// end (LG-FR-53); [TrackingMode.onBreak] uses a much lower cadence.
enum TrackingMode { off, onDuty, onBreak }

enum LocationAccess { granted, denied, deniedForever, serviceDisabled }

enum TrackingHealth {
  stopped,
  starting,
  waitingForFix,
  ok,
  serviceDisabled,
  permissionDenied,
  permissionDeniedForever,
  error,
}

/// Localized texts of the Android foreground-service notification.
class TrackingTexts {
  const TrackingTexts({
    required this.title,
    required this.text,
    required this.channel,
  });

  final String title;
  final String text;
  final String channel;
}

/// On-duty GPS tracking.
///
/// * Android foreground service with an ongoing notification (geolocator's
///   `ForegroundNotificationConfig`), so tracking survives the app being in
///   the background while the driver navigates in Google Maps/Waze.
/// * Fused provider, high accuracy, interval = `ping_interval_s` (15-30 s),
///   10 m distance filter; on break: balanced power, 120 s, 50 m.
/// * Pings are handed to [onPing] (written to the SQLite outbox and uploaded
///   in batches by the sync service).
/// * A stationary heartbeat re-sends the last fix every 60 s (5 min on
///   break) so the control tower does not flag the vehicle as offline.
class TrackingService extends ChangeNotifier {
  TrackingService({
    required Future<void> Function(PingIn ping) onPing,
    required TrackingTexts Function() texts,
  })  : _onPing = onPing,
        _texts = texts;

  final Future<void> Function(PingIn ping) _onPing;
  final TrackingTexts Function() _texts;

  TrackingMode _mode = TrackingMode.off;
  int _intervalS = AppConfig.defaultPingIntervalS;
  StreamSubscription<Position>? _positionSub;
  StreamSubscription<ServiceStatus>? _serviceSub;
  Timer? _heartbeat;
  Position? _lastPosition;
  DateTime? _lastFixAt;
  DateTime? _lastPingAt;
  TrackingHealth _health = TrackingHealth.stopped;
  String? _errorMessage;
  int _generation = 0;
  bool _disposed = false;

  TrackingMode get mode => _mode;
  bool get isActive => _mode != TrackingMode.off;
  TrackingHealth get health => _health;
  String? get errorMessage => _errorMessage;
  Position? get lastPosition => _lastPosition;
  DateTime? get lastPingAt => _lastPingAt;
  int get intervalS => _intervalS;

  GeoPoint? get lastPoint {
    final Position? p = _lastPosition;
    return p == null ? null : GeoPoint(p.latitude, p.longitude);
  }

  int get effectiveIntervalS =>
      _mode == TrackingMode.onBreak ? AppConfig.breakPingIntervalS : _intervalS;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _generation++;
    _heartbeat?.cancel();
    unawaited(_positionSub?.cancel());
    unawaited(_serviceSub?.cancel());
    super.dispose();
  }

  // ------------------------------------------------------------ permission

  /// Location services + runtime permission. With [request] the system
  /// permission dialog is shown when the permission is still undecided.
  static Future<LocationAccess> checkAccess({bool request = false}) async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        return LocationAccess.serviceDisabled;
      }
      LocationPermission permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied && request) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.always ||
          permission == LocationPermission.whileInUse) {
        return LocationAccess.granted;
      }
      if (permission == LocationPermission.deniedForever) {
        return LocationAccess.deniedForever;
      }
      return LocationAccess.denied;
    } on Object catch (e) {
      debugPrint('Location permission check failed: $e');
      return LocationAccess.denied;
    }
  }

  static Future<bool> openAppSettings() => Geolocator.openAppSettings();

  static Future<bool> openLocationSettings() =>
      Geolocator.openLocationSettings();

  /// Android 13+: the foreground-service notification is only visible in the
  /// shade when POST_NOTIFICATIONS is granted (tracking works regardless).
  static Future<bool> ensureNotificationPermission() async {
    if (defaultTargetPlatform != TargetPlatform.android) return true;
    try {
      ph.PermissionStatus status = await ph.Permission.notification.status;
      if (status == ph.PermissionStatus.denied) {
        status = await ph.Permission.notification.request();
      }
      return _isGranted(status);
    } on Object catch (e) {
      debugPrint('Notification permission request failed: $e');
      return false;
    }
  }

  static Future<bool> notificationPermissionGranted() async {
    if (defaultTargetPlatform != TargetPlatform.android) return true;
    try {
      return _isGranted(await ph.Permission.notification.status);
    } on Object {
      return false;
    }
  }

  static bool _isGranted(ph.PermissionStatus status) =>
      status == ph.PermissionStatus.granted ||
      status == ph.PermissionStatus.limited ||
      status == ph.PermissionStatus.provisional;

  /// Opens this app's system settings page (permanently denied permissions).
  static Future<bool> openSystemAppSettings() => ph.openAppSettings();

  // ------------------------------------------------------------- control

  /// Starts tracking (shift start / resume after app restart).
  Future<LocationAccess> start({
    required TrackingMode mode,
    required int intervalS,
    bool requestPermission = true,
  }) async {
    if (mode == TrackingMode.off) {
      await stop();
      return LocationAccess.granted;
    }
    _mode = mode;
    _intervalS = AppConfig.clampPingInterval(intervalS);
    return _restart(requestPermission: requestPermission);
  }

  Future<void> setMode(TrackingMode mode) async {
    if (mode == TrackingMode.off) {
      await stop();
      return;
    }
    if (mode == _mode) return;
    _mode = mode;
    await _restart(requestPermission: false);
  }

  Future<void> updateInterval(int seconds) async {
    final int clamped = AppConfig.clampPingInterval(seconds);
    if (clamped == _intervalS) return;
    _intervalS = clamped;
    if (_mode == TrackingMode.onDuty) await _restart(requestPermission: false);
  }

  /// Stops GPS completely (shift end, logout).
  Future<void> stop() async {
    _mode = TrackingMode.off;
    _generation++;
    _heartbeat?.cancel();
    _heartbeat = null;
    final StreamSubscription<Position>? sub = _positionSub;
    _positionSub = null;
    await sub?.cancel();
    final StreamSubscription<ServiceStatus>? serviceSub = _serviceSub;
    _serviceSub = null;
    await serviceSub?.cancel();
    _health = TrackingHealth.stopped;
    _errorMessage = null;
    _notify();
  }

  /// Called when the app resumes (e.g. back from the settings screen).
  Future<void> recheck() async {
    if (_mode == TrackingMode.off) return;
    if (_health == TrackingHealth.ok ||
        _health == TrackingHealth.waitingForFix ||
        _health == TrackingHealth.starting) {
      return;
    }
    await _restart(requestPermission: false);
  }

  Future<LocationAccess> _restart({required bool requestPermission}) async {
    final int gen = ++_generation;
    _heartbeat?.cancel();
    _heartbeat = null;
    final StreamSubscription<Position>? old = _positionSub;
    _positionSub = null;
    await old?.cancel();
    _health = TrackingHealth.starting;
    _errorMessage = null;
    _notify();

    _serviceSub ??= _listenServiceStatus();

    final LocationAccess access = await checkAccess(request: requestPermission);
    if (gen != _generation || _mode == TrackingMode.off) return access;
    if (access != LocationAccess.granted) {
      _health = access == LocationAccess.serviceDisabled
          ? TrackingHealth.serviceDisabled
          : access == LocationAccess.deniedForever
              ? TrackingHealth.permissionDeniedForever
              : TrackingHealth.permissionDenied;
      _notify();
      return access;
    }
    if (requestPermission) await ensureNotificationPermission();
    if (gen != _generation || _mode == TrackingMode.off) return access;

    try {
      _positionSub = Geolocator.getPositionStream(
        locationSettings: _locationSettings(),
      ).listen(
        (Position p) => _onPosition(p, gen),
        onError: (Object e) => _onStreamError(e, gen),
      );
      _health = _lastPosition == null
          ? TrackingHealth.waitingForFix
          : TrackingHealth.ok;
    } on Object catch (e) {
      _health = TrackingHealth.error;
      _errorMessage = e.toString();
    }
    _heartbeat = Timer.periodic(
        const Duration(seconds: 15), (_) => _onHeartbeat(gen));
    _notify();
    return access;
  }

  StreamSubscription<ServiceStatus>? _listenServiceStatus() {
    try {
      return Geolocator.getServiceStatusStream().listen(
        (ServiceStatus status) {
          if (_mode == TrackingMode.off) return;
          if (status == ServiceStatus.disabled) {
            _health = TrackingHealth.serviceDisabled;
            _notify();
          } else {
            unawaited(_restart(requestPermission: false));
          }
        },
        onError: (Object e) => debugPrint('Service status stream error: $e'),
      );
    } on Object catch (e) {
      debugPrint('Service status stream unavailable: $e');
      return null;
    }
  }

  LocationSettings _locationSettings() {
    final bool onBreak = _mode == TrackingMode.onBreak;
    final int interval = onBreak ? AppConfig.breakPingIntervalS : _intervalS;
    final int distance = onBreak
        ? AppConfig.onBreakDistanceFilterM
        : AppConfig.onDutyDistanceFilterM;
    final LocationAccuracy accuracy =
        onBreak ? LocationAccuracy.medium : LocationAccuracy.high;
    if (defaultTargetPlatform == TargetPlatform.android) {
      final TrackingTexts t = _texts();
      return AndroidSettings(
        accuracy: accuracy,
        distanceFilter: distance,
        intervalDuration: Duration(seconds: interval),
        foregroundNotificationConfig: ForegroundNotificationConfig(
          notificationTitle: t.title,
          notificationText: t.text,
          notificationChannelName: t.channel,
          enableWakeLock: AppConfig.trackingWakeLock,
          setOngoing: true,
        ),
      );
    }
    return LocationSettings(accuracy: accuracy, distanceFilter: distance);
  }

  // -------------------------------------------------------------- events

  void _onPosition(Position p, int gen) {
    if (gen != _generation || _mode == TrackingMode.off) return;
    final DateTime now = DateTime.now().toUtc();
    _lastPosition = p;
    _lastFixAt = now;
    _health = TrackingHealth.ok;

    final Duration minGap =
        Duration(milliseconds: (effectiveIntervalS * 800).round());
    final DateTime? last = _lastPingAt;
    if (last == null || now.difference(last) >= minGap) {
      // Guard against devices reporting a bogus fix time.
      final DateTime fixTime = p.timestamp.toUtc();
      final bool plausible =
          fixTime.difference(now).abs() < const Duration(minutes: 10);
      _record(p, plausible ? fixTime : now);
    }
    _notify();
  }

  void _onStreamError(Object error, int gen) {
    if (gen != _generation || _mode == TrackingMode.off) return;
    if (error is LocationServiceDisabledException) {
      _health = TrackingHealth.serviceDisabled;
    } else if (error is PermissionDeniedException) {
      _health = TrackingHealth.permissionDenied;
    } else {
      _health = TrackingHealth.error;
      _errorMessage = error.toString();
    }
    _notify();
  }

  void _onHeartbeat(int gen) {
    if (gen != _generation || _mode == TrackingMode.off) return;
    final Position? p = _lastPosition;
    final DateTime? fixAt = _lastFixAt;
    if (p == null || fixAt == null) return;
    final DateTime now = DateTime.now().toUtc();
    final Duration every = _mode == TrackingMode.onBreak
        ? AppConfig.heartbeatOnBreak
        : AppConfig.heartbeatOnDuty;
    final DateTime? last = _lastPingAt;
    if (last != null && now.difference(last) < every) return;
    if (now.difference(fixAt) > AppConfig.maxHeartbeatFixAge) return;
    _record(p, now);
  }

  void _record(Position p, DateTime ts) {
    final PingIn? ping = pingFromFix(
      ts: ts,
      lat: p.latitude,
      lng: p.longitude,
      speed: p.speed,
      heading: p.heading,
      accuracy: p.accuracy,
    );
    if (ping == null) return; // too inaccurate to be useful (or accepted)
    _lastPingAt = DateTime.now().toUtc();
    unawaited(_deliver(ping));
  }

  /// Builds a contract-valid [PingIn] from raw fix values, or null when the
  /// fix should not be sent (accuracy worse than 500 m). Out-of-range speed
  /// / heading values are omitted instead of failing the whole batch.
  static PingIn? pingFromFix({
    required DateTime ts,
    required double lat,
    required double lng,
    required double speed,
    required double heading,
    required double accuracy,
  }) {
    if (lat.isNaN || lng.isNaN || lat.abs() > 90 || lng.abs() > 180) {
      return null;
    }
    if (accuracy > AppConfig.maxPingAccuracyM) return null;
    return PingIn(
      ts: ts.toUtc(),
      lat: lat,
      lng: lng,
      speedMps: speed >= 0 && speed <= AppConfig.maxPingSpeedMps ? speed : null,
      heading: heading >= 0 && heading <= 360 ? heading : null,
      accuracyM: accuracy > 0 ? accuracy : null,
    );
  }

  Future<void> _deliver(PingIn ping) async {
    try {
      await _onPing(ping);
    } on Object catch (e) {
      debugPrint('Could not queue ping: $e');
    }
  }

  // ------------------------------------------------------------- stamps

  /// Location for an action/POD stamp: the last tracked fix when recent,
  /// otherwise a quick one-off fix. No fresh fix is taken while off duty.
  Future<Position?> locationForStamp() async {
    final Position? p = _lastPosition;
    final DateTime? at = _lastFixAt;
    if (p != null &&
        at != null &&
        DateTime.now().toUtc().difference(at) < const Duration(minutes: 2)) {
      return p;
    }
    if (_mode == TrackingMode.off) return p;
    try {
      return await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 8),
        ),
      );
    } on Object {
      if (p != null) return p;
      try {
        return await Geolocator.getLastKnownPosition();
      } on Object {
        return null;
      }
    }
  }
}
