import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../l10n/localizations.dart';
import '../../location/tracking_service.dart';
import '../../state/duty_controller.dart';
import '../../state/session_controller.dart';
import '../../util/time_format.dart';
import '../screens/consent_screen.dart';
import 'common.dart';

// ----------------------------------------------------------------- flows

/// Start (or resume) shift: profile loaded → consent accepted (UU PDP) →
/// location permission granted → `shift_start` queued + GPS on.
Future<void> startShiftFlow(BuildContext context, {bool resume = false}) async {
  final SessionController session = context.read<SessionController>();
  final DutyController duty = context.read<DutyController>();
  if (session.me == null) {
    await session.refreshMe();
    if (!context.mounted) return;
    if (session.me == null) {
      showSnack(context, context.tr(Str.profileNeedsOnline));
      return;
    }
  }
  if (session.needsConsent) {
    final bool? accepted = await Navigator.of(context).push<bool>(
      MaterialPageRoute<bool>(
        builder: (_) => const ConsentScreen(requireAcceptance: true),
      ),
    );
    if (!context.mounted || accepted != true) return;
  }
  final bool locationOk = await ensureLocationAccess(context);
  if (!context.mounted || !locationOk) return;
  if (resume) {
    await duty.resumeShift();
  } else {
    await duty.startShift();
  }
}

/// Requests location permission; explains and deep-links to the right
/// settings page when it is missing. Returns true when granted.
Future<bool> ensureLocationAccess(BuildContext context) async {
  final LocationAccess access =
      await TrackingService.checkAccess(request: true);
  if (access == LocationAccess.granted) return true;
  if (!context.mounted) return false;
  await showLocationProblemDialog(context, access);
  return false;
}

Str _accessMessage(LocationAccess access) {
  switch (access) {
    case LocationAccess.serviceDisabled:
      return Str.gpsServiceDisabled;
    case LocationAccess.deniedForever:
      return Str.gpsPermissionDeniedForever;
    case LocationAccess.denied:
    case LocationAccess.granted:
      return Str.gpsPermissionDenied;
  }
}

Future<void> showLocationProblemDialog(
    BuildContext context, LocationAccess access) {
  final Str actionLabel = access == LocationAccess.serviceDisabled
      ? Str.openLocationSettings
      : access == LocationAccess.deniedForever
          ? Str.openAppSettings
          : Str.grantPermission;
  return showDialog<void>(
    context: context,
    builder: (BuildContext ctx) => AlertDialog(
      icon: const Icon(Icons.location_off_outlined),
      title: Text(ctx.tr(Str.locationNeededTitle)),
      content: Text(
          '${ctx.tr(_accessMessage(access))}\n\n${ctx.tr(Str.locationNeededBody)}'),
      actions: <Widget>[
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(),
          child: Text(ctx.tr(Str.cancel)),
        ),
        FilledButton(
          onPressed: () {
            Navigator.of(ctx).pop();
            unawaited(_fixLocation(access));
          },
          child: Text(ctx.tr(actionLabel)),
        ),
      ],
    ),
  );
}

Future<void> _fixLocation(LocationAccess access) async {
  if (access == LocationAccess.serviceDisabled) {
    await TrackingService.openLocationSettings();
  } else if (access == LocationAccess.deniedForever) {
    await TrackingService.openAppSettings();
  } else {
    await TrackingService.checkAccess(request: true);
  }
}

Future<void> _endShiftFlow(BuildContext context) async {
  final DutyController duty = context.read<DutyController>();
  final bool ok = await confirmDialog(
    context,
    title: context.tr(Str.endShiftConfirmTitle),
    body: context.tr(Str.endShiftConfirmBody),
    confirmLabel: context.tr(Str.endShift),
  );
  if (!ok) return;
  await duty.endShift();
}

Future<void> _startBreakFlow(BuildContext context) async {
  final DutyController duty = context.read<DutyController>();
  final String? kind = await showModalBottomSheet<String>(
    context: context,
    showDragHandle: true,
    builder: (BuildContext ctx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          ListTile(title: Text(ctx.tr(Str.chooseBreakKind))),
          for (final String k in BreakKinds.all)
            ListTile(
              leading: Icon(k == 'prayer'
                  ? Icons.self_improvement
                  : k == 'meal'
                      ? Icons.restaurant
                      : Icons.local_cafe_outlined),
              title: Text(ctx.l10n.breakKind(k)),
              onTap: () => Navigator.of(ctx).pop(k),
            ),
        ],
      ),
    ),
  );
  if (kind == null) return;
  await duty.startBreak(kind);
}

// ------------------------------------------------------------------ widget

/// Duty status, shift/break buttons and GPS health (top of the route tab).
class DutyCard extends StatefulWidget {
  const DutyCard({super.key});

  @override
  State<DutyCard> createState() => _DutyCardState();
}

class _DutyCardState extends State<DutyCard> {
  bool _notificationsGranted = true;

  @override
  void initState() {
    super.initState();
    unawaited(_checkNotifications());
  }

  Future<void> _checkNotifications() async {
    final bool granted = await TrackingService.notificationPermissionGranted();
    if (mounted && granted != _notificationsGranted) {
      setState(() => _notificationsGranted = granted);
    }
  }

  @override
  Widget build(BuildContext context) {
    final DutyController duty = context.watch<DutyController>();
    final TrackingService tracking = context.watch<TrackingService>();
    final SessionController session = context.watch<SessionController>();
    final ThemeData theme = Theme.of(context);
    final Shift? shift = session.me?.shift;

    final (IconData icon, Color color, String title) = switch (duty.status) {
      DutyStatus.offDuty => (
          Icons.do_not_disturb_on_outlined,
          theme.colorScheme.outline,
          context.tr(Str.dutyOffDuty)
        ),
      DutyStatus.onDuty => (
          Icons.local_shipping_outlined,
          const Color(0xFF16A34A),
          context.tr(Str.dutyOnDuty)
        ),
      DutyStatus.onBreak => (
          Icons.local_cafe_outlined,
          const Color(0xFFF59E0B),
          context.tr(Str.dutyOnBreak)
        ),
    };

    final DateTime? since = duty.status == DutyStatus.onBreak
        ? duty.breakStartedAt
        : duty.shiftStartedAt;
    final List<String> subtitle = <String>[
      if (duty.status == DutyStatus.onBreak && duty.breakKind != null)
        context.l10n.breakKind(duty.breakKind!),
      if (since != null && duty.isOnDuty)
        context.tr(Str.since, <String, Object?>{'time': formatTime(since)}),
      if (!duty.isOnDuty && shift != null)
        context.tr(Str.shiftScheduled, <String, Object?>{
          'start': formatTime(shift.startAt),
          'end': formatTime(shift.endAt),
        }),
      if (!duty.isOnDuty && shift == null && session.me != null)
        context.tr(Str.noShiftToday),
      if (shift?.vehiclePlate != null)
        context.tr(Str.vehiclePlate,
            <String, Object?>{'plate': shift!.vehiclePlate}),
    ];

    return Card(
      margin: const EdgeInsets.fromLTRB(12, 12, 12, 4),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Row(
              children: <Widget>[
                CircleAvatar(
                  backgroundColor: color.withValues(alpha: 0.15),
                  foregroundColor: color,
                  child: Icon(icon),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(title, style: theme.textTheme.titleMedium),
                      if (subtitle.isNotEmpty)
                        Text(subtitle.join(' · '),
                            style: theme.textTheme.bodySmall),
                    ],
                  ),
                ),
                if (duty.busy)
                  const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            _TrackingLine(tracking: tracking, duty: duty),
            if (duty.isOnDuty && !_notificationsGranted)
              _Hint(
                icon: Icons.notifications_off_outlined,
                text: context.tr(Str.notificationPermissionHint),
                actionLabel: context.tr(Str.grantPermission),
                onAction: () async {
                  final bool ok =
                      await TrackingService.ensureNotificationPermission();
                  if (!ok) await TrackingService.openSystemAppSettings();
                  await _checkNotifications();
                },
              ),
            if (!duty.isOnDuty && session.needsConsent)
              _Hint(
                icon: Icons.privacy_tip_outlined,
                text: context.tr(Str.consentRequiredToStart),
              ),
            const SizedBox(height: 8),
            _buttons(context, duty),
          ],
        ),
      ),
    );
  }

  Widget _buttons(BuildContext context, DutyController duty) {
    final bool busy = duty.busy;
    switch (duty.status) {
      case DutyStatus.offDuty:
        final bool resume = duty.serverShiftActive;
        return FilledButton.icon(
          onPressed: busy
              ? null
              : () async {
                  await startShiftFlow(context, resume: resume);
                  await _checkNotifications();
                },
          icon: const Icon(Icons.play_arrow),
          label: Text(context.tr(Str.startShift)),
        );
      case DutyStatus.onDuty:
        return Row(
          children: <Widget>[
            Expanded(
              child: OutlinedButton.icon(
                onPressed: busy ? null : () => _startBreakFlow(context),
                icon: const Icon(Icons.local_cafe_outlined),
                label: Text(context.tr(Str.startBreak)),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: FilledButton.tonalIcon(
                onPressed: busy ? null : () => _endShiftFlow(context),
                icon: const Icon(Icons.stop_circle_outlined),
                label: Text(context.tr(Str.endShift)),
              ),
            ),
          ],
        );
      case DutyStatus.onBreak:
        return Row(
          children: <Widget>[
            Expanded(
              child: FilledButton.icon(
                onPressed: busy ? null : () => duty.endBreak(),
                icon: const Icon(Icons.play_arrow),
                label: Text(context.tr(Str.endBreak)),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: busy ? null : () => _endShiftFlow(context),
                icon: const Icon(Icons.stop_circle_outlined),
                label: Text(context.tr(Str.endShift)),
              ),
            ),
          ],
        );
    }
  }
}

class _TrackingLine extends StatelessWidget {
  const _TrackingLine({required this.tracking, required this.duty});

  final TrackingService tracking;
  final DutyController duty;

  @override
  Widget build(BuildContext context) {
    if (!duty.isOnDuty) {
      return _Hint(
        icon: Icons.location_disabled_outlined,
        text: context.tr(Str.trackingOff),
      );
    }
    switch (tracking.health) {
      case TrackingHealth.serviceDisabled:
        return _Hint(
          icon: Icons.location_off_outlined,
          text: context.tr(Str.gpsServiceDisabled),
          isError: true,
          actionLabel: context.tr(Str.openLocationSettings),
          onAction: TrackingService.openLocationSettings,
        );
      case TrackingHealth.permissionDenied:
        return _Hint(
          icon: Icons.location_off_outlined,
          text: context.tr(Str.gpsPermissionDenied),
          isError: true,
          actionLabel: context.tr(Str.grantPermission),
          onAction: () async {
            final bool ok = await ensureLocationAccess(context);
            if (ok) await tracking.recheck();
          },
        );
      case TrackingHealth.permissionDeniedForever:
        return _Hint(
          icon: Icons.location_off_outlined,
          text: context.tr(Str.gpsPermissionDeniedForever),
          isError: true,
          actionLabel: context.tr(Str.openAppSettings),
          onAction: TrackingService.openAppSettings,
        );
      case TrackingHealth.error:
        return _Hint(
          icon: Icons.error_outline,
          text: tracking.errorMessage ?? context.tr(Str.unknownError),
          isError: true,
          actionLabel: context.tr(Str.retry),
          onAction: tracking.recheck,
        );
      case TrackingHealth.stopped:
      case TrackingHealth.starting:
      case TrackingHealth.waitingForFix:
      case TrackingHealth.ok:
        return _Hint(
          icon: Icons.my_location,
          text: duty.status == DutyStatus.onBreak
              ? context.tr(Str.trackingBreak)
              : context.tr(Str.trackingActive,
                  <String, Object?>{'n': tracking.effectiveIntervalS}),
        );
    }
  }
}

class _Hint extends StatelessWidget {
  const _Hint({
    required this.icon,
    required this.text,
    this.isError = false,
    this.actionLabel,
    this.onAction,
  });

  final IconData icon;
  final String text;
  final bool isError;
  final String? actionLabel;
  final Future<Object?> Function()? onAction;

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    final Color color =
        isError ? theme.colorScheme.error : theme.colorScheme.onSurfaceVariant;
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Row(
        children: <Widget>[
          Icon(icon, size: 16, color: color),
          const SizedBox(width: 6),
          Expanded(
            child: Text(text,
                style: theme.textTheme.bodySmall?.copyWith(color: color)),
          ),
          if (actionLabel != null && onAction != null)
            TextButton(
              onPressed: () => unawaited(onAction!()),
              child: Text(actionLabel!),
            ),
        ],
      ),
    );
  }
}
