import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:provider/provider.dart';

import 'api/api_client.dart';
import 'data/sync_service.dart';
import 'l10n/localizations.dart';
import 'location/tracking_service.dart';
import 'state/app_services.dart';
import 'state/duty_controller.dart';
import 'state/notifications_controller.dart';
import 'state/route_controller.dart';
import 'state/session_controller.dart';
import 'state/settings_controller.dart';
import 'state/stop_actions.dart';
import 'ui/screens/home_screen.dart';
import 'ui/screens/login_screen.dart';

/// Root widget: exposes the services through Provider and switches between
/// splash, login and home according to the session.
class DriverApp extends StatelessWidget {
  const DriverApp({super.key, required this.services});

  final AppServices services;

  static ThemeData theme(Brightness brightness) => ThemeData(
        useMaterial3: true,
        brightness: brightness,
        colorSchemeSeed: const Color(0xFF0F766E),
        visualDensity: VisualDensity.standard,
      );

  @override
  Widget build(BuildContext context) {
    return MultiProvider(
      providers: [
        Provider<AppServices>.value(value: services),
        Provider<ApiClient>.value(value: services.api),
        Provider<StopActions>.value(value: services.actions),
        ChangeNotifierProvider<SettingsController>.value(
            value: services.settings),
        ChangeNotifierProvider<SessionController>.value(
            value: services.session),
        ChangeNotifierProvider<SyncService>.value(value: services.sync),
        ChangeNotifierProvider<TrackingService>.value(
            value: services.tracking),
        ChangeNotifierProvider<DutyController>.value(value: services.duty),
        ChangeNotifierProvider<RouteController>.value(value: services.route),
        ChangeNotifierProvider<NotificationsController>.value(
            value: services.notifications),
      ],
      child: Consumer<SettingsController>(
        builder: (BuildContext context, SettingsController settings, _) {
          return MaterialApp(
            debugShowCheckedModeBanner: false,
            onGenerateTitle: (BuildContext ctx) => ctx.tr(Str.appTitle),
            theme: theme(Brightness.light),
            darkTheme: theme(Brightness.dark),
            locale: settings.locale,
            supportedLocales: AppLocalizations.supportedLocales,
            localizationsDelegates: const <LocalizationsDelegate<dynamic>>[
              AppLocalizations.delegate,
              GlobalMaterialLocalizations.delegate,
              GlobalWidgetsLocalizations.delegate,
              GlobalCupertinoLocalizations.delegate,
            ],
            home: const _RootGate(),
          );
        },
      ),
    );
  }
}

class _RootGate extends StatelessWidget {
  const _RootGate();

  @override
  Widget build(BuildContext context) {
    final SessionStatus status = context.watch<SessionController>().status;
    switch (status) {
      case SessionStatus.unknown:
        return const Scaffold(body: Center(child: CircularProgressIndicator()));
      case SessionStatus.signedOut:
        return const LoginScreen();
      case SessionStatus.signedIn:
        return const HomeScreen();
    }
  }
}

/// Shown when the app cannot even start (e.g. the database cannot be
/// opened). Plain English/Indonesian text: localization is not loaded yet.
class StartupErrorApp extends StatelessWidget {
  const StartupErrorApp({super.key, required this.error});

  final Object error;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      home: Scaffold(
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: <Widget>[
                const Icon(Icons.error_outline, size: 48),
                const SizedBox(height: 12),
                const Text(
                  'Aplikasi gagal dimulai / The app failed to start',
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 8),
                Text('$error', textAlign: TextAlign.center),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
