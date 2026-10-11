import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../data/sync_service.dart';
import '../../l10n/localizations.dart';
import '../../state/route_controller.dart';
import '../../state/stop_actions.dart';
import '../widgets/common.dart';

/// Driver report (LG-FR-54): vehicle problem, road blockage, accident,
/// weather or other → `incident` event (triggers re-optimization).
/// Breaks are reported with the Break button on the duty card.
class IncidentScreen extends StatefulWidget {
  const IncidentScreen({super.key});

  @override
  State<IncidentScreen> createState() => _IncidentScreenState();
}

class _IncidentScreenState extends State<IncidentScreen> {
  final TextEditingController _description = TextEditingController();
  String _kind = IncidentKinds.all.first;
  bool _canContinue = true;
  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _description.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final String text = _description.text.trim();
    if (_kind == IncidentKinds.other && text.isEmpty) {
      setState(() => _error = context.tr(Str.descriptionRequired));
      return;
    }
    final StopActions actions = context.read<StopActions>();
    final SyncService sync = context.read<SyncService>();
    final String? nextStopId = context.read<RouteController>().progress.next?.id;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await actions.reportIncident(
        kind: _kind,
        canContinue: _canContinue,
        description: text,
        stopId: nextStopId,
      );
      if (!mounted) return;
      showSnack(
        context,
        sync.isOnline
            ? context.tr(Str.incidentSent)
            : '${context.tr(Str.incidentSent)} ${context.tr(Str.offlineQueued)}',
      );
      Navigator.of(context).pop();
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  IconData _icon(String kind) {
    switch (kind) {
      case 'vehicle_problem':
        return Icons.car_repair;
      case 'road_blockage':
        return Icons.block;
      case 'accident':
        return Icons.car_crash_outlined;
      case 'weather':
        return Icons.thunderstorm_outlined;
      default:
        return Icons.report_problem_outlined;
    }
  }

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(context.tr(Str.incidentTitle))),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        children: <Widget>[
          SectionHeader(context.tr(Str.incidentKind)),
          for (final String k in IncidentKinds.all)
            Card(
              margin: const EdgeInsets.symmetric(vertical: 3),
              color: k == _kind ? theme.colorScheme.primaryContainer : null,
              child: ListTile(
                leading: Icon(_icon(k)),
                title: Text(context.l10n.incidentKind(k)),
                trailing: k == _kind ? const Icon(Icons.check) : null,
                onTap: () => setState(() {
                  _kind = k;
                  _error = null;
                }),
              ),
            ),
          SectionHeader(context.tr(Str.description)),
          TextField(
            controller: _description,
            minLines: 2,
            maxLines: 5,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(
              hintText: _kind == IncidentKinds.other
                  ? context.tr(Str.requiredField)
                  : context.tr(Str.optionalField),
              border: const OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 8),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _canContinue,
            title: Text(context.tr(Str.canContinue)),
            subtitle: _canContinue
                ? null
                : Text(context.tr(Str.cannotContinueHint)),
            onChanged: (bool v) => setState(() => _canContinue = v),
          ),
          if (_error != null) ...<Widget>[
            const SizedBox(height: 8),
            Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
          ],
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
          child: FilledButton.icon(
            onPressed: _submitting ? null : _submit,
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
            icon: const Icon(Icons.send),
            label: Text(context.tr(Str.submit)),
          ),
        ),
      ),
    );
  }
}
