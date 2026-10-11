import 'package:driver_app/src/api/models.dart';
import 'package:driver_app/src/l10n/localizations.dart';
import 'package:driver_app/src/l10n/strings_en.dart';
import 'package:driver_app/src/l10n/strings_id.dart';
import 'package:flutter_test/flutter_test.dart';

Set<String> placeholders(String text) => RegExp(r'\{(\w+)\}')
    .allMatches(text)
    .map((RegExpMatch m) => m.group(1)!)
    .toSet();

void main() {
  test('every key has an Indonesian and an English text', () {
    for (final Str key in Str.values) {
      expect(stringsId[key], isNotNull, reason: 'id missing $key');
      expect(stringsEn[key], isNotNull, reason: 'en missing $key');
      expect(stringsId[key]!.trim(), isNotEmpty, reason: 'id empty $key');
      expect(stringsEn[key]!.trim(), isNotEmpty, reason: 'en empty $key');
    }
  });

  test('both languages use the same placeholders', () {
    for (final Str key in Str.values) {
      expect(placeholders(stringsId[key]!), placeholders(stringsEn[key]!),
          reason: 'placeholder mismatch for $key');
    }
  });

  test('t() fills placeholders and falls back to Indonesian', () {
    final AppLocalizations id = AppLocalizations('id');
    final AppLocalizations en = AppLocalizations('en');
    expect(id.t(Str.progress, <String, Object?>{'done': 3, 'total': 10}),
        '3/10 selesai');
    expect(en.t(Str.progress, <String, Object?>{'done': 3, 'total': 10}),
        '3/10 done');
    // Unknown language codes use the default (Indonesian).
    expect(AppLocalizations('fr').languageCode, 'id');
  });

  test('every contract enum value has a translated label', () {
    for (final String lang in <String>['id', 'en']) {
      final AppLocalizations l = AppLocalizations(lang);
      for (final String v in FailureReasons.all) {
        expect(l.failureReason(v), isNot(v), reason: '$lang failure $v');
      }
      for (final String v in RecipientRelations.all) {
        expect(l.relation(v), isNot(v), reason: '$lang relation $v');
      }
      for (final String v in IncidentKinds.all) {
        expect(l.incidentKind(v), isNot(v), reason: '$lang incident $v');
      }
      for (final String v in SwapReasons.all) {
        expect(l.swapReason(v), isNot(v), reason: '$lang swap $v');
      }
      for (final String v in BreakKinds.all) {
        expect(l.breakKind(v), isNot(v), reason: '$lang break $v');
      }
      for (final String v in <String>[
        'pending',
        'en_route',
        'arrived',
        'completed',
        'failed',
        'cancelled',
        'skipped',
      ]) {
        expect(l.stopStatus(v), isNot(v), reason: '$lang status $v');
      }
      for (final String v in <String>[
        'blurry',
        'too_dark',
        'too_bright',
        'low_resolution',
        'duplicate_photo',
        'blank_signature',
        'location_mismatch',
      ]) {
        expect(l.qualityIssue(v), isNot(v), reason: '$lang quality $v');
      }
    }
    // Unknown values are shown raw instead of crashing.
    expect(AppLocalizations('id').failureReason('new_reason'), 'new_reason');
  });
}
