import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../api.dart';
import '../theme.dart';
import 'ops_outbox.dart';
import 'ops_widgets.dart';
import 'trip_ops.dart';

/// Reads an equipment label (QR «FUELUP:EQ:<code>») with the camera. Replaceable in tests (no camera there).
class EquipmentScanner {
  static Future<String?> Function(BuildContext context) open =
      (context) => Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const ScannerScreen()));
}

/// Full-screen camera that returns the first code it reads. If the camera cannot start, the driver goes back and types the code.
class ScannerScreen extends StatefulWidget {
  const ScannerScreen({super.key});
  @override
  State<ScannerScreen> createState() => _ScannerScreenState();
}

class _ScannerScreenState extends State<ScannerScreen> {
  final _controller = MobileScannerController(formats: const [BarcodeFormat.qrCode]);
  bool _done = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('مسح رمز المعدة')),
      body: Stack(children: [
        MobileScanner(
          controller: _controller,
          onDetect: (c) {
            final v = c.barcodes.map((b) => b.rawValue).whereType<String>().where((s) => s.trim().isNotEmpty).firstOrNull;
            if (v == null || _done) return;
            _done = true;
            Navigator.pop(context, v);
          },
          errorBuilder: (context, error) => Container(
            color: Colors.black,
            padding: const EdgeInsets.all(24),
            alignment: Alignment.center,
            child: Text(
              error.errorCode == MobileScannerErrorCode.permissionDenied
                  ? 'لا يوجد إذن لاستخدام الكاميرا. اسمح للتطبيق بالكاميرا من الإعدادات، أو ارجع واكتب رمز المعدة.'
                  : 'تعذر تشغيل الكاميرا. ارجع واكتب رمز المعدة المطبوع تحت الرمز.',
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white, fontSize: 16),
            ),
          ),
        ),
        Align(
          alignment: Alignment.bottomCenter,
          child: Container(
            width: double.infinity,
            color: Colors.black54,
            padding: const EdgeInsets.all(16),
            child: const Text('وجّه الكاميرا إلى ملصق QR على المعدة.', textAlign: TextAlign.center, style: TextStyle(color: Colors.white)),
          ),
        ),
      ]),
    );
  }
}

/// Equipment code field with a camera button; used by this screen and by the delivery form.
class EquipmentField extends StatelessWidget {
  const EquipmentField({super.key, required this.controller, this.onScanned});
  final TextEditingController controller;
  final VoidCallback? onScanned;
  @override
  Widget build(BuildContext context) => TextField(
        controller: controller,
        maxLength: 80,
        decoration: InputDecoration(
          labelText: 'رمز المعدة أو اسمها',
          helperText: 'امسح ملصق QR أو اكتب الرمز المطبوع (مثل GEN-01)',
          suffixIcon: IconButton(
            tooltip: 'مسح QR بالكاميرا',
            icon: const Icon(Icons.qr_code_scanner),
            onPressed: () async {
              final v = await EquipmentScanner.open(context);
              if (v == null) return;
              controller.text = equipmentKey(v);
              onScanned?.call();
            },
          ),
        ),
      );
}

/// «تزويد مباشر لمعدة»: a stop fuels a piece of equipment straight from the tanker (not the site tank): `PUT /api/trips/{id}/stops/{seq}/equipment`
/// with the equipment (matched to «سجل المعدات» by code or name), its hour / km meter and the operator. The litres are the stop's delivered quantity.
class DirectFuelScreen extends StatefulWidget {
  const DirectFuelScreen({super.key, required this.ops});
  final TripOps ops;
  @override
  State<DirectFuelScreen> createState() => _DirectFuelScreenState();
}

class _DirectFuelScreenState extends State<DirectFuelScreen> {
  late int _seq = widget.ops.currentStop!['seq'] as int;
  final _eq = TextEditingController();
  final _meter = TextEditingController();
  final _operator = TextEditingController();
  Uint8List? _photo;
  String? _error, _result;
  bool _busy = false;

  Map<String, dynamic> get _stop => widget.ops.stops.firstWhere((s) => s['seq'] == _seq);
  String get _tripId => widget.ops.tripId;

  @override
  void initState() {
    super.initState();
    _fill();
  }

  void _fill() {
    _eq.text = _stop['equipment'] as String? ?? '';
    _meter.text = _stop['equipmentMeter'] == null ? '' : '${_stop['equipmentMeter']}';
    _operator.text = _stop['operator'] as String? ?? '';
  }

  Future<void> _save({bool toTank = false}) async {
    final key = equipmentKey(_eq.text);
    final meter = parseNum(_meter.text);
    if (!toTank) {
      if (key.isEmpty) return setState(() => _error = 'امسح رمز المعدة أو اكتبه.');
      if (_meter.text.trim().isNotEmpty && (meter == null || meter < 0)) return setState(() => _error = 'قراءة عداد المعدة رقم موجب.');
    }
    setState(() { _busy = true; _error = null; _result = null; });
    if (_photo != null && !toTank) {
      await OpsOutbox.instance.addPhoto(_tripId, _photo!, ownerType: 'trip', ownerId: _tripId, kind: 'equipment-meter', label: 'صورة عداد المعدة');
    }
    final r = await OpsOutbox.instance.submit(OpsJob(
      kind: 'equipment', tripId: _tripId, method: 'PUT', path: '/api/trips/$_tripId/stops/$_seq/equipment', label: toTank ? 'التسليم لخزان الموقع' : 'تزويد مباشر لمعدة',
      body: toTank ? {'equipment': null} : {'equipment': key, 'equipmentMeter': meter, 'operator': _operator.text.trim().isEmpty ? null : _operator.text.trim()},
      meta: {'seq': _seq},
    ));
    if (!mounted) return;
    setState(() => _busy = false);
    if (r.outcome == OpsOutcome.refused) return setState(() => _error = r.error);
    final saved = r.data?['equipment'] as String?;
    final msg = toTank
        ? outcomeText(r, sent: 'المحطة $_seq: التسليم لخزان الموقع.')
        : outcomeText(r, sent: saved != null && saved.toUpperCase() != key.toUpperCase()
            ? 'سُجّل التزويد المباشر للمعدة «$saved» من سجل المعدات.'
            : 'سُجّل التزويد المباشر للمعدة «${saved ?? key}». إن لم تكن في سجل المعدات تُحفظ باسمها كما كُتب.');
    Navigator.pop(context, msg);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final stops = widget.ops.stops;
    final s = _stop;
    final litres = (s['received'] ?? s['meterQty']) as num?;
    return Scaffold(
      appBar: AppBar(title: const Text('تزويد مباشر لمعدة')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text('التزويد من الصهريج للمعدة مباشرة، بدل خزان الموقع: يُحسب في استهلاك المعدة ولا يدخل رصيد الخزان.', style: t.textTheme.bodySmall),
        const SizedBox(height: 12),
        if (_error != null) messageBox(_error!),
        if (_result != null) messageBox(_result!, error: false),
        if (stops.length > 1) ...[
          DropdownButtonFormField<int>(
            initialValue: _seq,
            decoration: const InputDecoration(labelText: 'محطة التفريغ'),
            items: [for (final x in stops) DropdownMenuItem(value: x['seq'] as int, child: Text('المحطة ${x['seq']} · ${x['site'] ?? ''}'))],
            onChanged: (v) => setState(() { _seq = v!; _fill(); }),
          ),
          const SizedBox(height: 10),
        ] else
          Padding(padding: const EdgeInsets.only(bottom: 10), child: Text('المحطة ${s['seq']} · ${s['site'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700))),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(children: [
              infoRow('الوجهة الآن', s['target'] == 'equipment' ? 'المعدة «${s['equipment']}»' : 'خزان الموقع'),
              infoRow('الكمية (لتر)', litres == null ? 'تُسجَّل مع التسليم (الكمية حسب سند الاستلام)' : '${fmt(litres)} لتر من التسليم'),
            ]),
          ),
        ),
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () async {
            final v = await EquipmentScanner.open(context);
            if (v != null) setState(() => _eq.text = equipmentKey(v));
          },
          icon: const Icon(Icons.qr_code_scanner),
          label: const Text('مسح رمز QR على المعدة'),
        ),
        const SizedBox(height: 10),
        EquipmentField(controller: _eq, onScanned: () => setState(() {})),
        const SizedBox(height: 4),
        TextField(controller: _meter, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'عداد المعدة (ساعات أو كم)', helperText: 'لا يقل عن آخر قراءة مسجلة للمعدة')),
        const SizedBox(height: 10),
        TextField(controller: _operator, maxLength: 80, decoration: const InputDecoration(labelText: 'اسم المشغّل (اختياري)')),
        PhotoButton(label: 'صورة عداد المعدة', bytes: _photo, onTaken: (b) => setState(() => _photo = b)),
        FilledButton.icon(onPressed: _busy ? null : _save, icon: const Icon(Icons.precision_manufacturing_outlined), label: Text(_busy ? 'جارٍ الإرسال…' : 'حفظ التزويد المباشر')),
        if (s['target'] == 'equipment')
          TextButton(onPressed: _busy ? null : () => _save(toTank: true), child: const Text('إلغاء: التسليم لخزان الموقع', style: TextStyle(color: Brand.crit))),
      ]),
    );
  }
}
