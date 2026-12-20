import 'package:flutter/material.dart';

import '../api.dart';
import '../driver_data.dart';
import '../fill/outbox.dart';
import '../ops/ops_outbox.dart';
import '../theme.dart';
import '../widgets.dart';

/// App version shown in «حسابي» (same as pubspec.yaml).
const appVersion = '1.1.0';

/// «حسابي»: the driver, his trucks, sync status, notifications, server and sign-out.
class AccountTab extends StatelessWidget {
  const AccountTab({super.key, required this.data, required this.onSignOut, required this.onNotes, required this.onSync});
  final DriverData data;
  final Future<void> Function({bool ask}) onSignOut;
  final Future<void> Function() onNotes;
  final Future<void> Function() onSync;

  @override
  Widget build(BuildContext context) {
    final me = data.me;
    final scheme = Theme.of(context).colorScheme;
    final fill = FillOutbox.instance, ops = OpsOutbox.instance;
    final pending = fill.pending + ops.pending;
    final online = fill.online && ops.online && !data.cached;
    final syncing = fill.syncing;
    return ListView(padding: Gap.page, children: [
      // who
      Card(
        margin: EdgeInsets.zero,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(children: [
            CircleAvatar(radius: 28, backgroundColor: scheme.primary.withValues(alpha: .12), child: Icon(Icons.person, size: 32, color: scheme.primary)),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(me.name, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)),
                if (me.username.isNotEmpty) Text(me.username, textDirection: TextDirection.ltr, style: TextStyle(color: scheme.onSurfaceVariant, fontWeight: FontWeight.w600)),
              ]),
            ),
          ]),
        ),
      ),

      const SectionTitle('مركباتي', Icons.local_shipping_outlined),
      if (me.vehicles.isEmpty)
        const Card(margin: EdgeInsets.zero, child: Padding(padding: EdgeInsets.all(16), child: Text('لا توجد مركبة مسندة إليك حاليًا. تواصل مع المشرف.')))
      else
        for (final v in me.vehicles)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Card(
              margin: EdgeInsets.zero,
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Row(children: [
                    PlateBadge(v.plate),
                    const Spacer(),
                    if (v.status != 'Active') StatusChip(v.status == 'Suspended' ? 'موقوفة' : 'خارج الخدمة', Brand.crit) else const StatusChip('في الخدمة', Brand.ok),
                  ]),
                  const SizedBox(height: 8),
                  if (v.model.isNotEmpty) KeyValue('الطراز', v.model),
                  KeyValue('السعة', '${fmt(v.capacity)} لتر'),
                  if (v.trailerPlate != null) KeyValue('المقطورة', v.trailerPlate!),
                  if (v.internalNo != null) KeyValue('الرقم الداخلي', v.internalNo!, ltr: true),
                ]),
              ),
            ),
          ),

      const SectionTitle('المزامنة', Icons.sync),
      Card(
        margin: EdgeInsets.zero,
        child: Column(children: [
          ListTile(
            leading: Icon(online ? Icons.cloud_done_outlined : Icons.cloud_off, color: online ? Brand.ok : Brand.warn, size: 28),
            title: Text(online ? 'متصل بالخادم' : 'لا يوجد اتصال', style: const TextStyle(fontWeight: FontWeight.w800)),
            subtitle: Text(pending == 0 ? 'كل ما سجّلته وصل للخادم.' : 'بانتظار الإرسال: $pending ${pending == 1 ? 'عنصر' : 'عناصر'} محفوظة على الجهاز.'),
          ),
          if (pending > 0) ...[
            if (fill.pending > 0) _line(context, 'تقرير التعبئة', '${fill.pending}'),
            if (ops.pending > 0) _line(context, 'إجراءات الرحلة', '${ops.pending}'),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 14),
              child: FilledButton.tonalIcon(onPressed: syncing ? null : onSync, icon: const Icon(Icons.cloud_upload_outlined), label: Text(syncing ? 'جارٍ الإرسال…' : 'مزامنة الآن')),
            ),
          ],
        ]),
      ),

      const SectionTitle('عام', Icons.tune),
      Card(
        margin: EdgeInsets.zero,
        child: Column(children: [
          ListTile(
            minTileHeight: 56,
            leading: Badge(isLabelVisible: data.unread > 0, label: Text('${data.unread}'), child: const Icon(Icons.notifications_outlined)),
            title: const Text('الإشعارات', style: TextStyle(fontWeight: FontWeight.w700)),
            subtitle: Text(data.unread > 0 ? '${data.unread} غير مقروءة' : 'لا جديد'),
            trailing: const Icon(Icons.chevron_left),
            onTap: onNotes,
          ),
          const Divider(indent: 16, endIndent: 16),
          const ListTile(
            minTileHeight: 56,
            leading: Icon(Icons.badge_outlined),
            title: Text('المستندات وتواريخ الانتهاء', style: TextStyle(fontWeight: FontWeight.w700)),
            subtitle: Text('يتابعها المكتب، وتصلك التنبيهات قبل انتهائها في الإشعارات.'),
          ),
          const Divider(indent: 16, endIndent: 16),
          ListTile(
            minTileHeight: 56,
            leading: const Icon(Icons.dns_outlined),
            title: const Text('الخادم', style: TextStyle(fontWeight: FontWeight.w700)),
            subtitle: Text(serverAddress.isEmpty ? 'نفس الموقع' : serverAddress, textDirection: TextDirection.ltr, textAlign: TextAlign.right),
          ),
          const Divider(indent: 16, endIndent: 16),
          const ListTile(minTileHeight: 56, leading: Icon(Icons.info_outline), title: Text('إصدار التطبيق', style: TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(appVersion)),
        ]),
      ),
      const SizedBox(height: 20),
      SizedBox(
        height: 54,
        child: OutlinedButton.icon(
          onPressed: () => onSignOut(ask: true),
          style: OutlinedButton.styleFrom(foregroundColor: Brand.crit, side: const BorderSide(color: Brand.crit)),
          icon: const Icon(Icons.logout),
          label: const Text('تسجيل الخروج'),
        ),
      ),
    ]);
  }

  Widget _line(BuildContext context, String a, String b) => Padding(
        padding: const EdgeInsets.fromLTRB(72, 0, 16, 6),
        child: Row(children: [Expanded(child: Text(a)), Text(b, style: const TextStyle(fontWeight: FontWeight.w800))]),
      );
}
