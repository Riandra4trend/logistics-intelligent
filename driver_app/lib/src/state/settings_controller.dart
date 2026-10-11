import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../config.dart';

/// User preferences (language, server URL, map style) in shared_preferences.
class SettingsController extends ChangeNotifier {
  SettingsController(this._prefs);

  final SharedPreferences _prefs;

  static const String _kLanguage = 'settings.language';
  static const String _kBaseUrl = 'settings.base_url';
  static const String _kMapStyle = 'settings.map_style_url';
  static const String _kLastEmail = 'settings.last_email';

  String get languageCode {
    final String? v = _prefs.getString(_kLanguage);
    return v != null && AppConfig.supportedLanguages.contains(v)
        ? v
        : AppConfig.defaultLanguage;
  }

  Locale get locale => Locale(languageCode);

  String get baseUrl => _prefs.getString(_kBaseUrl) ?? AppConfig.defaultBaseUrl;

  String get mapStyleUrl =>
      _prefs.getString(_kMapStyle) ?? AppConfig.defaultMapStyleUrl;

  String? get lastEmail => _prefs.getString(_kLastEmail);

  Future<void> setLanguage(String code) async {
    if (!AppConfig.supportedLanguages.contains(code)) return;
    await _prefs.setString(_kLanguage, code);
    notifyListeners();
  }

  Future<void> setBaseUrl(String url) async {
    await _prefs.setString(_kBaseUrl, url.trim());
    notifyListeners();
  }

  Future<void> setMapStyleUrl(String url) async {
    final String v = url.trim();
    if (v.isEmpty) {
      await _prefs.remove(_kMapStyle);
    } else {
      await _prefs.setString(_kMapStyle, v);
    }
    notifyListeners();
  }

  Future<void> setLastEmail(String email) async {
    await _prefs.setString(_kLastEmail, email.trim());
  }
}
