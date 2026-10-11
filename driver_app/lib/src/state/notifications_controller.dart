import 'package:flutter/foundation.dart';
import 'package:sqflite/sqflite.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
import '../api/models.dart';
import '../util/json.dart';

/// Driver inbox (`GET /driver/notifications?since=`), polled together with
/// the route refresh and cached in SQLite for offline reading.
class NotificationsController extends ChangeNotifier {
  NotificationsController({required ApiClient api, required Database db})
      : _api = api,
        _db = db;

  final ApiClient _api;
  final Database _db;

  String? _userId;
  List<DriverNotification> _items = <DriverNotification>[];
  bool _loading = false;
  ApiException? _error;
  bool _disposed = false;

  /// New items from the last poll (e.g. to trigger a route refresh).
  void Function(List<DriverNotification> fresh)? onNew;

  List<DriverNotification> get items => _items;
  int get unreadCount =>
      _items.where((DriverNotification n) => !n.isRead).length;
  bool get loading => _loading;
  ApiException? get error => _error;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  Future<void> setUser(String? userId) async {
    _userId = userId;
    _items = <DriverNotification>[];
    _error = null;
    if (userId != null) await _reload(userId);
    _notify();
  }

  Future<void> _reload(String uid) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'notifications',
      where: 'user_id = ?',
      whereArgs: <Object?>[uid],
      orderBy: 'created_ms DESC',
      limit: 200,
    );
    if (_userId != uid) return;
    _items = rows
        .map((Map<String, Object?> r) => DriverNotification(
              id: asString(r['id']),
              kind: asString(r['kind']),
              title: asString(r['title']),
              body: asString(r['body']),
              createdAt: asDateTime(r['created_at']),
              routeVersion: asIntOrNull(r['route_version']),
              isRead: asInt(r['is_read']) == 1,
            ))
        .toList();
  }

  /// Fetches notifications newer than the newest cached one.
  Future<void> poll() async {
    final String? uid = _userId;
    if (uid == null || _loading) return;
    _loading = true;
    _notify();
    try {
      final DateTime? since = _items.isEmpty ? null : _items.first.createdAt;
      final List<DriverNotification> fetched =
          await _api.getNotifications(since: since);
      if (_userId != uid) return;
      final Set<String> known =
          _items.map((DriverNotification n) => n.id).toSet();
      final List<DriverNotification> fresh = fetched
          .where((DriverNotification n) => !known.contains(n.id))
          .toList();
      if (fresh.isNotEmpty) {
        final Batch batch = _db.batch();
        for (final DriverNotification n in fresh) {
          batch.insert(
            'notifications',
            <String, Object?>{
              'id': n.id,
              'user_id': uid,
              'kind': n.kind,
              'title': n.title,
              'body': n.body,
              'created_ms': n.createdAt.millisecondsSinceEpoch,
              'created_at': iso(n.createdAt),
              'route_version': n.routeVersion,
              'is_read': 0,
            },
            conflictAlgorithm: ConflictAlgorithm.ignore,
          );
        }
        await batch.commit(noResult: true);
        await _reload(uid);
        onNew?.call(fresh);
      }
      _error = null;
    } on ApiException catch (e) {
      _error = e;
    } finally {
      _loading = false;
      _notify();
    }
  }

  Future<void> markAllRead() async {
    final String? uid = _userId;
    if (uid == null) return;
    await _db.update(
      'notifications',
      <String, Object?>{'is_read': 1},
      where: 'user_id = ? AND is_read = 0',
      whereArgs: <Object?>[uid],
    );
    await _reload(uid);
    _notify();
  }
}
