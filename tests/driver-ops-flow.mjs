// The driver app's 1.9 screens against the real server, in two halves around the Flutter test (mobile/test/live/driver_ops_test.dart):
//   node driver-ops-flow.mjs prepare  → office side: a site with a waiting tariff (0 free minutes) and a contractor account, equipment in the
//                                        register (QR FUELUP:EQ:<code>), two driver accounts (ours, and carrier B's), a trip in two stages
//   flutter test test/live/driver_ops_test.dart <DEFINES printed by prepare>
//                                     → driver A: «وصلت لموقع التحميل», loading, stage hand-over with seals and a photo;
//                                       driver B: confirms the hand-over (received quantity), stop 1 direct to the equipment (QR) with the
//                                       recipient's signature and the departure, stop 2 to the tank with the one-time code (one wrong try first)
//   node driver-ops-flow.mjs verify   → the trip page as the office sees it
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5841 node tests/driver-ops-flow.mjs prepare
import { writeFileSync, readFileSync } from 'node:fs';
import { call, token, login } from './fuauth.mjs';

const STATE = process.env.DRIVER_OPS_STATE || new URL('./.driver-ops-flow.json', import.meta.url).pathname;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1 } };
const mode = process.argv[2];
const admin = await token('admin');
const P = (p, b) => call(admin, 'POST', p, b ?? {});
const PUT = (p, b) => call(admin, 'PUT', p, b ?? {});
const G = (p) => call(admin, 'GET', p);

if (mode === 'prepare') {
  const tag = Date.now().toString(36).slice(-5);
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const site = (await P('/api/master/customers', { name: `موقع اختبار التطبيق ${tag}`, project: 'مشروع الاختبار', site: `ساحة الموقع ${tag}`, recipient: 'م. سالم' })).j;
  const ct = await P('/api/contracts', { customerId: site.id, title: `عقد انتظار ${tag}`, from: today, to: null, paymentDays: 30, status: 'Active', supportTerms: null, notes: null, waitFreeMinutes: 0, waitRatePerHour: 120 });
  const PW = `Driver-Ops-Flow-${tag}9x`;
  const kUser = `site.${tag}`;
  await P('/api/users', { username: kUser, displayName: 'حساب الموقع', password: PW, role: 'Contractor', siteIds: [site.id] });
  const k = await login(kUser, PW);
  const code = `EQ${tag}`.toUpperCase();
  const eq = await P('/api/equipment', { code, name: `مولد اختبار ${tag}`, type: 'مولد', customerId: site.id, meterType: 'Hours', operator: 'خالد' });

  // driver A (company fleet): truck with a meter (approved baseline 50,000)
  const meter = (await P('/api/master/meters', { serial: `OPS-${tag}`, kind: 'اختبار التطبيق' })).j;
  const vehicle = (await P('/api/master/vehicles', { plate: `ت ش غ ${tag.slice(0, 4)}`, capacity: 20000, meterId: meter.id })).j;
  const drvA = (await P('/api/master/drivers', { name: 'سائق المرحلة الأولى', type: 'SmallTruck' })).j;
  const userA = `opsa.${tag}`, passA = `Ops-Stage-One-${tag}9`;
  await P('/api/users', { username: userA, displayName: 'سائق المرحلة الأولى', password: passA, role: 'Driver', driverId: drvA.id });
  await P(`/api/assignments/vehicles/${vehicle.id}`, { driverId: drvA.id });
  const base = await P(`/api/meters/${meter.id}/baseline`, { reading: 50000 });

  // carrier B and its driver (stage 2)
  const crB = (await P('/api/carriers', { name: `ناقل المرحلة الثانية ${tag}`, crNo: '2059' + tag, approved: true, paymentDays: 30, services: ['نقل وقود'] })).j;
  const drvB = (await P('/api/master/drivers', { name: 'سائق المرحلة الثانية', type: 'SmallTruck', carrierId: crB.id })).j;
  await PUT(`/api/carriers/${crB.id}/fleet`, { vehicleIds: [], driverIds: [drvB.id] });
  const userB = `opsb.${tag}`, passB = `Ops-Stage-Two-${tag}9`;
  await P('/api/users', { username: userB, displayName: 'سائق المرحلة الثانية', password: passB, role: 'Driver', driverId: drvB.id });

  const station = (await G('/api/master/stations')).j[0];
  const trip = (await P('/api/trips', { customerId: site.id, stationId: station.id, driverId: drvA.id, vehicleId: vehicle.id, sourceRef: `OPS-${tag}`, product: 'ديزل', qtyRequested: 6000 })).j.trip;
  const stage = await P(`/api/trips/${trip?.id}/stages`, { carrierId: crB.id, driverId: drvB.id, from: 'ساحة التبادل', to: site.site, cost: 300, note: 'المرحلة الأخيرة' });
  ok(site?.id && ct.s === 200 && k.refresh && eq.s === 200 && base.s === 204 && trip?.no && stage.s === 200,
    `prepared: site «${site?.name}» (contract ${ct.j?.no}: 0 free minutes, 120 SAR/h), contractor ${kUser}, equipment ${code}, drivers ${userA} / ${userB}, trip ${trip?.no} in 2 stages`);
  writeFileSync(STATE, JSON.stringify({ tag, tripId: trip.id, tripNo: trip.no, equipment: eq.j?.name, code, siteId: site.id, meterId: meter.id }));
  console.log(`DEFINES --dart-define=USER_A=${userA} --dart-define=PASS_A=${passA} --dart-define=USER_B=${userB} --dart-define=PASS_B=${passB} --dart-define=TRIP_NO=${trip.no} --dart-define=EQ_CODE=${code} --dart-define=SITE_REFRESH=${k.refresh}`);
}

if (mode === 'verify') {
  const st = JSON.parse(readFileSync(STATE, 'utf8'));
  const d = (await G(`/api/trips/${st.tripId}/detail`)).j;
  const t = d.view.trip;
  ok(['AwaitingApproval', 'UnderReview'].includes(t.status), `trip ${t.no} delivered from the app → ${d.view.statusLabel}`);
  const lg = d.gates.find(g => g.key === 'loading');
  ok(lg?.arrived && lg.arrivedSource === 'App' && lg.minutes >= 1, `loading gate: arrival from the app (source ${lg?.arrivedSource}), waited ${lg?.minutes} min before loading`);
  const wc = d.charges.find(c => c.kind === 'Waiting' && c.gate === 'loading');
  ok(wc && wc.source === 'auto' && wc.status === 'Pending' && wc.minutes >= 1, `automatic waiting charge proposed for the loading gate (${wc?.minutes} min, ${wc?.amount} SAR, pending approval)`);
  const [s1, s2] = d.stops;
  ok(d.stops.length === 2, 'two unloading stops');
  ok(s1?.target === 'equipment' && s1.equipment === st.equipment && s1.equipmentMeter === 120 && s1.operator === 'خالد بن علي',
    `stop 1 direct to «${s1?.equipment}» (scanned ${st.code}), meter ${s1?.equipmentMeter}, operator ${s1?.operator} (corrected from the direct-fueling screen)`);
  ok(s1?.recipient?.method === 'Signature' && s1.recipient.signatureId && s1.recipient.name === 'م. سالم', `stop 1 confirmed by the recipient's signature (${s1?.recipient?.name})`);
  ok(s2?.target === 'tank' && s2.recipient?.method === 'Code' && s2.recipient.name === 'أبو فهد', `stop 2 to the tank, confirmed with the one-time code (${s2?.recipient?.name})`);
  ok(s1?.departedAt && s1.departedSource === 'App' && s2?.departedAt && s2.departedSource === 'App', 'departure from both stops recorded from the app');
  const ho = d.handovers.find(h => h.kind === 'Stage');
  ok(ho && ho.qty === 6000 && /الأختام: 7781، 7782/.test(ho.note) && ho.by === 'سائق المرحلة الأولى' && ho.ack === 'Confirmed' && ho.receivedQty === 5995,
    `stage hand-over recorded by driver A (${ho?.qty} L, «${ho?.note}»), confirmed by driver B with ${ho?.receivedQty} L`);
  const sig = d.photos.filter(p => p.kind === 'signature').length, hph = d.photos.filter(p => p.kind === 'handover').length, eph = d.photos.filter(p => p.kind === 'equipment-meter').length;
  ok(sig === 1 && hph === 2 && eph === 1, `photos on the trip: signature ${sig}, hand-over ${hph} (one per side), equipment meter ${eph}`);
  const keys = d.timeline.map(e => e.key);
  ok(['stationArrival', 'loaded', 'recipient:1', 'siteDeparture:1', 'recipient:2', 'siteDeparture:2'].every(k => keys.includes(k)) && keys.some(k => k.startsWith('handover:')), 'trip page timeline has every step done in the app');
  const audit = d.audit.map(a => a.action);
  ok(audit.includes('رمز تسليم غير صحيح'), 'the wrong code tried in the app is in the trip audit');
  console.log(fails ? `${fails} failed` : 'all passed');
}
