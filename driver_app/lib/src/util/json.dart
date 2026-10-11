// Tolerant JSON readers used by the contract models.
//
// The backend is written by another team; these helpers accept ints where
// doubles are expected (and vice versa), missing keys and nulls, so a small
// contract drift degrades gracefully instead of crashing the app.

Map<String, dynamic> asMap(Object? value) {
  if (value is Map<String, dynamic>) return value;
  if (value is Map) {
    return value.map((Object? k, Object? v) => MapEntry(k.toString(), v));
  }
  return <String, dynamic>{};
}

Map<String, dynamic>? asMapOrNull(Object? value) =>
    value is Map ? asMap(value) : null;

List<dynamic> asList(Object? value) =>
    value is List ? value : const <dynamic>[];

String asString(Object? value, [String fallback = '']) =>
    value == null ? fallback : value.toString();

String? asStringOrNull(Object? value) => value?.toString();

int asInt(Object? value, [int fallback = 0]) => asIntOrNull(value) ?? fallback;

int? asIntOrNull(Object? value) {
  if (value is int) return value;
  if (value is num) return value.round();
  if (value is String) {
    return int.tryParse(value) ?? double.tryParse(value)?.round();
  }
  return null;
}

double asDouble(Object? value, [double fallback = 0]) =>
    asDoubleOrNull(value) ?? fallback;

double? asDoubleOrNull(Object? value) {
  if (value is num) return value.toDouble();
  if (value is String) return double.tryParse(value);
  return null;
}

bool asBool(Object? value, [bool fallback = false]) {
  if (value is bool) return value;
  if (value is num) return value != 0;
  if (value is String) {
    if (value == 'true' || value == '1') return true;
    if (value == 'false' || value == '0') return false;
  }
  return fallback;
}

/// Parses an ISO-8601 timestamp and normalises it to UTC.
DateTime? asDateTimeOrNull(Object? value) {
  if (value is String && value.isNotEmpty) {
    return DateTime.tryParse(value)?.toUtc();
  }
  return null;
}

DateTime asDateTime(Object? value, [DateTime? fallback]) =>
    asDateTimeOrNull(value) ??
    fallback ??
    DateTime.fromMillisecondsSinceEpoch(0, isUtc: true);

List<String> asStringList(Object? value) =>
    asList(value).where((Object? e) => e != null).map((Object? e) => e.toString()).toList();

/// UTC ISO-8601 string (`2026-10-05T01:30:00.000Z`) or null.
String? isoOrNull(DateTime? value) => value?.toUtc().toIso8601String();

String iso(DateTime value) => value.toUtc().toIso8601String();
