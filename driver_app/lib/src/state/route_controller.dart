import 'dart:async';

import 'package:flutter/foundation.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
import '../api/models.dart';
import '../data/database.dart';
import '../data/outbox.dart';
import '../data/outbox_models.dart';
import '../data/route_cache.dart';
import '../data/route_logic.dart';
import '../util/json.dart';

/// Today's route: last server version (cached for offline use) with the
/// driver's own outbox events applied on top (optimistic view), plus the
/// unseen route-change notices (LG-FR-35).
class RouteController extends ChangeNotifier {
  RouteController({
    required ApiClient api,
    required RouteCache cache,
    required Outbox outbox,
    required KvStore kv,
  })  : _api = api,
        _cache = cache,
        _outbox = outbox,
        _kv = kv;

  final ApiClient _api;
  final RouteCache _cache;
  final Outbox _outbox;
  final KvStore _kv;

  String? _userId;
  DriverRoute? _server;
  DriverRoute? _view;
  DateTime? _fetchedAt;
  bool _loading = false;
  bool _noRoute = false;
  ApiException? _error;
  List<RouteChange> _unseenChanges = <RouteChange>[];
  Map<String, String> _knownTitles = <String, String>{};
  int _changeTick = 0;
  Future<void>? _inFlight;
  bool _disposed = false;

  /// Optimistic view (server route + local events). Null when unknown.
  DriverRoute? get route => _view;
  bool get loading => _loading;

  /// The server answered `404 no_route`.
  bool get noRoute => _noRoute;
  ApiException? get error => _error;
  DateTime? get fetchedAt => _fetchedAt;
  List<RouteChange> get unseenChanges => _unseenChanges;

  /// Increments whenever a new route version with changes arrived.
  int get changeTick => _changeTick;

  RouteProgress get progress =>
      computeProgress(_view?.route.stops ?? const <DriverStop>[]);

  DriverStop? stopById(String id) => _view?.stopById(id);

  /// Title of a stop, also for stops that were removed from the route.
  String titleOf(String stopId) =>
      _view?.stopById(stopId)?.title ?? _knownTitles[stopId] ?? stopId;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  String _changesKey(String uid) => 'route_changes:$uid';

  // --------------------------------------------------------------- loading

  Future<void> setUser(String? userId) async {
    _userId = userId;
    _server = null;
    _view = null;
    _fetchedAt = null;
    _error = null;
    _noRoute = false;
    _unseenChanges = <RouteChange>[];
    _knownTitles = <String, String>{};
    if (userId != null) {
      final CachedRoute? cached = await _cache.load(userId);
      if (_userId != userId) return;
      _server = cached?.route;
      _fetchedAt = cached?.fetchedAt;
      _noRoute = cached == null && await _cache.noRouteSince(userId) != null;
      await _loadUnseenChanges(userId);
    }
    await recomputeView();
  }

  /// Rebuilds the optimistic view from the outbox (after every local action
  /// and every sync result).
  Future<void> recomputeView() async {
    final String? uid = _userId;
    final DriverRoute? server = _server;
    if (uid == null || server == null) {
      _view = null;
      _notify();
      return;
    }
    final List<OutboxEvent> overlay = await _outbox.overlayEvents(uid);
    if (_userId != uid || !identical(_server, server)) return;
    _view = applyLocalEvents(server, overlay);
    _notify();
  }

  /// `GET /driver/route?since_version=`. Single flight.
  Future<void> refresh() {
    return _inFlight ??= _refresh().whenComplete(() => _inFlight = null);
  }

  Future<void> _refresh() async {
    final String? uid = _userId;
    if (uid == null) return;
    _loading = true;
    _notify();
    final DateTime started = DateTime.now().toUtc();
    final DriverRoute? previous = _server;
    try {
      final Map<String, dynamic> json =
          await _api.getRouteJson(sinceVersion: previous?.route.version);
      if (_userId != uid) return;
      final DriverRoute fresh = DriverRoute.fromJson(json);
      final List<RouteChange> changes = changesSince(previous, fresh);
      if (previous != null) {
        _knownTitles.addAll(RouteCache.stopTitles(previous));
      }
      _knownTitles.addAll(RouteCache.stopTitles(fresh));
      if (changes.isNotEmpty) {
        final int? acked = await _cache.acknowledgedVersion(uid);
        final List<RouteChange> relevant = changes
            .where((RouteChange c) => acked == null || c.version > acked)
            .toList();
        if (relevant.isNotEmpty) {
          _unseenChanges = <RouteChange>[..._unseenChanges, ...relevant];
          _changeTick++;
        }
      }
      _server = fresh;
      _fetchedAt = started;
      _noRoute = false;
      _error = null;
      await _cache.save(uid, json, started);
      // Events acknowledged before this fetch are now part of server truth.
      await _outbox.purgeAckedBefore(uid, started);
      await _saveUnseenChanges(uid);
    } on ApiException catch (e) {
      if (_userId != uid) return;
      // Only the contract's `no_route` means "nothing planned"; a generic
      // 404 `not_found` (e.g. wrong server URL) is shown as an error.
      if (e.statusCode == 404 && e.code == 'no_route') {
        _noRoute = true;
        _server = null;
        _error = null;
        _unseenChanges = <RouteChange>[];
        await _cache.markNoRoute(uid, started);
        await _saveUnseenChanges(uid);
      } else {
        _error = e;
      }
    } finally {
      _loading = false;
      await recomputeView();
    }
  }

  /// `route_version` from an events response: fetch when newer.
  void onRouteVersion(int version) {
    final DriverRoute? s = _server;
    if (s == null || version > s.route.version) unawaited(refresh());
  }

  // --------------------------------------------------------- change notices

  Future<void> acknowledgeChanges() async {
    final String? uid = _userId;
    if (uid == null || _unseenChanges.isEmpty) return;
    int maxVersion = 0;
    for (final RouteChange c in _unseenChanges) {
      if (c.version > maxVersion) maxVersion = c.version;
    }
    final int current = _server?.route.version ?? 0;
    await _cache.setAcknowledgedVersion(
        uid, maxVersion > current ? maxVersion : current);
    _unseenChanges = <RouteChange>[];
    await _saveUnseenChanges(uid);
    _notify();
  }

  Future<void> _saveUnseenChanges(String uid) async {
    await _kv.setJson(_changesKey(uid), <String, dynamic>{
      'changes': _unseenChanges.map((RouteChange c) => c.toJson()).toList(),
      'titles': RouteCache.encodeTitles(_knownTitles),
    });
  }

  Future<void> _loadUnseenChanges(String uid) async {
    final Map<String, dynamic>? json = await _kv.getJson(_changesKey(uid));
    if (json == null) return;
    _unseenChanges = asList(json['changes'])
        .map((Object? e) => RouteChange.fromJson(asMap(e)))
        .toList();
    _knownTitles = RouteCache.decodeTitles(asMapOrNull(json['titles']));
  }
}
