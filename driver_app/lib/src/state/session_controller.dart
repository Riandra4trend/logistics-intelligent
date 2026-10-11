import 'dart:async';

import 'package:flutter/foundation.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
import '../api/models.dart';
import '../data/database.dart';
import 'settings_controller.dart';

enum SessionStatus { unknown, signedOut, signedIn }

/// Why the driver is on the login screen (shown as a banner there).
enum SignedOutReason { none, expired, notDriver }

/// Authentication state, the driver profile (`GET /driver/me`, cached for
/// offline starts) and the locally accepted consent version (UU PDP).
class SessionController extends ChangeNotifier {
  SessionController({
    required ApiClient api,
    required KvStore kv,
    required SettingsController settings,
  })  : _api = api,
        _kv = kv,
        _settings = settings;

  final ApiClient _api;
  final KvStore _kv;
  final SettingsController _settings;

  SessionStatus _status = SessionStatus.unknown;
  SignedOutReason _signedOutReason = SignedOutReason.none;
  String? _signedOutDetail;
  User? _user;
  DriverMe? _me;
  DateTime? _meFetchedAt;
  bool _loadingMe = false;
  ApiException? _meError;
  String? _acceptedConsentVersion;
  bool _disposed = false;

  /// Called with every fresh `/driver/me` (duty reconciliation, ping cadence).
  void Function(DriverMe me)? onDriverMe;

  SessionStatus get status => _status;
  SignedOutReason get signedOutReason => _signedOutReason;

  /// Server message that accompanied a forced sign-out (if any).
  String? get signedOutDetail => _signedOutDetail;
  bool get isSignedIn => _status == SessionStatus.signedIn;
  User? get user => _user;
  String? get userId => _user?.id;
  DriverMe? get me => _me;
  DateTime? get meFetchedAt => _meFetchedAt;
  bool get loadingMe => _loadingMe;
  ApiException? get meError => _meError;
  String? get acceptedConsentVersion => _acceptedConsentVersion;

  /// Consent text version the server requires (null until the profile was
  /// loaded at least once).
  String? get requiredConsentVersion => _me?.consent.requiredVersion;

  /// The locally accepted version differs from the required one.
  bool get needsConsent {
    final String? requiredVersion = requiredConsentVersion;
    if (requiredVersion == null || requiredVersion.isEmpty) return false;
    return _acceptedConsentVersion != requiredVersion;
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  /// Restores a previous session from secure storage (works offline).
  Future<void> restore() async {
    final User? u = _api.tokens.user;
    if (_api.hasSession && u != null && u.isDriver) {
      _user = u;
      await _loadLocal(u.id);
      _status = SessionStatus.signedIn;
      _notify();
      unawaited(refreshMe());
    } else {
      _status = SessionStatus.signedOut;
      _notify();
    }
  }

  /// `POST /auth/login`; throws [ApiException] (code `not_driver` for other
  /// roles, `invalid_credentials`, `user_inactive`, network errors).
  Future<void> login(String email, String password) async {
    final TokenPair pair = await _api.login(email, password);
    await _settings.setLastEmail(email);
    _user = pair.user;
    _signedOutReason = SignedOutReason.none;
    _signedOutDetail = null;
    await _loadLocal(pair.user.id);
    _status = SessionStatus.signedIn;
    _notify();
    unawaited(refreshMe());
  }

  Future<void> _loadLocal(String userId) async {
    _acceptedConsentVersion = await _kv.get('consent_accepted:$userId');
    final Map<String, dynamic>? cached = await _kv.getJson('driver_me:$userId');
    if (cached != null) {
      try {
        _me = DriverMe.fromJson(cached);
        final int? ms = await _kv.getInt('driver_me_fetched_ms:$userId');
        _meFetchedAt = ms == null
            ? null
            : DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true);
      } on Object {
        _me = null;
      }
    } else {
      _me = null;
      _meFetchedAt = null;
    }
  }

  /// `GET /driver/me` (profile, today's shift, consent version, ping cadence).
  Future<void> refreshMe() async {
    final String? uid = userId;
    if (uid == null || _loadingMe) return;
    _loadingMe = true;
    _notify();
    try {
      final Map<String, dynamic> json = await _api.getDriverMeJson();
      if (userId != uid) return;
      final DriverMe me = DriverMe.fromJson(json);
      _me = me;
      _meFetchedAt = DateTime.now().toUtc();
      _meError = null;
      await _kv.setJson('driver_me:$uid', json);
      await _kv.setInt(
          'driver_me_fetched_ms:$uid', _meFetchedAt!.millisecondsSinceEpoch);
      onDriverMe?.call(me);
    } on ApiException catch (e) {
      _meError = e;
      if (e.isForbidden) {
        // Not (or no longer) an active driver: role changed, user inactive or
        // "driver profile inactive".
        _signedOutDetail = e.message;
        await _signOutLocally(SignedOutReason.notDriver);
      }
    } finally {
      _loadingMe = false;
      _notify();
    }
  }

  Future<void> acceptConsent(String version) async {
    final String? uid = userId;
    if (uid == null) return;
    _acceptedConsentVersion = version;
    await _kv.set('consent_accepted:$uid', version);
    _notify();
  }

  /// Refresh token rejected: back to the login screen. The outbox and the
  /// persisted duty state are kept for when the same driver signs in again.
  void handleSessionExpired() {
    if (_status != SessionStatus.signedIn) return;
    _status = SessionStatus.signedOut;
    _signedOutReason = SignedOutReason.expired;
    _notify();
  }

  Future<void> _signOutLocally(SignedOutReason reason) async {
    await _api.logout();
    _status = SessionStatus.signedOut;
    _signedOutReason = reason;
    _notify();
  }

  /// Explicit sign-out (the caller ended the shift and tried to sync first).
  Future<void> logout() async {
    await _api.logout();
    _user = null;
    _me = null;
    _meFetchedAt = null;
    _acceptedConsentVersion = null;
    _status = SessionStatus.signedOut;
    _signedOutReason = SignedOutReason.none;
    _notify();
  }
}
