import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../data/route_logic.dart';
import '../../data/sync_service.dart';
import '../../l10n/localizations.dart';
import '../../state/app_services.dart';
import '../../state/route_controller.dart';
import '../../util/time_format.dart';
import '../widgets/common.dart';
import '../widgets/duty_card.dart';
import '../widgets/route_change_banner.dart';
import '../widgets/stop_tile.dart';
import 'stop_detail_screen.dart';

/// Today's route: duty card, change banner, summary and the ordered stops.
class RouteTab extends StatelessWidget {
  const RouteTab({super.key});

  @override
  Widget build(BuildContext context) {
    final RouteController route = context.watch<RouteController>();
    final DriverRoute? data = route.route;
    final RouteProgress progress = route.progress;

    final List<Widget> children = <Widget>[
      const DutyCard(),
      const RouteChangeBanner(),
      if (route.loading && data == null)
        const Padding(
          padding: EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          child: LinearProgressIndicator(),
        ),
    ];

    if (data != null) {
      children.add(_SummaryCard(route: data, progress: progress));
      final List<DriverStop> stops = data.route.stops;
      for (int i = 0; i < stops.length; i++) {
        final DriverStop stop = stops[i];
        children.add(StopTile(
          stop: stop,
          isNext: progress.next?.id == stop.id,
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => StopDetailScreen(stopId: stop.id),
            ),
          ),
        ));
        if (i < stops.length - 1) {
          children.add(const Divider(height: 1, indent: 60));
        }
      }
      children.add(const SizedBox(height: 24));
    } else if (route.noRoute) {
      children.add(EmptyState(
        icon: Icons.event_busy_outlined,
        title: context.tr(Str.noRouteTitle),
        body: context.tr(Str.noRouteBody),
      ));
    } else if (!route.loading) {
      final Object? error = route.error;
      children.add(EmptyState(
        icon: Icons.cloud_off_outlined,
        title: context.tr(Str.routeNotLoaded),
        body: error == null ? null : apiErrorText(context, error),
        action: OutlinedButton.icon(
          onPressed: () => route.refresh(),
          icon: const Icon(Icons.refresh),
          label: Text(context.tr(Str.retry)),
        ),
      ));
    }

    return RefreshIndicator(
      onRefresh: () => context.read<AppServices>().refreshForeground(),
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        children: children,
      ),
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard({required this.route, required this.progress});

  final DriverRoute route;
  final RouteProgress progress;

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    final RouteController controller = context.watch<RouteController>();
    final SyncService sync = context.watch<SyncService>();
    final DriverStop? next = progress.next;
    final double ratio =
        progress.total == 0 ? 0.0 : progress.done / progress.total;

    final List<String> meta = <String>[
      context.tr(Str.routeVersion, <String, Object?>{'v': route.route.version}),
      if (route.route.vehiclePlate.isNotEmpty)
        context.tr(Str.vehiclePlate,
            <String, Object?>{'plate': route.route.vehiclePlate}),
      if (route.route.plannedDistanceM > 0) formatKm(route.route.plannedDistanceM),
    ];
    final String freshness = !sync.isOnline
        ? context.tr(Str.cachedAt, <String, Object?>{
            'time': formatDateTime(
                controller.fetchedAt, context.l10n.languageCode),
          })
        : context.tr(Str.updatedAt, <String, Object?>{
            'time': relativeTime(context, controller.fetchedAt),
          });

    return Card(
      margin: const EdgeInsets.fromLTRB(12, 8, 12, 8),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(
                  child: Text(
                    context.tr(Str.progress, <String, Object?>{
                      'done': progress.done,
                      'total': progress.total,
                    }),
                    style: theme.textTheme.titleLarge,
                  ),
                ),
                if (controller.loading)
                  const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(value: ratio, minHeight: 8),
            ),
            const SizedBox(height: 10),
            if (progress.allDone)
              Row(
                children: <Widget>[
                  const Icon(Icons.celebration_outlined,
                      color: Color(0xFF16A34A)),
                  const SizedBox(width: 8),
                  Expanded(child: Text(context.tr(Str.allStopsDone))),
                ],
              )
            else if (next != null)
              InkWell(
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => StopDetailScreen(stopId: next.id),
                  ),
                ),
                child: Row(
                  children: <Widget>[
                    Icon(Icons.navigation_outlined,
                        color: theme.colorScheme.primary),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(context.tr(Str.nextStop),
                              style: theme.textTheme.labelSmall),
                          Text(
                            '#${next.sequence} ${next.title}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: theme.textTheme.titleSmall,
                          ),
                        ],
                      ),
                    ),
                    Text(
                      context.tr(Str.etaAt, <String, Object?>{
                        'time': formatTime(next.eta ?? next.plannedArrival),
                      }),
                      style: theme.textTheme.titleSmall,
                    ),
                  ],
                ),
              ),
            const SizedBox(height: 8),
            Text(
              '${meta.join(' · ')}\n$freshness',
              style: theme.textTheme.bodySmall,
            ),
          ],
        ),
      ),
    );
  }
}
