import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../config.dart';
import '../../data/sync_service.dart';
import '../../l10n/localizations.dart';
import '../../location/tracking_service.dart';
import '../../state/app_services.dart';
import '../../state/duty_controller.dart';
import '../../state/session_controller.dart';
import '../../state/settings_controller.dart';
import '../widgets/common.dart';
import '../widgets/settings_widgets.dart';
import 'consent_screen.dart';
import 'sync_problems_screen.dart';
import 'sync_queue_screen.dart';

/// "More" tab: account, language, sync queue, permissions, privacy notice,
/// server URL, map style, app version and sign-out.
class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  bool _loggingOut = false;
  LocationAccess? _location;
  bool? _notifications;

  @override
  void initState() {
    super.initState();
    unawaited(_loadPermissions());
  }

  Future<void> _loadPermissions() async {
    final LocationAccess location = await TrackingService.checkAccess();
    final bool notifications =
        await TrackingService.notificationPermissionGranted();
    if (!mounted) return;
    setState(() {
      _location = location;
      _notifications = notifications;
    });
  }

  Future<void> _logout() async {
    final AppServices services = context.read<AppServices>();
    final DutyController duty = services.duty;
    final bool ok = await confirmDialog(
      context,
      title: context.tr(Str.logoutConfirmTitle),
      body: duty.isOnDuty
          ? context.tr(Str.logoutOnDutyBody)
          : context.tr(Str.logoutConfirmBody),
      confirmLabel: context.tr(Str.logout),
    );
    if (!ok || !mounted) return;
    setState(() => _loggingOut = true);

    // End the shift first so `shift_end` is part of the final flush.
    await duty.endShiftForLogout();
    if (services.sync.isOnline) {
      await services.sync
          .syncNow(force: true)
          .timeout(const Duration(seconds: 20), onTimeout: () {});
    }
    await services.sync.refreshCounts();
    final int unsynced = services.sync.counts.unsynced;
    if (!mounted) return;
    if (unsynced > 0) {
      final bool really = await confirmDialog(
        context,
        title: context.tr(Str.logoutUnsyncedTitle),
        body: context.tr(Str.logoutUnsyncedBody, <String, Object?>{'n': unsynced}),
        confirmLabel: context.tr(Str.logoutAnyway),
      );
      if (!really) {
        if (mounted) setState(() => _loggingOut = false);
        return;
      }
    }
    await services.tracking.stop();
    await services.session.logout();
  }

  String _permissionLabel(bool? granted) => granted == null
      ? '…'
      : granted
          ? context.tr(Str.permissionGranted)
          : context.tr(Str.permissionDenied);

  @override
  Widget build(BuildContext context) {
    final SessionController session = context.watch<SessionController>();
    final SettingsController settings = context.watch<SettingsController>();
    final SyncService sync = context.watch<SyncService>();
    final User? user = session.user;
    final DriverMe? me = session.me;
    final String? plate = me?.shift?.vehiclePlate ?? me?.vehicle?.plateNumber;
    final ColorScheme scheme = Theme.of(context).colorScheme;

    return ListView(
      children: <Widget>[
        SectionHeader(context.tr(Str.account)),
        ListTile(
          leading: const Icon(Icons.badge_outlined),
          title: Text(me?.driver.name ?? user?.name ?? '-'),
          subtitle: Text(<String>[
            user?.email ?? '',
            if (me?.driver.employeeCode != null) me!.driver.employeeCode!,
            if (plate != null)
              context.tr(Str.vehiclePlate, <String, Object?>{'plate': plate}),
          ].where((String s) => s.isNotEmpty).join(' · ')),
        ),
        SectionHeader(context.tr(Str.language)),
        const Padding(
          padding: EdgeInsets.symmetric(horizontal: 16),
          child: Align(
            alignment: Alignment.centerLeft,
            child: LanguageSelector(),
          ),
        ),
        SectionHeader(context.tr(Str.syncTitle)),
        ListTile(
          leading: Icon(sync.isOnline ? Icons.cloud_done_outlined : Icons.cloud_off,
              color: sync.isOnline ? null : scheme.error),
          title: Text(context.tr(Str.syncQueue)),
          subtitle: Text(sync.counts.unsynced == 0
              ? context.tr(Str.allSynced)
              : '${context.tr(Str.pendingEvents, <String, Object?>{'n': sync.counts.events})} · '
                  '${context.tr(Str.pendingPods, <String, Object?>{'n': sync.counts.pods})}'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute<void>(builder: (_) => const SyncQueueScreen()),
          ),
        ),
        ListTile(
          leading: Icon(Icons.report_gmailerrorred_outlined,
              color: sync.counts.problems > 0 ? scheme.error : null),
          title: Text(context.tr(Str.syncProblems)),
          trailing: sync.counts.problems > 0
              ? Badge(
                  label: Text('${sync.counts.problems}'),
                  child: const Icon(Icons.chevron_right),
                )
              : const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute<void>(builder: (_) => const SyncProblemsScreen()),
          ),
        ),
        SectionHeader(context.tr(Str.permissions)),
        ListTile(
          leading: const Icon(Icons.location_on_outlined),
          title: Text(context.tr(Str.locationPermission)),
          subtitle: Text(_location == null
              ? '…'
              : _location == LocationAccess.granted
                  ? context.tr(Str.permissionGranted)
                  : _location == LocationAccess.serviceDisabled
                      ? context.tr(Str.gpsServiceDisabled)
                      : context.tr(Str.permissionDenied)),
          trailing: const Icon(Icons.open_in_new),
          onTap: () async {
            if (_location == LocationAccess.serviceDisabled) {
              await TrackingService.openLocationSettings();
            } else {
              await TrackingService.openAppSettings();
            }
            await _loadPermissions();
          },
        ),
        ListTile(
          leading: const Icon(Icons.notifications_outlined),
          title: Text(context.tr(Str.notificationPermission)),
          subtitle: Text(_permissionLabel(_notifications)),
          trailing: const Icon(Icons.open_in_new),
          onTap: () async {
            final bool granted =
                await TrackingService.ensureNotificationPermission();
            if (!granted) await TrackingService.openSystemAppSettings();
            await _loadPermissions();
          },
        ),
        SectionHeader(context.tr(Str.privacy)),
        ListTile(
          leading: const Icon(Icons.privacy_tip_outlined),
          title: Text(context.tr(Str.privacyNotice)),
          subtitle: Text(session.acceptedConsentVersion == null
              ? context.tr(Str.consentRequiredToStart)
              : context.tr(Str.consentAcceptedVersion,
                  <String, Object?>{'v': session.acceptedConsentVersion})),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute<void>(builder: (_) => const ConsentScreen()),
          ),
        ),
        SectionHeader(context.tr(Str.serverSettings)),
        ListTile(
          leading: const Icon(Icons.dns_outlined),
          title: Text(context.tr(Str.serverUrl)),
          subtitle: Text(settings.baseUrl),
          onTap: () => showServerUrlDialog(context),
        ),
        ListTile(
          leading: const Icon(Icons.layers_outlined),
          title: Text(context.tr(Str.mapStyleUrl)),
          subtitle: Text(settings.mapStyleUrl),
          onTap: () => showMapStyleDialog(context),
        ),
        ListTile(
          leading: const Icon(Icons.info_outline),
          title: Text(context.tr(Str.appVersion)),
          subtitle: const Text(AppConfig.appVersion),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
          child: FilledButton.tonalIcon(
            onPressed: _loggingOut ? null : _logout,
            icon: _loggingOut
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.logout),
            label: Text(context.tr(_loggingOut ? Str.loggingOut : Str.logout)),
          ),
        ),
      ],
    );
  }
}
