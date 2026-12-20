// The 1.9 driver screens against a running FuelUp server (no mocked API): one trip in two stages run by two driver accounts —
// «وصلت لموقع التحميل» and the waiting at the loading gate, loading, the stage hand-over with seals and a photo (driver A), its confirmation
// with the received quantity (driver B), stop 1 direct to equipment scanned by QR with the recipient's signature and the departure, the
// direct-fueling screen correcting the meter and operator with a photo, stop 2 confirmed with the one-time code after a wrong try.
// Only the cameras (photo and QR) and the device key store are simulated.
//
//   cd tests && node driver-ops-flow.mjs prepare        (prints the --dart-define values)
//   cd mobile && flutter test test/live/driver_ops_test.dart --dart-define=API_URL=http://127.0.0.1:5841 <DEFINES>
//   cd tests && node driver-ops-flow.mjs verify
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fuelup_driver/api.dart' show apiBase;
import 'package:fuelup_driver/fill/outbox.dart';
import 'package:fuelup_driver/main.dart';
import 'package:fuelup_driver/ops/direct_fuel_screen.dart';
import 'package:fuelup_driver/ops/ops_outbox.dart';
import 'package:fuelup_driver/ops/ops_widgets.dart';
import 'package:fuelup_driver/ops/recipient_screen.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker_platform_interface/image_picker_platform_interface.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';

const userA = String.fromEnvironment('USER_A');
const passA = String.fromEnvironment('PASS_A');
const userB = String.fromEnvironment('USER_B');
const passB = String.fromEnvironment('PASS_B');
const tripNo = String.fromEnvironment('TRIP_NO');
const eqCode = String.fromEnvironment('EQ_CODE');
const siteRefresh = String.fromEnvironment('SITE_REFRESH');

const _jpeg = <int>[255,216,255,224,0,16,74,70,73,70,0,1,1,0,0,1,0,1,0,0,255,219,0,67,0,10,7,7,8,7,6,10,8,8,8,11,10,10,11,14,24,16,14,13,13,14,29,21,22,17,24,35,31,37,36,34,31,34,33,38,43,55,47,38,41,52,41,33,34,48,65,49,52,57,59,62,62,62,37,46,68,73,67,60,72,55,61,62,59,255,219,0,67,1,10,11,11,14,13,14,28,16,16,28,59,40,34,40,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,59,255,192,0,17,8,0,12,0,16,3,1,34,0,2,17,1,3,17,1,255,196,0,31,0,0,1,5,1,1,1,1,1,1,0,0,0,0,0,0,0,0,1,2,3,4,5,6,7,8,9,10,11,255,196,0,181,16,0,2,1,3,3,2,4,3,5,5,4,4,0,0,1,125,1,2,3,0,4,17,5,18,33,49,65,6,19,81,97,7,34,113,20,50,129,145,161,8,35,66,177,193,21,82,209,240,36,51,98,114,130,9,10,22,23,24,25,26,37,38,39,40,41,42,52,53,54,55,56,57,58,67,68,69,70,71,72,73,74,83,84,85,86,87,88,89,90,99,100,101,102,103,104,105,106,115,116,117,118,119,120,121,122,131,132,133,134,135,136,137,138,146,147,148,149,150,151,152,153,154,162,163,164,165,166,167,168,169,170,178,179,180,181,182,183,184,185,186,194,195,196,197,198,199,200,201,202,210,211,212,213,214,215,216,217,218,225,226,227,228,229,230,231,232,233,234,241,242,243,244,245,246,247,248,249,250,255,196,0,31,1,0,3,1,1,1,1,1,1,1,1,1,0,0,0,0,0,0,1,2,3,4,5,6,7,8,9,10,11,255,196,0,181,17,0,2,1,2,4,4,3,4,7,5,4,4,0,1,2,119,0,1,2,3,17,4,5,33,49,6,18,65,81,7,97,113,19,34,50,129,8,20,66,145,161,177,193,9,35,51,82,240,21,98,114,209,10,22,36,52,225,37,241,23,24,25,26,38,39,40,41,42,53,54,55,56,57,58,67,68,69,70,71,72,73,74,83,84,85,86,87,88,89,90,99,100,101,102,103,104,105,106,115,116,117,118,119,120,121,122,130,131,132,133,134,135,136,137,138,146,147,148,149,150,151,152,153,154,162,163,164,165,166,167,168,169,170,178,179,180,181,182,183,184,185,186,194,195,196,197,198,199,200,201,202,210,211,212,213,214,215,216,217,218,226,227,228,229,230,231,232,233,234,242,243,244,245,246,247,248,249,250,255,218,0,12,3,1,0,2,17,3,17,0,63,0,224,104,162,138,251,35,140,255,217];

Uint8List photoBytes(Random rnd) => Uint8List.fromList([..._jpeg.sublist(0, 2), 0xFF, 0xFE, 0, 34, ...List.generate(32, (_) => rnd.nextInt(256)), ..._jpeg.sublist(2)]);

class FakeCamera extends ImagePickerPlatform with MockPlatformInterfaceMixin {
  final _rnd = Random();
  @override
  Future<XFile?> getImageFromSource({required ImageSource source, ImagePickerOptions options = const ImagePickerOptions()}) async {
    final f = File('${Directory.systemTemp.path}/ops_photo_${DateTime.now().microsecondsSinceEpoch}.jpg');
    f.writeAsBytesSync(photoBytes(_rnd));
    return XFile(f.path);
  }
}

/// The site's contractor account reads the delivery code from its notifications (the only place it exists in clear).
Future<String> siteCode() async {
  final t = jsonDecode((await http.post(Uri.parse('$apiBase/api/auth/refresh'), headers: {'Content-Type': 'application/json'}, body: jsonEncode({'refreshToken': siteRefresh}))).body);
  final notes = jsonDecode(utf8.decode((await http.get(Uri.parse('$apiBase/api/notifications'), headers: {'Authorization': 'Bearer ${t['accessToken']}'})).bodyBytes)) as List;
  final text = notes.map((n) => n['text'] as String).firstWhere((x) => x.contains(tripNo) && x.contains('رمز تأكيد'));
  return RegExp(r':\s(\d{6})\s—').firstMatch(text)!.group(1)!;
}

void main() {
  testWidgets('driver screens of 1.9 on one trip in two stages, checked on the server', (tester) async {
    HttpOverrides.global = null;
    FlutterSecureStorage.setMockInitialValues({});
    FillOutbox.autoSync = false;
    OpsOutbox.autoSync = false;
    final rnd = Random();
    ImagePickerPlatform.instance = FakeCamera();
    OpsCamera.take = () async => photoBytes(rnd);
    EquipmentScanner.open = (_) async => 'FUELUP:EQ:$eqCode';
    tester.view.physicalSize = const Size(1080, 6000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    Future<void> settle(Finder f, {int seconds = 40}) async {
      for (var i = 0; i < seconds * 10; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
        await tester.pump(const Duration(milliseconds: 100));
        if (f.evaluate().isNotEmpty) { for (var k = 0; k < 6; k++) { await tester.pump(const Duration(milliseconds: 100)); } return; }
      }
      final shown = find.byType(RichText, skipOffstage: false).evaluate().map((e) => (e.widget as RichText).text.toPlainText()).where((x) => x.trim().isNotEmpty).join(' | ');
      fail('timed out waiting for $f. On screen: $shown');
    }

    Future<void> idle([int ms = 600]) async { for (var i = 0; i < ms ~/ 100; i++) { await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100))); await tester.pump(const Duration(milliseconds: 100)); } }
    Future<void> tapText(String t) async { await tester.ensureVisible(find.text(t).last); await tester.tap(find.text(t).last); await idle(300); }
    Future<void> type(String label, String v) async { final f = find.widgetWithText(TextField, label); await tester.ensureVisible(f.last); await tester.enterText(f.last, v); await tester.pump(); }
    Future<void> photo(String label) async { await tapText(label); await idle(400); }
    Future<void> signIn(String u, String p) async {
      await settle(find.text('تسجيل الدخول'));
      await type('اسم المستخدم', u);
      await type('كلمة المرور', p);
      await tapText('تسجيل الدخول');
    }
    Future<void> openTrip(String tab) async {
      await settle(find.text(tab));
      await tapText(tab);
      await settle(find.textContaining(tripNo));
      await tester.tap(find.textContaining(tripNo).last);
      await idle(300);
    }
    /// The older step forms sit in «التسجيل اليدوي» on the trip page (collapsed): open it when the form is not shown yet.
    Future<void> manual(String text) async {
      await idle(500);
      if (find.text(text).evaluate().isEmpty && find.text('التسجيل اليدوي').evaluate().isNotEmpty) await tapText('التسجيل اليدوي');
      await settle(find.text(text));
    }
    Future<void> back() async { tester.state<NavigatorState>(find.byType(Navigator).first).pop(); await idle(800); }

    // ── driver A: the loading gate and stage 1 ──
    await tester.pumpWidget(const FuelUpApp(signedIn: false));
    await signIn(userA, passA);
    await openTrip('رحلاتي');
    await settle(find.text('وصلت لموقع التحميل'));
    await tapText('وصلت لموقع التحميل');
    await settle(find.textContaining('سُجّل الوصول لموقع التحميل'));
    debugPrint('✔ station arrival; waiting at the gate for a minute');
    await tester.runAsync(() => Future<void>.delayed(const Duration(seconds: 62)));
    await idle(1000);
    await tapText('أوقات البوابة والانتظار');
    await settle(find.textContaining('الانتظار جارٍ: 1 دقيقة'));
    expect(find.textContaining('· التطبيق'), findsWidgets);
    expect(find.textContaining('قد تُحتسب رسوم انتظار حسب العقد'), findsWidgets);
    await back();

    await manual('تأكيد التحميل');
    await type('الكمية المحمّلة (لتر)', '6000');
    await type('رقم سند التحميل', 'OPS-DOC-1');
    await type('قراءة عداد الكيلومترات', '120500');
    await type('قراءة العداد قبل التعبئة', '50000');
    await type('قراءة العداد بعد التعبئة', '56000');
    await photo('صورة سند التحميل');
    await photo('صورة العداد قبل التعبئة');
    await photo('صورة العداد بعد التعبئة');
    await tapText('تأكيد التحميل');
    await settle(find.text('بدء الرحلة'));
    await tapText('بدء الرحلة');
    await settle(find.textContaining('سلّم الحمولة للمرحلة 2'));
    debugPrint('✔ loaded and en route');

    await tapText('التسليم بين المراحل');
    await settle(find.text('تسليم الحمولة'));
    expect(find.textContaining('مرحلتك'), findsOneWidget);
    await type('أرقام الأختام', '7781، 7782');
    await photo('صورة التسليم (الأختام والعداد)');
    await tapText('تسليم الحمولة');
    await settle(find.textContaining('سُجّل تسليم 6,000 لتر للمرحلة 2'));
    await settle(find.textContaining('لم تعد مسندة إليك'));
    debugPrint('✔ hand-over recorded by driver A');
    await back();
    await back();   // trip page → home
    await tapText('حسابي');
    await tapText('تسجيل الخروج');
    await tapText('خروج');
    await idle(1500);

    // ── driver B: receives the load, two stops ──
    await signIn(userB, passB);
    await openTrip('رحلاتي');
    await settle(find.text('استلام الحمولة من المرحلة السابقة'));
    await tapText('استلام الحمولة');
    await settle(find.text('أؤكد الاستلام والمطابقة'));
    await type('الكمية المستلمة (لتر)', '5995');
    await type('أرقام الأختام', '7781، 7782');
    await photo('صورة الاستلام');
    await tapText('أؤكد الاستلام والمطابقة');
    await settle(find.textContaining('تم تأكيد استلام 5,995 لتر'));
    debugPrint('✔ hand-over confirmed by driver B');

    await manual('تأكيد الوصول');
    await tapText('تأكيد الوصول');
    await settle(find.text('بدء التفريغ'));
    await photo('صورة الأختام');
    await tapText('بدء التفريغ');
    await settle(find.text('إرسال التسليم'));
    await type('عداد التفريغ قبل', '56000');
    await type('عداد التفريغ بعد', '58000');
    await type('الكمية حسب سند الاستلام (لتر)', '2000');
    await type('رقم سند الاستلام', 'OPS-RC-1');
    await type('المتبقي في الخزان (لتر)', '4000');
    await type('المُعاد (لتر)', '0');
    await tapText('توجد نقاط تسليم أخرى');
    await tapText('تزويد مباشر لمعدة (بدل خزان الموقع)');
    await tester.tap(find.byTooltip('مسح QR بالكاميرا'));
    await idle(300);
    expect(find.widgetWithText(TextField, eqCode), findsOneWidget);
    await type('عداد المعدة (ساعات أو كم)', '100');
    await type('اسم المشغّل (اختياري)', 'خالد');
    await photo('صورة عداد التفريغ قبل');
    await photo('صورة عداد التفريغ بعد');
    await photo('صورة سند الاستلام الموقّع');
    await tapText('إرسال التسليم');
    await settle(find.text('تأكيد المستلم'));
    debugPrint('✔ stop 1 delivered straight into the equipment');

    await tapText('تأكيد المستلم');
    await settle(find.byType(SignaturePad));
    await type('اسم المستلم', 'م. سالم');
    final pad = tester.getRect(find.byType(SignaturePad));
    final g = await tester.startGesture(pad.center - const Offset(150, 30));
    for (var i = 0; i < 15; i++) { await g.moveBy(Offset(20, i.isEven ? 12 : -12)); }
    await g.up();
    await tester.pump();
    await tapText('تأكيد الاستلام');
    await settle(find.textContaining('تم تأكيد الاستلام بتوقيع م. سالم'));

    await tapText('تزويد مباشر لمعدة');
    await settle(find.text('حفظ التزويد المباشر'));
    await type('عداد المعدة (ساعات أو كم)', '120');
    await type('اسم المشغّل (اختياري)', 'خالد بن علي');
    await photo('صورة عداد المعدة');
    await tapText('حفظ التزويد المباشر');
    await settle(find.textContaining('سُجّل التزويد المباشر للمعدة'));

    await tapText('غادرت موقع العميل');
    await settle(find.textContaining('سُجّلت المغادرة من موقع العميل'));
    debugPrint('✔ stop 1: signature, equipment corrected, departure');

    await manual('تأكيد الوصول');
    await tapText('تأكيد الوصول');
    await settle(find.text('بدء التفريغ'));
    await photo('صورة الأختام');
    await tapText('بدء التفريغ');
    await settle(find.text('إرسال التسليم'));
    await type('عداد التفريغ قبل', '58000');
    await type('عداد التفريغ بعد', '62000');
    await type('الكمية حسب سند الاستلام (لتر)', '4000');
    await type('رقم سند الاستلام', 'OPS-RC-2');
    await type('المتبقي في الخزان (لتر)', '0');
    await type('المُعاد (لتر)', '0');
    await photo('صورة عداد التفريغ قبل');
    await photo('صورة عداد التفريغ بعد');
    await photo('صورة سند الاستلام الموقّع');
    await tapText('إرسال التسليم');
    await settle(find.text('تأكيد المستلم'));

    await tapText('تأكيد المستلم');
    await settle(find.text('رمز لمرة واحدة'));
    await type('اسم المستلم', 'أبو فهد');
    await tapText('رمز لمرة واحدة');
    await tapText('إرسال رمز للمستلم');
    await settle(find.textContaining('أُرسل الرمز إلى 1 حساب للموقع'));
    final code = (await tester.runAsync(siteCode))!;
    await type('رمز التسليم (6 أرقام)', code == '000000' ? '111111' : '000000');
    await tapText('تأكيد الاستلام');
    await settle(find.textContaining('المحاولات المتبقية: 4 من 5'));
    await type('رمز التسليم (6 أرقام)', code);
    await tapText('تأكيد الاستلام');
    await settle(find.textContaining('تم تأكيد الاستلام بالرمز (أبو فهد)'));
    await tapText('غادرت موقع العميل');
    await settle(find.textContaining('سُجّلت المغادرة من موقع العميل'));
    debugPrint('✔ stop 2: one-time code, departure');

    await tapText('أوقات البوابة والانتظار');
    await settle(find.text('الانتظار عند التفريغ (المحطة 2)'));
    expect(find.textContaining('رسوم انتظار مقترحة على الرحلة'), findsWidgets);
    expect(OpsOutbox.instance.pending, 0);
  }, timeout: const Timeout(Duration(minutes: 8)), skip: userA.isEmpty);   // runs only with a live server (see tests/driver-ops-flow.mjs)
}
