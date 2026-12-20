// The redesigned driver app: three tabs, «رحلتك الآن» with one next action per trip status, one trip card, Arabic dates in Saudi time.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fuelup_driver/api.dart';
import 'package:fuelup_driver/fill/outbox.dart';
import 'package:fuelup_driver/format.dart';
import 'package:fuelup_driver/ops/ops_outbox.dart';
import 'package:fuelup_driver/ops/trip_ops.dart';
import 'package:fuelup_driver/screens/home.dart';
import 'package:fuelup_driver/theme.dart';
import 'package:fuelup_driver/trip_actions.dart';
import 'package:fuelup_driver/trip_flow.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

Map<String, dynamic> trip(String id, String status, {String? createdAt, bool stationArrived = false, List handovers = const []}) => {
      'trip': {
        'id': id, 'no': 'FU-2612-$id', 'status': status, 'qtyRequested': 10000, 'product': 'ديزل', 'createdAt': createdAt ?? '2026-12-20T06:00:00Z',
        'stationArrivedAt': stationArrived ? '2026-12-20T07:00:00Z' : null, 'handovers': handovers,
        'snapshot': {'customerName': 'عميل $id', 'site': 'الدمام – المدينة الصناعية الثانية، بوابة 3', 'stationName': 'أرامكو رأس تنورة', 'plate': 'ت ج ر 2026', 'stationLat': 26.64, 'stationLng': 50.16},
      },
      'reconciliation': {'loaded': null, 'delivered': null},
      'statusLabel': const {'WaitingLoad': 'بانتظار التحميل', 'Loaded': 'تم التحميل', 'EnRoute': 'في الطريق', 'Arrived': 'وصل', 'Unloading': 'جارٍ التفريغ', 'AwaitingApproval': 'بانتظار الاعتماد', 'Approved': 'معتمدة'}[status] ?? status,
      'orderNo': 'SO-2612-0003', 'customerRef': 'PO-LV2BYIE',
    };

TripView tv(String status, {bool stationArrived = false, List handovers = const []}) => TripView(trip('1', status, stationArrived: stationArrived, handovers: handovers));

TripOps ops(String status, {bool driver = true, List stops = const [], List gates = const []}) => TripOps({
      'view': trip('1', status), 'can': {'driver': driver}, 'gates': gates, 'stops': stops, 'stages': [], 'handovers': [], 'contract': null,
    });

TripFlow flow(String status, {ReportState report = const ReportState(), TripOps? o, bool started = true, bool stationArrived = false, List handovers = const []}) =>
    TripFlow(tv(status, stationArrived: stationArrived, handovers: handovers), report: report, ops: o, driverId: 'D1', started: started, queued: const {});

void main() {
  group('dates (Saudi time, Arabic months)', () {
    test('a date is «20 ديسمبر 2026», never a plate-like string', () {
      expect(arDate(DateTime.utc(2026, 12, 20, 17, 44)), '20 ديسمبر 2026');
      expect(numDate(DateTime.utc(2026, 12, 20, 17, 44)), '20/12/2026');
      expect(arMonths, hasLength(12));
    });
    test('the day turns at midnight in Riyadh, whatever the phone zone', () {
      expect(arDate(DateTime.utc(2026, 12, 20, 21, 30)), '21 ديسمبر 2026');   // 00:30 KSA
      expect(arDate(DateTime.utc(2026, 12, 31, 21, 0)), '1 يناير 2027');
    });
    test('time with ص / م, and today / yesterday', () {
      expect(arTime(DateTime.utc(2026, 12, 20, 17, 44)), '08:44 م');
      expect(arTime(DateTime.utc(2026, 12, 20, 6, 5)), '09:05 ص');
      expect(arTime(DateTime.utc(2026, 12, 20, 9, 0)), '12:00 م');
      final now = DateTime.utc(2026, 12, 20, 12);
      expect(arDateTime(DateTime.utc(2026, 12, 20, 17, 44), now: now), 'اليوم · 08:44 م');
      expect(arDateTime(DateTime.utc(2026, 12, 19, 8, 0), now: now), 'أمس · 11:00 ص');
      expect(arDateTime(DateTime.utc(2026, 12, 1, 8, 0), now: now), '1 ديسمبر 2026 · 11:00 ص');
      expect(arDay(DateTime.utc(2026, 12, 20, 1), now: now), 'اليوم');
    });
  });

  group('the one next action per trip status', () {
    test('an assigned trip not begun: «ابدأ الرحلة» at stage 1', () {
      final f = flow('WaitingLoad', started: false);
      expect(f.next.kind, ActionKind.start);
      expect(f.next.label, 'ابدأ الرحلة');
      expect(f.step, 0);
      expect(f.inProgress, isFalse);
      expect(f.needsDriver, isTrue);
    });
    test('started: «وصلت لموقع التحميل», then the fill report at the station', () {
      expect(flow('WaitingLoad').next.kind, ActionKind.stationArrival);
      expect(flow('WaitingLoad').inProgress, isTrue);
      final at = flow('WaitingLoad', stationArrived: true);
      expect(at.step, 1);
      expect(at.next.kind, ActionKind.fill);
      expect(at.next.label, 'ابدأ توثيق التعبئة');
      final filling = flow('WaitingLoad', report: const ReportState(exists: true, status: 'Draft', stagesDone: 1));
      expect(filling.step, 2);
      expect(filling.next.label, 'أكمل توثيق التعبئة');
    });
    test('no station arrival when the server says it is not possible (already recorded at the gate)', () {
      final o = ops('WaitingLoad', gates: [{'key': 'loading', 'arrived': '2026-12-20T07:00:00Z'}]);
      final f = flow('WaitingLoad', o: o);
      expect(f.stationArrived, isTrue);
      expect(f.next.kind, ActionKind.fill);
    });
    test('loaded / on the road: «وصلت للعميل»; at the customer: unloading; then the report', () {
      for (final s in ['Loaded', 'EnRoute']) {
        expect(flow(s).step, 3);
        expect(flow(s).next.label, 'وصلت للعميل');
      }
      expect(flow('Arrived').step, 4);
      expect(flow('Arrived').next.label, 'ابدأ التفريغ والتسليم');
      expect(flow('Unloading').step, 5);
      expect(flow('Unloading').next.kind, ActionKind.fill);
      final toSend = flow('AwaitingApproval', report: const ReportState(exists: true, status: 'Draft', stagesDone: 4));
      expect(toSend.next.label, 'أرسل تقرير التعبئة');
      expect(toSend.needsDriver, isTrue);
    });
    test('delivered: recipient confirmation, then nothing left (waiting for the office)', () {
      final o = ops('AwaitingApproval', stops: [{'seq': 1, 'unloadStartAt': '2026-12-20T09:00:00Z', 'departedAt': '2026-12-20T10:00:00Z', 'recipient': null}]);
      final r = flow('AwaitingApproval', o: o, report: const ReportState(exists: true, status: 'Submitted', stagesDone: 4));
      expect(r.step, 6);
      expect(r.next.kind, ActionKind.recipient);
      expect(r.next.label, 'تأكيد الاستلام');
      final done = flow('AwaitingApproval', report: const ReportState(exists: true, status: 'Submitted', stagesDone: 4));
      expect(done.step, 7);
      expect(done.next.kind, ActionKind.none);
      expect(done.needsDriver, isFalse);
      expect(flow('Approved').next.label, 'تم اعتماد الرحلة');
    });
    test('the supervisor\'s requests come first; another driver\'s trip has no action', () {
      final retake = flow('Approved', report: const ReportState(exists: true, status: 'Approved', stagesDone: 4, retakes: [{'kind': 'meter-after', 'note': 'غير واضحة'}]));
      expect(retake.next.label, 'إعادة التصوير المطلوبة');
      expect(retake.next.warn, isTrue);
      expect(retake.needsDriver, isTrue);
      expect(flow('WaitingLoad', report: const ReportState(exists: true, status: 'Returned', stagesDone: 4)).next.label, 'عدّل التقرير وأعد إرساله');
      final ack = flow('EnRoute', handovers: [{'kind': 'Stage', 'toDriverId': 'D1', 'ack': 'Pending'}]);
      expect(ack.next.kind, ActionKind.stageAck);
      expect(flow('Loaded', o: ops('Loaded', driver: false)).next.kind, ActionKind.none);
      expect(flow('Cancelled').step, -1);
      expect(flow('Cancelled').needsDriver, isFalse);
    });
    test('buckets: the trip on the truck is «رحلتك الآن», assigned ones are next, delivered ones are finished', () {
      final trips = [TripView(trip('1', 'WaitingLoad', createdAt: '2026-12-20T05:00:00Z')), TripView(trip('2', 'EnRoute')), TripView(trip('3', 'Approved')), TripView(trip('4', 'WaitingLoad', createdAt: '2026-12-20T08:00:00Z'))];
      final b = TripBuckets(trips, (t) => TripFlow(t, driverId: 'D1', queued: const {}));
      expect(b.current?.t.id, '2');
      expect(b.next, isNull);
      expect(b.upcoming.map((f) => f.t.id), ['1', '4']);
      expect(b.done.map((f) => f.t.id), ['3']);
      final idle = TripBuckets([trips[0], trips[2], trips[3]], (t) => TripFlow(t, driverId: 'D1', queued: const {}));
      expect(idle.current, isNull);
      expect(idle.next?.t.id, '1');   // the oldest assigned trip
    });
    test('maps: the station by its coordinates before loading, the customer\'s site after', () {
      expect(mapsDestination(flow('WaitingLoad'))!.$2.toString(), contains('destination=26.64,50.16'));
      expect(mapsDestination(flow('EnRoute'))!.$1, 'الطريق إلى العميل');
      expect(mapsDestination(flow('Approved')), isNull);
    });
  });

  group('home', () {
    late List<Map<String, dynamic>> trips;
    final requests = <String>[];

    http.Client client() => MockClient((r) async {
          requests.add('${r.method} ${r.url.path}');
          Object? res = switch ('${r.method} ${r.url.path}') {
            'POST /api/auth/refresh' => {'accessToken': 'a', 'refreshToken': 'r'},
            'GET /api/me' => {'displayName': 'سائق تجريبي — فيول آب', 'username': 'fuelup_driver_demo', 'driverId': 'D1', 'vehicles': [{'id': 'V1', 'plate': 'ت ج ر 2026', 'make': 'مرسيدس', 'capacity': 32000, 'status': 'Active'}]},
            'GET /api/trips' => {'items': trips, 'total': trips.length},
            'GET /api/notifications' => [{'text': 'أُسندت إليك رحلة', 'at': '2026-12-20T17:44:00Z', 'readAt': null}],
            'GET /api/fill-reports/mine' => [],
            final p when p.startsWith('GET /api/trips/') && p.endsWith('/detail') => {'view': trips.first, 'can': {'driver': true}, 'gates': [], 'stops': [], 'stages': [], 'handovers': []},
            _ => {'ok': true},
          };
          return http.Response(jsonEncode(res), 200, headers: {'content-type': 'application/json; charset=utf-8'});
        });

    Future<void> boot(WidgetTester tester) async {
      tester.view.physicalSize = const Size(390, 1400);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), locale: const Locale('ar'), home: const Directionality(textDirection: TextDirection.rtl, child: HomeScreen())));
      await tester.pumpAndSettle();
    }

    setUp(() async {
      FlutterSecureStorage.setMockInitialValues({'refresh': 'r'});
      OpsOutbox.autoSync = false;
      FillOutbox.autoSync = false;
      DeviceStore.memoryOnly = true;
      DeviceStore.resetMemory();
      await OpsOutbox.instance.clear();
      await FillOutbox.instance.clear();
      await StartedTrips.clear();
      await Api.instance.restore();
      requests.clear();
    });

    testWidgets('three tabs; the trip on the road with ONE big button; order and PO only in the details', (tester) async {
      trips = [trip('2', 'EnRoute'), trip('1', 'WaitingLoad'), trip('3', 'Approved')];
      await http.runWithClient(() async {
        await boot(tester);
        for (final t in ['الرئيسية', 'رحلاتي', 'حسابي']) {
          expect(find.descendant(of: find.byType(NavigationBar), matching: find.text(t)), findsOneWidget);
        }
        expect(find.byType(NavigationDestination), findsNWidgets(3));
        expect(find.text('تقرير التعبئة'), findsNothing);
        expect(find.text('رحلتك الآن'), findsOneWidget);
        expect(find.text('عميل 2'), findsOneWidget);
        expect(find.widgetWithText(FilledButton, 'وصلت للعميل'), findsOneWidget);
        expect(find.textContaining('SO-2612-0003'), findsNothing);
        expect(find.textContaining('المرحلة 4 من 7'), findsOneWidget);
        expect(find.text('سائق تجريبي — فيول آب'), findsOneWidget);

        await tester.tap(find.text('رحلاتي'));
        await tester.pumpAndSettle();
        expect(find.text('القادمة (2)'), findsOneWidget);
        expect(find.text('عميل 1'), findsOneWidget);
        expect(find.text('عميل 3'), findsNothing);
        await tester.tap(find.text('المكتملة (1)'));
        await tester.pumpAndSettle();
        expect(find.text('عميل 3'), findsOneWidget);
        expect(find.text('عميل 1'), findsNothing);

        await tester.tap(find.text('حسابي'));
        await tester.pumpAndSettle();
        expect(find.text('مركباتي'), findsOneWidget);
        expect(find.text('ت ج ر 2026'), findsOneWidget);
        expect(find.text('تسجيل الخروج'), findsOneWidget);
        expect(find.text('متصل بالخادم'), findsOneWidget);
      }, client);
    });

    testWidgets('no trip in hand: friendly empty state, the next trip with «ابدأ الرحلة», then «وصلت لموقع التحميل»', (tester) async {
      trips = [trip('1', 'WaitingLoad')];
      await http.runWithClient(() async {
        await boot(tester);
        expect(find.text('لا توجد رحلة جارية'), findsOneWidget);
        expect(find.text('رحلتك التالية'), findsOneWidget);
        await tester.tap(find.widgetWithText(FilledButton, 'ابدأ الرحلة'));
        await tester.pumpAndSettle();
        expect(find.text('رحلتك الآن'), findsOneWidget);
        expect(find.widgetWithText(FilledButton, 'وصلت لموقع التحميل'), findsOneWidget);
        await tester.tap(find.widgetWithText(FilledButton, 'وصلت لموقع التحميل'));
        await tester.pumpAndSettle();
        expect(requests, contains('POST /api/trips/1/station-arrival'));
        expect(find.textContaining('سُجّل الوصول لموقع التحميل'), findsOneWidget);
      }, client);
    });

    testWidgets('no trips at all', (tester) async {
      trips = [];
      await http.runWithClient(() async {
        await boot(tester);
        expect(find.text('لا توجد رحلة الآن'), findsOneWidget);
        expect(find.byType(FilledButton), findsNothing);
      }, client);
    });
  });
}
