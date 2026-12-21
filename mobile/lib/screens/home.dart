import 'dart:async';

import 'package:flutter/material.dart';

import '../api.dart';
import '../driver_data.dart';
import '../fill/fill_screen.dart' show SyncBar;
import '../fill/outbox.dart';
import '../format.dart';
import '../ops/ops_outbox.dart';
import '../theme.dart';
import '../trip_actions.dart';
import '../trip_flow.dart';
import '../widgets.dart';
import 'account_tab.dart';
import 'login.dart';
import 'trip.dart';
import 'trips_tab.dart';

/// The driver app: three tabs. «الرئيسية» (the trip in hand and its one next step), «رحلاتي» (coming / finished), «حسابي».
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;
  DriverData? _data;
  String? _error;
  String? _notice;
  bool _loading = true;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    FillOutbox.instance.addListener(_changed);
    OpsOutbox.instance.addListener(_changed);
    _boot();
  }

  @override
  void dispose() {
    FillOutbox.instance.removeListener(_changed);
    OpsOutbox.instance.removeListener(_changed);
    super.dispose();
  }

  void _changed() { if (mounted) setState(() {}); }

  Future<void> _boot() async {
    await Future.wait([FillOutbox.instance.load(), OpsOutbox.instance.load(), StartedTrips.load()]);
    unawaited(OpsOutbox.instance.sync());
    unawaited(FillOutbox.instance.sync());
    await _load();
  }

  Future<void> _load() async {
    if (mounted) setState(() => _loading = true);
    try {
      final d = await DriverData.load();
      if (!mounted) return;
      setState(() {
        if (d != null) _data = d;
        _error = d == null ? 'تعذر الاتصال بالخادم. تحقق من الشبكة ثم اسحب للتحديث.' : null;
      });
      // the trip in hand: its page tells what the server accepts now (gates, recipient, hand-overs)
      final cur = d?.buckets.current;
      if (cur != null && !d!.cached) {
        final ops = await fetchOps(cur.t.id);
        if (ops != null && mounted && identical(_data, d)) setState(() => d.ops[cur.t.id] = ops);
      }
    } on ApiException catch (e) {
      if (e.status == 401) return _signOut(ask: false);
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _signOut({bool ask = true}) async {
    await FillOutbox.instance.sync();
    await OpsOutbox.instance.sync();
    final waiting = FillOutbox.instance.pending + OpsOutbox.instance.pending;
    if (waiting > 0 && mounted) {
      final go = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('عناصر لم تُرسل بعد'),
          content: Text('على الجهاز $waiting عنصر بانتظار المزامنة. الخروج يحذفها.'),
          actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('بقاء')), TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('خروج وحذف'))],
        ),
      );
      if (go != true) return;
    } else if (ask && mounted) {
      final go = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('تسجيل الخروج'),
          content: const Text('هل تريد الخروج من حسابك على هذا الجهاز؟'),
          actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('إلغاء')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('خروج'))],
        ),
      );
      if (go != true) return;
    }
    await FillOutbox.instance.clear();
    await OpsOutbox.instance.clear();
    await StartedTrips.clear();
    await DriverData.forget();
    await Api.instance.logout();
    if (!mounted) return;
    Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false);
  }

  Future<void> _openTrip(TripFlow f) async {
    final d = _data;
    if (d == null) return;
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => TripScreen(tripId: f.t.id, me: d.me, mineRow: d.mine[f.t.id])));
    await _load();
  }

  Future<void> _act(TripFlow f, NextAction a) async {
    final d = _data;
    if (d == null) return;
    setState(() { _busy = true; _error = null; _notice = null; });
    final r = await runNextAction(context, f, a, me: d.me, mineRow: d.mine[f.t.id]);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _notice = r.notice;
      _error = r.error;
    });
    await _load();
  }

  Future<void> _showNotes() async {
    final notes = _data?.notes ?? const [];
    await showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (c) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: .6,
        maxChildSize: .92,
        builder: (c, scroll) => ListView(
          controller: scroll,
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
          children: [
            const Padding(padding: EdgeInsets.only(bottom: 8), child: Text('الإشعارات', style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800))),
            if (notes.isEmpty) const EmptyState(icon: Icons.notifications_none, title: 'لا توجد إشعارات'),
            for (final n in notes)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(n['readAt'] == null ? Icons.circle : Icons.circle_outlined, size: 12, color: Brand.brand),
                title: Text(n['text'] as String? ?? '', style: TextStyle(fontWeight: n['readAt'] == null ? FontWeight.w800 : FontWeight.w500)),
                subtitle: Text(isoTime(n['at']) == null ? '' : arDateTime(isoTime(n['at'])!)),
              ),
          ],
        ),
      ),
    );
    try {
      await Api.instance.post('/api/notifications/read-all');
    } catch (_) {}
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    final buckets = d?.buckets;
    final pending = FillOutbox.instance.pending + OpsOutbox.instance.pending;
    final body = d == null
        ? (_loading
            ? const Center(child: CircularProgressIndicator())
            : ListView(padding: Gap.page, children: [EmptyState(icon: Icons.cloud_off, title: 'لا يوجد اتصال', text: _error)]))
        : switch (_tab) {
            0 => _HomeTab(data: d, buckets: buckets!, busy: _busy, error: _error, notice: _notice, onAct: _act, onOpen: _openTrip, onDismiss: () => setState(() => _error = _notice = null), onRefresh: _load),
            1 => TripsTab(data: d, buckets: buckets!, onOpen: _openTrip),
            _ => AccountTab(data: d, onSignOut: _signOut, onNotes: _showNotes, onSync: () async {
                await FillOutbox.instance.sync();
                await OpsOutbox.instance.sync();
                await _load();
              }),
          };
    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 64,
        titleSpacing: 12,
        title: Row(children: [
          Image.asset('assets/logo_emblem.png', height: 40, fit: BoxFit.contain, semanticLabel: 'فيول آب'),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(d?.me.name.isNotEmpty == true ? d!.me.name : 'فيول آب', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
              Text(_tab == 0 ? 'تطبيق السائق' : _tab == 1 ? 'رحلاتي' : 'حسابي', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            ]),
          ),
        ]),
        actions: [
          IconButton(
            onPressed: d == null ? null : _showNotes,
            tooltip: 'الإشعارات',
            iconSize: 28,
            icon: Badge(isLabelVisible: (d?.unread ?? 0) > 0, label: Text('${d?.unread ?? 0}'), child: const Icon(Icons.notifications_outlined)),
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: RefreshIndicator(onRefresh: _load, child: body),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: [
          const NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home_rounded), label: 'الرئيسية'),
          NavigationDestination(
            icon: Badge(isLabelVisible: (buckets?.upcoming.length ?? 0) > 0, label: Text('${buckets?.upcoming.length ?? 0}'), child: const Icon(Icons.local_shipping_outlined)),
            selectedIcon: const Icon(Icons.local_shipping),
            label: 'رحلاتي',
          ),
          NavigationDestination(
            icon: Badge(isLabelVisible: pending > 0, backgroundColor: Brand.warn, label: Text('$pending'), child: const Icon(Icons.person_outline)),
            selectedIcon: const Icon(Icons.person),
            label: 'حسابي',
          ),
        ],
      ),
    );
  }
}

/// «الرئيسية»: the trip in hand with the one next action; otherwise the next assigned trip.
class _HomeTab extends StatelessWidget {
  const _HomeTab({required this.data, required this.buckets, required this.busy, required this.onAct, required this.onOpen, required this.onDismiss, required this.onRefresh, this.error, this.notice});
  final DriverData data;
  final TripBuckets buckets;
  final bool busy;
  final String? error, notice;
  final Future<void> Function(TripFlow, NextAction) onAct;
  final Future<void> Function(TripFlow) onOpen;
  final VoidCallback onDismiss;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) {
    final cur = buckets.current;
    final next = buckets.next;
    final others = buckets.upcoming.where((f) => f != next).toList();
    return ListView(padding: Gap.page, children: [
      const SyncBar(),
      if (data.cached) const Banner2('لا يوجد اتصال: تعرض آخر بيانات محفوظة على الجهاز.', color: Brand.warn, icon: Icons.cloud_off),
      if (error != null) Banner2(error!, onClose: onDismiss),
      if (notice != null) Banner2(notice!, color: Brand.ok, icon: Icons.check_circle_outline, onClose: onDismiss),
      if (cur != null) ...[
        _sectionLabel(context, 'رحلتك الآن'),
        CurrentTripCard(flow: cur, busy: busy, me: data.me, onAct: (a) => onAct(cur, a), onOpen: () => onOpen(cur), onRefresh: onRefresh),
      ] else ...[
        const SizedBox(height: 4),
        Card(
          margin: EdgeInsets.zero,
          child: Padding(
            padding: const EdgeInsets.all(8),
            child: EmptyState(
              icon: next == null ? Icons.check_circle_outline : Icons.local_shipping_outlined,
              title: next == null ? 'لا توجد رحلة الآن' : 'لا توجد رحلة جارية',
              text: next == null ? 'سيصلك إشعار عند إسناد رحلة جديدة إليك.' : 'رحلتك التالية جاهزة. ابدأها عند التوجه لمحطة التحميل.',
            ),
          ),
        ),
        if (next != null) ...[
          _sectionLabel(context, 'رحلتك التالية'),
          CurrentTripCard(flow: next, busy: busy, me: data.me, onAct: (a) => onAct(next, a), onOpen: () => onOpen(next), compact: true, onRefresh: onRefresh),
        ],
      ],
      if (others.isNotEmpty) ...[
        _sectionLabel(context, 'بعدها (${others.length})'),
        for (final f in others.take(3)) Padding(padding: const EdgeInsets.only(bottom: 10), child: TripCard(flow: f, onTap: () => onOpen(f))),
      ],
    ]);
  }

  Widget _sectionLabel(BuildContext context, String s) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 14, 4, 8),
        child: Text(s, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      );
}

/// «رحلتك الآن»: trip no., customer, from → to, quantity, the progress through the 7 stages, ONE big button, and a compact row
/// of secondary actions. [compact]: the next trip (not begun), without the stages list.
class CurrentTripCard extends StatelessWidget {
  const CurrentTripCard({super.key, required this.flow, required this.busy, required this.me, required this.onAct, required this.onOpen, this.compact = false, this.onRefresh});
  final TripFlow flow;
  final bool busy, compact;
  final Me me;
  final Future<void> Function(NextAction) onAct;
  final VoidCallback onOpen;
  /// After a secondary action: load the trip again.
  final Future<void> Function()? onRefresh;

  @override
  Widget build(BuildContext context) {
    final t = flow.t;
    final action = flow.next;
    final side = sideActions(flow, me: me, primary: action);
    final scheme = Theme.of(context).colorScheme;
    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        // header: what and where
        Container(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
          decoration: const BoxDecoration(gradient: Brand.heroGradient),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Expanded(child: Text(t.no, textDirection: TextDirection.ltr, textAlign: TextAlign.right, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 15, letterSpacing: .4))),
              const SizedBox(width: 8),
              _HeroChip(t.label),
            ]),
            const SizedBox(height: 8),
            Text(t.customer, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w800, height: 1.25)),
            const SizedBox(height: 10),
            RouteLine(from: t.station, to: t.site, oneLine: false, color: Colors.white),
            const SizedBox(height: 12),
            Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.end, spacing: 12, runSpacing: 8, children: [
              QtyText(t.qtyRequested, size: 30, color: Colors.white, label: t.product),
              if (t.plate != null) PlateBadge(t.plate!, light: true),
            ]),
            if (!compact) ...[const SizedBox(height: 14), FlowProgress(step: flow.step, light: true)],
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            PrimaryAction(action: action, busy: busy, onPressed: () => onAct(action)),
            const SizedBox(height: 12),
            Row(children: [
              if (side.isNotEmpty && side.first.icon == Icons.navigation_outlined) ...[
                Expanded(child: _SmallAction(icon: Icons.navigation_outlined, label: 'الخريطة', onTap: () => _runSide(context, side.first))),
                const SizedBox(width: 8),
              ],
              Expanded(child: _SmallAction(icon: Icons.receipt_long_outlined, label: 'التفاصيل', onTap: onOpen)),
              if (side.where((s) => s.icon != Icons.navigation_outlined).isNotEmpty) ...[
                const SizedBox(width: 8),
                Expanded(child: _SmallAction(icon: Icons.more_horiz, label: 'المزيد', onTap: () => _more(context, side.where((s) => s.icon != Icons.navigation_outlined).toList()))),
              ],
            ]),
          ]),
        ),
        if (!compact) ...[
          Divider(height: 1, color: scheme.outlineVariant),
          Theme(
            data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
            child: ExpansionTile(
              tilePadding: const EdgeInsets.symmetric(horizontal: 16),
              childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              leading: Icon(Icons.timeline, color: scheme.primary),
              initiallyExpanded: true,
              title: const Text('مراحل الرحلة', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
              children: [FlowStepper(step: flow.step)],
            ),
          ),
        ],
      ]),
    );
  }

  Future<void> _runSide(BuildContext context, SideAction a) async {
    final r = await a.run(context);
    if (!context.mounted) return;
    if (a.icon != Icons.navigation_outlined) unawaited(onRefresh?.call());
    if (r.notice != null || r.error != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(r.error ?? r.notice!), backgroundColor: r.error != null ? Brand.crit : Brand.ok));
    }
  }

  Future<void> _more(BuildContext context, List<SideAction> actions) async {
    final picked = await showModalBottomSheet<SideAction>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Padding(padding: EdgeInsets.only(bottom: 4), child: Text('إجراءات أخرى', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800))),
          for (final a in actions)
            ListTile(
              minTileHeight: 60,
              leading: Icon(a.icon, color: Brand.brand, size: 28),
              title: Text(a.label, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
              subtitle: a.subtitle == null ? null : Text(a.subtitle!),
              trailing: const Icon(Icons.chevron_left),
              onTap: () => Navigator.pop(c, a),
            ),
          const SizedBox(height: 8),
        ]),
      ),
    );
    if (picked != null && context.mounted) {
      await _runSide(context, picked);
    }
  }
}

class _HeroChip extends StatelessWidget {
  const _HeroChip(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(20)),
        child: Text(text, style: const TextStyle(color: Brand.deep, fontWeight: FontWeight.w800, fontSize: 13)),
      );
}

class _SmallAction extends StatelessWidget {
  const _SmallAction({required this.icon, required this.label, required this.onTap});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return SizedBox(
      height: 64,
      child: OutlinedButton(
        onPressed: onTap,
        style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6), side: BorderSide(color: scheme.outlineVariant, width: 1.5)),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(icon, size: 24),
          const SizedBox(height: 2),
          Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800)),
        ]),
      ),
    );
  }
}
