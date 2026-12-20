import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'fill/fill_screen.dart';
import 'fill/outbox.dart' show DeviceStore;
import 'ops/direct_fuel_screen.dart';
import 'ops/ops_outbox.dart';
import 'ops/recipient_screen.dart';
import 'ops/stage_screen.dart';
import 'ops/trip_ops.dart';
import 'ops/waiting_screen.dart';
import 'screens/trip.dart';
import 'trip_flow.dart';

/// Office phone for «اتصل بالمكتب», set at build time (--dart-define=OFFICE_PHONE=0138xxxxxx). Hidden when empty.
const officePhone = String.fromEnvironment('OFFICE_PHONE');

/// Trips the driver started with «ابدأ الرحلة» (kept on the phone; the server learns it from the first real step).
class StartedTrips {
  static final ids = <String>{};
  static bool _loaded = false;
  static Future<void> load() async {
    if (_loaded) return;
    _loaded = true;
    try {
      final raw = await DeviceStore.read('started.json');
      if (raw != null) ids.addAll((jsonDecode(utf8.decode(raw)) as List).cast<String>());
    } catch (_) {}
  }

  static Future<void> start(String tripId) async {
    ids.add(tripId);
    await DeviceStore.write('started.json', Uint8List.fromList(utf8.encode(jsonEncode(ids.toList()))));
  }

  static Future<void> clear() async {
    ids.clear();
    await DeviceStore.delete('started.json');
  }
}

/// The «mine» row the fill-report screen expects, from the trip when the list has none.
Map<String, dynamic> fillHeader(TripView t, Map<String, dynamic>? row) => row ?? {
      'tripId': t.id, 'tripNo': t.no, 'orderNo': t.orderNo, 'customerRef': t.customerRef, 'plate': t.plate, 'customer': t.customer, 'site': t.site,
      'qtyRequested': t.qtyRequested, 'product': t.product, 'loadingSite': t.station, 'tripStatus': t.status,
    };

/// The trip page as the server has it now; null offline.
Future<TripOps?> fetchOps(String tripId) async {
  try {
    return TripOps((await Api.instance.get('/api/trips/$tripId/detail') as Map).cast<String, dynamic>());
  } catch (_) {
    return null;
  }
}

/// Result of an action: a notice to show (green) or a refusal (red).
typedef ActionOutcome = ({String? notice, String? error});

/// Runs the big button's action. Screens reload afterwards.
Future<ActionOutcome> runNextAction(BuildContext context, TripFlow f, NextAction a, {required Me me, Map<String, dynamic>? mineRow}) async {
  final nav = Navigator.of(context);
  Future<ActionOutcome> push(Widget w) async {
    final msg = await nav.push<String>(MaterialPageRoute(builder: (_) => w));
    return (notice: msg, error: null);
  }

  ActionOutcome fromOps(OpsResult r, String sent) =>
      r.outcome == OpsOutcome.refused ? (notice: null, error: r.error ?? 'تعذر تنفيذ الطلب.') : (notice: outcomeText(r, sent: sent), error: null);

  switch (a.kind) {
    case ActionKind.start:
      await StartedTrips.start(f.t.id);
      return (notice: 'بدأت الرحلة ${f.t.no}. عند الوصول لمحطة التحميل اضغط «وصلت لموقع التحميل».', error: null);
    case ActionKind.stationArrival:
      return fromOps(await recordStationArrival(f.t.id), 'سُجّل الوصول لموقع التحميل (الانتظار يُحسب من الآن).');
    case ActionKind.siteDeparture:
      final ops = await fetchOps(f.t.id) ?? f.ops;
      if (ops?.currentStop == null) return (notice: null, error: 'تعذر قراءة الرحلة. تحقق من الشبكة.');
      return fromOps(await recordSiteDeparture(f.t.id, ops!.currentStop!['seq'] as int), 'سُجّلت المغادرة من موقع العميل.');
    case ActionKind.fill:
      return push(FillReportScreen(tripId: f.t.id, header: fillHeader(f.t, mineRow)));
    case ActionKind.recipient:
      final ops = await fetchOps(f.t.id);
      if (ops == null) return (notice: null, error: 'تأكيد المستلم يحتاج اتصالًا بالإنترنت.');
      if (!ops.canRecipient) return (notice: 'تغيّرت حالة الرحلة؛ راجع الإجراءات المتاحة الآن.', error: null);
      return push(RecipientScreen(ops: ops));
    case ActionKind.stageAck:
      final ops = await fetchOps(f.t.id) ?? f.ops;
      return push(StageScreen(ops: ops, me: me, pendingAck: f.stageAck));
    case ActionKind.handoverAck:
      return push(TripScreen(tripId: f.t.id, me: me));
    case ActionKind.none:
      return (notice: null, error: null);
  }
}

/// A secondary action of the current trip («المزيد»).
class SideAction {
  const SideAction(this.label, this.icon, this.run, {this.subtitle});
  final String label;
  final String? subtitle;
  final IconData icon;
  final Future<ActionOutcome> Function(BuildContext context) run;
}

/// Secondary actions the server accepts now (waiting times, direct fueling, stage hand-over, recipient, departure) and the phone ones
/// (maps, call the office). The big button's action is never repeated here.
List<SideAction> sideActions(TripFlow f, {required Me me, required NextAction primary}) {
  final ops = f.ops;
  final out = <SideAction>[];
  Future<ActionOutcome> push(BuildContext c, Widget w) async {
    final msg = await Navigator.of(c).push<String>(MaterialPageRoute(builder: (_) => w));
    return (notice: msg, error: null);
  }

  final dest = mapsDestination(f);
  if (dest != null) {
    out.add(SideAction(dest.$1, Icons.navigation_outlined, (_) async {
      final ok = await launchUrl(dest.$2, mode: LaunchMode.externalApplication);
      return ok ? (notice: null, error: null) : (notice: null, error: 'تعذر فتح الخرائط على هذا الجهاز.');
    }));
  }
  if (ops != null && ops.canDrive) {
    if (ops.gates.isNotEmpty) {
      out.add(SideAction('أوقات الانتظار', Icons.timer_outlined, subtitle: 'أوقات البوابة والانتظار المجاني', (c) async {
        final o = await fetchOps(f.t.id) ?? ops;
        if (!c.mounted) return (notice: null, error: null);
        return push(c, WaitingScreen(ops: o, reload: () => fetchOps(f.t.id)));
      }));
    }
    if (f.recipientPending && primary.kind != ActionKind.recipient) {
      out.add(SideAction('تأكيد المستلم', Icons.draw_outlined, subtitle: 'توقيع أو رمز لمرة واحدة', (c) => runNextAction(c, f, const NextAction(ActionKind.recipient, '', Icons.draw), me: me)));
    }
    if (ops.canDirectFuel) {
      out.add(SideAction('تزويد مباشر لمعدة', Icons.precision_manufacturing_outlined, subtitle: 'مسح QR المعدة وعدادها', (c) async {
        final o = await fetchOps(f.t.id) ?? ops;
        if (!c.mounted || !o.canDirectFuel) return (notice: null, error: null);
        return push(c, DirectFuelScreen(ops: o));
      }));
    }
    if (ops.staged) {
      out.add(SideAction('التسليم بين المراحل', Icons.swap_horiz, subtitle: 'المرحلة ${ops.currentStage?['seq'] ?? ''} من ${ops.stages.length}', (c) async {
        final o = await fetchOps(f.t.id) ?? ops;
        if (!c.mounted) return (notice: null, error: null);
        return push(c, StageScreen(ops: o, me: me));
      }));
    }
    if (ops.canSiteDeparture && primary.kind != ActionKind.siteDeparture && !f.queued.contains('site-departure')) {
      out.add(SideAction('غادرت موقع العميل', Icons.logout, (c) => runNextAction(c, f, const NextAction(ActionKind.siteDeparture, '', Icons.logout), me: me)));
    }
  }
  if (officePhone.isNotEmpty) {
    out.add(SideAction('اتصل بالمكتب', Icons.call_outlined, subtitle: officePhone, (_) async {
      await launchUrl(Uri(scheme: 'tel', path: officePhone));
      return (notice: null, error: null);
    }));
  }
  return out;
}

/// Where the driver drives next, for the maps app: the loading station (coordinates) before loading, the customer's site after.
(String, Uri)? mapsDestination(TripFlow f) {
  final t = f.t;
  final toStation = f.step <= 2 && f.status == 'WaitingLoad';
  if (toStation) {
    if (t.stationLat != null && t.stationLng != null) {
      return ('الطريق إلى المحطة', Uri.parse('https://www.google.com/maps/dir/?api=1&destination=${t.stationLat},${t.stationLng}'));
    }
    if (t.station.isEmpty) return null;
    return ('الطريق إلى المحطة', Uri.https('www.google.com', '/maps/search/', {'api': '1', 'query': t.station}));
  }
  if (t.site.isEmpty || !t.isOpen) return null;
  return ('الطريق إلى العميل', Uri.https('www.google.com', '/maps/search/', {'api': '1', 'query': '${t.customer} ${t.site}'}));
}
