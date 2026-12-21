import 'package:flutter/material.dart';

import 'api.dart';
import 'format.dart';
import 'theme.dart';
import 'trip_flow.dart';

/// Status pill: tinted background, dark text of the same hue (readable in the sun, not only by color).
class StatusChip extends StatelessWidget {
  const StatusChip(this.text, this.color, {super.key, this.icon});
  final String text;
  final Color color;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final fg = dark ? Color.lerp(color, Colors.white, .55)! : color;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(color: color.withValues(alpha: dark ? .25 : .12), borderRadius: BorderRadius.circular(20), border: Border.all(color: color.withValues(alpha: .35))),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (icon != null) ...[Icon(icon, size: 15, color: fg), const SizedBox(width: 4)],
        Text(text, style: TextStyle(color: fg, fontSize: 13, fontWeight: FontWeight.w800, height: 1.1)),
      ]),
    );
  }
}

class TripStatusChip extends StatelessWidget {
  const TripStatusChip(this.t, {super.key});
  final TripView t;
  @override
  Widget build(BuildContext context) => StatusChip(t.label, tripStatusColor(t.status));
}

/// Saudi plate as printed: «ت ج ر 2026» in a framed box, so it is never read as a date or a note.
class PlateBadge extends StatelessWidget {
  const PlateBadge(this.plate, {super.key, this.light = false});
  final String plate;
  final bool light;
  @override
  Widget build(BuildContext context) {
    final c = light ? Colors.white : Theme.of(context).colorScheme.onSurface;
    return Semantics(
      label: 'اللوحة $plate',
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(border: Border.all(color: c.withValues(alpha: .6), width: 1.4), borderRadius: BorderRadius.circular(6)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(Icons.local_shipping_outlined, size: 15, color: c),
          const SizedBox(width: 5),
          Flexible(child: Text(plate, textDirection: TextDirection.rtl, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: c, fontWeight: FontWeight.w800, fontSize: 14, letterSpacing: .5, height: 1.1))),
        ]),
      ),
    );
  }
}

/// «من ← إلى» on one line (or two on the trip page), with icons.
class RouteLine extends StatelessWidget {
  const RouteLine({super.key, required this.from, required this.to, this.oneLine = true, this.color});
  final String from, to;
  final bool oneLine;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final c = color ?? Theme.of(context).colorScheme.onSurfaceVariant;
    final style = TextStyle(color: color ?? Theme.of(context).colorScheme.onSurface, fontSize: 15, fontWeight: FontWeight.w600);
    if (oneLine) {
      return Row(children: [
        Icon(Icons.trip_origin, size: 16, color: c),
        const SizedBox(width: 6),
        Expanded(
          child: Text.rich(
            TextSpan(children: [TextSpan(text: from.isEmpty ? '—' : from), TextSpan(text: '  ←  ', style: TextStyle(color: c, fontWeight: FontWeight.w800)), TextSpan(text: to.isEmpty ? '—' : to)]),
            style: style, maxLines: 1, overflow: TextOverflow.ellipsis,
          ),
        ),
      ]);
    }
    Widget row(IconData i, String label, String v) => Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Padding(padding: const EdgeInsets.only(top: 2), child: Icon(i, size: 20, color: c)),
          const SizedBox(width: 8),
          Expanded(child: Text.rich(TextSpan(children: [TextSpan(text: '$label  ', style: TextStyle(color: c, fontSize: 13, fontWeight: FontWeight.w600)), TextSpan(text: v.isEmpty ? '—' : v)]), style: style)),
        ]);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      row(Icons.local_gas_station_outlined, 'من', from),
      Padding(padding: const EdgeInsetsDirectional.only(start: 9), child: Container(width: 2, height: 10, color: c.withValues(alpha: .4))),
      row(Icons.place_outlined, 'إلى', to),
    ]);
  }
}

/// «10,000 لتر» with the number large.
class QtyText extends StatelessWidget {
  const QtyText(this.qty, {super.key, this.size = 22, this.color, this.label});
  final num? qty;
  final double size;
  final Color? color;
  final String? label;
  @override
  Widget build(BuildContext context) {
    final c = color ?? Theme.of(context).colorScheme.onSurface;
    return Text.rich(
      TextSpan(children: [
        if (label != null) TextSpan(text: '$label  ', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: c.withValues(alpha: .75))),
        TextSpan(text: fmt(qty), style: TextStyle(fontSize: size, fontWeight: FontWeight.w800, color: c, height: 1.1)),
        TextSpan(text: ' لتر', style: TextStyle(fontSize: size * .6, fontWeight: FontWeight.w700, color: c)),
      ]),
    );
  }
}

/// One card design for every trip in a list.
class TripCard extends StatelessWidget {
  const TripCard({super.key, required this.flow, required this.onTap});
  final TripFlow flow;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final t = flow.t;
    final scheme = Theme.of(context).colorScheme;
    final muted = TextStyle(color: scheme.onSurfaceVariant, fontSize: 13, fontWeight: FontWeight.w600);
    final attention = flow.report.retakes.isNotEmpty || flow.report.returned || flow.stageAck != null || flow.handoverAck != null;
    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      shape: attention ? RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: const BorderSide(color: Brand.warn, width: 2)) : null,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Expanded(child: Text(t.no, textDirection: TextDirection.ltr, textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16, letterSpacing: .3))),
              TripStatusChip(t),
            ]),
            const SizedBox(height: 6),
            Text(t.customer, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
            const SizedBox(height: 4),
            RouteLine(from: t.station, to: t.site),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(child: QtyText(t.qtyRequested, size: 18)),
              if (t.date != null) ...[Icon(Icons.event_outlined, size: 16, color: scheme.onSurfaceVariant), const SizedBox(width: 4), Flexible(child: Text(arDay(t.date!), style: muted, maxLines: 1, overflow: TextOverflow.ellipsis))],
              const SizedBox(width: 6),
              Icon(Icons.chevron_left, color: scheme.onSurfaceVariant),
            ]),
            if (attention) ...[
              const SizedBox(height: 8),
              Row(children: [
                const Icon(Icons.priority_high_rounded, color: Brand.warn, size: 18),
                const SizedBox(width: 4),
                Expanded(child: Text(flow.next.label, style: const TextStyle(color: Brand.warn, fontWeight: FontWeight.w800))),
              ]),
            ],
          ]),
        ),
      ),
    );
  }
}

/// Seven-segment progress bar with «المرحلة 4 من 7 · الوصول للعميل».
class FlowProgress extends StatelessWidget {
  const FlowProgress({super.key, required this.step, this.light = false});
  final int step;
  final bool light;
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final on = light ? Colors.white : scheme.primary;
    final off = light ? Colors.white.withValues(alpha: .28) : scheme.outlineVariant;
    final done = step >= flowSteps.length;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        for (var i = 0; i < flowSteps.length; i++) ...[
          if (i > 0) const SizedBox(width: 4),
          Expanded(child: Container(height: 6, decoration: BoxDecoration(borderRadius: BorderRadius.circular(3), color: i < step ? on : i == step ? (light ? const Color(0xFFFFD54F) : Brand.cyan) : off))),
        ],
      ]),
      const SizedBox(height: 6),
      Text(
        done ? 'اكتملت مراحل الرحلة' : 'المرحلة ${step + 1} من ${flowSteps.length} · ${flowSteps[step.clamp(0, flowSteps.length - 1)]}',
        style: TextStyle(color: light ? Colors.white : scheme.onSurface, fontWeight: FontWeight.w800, fontSize: 14),
      ),
    ]);
  }
}

/// The trip stages as a vertical timeline: done ✓, current highlighted, the rest muted. Optional time per stage.
class FlowStepper extends StatelessWidget {
  const FlowStepper({super.key, required this.step, this.times = const {}});
  final int step;
  /// Stage index → when it was done (KSA time is shown).
  final Map<int, DateTime> times;
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Column(children: [
      for (var i = 0; i < flowSteps.length; i++)
        IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            SizedBox(
              width: 34,
              child: Column(children: [
                Container(
                  width: 30, height: 30,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: i < step ? Brand.ok : i == step ? scheme.primary : scheme.surface,
                    border: Border.all(color: i < step ? Brand.ok : i == step ? scheme.primary : scheme.outlineVariant, width: 2),
                  ),
                  child: Icon(i < step ? Icons.check_rounded : flowIcons[i], size: 17, color: i <= step ? Colors.white : scheme.onSurfaceVariant),
                ),
                if (i < flowSteps.length - 1) Expanded(child: Container(width: 2, constraints: const BoxConstraints(minHeight: 10), color: i < step ? Brand.ok : scheme.outlineVariant)),
              ]),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(top: 4, bottom: 12),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Text(flowSteps[i], style: TextStyle(
                      fontSize: i == step ? 16 : 15,
                      fontWeight: i == step ? FontWeight.w800 : i < step ? FontWeight.w700 : FontWeight.w500,
                      color: i == step ? scheme.primary : i < step ? scheme.onSurface : scheme.onSurfaceVariant,
                    )),
                  ),
                  if (times[i] != null) Text(arDateTime(times[i]!), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant, fontWeight: FontWeight.w600))
                  else if (i == step) StatusChip('الآن', scheme.primary),
                ]),
              ),
            ),
          ]),
        ),
    ]);
  }
}

/// The one big button of a screen.
class PrimaryAction extends StatelessWidget {
  const PrimaryAction({super.key, required this.action, required this.onPressed, this.busy = false});
  final NextAction action;
  final VoidCallback? onPressed;
  final bool busy;
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    if (action.kind == ActionKind.none) {
      return Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: scheme.surfaceContainerHighest.withValues(alpha: .6), borderRadius: BorderRadius.circular(12)),
        child: Row(children: [
          Icon(action.icon, color: scheme.onSurfaceVariant),
          const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(action.label, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            if (action.hint != null) Text(action.hint!, style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13)),
          ])),
        ]),
      );
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SizedBox(
        height: 60,
        child: FilledButton.icon(
          onPressed: busy ? null : onPressed,
          style: FilledButton.styleFrom(backgroundColor: action.warn ? Brand.warn : null, textStyle: const TextStyle(fontFamily: 'Tajawal', fontSize: 19, fontWeight: FontWeight.w800)),
          icon: busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white)) : Icon(action.icon, size: 26),
          label: Text(busy ? 'جارٍ الإرسال…' : action.label),
        ),
      ),
      if (action.hint != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(action.hint!, textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13, fontWeight: FontWeight.w600))),
    ]);
  }
}

/// Section title with an icon (trip page, account).
class SectionTitle extends StatelessWidget {
  const SectionTitle(this.text, this.icon, {super.key, this.trailing});
  final String text;
  final IconData icon;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 18, 4, 8),
        child: Row(children: [
          Icon(icon, size: 20, color: Theme.of(context).colorScheme.primary),
          const SizedBox(width: 8),
          Expanded(child: Text(text, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
          if (trailing != null) trailing!,
        ]),
      );
}

/// «label  value» row inside a card.
class KeyValue extends StatelessWidget {
  const KeyValue(this.label, this.value, {super.key, this.ltr = false});
  final String label, value;
  final bool ltr;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 120, child: Text(label, style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontWeight: FontWeight.w600))),
          Expanded(child: Text(value.isEmpty ? '—' : value, textDirection: ltr ? TextDirection.ltr : null, textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w700))),
        ]),
      );
}

/// Friendly empty state.
class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.title, this.text});
  final IconData icon;
  final String title;
  final String? text;
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 28, horizontal: 16),
      child: Column(children: [
        Container(width: 76, height: 76, decoration: BoxDecoration(color: scheme.primary.withValues(alpha: .08), shape: BoxShape.circle), child: Icon(icon, size: 40, color: scheme.primary)),
        const SizedBox(height: 12),
        Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
        if (text != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(text!, textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant))),
      ]),
    );
  }
}

/// Error / notice banner.
class Banner2 extends StatelessWidget {
  const Banner2(this.text, {super.key, this.color = Brand.crit, this.icon = Icons.error_outline, this.onClose, this.action});
  final String text;
  final Color color;
  final IconData icon;
  final VoidCallback? onClose;
  final Widget? action;
  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
        decoration: BoxDecoration(color: color.withValues(alpha: .1), border: Border.all(color: color.withValues(alpha: .6)), borderRadius: BorderRadius.circular(12)),
        child: Row(children: [
          Icon(icon, color: color),
          const SizedBox(width: 8),
          Expanded(child: Text(text, style: TextStyle(color: color, fontWeight: FontWeight.w700))),
          if (action != null) action!,
          if (onClose != null) IconButton(onPressed: onClose, icon: Icon(Icons.close, color: color, size: 20), tooltip: 'إغلاق'),
        ]),
      );
}
