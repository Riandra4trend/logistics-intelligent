import 'package:flutter/material.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'src/app.dart';
import 'src/state/app_services.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Date symbols for 'id' and 'en' (DateFormat with an explicit locale).
  await initializeDateFormatting();
  try {
    final AppServices services = await AppServices.create();
    runApp(DriverApp(services: services));
  } on Object catch (e, st) {
    debugPrint('Startup failed: $e\n$st');
    runApp(StartupErrorApp(error: e));
  }
}
