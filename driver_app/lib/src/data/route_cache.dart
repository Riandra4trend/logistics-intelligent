import '../api/models.dart';
import '../util/json.dart';
import 'database.dart';

/// Last route received from the server (raw JSON, per user) plus related
/// bookkeeping. The optimistic view is always rebuilt as
/// `cached server route + outbox overlay`, so the cache stays "server truth".
class CachedRoute {
  const CachedRoute({required this.route, required this.fetchedAt});

  final DriverRoute route;
  final DateTime fetchedAt;
}

class RouteCache {
  RouteCache(this._kv);

  final KvStore _kv;

  String _routeKey(String userId) => 'route_json:$userId';
  String _fetchedKey(String userId) => 'route_fetched_ms:$userId';
  String _ackKey(String userId) => 'route_ack_version:$userId';
  String _noRouteKey(String userId) => 'route_none_ms:$userId';

  Future<CachedRoute?> load(String userId) async {
    final Map<String, dynamic>? json = await _kv.getJson(_routeKey(userId));
    if (json == null) return null;
    final int? fetchedMs = await _kv.getInt(_fetchedKey(userId));
    try {
      return CachedRoute(
        route: DriverRoute.fromJson(json),
        fetchedAt: fetchedMs == null
            ? DateTime.fromMillisecondsSinceEpoch(0, isUtc: true)
            : DateTime.fromMillisecondsSinceEpoch(fetchedMs, isUtc: true),
      );
    } on Object {
      // Corrupt cache: drop it rather than crash on every start.
      await clear(userId);
      return null;
    }
  }

  Future<void> save(
      String userId, Map<String, dynamic> json, DateTime fetchedAt) async {
    await _kv.setJson(_routeKey(userId), json);
    await _kv.setInt(_fetchedKey(userId), fetchedAt.millisecondsSinceEpoch);
    await _kv.remove(_noRouteKey(userId));
  }

  /// Server answered `404 no_route`: forget the old route.
  Future<void> markNoRoute(String userId, DateTime at) async {
    await clear(userId);
    await _kv.setInt(_noRouteKey(userId), at.millisecondsSinceEpoch);
  }

  Future<DateTime?> noRouteSince(String userId) async {
    final int? ms = await _kv.getInt(_noRouteKey(userId));
    return ms == null ? null : DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true);
  }

  Future<void> clear(String userId) async {
    await _kv.remove(_routeKey(userId));
    await _kv.remove(_fetchedKey(userId));
  }

  /// Highest route version whose change notice the driver dismissed.
  Future<int?> acknowledgedVersion(String userId) =>
      _kv.getInt(_ackKey(userId));

  Future<void> setAcknowledgedVersion(String userId, int version) =>
      _kv.setInt(_ackKey(userId), version);

  /// Stop titles of an older route, used to name removed stops in the
  /// change dialog after the new version replaced the cache.
  static Map<String, String> stopTitles(DriverRoute route) =>
      <String, String>{
        for (final DriverStop s in route.route.stops) s.id: s.title,
      };

  static Map<String, dynamic> encodeTitles(Map<String, String> titles) =>
      Map<String, dynamic>.of(titles);

  static Map<String, String> decodeTitles(Map<String, dynamic>? json) =>
      json == null
          ? <String, String>{}
          : json.map((String k, dynamic v) => MapEntry(k, asString(v)));
}
