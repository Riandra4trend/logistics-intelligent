import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../l10n/localizations.dart';
import '../../state/route_controller.dart';
import '../../util/time_format.dart';
import 'common.dart';

/// Banner shown when a newer route version arrived (LG-FR-35): the
/// one-line explanation and how many stops were added/removed.
class RouteChangeBanner extends StatelessWidget {
  const RouteChangeBanner({super.key});

  @override
  Widget build(BuildContext context) {
    final RouteController route = context.watch<RouteController>();
    final List<RouteChange> changes = route.unseenChanges;
    if (changes.isEmpty) return const SizedBox.shrink();
    final RouteChange latest = changes.last;
    final int added = changes.fold<int>(
        0, (int sum, RouteChange c) => sum + c.added.length);
    final int removed = changes.fold<int>(
        0, (int sum, RouteChange c) => sum + c.removed.length);
    final ColorScheme scheme = Theme.of(context).colorScheme;
    final String? explanation = latest.explanation;

    return Card(
      margin: const EdgeInsets.fromLTRB(12, 8, 12, 4),
      color: scheme.tertiaryContainer,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 12, 12, 4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Icon(Icons.alt_route, color: scheme.onTertiaryContainer),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    context.tr(Str.routeChangedTitle,
                        <String, Object?>{'v': latest.version}),
                    style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          color: scheme.onTertiaryContainer,
                        ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              explanation == null || explanation.isEmpty
                  ? context.tr(Str.noExplanation)
                  : explanation,
              style: TextStyle(color: scheme.onTertiaryContainer),
            ),
            if (added > 0 || removed > 0) ...<Widget>[
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                children: <Widget>[
                  if (added > 0)
                    Pill(
                      label: context.tr(
                          Str.stopsAdded, <String, Object?>{'n': added}),
                      color: const Color(0xFF16A34A),
                    ),
                  if (removed > 0)
                    Pill(
                      label: context.tr(
                          Str.stopsRemoved, <String, Object?>{'n': removed}),
                      color: const Color(0xFFDC2626),
                    ),
                ],
              ),
            ],
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: <Widget>[
                TextButton(
                  onPressed: () => showRouteChangesDialog(context),
                  child: Text(context.tr(Str.viewChanges)),
                ),
                TextButton(
                  onPressed: () => route.acknowledgeChanges(),
                  child: Text(context.tr(Str.ok)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// Details of every unseen change: explanation, added and removed stops.
Future<void> showRouteChangesDialog(BuildContext context) {
  final RouteController route = context.read<RouteController>();
  final List<RouteChange> changes = route.unseenChanges;
  return showDialog<void>(
    context: context,
    builder: (BuildContext ctx) {
      final TextTheme text = Theme.of(ctx).textTheme;
      return AlertDialog(
        title: Text(ctx.tr(Str.routeChangesTitle)),
        content: SizedBox(
          width: double.maxFinite,
          child: ListView(
            shrinkWrap: true,
            children: <Widget>[
              for (final RouteChange c in changes.reversed) ...<Widget>[
                Text(
                  '${ctx.tr(Str.routeVersion, <String, Object?>{'v': c.version})} · ${formatTime(c.at)}',
                  style: text.labelLarge,
                ),
                const SizedBox(height: 4),
                Text(c.explanation ?? ctx.tr(Str.noExplanation)),
                if (c.added.isNotEmpty) ...<Widget>[
                  const SizedBox(height: 6),
                  Text(ctx.tr(Str.addedStops), style: text.labelMedium),
                  for (final String id in c.added)
                    Text('+ ${route.titleOf(id)}'),
                ],
                if (c.removed.isNotEmpty) ...<Widget>[
                  const SizedBox(height: 6),
                  Text(ctx.tr(Str.removedStops), style: text.labelMedium),
                  for (final String id in c.removed)
                    Text('− ${route.titleOf(id)}'),
                ],
                const Divider(height: 20),
              ],
            ],
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () {
              Navigator.of(ctx).pop();
              route.acknowledgeChanges();
            },
            child: Text(ctx.tr(Str.ok)),
          ),
        ],
      );
    },
  );
}
