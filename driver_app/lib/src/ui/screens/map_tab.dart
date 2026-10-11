import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../l10n/localizations.dart';
import '../../location/tracking_service.dart';
import '../../state/route_controller.dart';
import '../../state/settings_controller.dart';
import '../widgets/route_change_banner.dart';
import '../widgets/route_map.dart';
import 'stop_detail_screen.dart';

/// Route polyline, numbered stops colored by status and (while on duty)
/// the current location.
class MapTab extends StatefulWidget {
  const MapTab({super.key});

  @override
  State<MapTab> createState() => _MapTabState();
}

class _MapTabState extends State<MapTab> {
  final GlobalKey<RouteMapState> _mapKey = GlobalKey<RouteMapState>();

  void _openStop(String stopId) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => StopDetailScreen(stopId: stopId)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final DriverRoute? route = context.watch<RouteController>().route;
    final TrackingService tracking = context.watch<TrackingService>();
    final String styleUrl = context.watch<SettingsController>().mapStyleUrl;
    // Privacy: the position is only shown while tracking is on (on duty).
    final GeoPoint? me = tracking.isActive ? tracking.lastPoint : null;

    return Stack(
      children: <Widget>[
        Positioned.fill(
          child: RouteMap(
            key: _mapKey,
            route: route,
            styleUrl: styleUrl,
            currentPosition: me,
            onStopTap: _openStop,
            loadFailedText: context.tr(Str.mapLoadFailed),
          ),
        ),
        const Positioned(
          left: 0,
          right: 0,
          top: 0,
          child: RouteChangeBanner(),
        ),
        if (route == null)
          Positioned(
            left: 16,
            right: 16,
            bottom: 96,
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Text(context.tr(Str.mapNoRoute)),
              ),
            ),
          ),
        Positioned(
          right: 16,
          bottom: 16,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              FloatingActionButton.small(
                heroTag: 'map_fit',
                tooltip: context.tr(Str.fitRoute),
                onPressed: () => _mapKey.currentState?.fitRoute(),
                child: const Icon(Icons.zoom_out_map),
              ),
              const SizedBox(height: 12),
              FloatingActionButton.small(
                heroTag: 'map_me',
                tooltip: context.tr(Str.myLocation),
                onPressed: me == null
                    ? null
                    : () => _mapKey.currentState?.centerOn(me),
                child: const Icon(Icons.my_location),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
