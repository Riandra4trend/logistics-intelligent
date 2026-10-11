// THE ONLY FILE THAT USES MapLibre (maplibre_gl ^0.27).
//
// If the plugin API changes, only this file needs fixing. APIs used:
//   MapLibreMap(styleString, initialCameraPosition, onMapCreated,
//               onStyleLoadedCallback, annotationOrder,
//               annotationConsumeTapEvents, ...)
//   MapLibreMapController.addLine / addCircles / addCircle / addSymbols /
//     clearLines / clearCircles / clearSymbols / removeCircle /
//     moveCamera / animateCamera / onCircleTapped
//   LineOptions, CircleOptions, SymbolOptions(fontNames: ...),
//   CameraUpdate.newLatLngBounds / newLatLngZoom, LatLngBounds, LatLng.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:maplibre_gl/maplibre_gl.dart';

import '../../api/models.dart';
import '../../util/polyline.dart';
import 'status_chip.dart';

class RouteMap extends StatefulWidget {
  const RouteMap({
    super.key,
    required this.route,
    required this.styleUrl,
    this.currentPosition,
    this.onStopTap,
    this.loadFailedText = 'Map could not be loaded',
  });

  final DriverRoute? route;

  /// MapLibre style JSON URL (default OpenFreeMap "liberty").
  final String styleUrl;
  final GeoPoint? currentPosition;
  final ValueChanged<String>? onStopTap;
  final String loadFailedText;

  @override
  State<RouteMap> createState() => RouteMapState();
}

class RouteMapState extends State<RouteMap> {
  static const GeoPoint _fallbackCenter = GeoPoint(-6.9175, 107.6191);

  /// Glyph font of the OpenFreeMap styles (used for stop numbers).
  static const List<String> _fontStack = <String>['Noto Sans Regular'];

  MapLibreMapController? _controller;
  bool _styleLoaded = false;
  bool _styleTimedOut = false;
  bool _fitted = false;
  String _signature = '';
  Circle? _meCircle;
  GeoPoint? _mePoint;
  Future<void> _queue = Future<void>.value();
  Timer? _styleTimer;

  @override
  void initState() {
    super.initState();
    _startStyleTimer();
  }

  @override
  void didUpdateWidget(RouteMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.styleUrl != widget.styleUrl) {
      // The map is recreated (new key); annotations are re-added on load.
      _detachController();
      _styleLoaded = false;
      _styleTimedOut = false;
      _fitted = false;
      _signature = '';
      _meCircle = null;
      _startStyleTimer();
      return;
    }
    _scheduleRedraw();
  }

  @override
  void dispose() {
    _styleTimer?.cancel();
    _detachController();
    super.dispose();
  }

  void _startStyleTimer() {
    _styleTimer?.cancel();
    _styleTimer = Timer(const Duration(seconds: 20), () {
      if (mounted && !_styleLoaded) setState(() => _styleTimedOut = true);
    });
  }

  void _detachController() {
    _controller?.onCircleTapped.remove(_onCircleTapped);
    _controller = null;
  }

  // ------------------------------------------------------------ map events

  void _onMapCreated(MapLibreMapController controller) {
    _detachController();
    _controller = controller;
    controller.onCircleTapped.add(_onCircleTapped);
  }

  void _onStyleLoaded() {
    _styleLoaded = true;
    _styleTimer?.cancel();
    if (_styleTimedOut && mounted) setState(() => _styleTimedOut = false);
    // Style (re)created: previous annotations are gone.
    _signature = '';
    _meCircle = null;
    _mePoint = null;
    _scheduleRedraw();
  }

  void _onCircleTapped(Circle circle) {
    final Object? id = circle.data?['stop_id'];
    if (id is String) widget.onStopTap?.call(id);
  }

  // --------------------------------------------------------------- drawing

  void _scheduleRedraw() {
    _queue = _queue.then((_) => _safeRedraw());
  }

  Future<void> _safeRedraw() async {
    try {
      await _redraw();
    } on Object catch (e) {
      debugPrint('RouteMap redraw failed: $e');
    }
  }

  static LatLng _ll(GeoPoint p) => LatLng(p.lat, p.lng);

  static String _routeColor(DriverRoute route) {
    final String c = route.route.color;
    return RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(c) ? c : '#2563eb';
  }

  static String _computeSignature(DriverRoute? route) {
    if (route == null) return 'none';
    final StringBuffer b = StringBuffer()
      ..write(route.route.id)
      ..write('|')
      ..write(route.route.version)
      ..write('|')
      ..write(route.route.geometry?.length ?? 0);
    for (final DriverStop s in route.route.stops) {
      b
        ..write('|')
        ..write(s.id)
        ..write(':')
        ..write(s.sequence)
        ..write(':')
        ..write(s.status)
        ..write(':')
        ..write(s.frozen ? 'f' : '');
    }
    return b.toString();
  }

  Future<void> _redraw() async {
    final MapLibreMapController? c = _controller;
    if (c == null || !_styleLoaded || !mounted) return;
    final DriverRoute? route = widget.route;
    final String signature = _computeSignature(route);
    if (signature != _signature) {
      _signature = signature;
      await c.clearSymbols();
      await c.clearCircles();
      await c.clearLines();
      _meCircle = null;
      _mePoint = null;
      if (route != null) await _drawRoute(c, route);
    }
    await _drawMe(c);
  }

  Future<void> _drawRoute(MapLibreMapController c, DriverRoute route) async {
    final List<DriverStop> stops = route.route.stops
        .where((DriverStop s) => isValidPoint(s.location))
        .toList();
    final List<GeoPoint> path = routePath(
      geometry: route.route.geometry,
      start: route.depot.location,
      stopsInSequence: stops.map((DriverStop s) => s.location).toList(),
    );
    if (path.length >= 2) {
      await c.addLine(LineOptions(
        geometry: path.map(_ll).toList(),
        lineColor: _routeColor(route),
        lineWidth: 4.5,
        lineOpacity: 0.85,
        lineJoin: 'round',
      ));
    }

    final GeoPoint? depot = route.depot.location;
    if (depot != null && isValidPoint(depot)) {
      await c.addCircle(CircleOptions(
        geometry: _ll(depot),
        circleRadius: 7,
        circleColor: '#111827',
        circleStrokeColor: '#ffffff',
        circleStrokeWidth: 2,
      ));
    }

    if (stops.isNotEmpty) {
      await c.addCircles(
        <CircleOptions>[
          for (final DriverStop s in stops)
            CircleOptions(
              geometry: _ll(s.location),
              circleRadius: 11,
              circleColor: StopPalette.hex(s.status),
              circleStrokeColor: s.frozen ? '#0ea5e9' : '#ffffff',
              circleStrokeWidth: s.frozen ? 3.0 : 2.0,
            ),
        ],
        <Map<String, dynamic>>[
          for (final DriverStop s in stops) <String, dynamic>{'stop_id': s.id},
        ],
      );
      await c.addSymbols(<SymbolOptions>[
        for (final DriverStop s in stops)
          SymbolOptions(
            geometry: _ll(s.location),
            textField: '${s.sequence}',
            textSize: 11,
            textColor: '#ffffff',
            fontNames: _fontStack,
          ),
      ]);
    }

    if (!_fitted) {
      _fitted = true;
      await _fit(c, path.isNotEmpty
          ? path
          : stops.map((DriverStop s) => s.location).toList());
    }
  }

  Future<void> _drawMe(MapLibreMapController c) async {
    final GeoPoint? me = widget.currentPosition;
    final Circle? old = _meCircle;
    if (me == null || !isValidPoint(me)) {
      if (old != null) {
        _meCircle = null;
        _mePoint = null;
        await c.removeCircle(old);
      }
      return;
    }
    if (old != null && _mePoint == me) return;
    if (old != null) {
      _meCircle = null;
      await c.removeCircle(old);
    }
    _meCircle = await c.addCircle(CircleOptions(
      geometry: _ll(me),
      circleRadius: 8,
      circleColor: '#2563eb',
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 3,
    ));
    _mePoint = me;
  }

  Future<void> _fit(MapLibreMapController c, List<GeoPoint> points) async {
    final List<GeoPoint> pts = points.where(isValidPoint).toList();
    if (pts.isEmpty) return;
    double minLat = pts.first.lat;
    double maxLat = pts.first.lat;
    double minLng = pts.first.lng;
    double maxLng = pts.first.lng;
    for (final GeoPoint p in pts) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    if (maxLat - minLat < 0.0005 && maxLng - minLng < 0.0005) {
      await c.moveCamera(CameraUpdate.newLatLngZoom(
          LatLng((minLat + maxLat) / 2, (minLng + maxLng) / 2), 15));
      return;
    }
    await c.moveCamera(CameraUpdate.newLatLngBounds(
      LatLngBounds(
        southwest: LatLng(minLat, minLng),
        northeast: LatLng(maxLat, maxLng),
      ),
      left: 48,
      top: 48,
      right: 48,
      bottom: 48,
    ));
  }

  // --------------------------------------------------------- public actions

  /// "Show whole route" button.
  Future<void> fitRoute() async {
    final MapLibreMapController? c = _controller;
    final DriverRoute? route = widget.route;
    if (c == null || !_styleLoaded || route == null) return;
    final List<DriverStop> stops = route.route.stops;
    final List<GeoPoint> pts = <GeoPoint>[
      if (route.depot.location != null) route.depot.location!,
      ...stops.map((DriverStop s) => s.location),
    ];
    await _fit(c, pts);
  }

  /// "My location" button.
  Future<void> centerOn(GeoPoint point) async {
    final MapLibreMapController? c = _controller;
    if (c == null || !_styleLoaded || !isValidPoint(point)) return;
    await c.animateCamera(CameraUpdate.newLatLngZoom(_ll(point), 15));
  }

  // ------------------------------------------------------------------ build

  GeoPoint _initialCenter() {
    final DriverRoute? route = widget.route;
    final GeoPoint? depot = route?.depot.location;
    if (depot != null && isValidPoint(depot)) return depot;
    if (route != null) {
      for (final DriverStop s in route.route.stops) {
        if (isValidPoint(s.location)) return s.location;
      }
    }
    final GeoPoint? me = widget.currentPosition;
    if (me != null && isValidPoint(me)) return me;
    return _fallbackCenter;
  }

  @override
  Widget build(BuildContext context) {
    final GeoPoint center = _initialCenter();
    return Stack(
      children: <Widget>[
        MapLibreMap(
          key: ValueKey<String>(widget.styleUrl),
          styleString: widget.styleUrl,
          initialCameraPosition: CameraPosition(
            target: LatLng(center.lat, center.lng),
            zoom: 12,
          ),
          onMapCreated: _onMapCreated,
          onStyleLoadedCallback: _onStyleLoaded,
          compassEnabled: true,
          rotateGesturesEnabled: false,
          tiltGesturesEnabled: false,
          myLocationEnabled: false,
          // Bottom to top: numbers are drawn above the stop circles.
          annotationOrder: const <AnnotationType>[
            AnnotationType.fill,
            AnnotationType.line,
            AnnotationType.circle,
            AnnotationType.symbol,
          ],
          // Only circles take taps, so a tap on a stop number reaches the
          // circle below it (onCircleTapped → stop detail).
          annotationConsumeTapEvents: const <AnnotationType>[
            AnnotationType.circle,
          ],
        ),
        if (_styleTimedOut)
          Positioned(
            left: 16,
            right: 16,
            top: 16,
            child: Material(
              color: Theme.of(context).colorScheme.errorContainer,
              borderRadius: BorderRadius.circular(8),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Text(widget.loadFailedText),
              ),
            ),
          ),
      ],
    );
  }
}
