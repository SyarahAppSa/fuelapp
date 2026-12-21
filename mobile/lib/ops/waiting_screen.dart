import 'dart:async';

import 'package:flutter/material.dart';

import '../api.dart';
import '../theme.dart';
import 'ops_outbox.dart';
import 'ops_widgets.dart';
import 'trip_ops.dart';

/// Records «وصلت لموقع التحميل» with the phone's time (source: the app). Shared by the trip screen's quick button and the gates screen.
Future<OpsResult> recordStationArrival(String tripId) => OpsOutbox.instance.submit(OpsJob(
      kind: 'station-arrival', tripId: tripId, method: 'POST', path: '/api/trips/$tripId/station-arrival', label: 'وصلت لموقع التحميل',
      body: {'at': DateTime.now().toUtc().toIso8601String()},
    ));

/// Records «غادرت موقع العميل» for the current stop with the phone's time.
Future<OpsResult> recordSiteDeparture(String tripId, int seq) => OpsOutbox.instance.submit(OpsJob(
      kind: 'site-departure', tripId: tripId, method: 'POST', path: '/api/trips/$tripId/site-departure', label: 'غادرت موقع العميل',
      body: {'at': DateTime.now().toUtc().toIso8601String()}, meta: {'seq': seq},
    ));

/// «أوقات البوابة والانتظار»: each gate (loading, every unloading stop) with arrival, start of loading / unloading and departure, where
/// each time came from (التطبيق / GPS / يدوي), and the waiting running now against the contract's free minutes.
class WaitingScreen extends StatefulWidget {
  const WaitingScreen({super.key, required this.ops, this.reload});
  final TripOps ops;
  /// Fetches the trip again after an action (the trip screen's loader).
  final Future<TripOps?> Function()? reload;
  @override
  State<WaitingScreen> createState() => _WaitingScreenState();
}

class _WaitingScreenState extends State<WaitingScreen> {
  late TripOps _ops = widget.ops;
  Timer? _tick;
  String? _msg;
  bool _msgError = false, _busy = false;

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 30), (_) { if (mounted) setState(() {}); });
    OpsOutbox.instance.addListener(_changed);
    // the latest times from the server (the trip screen's copy may be a moment old)
    widget.reload?.call().then((d) { if (d != null && mounted) setState(() => _ops = d); });
  }

  @override
  void dispose() {
    _tick?.cancel();
    OpsOutbox.instance.removeListener(_changed);
    super.dispose();
  }

  void _changed() { if (mounted) setState(() {}); }

  Future<void> _do(Future<OpsResult> Function() action, String sent) async {
    setState(() { _busy = true; _msg = null; });
    final r = await action();
    final fresh = r.outcome == OpsOutcome.sent ? await widget.reload?.call() : null;
    if (!mounted) return;
    setState(() {
      if (fresh != null) _ops = fresh;
      _busy = false;
      _msg = outcomeText(r, sent: sent);
      _msgError = r.outcome == OpsOutcome.refused;
    });
  }

  /// Times recorded on the phone and not sent yet: shown (and counted) until the server has them.
  DateTime? _queued(String kind, {int? seq}) {
    final j = OpsOutbox.instance.pendingFor(_ops.tripId).where((j) => j.kind == kind && (seq == null || j.meta['seq'] == seq)).firstOrNull;
    return j == null ? null : parseTime(j.body?['at']);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final free = _ops.freeMinutes;
    final stationQueued = _queued('station-arrival');
    final stop = _ops.currentStop;
    final departQueued = stop == null ? null : _queued('site-departure', seq: stop['seq'] as int?);
    return Scaffold(
      appBar: AppBar(title: const Text('أوقات البوابة والانتظار')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (_msg != null) messageBox(_msg!, error: _msgError, onClose: () => setState(() => _msg = null)),
        _ops.hasWaitingTariff
            ? warnBox('عقد هذا العميل يحدد ${free ?? 0} دقيقة انتظار مجانية عند كل بوابة؛ ما زاد عنها قد تُحتسب عليه رسوم انتظار حسب العقد (يعتمدها المكتب).',
                icon: Icons.timer_outlined)
            : Padding(padding: const EdgeInsets.only(bottom: 12), child: Text('لا توجد تعرفة انتظار في عقد هذا العميل؛ الأوقات تُسجَّل للمتابعة.', style: t.textTheme.bodySmall)),
        for (final g in _ops.gates) _gateCard(g, stationQueued: g['key'] == 'loading' ? stationQueued : null,
            departQueued: g['seq'] != null && g['seq'] == stop?['seq'] ? departQueued : null),
        if (_ops.stops.isEmpty) _plannedUnloading(),
        const SizedBox(height: 8),
        if (_ops.canStationArrival && stationQueued == null)
          FilledButton.icon(
            onPressed: _busy ? null : () => _do(() => recordStationArrival(_ops.tripId), 'سُجّل الوصول لموقع التحميل الآن.'),
            icon: const Icon(Icons.login), label: const Text('وصلت لموقع التحميل'),
          ),
        if (_ops.canSiteDeparture && departQueued == null)
          FilledButton.icon(
            onPressed: _busy ? null : () => _do(() => recordSiteDeparture(_ops.tripId, stop!['seq'] as int), 'سُجّلت المغادرة من موقع العميل.'),
            icon: const Icon(Icons.logout), label: const Text('غادرت موقع العميل'),
          ),
        const SizedBox(height: 12),
        Text('الوقت من ساعة الجهاز لحظة الضغط، ومصدره «التطبيق». بدء التحميل يُسجَّل مع «تأكيد التحميل»، والوصول للعميل مع «تأكيد الوصول»، وبدء التفريغ مع «بدء التفريغ». '
            'المكتب يصحّح أي وقت بسبب مكتوب (مصدره «يدوي» أو «GPS»).', style: t.textTheme.bodySmall),
      ]),
    );
  }

  Widget _plannedUnloading() => Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Text('بوابة التفريغ: تبدأ عند «تأكيد الوصول» لموقع العميل.', style: Theme.of(context).textTheme.bodyMedium),
        ),
      );

  Widget _gateCard(Map<String, dynamic> g, {DateTime? stationQueued, DateTime? departQueued}) {
    final loading = g['key'] == 'loading';
    final arrived = parseTime(g['arrived']) ?? stationQueued;
    final start = parseTime(g['start']);
    final departed = parseTime(g['departed']) ?? departQueued;
    final free = (g['free'] as int?) ?? _ops.freeMinutes;
    // the server's minutes once loading / unloading started; until then the waiting is still running
    final running = arrived != null && start == null && !_ops.closed;
    final minutes = (g['minutes'] as int?) ?? (running ? DateTime.now().difference(arrived).inMinutes.clamp(0, 100000) : null);
    final over = minutes != null && free != null && minutes > free;
    String when(DateTime? at, Object? source, {bool queued = false}) =>
        at == null ? 'لم يُسجَّل' : '${clock(at)} · ${queued ? 'على الجهاز، بانتظار الإرسال' : sourceLabel(source)}';
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Icon(loading ? Icons.local_gas_station_outlined : Icons.place_outlined, color: Brand.brand),
            const SizedBox(width: 6),
            Expanded(child: Text(g['label'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w800))),
          ]),
          const SizedBox(height: 6),
          infoRow(loading ? 'الوصول للبوابة' : 'الوصول للموقع', when(arrived, g['arrivedSource'], queued: g['arrived'] == null && stationQueued != null)),
          infoRow(loading ? 'بدء التحميل' : 'بدء التفريغ', when(start, g['startSource'])),
          infoRow('المغادرة', when(departed, g['departedSource'], queued: g['departed'] == null && departQueued != null)),
          const SizedBox(height: 6),
          if (minutes != null)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(color: (over ? Brand.warn : Brand.ok).withValues(alpha: .1), borderRadius: BorderRadius.circular(8)),
              child: Text(
                [
                  running ? 'الانتظار جارٍ: ${minutesText(minutes)}' : 'مدة الانتظار: ${minutesText(minutes)}',
                  if (free != null) 'المجاني ${minutesText(free)}',
                  if (over && _ops.hasWaitingTariff) 'تجاوز المجاني بـ ${minutesText(minutes - free)} — قد تُحتسب رسوم انتظار حسب العقد',
                ].join(' · '),
                style: TextStyle(color: over ? Brand.warn : Brand.ok, fontWeight: FontWeight.w700),
              ),
            )
          else if (arrived == null)
            Text(loading ? 'سجّل «وصلت لموقع التحميل» عند الوصول للبوابة ليُحسب الانتظار.' : 'يُحسب الانتظار من الوصول حتى بدء التفريغ.',
                style: Theme.of(context).textTheme.bodySmall),
          if (g['chargeStatus'] != null)
            Padding(padding: const EdgeInsets.only(top: 6), child: Text('رسوم انتظار مقترحة على الرحلة (${_chargeLabel(g['chargeStatus'])}).', style: const TextStyle(color: Brand.warn))),
          if (g['amount'] != null && (g['billable'] as num? ?? 0) > 0)
            Text('المبلغ المقترح: ${fmt(g['amount'] as num?)} ر.س', style: Theme.of(context).textTheme.bodySmall),
        ]),
      ),
    );
  }

  static String _chargeLabel(Object? s) => switch (s) { 'Approved' => 'معتمدة', 'Rejected' => 'مرفوضة', _ => 'بانتظار اعتماد المكتب' };
}
