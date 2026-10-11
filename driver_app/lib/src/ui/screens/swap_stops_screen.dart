import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../data/route_logic.dart';
import '../../data/sync_service.dart';
import '../../l10n/localizations.dart';
import '../../state/route_controller.dart';
import '../../state/stop_actions.dart';
import '../../util/time_format.dart';
import '../widgets/common.dart';
import '../widgets/status_chip.dart';

/// Stop swap with a reason code (LG-FR-54, PRD risk "drivers ignore the
/// suggested sequence"). Only pending/en-route, non-frozen, non-locked stops
/// can be moved; fixed stops keep their positions in `stop_swap.sequence`.
class SwapStopsScreen extends StatefulWidget {
  const SwapStopsScreen({super.key});

  @override
  State<SwapStopsScreen> createState() => _SwapStopsScreenState();
}

class _SwapStopsScreenState extends State<SwapStopsScreen> {
  final TextEditingController _note = TextEditingController();
  List<DriverStop> _remaining = <DriverStop>[];
  List<DriverStop> _fixed = <DriverStop>[];
  List<DriverStop> _movable = <DriverStop>[];
  List<String> _initialMovableOrder = <String>[];
  String? _reason;
  bool _submitting = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final DriverRoute? route = context.read<RouteController>().route;
    final List<DriverStop> stops = route?.route.stops ?? const <DriverStop>[];
    // Exactly the set the backend expects: pending/en_route stops (the
    // arrived stop and finished ones are not part of the sequence).
    _remaining = swapCandidates(stops);
    _fixed = _remaining.where((DriverStop s) => !isMovableStop(s)).toList();
    _movable = _remaining.where(isMovableStop).toList();
    _initialMovableOrder = _movable.map((DriverStop s) => s.id).toList();
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  void _onReorder(int oldIndex, int newIndex) {
    setState(() {
      int target = newIndex;
      if (target > oldIndex) target -= 1;
      final DriverStop item = _movable.removeAt(oldIndex);
      _movable.insert(target, item);
      _error = null;
    });
  }

  Future<void> _submit() async {
    final List<String> newOrder = _movable.map((DriverStop s) => s.id).toList();
    if (listEquals(newOrder, _initialMovableOrder)) {
      setState(() => _error = context.tr(Str.swapNoChange));
      return;
    }
    final String? reason = _reason;
    if (reason == null) {
      setState(() => _error = context.tr(Str.reasonRequired));
      return;
    }
    final String note = _note.text.trim();
    if (reason == SwapReasons.other && note.isEmpty) {
      setState(() => _error = context.tr(Str.noteRequiredForOther));
      return;
    }
    final List<String> sequence = mergeSequence(
      remainingOrder: _remaining.map((DriverStop s) => s.id).toList(),
      fixedIds: _fixed.map((DriverStop s) => s.id).toSet(),
      newMovableOrder: newOrder,
    );
    final StopActions actions = context.read<StopActions>();
    final SyncService sync = context.read<SyncService>();
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await actions.swapStops(
        sequence: sequence,
        reasonCode: reason,
        note: note,
      );
      if (!mounted) return;
      showSnack(
        context,
        sync.isOnline
            ? context.tr(Str.swapSent)
            : '${context.tr(Str.swapSent)} ${context.tr(Str.offlineQueued)}',
      );
      Navigator.of(context).pop();
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Widget _fixedHeader(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: Text(context.tr(Str.swapHint), style: theme.textTheme.bodyMedium),
        ),
        if (_fixed.isNotEmpty) ...<Widget>[
          SectionHeader(context.tr(Str.fixedStopsTitle)),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Text(context.tr(Str.fixedStopsHint),
                style: theme.textTheme.bodySmall),
          ),
          for (final DriverStop s in _fixed)
            ListTile(
              dense: true,
              leading: SequenceBadge(stop: s, size: 30),
              title: Text(s.title, maxLines: 1, overflow: TextOverflow.ellipsis),
              subtitle: Text(
                <String>[
                  if (s.frozen) context.tr(Str.frozenHint),
                  if (s.locked) context.tr(Str.lockedHint),
                  if (!s.frozen && !s.locked) context.l10n.stopStatus(s.status),
                ].join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              trailing: const Icon(Icons.lock_outline, size: 18),
            ),
        ],
        SectionHeader(context.tr(Str.dragToReorder)),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    if (_movable.length < 2) {
      return Scaffold(
        appBar: AppBar(title: Text(context.tr(Str.swapTitle))),
        body: EmptyState(
          icon: Icons.swap_vert,
          title: context.tr(Str.nothingToReorder),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(context.tr(Str.swapTitle))),
      body: Column(
        children: <Widget>[
          Expanded(
            child: ReorderableListView.builder(
              header: _fixedHeader(context),
              itemCount: _movable.length,
              // `onReorderItem` only exists from Flutter 3.41; `onReorder`
              // works on every supported version (deprecated on newest).
              // ignore: deprecated_member_use
              onReorder: _onReorder,
              itemBuilder: (BuildContext context, int i) {
                final DriverStop s = _movable[i];
                return ListTile(
                  key: ValueKey<String>(s.id),
                  leading: CircleAvatar(child: Text('${i + 1}')),
                  title: Text(s.title,
                      maxLines: 1, overflow: TextOverflow.ellipsis),
                  subtitle: Text(
                    '${s.areaName ?? s.address} · ${formatWindow(s.windowStart, s.windowEnd)}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  trailing: const Icon(Icons.drag_handle),
                );
              },
            ),
          ),
          Material(
            elevation: 8,
            child: SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: <Widget>[
                    Text(context.tr(Str.swapReason),
                        style: theme.textTheme.labelLarge),
                    const SizedBox(height: 4),
                    ChoiceChips<String>(
                      values: SwapReasons.all,
                      selected: _reason,
                      labelOf: context.l10n.swapReason,
                      onSelected: (String v) => setState(() {
                        _reason = v;
                        _error = null;
                      }),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _note,
                      decoration: InputDecoration(
                        labelText: context.tr(Str.note),
                        hintText: _reason == SwapReasons.other
                            ? context.tr(Str.requiredField)
                            : context.tr(Str.optionalField),
                        border: const OutlineInputBorder(),
                        isDense: true,
                      ),
                    ),
                    if (_error != null) ...<Widget>[
                      const SizedBox(height: 6),
                      Text(_error!,
                          style: TextStyle(color: theme.colorScheme.error)),
                    ],
                    const SizedBox(height: 8),
                    FilledButton.icon(
                      onPressed: _submitting ? null : _submit,
                      icon: const Icon(Icons.check),
                      label: Text(context.tr(Str.swapSubmit)),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
