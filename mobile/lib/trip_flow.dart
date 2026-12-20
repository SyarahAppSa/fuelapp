import 'package:flutter/material.dart';

import 'api.dart';
import 'fill/outbox.dart';
import 'ops/ops_outbox.dart';
import 'ops/trip_ops.dart';

/// The seven stages of a trip as the driver lives it. «تقرير التعبئة» is not a separate task: its stages are the
/// loading (قبل/بعد التعبئة), the arrival and the unloading steps below, and they move the trip on the server.
const flowSteps = ['استلام الطلب', 'الوصول للتحميل', 'التحميل وتوثيق التعبئة', 'في الطريق', 'الوصول للعميل', 'التفريغ والتسليم', 'تأكيد المستلم'];
const flowIcons = [Icons.assignment_turned_in_outlined, Icons.local_gas_station_outlined, Icons.photo_camera_outlined, Icons.local_shipping_outlined, Icons.place_outlined, Icons.water_drop_outlined, Icons.draw_outlined];

/// What the big button does.
enum ActionKind {
  /// «ابدأ الرحلة»: the driver picks the next assigned trip as the one he works on now (on the phone only).
  start,
  /// A stage hand-over waiting for this driver's confirmation (StageScreen).
  stageAck,
  /// The trip was moved to this driver: confirm the quantity and meter (trip page form).
  handoverAck,
  /// «وصلت لموقع التحميل»: gate time (waiting is counted from now), through the phone's outbox.
  stationArrival,
  /// A step of «تقرير التعبئة» (photos, quantities, meter, receipt).
  fill,
  /// «تأكيد المستلم»: signature or one-time code.
  recipient,
  /// «غادرت موقع العميل».
  siteDeparture,
  /// Nothing for the driver now (waiting for the office, or not his trip).
  none,
}

class NextAction {
  const NextAction(this.kind, this.label, this.icon, {this.hint, this.warn = false});
  final ActionKind kind;
  final String label;
  final IconData icon;
  /// One short line under the button: what happens / what to prepare.
  final String? hint;
  /// Highlighted (supervisor asked for something).
  final bool warn;
}

const deliveredStatuses = {'AwaitingApproval', 'UnderReview', 'Approved'};

/// «تقرير التعبئة» of a trip as far as the flow needs it: the server's copy (from /api/fill-reports/mine) merged with
/// what is still on the phone (stages confirmed offline).
class ReportState {
  const ReportState({this.exists = false, this.status, this.stagesDone = 0, this.retakes = const [], this.reviewNote, this.no});
  final bool exists;
  final String? status;
  final int stagesDone;
  final List<Map> retakes;
  final String? reviewNote;
  final String? no;

  bool get submitted => status == 'Submitted' || status == 'NeedsReview' || status == 'Approved';
  bool get returned => status == 'Returned';

  /// [row] is the «mine» row of the trip (or null); the phone's copy wins for what was done offline.
  factory ReportState.of(String tripId, Map<String, dynamic>? row) {
    final rep = (row?['report'] as Map?)?.cast<String, dynamic>();
    final local = FillOutbox.instance.reports[tripId];
    final localStatus = local?.server?['status'] as String?;
    final localSubmitted = local?.submitted == true;
    final serverDone = rep?['stagesDone'] as int? ?? 0;
    final localDone = local?.stagesDone.length ?? 0;
    return ReportState(
      exists: rep != null || local != null && (local.reportId != null || local.stagesDone.isNotEmpty || local.photos.isNotEmpty),
      status: localSubmitted && (localStatus == null || localStatus == 'Draft') ? 'Submitted' : (localStatus ?? rep?['status'] as String?),
      stagesDone: localDone > serverDone ? localDone : serverDone,
      retakes: ((rep?['retakes'] as List?) ?? local?.retakes ?? const []).cast<Map>(),
      reviewNote: rep?['reviewNote'] as String?,
      no: rep?['no'] as String? ?? local?.server?['no'] as String?,
    );
  }
}

/// Where a trip stands for its driver and the ONE thing to do next. Pure: the screens and the tests share it.
class TripFlow {
  TripFlow(this.t, {this.report = const ReportState(), this.ops, this.driverId, this.started = false, Set<String>? queued})
      : queued = queued ?? OpsOutbox.instance.pendingFor(t.id).map((j) => j.kind).toSet();

  final TripView t;
  final ReportState report;
  /// The trip page (gates, stops, what this account may do); null while not loaded / offline.
  final TripOps? ops;
  final String? driverId;
  /// The driver opened the trip («ابدأ الرحلة» or the trip page): a trip that has not moved yet asks for the station arrival.
  final bool started;
  /// Kinds of trip actions waiting in the phone's outbox (they count as done).
  final Set<String> queued;

  String get status => t.status;
  bool get cancelled => status == 'Cancelled';
  bool get delivered => deliveredStatuses.contains(status);
  bool get canDrive => ops?.canDrive ?? true;
  bool get stationArrived => t.stationArrived || ops?.gate('loading')?['arrived'] != null || queued.contains('station-arrival');

  Map<String, dynamic>? get stageAck => TripOps.pendingStageAckFor(t, driverId);
  Map<String, dynamic>? get handoverAck {
    if (driverId == null) return null;
    for (final h in t.handovers.reversed) {
      if (h['kind'] != 'Stage' && h['toDriverId'] == driverId && h['ack'] == 'Pending') return h;
    }
    return null;
  }

  bool get recipientPending => (ops?.canRecipient ?? false) && !queued.contains('recipient');
  bool get reportToFinish => report.exists && !report.submitted;

  /// Something is left for the driver on this trip.
  bool get needsDriver {
    if (cancelled) return false;
    if (stageAck != null || handoverAck != null || report.retakes.isNotEmpty) return true;
    if (t.isOpen) return true;
    return delivered && status != 'Approved' && (reportToFinish || recipientPending);
  }

  /// The driver is in the middle of it (shown as «رحلتك الآن»), as opposed to an assigned trip not begun yet.
  bool get inProgress => needsDriver && (status != 'WaitingLoad' || started || stationArrived || report.exists || stageAck != null || handoverAck != null);

  /// Current stage, 0..6; 7 when everything is done; -1 for a cancelled trip.
  int get step {
    if (cancelled) return -1;
    switch (status) {
      case 'WaitingLoad':
        if (report.stagesDone >= 1) return 2;
        return stationArrived ? 1 : 0;
      case 'Loaded' || 'EnRoute':
        return 3;
      case 'Arrived':
        return 4;
      case 'Unloading':
        return 5;
    }
    if (reportToFinish) return 5;
    if (recipientPending) return 6;
    return 7;
  }

  NextAction get next {
    if (cancelled) return const NextAction(ActionKind.none, 'أُلغيت الرحلة', Icons.block, hint: 'لا توجد إجراءات على رحلة ملغاة.');
    if (stageAck != null) return const NextAction(ActionKind.stageAck, 'استلام الحمولة', Icons.move_down, hint: 'تحقق من الكمية والأختام ثم أكّد الاستلام أو اعترض.');
    if (handoverAck != null) return const NextAction(ActionKind.handoverAck, 'تأكيد استلام الرحلة', Icons.swap_horiz, hint: 'نُقلت إليك هذه الرحلة: طابق الكمية والعداد.');
    if (ops != null && !ops!.canDrive) return const NextAction(ActionKind.none, 'لا توجد إجراءات لك', Icons.info_outline, hint: 'هذه الرحلة ليست مسندة إليك الآن.');
    if (report.retakes.isNotEmpty) {
      return const NextAction(ActionKind.fill, 'إعادة التصوير المطلوبة', Icons.camera_alt_outlined, hint: 'طلب المشرف إعادة تصوير في تقرير التعبئة.', warn: true);
    }
    if (report.returned) return const NextAction(ActionKind.fill, 'عدّل التقرير وأعد إرساله', Icons.edit_note, hint: 'أعاد فريق العمليات تقرير التعبئة إليك.', warn: true);
    switch (status) {
      case 'WaitingLoad':
        if (!started && !stationArrived && !report.exists) return const NextAction(ActionKind.start, 'ابدأ الرحلة', Icons.play_arrow_rounded, hint: 'توجّه إلى محطة التحميل.');
        if (!stationArrived && !report.exists && (ops?.canStationArrival ?? true)) {
          return const NextAction(ActionKind.stationArrival, 'وصلت لموقع التحميل', Icons.where_to_vote_outlined, hint: 'يُحسب وقت الانتظار من لحظة الضغط.');
        }
        return report.stagesDone == 0
            ? const NextAction(ActionKind.fill, 'ابدأ توثيق التعبئة', Icons.photo_camera_outlined, hint: 'صوّر الصهريج قبل التعبئة ثم بعدها وأدخل الكمية.')
            : const NextAction(ActionKind.fill, 'أكمل توثيق التعبئة', Icons.photo_camera_outlined, hint: 'بعد التعبئة: صورة الصهريج والكمية المحمّلة.');
      case 'Loaded' || 'EnRoute':
        return const NextAction(ActionKind.fill, 'وصلت للعميل', Icons.place_outlined, hint: 'صوّر الصهريج والعداد قبل التفريغ.');
      case 'Arrived':
        return const NextAction(ActionKind.fill, 'ابدأ التفريغ والتسليم', Icons.water_drop_outlined, hint: 'بعد التفريغ: العداد وسند الاستلام الموقّع.');
      case 'Unloading':
        return const NextAction(ActionKind.fill, 'أكمل التفريغ والتسليم', Icons.water_drop_outlined, hint: 'العداد بعد التفريغ وسند الاستلام الموقّع.');
    }
    if (reportToFinish) {
      return report.stagesDone >= 4
          ? const NextAction(ActionKind.fill, 'أرسل تقرير التعبئة', Icons.send_rounded, hint: 'راجع الملخص ثم أرسل التقرير.')
          : const NextAction(ActionKind.fill, 'أكمل تقرير التعبئة', Icons.photo_camera_outlined);
    }
    if (recipientPending) return const NextAction(ActionKind.recipient, 'تأكيد الاستلام', Icons.draw_outlined, hint: 'توقيع المستلم على الشاشة أو رمز لمرة واحدة.');
    if ((ops?.canSiteDeparture ?? false) && !queued.contains('site-departure')) {
      return const NextAction(ActionKind.siteDeparture, 'غادرت موقع العميل', Icons.logout, hint: 'يُغلق وقت الانتظار عند العميل.');
    }
    return switch (status) {
      'Approved' => const NextAction(ActionKind.none, 'تم اعتماد الرحلة', Icons.verified_outlined),
      'UnderReview' => const NextAction(ActionKind.none, 'الرحلة تحت المراجعة', Icons.manage_search, hint: 'سيتواصل معك المشرف عند الحاجة.'),
      _ => const NextAction(ActionKind.none, 'بانتظار اعتماد المشرف', Icons.hourglass_top_rounded, hint: 'أنهيت ما عليك في هذه الرحلة.'),
    };
  }
}

/// Splits the driver's trips: the one in progress (if any), what is still to come, and what is finished.
class TripBuckets {
  TripBuckets(List<TripView> trips, TripFlow Function(TripView) flowOf) {
    final flows = [for (final t in trips) flowOf(t)];
    final running = flows.where((f) => f.inProgress).toList()..sort(_byProgress);
    current = running.isEmpty ? null : running.first;
    upcoming = flows.where((f) => f != current && f.needsDriver).toList()..sort(_byDate);
    // the next one to start: the oldest assigned trip that has not begun
    next = current != null ? null : upcoming.where((f) => !f.inProgress).firstOrNull;
    done = flows.where((f) => f != current && !f.needsDriver).toList()..sort((a, b) => _byDate(b, a));
  }
  TripFlow? current;
  TripFlow? next;
  late final List<TripFlow> upcoming;
  late final List<TripFlow> done;

  /// The trip furthest along is the one in hand (a driver carries one load at a time).
  static int _byProgress(TripFlow a, TripFlow b) {
    if (a.t.isOpen != b.t.isOpen) return a.t.isOpen ? -1 : 1;   // a load on the truck comes before a report left to finish
    final s = b.step.compareTo(a.step);
    return s != 0 ? s : _byDate(a, b);
  }

  static int _byDate(TripFlow a, TripFlow b) => (a.t.createdAt ?? DateTime(2000)).compareTo(b.t.createdAt ?? DateTime(2000));
}
