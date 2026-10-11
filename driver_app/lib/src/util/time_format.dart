import 'package:intl/intl.dart';

// Formatting helpers. The server always sends UTC; everything shown to the
// driver is converted to the device's local time zone (Asia/Jakarta on the
// pilot devices).
//
// Locale-specific date patterns need `initializeDateFormatting()` which is
// called once in main(). Time-only patterns use the default locale and work
// without initialization (also in unit tests).

const String _dash = '–';

/// `HH:mm` in device local time.
String formatTime(DateTime? utc) {
  if (utc == null) return _dash;
  return DateFormat('HH:mm').format(utc.toLocal());
}

/// `d MMM HH:mm` (e.g. `5 Okt 08:30`) in device local time.
String formatDateTime(DateTime? utc, String locale) {
  if (utc == null) return _dash;
  return DateFormat('d MMM HH:mm', locale).format(utc.toLocal());
}

/// `EEEE, d MMMM yyyy` for a server `LocalDate` string (`2026-10-05`).
String formatLocalDate(String localDate, String locale) {
  final DateTime? d = DateTime.tryParse(localDate);
  if (d == null) return localDate;
  return DateFormat('EEEE, d MMMM yyyy', locale).format(d);
}

/// `09:00–11:00`, `≤ 11:00`, `≥ 09:00` or a dash.
String formatWindow(DateTime? start, DateTime? end) {
  if (start == null && end == null) return _dash;
  if (start == null) return '≤ ${formatTime(end)}';
  if (end == null) return '≥ ${formatTime(start)}';
  return '${formatTime(start)}–${formatTime(end)}';
}

/// Integer IDR with Indonesian grouping: `Rp 150.000`.
String formatIdr(num amount) =>
    'Rp ${NumberFormat.decimalPattern('id').format(amount)}';

/// `12,3 km` style distance (one decimal).
String formatKm(int meters) => '${(meters / 1000).toStringAsFixed(1)} km';

/// `1:05` (hours:minutes) for a duration in seconds.
String formatHoursMinutes(int seconds) {
  final int totalMinutes = (seconds / 60).round();
  final int h = totalMinutes ~/ 60;
  final int m = totalMinutes % 60;
  return '$h:${m.toString().padLeft(2, '0')}';
}

/// Whole minutes elapsed from [from] to [now] (never negative).
int minutesSince(DateTime from, DateTime now) {
  final int m = now.difference(from).inMinutes;
  return m < 0 ? 0 : m;
}
