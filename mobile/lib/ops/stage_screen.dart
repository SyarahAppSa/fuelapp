import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../api.dart';
import '../theme.dart';
import 'ops_outbox.dart';
import 'ops_widgets.dart';
import 'trip_ops.dart';

/// «التسليم بين المراحل» of a trip carried by several carriers (TripHandover kind «Stage»):
///  • the stages and which one is the driver's;
///  • handing the load over at the stage point (`POST /api/trips/{id}/stages/{sid}/handover`: quantity, time, holder, seals in the note, photos);
///  • receiving it (`POST /api/trips/{id}/handovers/{hid}/ack`: received quantity, confirm or dispute with a reason, photos).
class StageScreen extends StatefulWidget {
  const StageScreen({super.key, required this.ops, required this.me, this.pendingAck});
  final TripOps? ops;
  final Me me;
  /// A stage hand-over addressed to this driver and waiting for his answer (from `GET /api/trips/{id}`).
  final Map<String, dynamic>? pendingAck;
  @override
  State<StageScreen> createState() => _StageScreenState();
}

class _StageScreenState extends State<StageScreen> {
  final _qty = TextEditingController();
  final _seals = TextEditingController();
  final _holder = TextEditingController();
  final _note = TextEditingController();
  bool _sealsOk = true;
  Uint8List? _photo;
  String? _error;
  bool _busy = false;

  Map<String, dynamic>? get _ack => widget.pendingAck;
  Map<String, dynamic>? get _to => _ack == null ? widget.ops?.handOverTo : null;
  String get _tripId => widget.ops?.tripId ?? _ack!['tripId'] as String;

  @override
  void initState() {
    super.initState();
    final q = _ack != null ? (_ack!['qty'] ?? _ack!['remaining']) as num? : (widget.ops?.trip['loading'] as Map?)?['qty'] as num?;
    if (q != null) _qty.text = fmt(q).replaceAll(',', '');
  }

  String _composeNote() => [
        if (_seals.text.trim().isNotEmpty) 'الأختام: ${_seals.text.trim()} (${_sealsOk ? 'سليمة' : 'غير سليمة'})' else if (!_sealsOk) 'الأختام غير سليمة',
        if (_note.text.trim().isNotEmpty) _note.text.trim(),
      ].join(' — ');

  Future<void> _handOver() async {
    final to = _to!;
    final qty = parseNum(_qty.text);
    if (qty == null || qty <= 0 || qty > 200000) return setState(() => _error = 'اكتب الكمية المسلّمة باللتر.');
    if (_seals.text.trim().isEmpty) return setState(() => _error = 'اكتب أرقام الأختام كما هي على المخارج.');
    final note = _composeNote();
    if (!_sealsOk && _note.text.trim().length < 3) return setState(() => _error = 'صف حالة الأختام غير السليمة في الملاحظة.');
    setState(() { _busy = true; _error = null; });
    // photos first, on the trip: after the hand-over the trip may belong to the next stage's driver
    if (_photo != null) {
      await OpsOutbox.instance.addPhoto(_tripId, _photo!, ownerType: 'trip', ownerId: _tripId, kind: 'handover', label: 'صورة التسليم');
    }
    final r = await OpsOutbox.instance.submit(OpsJob(
      kind: 'stage-handover', tripId: _tripId, method: 'POST', path: '/api/trips/$_tripId/stages/${to['id']}/handover', label: 'تسليم الحمولة للمرحلة ${to['seq']}',
      body: {'qty': qty, 'at': DateTime.now().toUtc().toIso8601String(), 'holder': _holder.text.trim().isEmpty ? null : _holder.text.trim(), 'note': note},
      meta: {'stageId': to['id']},
    ));
    if (!mounted) return;
    setState(() => _busy = false);
    if (r.outcome == OpsOutcome.refused) return setState(() => _error = r.error);
    Navigator.pop(context, outcomeText(r, sent: 'سُجّل تسليم ${fmt(qty)} لتر للمرحلة ${to['seq']} (${to['carrierName']}). بانتظار تأكيد المستلم.'));
  }

  Future<void> _answer(bool confirmed) async {
    final h = _ack!;
    final qty = parseNum(_qty.text);
    if (qty == null || qty < 0 || qty > 200000) return setState(() => _error = 'اكتب الكمية المستلمة باللتر.');
    final note = _composeNote();
    if (!confirmed && note.trim().length < 3) return setState(() => _error = 'اكتب سبب عدم المطابقة (الكمية أو الأختام).');
    setState(() { _busy = true; _error = null; });
    if (_photo != null) {
      await OpsOutbox.instance.addPhoto(_tripId, _photo!, ownerType: 'handover', ownerId: h['id'] as String, kind: 'handover', label: 'صورة الاستلام');
    }
    final r = await OpsOutbox.instance.submit(OpsJob(
      kind: 'handover-ack', tripId: _tripId, method: 'POST', path: '/api/trips/$_tripId/handovers/${h['id']}/ack', label: confirmed ? 'تأكيد استلام الحمولة' : 'اعتراض على التسليم',
      body: {'confirmed': confirmed, 'receivedQty': qty, 'note': note.isEmpty ? null : note}, meta: {'handoverId': h['id']},
    ));
    if (!mounted) return;
    setState(() => _busy = false);
    if (r.outcome == OpsOutcome.refused) return setState(() => _error = r.error);
    Navigator.pop(context, outcomeText(r, sent: confirmed ? 'تم تأكيد استلام ${fmt(qty)} لتر.' : 'سُجّل اعتراضك على التسليم، وسيراجعه المكتب.'));
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final ops = widget.ops;
    final mine = ops?.stageOfDriver(widget.me.driverId) ?? ops?.currentStage;
    return Scaffold(
      appBar: AppBar(title: const Text('التسليم بين المراحل')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (_error != null) messageBox(_error!),
        if (ops != null && ops.staged) ...[
          opsTitle('مراحل الشحنة'),
          for (final s in ops.stages) _stageTile(s, mine: s['id'] == mine?['id'], current: s['id'] == ops.currentStage?['id']),
          const SizedBox(height: 8),
        ],
        if (_ack != null) ..._receive(t) else if (_to != null) ..._send(t, _to!) else
          Text(ops?.loaded == false ? 'التسليم بين المراحل بعد التحميل.' : 'لا يوجد تسليم مطلوب منك الآن في هذه الرحلة.', style: t.textTheme.bodyMedium),
      ]),
    );
  }

  Widget _stageTile(Map<String, dynamic> s, {required bool mine, required bool current}) => Card(
        color: mine ? Brand.brand.withValues(alpha: .07) : null,
        child: ListTile(
          leading: CircleAvatar(backgroundColor: current ? Brand.brand : Colors.grey.shade400, foregroundColor: Colors.white, child: Text('${s['seq']}')),
          title: Text('${s['carrierName'] ?? ''}${mine ? ' · مرحلتك' : ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text('${s['from']} ← ${s['to']}\n${[s['plate'], s['driverName']].whereType<String>().join(' · ')}${s['statusLabel'] != null ? ' · ${s['statusLabel']}' : ''}'),
          isThreeLine: true,
        ),
      );

  List<Widget> _send(ThemeData t, Map<String, dynamic> to) => [
        opsTitle('تسليم الحمولة للمرحلة ${to['seq']}'),
        Text('عند نقطة التسليم «${to['from']}» إلى ${to['carrierName']}${to['driverName'] != null ? ' — ${to['driverName']}' : ''}.', style: t.textTheme.bodyMedium),
        if (to['driverId'] != null && to['driverId'] != widget.me.driverId)
          Padding(padding: const EdgeInsets.only(top: 8), child: warnBox('بعد التسليم تنتقل الرحلة لسائق المرحلة التالية، ولا تظهر لك إجراءاتها.')),
        const SizedBox(height: 10),
        _fields(qtyLabel: 'الكمية المسلّمة (لتر)'),
        TextField(controller: _holder, maxLength: 150, decoration: const InputDecoration(labelText: 'من استلم الحمولة (اختياري)', helperText: 'الافتراضي: ناقل المرحلة التالية وسائقها')),
        PhotoButton(label: 'صورة التسليم (الأختام والعداد)', bytes: _photo, onTaken: (b) => setState(() => _photo = b)),
        FilledButton.icon(onPressed: _busy ? null : _handOver, icon: const Icon(Icons.swap_horiz), label: Text(_busy ? 'جارٍ الإرسال…' : 'تسليم الحمولة')),
      ];

  List<Widget> _receive(ThemeData t) {
    final h = _ack!;
    final from = widget.ops?.stageById(h['fromStageId'] as String?);
    return [
      opsTitle('استلام الحمولة من المرحلة ${from?['seq'] ?? 'السابقة'}'),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(children: [
            if (from != null) infoRow('من', '${from['carrierName']}${from['driverName'] != null ? ' — ${from['driverName']}' : ''}'),
            infoRow('الوقت', clock(parseTime(h['at']))),
            infoRow('الكمية المسلّمة', '${fmt((h['qty'] ?? h['remaining']) as num?)} لتر'),
            if (h['holder'] != null) infoRow('في عهدة', h['holder'] as String),
            if (h['note'] != null) infoRow('الوصف والأختام', h['note'] as String),
          ]),
        ),
      ),
      const SizedBox(height: 10),
      _fields(qtyLabel: 'الكمية المستلمة (لتر)'),
      PhotoButton(label: 'صورة الاستلام', bytes: _photo, onTaken: (b) => setState(() => _photo = b)),
      FilledButton.icon(onPressed: _busy ? null : () => _answer(true), icon: const Icon(Icons.check), label: Text(_busy ? 'جارٍ الإرسال…' : 'أؤكد الاستلام والمطابقة')),
      const SizedBox(height: 8),
      OutlinedButton(onPressed: _busy ? null : () => _answer(false), child: const Text('الكمية أو الأختام غير مطابقة')),
    ];
  }

  Widget _fields({required String qtyLabel}) => Column(children: [
        TextField(controller: _qty, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: qtyLabel)),
        const SizedBox(height: 10),
        TextField(controller: _seals, maxLength: 200, decoration: const InputDecoration(labelText: 'أرقام الأختام', helperText: 'كما هي على المخارج، مفصولة بفاصلة')),
        SwitchListTile(contentPadding: EdgeInsets.zero, value: _sealsOk, onChanged: (v) => setState(() => _sealsOk = v), title: const Text('الأختام سليمة ومطابقة')),
        TextField(controller: _note, maxLength: 700, decoration: const InputDecoration(labelText: 'ملاحظة')),
        const SizedBox(height: 4),
      ]);
}
