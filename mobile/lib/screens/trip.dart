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
import '../theme.dart';

/// One trip, step by step. Each step is a server call; the server enforces the order
/// and every business rule (meter readings, assignment, reconciliation). The app shows
/// the server's rejection message as is, so the driver sees exactly why.
class TripScreen extends StatefulWidget {
  const TripScreen({super.key, required this.tripId, required this.me});
  final String tripId;
  final Me me;
  @override
  State<TripScreen> createState() => _TripScreenState();
}

class _TripScreenState extends State<TripScreen> {
  TripView? _t;
  /// The trip's «تقرير التعبئة» (from /api/fill-reports/mine), when the driver documents it there: its stages move the trip on the server.
  Map<String, dynamic>? _report;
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
    try {
      final mine = (await Api.instance.get('/api/fill-reports/mine') as List).cast<Map>();
      report = (mine.where((x) => x['tripId'] == widget.tripId).firstOrNull?['report'] as Map?)?.cast<String, dynamic>();
    } catch (_) {/* offline or older server: the trip steps stay available */}
    if (!mounted) return;
    setState(() {
      _report = report;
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

  @override
  Widget build(BuildContext context) {
    final t = _t;
    return Scaffold(
      appBar: AppBar(title: Text(t?.no ?? 'الطلب')),
      body: t == null
          ? Center(child: _error != null ? Padding(padding: const EdgeInsets.all(24), child: _errorBox(_error!)) : const CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _reload,
              child: ListView(padding: const EdgeInsets.all(16), children: [
                _header(t),
                const SizedBox(height: 12),
                if (_error != null) _errorBox(_error!),
                if (_notice != null) messageBox(_notice!, error: false, onClose: () => setState(() => _notice = null)),
                if (_report == null && t.isOpen)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Text('الطريقة المعتمدة: وثّق هذا الطلب من تبويب «تقرير التعبئة»؛ مراحله تسجّل التحميل والوصول والتسليم هنا تلقائيًا.', style: Theme.of(context).textTheme.bodySmall),
                  ),
                ..._step(t),
                ..._opsPanel(t),
              ]),
            ),
    );
  }

  Widget _header(TripView t) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(gradient: Brand.heroGradient, borderRadius: BorderRadius.circular(14)),
        child: DefaultTextStyle(
          style: const TextStyle(color: Colors.white),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(t.label, style: const TextStyle(fontSize: 13)),
            const SizedBox(height: 4),
            Text(t.customer, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
            if (t.orderNo != null) Text(t.orderLine, style: const TextStyle(fontWeight: FontWeight.w700)),
            Text('${t.station} ← ${t.site}'),
            const SizedBox(height: 8),
            Text('المطلوب ${fmt(t.qtyRequested)} لتر · المحمّل ${fmt(t.rec['loaded'] as num?)} · المسلّم ${fmt(t.rec['delivered'] as num?)}'),
          ]),
        ),
      );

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

  /// «التقرير يحرّك الرحلة»: a trip documented in «تقرير التعبئة» is moved by the report's stages (loading, arrival, delivery with the receipt);
  /// this screen only shows where the server has it, without asking for the same data again.
  List<Widget> _reportDriven(TripView t) => [
        _title(t.label),
        Text(switch (t.status) {
          'WaitingLoad' => 'هذا الطلب يُوثَّق في «تقرير التعبئة». أكمل مرحلة «بعد التعبئة» هناك (الصورة والكمية) فيُسجَّل التحميل تلقائيًا.',
          'Loaded' || 'EnRoute' => 'تم تسجيل التحميل من تقرير التعبئة. عند الوصول أكمل مرحلة «الوصول» في التقرير.',
          'Arrived' || 'Unloading' => 'تم تسجيل الوصول. أكمل مرحلة «بعد التفريغ» في التقرير بقراءة العداد وسند الاستلام فيُسجَّل التسليم.',
          'AwaitingApproval' => 'سُجّل التسليم من تقرير التعبئة، والعملية بانتظار اعتماد المشرف.',
          'UnderReview' => 'العملية تحت المراجعة. سيتواصل معك المشرف عند الحاجة.',
          'Approved' => 'تم اعتماد العملية (الرحلة وتقرير التعبئة).',
          _ => 'لا توجد إجراءات متاحة.',
        }),
        const SizedBox(height: 8),
        Text('تقرير التعبئة ${_report?['no'] ?? ''} · ${_report?['stagesDone'] ?? 0} من 4 مراحل', style: Theme.of(context).textTheme.bodySmall),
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
  List<Widget> _opsPanel(TripView t) {
    final ops = _ops;
    final queued = OpsOutbox.instance.pendingFor(t.id);
    final failed = OpsOutbox.instance.errors[t.id];
    final out = <Widget>[];
    if (failed != null) out.add(messageBox(failed, onClose: () => OpsOutbox.instance.dismissError(t.id)));
    if (queued.isNotEmpty) {
      out.add(Card(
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
      if (ops.canStationArrival && !queuedKind('station-arrival'))
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
          child: FilledButton.tonalIcon(
            onPressed: _busy ? null : () => _quick(() => recordStationArrival(t.id), 'سُجّل الوصول لموقع التحميل (الانتظار يُحسب من الآن).'),
            icon: const Icon(Icons.login), label: const Text('وصلت لموقع التحميل'),
          ),
        ),
      if (ops.canSiteDeparture && !queuedKind('site-departure'))
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
          child: FilledButton.tonalIcon(
            onPressed: _busy ? null : () => _quick(() => recordSiteDeparture(t.id, ops.currentStop!['seq'] as int), 'سُجّلت المغادرة من موقع العميل.'),
            icon: const Icon(Icons.logout), label: const Text('غادرت موقع العميل'),
          ),
        ),
      if (ops.gates.isNotEmpty)
        _opsTile(Icons.timer_outlined, 'أوقات البوابة والانتظار', _waitingSummary(ops), () => _openOps((o) => WaitingScreen(ops: o, reload: _reloadOps))),
      if (ops.canRecipient && !queuedKind('recipient'))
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
      const SizedBox(height: 12),
      Card(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Padding(padding: EdgeInsets.fromLTRB(16, 14, 16, 6), child: Text('إجراءات التشغيل', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
          ...tiles,
        ]),
      ),
    ];
  }

  Widget _opsTile(IconData icon, String title, String subtitle, VoidCallback? onTap) => ListTile(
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
    final stageAck = TripOps.pendingStageAckFor(t, widget.me.driverId);
    if (stageAck != null) {
      return [
        _title('استلام الحمولة من المرحلة السابقة'),
        Text('سُلّمت إليك حمولة هذه الرحلة (${fmt((stageAck['qty'] ?? stageAck['remaining']) as num?)} لتر). تحقق من الكمية والأختام ثم أكّد الاستلام أو اعترض.'),
        _submit('استلام الحمولة', () => _openStage(pendingAck: stageAck)),
      ];
    }
    final pending = _pendingHandover(t);
    if (pending != null) return _ackStep(pending);
    if (_report != null) return _reportDriven(t);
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
