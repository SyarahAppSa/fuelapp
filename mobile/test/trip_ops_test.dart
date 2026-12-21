// Widget tests of the 1.9 driver screens (recipient, gate waiting, direct fueling, stage hand-over) against a mocked API:
// every HTTP call of the app goes to [FakeServer] (http.runWithClient), which answers like the FuelUp API and records the requests.
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fuelup_driver/api.dart';
import 'package:fuelup_driver/fill/outbox.dart';
import 'package:fuelup_driver/ops/direct_fuel_screen.dart';
import 'package:fuelup_driver/ops/ops_outbox.dart';
import 'package:fuelup_driver/ops/ops_widgets.dart';
import 'package:fuelup_driver/ops/recipient_screen.dart';
import 'package:fuelup_driver/ops/stage_screen.dart';
import 'package:fuelup_driver/ops/trip_ops.dart';
import 'package:fuelup_driver/ops/waiting_screen.dart';
import 'package:fuelup_driver/screens/trip.dart';
import 'package:fuelup_driver/theme.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const tripId = 'T1', me = 'D1';

class Req {
  Req(this.method, this.path, this.body);
  final String method, path;
  final dynamic body;
}

/// Answers like the API. [handlers] override a route ("POST /api/trips/T1/recipient") with a status and body; [offline] fails every call.
class FakeServer {
  FakeServer({required this.status, this.can = true});
  String status;
  bool can, offline = false;
  final requests = <Req>[];
  final handlers = <String, (int, Object?) Function(Req)>{};
  List<Map<String, dynamic>> gates = [], stops = [], stages = [], handovers = [], tripHandovers = [];
  Map<String, dynamic>? contract = {'waitFreeMinutes': 60, 'hasWaitingTariff': true, 'waitRatePerHour': null};
  Map<String, dynamic>? loading;

  Map<String, dynamic> get trip => {
        'id': tripId, 'no': 'FU-2612-0101', 'status': status, 'qtyRequested': 10000, 'vehicleId': 'V1', 'loading': loading,
        'snapshot': {'customerName': 'مقاولات الجبيل', 'site': 'موقع الكسارة', 'stationName': 'أرامكو رأس تنورة'}, 'handovers': tripHandovers,
      };
  Map<String, dynamic> get view => {'trip': trip, 'reconciliation': {'loaded': loading?['qty'], 'delivered': null}, 'statusLabel': 'في الطريق'};
  Map<String, dynamic> get detail => {
        'view': view, 'can': {'driver': can}, 'gates': gates, 'stops': stops, 'stages': stages, 'handovers': handovers, 'contract': contract,
      };

  http.Client client() => MockClient((r) async {
        if (offline) throw http.ClientException('no network');
        final json = (r.headers['content-type'] ?? '').contains('json');
        final body = !json ? r.bodyBytes.length : r.body.isEmpty ? null : jsonDecode(r.body);
        final q = Req(r.method, r.url.path, body);
        requests.add(q);
        final h = handlers['${r.method} ${r.url.path}'];
        if (h != null) {
          final (s, b) = h(q);
          return http.Response(jsonEncode(b), s, headers: {'content-type': 'application/json; charset=utf-8'});
        }
        Object? res = switch ('${r.method} ${r.url.path}') {
          'POST /api/auth/refresh' => {'accessToken': 'a', 'refreshToken': 'r'},
          'GET /api/trips/$tripId' => {'view': view},
          'GET /api/trips/$tripId/detail' => detail,
          'GET /api/fill-reports/mine' => [],
          _ => {'ok': true},
        };
        return http.Response(jsonEncode(res), 200, headers: {'content-type': 'application/json; charset=utf-8'});
      });

  List<Req> sent(String method, String path) => requests.where((r) => r.method == method && r.path == path).toList();
}

final driver = Me({'displayName': 'خالد', 'driverId': me, 'vehicles': []});

Future<void> boot(WidgetTester tester, FakeServer s, Widget home) async {
  tester.view.physicalSize = const Size(420, 1800);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), locale: const Locale('ar'), home: Directionality(textDirection: TextDirection.rtl, child: home)));
  await tester.pumpAndSettle();
}

/// Runs [body] with the fake API as the app's HTTP client.
Future<void> withServer(FakeServer s, Future<void> Function() body) => http.runWithClient(body, s.client);

TripOps opsOf(FakeServer s) => TripOps(s.detail);

void main() {
  setUp(() async {
    FlutterSecureStorage.setMockInitialValues({'refresh': 'r'});
    OpsOutbox.autoSync = false;
    DeviceStore.memoryOnly = true;
    DeviceStore.resetMemory();
    await OpsOutbox.instance.clear();
    await Api.instance.restore();
  });

  test('server validation errors are named in Arabic', () {
    expect(validationMessage(['Name', '\$.receivedQty']), 'تحقق من البيانات المدخلة: اسم المستلم، الكمية المستلمة.');
    expect(equipmentKey(' FUELUP:EQ:GEN-01 '), 'GEN-01');
    expect(equipmentKey('حفار 3'), 'حفار 3');
    expect(minutesText(185), '3 ساعات و5 دقائق');
    expect(minutesText(95), '1 ساعة و35 دقيقة');
    expect(clock(DateTime(2026, 12, 21, 4, 32), now: DateTime(2026, 12, 20, 9)), '21/12 الساعة 04:32');
  });

  testWidgets('trip screen: «وصلت لموقع التحميل» only for the trip\'s driver before loading, sent with the phone time', (tester) async {
    final s = FakeServer(status: 'WaitingLoad')..gates = [{'key': 'loading', 'label': 'الانتظار عند التحميل', 'arrived': null, 'free': 60}];
    await withServer(s, () async {
      await boot(tester, s, TripScreen(tripId: tripId, me: driver));
      expect(find.text('إجراءات التشغيل'), findsOneWidget);
      expect(find.widgetWithText(ListTile, 'تأكيد المستلم'), findsNothing);   // the stages list names it too
      expect(find.text('تزويد مباشر لمعدة'), findsNothing);
      await tester.tap(find.text('وصلت لموقع التحميل'));
      await tester.pumpAndSettle();
      final sent = s.sent('POST', '/api/trips/$tripId/station-arrival');
      expect(sent, hasLength(1));
      final at = DateTime.parse(sent.single.body['at'] as String);
      expect(DateTime.now().difference(at).inSeconds.abs() < 60, isTrue);
      expect(find.textContaining('سُجّل الوصول لموقع التحميل'), findsOneWidget);
    });
  });

  testWidgets('trip screen → gates screen shows the arrival just recorded', (tester) async {
    final s = FakeServer(status: 'WaitingLoad')..gates = [{'key': 'loading', 'label': 'الانتظار عند التحميل', 'arrived': null, 'free': 0}];
    s.handlers['POST /api/trips/$tripId/station-arrival'] = (r) {
      s.gates = [{'key': 'loading', 'label': 'الانتظار عند التحميل', 'arrived': r.body['at'], 'arrivedSource': 'App', 'free': 0}];
      return (200, {'ok': true});
    };
    await withServer(s, () async {
      await boot(tester, s, TripScreen(tripId: tripId, me: driver));
      await tester.tap(find.text('وصلت لموقع التحميل'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('أوقات البوابة والانتظار'));
      await tester.pumpAndSettle();
      expect(find.textContaining('الانتظار جارٍ: 0 دقيقة'), findsOneWidget);
      expect(find.text('وصلت لموقع التحميل'), findsNothing);
    });
  });

  testWidgets('trip screen: no operations panel for an account that is not the trip\'s driver', (tester) async {
    final s = FakeServer(status: 'WaitingLoad', can: false)..gates = [{'key': 'loading', 'label': 'الانتظار عند التحميل'}];
    await withServer(s, () async {
      await boot(tester, s, TripScreen(tripId: tripId, me: driver));
      expect(find.text('إجراءات التشغيل'), findsNothing);
      expect(find.text('وصلت لموقع التحميل'), findsNothing);
    });
  });

  testWidgets('trip screen after unloading: departure, recipient, direct fueling; an offline action waits on the phone and is sent later', (tester) async {
    final s = FakeServer(status: 'Unloading')
      ..loading = {'qty': 10000}
      ..stops = [{'seq': 1, 'site': 'موقع الكسارة', 'arrivedAt': '2026-12-20T08:00:00Z', 'unloadStartAt': '2026-12-20T08:40:00Z', 'departedAt': null, 'target': 'tank', 'recipient': null}]
      ..gates = [{'key': 'unloading:1', 'label': 'الانتظار عند التفريغ (المحطة 1)', 'seq': 1, 'arrived': '2026-12-20T08:00:00Z', 'arrivedSource': 'App', 'start': '2026-12-20T08:40:00Z', 'startSource': 'App', 'minutes': 40, 'free': 60}];
    await withServer(s, () async {
      await boot(tester, s, TripScreen(tripId: tripId, me: driver));
      expect(find.widgetWithText(ListTile, 'تأكيد المستلم'), findsOneWidget);
      expect(find.text('تزويد مباشر لمعدة'), findsOneWidget);
      expect(find.text('وصلت لموقع التحميل'), findsNothing);
      s.offline = true;
      await tester.tap(find.text('غادرت موقع العميل'));
      await tester.pumpAndSettle();
      expect(find.textContaining('حُفظ على الجهاز'), findsOneWidget);
      expect(find.text('1 إجراء محفوظ على الجهاز بانتظار الإرسال'), findsOneWidget);
      expect(OpsOutbox.instance.pending, 1);
      s.offline = false;
      await tester.tap(find.text('إرسال الآن'));
      await tester.pumpAndSettle();
      expect(OpsOutbox.instance.pending, 0);
      expect(s.sent('POST', '/api/trips/$tripId/site-departure').single.body['at'], isNotNull);
    });
  });

  testWidgets('a repeated call refused because the first one went through counts as sent', (tester) async {
    final s = FakeServer(status: 'Unloading')
      ..stops = [{'seq': 1, 'unloadStartAt': '2026-12-20T08:40:00Z', 'departedAt': null, 'target': 'tank', 'recipient': null}];
    await withServer(s, () async {
      s.offline = true;
      final r = await recordSiteDeparture(tripId, 1);
      expect(r.outcome, OpsOutcome.queued);
      s.offline = false;
      s.stops.first['departedAt'] = '2026-12-20T09:00:00Z';   // the server had it
      s.handlers['POST /api/trips/$tripId/site-departure'] = (_) => (400, {'error': 'سُجّلت المغادرة من هذا الموقع من قبل.'});
      await OpsOutbox.instance.sync();
      expect(OpsOutbox.instance.pending, 0);
      expect(OpsOutbox.instance.errors, isEmpty);
    });
  });

  testWidgets('recipient by code: wrong codes show the attempts left, then the lockout', (tester) async {
    final s = FakeServer(status: 'AwaitingApproval')..stops = [{'seq': 1, 'site': 'موقع الكسارة', 'received': 10000, 'recipient': null, 'codePending': false}];
    s.handlers['POST /api/trips/$tripId/recipient/code'] = (_) => (200, {'seq': 1, 'expiresAt': DateTime.now().add(const Duration(hours: 12)).toUtc().toIso8601String(), 'sentTo': 1});
    var tries = 0;
    s.handlers['POST /api/trips/$tripId/recipient'] = (_) => ++tries < 6 ? (400, {'error': 'رمز التسليم غير صحيح.'}) : (400, {'error': 'تجاوزت المحاولات المسموحة؛ أرسل رمزًا جديدًا.'});
    await withServer(s, () async {
      await boot(tester, s, RecipientScreen(ops: opsOf(s)));
      await tester.enterText(find.widgetWithText(TextField, 'اسم المستلم'), 'م. سالم');
      await tester.tap(find.text('رمز لمرة واحدة'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('إرسال رمز للمستلم'));
      await tester.pumpAndSettle();
      expect(find.textContaining('أُرسل الرمز إلى 1 حساب للموقع'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextField, 'رمز التسليم (6 أرقام)'), '12345');
      await tester.tap(find.text('تأكيد الاستلام'));
      await tester.pumpAndSettle();
      expect(find.text('رمز التسليم 6 أرقام.'), findsOneWidget);
      expect(s.sent('POST', '/api/trips/$tripId/recipient'), isEmpty);
      await tester.enterText(find.widgetWithText(TextField, 'رمز التسليم (6 أرقام)'), '111111');
      await tester.tap(find.text('تأكيد الاستلام'));
      await tester.pumpAndSettle();
      expect(find.text('رمز التسليم غير صحيح. المحاولات المتبقية: 4 من 5.'), findsOneWidget);
      final body = s.sent('POST', '/api/trips/$tripId/recipient').single.body as Map;
      expect(body['method'], 'Code');
      expect(body['code'], '111111');
      expect(body['name'], 'م. سالم');
      for (var i = 0; i < 4; i++) {
        await tester.tap(find.text('تأكيد الاستلام'));
        await tester.pumpAndSettle();
      }
      expect(find.textContaining('استُنفدت المحاولات'), findsWidgets);
      expect(OpsOutbox.instance.pending, 0);   // codes are checked live, never queued
    });
  });

  testWidgets('recipient signature: drawn on the pad and sent as a PNG data URL', (tester) async {
    final s = FakeServer(status: 'AwaitingApproval')..stops = [{'seq': 1, 'site': 'موقع الكسارة', 'recipient': null}];
    s.handlers['POST /api/trips/$tripId/recipient'] = (_) => (200, {'seq': 1, 'recipientName': 'م. سالم', 'recipientMethod': 'Signature'});
    await withServer(s, () async {
      await boot(tester, s, RecipientScreen(ops: opsOf(s)));
      await tester.enterText(find.widgetWithText(TextField, 'اسم المستلم'), 'م. سالم');
      await tester.tap(find.text('تأكيد الاستلام'));
      await tester.pumpAndSettle();
      expect(find.text('اطلب من المستلم التوقيع في المربع.'), findsOneWidget);
      final pad = tester.getRect(find.byType(SignaturePad));
      final g = await tester.startGesture(pad.center - const Offset(80, 20));
      for (var i = 1; i <= 10; i++) {
        await g.moveBy(const Offset(16, 4));
      }
      await g.up();
      await tester.pump();
      await tester.tap(find.text('تأكيد الاستلام'));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 500)));
      await tester.pumpAndSettle();
      final body = s.sent('POST', '/api/trips/$tripId/recipient').single.body as Map;
      expect(body['method'], 'Signature');
      final png = base64Decode((body['signature'] as String).split(',').last);
      expect(png.sublist(0, 4), [0x89, 0x50, 0x4E, 0x47]);
      expect((body['signature'] as String).startsWith('data:image/png;base64,'), isTrue);
    });
  });

  testWidgets('waiting: gate times with their source, waiting running against the free minutes, contract charges note', (tester) async {
    final arrived = DateTime.now().subtract(const Duration(minutes: 95)).toUtc().toIso8601String();
    final s = FakeServer(status: 'WaitingLoad')
      ..gates = [{'key': 'loading', 'label': 'الانتظار عند التحميل', 'arrived': arrived, 'arrivedSource': 'App', 'start': null, 'minutes': null, 'free': 60}];
    await withServer(s, () async {
      await boot(tester, s, WaitingScreen(ops: opsOf(s)));
      expect(find.textContaining('60 دقيقة انتظار مجانية'), findsOneWidget);
      expect(find.textContaining('التطبيق'), findsWidgets);
      expect(find.textContaining('الانتظار جارٍ: 1 ساعة و35 دقيقة'), findsOneWidget);
      expect(find.textContaining('قد تُحتسب رسوم انتظار حسب العقد'), findsWidgets);
      expect(find.text('وصلت لموقع التحميل'), findsNothing);   // already recorded
    });
  });

  testWidgets('waiting: arrival recorded from the gates screen; a refusal is shown in Arabic', (tester) async {
    final s = FakeServer(status: 'WaitingLoad')..gates = [{'key': 'loading', 'label': 'الانتظار عند التحميل', 'arrived': null, 'free': 60}];
    s.handlers['POST /api/trips/$tripId/station-arrival'] = (_) => (400, {'error': 'الوقت المدخل في المستقبل.'});
    await withServer(s, () async {
      await boot(tester, s, WaitingScreen(ops: opsOf(s)));
      await tester.tap(find.text('وصلت لموقع التحميل'));
      await tester.pumpAndSettle();
      expect(find.text('الوقت المدخل في المستقبل.'), findsOneWidget);
      expect(OpsOutbox.instance.pending, 0);
    });
  });

  testWidgets('direct fueling: QR read into the code, the server\'s meter anomaly shown, then saved', (tester) async {
    final s = FakeServer(status: 'AwaitingApproval')..stops = [{'seq': 1, 'site': 'موقع الكسارة', 'received': 3000, 'target': 'tank'}];
    EquipmentScanner.open = (_) async => 'FUELUP:EQ:GEN-01';
    OpsCamera.take = () async => Uint8List.fromList([0xFF, 0xD8, 0xFF, 0xD9]);
    var n = 0;
    s.handlers['PUT /api/trips/$tripId/stops/1/equipment'] = (_) => ++n == 1
        ? (400, {'error': 'عداد المعدة «مولد الموقع 1» أقل من آخر قراءة مسجلة (1,000).'})
        : (200, {'seq': 1, 'equipment': 'مولد الموقع 1', 'equipmentMeter': 1012, 'operator': 'خالد'});
    await withServer(s, () async {
      await boot(tester, s, Builder(builder: (c) => Scaffold(body: Center(child: TextButton(onPressed: () => Navigator.push(c, MaterialPageRoute(builder: (_) => DirectFuelScreen(ops: opsOf(s)))), child: const Text('فتح'))))));
      await tester.tap(find.text('فتح'));
      await tester.pumpAndSettle();
      expect(find.text('3,000 لتر من التسليم'), findsOneWidget);
      await tester.tap(find.text('مسح رمز QR على المعدة'));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextField, 'GEN-01'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextField, 'عداد المعدة (ساعات أو كم)'), '900');
      await tester.enterText(find.widgetWithText(TextField, 'اسم المشغّل (اختياري)'), 'خالد');
      await tester.tap(find.text('صورة عداد المعدة'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('حفظ التزويد المباشر'));
      await tester.pumpAndSettle();
      expect(find.textContaining('أقل من آخر قراءة مسجلة'), findsOneWidget);
      expect(s.sent('PUT', '/api/trips/$tripId/stops/1/equipment').first.body, {'equipment': 'GEN-01', 'equipmentMeter': 900, 'operator': 'خالد'});
      expect(s.sent('POST', '/api/attachments'), hasLength(1));
      await tester.enterText(find.widgetWithText(TextField, 'عداد المعدة (ساعات أو كم)'), '1012');
      await tester.tap(find.text('حفظ التزويد المباشر'));
      await tester.pumpAndSettle();
      expect(find.text('فتح'), findsOneWidget);   // back on the previous screen
      expect(s.sent('PUT', '/api/trips/$tripId/stops/1/equipment'), hasLength(2));
    });
  });

  final stages = [
    {'id': 'S1', 'seq': 1, 'carrierName': 'ناقل أ', 'driverId': me, 'driverName': 'خالد', 'plate': 'ب ح د 1307', 'from': 'أرامكو', 'to': 'ساحة التبادل', 'statusLabel': 'جارية'},
    {'id': 'S2', 'seq': 2, 'carrierName': 'ناقل ب', 'driverId': 'D2', 'driverName': 'سالم', 'from': 'ساحة التبادل', 'to': 'موقع الكسارة', 'statusLabel': 'مخططة'},
  ];

  testWidgets('stage hand-over: the driver of stage 1 hands the load to stage 2 with quantity and seals', (tester) async {
    final s = FakeServer(status: 'EnRoute')..loading = {'qty': 10000}..stages = stages;
    s.handlers['POST /api/trips/$tripId/stages/S2/handover'] = (_) => (200, {'id': 'H1', 'fromStage': 1, 'toStage': 2, 'ack': 'Pending'});
    await withServer(s, () async {
      await boot(tester, s, TripScreen(tripId: tripId, me: driver));
      expect(find.textContaining('سلّم الحمولة للمرحلة 2 (ناقل ب)'), findsOneWidget);
      await tester.tap(find.text('التسليم بين المراحل'));
      await tester.pumpAndSettle();
      expect(find.text('ناقل أ · مرحلتك'), findsOneWidget);
      expect(find.textContaining('بعد التسليم تنتقل الرحلة لسائق المرحلة التالية'), findsOneWidget);
      await tester.tap(find.text('تسليم الحمولة'));
      await tester.pumpAndSettle();
      expect(find.text('اكتب أرقام الأختام كما هي على المخارج.'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextField, 'أرقام الأختام'), '5521، 5522');
      await tester.tap(find.text('تسليم الحمولة'));
      await tester.pumpAndSettle();
      final body = s.sent('POST', '/api/trips/$tripId/stages/S2/handover').single.body as Map;
      expect(body['qty'], 10000);
      expect(body['note'], 'الأختام: 5521، 5522 (سليمة)');
      expect(body['at'], isNotNull);
      expect(find.textContaining('سُجّل تسليم 10,000 لتر للمرحلة 2'), findsOneWidget);
    });
  });

  testWidgets('stage hand-over: the receiving driver confirms with the received quantity, or disputes with a reason', (tester) async {
    final h = {'id': 'H1', 'tripId': tripId, 'kind': 'Stage', 'toDriverId': me, 'ack': 'Pending', 'qty': 10000, 'fromStageId': 'S1', 'holder': 'ناقل ب', 'note': 'الأختام: 5521 (سليمة)', 'at': '2026-12-20T10:00:00Z'};
    final s = FakeServer(status: 'EnRoute')..loading = {'qty': 10000}..stages = stages..tripHandovers = [h];
    await withServer(s, () async {
      await boot(tester, s, TripScreen(tripId: tripId, me: Me({'displayName': 'سالم', 'driverId': me, 'vehicles': []})));
      expect(find.text('استلام الحمولة من المرحلة السابقة'), findsOneWidget);
      await tester.tap(find.text('استلام الحمولة'));
      await tester.pumpAndSettle();
      expect(find.text('استلام الحمولة من المرحلة 1'), findsOneWidget);
      expect(find.text('الأختام: 5521 (سليمة)'), findsOneWidget);
      await tester.tap(find.text('الكمية أو الأختام غير مطابقة'));
      await tester.pumpAndSettle();
      expect(find.text('اكتب سبب عدم المطابقة (الكمية أو الأختام).'), findsOneWidget);
      expect(s.sent('POST', '/api/trips/$tripId/handovers/H1/ack'), isEmpty);
      s.handlers['POST /api/trips/$tripId/handovers/H1/ack'] = (_) => (400, {'error': 'تم الرد على هذا التسليم مسبقًا.'});
      await tester.enterText(find.widgetWithText(TextField, 'ملاحظة'), 'نقص 40 لترًا عن المسلّم');
      await tester.tap(find.text('الكمية أو الأختام غير مطابقة'));
      await tester.pumpAndSettle();
      expect((s.sent('POST', '/api/trips/$tripId/handovers/H1/ack').single.body as Map)['confirmed'], false);
      expect(find.text('تم الرد على هذا التسليم مسبقًا.'), findsOneWidget);   // the server's refusal, as is
    });
  });

  testWidgets('stage hand-over: confirmation body', (tester) async {
    final h = {'id': 'H1', 'tripId': tripId, 'kind': 'Stage', 'toDriverId': me, 'ack': 'Pending', 'qty': 10000, 'fromStageId': 'S1'};
    final s = FakeServer(status: 'EnRoute')..stages = stages;
    s.handlers['POST /api/trips/$tripId/handovers/H1/ack'] = (_) => (200, {'id': 'H1', 'ack': 'Confirmed', 'receivedQty': 9995});
    await withServer(s, () async {
      await boot(tester, s, Builder(builder: (c) => TextButton(onPressed: () => Navigator.push(c, MaterialPageRoute(builder: (_) => StageScreen(ops: opsOf(s), me: driver, pendingAck: h))), child: const Text('فتح'))));
      await tester.tap(find.text('فتح'));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextField, 'الكمية المستلمة (لتر)'), '9995');
      await tester.enterText(find.widgetWithText(TextField, 'أرقام الأختام'), '5521');
      await tester.tap(find.text('أؤكد الاستلام والمطابقة'));
      await tester.pumpAndSettle();
      expect(s.sent('POST', '/api/trips/$tripId/handovers/H1/ack').single.body, {'confirmed': true, 'receivedQty': 9995, 'note': 'الأختام: 5521 (سليمة)'});
      expect(find.text('فتح'), findsOneWidget);
    });
  });
}
