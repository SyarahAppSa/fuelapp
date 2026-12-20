/// Dates and times as the driver reads them: Saudi time (UTC+3, no daylight saving), Gregorian months in Arabic,
/// Western digits (as on the trucks' plates and the paper vouchers).
library;

const arMonths = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/// The same instant on the Saudi wall clock (the phone's own zone does not matter).
DateTime ksa(DateTime t) => t.toUtc().add(const Duration(hours: 3));

String _two(int v) => v.toString().padLeft(2, '0');

/// «20 ديسمبر 2026».
String arDate(DateTime t) {
  final k = ksa(t);
  return '${k.day} ${arMonths[k.month - 1]} ${k.year}';
}

/// «20/12/2026».
String numDate(DateTime t) {
  final k = ksa(t);
  return '${_two(k.day)}/${_two(k.month)}/${k.year}';
}

/// «08:44 م» (12-hour clock with ص / م, as spoken).
String arTime(DateTime t) {
  final k = ksa(t);
  final h = k.hour % 12 == 0 ? 12 : k.hour % 12;
  return '${_two(h)}:${_two(k.minute)} ${k.hour < 12 ? 'ص' : 'م'}';
}

/// «اليوم 08:44 م», «أمس 11:05 ص», otherwise «18 ديسمبر 2026 · 08:44 م».
String arDateTime(DateTime t, {DateTime? now}) {
  final k = ksa(t), n = ksa(now ?? DateTime.now());
  final day = DateTime.utc(k.year, k.month, k.day), today = DateTime.utc(n.year, n.month, n.day);
  final diff = today.difference(day).inDays;
  final d = diff == 0 ? 'اليوم' : diff == 1 ? 'أمس' : diff == -1 ? 'غدًا' : arDate(t);
  return '$d · ${arTime(t)}';
}

/// «اليوم», «أمس», otherwise the date.
String arDay(DateTime t, {DateTime? now}) {
  final k = ksa(t), n = ksa(now ?? DateTime.now());
  final diff = DateTime.utc(n.year, n.month, n.day).difference(DateTime.utc(k.year, k.month, k.day)).inDays;
  return diff == 0 ? 'اليوم' : diff == 1 ? 'أمس' : diff == -1 ? 'غدًا' : arDate(t);
}

/// Parses the server's ISO time; null when missing or unreadable.
DateTime? isoTime(Object? s) => s is String ? DateTime.tryParse(s) : null;
