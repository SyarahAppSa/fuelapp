import 'dart:convert';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import '../api.dart';
import '../fill/outbox.dart' show isNetworkError;
import '../theme.dart';
import 'ops_outbox.dart';
import 'ops_widgets.dart';
import 'trip_ops.dart';

/// Wrong codes the server accepts per code before it asks for a new one (DeliveryCode.MaxAttempts).
const maxCodeAttempts = 5;

/// «تأكيد المستلم» for the current stop: the recipient signs on the screen, or the driver types the 6-digit code the site received
/// (`POST /api/trips/{id}/recipient/code` sends it to the site's accounts, never to the driver). Once per stop.
class RecipientScreen extends StatefulWidget {
  const RecipientScreen({super.key, required this.ops});
  final TripOps ops;
  @override
  State<RecipientScreen> createState() => _RecipientScreenState();
}

class _RecipientScreenState extends State<RecipientScreen> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _pad = GlobalKey<SignaturePadState>();
  String _method = 'Signature';
  String? _error, _info;
  bool _busy = false;
  bool _signed = false;
  bool _drawing = false;
  int _wrong = 0;
  DateTime? _codeUntil;

  Map<String, dynamic> get _stop => widget.ops.currentStop!;
  String get _tripId => widget.ops.tripId;

  @override
  void initState() {
    super.initState();
    if (_stop['codePending'] == true) _codeUntil = parseTime(_stop['codeExpiresAt']);
  }

  String? _check() {
    final n = _name.text.trim();
    if (n.length < 2) return 'اكتب اسم المستلم (حرفان على الأقل).';
    if (_phone.text.trim().isNotEmpty && !RegExp(r'^\+?[0-9 ]{7,20}$').hasMatch(_phone.text.trim())) return 'رقم الجوال غير صحيح.';
    return null;
  }

  Future<void> _sendCode() async {
    setState(() { _busy = true; _error = null; _info = null; });
    try {
      final r = (await Api.instance.post('/api/trips/$_tripId/recipient/code') as Map).cast<String, dynamic>();
      final sent = r['sentTo'] as int? ?? 0;
      setState(() {
        _wrong = 0;
        _codeUntil = parseTime(r['expiresAt']);
        _info = sent == 0
            ? 'أُنشئ الرمز، لكن لا يوجد حساب للموقع يستلمه. اطلب من المكتب ربط حساب المستلم بالموقع، أو استخدم التوقيع.'
            : 'أُرسل الرمز إلى $sent ${sent == 1 ? 'حساب' : 'حسابات'} للموقع، صالح حتى ${clock(_codeUntil)}. اطلبه من المستلم بعد تحققه من الكمية.';
      });
    } catch (e) {
      setState(() => _error = isNetworkError(e) ? 'إرسال الرمز يحتاج اتصالًا بالشبكة. يمكن تأكيد الاستلام بالتوقيع دون اتصال.' : e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submit() async {
    final bad = _check();
    if (bad != null) return setState(() => _error = bad);
    setState(() { _busy = true; _error = null; _info = null; });
    final body = {'name': _name.text.trim(), 'phone': _phone.text.trim().isEmpty ? null : _phone.text.trim(), 'method': _method};
    try {
      if (_method == 'Code') {
        final code = _code.text.trim();
        if (!RegExp(r'^\d{6}$').hasMatch(code)) throw ApiException(400, 'رمز التسليم 6 أرقام.');
        // checked by the server while the recipient is here: no queue for codes
        try {
          await Api.instance.post('/api/trips/$_tripId/recipient', {...body, 'code': code});
        } on ApiException catch (e) {
          if (e.status == 400 && e.message.contains('غير صحيح')) {
            _wrong++;
            final left = maxCodeAttempts - _wrong;
            throw ApiException(400, left > 0 ? '${e.message} المحاولات المتبقية: $left من $maxCodeAttempts.' : '${e.message} استُنفدت المحاولات؛ أرسل رمزًا جديدًا أو استخدم التوقيع.');
          }
          if (e.message.contains('تجاوزت المحاولات')) _wrong = maxCodeAttempts;
          rethrow;
        }
        if (mounted) Navigator.pop(context, 'تم تأكيد الاستلام بالرمز (${_name.text.trim()}).');
        return;
      }
      final png = await _pad.currentState?.toPng();
      if (png == null) throw ApiException(400, 'اطلب من المستلم التوقيع في المربع.');
      if (png.length > 500 * 1024) throw ApiException(400, 'التوقيع كبير جدًا؛ امسحه ووقّع مرة أخرى.');
      final r = await OpsOutbox.instance.submit(OpsJob(
        kind: 'recipient', tripId: _tripId, method: 'POST', path: '/api/trips/$_tripId/recipient', label: 'تأكيد المستلم',
        body: {...body, 'signature': 'data:image/png;base64,${base64Encode(png)}'}, meta: {'seq': _stop['seq']},
      ));
      if (r.outcome == OpsOutcome.refused) throw ApiException(400, r.error!);
      if (mounted) Navigator.pop(context, outcomeText(r, sent: 'تم تأكيد الاستلام بتوقيع ${_name.text.trim()}.'));
    } catch (e) {
      setState(() => _error = isNetworkError(e) ? 'التحقق بالرمز يحتاج اتصالًا بالشبكة. يمكن التأكيد بالتوقيع دون اتصال (يُحفظ على الجهاز).' : e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final locked = _wrong >= maxCodeAttempts;
    return Scaffold(
      appBar: AppBar(title: const Text('تأكيد المستلم')),
      body: ListView(physics: _drawing ? const NeverScrollableScrollPhysics() : null, padding: const EdgeInsets.all(16), children: [
        Text('المحطة ${_stop['seq']} · ${_stop['site'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
        if (_stop['received'] != null) Text('الكمية حسب سند الاستلام: ${fmt(_stop['received'] as num?)} لتر', style: t.textTheme.bodySmall),
        const SizedBox(height: 12),
        if (_error != null) messageBox(_error!),
        if (_info != null) messageBox(_info!, error: false),
        TextField(controller: _name, decoration: const InputDecoration(labelText: 'اسم المستلم'), maxLength: 100),
        const SizedBox(height: 4),
        TextField(controller: _phone, decoration: const InputDecoration(labelText: 'جوال المستلم (اختياري)'), keyboardType: TextInputType.phone, textDirection: TextDirection.ltr, maxLength: 20),
        const SizedBox(height: 8),
        SegmentedButton<String>(
          segments: const [
            ButtonSegment(value: 'Signature', icon: Icon(Icons.draw_outlined), label: Text('توقيع المستلم')),
            ButtonSegment(value: 'Code', icon: Icon(Icons.pin_outlined), label: Text('رمز لمرة واحدة')),
          ],
          selected: {_method},
          onSelectionChanged: (s) => setState(() { _method = s.first; _error = null; }),
        ),
        const SizedBox(height: 12),
        if (_method == 'Signature') ...[
          Text('يوقّع المستلم بإصبعه داخل المربع بعد التحقق من الكمية.', style: t.textTheme.bodySmall),
          const SizedBox(height: 8),
          SignaturePad(key: _pad, onChanged: (v) => setState(() => _signed = v), onDrawing: (v) => setState(() => _drawing = v)),
          Align(
            alignment: AlignmentDirectional.centerEnd,
            child: TextButton.icon(onPressed: _signed ? () => _pad.currentState?.clear() : null, icon: const Icon(Icons.refresh), label: const Text('مسح التوقيع')),
          ),
        ] else ...[
          Text(
            _codeUntil != null && _codeUntil!.isAfter(DateTime.now())
                ? 'يوجد رمز ساري لهذه المحطة حتى ${clock(_codeUntil)}. يصل الرمز لحساب الموقع فقط، وليس للسائق.'
                : 'أرسل رمزًا للمستلم (يصل لحساب الموقع، وليس للسائق)، ثم اكتب الرمز الذي يعطيك إياه.',
            style: t.textTheme.bodySmall,
          ),
          const SizedBox(height: 8),
          OutlinedButton.icon(onPressed: _busy ? null : _sendCode, icon: const Icon(Icons.sms_outlined), label: Text(_codeUntil == null ? 'إرسال رمز للمستلم' : 'إرسال رمز جديد')),
          const SizedBox(height: 10),
          TextField(
            controller: _code,
            enabled: !locked,
            decoration: InputDecoration(labelText: 'رمز التسليم (6 أرقام)', helperText: _wrong > 0 && !locked ? 'المحاولات المتبقية: ${maxCodeAttempts - _wrong} من $maxCodeAttempts' : null),
            keyboardType: TextInputType.number,
            textDirection: TextDirection.ltr,
            maxLength: 6,
          ),
          if (locked) warnBox('استُنفدت محاولات هذا الرمز. أرسل رمزًا جديدًا أو استخدم التوقيع.'),
        ],
        const SizedBox(height: 8),
        FilledButton.icon(
          onPressed: _busy || (_method == 'Code' && locked) ? null : _submit,
          icon: const Icon(Icons.verified_outlined),
          label: Text(_busy ? 'جارٍ الإرسال…' : 'تأكيد الاستلام'),
        ),
      ]),
    );
  }
}

/// Finger signature on a white pad, exported as a PNG (what `POST /recipient` stores as the «signature» attachment).
class SignaturePad extends StatefulWidget {
  const SignaturePad({super.key, this.onChanged, this.onDrawing, this.height = 200});
  final ValueChanged<bool>? onChanged;
  /// True while a finger is on the pad (the screen stops scrolling meanwhile).
  final ValueChanged<bool>? onDrawing;
  final double height;
  @override
  State<SignaturePad> createState() => SignaturePadState();
}

class SignaturePadState extends State<SignaturePad> {
  final _strokes = <List<Offset>>[];
  Size _size = Size.zero;

  bool get isEmpty => _strokes.every((s) => s.length < 2);

  void clear() {
    setState(_strokes.clear);
    widget.onChanged?.call(false);
  }

  /// The signature as PNG bytes (strokes in black on white), or null when nothing was drawn.
  Future<Uint8List?> toPng() async {
    if (isEmpty || _size.isEmpty) return null;
    const scale = 1.5;
    final rec = ui.PictureRecorder();
    final c = Canvas(rec)..scale(scale);
    c.drawRect(Offset.zero & _size, Paint()..color = Colors.white);
    _SignaturePainter(_strokes, Colors.black).paint(c, _size);
    final img = await rec.endRecording().toImage((_size.width * scale).ceil(), (_size.height * scale).ceil());
    final data = await img.toByteData(format: ui.ImageByteFormat.png);
    img.dispose();
    return data?.buffer.asUint8List();
  }

  void _add(Offset p, {bool start = false}) {
    final inside = Offset(p.dx.clamp(0, _size.width), p.dy.clamp(0, _size.height));
    setState(() => start ? _strokes.add([inside]) : _strokes.last.add(inside));
    if (!start && _strokes.last.length == 2) widget.onChanged?.call(true);
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      height: widget.height,
      decoration: BoxDecoration(color: Colors.white, border: Border.all(color: Brand.brand.withValues(alpha: .5), width: 1.5), borderRadius: BorderRadius.circular(10)),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(9),
        child: LayoutBuilder(builder: (context, box) {
          _size = Size(box.maxWidth, box.maxHeight);
          // raw pointer events: the stroke follows the finger in every direction (no drag gesture to lose to the page's scrolling,
          // which the screen also stops while the recipient signs)
          return Listener(
            behavior: HitTestBehavior.opaque,
            onPointerDown: (e) { widget.onDrawing?.call(true); _add(e.localPosition, start: true); },
            onPointerMove: (e) { if (_strokes.isNotEmpty) _add(e.localPosition); },
            onPointerUp: (_) => widget.onDrawing?.call(false),
            onPointerCancel: (_) => widget.onDrawing?.call(false),
            child: CustomPaint(
              painter: _SignaturePainter(_strokes, Colors.black),
              size: Size.infinite,
              child: isEmpty ? const Center(child: Text('وقّع هنا', style: TextStyle(color: Colors.black26, fontSize: 22))) : null,
            ),
          );
        }),
      ),
    );
  }
}

class _SignaturePainter extends CustomPainter {
  _SignaturePainter(this.strokes, this.color);
  final List<List<Offset>> strokes;
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..strokeWidth = 3
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke;
    for (final s in strokes) {
      if (s.length < 2) continue;
      final path = Path()..moveTo(s.first.dx, s.first.dy);
      for (final o in s.skip(1)) {
        path.lineTo(o.dx, o.dy);
      }
      canvas.drawPath(path, p);
    }
  }

  @override
  bool shouldRepaint(_SignaturePainter old) => true;
}
