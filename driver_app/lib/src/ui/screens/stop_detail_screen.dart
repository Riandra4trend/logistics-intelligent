import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/api_client.dart';
import '../../api/api_exception.dart';
import '../../api/models.dart';
import '../../data/sync_service.dart';
import '../../l10n/localizations.dart';
import '../../state/duty_controller.dart';
import '../../state/route_controller.dart';
import '../../state/stop_actions.dart';
import '../../util/phone.dart';
import '../../util/time_format.dart';
import '../widgets/cod_dialog.dart';
import '../widgets/common.dart';
import '../widgets/launchers.dart';
import '../widgets/status_chip.dart';
import '../widgets/stop_tile.dart';
import 'fail_screen.dart';
import 'pod_screen.dart';

/// Stop detail (LG-FR-50): customer, masked phone, address, notes, items,
/// window/ETA, COD; navigation hand-off, call/WhatsApp via the masking
/// endpoint and the status actions (LG-FR-51).
class StopDetailScreen extends StatelessWidget {
  const StopDetailScreen({super.key, required this.stopId});

  final String stopId;

  @override
  Widget build(BuildContext context) {
    final RouteController route = context.watch<RouteController>();
    final DriverStop? stop = route.stopById(stopId);
    if (stop == null) {
      return Scaffold(
        appBar: AppBar(title: Text(context.tr(Str.stopDetailTitle))),
        body: EmptyState(
          icon: Icons.wrong_location_outlined,
          title: context.tr(Str.stopNotInRoute),
          body: route.titleOf(stopId),
        ),
      );
    }
    final bool onDuty = context.watch<DutyController>().isOnDuty;
    final ThemeData theme = Theme.of(context);
    final String? serviceType = stop.serviceType;
    final String? area = stop.areaName;
    final String? notes = stop.handlingNotes;
    final double? risk = stop.slaRisk;

    String eta = formatTime(stop.eta ?? stop.plannedArrival);
    if (stop.etaP10 != null && stop.etaP90 != null) {
      eta = '$eta (${formatTime(stop.etaP10)}–${formatTime(stop.etaP90)})';
    }

    return Scaffold(
      appBar: AppBar(
        title: Text('#${stop.sequence} · ${context.l10n.stopKind(stop.kind)}'),
      ),
      body: ListView(
        padding: const EdgeInsets.only(bottom: 24),
        children: <Widget>[
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(stop.title, style: theme.textTheme.headlineSmall),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: <Widget>[
                    StopStatusChip(status: stop.status),
                    if (serviceType != null && serviceType.isNotEmpty)
                      Pill(
                        label: serviceTypeLabel(serviceType),
                        color: serviceTypeColor(serviceType),
                      ),
                    if (stop.orderRef != null)
                      Pill(
                        label: stop.orderRef!,
                        color: theme.colorScheme.outline,
                      ),
                    if (stop.hasPendingSync)
                      Pill(
                        icon: Icons.cloud_upload_outlined,
                        label: context.tr(Str.pendingSync),
                        color: StopPalette.pendingSync,
                      ),
                  ],
                ),
                if (stop.frozen || stop.locked) ...<Widget>[
                  const SizedBox(height: 8),
                  Text(
                    <String>[
                      if (stop.frozen) context.tr(Str.frozenHint),
                      if (stop.locked) context.tr(Str.lockedHint),
                    ].join(' · '),
                    style: theme.textTheme.bodySmall,
                  ),
                ],
              ],
            ),
          ),
          if (notes != null && notes.trim().isNotEmpty)
            Card(
              margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
              color: const Color(0xFFFFF7ED),
              child: ListTile(
                leading: const Icon(Icons.warning_amber_rounded,
                    color: Color(0xFFB45309)),
                title: Text(context.tr(Str.handlingNotes)),
                subtitle: Text(notes),
              ),
            ),
          InfoRow(
            icon: Icons.person_outline,
            label: context.tr(Str.customer),
            value: stop.customerName ?? '–',
          ),
          InfoRow(
            icon: Icons.phone_outlined,
            label: context.tr(Str.phone),
            value: displayPhone(stop.customerPhoneMasked),
          ),
          InfoRow(
            icon: Icons.place_outlined,
            label: context.tr(Str.address),
            value: area == null || area.isEmpty
                ? stop.address
                : '${stop.address}\n$area',
          ),
          InfoRow(
            icon: Icons.schedule,
            label: context.tr(Str.timeWindow),
            value: formatWindow(stop.windowStart, stop.windowEnd),
          ),
          InfoRow(
            icon: Icons.access_time,
            label: context.tr(Str.eta),
            value: eta,
          ),
          if (stop.deadline != null)
            InfoRow(
              icon: Icons.flag_outlined,
              label: context.tr(Str.deadline),
              value: formatTime(stop.deadline),
            ),
          if (risk != null && risk > 0)
            InfoRow(
              icon: Icons.trending_up,
              label: context.tr(
                  Str.slaRisk, <String, Object?>{'pct': (risk * 100).round()}),
              value: stop.riskReason ?? '–',
            ),
          InfoRow(
            icon: Icons.inventory_2_outlined,
            label: context.tr(Str.items),
            value: <String>[
              context.tr(Str.parcels, <String, Object?>{'n': stop.parcelCount}),
              if (stop.weightKg > 0)
                context.tr(Str.weightKg, <String, Object?>{
                  'n': stop.weightKg.toStringAsFixed(1),
                }),
            ].join(' · '),
          ),
          if (stop.items.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(48, 0, 16, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  for (final StopItem item in stop.items)
                    Text('${item.qtyLabel} × ${item.name}'),
                ],
              ),
            ),
          if (stop.hasCod)
            InfoRow(
              icon: Icons.payments_outlined,
              label: context.tr(Str.codBadge),
              value: formatIdr(stop.codAmount),
              trailing: stop.codCollectedLocally
                  ? const Icon(Icons.check_circle, color: Color(0xFF16A34A))
                  : null,
            ),
          if (stop.status == StopStatus.completed)
            _FinishedNote(text: context.tr(Str.stopFinishedDelivered)),
          if (stop.status == StopStatus.failed)
            _FinishedNote(
              text: context.tr(Str.stopFinishedFailed, <String, Object?>{
                'reason': context.l10n.failureReason(stop.failureReason ?? '–'),
              }),
            ),
        ],
      ),
      bottomNavigationBar: _ActionBar(stop: stop, onDuty: onDuty),
    );
  }
}

class _FinishedNote extends StatelessWidget {
  const _FinishedNote({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: const EdgeInsets.all(12),
      child: ListTile(
        leading: const Icon(Icons.info_outline),
        title: Text(text),
      ),
    );
  }
}

// ------------------------------------------------------------------ actions

String _saved(BuildContext context, Str done) {
  final bool online = context.read<SyncService>().isOnline;
  return online
      ? context.tr(done)
      : '${context.tr(done)} ${context.tr(Str.offlineQueued)}';
}

Future<void> _navigate(BuildContext context, DriverStop stop) async {
  final NavApp? app = await showModalBottomSheet<NavApp>(
    context: context,
    showDragHandle: true,
    builder: (BuildContext ctx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          ListTile(title: Text(ctx.tr(Str.navigateWith))),
          ListTile(
            leading: const Icon(Icons.map_outlined),
            title: Text(ctx.tr(Str.googleMaps)),
            onTap: () => Navigator.of(ctx).pop(NavApp.googleMaps),
          ),
          ListTile(
            leading: const Icon(Icons.directions_car_outlined),
            title: Text(ctx.tr(Str.waze)),
            onTap: () => Navigator.of(ctx).pop(NavApp.waze),
          ),
        ],
      ),
    ),
  );
  if (app == null) return;
  final bool ok = await openNavigation(
    destination: stop.location,
    app: app,
    links: stop.navigation,
  );
  if (!ok && context.mounted) {
    showSnack(context, context.tr(Str.navigationFailed));
  }
}

/// Call / WhatsApp through `POST /driver/stops/{id}/contact` (the number is
/// masked; the server returns a short-lived URI). Online + active stop only.
Future<void> _contact(
    BuildContext context, DriverStop stop, String channel) async {
  if (!context.read<SyncService>().hasConnectivity) {
    showSnack(context, context.tr(Str.contactNeedsOnline));
    return;
  }
  if (!stop.canContact) {
    showSnack(context, context.tr(Str.contactNotAllowed));
    return;
  }
  final ApiClient api = context.read<ApiClient>();
  try {
    final ContactResult result = await api.contactCustomer(stop.id, channel);
    final bool ok = await openContactUri(result.uri);
    if (!ok && context.mounted) {
      showSnack(context, context.tr(Str.contactFailed));
    }
  } on ApiException catch (e) {
    if (!context.mounted) return;
    showSnack(
      context,
      e.code == 'contact_not_allowed'
          ? context.tr(Str.contactNotAllowed)
          : apiErrorText(context, e),
    );
  }
}

Future<void> _arrive(BuildContext context, DriverStop stop) async {
  await context.read<StopActions>().arrived(stop);
  if (context.mounted) showSnack(context, _saved(context, Str.arrivedSaved));
}

Future<void> _depart(BuildContext context, DriverStop stop) async {
  await context.read<StopActions>().departed(stop);
  if (context.mounted) showSnack(context, _saved(context, Str.departedSaved));
}

Future<void> _pickedUp(BuildContext context, DriverStop stop) async {
  final StopActions actions = context.read<StopActions>();
  final bool ok = await confirmDialog(
    context,
    title: context.tr(Str.markPickedUp),
    body: context.tr(Str.parcels, <String, Object?>{'n': stop.parcelCount}),
  );
  if (!ok) return;
  await actions.pickedUp(stop, parcels: stop.parcelCount);
  if (context.mounted) showSnack(context, _saved(context, Str.pickedUpSaved));
}

Future<void> _collectCod(BuildContext context, DriverStop stop) async {
  final StopActions actions = context.read<StopActions>();
  final CodPayment? payment =
      await showCodDialog(context, expectedAmount: stop.codAmount);
  if (payment == null) return;
  await actions.collectCod(stop, payment);
  if (context.mounted) showSnack(context, _saved(context, Str.codSaved));
}

Future<void> _openPod(BuildContext context, DriverStop stop) async {
  await Navigator.of(context).push<bool>(
    MaterialPageRoute<bool>(builder: (_) => PodScreen(stopId: stop.id)),
  );
}

Future<void> _openFail(BuildContext context, DriverStop stop) async {
  await Navigator.of(context).push<bool>(
    MaterialPageRoute<bool>(builder: (_) => FailScreen(stopId: stop.id)),
  );
}

class _ActionBar extends StatelessWidget {
  const _ActionBar({required this.stop, required this.onDuty});

  final DriverStop stop;
  final bool onDuty;

  @override
  Widget build(BuildContext context) {
    if (stop.kind == StopKind.breakStop) return const SizedBox.shrink();
    final bool remaining = stop.isOpen;
    final bool canAct = onDuty && remaining;
    final bool beforeArrival = stop.status == StopStatus.pending ||
        stop.status == StopStatus.enRoute;
    // The server accepts `failed` for delivery and pickup stops only.
    final bool canFail =
        stop.kind == StopKind.delivery || stop.kind == StopKind.pickup;

    final List<Widget> statusButtons = <Widget>[
      if (beforeArrival)
        Expanded(
          child: FilledButton.tonalIcon(
            onPressed: canAct ? () => _arrive(context, stop) : null,
            icon: const Icon(Icons.where_to_vote_outlined),
            label: Text(context.tr(Str.markArrived)),
          ),
        ),
      if (stop.isCustomerWork && stop.isPickup)
        Expanded(
          child: FilledButton.icon(
            onPressed: canAct ? () => _pickedUp(context, stop) : null,
            icon: const Icon(Icons.inventory_outlined),
            label: Text(context.tr(Str.markPickedUp)),
          ),
        ),
      if (stop.isCustomerWork && !stop.isPickup)
        Expanded(
          child: FilledButton.icon(
            onPressed: canAct ? () => _openPod(context, stop) : null,
            icon: const Icon(Icons.task_alt),
            label: Text(context.tr(Str.markDelivered)),
          ),
        ),
      if (canFail)
        Expanded(
          child: OutlinedButton.icon(
            onPressed: canAct ? () => _openFail(context, stop) : null,
            icon: const Icon(Icons.cancel_outlined),
            label: Text(context.tr(Str.markFailed)),
          ),
        ),
      if (!stop.isCustomerWork)
        Expanded(
          child: FilledButton.icon(
            onPressed: canAct ? () => _depart(context, stop) : null,
            icon: const Icon(Icons.logout),
            label: Text(context.tr(Str.markDeparted)),
          ),
        ),
    ];

    return SafeArea(
      child: Material(
        elevation: 8,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Row(
                children: <Widget>[
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _navigate(context, stop),
                      icon: const Icon(Icons.navigation_outlined),
                      label: Text(context.tr(Str.navigate)),
                    ),
                  ),
                  if (stop.isCustomerWork && remaining) ...<Widget>[
                    const SizedBox(width: 8),
                    IconButton.outlined(
                      tooltip: context.tr(Str.callCustomer),
                      onPressed: () => _contact(context, stop, 'call'),
                      icon: const Icon(Icons.call_outlined),
                    ),
                    const SizedBox(width: 4),
                    IconButton.outlined(
                      tooltip: context.tr(Str.whatsapp),
                      onPressed: () => _contact(context, stop, 'whatsapp'),
                      icon: const Icon(Icons.chat_outlined),
                    ),
                  ],
                ],
              ),
              if (remaining) ...<Widget>[
                if (!onDuty)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      context.tr(Str.startShiftFirst),
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ),
                const SizedBox(height: 8),
                Row(children: _spaced(statusButtons)),
                if (stop.needsCodCollection && !stop.isPickup) ...<Widget>[
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    onPressed: canAct ? () => _collectCod(context, stop) : null,
                    icon: const Icon(Icons.payments_outlined),
                    label: Text(
                        '${context.tr(Str.collectCod)} · ${formatIdr(stop.codAmount)}'),
                  ),
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }

  static List<Widget> _spaced(List<Widget> items) {
    final List<Widget> out = <Widget>[];
    for (int i = 0; i < items.length; i++) {
      if (i > 0) out.add(const SizedBox(width: 8));
      out.add(items[i]);
    }
    return out;
  }
}
