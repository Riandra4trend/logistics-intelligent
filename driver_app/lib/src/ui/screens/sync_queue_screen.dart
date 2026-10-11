import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../data/outbox_models.dart';
import '../../data/sync_service.dart';
import '../../l10n/localizations.dart';
import '../../state/app_services.dart';
import '../../state/route_controller.dart';
import '../../util/time_format.dart';
import '../widgets/common.dart';
import 'sync_problems_screen.dart';

/// Sync queue viewer: connection state, pending actions / proofs / pings,
/// last sync, next retry and a "Sync now" button.
class SyncQueueScreen extends StatefulWidget {
  const SyncQueueScreen({super.key});

  @override
  State<SyncQueueScreen> createState() => _SyncQueueScreenState();
}

class _SyncQueueScreenState extends State<SyncQueueScreen> {
  late final AppServices _services;
  List<OutboxEvent> _events = <OutboxEvent>[];
  List<OutboxPod> _pods = <OutboxPod>[];
  Set<String> _pendingPodIds = <String>{};
  int _lastCountsHash = -1;

  @override
  void initState() {
    super.initState();
    _services = context.read<AppServices>();
    _services.sync.addListener(_onSyncChanged);
    unawaited(_reload());
  }

  @override
  void dispose() {
    _services.sync.removeListener(_onSyncChanged);
    super.dispose();
  }

  void _onSyncChanged() {
    final OutboxCounts c = _services.sync.counts;
    final int hash = Object.hash(c.events, c.pods, c.pings, c.problems,
        _services.sync.isSyncing);
    if (hash != _lastCountsHash) {
      _lastCountsHash = hash;
      unawaited(_reload());
    }
  }

  Future<void> _reload() async {
    final String? uid = _services.session.userId;
    if (uid == null) return;
    final List<OutboxEvent> events = await _services.outbox.pendingEvents(uid);
    final List<OutboxPod> pods = (await _services.outbox.allPods(uid))
        .where((OutboxPod p) => p.status != PodStatus.uploaded)
        .toList();
    if (!mounted) return;
    setState(() {
      _events = events;
      _pods = pods;
      _pendingPodIds = pods
          .where((OutboxPod p) => p.status == PodStatus.pending)
          .map((OutboxPod p) => p.clientPodId)
          .toSet();
    });
  }

  @override
  Widget build(BuildContext context) {
    final SyncService sync = context.watch<SyncService>();
    final RouteController route = context.watch<RouteController>();
    final ThemeData theme = Theme.of(context);
    final String lang = context.l10n.languageCode;
    final DateTime? nextRetry = sync.nextAttemptAt;

    return Scaffold(
      appBar: AppBar(title: Text(context.tr(Str.syncQueue))),
      body: RefreshIndicator(
        onRefresh: _reload,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          children: <Widget>[
            Card(
              margin: const EdgeInsets.all(12),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        Icon(
                          sync.isOnline ? Icons.cloud_done_outlined : Icons.cloud_off,
                          color: sync.isOnline ? null : theme.colorScheme.error,
                        ),
                        const SizedBox(width: 8),
                        Text(
                          context.tr(sync.isOnline ? Str.online : Str.offline),
                          style: theme.textTheme.titleMedium,
                        ),
                        const Spacer(),
                        if (sync.isSyncing)
                          const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text(sync.lastSyncAt == null
                        ? context.tr(Str.neverSynced)
                        : context.tr(Str.lastSync, <String, Object?>{
                            'time': relativeTime(context, sync.lastSyncAt!.toUtc()),
                          })),
                    Text(context.tr(Str.pendingEvents,
                        <String, Object?>{'n': sync.counts.events})),
                    Text(context.tr(Str.pendingPods,
                        <String, Object?>{'n': sync.counts.pods})),
                    Text(context.tr(Str.pendingPings,
                        <String, Object?>{'n': sync.counts.pings})),
                    if (nextRetry != null)
                      Text(context.tr(Str.nextRetryAt, <String, Object?>{
                        'time': formatTime(nextRetry.toUtc()),
                      })),
                    if (sync.lastError != null)
                      Text(
                        context.tr(Str.lastErrorLabel, <String, Object?>{
                          'error': apiErrorText(context, sync.lastError!),
                        }),
                        style: TextStyle(color: theme.colorScheme.error),
                      ),
                    if (sync.authBlocked)
                      Text(context.tr(Str.syncStoppedAuth),
                          style: TextStyle(color: theme.colorScheme.error)),
                    const SizedBox(height: 12),
                    FilledButton.icon(
                      onPressed: sync.isSyncing
                          ? null
                          : () => unawaited(sync.syncNow(force: true)),
                      icon: const Icon(Icons.sync),
                      label: Text(context.tr(
                          sync.isSyncing ? Str.syncing : Str.syncNow)),
                    ),
                  ],
                ),
              ),
            ),
            if (sync.counts.problems > 0)
              ListTile(
                leading: Icon(Icons.report_gmailerrorred_outlined,
                    color: theme.colorScheme.error),
                title: Text(context.tr(Str.syncProblems)),
                trailing: Badge(
                  label: Text('${sync.counts.problems}'),
                  child: const Icon(Icons.chevron_right),
                ),
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                      builder: (_) => const SyncProblemsScreen()),
                ),
              ),
            SectionHeader(context.tr(Str.eventsSection)),
            if (_events.isEmpty)
              ListTile(title: Text(context.tr(Str.emptyQueue)))
            else ...<Widget>[
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Text(context.tr(Str.syncBlockedHint),
                    style: theme.textTheme.bodySmall),
              ),
              for (final OutboxEvent e in _events)
                ListTile(
                  dense: true,
                  leading: const Icon(Icons.pending_actions_outlined),
                  title: Text(<String>[
                    context.l10n.eventType(e.type),
                    if (e.stopId != null) route.titleOf(e.stopId!),
                  ].join(' · ')),
                  subtitle: Text(<String>[
                    formatDateTime(e.occurredAt, lang),
                    if (e.attempts > 0)
                      context.tr(Str.attempts, <String, Object?>{'n': e.attempts}),
                    if (e.dependsOn.any(_pendingPodIds.contains))
                      context.tr(Str.waitingForPod),
                    if (e.lastError != null) e.lastError!,
                  ].join(' · ')),
                ),
            ],
            SectionHeader(context.tr(Str.podsSection)),
            if (_pods.isEmpty)
              ListTile(title: Text(context.tr(Str.emptyQueue)))
            else
              for (final OutboxPod p in _pods)
                ListTile(
                  leading: SizedBox(
                    width: 48,
                    height: 48,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(6),
                      child: Image.file(
                        File(p.filePath),
                        fit: BoxFit.cover,
                        cacheWidth: 96,
                        errorBuilder: (_, __, ___) =>
                            const Icon(Icons.broken_image_outlined),
                      ),
                    ),
                  ),
                  title: Text(
                      '${p.kind == PodKind.signature ? context.tr(Str.signature) : context.tr(Str.photos)} · ${route.titleOf(p.stopId)}'),
                  subtitle: Text(<String>[
                    formatDateTime(p.takenAt, lang),
                    if (p.status == PodStatus.failed)
                      context.tr(Str.problemPodFailed)
                    else
                      context.tr(Str.uploadPending),
                    if (p.lastError != null) p.lastError!,
                  ].join(' · ')),
                ),
            SectionHeader(context.tr(Str.pingsSection)),
            ListTile(
              leading: const Icon(Icons.location_on_outlined),
              title: Text(context.tr(Str.pendingPings,
                  <String, Object?>{'n': sync.counts.pings})),
            ),
            const SizedBox(height: 24),
          ],
        ),
      ),
    );
  }
}
