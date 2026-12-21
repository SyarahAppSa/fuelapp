import 'dart:convert';
import 'dart:typed_data';

import 'api.dart';
import 'fill/outbox.dart';
import 'ops/trip_ops.dart';
import 'trip_actions.dart';
import 'trip_flow.dart';

/// Everything the three tabs show, loaded together. The last copy is kept on the phone so the app opens offline.
class DriverData {
  DriverData({required this.me, required this.trips, required this.notes, required this.mine, this.cached = false});
  final Me me;
  final List<TripView> trips;
  final List<Map<String, dynamic>> notes;
  /// «mine» rows by trip id (the fill report of each trip).
  final Map<String, Map<String, dynamic>> mine;
  /// Shown from the phone's copy (no network).
  final bool cached;
  /// Trip pages loaded for the trip in hand (gates, stops, what the driver may do).
  final ops = <String, TripOps>{};

  int get unread => notes.where((n) => n['readAt'] == null).length;

  TripFlow flowOf(TripView t, {bool? started}) => TripFlow(t,
      report: ReportState.of(t.id, mine[t.id]), ops: ops[t.id], driverId: me.driverId, started: started ?? StartedTrips.ids.contains(t.id));

  TripBuckets get buckets => TripBuckets(trips, flowOf);

  static const _file = 'home.json';

  /// From the server; on a network error, the phone's last copy (null when there is none). Server refusals are rethrown.
  static Future<DriverData?> load() async {
    final api = Api.instance;
    try {
      final res = await Future.wait([api.get('/api/me'), api.get('/api/trips?size=100'), api.get('/api/notifications'), _mine()]);
      final raw = {'me': res[0], 'trips': (res[1] as Map)['items'], 'notes': res[2], 'mine': res[3]};
      await DeviceStore.write(_file, Uint8List.fromList(utf8.encode(jsonEncode(raw))));
      return _parse(raw, cached: false);
    } on ApiException {
      rethrow;
    } catch (_) {
      final b = await DeviceStore.read(_file);
      if (b == null) return null;
      try {
        return _parse(jsonDecode(utf8.decode(b)) as Map<String, dynamic>, cached: true);
      } catch (_) {
        return null;
      }
    }
  }

  /// Older servers without fill reports: an empty list.
  static Future<List> _mine() async {
    try {
      return await Api.instance.get('/api/fill-reports/mine') as List;
    } on ApiException {
      return const [];
    }
  }

  static DriverData _parse(Map<String, dynamic> raw, {required bool cached}) => DriverData(
        me: Me((raw['me'] as Map).cast<String, dynamic>()),
        trips: [for (final x in raw['trips'] as List) TripView((x as Map).cast<String, dynamic>())],
        notes: (raw['notes'] as List).cast<Map>().map((m) => m.cast<String, dynamic>()).toList(),
        mine: {for (final r in (raw['mine'] as List? ?? const []).cast<Map>()) r['tripId'] as String: r.cast<String, dynamic>()},
        cached: cached,
      );

  static Future<void> forget() => DeviceStore.delete(_file);
}
