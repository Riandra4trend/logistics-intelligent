import 'package:flutter/foundation.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../api/models.dart';
import '../../util/phone.dart';

enum NavApp { googleMaps, waze }

/// Navigation hand-off (LG-FR-50). Tries the server's deep link in the
/// native app first (no browser), then a generic `geo:` intent (any map
/// app), then the https link in the browser.
Future<bool> openNavigation({
  required GeoPoint destination,
  required NavApp app,
  NavigationLinks? links,
}) async {
  final String lat = destination.lat.toStringAsFixed(6);
  final String lng = destination.lng.toStringAsFixed(6);
  final String serverUrl = app == NavApp.googleMaps
      ? (links?.googleMapsUrl ?? '')
      : (links?.wazeUrl ?? '');
  final String httpsUrl = serverUrl.isNotEmpty
      ? serverUrl
      : app == NavApp.googleMaps
          ? 'https://www.google.com/maps/dir/?api=1&destination=$lat,$lng&travelmode=driving'
          : 'https://waze.com/ul?ll=$lat,$lng&navigate=yes';
  final String nativeUrl = app == NavApp.googleMaps
      ? 'google.navigation:q=$lat,$lng&mode=d'
      : 'waze://?ll=$lat,$lng&navigate=yes';

  // 1. The app itself (https deep link handled by the app, not a browser).
  if (await _tryLaunch(httpsUrl, LaunchMode.externalNonBrowserApplication)) {
    return true;
  }
  // 2. The app's own scheme.
  if (await _tryLaunch(nativeUrl, LaunchMode.externalApplication)) {
    return true;
  }
  // 3. Any map app via geo:.
  if (await _tryLaunch(
      'geo:$lat,$lng?q=$lat,$lng', LaunchMode.externalApplication)) {
    return true;
  }
  // 4. Browser.
  return _tryLaunch(httpsUrl, LaunchMode.externalApplication);
}

/// Opens the `tel:` / `https://wa.me/...` URI returned by
/// `POST /driver/stops/{id}/contact`. Other schemes are refused.
Future<bool> openContactUri(String uri) async {
  if (!isAllowedContactUri(uri)) return false;
  return _tryLaunch(uri, LaunchMode.externalApplication);
}

Future<bool> _tryLaunch(String url, LaunchMode mode) async {
  final Uri? uri = Uri.tryParse(url);
  if (uri == null) return false;
  try {
    return await launchUrl(uri, mode: mode);
  } on Object catch (e) {
    debugPrint('launchUrl($url) failed: $e');
    return false;
  }
}
