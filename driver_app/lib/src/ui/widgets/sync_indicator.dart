import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../data/sync_service.dart';
import '../../l10n/localizations.dart';
import '../screens/sync_queue_screen.dart';
import 'common.dart';

/// App-bar action: cloud icon with the number of unsynced actions/proofs,
/// red when offline. Opens the sync queue.
class SyncIndicator extends StatelessWidget {
  const SyncIndicator({super.key});

  @override
  Widget build(BuildContext context) {
    final SyncService sync = context.watch<SyncService>();
    final ColorScheme scheme = Theme.of(context).colorScheme;
    final int pending = sync.counts.events + sync.counts.pods;
    final int problems = sync.counts.problems;

    final IconData icon;
    Color? color;
    if (!sync.isOnline) {
      icon = Icons.cloud_off;
      color = scheme.error;
    } else if (sync.isSyncing) {
      icon = Icons.cloud_sync;
    } else if (pending > 0) {
      icon = Icons.cloud_upload_outlined;
    } else {
      icon = Icons.cloud_done_outlined;
    }

    final String tooltip = !sync.isOnline
        ? context.tr(Str.offline)
        : pending > 0
            ? context.tr(Str.pendingEvents, <String, Object?>{'n': pending})
            : context.tr(Str.allSynced);

    return IconButton(
      tooltip: tooltip,
      onPressed: () => Navigator.of(context).push(
        MaterialPageRoute<void>(builder: (_) => const SyncQueueScreen()),
      ),
      icon: Badge(
        isLabelVisible: pending > 0 || problems > 0,
        backgroundColor: problems > 0 ? scheme.error : scheme.primary,
        label: Text(pending > 0 ? '$pending' : '!'),
        child: Icon(icon, color: color),
      ),
    );
  }
}

/// Thin bar shown under the app bar while offline.
class OfflineBanner extends StatelessWidget {
  const OfflineBanner({super.key});

  @override
  Widget build(BuildContext context) {
    final SyncService sync = context.watch<SyncService>();
    if (sync.isOnline) return const SizedBox.shrink();
    final ColorScheme scheme = Theme.of(context).colorScheme;
    final int unsynced = sync.counts.events + sync.counts.pods;
    final String text = <String>[
      context.tr(Str.offline),
      if (unsynced > 0)
        context.tr(Str.pendingEvents, <String, Object?>{'n': unsynced}),
      context.tr(Str.lastSync,
          <String, Object?>{'time': relativeTime(context, sync.lastSyncAt)}),
    ].join(' · ');
    return Material(
      color: scheme.errorContainer,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        child: Row(
          children: <Widget>[
            Icon(Icons.wifi_off, size: 16, color: scheme.onErrorContainer),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                text,
                style: Theme.of(context)
                    .textTheme
                    .bodySmall
                    ?.copyWith(color: scheme.onErrorContainer),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
