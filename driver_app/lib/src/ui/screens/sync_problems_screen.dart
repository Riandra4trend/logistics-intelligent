import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../data/outbox_models.dart';
import '../../l10n/localizations.dart';
import '../../state/app_services.dart';
import '../../state/route_controller.dart';
import '../../util/time_format.dart';
import '../widgets/common.dart';

/// Items the server refused (rejected), stored with a flag (conflict) or
/// POD files that could not be uploaded (413/422). Failed PODs can be
/// retried or deleted; nothing is deleted without the driver's action.
class SyncProblemsScreen extends StatefulWidget {
  const SyncProblemsScreen({super.key});

  @override
  State<SyncProblemsScreen> createState() => _SyncProblemsScreenState();
}

class _SyncProblemsScreenState extends State<SyncProblemsScreen> {
  late final AppServices _services;
  List<SyncProblem> _problems = <SyncProblem>[];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _services = context.read<AppServices>();
    unawaited(_reload());
  }

  Future<void> _reload() async {
    final String? uid = _services.session.userId;
    final List<SyncProblem> problems = uid == null
        ? <SyncProblem>[]
        : await _services.outbox.problems(uid);
    if (!mounted) return;
    setState(() {
      _problems = problems;
      _loading = false;
    });
  }

  Future<void> _dismiss(SyncProblem p) async {
    await _services.sync.dismissProblem(p.id);
    await _reload();
  }

  Future<void> _retryPod(SyncProblem p) async {
    final String? id = p.refId;
    if (id == null) return;
    await _services.sync.retryPod(id);
    await _reload();
  }

  Future<void> _discardPod(SyncProblem p) async {
    final String? id = p.refId;
    if (id == null) return;
    final bool ok = await confirmDialog(
      context,
      title: context.tr(Str.discardPod),
      body: context.tr(Str.discardPodConfirm),
      confirmLabel: context.tr(Str.delete),
    );
    if (!ok) return;
    await _services.sync.discardPod(id);
    await _reload();
  }

  String _title(SyncProblem p) {
    switch (p.kind) {
      case ProblemKind.eventConflict:
        return context.tr(Str.problemConflict);
      case ProblemKind.podFailed:
        return context.tr(Str.problemPodFailed);
      default:
        return context.tr(Str.problemRejected);
    }
  }

  @override
  Widget build(BuildContext context) {
    final RouteController route = context.watch<RouteController>();
    final ThemeData theme = Theme.of(context);
    final String lang = context.l10n.languageCode;

    Widget body;
    if (_loading) {
      body = const Center(child: CircularProgressIndicator());
    } else if (_problems.isEmpty) {
      body = ListView(
        children: <Widget>[
          EmptyState(
            icon: Icons.check_circle_outline,
            title: context.tr(Str.noProblems),
          ),
        ],
      );
    } else {
      body = ListView.separated(
        itemCount: _problems.length,
        separatorBuilder: (_, __) => const Divider(height: 1),
        itemBuilder: (BuildContext context, int i) {
          final SyncProblem p = _problems[i];
          final bool isPod = p.kind == ProblemKind.podFailed;
          final List<String> lines = <String>[
            <String>[
              if (p.eventType != null) context.l10n.eventType(p.eventType!),
              if (p.stopId != null) route.titleOf(p.stopId!),
            ].join(' · '),
            <String>[
              if (p.code != null) p.code!,
              if (p.message != null) p.message!,
            ].join(': '),
            formatDateTime(p.createdAt, lang),
          ].where((String s) => s.isNotEmpty).toList();
          return Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                ListTile(
                  leading: Icon(
                    isPod
                        ? Icons.image_not_supported_outlined
                        : p.kind == ProblemKind.eventConflict
                            ? Icons.merge_type
                            : Icons.block,
                    color: theme.colorScheme.error,
                  ),
                  title: Text(_title(p)),
                  subtitle: Text(lines.join('\n')),
                ),
                Padding(
                  padding: const EdgeInsets.only(left: 64, right: 8),
                  child: Wrap(
                    spacing: 8,
                    children: <Widget>[
                      if (isPod) ...<Widget>[
                        OutlinedButton.icon(
                          onPressed: () => _retryPod(p),
                          icon: const Icon(Icons.refresh),
                          label: Text(context.tr(Str.retryUpload)),
                        ),
                        TextButton.icon(
                          onPressed: () => _discardPod(p),
                          icon: const Icon(Icons.delete_outline),
                          label: Text(context.tr(Str.discardPod)),
                        ),
                      ] else
                        TextButton(
                          onPressed: () => _dismiss(p),
                          child: Text(context.tr(Str.dismiss)),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          );
        },
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(context.tr(Str.syncProblems))),
      body: RefreshIndicator(onRefresh: _reload, child: body),
    );
  }
}
