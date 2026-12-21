import 'dart:async';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../api.dart';
import '../ops/direct_fuel_screen.dart';
import '../ops/ops_outbox.dart';
import '../ops/ops_widgets.dart';
import '../ops/recipient_screen.dart';
import '../ops/stage_screen.dart';
import '../ops/trip_ops.dart';
import '../ops/waiting_screen.dart';
import '../fill/fill_screen.dart';
import '../fill/outbox.dart' show slotLabel;
import '../format.dart';
import '../theme.dart';
import '../trip_actions.dart';
import '../trip_flow.dart';
import '../widgets.dart';
import 'package:url_launcher/url_launcher.dart';

/// One trip, step by step. Each step is a server call; the server enforces the order
/// and every business rule (meter readings, assignment, reconciliation). The app shows
/// the server's rejection message as is, so the driver sees exactly why.
class TripScreen extends StatefulWidget {
  const TripScreen({super.key, required this.tripId, required this.me, this.mineRow});
  final String tripId;
  final Me me;
  /// The trip's row in «mine» (its fill report), when the caller has it; the screen loads it again anyway.
  final Map<String, dynamic>? mineRow;
  @override
  State<TripScreen> createState() => _TripScreenState();
}

class _TripScreenState extends State<TripScreen> {
  TripView? _t;
  /// The trip's «تقرير التعبئة» (from /api/fill-reports/mine), when the driver documents it there: its stages move the trip on the server.
  Map<String, dynamic>? _report;
  late Map<String, dynamic>? _mineRow = widget.mineRow;
  String? _error;
  bool _busy = false;
  final _photos = <String, XFile>{};
  final _f = <String, TextEditingController>{};
  bool _sealsOk = true;
  bool _moreStops = false;
  bool _direct = false;
  String? _vehicleId;
  /// The trip page (gates, stops, stages, what this driver may do); null when it cannot be read (offline, or the trip moved on).
  TripOps? _ops;
  String? _notice;

  TextEditingController c(String k) => _f.putIfAbsent(k, TextEditingController.new);
  num? n(String k) => parseNum(c(k).text);

  @override
  void initState() {
    super.initState();
    OpsOutbox.instance.addListener(_outboxChanged);
    OpsOutbox.instance.load().then((_) => OpsOutbox.instance.sync());
    _reload();
  }

  @override
  void dispose() {
    OpsOutbox.instance.removeListener(_outboxChanged);
    super.dispose();
  }

  void _outboxChanged() { if (mounted) setState(() {}); }

  Future<TripOps?> _reloadOps() async {
    try {
      final d = TripOps((await Api.instance.get('/api/trips/${widget.tripId}/detail') as Map).cast<String, dynamic>());
      if (mounted) setState(() => _ops = d);
      return d;
    } catch (_) {
      return null;   // offline, or the trip now belongs to the next stage's driver
    }
  }

  Future<void> _reload() async {
    unawaited(_reloadOps());
    final Map<String, dynamic> r;
    try {
      r = await Api.instance.get('/api/trips/${widget.tripId}') as Map<String, dynamic>;
    } on ApiException catch (e) {
      // e.g. after handing the load over to the next stage's driver the trip is no longer this driver's
      if (mounted) setState(() => _error = e.status == 403 ? 'هذه الرحلة لم تعد مسندة إليك (سُلّمت للمرحلة التالية أو نُقلت لسائق آخر).' : e.message);
      return;
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر الاتصال بالخادم. تحقق من الشبكة.');
      return;
    }
    Map<String, dynamic>? report;
    Map<String, dynamic>? row = _mineRow;
    try {
      final mine = (await Api.instance.get('/api/fill-reports/mine') as List).cast<Map>();
      row = mine.where((x) => x['tripId'] == widget.tripId).firstOrNull?.cast<String, dynamic>();
      report = (row?['report'] as Map?)?.cast<String, dynamic>();
    } catch (_) {
      report = (row?['report'] as Map?)?.cast<String, dynamic>();   // offline or older server: the trip steps stay available
    }
    if (!mounted) return;
    setState(() {
      _report = report;
      _mineRow = row;
      _t = TripView(r['view'] as Map<String, dynamic>);
      _vehicleId ??= _t!.vehicleId ?? (widget.me.vehicles.isNotEmpty ? widget.me.vehicles.first.id : null);
    });
  }

  Future<void> _photo(String kind) async {
    final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70);
    if (x != null) setState(() => _photos[kind] = x);
  }

  Future<void> _run(String step, Map<String, dynamic> body, {List<String> photos = const []}) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      for (final k in photos) {
        if (_photos[k] == null) throw ApiException(400, 'صورة «${_photoLabel[k]}» مطلوبة.');
      }
      final res = await Api.instance.post('/api/trips/${widget.tripId}/$step', body) as Map<String, dynamic>;
      for (final k in photos) {
        await Api.instance.upload(_photos[k]!, ownerType: 'trip', ownerId: widget.tripId, kind: k);
      }
      _photos.clear();
      if (step == 'deliver') {
        // the next stop starts from a clean form (tank, no further stops)
        _direct = _moreStops = false;
        for (final k in ['dBefore', 'dAfter', 'received', 'receiptNo', 'left', 'returned', 'eq', 'eqMeter', 'eqOperator']) {
          c(k).clear();
        }
      }
      setState(() => _t = TripView(res));
      unawaited(_reloadOps());
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  static const _photoLabel = {
    'load-doc': 'سند التحميل',
    'meter-start': 'العداد قبل التعبئة',
    'meter-end': 'العداد بعد التعبئة',
    'seals': 'الأختام',
    'unload-meter-before': 'عداد التفريغ قبل',
    'unload-meter-after': 'عداد التفريغ بعد',
    'receipt': 'سند الاستلام الموقّع',
  };

  /// Where the trip stands and the one thing to do next (shared with «الرئيسية»).
  TripFlow? get _flow => _t == null ? null : TripFlow(_t!, report: ReportState.of(widget.tripId, _mineRow), ops: _ops, driverId: widget.me.driverId, started: true);

  @override
  Widget build(BuildContext context) {
    final t = _t;
    final f = _flow;
    return Scaffold(
      appBar: AppBar(title: Text(t?.no ?? 'الرحلة', textDirection: TextDirection.ltr)),
      body: t == null || f == null
          ? Center(child: _error != null ? Padding(padding: const EdgeInsets.all(24), child: _errorBox(_error!)) : const CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _reload,
              child: ListView(padding: Gap.page, children: [
                _header(t, f),
                const SizedBox(height: 14),
                if (_error != null) _errorBox(_error!),
                if (_notice != null) messageBox(_notice!, error: false, onClose: () => setState(() => _notice = null)),
                ..._now(t, f),
                ..._opsPanel(t, f),
                SectionTitle('مراحل الرحلة', Icons.timeline),
                Card(margin: EdgeInsets.zero, child: Padding(padding: const EdgeInsets.fromLTRB(14, 16, 14, 4), child: FlowStepper(step: f.step, times: _stepTimes()))),
                ..._details(t, f),
                ..._documents(),
                ..._history(),
                ..._manual(t),
              ]),
            ),
    );
  }

  /// Stage index → when it was done, from the trip page's timeline.
  Map<int, DateTime> _stepTimes() {
    final out = <int, DateTime>{};
    for (final e in ((_ops?.json['timeline'] as List?) ?? const []).cast<Map>()) {
      final at = isoTime(e['at']);
      if (at == null) continue;
      final k = (e['key'] as String? ?? '').split(':').first;
      final i = switch (k) { 'created' => 0, 'stationArrival' => 1, 'loaded' => 2, 'departure' => 3, 'arrival' => 4, 'delivered' => 5, 'recipient' => 6, _ => -1 };
      if (i >= 0) out.putIfAbsent(i, () => at);
    }
    return out;
  }

  Widget _header(TripView t, TripFlow f) => Card(
        margin: EdgeInsets.zero,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Expanded(child: Text(t.customer, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, height: 1.25))),
              const SizedBox(width: 8),
              TripStatusChip(t),
            ]),
            const SizedBox(height: 12),
            RouteLine(from: t.station, to: t.site, oneLine: false),
            const SizedBox(height: 12),
            Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.end, spacing: 12, runSpacing: 8, children: [
              QtyText(t.qtyRequested, size: 26, label: t.product),
              if (t.plate != null) PlateBadge(t.plate!),
            ]),
            if (!f.cancelled) ...[const SizedBox(height: 14), FlowProgress(step: f.step)],
          ]),
        ),
      );

  /// The next step: a form when the trip was handed to me, otherwise the one big button.
  List<Widget> _now(TripView t, TripFlow f) {
    final stageAck = f.stageAck;
    if (stageAck != null) {
      return [
        _title('استلام الحمولة من المرحلة السابقة'),
        Text('سُلّمت إليك حمولة هذه الرحلة (${fmt((stageAck['qty'] ?? stageAck['remaining']) as num?)} لتر). تحقق من الكمية والأختام ثم أكّد الاستلام أو اعترض.'),
        const SizedBox(height: 10),
        PrimaryAction(action: f.next, busy: _busy, onPressed: () => _openStage(pendingAck: stageAck)),
      ];
    }
    final pending = f.handoverAck;
    if (pending != null) return [Card(margin: EdgeInsets.zero, child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _ackStep(pending))))];
    final r = f.report;
    return [
      if (r.returned && r.reviewNote != null) warnBox('ملاحظة العمليات: ${r.reviewNote}'),
      for (final x in r.retakes) warnBox('مطلوب إعادة تصوير «${slotLabel(x['kind'] as String)}»: ${x['note'] ?? ''}', icon: Icons.camera_alt_outlined),
      PrimaryAction(action: f.next, busy: _busy, onPressed: () => _primary(t, f)),
    ];
  }

  Future<void> _primary(TripView t, TripFlow f) async {
    final a = f.next;
    switch (a.kind) {
      case ActionKind.stationArrival:
        return _quick(() => recordStationArrival(t.id), 'سُجّل الوصول لموقع التحميل (الانتظار يُحسب من الآن).');
      case ActionKind.siteDeparture:
        final seq = _ops?.currentStop?['seq'] as int?;
        if (seq == null) return;
        return _quick(() => recordSiteDeparture(t.id, seq), 'سُجّلت المغادرة من موقع العميل.');
      case ActionKind.fill:
        return _open(FillReportScreen(tripId: t.id, header: fillHeader(t, _mineRow)));
      case ActionKind.recipient:
        return _openOps((o) => RecipientScreen(ops: o), when: (o) => o.canRecipient);
      case ActionKind.stageAck:
        return _openStage(pendingAck: f.stageAck);
      case ActionKind.start || ActionKind.handoverAck || ActionKind.none:
        return;
    }
  }

  /// «التفاصيل»: order, PO, product, quantities, truck, places, report.
  List<Widget> _details(TripView t, TripFlow f) {
    final loaded = t.rec['loaded'] as num?, delivered = t.rec['delivered'] as num?;
    final dest = mapsDestination(f);
    return [
      SectionTitle('التفاصيل', Icons.receipt_long_outlined, trailing: dest == null ? null : TextButton.icon(onPressed: () => launchUrl(dest.$2, mode: LaunchMode.externalApplication), icon: const Icon(Icons.navigation_outlined), label: const Text('الخريطة'))),
      Card(
        margin: EdgeInsets.zero,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          child: Column(children: [
            KeyValue('رقم الرحلة', t.no, ltr: true),
            if (t.orderNo != null) KeyValue('طلب العميل', t.orderNo!, ltr: true),
            if (t.customerRef != null) KeyValue('أمر الشراء', t.customerRef!, ltr: true),
            if (t.project != null && t.project!.isNotEmpty) KeyValue('المشروع', t.project!),
            KeyValue('المنتج', t.product),
            KeyValue('الكمية المطلوبة', '${fmt(t.qtyRequested)} لتر'),
            if (loaded != null) KeyValue('الكمية المحمّلة', '${fmt(loaded)} لتر'),
            if (delivered != null) KeyValue('الكمية المسلّمة', '${fmt(delivered)} لتر'),
            KeyValue('محطة التحميل', t.station),
            KeyValue('موقع التسليم', t.site),
            if (t.plate != null) KeyValue('المركبة', t.plate!),
            if (t.createdAt != null) KeyValue('تاريخ الطلب', arDateTime(t.createdAt!)),
            if (f.report.no != null) KeyValue('تقرير التعبئة', '${f.report.stagesDone} من 4 مراحل · \u2066${f.report.no}\u2069'),
          ]),
        ),
      ),
    ];
  }

  /// «المستندات والصور» recorded on the trip (fill report, loading voucher, receipt, hand-overs).
  List<Widget> _documents() {
    final photos = ((_ops?.json['photos'] as List?) ?? const []).cast<Map>().where((p) => p['canOpen'] != false && (p['contentType'] as String? ?? 'image/').startsWith('image/')).toList();
    if (photos.isEmpty) return const [];
    return [
      SectionTitle('المستندات والصور (${photos.length})', Icons.photo_library_outlined),
      GridView.count(
        crossAxisCount: 3,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 8,
        crossAxisSpacing: 8,
        childAspectRatio: .78,
        children: [
          for (final p in photos)
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Expanded(child: ClipRRect(borderRadius: BorderRadius.circular(10), child: PhotoThumb(serverId: p['id'] as String?))),
              const SizedBox(height: 4),
              Text('${p['label'] ?? ''}', maxLines: 2, overflow: TextOverflow.ellipsis, textAlign: TextAlign.center, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, height: 1.2)),
            ]),
        ],
      ),
    ];
  }

  /// «سجل الرحلة»: what happened, when (Saudi time), with its source.
  List<Widget> _history() {
    final ev = ((_ops?.json['timeline'] as List?) ?? const []).cast<Map>().where((e) => e['done'] == true).toList();
    if (ev.isEmpty) return const [];
    final scheme = Theme.of(context).colorScheme;
    return [
      const SectionTitle('سجل الرحلة', Icons.history),
      Card(
        margin: EdgeInsets.zero,
        child: Column(children: [
          for (final (i, e) in ev.indexed) ...[
            if (i > 0) const Divider(indent: 16, endIndent: 16),
            ListTile(
              dense: false,
              leading: Icon(e['tone'] == 'crit' ? Icons.error_outline : e['tone'] == 'warn' ? Icons.warning_amber_rounded : Icons.check_circle_outline,
                  color: e['tone'] == 'crit' ? Brand.crit : e['tone'] == 'warn' ? Brand.warn : Brand.ok),
              title: Text('${e['label'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text([
                if (isoTime(e['at']) != null) arDateTime(isoTime(e['at'])!),
                if (e['detail'] != null) '${e['detail']}',
                if (e['sourceLabel'] != null) 'المصدر: ${e['sourceLabel']}',
              ].join('\n'), style: TextStyle(color: scheme.onSurfaceVariant)),
            ),
          ],
        ]),
      ),
    ];
  }

  /// The older step-by-step forms (loading, departure, seals, delivery without «تقرير التعبئة»), kept for trips not documented by a report.
  List<Widget> _manual(TripView t) {
    if (_report != null || !t.isOpen || _pendingHandover(t) != null || TripOps.pendingStageAckFor(t, widget.me.driverId) != null) return const [];
    if (_ops != null && !_ops!.canDrive) return const [];
    return [
      const SizedBox(height: 18),
      Card(
        margin: EdgeInsets.zero,
        child: Theme(
          data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
          child: ExpansionTile(
            leading: const Icon(Icons.edit_note),
            title: const Text('التسجيل اليدوي', style: TextStyle(fontWeight: FontWeight.w800)),
            subtitle: const Text('بدون تقرير التعبئة (عند طلب المكتب فقط)'),
            childrenPadding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
            expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
            children: _step(t),
          ),
        ),
      ),
    ];
  }

  Widget _errorBox(String msg) => Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: Brand.crit.withValues(alpha: .1), border: Border.all(color: Brand.crit), borderRadius: BorderRadius.circular(10)),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Icon(Icons.block, color: Brand.crit),
          const SizedBox(width: 8),
          Expanded(child: Text(msg, style: const TextStyle(color: Brand.crit, fontWeight: FontWeight.w600))),
        ]),
      );

  Widget _field(String k, String label, {bool number = true}) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: TextField(controller: c(k), keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : TextInputType.text, decoration: InputDecoration(labelText: label)),
      );

  Widget _photoBtn(String kind) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: OutlinedButton.icon(
          onPressed: () => _photo(kind),
          icon: Icon(_photos[kind] == null ? Icons.photo_camera_outlined : Icons.check_circle, color: _photos[kind] == null ? null : Brand.ok),
          label: Text('صورة ${_photoLabel[kind]}'),
        ),
      );

  Widget _submit(String label, VoidCallback onPressed) => Padding(padding: const EdgeInsets.only(top: 8), child: FilledButton(onPressed: _busy ? null : onPressed, child: Text(_busy ? 'جارٍ الإرسال…' : label)));

  Widget _title(String s) => Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(s, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)));

  /// A trip handed over to me while loaded: I confirm (or dispute) the quantity and meter before continuing.
  Map<String, dynamic>? _pendingHandover(TripView t) {
    for (final h in t.handovers.reversed) {
      if (h['toDriverId'] == widget.me.driverId && h['ack'] == 'Pending') return h;
    }
    return null;
  }

  List<Widget> _ackStep(Map<String, dynamic> h) => [
        _title('تأكيد استلام الطلب'),
        Text('نُقل إليك هذا الطلب. الكمية المتبقية: ${fmt(h['remaining'] as num?)} لتر · قراءة العداد: ${fmt(h['meterReading'] as num?)}\nالسبب: ${h['note'] ?? ''}'),
        const SizedBox(height: 10),
        _field('ackNote', 'ملاحظة (مطلوبة عند عدم المطابقة)', number: false),
        _submit('أؤكد الاستلام والمطابقة', () => _run('handover/ack', {'confirmed': true, 'note': c('ackNote').text.trim()})),
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: _busy ? null : () => _run('handover/ack', {'confirmed': false, 'note': c('ackNote').text.trim()}),
          child: const Text('الكمية أو العداد غير مطابق'),
        ),
      ];

  Future<void> _open(Widget screen) async {
    final msg = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => screen));
    if (!mounted) return;
    if (msg != null) setState(() => _notice = msg);
    await _reload();
  }

  /// Opens an operations screen on the trip as the server has it now (not the copy on screen, which can be a moment old after an action).
  Future<void> _openOps(Widget Function(TripOps ops) screen, {bool Function(TripOps ops)? when}) async {
    final fresh = await _reloadOps() ?? _ops;
    if (fresh == null || !mounted) return;
    if (when != null && !when(fresh)) return setState(() => _notice = 'تغيّرت حالة الرحلة؛ راجع الإجراءات المتاحة الآن.');
    await _open(screen(fresh));
  }

  Future<void> _openStage({Map<String, dynamic>? pendingAck}) async {
    final fresh = await _reloadOps() ?? _ops;
    if (!mounted) return;
    await _open(StageScreen(ops: fresh, me: widget.me, pendingAck: pendingAck));
  }

  Future<void> _quick(Future<OpsResult> Function() action, String sent) async {
    setState(() { _busy = true; _error = null; _notice = null; });
    final r = await action();
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (r.outcome == OpsOutcome.refused) {
        _error = r.error;
      } else {
        _notice = outcomeText(r, sent: sent);
      }
    });
    await _reloadOps();
  }

  /// «إجراءات التشغيل»: gate times and waiting, recipient confirmation, direct fueling and stage hand-overs, each shown only when the trip
  /// is at a point where the server accepts it and this account is the trip's driver. Writes go through the phone's outbox.
  List<Widget> _opsPanel(TripView t, TripFlow f) {
    final ops = _ops;
    final queued = OpsOutbox.instance.pendingFor(t.id);
    final failed = OpsOutbox.instance.errors[t.id];
    final out = <Widget>[];
    if (failed != null) out.add(Padding(padding: const EdgeInsets.only(top: 12), child: messageBox(failed, onClose: () => OpsOutbox.instance.dismissError(t.id))));
    if (queued.isNotEmpty) {
      out.add(Card(
        margin: const EdgeInsets.only(top: 12),
        color: Brand.warn.withValues(alpha: .08),
        child: ListTile(
          leading: const Icon(Icons.cloud_upload_outlined, color: Brand.warn),
          title: Text('${queued.length} إجراء محفوظ على الجهاز بانتظار الإرسال'),
          subtitle: Text(queued.map((j) => j.label).where((l) => l.isNotEmpty).toSet().join('، ')),
          trailing: TextButton(onPressed: () async { await OpsOutbox.instance.sync(); await _reloadOps(); }, child: const Text('إرسال الآن')),
        ),
      ));
    }
    if (ops == null || !ops.canDrive) return out;
    bool queuedKind(String k) => queued.any((j) => j.kind == k);
    final tiles = <Widget>[
      if (ops.canStationArrival && !queuedKind('station-arrival') && f.next.kind != ActionKind.stationArrival)
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
          child: FilledButton.tonalIcon(
            onPressed: _busy ? null : () => _quick(() => recordStationArrival(t.id), 'سُجّل الوصول لموقع التحميل (الانتظار يُحسب من الآن).'),
            icon: const Icon(Icons.login), label: const Text('وصلت لموقع التحميل'),
          ),
        ),
      if (ops.canSiteDeparture && !queuedKind('site-departure') && f.next.kind != ActionKind.siteDeparture)
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
          child: FilledButton.tonalIcon(
            onPressed: _busy ? null : () => _quick(() => recordSiteDeparture(t.id, ops.currentStop!['seq'] as int), 'سُجّلت المغادرة من موقع العميل.'),
            icon: const Icon(Icons.logout), label: const Text('غادرت موقع العميل'),
          ),
        ),
      if (ops.gates.isNotEmpty)
        _opsTile(Icons.timer_outlined, 'أوقات البوابة والانتظار', _waitingSummary(ops), () => _openOps((o) => WaitingScreen(ops: o, reload: _reloadOps))),
      if (ops.canRecipient && !queuedKind('recipient') && f.next.kind != ActionKind.recipient)
        _opsTile(Icons.draw_outlined, 'تأكيد المستلم', 'المحطة ${ops.currentStop!['seq']}: توقيع المستلم أو رمز لمرة واحدة', () => _openOps((o) => RecipientScreen(ops: o), when: (o) => o.canRecipient)),
      if (ops.currentStop?['recipient'] is Map)
        _opsTile(Icons.verified_outlined, 'تم تأكيد المستلم', '${(ops.currentStop!['recipient'] as Map)['name']} · ${(ops.currentStop!['recipient'] as Map)['method'] == 'Code' ? 'رمز لمرة واحدة' : 'توقيع'}', null),
      if (ops.canDirectFuel)
        _opsTile(Icons.precision_manufacturing_outlined, 'تزويد مباشر لمعدة',
            ops.currentStop!['target'] == 'equipment' ? 'المحطة ${ops.currentStop!['seq']}: «${ops.currentStop!['equipment']}»' : 'مسح QR المعدة وعدادها بدل خزان الموقع',
            () => _openOps((o) => DirectFuelScreen(ops: o), when: (o) => o.canDirectFuel)),
      if (ops.staged)
        _opsTile(Icons.swap_horiz, 'التسليم بين المراحل',
            ops.handOverTo != null ? 'سلّم الحمولة للمرحلة ${ops.handOverTo!['seq']} (${ops.handOverTo!['carrierName']}) عند «${ops.handOverTo!['from']}»' : 'المرحلة ${ops.currentStage?['seq']} من ${ops.stages.length} · ${ops.currentStage?['carrierName'] ?? ''}',
            () => _openStage()),
    ];
    if (tiles.isEmpty) return out;
    return [
      ...out,
      const SectionTitle('إجراءات التشغيل', Icons.tune),
      Card(
        margin: EdgeInsets.zero,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [const SizedBox(height: 6), ...tiles, const SizedBox(height: 6)]),
      ),
    ];
  }

  Widget _opsTile(IconData icon, String title, String subtitle, VoidCallback? onTap) => ListTile(
        minTileHeight: 60,
        leading: Icon(icon, color: onTap == null ? Brand.ok : Brand.brand),
        title: Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text(subtitle),
        trailing: onTap == null ? null : const Icon(Icons.chevron_left),
        onTap: onTap,
      );

  String _waitingSummary(TripOps ops) {
    final g = ops.gates.lastWhere((g) => g['arrived'] != null, orElse: () => ops.gates.first);
    final arrived = parseTime(g['arrived']);
    if (arrived == null) return ops.hasWaitingTariff ? 'المجاني ${minutesText(ops.freeMinutes ?? 0)} عند كل بوابة، ثم قد تُحتسب رسوم انتظار حسب العقد' : 'سجّل الوصول للبوابة ليُحسب الانتظار';
    final m = (g['minutes'] as int?) ?? (g['start'] == null ? DateTime.now().difference(arrived).inMinutes : null);
    return '${g['label']}: ${m == null ? 'من ${clock(arrived)}' : minutesText(m)}${g['start'] == null && m != null ? ' (جارٍ)' : ''}';
  }

  List<Widget> _step(TripView t) {
    switch (t.status) {
      case 'WaitingLoad':
        final hasMeter = t.meterSerial != null;
        return [
          _title('التحميل'),
          DropdownButtonFormField<String>(
            initialValue: _vehicleId,
            decoration: const InputDecoration(labelText: 'المركبة'),
            items: [for (final v in widget.me.vehicles) DropdownMenuItem(value: v.id, child: Text(v.plate))],
            onChanged: (v) => setState(() => _vehicleId = v),
          ),
          const SizedBox(height: 10),
          _field('qty', 'الكمية المحمّلة (لتر)'),
          _field('doc', 'رقم سند التحميل', number: false),
          _field('odo', 'قراءة عداد الكيلومترات'),
          if (hasMeter) ...[
            Text('عداد التعبئة ${t.meterSerial} — تراكمي: لا تُقبل قراءة أقل من آخر قراءة معتمدة.', style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 8),
            _field('mBase', 'القراءة التأسيسية (أول استخدام للعداد فقط)'),
            _field('mStart', 'قراءة العداد قبل التعبئة'),
            _field('mEnd', 'قراءة العداد بعد التعبئة'),
            _photoBtn('meter-start'),
            _photoBtn('meter-end'),
          ],
          _field('seals', 'أرقام أختام المخارج', number: false),
          _photoBtn('load-doc'),
          _photoBtn('seals'),
          _submit('تأكيد التحميل', () {
            _run('load', {
              'vehicleId': _vehicleId,
              'qty': n('qty') ?? 0,
              'docNo': c('doc').text.trim(),
              'odometer': n('odo') ?? 0,
              'meterBaseline': n('mBase'),
              'meterStart': n('mStart'),
              'meterEnd': n('mEnd'),
              'outletSeals': c('seals').text.trim(),
              'capturedAt': DateTime.now().toUtc().toIso8601String(),
            }, photos: ['load-doc', if (hasMeter) ...['meter-start', 'meter-end']]);
          }),
        ];
      case 'Loaded':
        return [_title('جاهز للانطلاق'), const Text('تم توثيق التحميل. ابدأ الرحلة عند المغادرة.'), _submit('بدء الرحلة', () => _run('depart', {}))];
      case 'EnRoute':
        return [
          _title('في الطريق'),
          _field('loc', 'موقع الوصول (اسم الموقع)', number: false),
          _submit('تأكيد الوصول', () => _run('arrive', {'location': c('loc').text.trim().isEmpty ? t.site : c('loc').text.trim()})),
        ];
      case 'Arrived':
        return [
          _title('فحص الأختام قبل التفريغ'),
          SwitchListTile(value: _sealsOk, onChanged: (v) => setState(() => _sealsOk = v), title: const Text('الأختام سليمة')),
          if (!_sealsOk) _field('sealNotes', 'وصف حالة الأختام', number: false),
          _photoBtn('seals'),
          _submit('بدء التفريغ', () => _run('unload', {'sealsOk': _sealsOk, 'sealNotes': c('sealNotes').text}, photos: ['seals'])),
        ];
      case 'Unloading':
        return [
          _title('التسليم'),
          _field('dBefore', 'عداد التفريغ قبل'),
          _field('dAfter', 'عداد التفريغ بعد'),
          _field('received', 'الكمية حسب سند الاستلام (لتر)'),
          _field('receiptNo', 'رقم سند الاستلام', number: false),
          _field('left', 'المتبقي في الخزان (لتر)'),
          _field('returned', 'المُعاد (لتر)'),
          SwitchListTile(value: _moreStops, onChanged: (v) => setState(() => _moreStops = v), title: const Text('توجد نقاط تسليم أخرى')),
          SwitchListTile(
            value: _direct,
            onChanged: (v) => setState(() => _direct = v),
            title: const Text('تزويد مباشر لمعدة (بدل خزان الموقع)'),
            subtitle: const Text('الكمية أعلاه تُحسب في استهلاك المعدة ولا تدخل رصيد الخزان'),
          ),
          if (_direct) ...[
            EquipmentField(controller: c('eq'), onScanned: () => setState(() {})),
            const SizedBox(height: 4),
            _field('eqMeter', 'عداد المعدة (ساعات أو كم)'),
            _field('eqOperator', 'اسم المشغّل (اختياري)', number: false),
          ],
          _photoBtn('unload-meter-before'),
          _photoBtn('unload-meter-after'),
          _photoBtn('receipt'),
          _submit('إرسال التسليم', () {
            _run('deliver', {
              'meterBefore': n('dBefore'),
              'meterAfter': n('dAfter'),
              'received': n('received') ?? 0,
              'receiptNo': c('receiptNo').text.trim(),
              'leftInTank': n('left') ?? 0,
              'returned': n('returned') ?? 0,
              'hasMoreStops': _moreStops,
              'capturedAt': DateTime.now().toUtc().toIso8601String(),
              if (_direct) ...{
                'equipment': equipmentKey(c('eq').text).isEmpty ? null : equipmentKey(c('eq').text),
                'equipmentMeter': n('eqMeter'),
                'operator': c('eqOperator').text.trim().isEmpty ? null : c('eqOperator').text.trim(),
              },
            }, photos: ['unload-meter-before', 'unload-meter-after', 'receipt']);
          }),
        ];
      default:
        return [
          _title(t.label),
          Text(switch (t.status) {
            'AwaitingApproval' => 'تم إرسال الطلب، وهو بانتظار اعتماد المشرف.',
            'UnderReview' => 'يوجد فرق في الكميات؛ الطلب محوّل للمراجعة. سيتواصل معك المشرف عند الحاجة.',
            'Approved' => 'تم اعتماد الطلب.',
            _ => 'لا توجد إجراءات متاحة.',
          }),
        ];
    }
  }
}
