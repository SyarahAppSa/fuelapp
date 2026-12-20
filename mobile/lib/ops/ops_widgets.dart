import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../theme.dart';

/// Camera for evidence photos (equipment meter, hand-over). Replaceable in tests.
class OpsCamera {
  static Future<Uint8List?> Function() take = _take;
  static Future<Uint8List?> _take() async {
    final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1600);
    return x?.readAsBytes();
  }
}

Widget opsTitle(String s) => Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(s, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)));

Widget messageBox(String msg, {bool error = true, VoidCallback? onClose}) {
  final c = error ? Brand.crit : Brand.ok;
  return Container(
    margin: const EdgeInsets.only(bottom: 12),
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(color: c.withValues(alpha: .1), border: Border.all(color: c), borderRadius: BorderRadius.circular(10)),
    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Icon(error ? Icons.block : Icons.check_circle, color: c),
      const SizedBox(width: 8),
      Expanded(child: Text(msg, style: TextStyle(color: c, fontWeight: FontWeight.w600))),
      if (onClose != null) InkWell(onTap: onClose, child: Icon(Icons.close, size: 18, color: c)),
    ]),
  );
}

Widget warnBox(String msg, {IconData icon = Icons.warning_amber_rounded}) => Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: Brand.warn.withValues(alpha: .1), border: Border.all(color: Brand.warn), borderRadius: BorderRadius.circular(10)),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(icon, color: Brand.warn),
        const SizedBox(width: 8),
        Expanded(child: Text(msg, style: const TextStyle(color: Brand.warn, fontWeight: FontWeight.w600))),
      ]),
    );

/// A row «label: value» inside a card.
Widget infoRow(String label, String value, {Color? color}) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(width: 120, child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600))),
        Expanded(child: Text(value, style: TextStyle(color: color))),
      ]),
    );

/// Optional evidence photo button (kept on the phone until sent).
class PhotoButton extends StatelessWidget {
  const PhotoButton({super.key, required this.label, required this.bytes, required this.onTaken});
  final String label;
  final Uint8List? bytes;
  final ValueChanged<Uint8List> onTaken;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: OutlinedButton.icon(
          onPressed: () async {
            final b = await OpsCamera.take();
            if (b != null) onTaken(b);
          },
          icon: Icon(bytes == null ? Icons.photo_camera_outlined : Icons.check_circle, color: bytes == null ? null : Brand.ok),
          label: Text(bytes == null ? label : '$label (تم التصوير)'),
        ),
      );
}
