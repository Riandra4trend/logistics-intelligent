import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../config.dart';
import '../../data/sync_service.dart';
import '../../l10n/localizations.dart';
import '../../state/app_services.dart';
import '../../state/duty_controller.dart';
import '../../state/notifications_controller.dart';
import '../../state/route_controller.dart';
import '../widgets/common.dart';
import '../widgets/route_change_banner.dart';
import '../widgets/sync_indicator.dart';
import 'incident_screen.dart';
import 'map_tab.dart';
import 'notifications_tab.dart';
import 'route_tab.dart';
import 'settings_screen.dart';
import 'swap_stops_screen.dart';
import 'sync_problems_screen.dart';

/// Signed-in shell: Route / Map / Inbox / More tabs, sync indicator,
/// foreground polling (route + notifications every 60 s while visible) and
/// one-off notices (route changed, sync conflicts, shift ended remotely).
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  int _tab = 0;
  Timer? _poller;
  StreamSubscription<SyncNotice>? _syncNotices;
  StreamSubscription<DutyNotice>? _dutyNotices;
  late final AppServices _services;
  int _seenChangeTick = 0;

  @override
  void initState() {
    super.initState();
    _services = context.read<AppServices>();
    WidgetsBinding.instance.addObserver(this);
    _syncNotices = _services.sync.notices.listen(_onSyncNotice);
    _dutyNotices = _services.duty.notices.listen(_onDutyNotice);
    _seenChangeTick = _services.route.changeTick;
    _services.route.addListener(_onRouteChanged);
    _startPolling();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poller?.cancel();
    unawaited(_syncNotices?.cancel());
    unawaited(_dutyNotices?.cancel());
    _services.route.removeListener(_onRouteChanged);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _startPolling();
      unawaited(_services.tracking.recheck());
      unawaited(_services.refreshForeground());
      unawaited(_services.sync.refreshCounts());
    } else if (state == AppLifecycleState.paused) {
      // Background: no route polling (battery). GPS + ping upload continue
      // through the foreground service while on duty.
      _poller?.cancel();
      _poller = null;
    }
  }

  void _startPolling() {
    _poller?.cancel();
    _poller = Timer.periodic(AppConfig.routeRefreshInterval, (_) {
      if (_services.sync.hasConnectivity) {
        unawaited(_services.refreshForeground());
      }
    });
  }

  void _onRouteChanged() {
    final RouteController route = _services.route;
    if (route.changeTick == _seenChangeTick || !mounted) return;
    _seenChangeTick = route.changeTick;
    showSnack(
      context,
      context.tr(Str.routeChangedSnack),
      action: SnackBarAction(
        label: context.tr(Str.viewChanges),
        onPressed: () => showRouteChangesDialog(context),
      ),
    );
  }

  void _onSyncNotice(SyncNotice notice) {
    if (!mounted) return;
    switch (notice.kind) {
      case SyncNoticeKind.conflict:
        showSnack(context, context.tr(Str.conflictNotice));
      case SyncNoticeKind.rejected:
        showSnack(
          context,
          context.tr(Str.rejectedNotice, <String, Object?>{'n': notice.count}),
          action: SnackBarAction(
            label: context.tr(Str.details),
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                  builder: (_) => const SyncProblemsScreen()),
            ),
          ),
        );
      case SyncNoticeKind.forbidden:
        showSnack(context, context.tr(Str.syncForbidden));
    }
  }

  void _onDutyNotice(DutyNotice notice) {
    if (!mounted) return;
    switch (notice.kind) {
      case DutyNoticeKind.endedByServer:
        showSnack(context, context.tr(Str.shiftEndedByServer));
      case DutyNoticeKind.shiftStartRejected:
        showSnack(
          context,
          context.tr(Str.shiftStartRejected,
              <String, Object?>{'reason': notice.message ?? ''}),
        );
      case DutyNoticeKind.breakRejected:
        showSnack(context, notice.message ?? context.tr(Str.unknownError));
    }
  }

  Future<void> _onMenu(String value) async {
    switch (value) {
      case 'incident':
        await Navigator.of(context).push(
          MaterialPageRoute<void>(builder: (_) => const IncidentScreen()),
        );
      case 'swap':
        await Navigator.of(context).push(
          MaterialPageRoute<void>(builder: (_) => const SwapStopsScreen()),
        );
      case 'refresh':
        await _services.refreshForeground();
    }
  }

  String _title() {
    switch (_tab) {
      case 0:
        return context.tr(Str.todayRoute);
      case 1:
        return context.tr(Str.tabMap);
      case 2:
        return context.tr(Str.notificationsTitle);
      default:
        return context.tr(Str.settingsTitle);
    }
  }

  Widget _body() {
    switch (_tab) {
      case 0:
        return const RouteTab();
      case 1:
        return const MapTab();
      case 2:
        return const NotificationsTab();
      default:
        return const SettingsScreen();
    }
  }

  @override
  Widget build(BuildContext context) {
    final NotificationsController notifications =
        context.watch<NotificationsController>();
    final bool hasRoute = context.select<RouteController, bool>(
        (RouteController r) => r.route != null);
    final int unread = notifications.unreadCount;

    return Scaffold(
      appBar: AppBar(
        title: Text(_title()),
        actions: <Widget>[
          const SyncIndicator(),
          if (_tab <= 1)
            PopupMenuButton<String>(
              onSelected: (String v) => unawaited(_onMenu(v)),
              itemBuilder: (BuildContext ctx) => <PopupMenuEntry<String>>[
                PopupMenuItem<String>(
                  value: 'incident',
                  child: ListTile(
                    leading: const Icon(Icons.report_problem_outlined),
                    title: Text(ctx.tr(Str.reportIncident)),
                    contentPadding: EdgeInsets.zero,
                  ),
                ),
                PopupMenuItem<String>(
                  value: 'swap',
                  enabled: hasRoute,
                  child: ListTile(
                    leading: const Icon(Icons.swap_vert),
                    title: Text(ctx.tr(Str.reorderStops)),
                    contentPadding: EdgeInsets.zero,
                  ),
                ),
                PopupMenuItem<String>(
                  value: 'refresh',
                  child: ListTile(
                    leading: const Icon(Icons.refresh),
                    title: Text(ctx.tr(Str.refresh)),
                    contentPadding: EdgeInsets.zero,
                  ),
                ),
              ],
            ),
        ],
      ),
      body: Column(
        children: <Widget>[
          const OfflineBanner(),
          Expanded(child: _body()),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (int i) => setState(() => _tab = i),
        destinations: <NavigationDestination>[
          NavigationDestination(
            icon: const Icon(Icons.list_alt_outlined),
            selectedIcon: const Icon(Icons.list_alt),
            label: context.tr(Str.tabRoute),
          ),
          NavigationDestination(
            icon: const Icon(Icons.map_outlined),
            selectedIcon: const Icon(Icons.map),
            label: context.tr(Str.tabMap),
          ),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: unread > 0,
              label: Text('$unread'),
              child: const Icon(Icons.notifications_outlined),
            ),
            selectedIcon: const Icon(Icons.notifications),
            label: context.tr(Str.tabNotifications),
          ),
          NavigationDestination(
            icon: const Icon(Icons.more_horiz),
            label: context.tr(Str.tabMore),
          ),
        ],
      ),
    );
  }
}
