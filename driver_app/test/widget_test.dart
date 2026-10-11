// Small widget tests (also keeps `flutter create .` from generating the
// default counter test, which would not compile against this app).
import 'package:driver_app/src/api/models.dart';
import 'package:driver_app/src/l10n/localizations.dart';
import 'package:driver_app/src/ui/widgets/markdown_text.dart';
import 'package:driver_app/src/ui/widgets/status_chip.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

Widget _app(Widget child, {String lang = 'id'}) => MaterialApp(
      locale: Locale(lang),
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: const <LocalizationsDelegate<dynamic>>[
        AppLocalizations.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: Scaffold(body: child),
    );

void main() {
  testWidgets('status chip shows the localized status (id)', (WidgetTester t) async {
    await t.pumpWidget(_app(const StopStatusChip(status: StopStatus.completed)));
    await t.pumpAndSettle();
    expect(find.text('Terkirim'), findsOneWidget);
  });

  testWidgets('status chip shows the localized status (en)', (WidgetTester t) async {
    await t.pumpWidget(
        _app(const StopStatusChip(status: StopStatus.failed), lang: 'en'));
    await t.pumpAndSettle();
    expect(find.text('Failed'), findsOneWidget);
  });

  testWidgets('sequence badge shows the stop number', (WidgetTester t) async {
    const DriverStop stop = DriverStop(
      id: 's1',
      routeId: 'r1',
      kind: StopKind.delivery,
      sequence: 7,
      status: StopStatus.pending,
      location: GeoPoint(-6.9, 107.6),
      address: 'Jl. Braga',
    );
    await t.pumpWidget(_app(const SequenceBadge(stop: stop)));
    expect(find.text('7'), findsOneWidget);
  });

  testWidgets('consent markdown renders headings, bullets and bold',
      (WidgetTester t) async {
    await t.pumpWidget(_app(const SingleChildScrollView(
      child: MarkdownText('# Judul\n\n- **Lokasi** hanya saat bertugas\n1. Kedua'),
    )));
    expect(find.textContaining('Judul', findRichText: true), findsOneWidget);
    expect(find.textContaining('hanya saat bertugas', findRichText: true),
        findsOneWidget);
    expect(find.text('•'), findsOneWidget);
    expect(find.text('1.'), findsOneWidget);
  });
}
