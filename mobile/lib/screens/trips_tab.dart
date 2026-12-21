import 'package:flutter/material.dart';

import '../driver_data.dart';
import '../theme.dart';
import '../trip_flow.dart';
import '../widgets.dart';

/// «رحلاتي»: القادمة (the trip in hand first, then what is assigned) / المكتملة, all with the same card.
class TripsTab extends StatefulWidget {
  const TripsTab({super.key, required this.data, required this.buckets, required this.onOpen});
  final DriverData data;
  final TripBuckets buckets;
  final Future<void> Function(TripFlow) onOpen;
  @override
  State<TripsTab> createState() => _TripsTabState();
}

class _TripsTabState extends State<TripsTab> {
  bool _done = false;

  @override
  Widget build(BuildContext context) {
    final b = widget.buckets;
    final coming = [if (b.current != null) b.current!, ...b.upcoming];
    final list = _done ? b.done : coming;
    return ListView(padding: Gap.page, children: [
      SegmentedButton<bool>(
        segments: [
          ButtonSegment(value: false, label: Text('القادمة (${coming.length})'), icon: const Icon(Icons.schedule)),
          ButtonSegment(value: true, label: Text('المكتملة (${b.done.length})'), icon: const Icon(Icons.task_alt)),
        ],
        selected: {_done},
        showSelectedIcon: false,
        onSelectionChanged: (v) => setState(() => _done = v.first),
      ),
      const SizedBox(height: 14),
      if (widget.data.cached) const Banner2('تعرض آخر بيانات محفوظة على الجهاز.', color: Brand.warn, icon: Icons.cloud_off),
      if (list.isEmpty)
        EmptyState(
          icon: _done ? Icons.history : Icons.inbox_outlined,
          title: _done ? 'لا توجد رحلات مكتملة' : 'لا توجد رحلات قادمة',
          text: _done ? 'تظهر هنا الرحلات بعد التسليم.' : 'ستظهر هنا الرحلات المسندة إليك.',
        ),
      for (final f in list)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (f == b.current)
              const Padding(padding: EdgeInsets.fromLTRB(4, 0, 4, 6), child: Text('رحلتك الآن', style: TextStyle(fontWeight: FontWeight.w800, color: Brand.brand))),
            TripCard(flow: f, onTap: () => widget.onOpen(f)),
          ]),
        ),
    ]);
  }
}
