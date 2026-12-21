import '../api.dart';

/// «صفحة الرحلة» as the driver sees it (`GET /api/trips/{id}/detail`): gates and their waiting, the stops (recipient, direct fueling),
/// the stages of a trip carried by several carriers and their hand-overs, and what this account may do (`can`).
class TripOps {
  TripOps(this.json);
  final Map<String, dynamic> json;

  Map<String, dynamic> get view => (json['view'] as Map).cast<String, dynamic>();
  Map<String, dynamic> get trip => (view['trip'] as Map).cast<String, dynamic>();
  String get tripId => trip['id'] as String;
  String get status => trip['status'] as String;
  bool get closed => status == 'Approved' || status == 'Cancelled';
  bool get loaded => trip['loading'] != null;

  Map<String, dynamic> get can => ((json['can'] as Map?) ?? {}).cast<String, dynamic>();
  /// The trip's own driver with «السائق: تعديل» (the server checks it again on every call).
  bool get canDrive => can['driver'] == true;

  List<Map<String, dynamic>> _list(String k) => ((json[k] as List?) ?? []).map((x) => (x as Map).cast<String, dynamic>()).toList();
  List<Map<String, dynamic>> get gates => _list('gates');
  List<Map<String, dynamic>> get stops => _list('stops');
  List<Map<String, dynamic>> get stages => _list('stages')..sort((a, b) => (a['seq'] as int).compareTo(b['seq'] as int));
  List<Map<String, dynamic>> get handovers => _list('handovers');
  Map<String, dynamic>? get contract => (json['contract'] as Map?)?.cast<String, dynamic>();

  /// The stop being served now (the last one), as the server's recipient / departure calls use it.
  Map<String, dynamic>? get currentStop => stops.isEmpty ? null : stops.last;
  Map<String, dynamic>? gate(String key) => gates.where((g) => g['key'] == key).firstOrNull;

  bool get hasWaitingTariff => contract?['hasWaitingTariff'] == true;
  int? get freeMinutes => contract?['waitFreeMinutes'] as int?;

  // ── what the driver can record now ──
  bool get canStationArrival => canDrive && status == 'WaitingLoad' && gate('loading')?['arrived'] == null;
  bool get canSiteDeparture {
    final s = currentStop;
    return canDrive && !closed && s != null && s['unloadStartAt'] != null && s['departedAt'] == null;
  }
  bool get canRecipient {
    final s = currentStop;
    return canDrive && !closed && s != null && s['recipient'] == null;
  }
  bool get canDirectFuel => canDrive && !closed && stops.isNotEmpty;

  // ── stages ──
  bool get staged => stages.length > 1;
  /// Stage holding the load now: the last one that received a hand-over, otherwise stage 1.
  Map<String, dynamic>? get currentStage {
    if (!staged) return null;
    Map<String, dynamic> cur = stages.first;
    for (final s in stages) {
      if (handovers.any((h) => h['kind'] == 'Stage' && h['toStageId'] == s['id'])) cur = s;
    }
    return cur;
  }
  Map<String, dynamic>? stageAfter(Map<String, dynamic> s) => stages.where((x) => (x['seq'] as int) > (s['seq'] as int)).firstOrNull;
  Map<String, dynamic>? stageOfDriver(String? driverId) => driverId == null ? null : stages.where((s) => s['driverId'] == driverId).lastOrNull;

  /// The next stage this driver hands the load to (after loading, before the hand-over is recorded).
  Map<String, dynamic>? get handOverTo {
    final cur = currentStage;
    if (cur == null || !canDrive || closed || !loaded) return null;
    final next = stageAfter(cur);
    if (next == null || handovers.any((h) => h['toStageId'] == next['id'])) return null;
    return next;
  }

  /// A stage hand-over addressed to this driver, waiting for his confirmation (from the trip itself: `toDriverId`).
  static Map<String, dynamic>? pendingStageAckFor(TripView t, String? driverId) {
    if (driverId == null) return null;
    for (final h in t.handovers.reversed) {
      if (h['kind'] == 'Stage' && h['toDriverId'] == driverId && h['ack'] == 'Pending') return h;
    }
    return null;
  }

  Map<String, dynamic>? stageById(String? id) => stages.where((s) => s['id'] == id).firstOrNull;
}

const sourceLabels = {'App': 'التطبيق', 'Gps': 'GPS', 'Manual': 'يدوي'};
String sourceLabel(Object? s) => sourceLabels[s] ?? '—';

String two(int v) => v.toString().padLeft(2, '0');
/// Local time of day, with the date when it is not today («21/12 الساعة 04:32»: the Arabic word keeps the two numbers in reading order).
String clock(DateTime? t, {DateTime? now}) {
  if (t == null) return '—';
  final l = t.toLocal(), n = (now ?? DateTime.now()).toLocal();
  final hm = '${two(l.hour)}:${two(l.minute)}';
  return l.year == n.year && l.month == n.month && l.day == n.day ? hm : '${two(l.day)}/${two(l.month)} الساعة $hm';
}

DateTime? parseTime(Object? s) => s is String ? DateTime.tryParse(s) : null;

/// «3 ساعات و5 دقائق», «1 ساعة و35 دقيقة» (plural for 3–10, as written with digits).
String minutesText(int m) {
  String unit(int n, String one, String few) => '$n ${n >= 3 && n <= 10 ? few : one}';
  if (m < 60) return unit(m, 'دقيقة', 'دقائق');
  final h = m ~/ 60, r = m % 60;
  return r == 0 ? unit(h, 'ساعة', 'ساعات') : '${unit(h, 'ساعة', 'ساعات')} و${unit(r, 'دقيقة', 'دقائق')}';
}

/// «FUELUP:EQ:GEN-01» (the label printed from «سجل المعدات») or a typed code / name → what the server matches against the register.
String equipmentKey(String raw) {
  final t = raw.trim();
  return t.toUpperCase().startsWith('FUELUP:EQ:') ? t.substring(10).trim() : t;
}
