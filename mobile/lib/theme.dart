import 'package:flutter/material.dart';

/// FuelUp identity — same tokens as the web dashboard (index.css).
class Brand {
  static const brand = Color(0xFF1B1FA8);
  static const deep = Color(0xFF00009A);
  static const red = Color(0xFFB50D12);
  static const cyan = Color(0xFF0AA5B8);
  static const ok = Color(0xFF1D7A46);
  static const warn = Color(0xFFA45F00);
  static const crit = Color(0xFFC62828);
  static const muted = Color(0xFF5B6280);
  static const heroGradient = LinearGradient(colors: [Color(0xFF00009A), Color(0xFF2430C9), Color(0xFF0AA5B8)], begin: Alignment.topRight, end: Alignment.bottomLeft);
}

/// Spacing scale (dp): every screen uses these, so cards and gaps line up.
class Gap {
  static const xs = 4.0, s = 8.0, m = 12.0, l = 16.0, xl = 24.0;
  static const page = EdgeInsets.fromLTRB(16, 12, 16, 24);
}

ThemeData buildTheme(Brightness b) {
  final dark = b == Brightness.dark;
  final scheme = ColorScheme.fromSeed(
    seedColor: Brand.brand,
    brightness: b,
    primary: dark ? const Color(0xFF8C94FF) : Brand.brand,
    error: dark ? const Color(0xFFFF7A70) : Brand.crit,
    surface: dark ? const Color(0xFF141A3D) : Colors.white,
    onSurface: dark ? const Color(0xFFEDEFFF) : const Color(0xFF12153A),
    onSurfaceVariant: dark ? const Color(0xFFB9BEDF) : Brand.muted,
    outlineVariant: dark ? const Color(0xFF283063) : const Color(0xFFE1E4F2),
  );
  final base = ThemeData(useMaterial3: true, fontFamily: 'Tajawal', colorScheme: scheme);
  // Large, bold type: read at arm's length, in the sun.
  final text = base.textTheme.copyWith(
    titleLarge: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800, height: 1.3),
    titleMedium: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800, height: 1.3),
    titleSmall: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700, height: 1.3),
    bodyLarge: const TextStyle(fontSize: 16, height: 1.45),
    bodyMedium: const TextStyle(fontSize: 15, height: 1.45),
    bodySmall: const TextStyle(fontSize: 13, height: 1.4),
    labelLarge: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
  ).apply(bodyColor: scheme.onSurface, displayColor: scheme.onSurface, fontFamily: 'Tajawal');
  final radius = BorderRadius.circular(14);
  return base.copyWith(
    textTheme: text,
    scaffoldBackgroundColor: dark ? const Color(0xFF0B0F2A) : const Color(0xFFF3F4FA),
    appBarTheme: AppBarTheme(
      backgroundColor: dark ? const Color(0xFF141A3D) : Colors.white,
      foregroundColor: scheme.onSurface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 1,
      centerTitle: false,
      titleTextStyle: text.titleMedium?.copyWith(color: scheme.onSurface, fontFamily: 'Tajawal'),
      shape: Border(bottom: BorderSide(color: scheme.outlineVariant)),
    ),
    cardTheme: CardThemeData(elevation: 0, color: scheme.surface, shape: RoundedRectangleBorder(borderRadius: radius, side: BorderSide(color: scheme.outlineVariant))),
    inputDecorationTheme: InputDecorationTheme(border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)), filled: true, fillColor: dark ? const Color(0xFF1A2150) : const Color(0xFFF5F6FC)),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52), textStyle: const TextStyle(fontFamily: 'Tajawal', fontSize: 17, fontWeight: FontWeight.w800), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48), textStyle: const TextStyle(fontFamily: 'Tajawal', fontSize: 15, fontWeight: FontWeight.w700), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
    ),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(minimumSize: const Size(48, 48), textStyle: const TextStyle(fontFamily: 'Tajawal', fontSize: 15, fontWeight: FontWeight.w700))),
    navigationBarTheme: NavigationBarThemeData(
      height: 68,
      backgroundColor: dark ? const Color(0xFF141A3D) : Colors.white,
      indicatorColor: scheme.primary.withValues(alpha: .14),
      surfaceTintColor: Colors.transparent,
      labelTextStyle: WidgetStateProperty.resolveWith((s) => TextStyle(fontFamily: 'Tajawal', fontSize: 14, fontWeight: s.contains(WidgetState.selected) ? FontWeight.w800 : FontWeight.w600, color: s.contains(WidgetState.selected) ? scheme.primary : scheme.onSurfaceVariant)),
      iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(size: 26, color: s.contains(WidgetState.selected) ? scheme.primary : scheme.onSurfaceVariant)),
    ),
    segmentedButtonTheme: SegmentedButtonThemeData(style: SegmentedButton.styleFrom(minimumSize: const Size(48, 48), textStyle: const TextStyle(fontFamily: 'Tajawal', fontSize: 15, fontWeight: FontWeight.w700))),
    listTileTheme: const ListTileThemeData(minVerticalPadding: 10, contentPadding: EdgeInsets.symmetric(horizontal: 16)),
    dividerTheme: DividerThemeData(color: scheme.outlineVariant, space: 1),
  );
}

/// Fill-report and approval states (kept for the report screens).
Color statusColor(String s) => switch (s) {
      'Approved' => Brand.ok,
      'UnderReview' || 'Cancelled' => Brand.crit,
      'AwaitingApproval' => Brand.warn,
      _ => Brand.brand,
    };

/// One color per trip status, the same on every card and page.
Color tripStatusColor(String s) => switch (s) {
      'WaitingLoad' => const Color(0xFF3F4AB8),
      'Loaded' || 'EnRoute' => const Color(0xFF00707F),
      'Arrived' || 'Unloading' => const Color(0xFF6B3FB5),
      'AwaitingApproval' => Brand.warn,
      'UnderReview' => Brand.crit,
      'Approved' => Brand.ok,
      'Cancelled' => Brand.muted,
      _ => Brand.brand,
    };
