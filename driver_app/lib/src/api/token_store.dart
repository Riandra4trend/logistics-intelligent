import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../util/json.dart';
import 'models.dart';

/// Access/refresh tokens and the signed-in user, kept in the Android
/// Keystore-backed secure storage and cached in memory.
class TokenStore {
  TokenStore([FlutterSecureStorage? storage])
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  static const String _kAccess = 'auth.access_token';
  static const String _kRefresh = 'auth.refresh_token';
  static const String _kUser = 'auth.user';

  String? _accessToken;
  String? _refreshToken;
  User? _user;

  String? get accessToken => _accessToken;
  String? get refreshToken => _refreshToken;
  User? get user => _user;

  /// A refresh token and a user are known (the access token may be expired).
  bool get hasSession => _refreshToken != null && _user != null;

  Future<void> load() async {
    try {
      _accessToken = await _storage.read(key: _kAccess);
      _refreshToken = await _storage.read(key: _kRefresh);
      final String? userJson = await _storage.read(key: _kUser);
      _user = userJson == null
          ? null
          : User.fromJson(asMap(jsonDecode(userJson)));
    } on Object {
      // Keystore problems (e.g. after a backup restore) → treat as signed out.
      _accessToken = null;
      _refreshToken = null;
      _user = null;
    }
  }

  Future<void> save(TokenPair pair) async {
    _accessToken = pair.accessToken;
    _refreshToken = pair.refreshToken;
    _user = pair.user;
    await _storage.write(key: _kAccess, value: pair.accessToken);
    await _storage.write(key: _kRefresh, value: pair.refreshToken);
    await _storage.write(key: _kUser, value: jsonEncode(pair.user.toJson()));
  }

  Future<void> clear() async {
    _accessToken = null;
    _refreshToken = null;
    _user = null;
    try {
      await _storage.delete(key: _kAccess);
      await _storage.delete(key: _kRefresh);
      await _storage.delete(key: _kUser);
    } on Object {
      // Nothing else we can do; the in-memory session is already cleared.
    }
  }
}
