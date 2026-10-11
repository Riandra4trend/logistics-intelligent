import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../api/token_store.dart';
import '../data/database.dart';
import '../data/outbox.dart';
import '../data/outbox_models.dart';
import '../data/pod_files.dart';
import '../data/route_cache.dart';
import '../data/sync_policy.dart';
import '../data/sync_service.dart';
import '../l10n/localizations.dart';
import '../location/tracking_service.dart';
import 'duty_controller.dart';
import 'notifications_controller.dart';
import 'route_controller.dart';
import 'session_controller.dart';
import 'settings_controller.dart';
import 'stop_actions.dart';

/// Composition root: creates every service once and wires them together.
class AppServices {
  AppServices._({
    required this.settings,
    required this.database,
    required this.api,
    required this.outbox,
    required this.files,
    required this.sync,
    required this.tracking,
    required this.session,
    required this.route,
    required this.notifications,
    required this.duty,
    required this.actions,
  });

  final SettingsController settings;
  final AppDatabase database;
  final ApiClient api;
  final Outbox outbox;
  final PodFileStore files;
  final SyncService sync;
  final TrackingService tracking;
  final SessionController session;
  final RouteController route;
  final NotificationsController notifications;
  final DutyController duty;
  final StopActions actions;

  String? _currentUserId;
  String _currentBaseUrl = '';

  static Future<AppServices> create() async {
    final SharedPreferences prefs = await SharedPreferences.getInstance();
    final SettingsController settings = SettingsController(prefs);
    final AppDatabase database = await AppDatabase.open();
    final KvStore kv = KvStore(database.db);
    final TokenStore tokens = TokenStore();
    await tokens.load();
    final ApiClient api = ApiClient(
      baseUrl: settings.baseUrl,
      tokens: tokens,
      language: () => settings.languageCode,
    );
    final Outbox outbox = Outbox(database.db);
    final PodFileStore files = await PodFileStore.open();
    final SyncService sync = SyncService(api: api, outbox: outbox, files: files);
    final TrackingService tracking = TrackingService(
      onPing: sync.enqueuePing,
      texts: () {
        final AppLocalizations l = AppLocalizations(settings.languageCode);
        return TrackingTexts(
          title: l.t(Str.trackingNotificationTitle),
          text: l.t(Str.trackingNotificationText),
          channel: l.t(Str.trackingNotificationChannel),
        );
      },
    );
    final SessionController session =
        SessionController(api: api, kv: kv, settings: settings);
    final RouteController route = RouteController(
      api: api,
      cache: RouteCache(kv),
      outbox: outbox,
      kv: kv,
    );
    final NotificationsController notifications =
        NotificationsController(api: api, db: database.db);
    final DutyController duty = DutyController(
      kv: kv,
      outbox: outbox,
      tracking: tracking,
      sync: sync,
      session: session,
    );
    final StopActions actions = StopActions(
      sync: sync,
      tracking: tracking,
      files: files,
      session: session,
    );

    final AppServices services = AppServices._(
      settings: settings,
      database: database,
      api: api,
      outbox: outbox,
      files: files,
      sync: sync,
      tracking: tracking,
      session: session,
      route: route,
      notifications: notifications,
      duty: duty,
      actions: actions,
    );
    services._wire();
    await sync.start();
    await session.restore();
    return services;
  }

  void _wire() {
    _currentBaseUrl = settings.baseUrl;
    api.onReachability = sync.markReachable;
    api.onSessionExpired = session.handleSessionExpired;

    sync.onOverlayChanged = () => unawaited(route.recomputeView());
    sync.onRouteRefreshNeeded = () => unawaited(route.refresh());
    sync.onRouteVersion = route.onRouteVersion;
    sync.onEventRejected = (OutboxEvent event, DriverEventResult result) {
      duty.onEventRejected(event, result);
      if (result.code == 'consent_required') {
        // The required consent version changed: reload it so the consent
        // screen is shown again before the next shift start.
        unawaited(session.refreshMe());
      }
    };
    sync.onPingsResult = (PingsResponse r) {
      // The server considers the driver off duty (pings are now paused by
      // the sync service): re-read the shift state; the duty controller
      // stops GPS if the shift was ended remotely.
      if (isOffDutyResponse(r)) unawaited(session.refreshMe());
    };

    session.onDriverMe = (DriverMe me) {
      unawaited(duty.reconcile(me));
      unawaited(tracking.updateInterval(me.pingIntervalS));
      final String? shiftStatus = me.shift?.status;
      if (duty.isOnDuty &&
          (shiftStatus == 'on_duty' || shiftStatus == 'on_break')) {
        // Server confirms the shift is running: pings may flow again.
        sync.resumePings();
      }
    };
    notifications.onNew = (List<DriverNotification> fresh) {
      final int current = route.route?.route.version ?? 0;
      final bool routeChanged = fresh.any((DriverNotification n) =>
          (n.routeVersion ?? 0) > current ||
          n.kind == 'route_changed' ||
          n.kind == 'stop_added' ||
          n.kind == 'stop_removed');
      if (routeChanged) unawaited(route.refresh());
    };

    session.addListener(_onSessionChanged);
    settings.addListener(_onSettingsChanged);
  }

  void _onSessionChanged() {
    final String? uid = session.isSignedIn ? session.userId : null;
    if (uid == _currentUserId) return;
    _currentUserId = uid;
    sync.setUser(uid);
    unawaited(_switchUser(uid));
  }

  Future<void> _switchUser(String? uid) async {
    try {
      await duty.restoreForUser(uid);
      await notifications.setUser(uid);
      await route.setUser(uid);
      if (uid != null) {
        unawaited(route.refresh());
        unawaited(notifications.poll());
      }
    } on Object catch (e, st) {
      debugPrint('Switching user failed: $e\n$st');
    }
  }

  void _onSettingsChanged() {
    final String url = settings.baseUrl;
    if (url != _currentBaseUrl) {
      _currentBaseUrl = url;
      api.updateBaseUrl(url);
    }
  }

  /// Foreground refresh (every 60 s while visible and online).
  Future<void> refreshForeground() async {
    if (!session.isSignedIn) return;
    await route.refresh();
    await notifications.poll();
  }

  /// Sign-out: end the shift (queued), try to flush the outbox, revoke the
  /// session. Unsynced items stay on the device for the next sign-in.
  Future<void> logout() async {
    await duty.endShiftForLogout();
    if (sync.isOnline) {
      await sync.syncNow(force: true).timeout(
            const Duration(seconds: 20),
            onTimeout: () {},
          );
    }
    await tracking.stop();
    await session.logout();
  }
}
