// «دورة التشغيل الموحّدة» (docs/OPS-CYCLE.md), part 2: «تشغيل الموقع» and «مركز معالجة التعثر».
//  • GET /api/sites/{id}/overview: tank numbers agree with the ledger (balance, actual 14-day usage, rate basis, days of cover, the time it falls under
//    the safety level), the projection against the next arrival, alerts with reason and action, shipments with the next actor, approvals, cost per unit;
//  • GET /api/disruptions: the demo scenario's delayed trip (generators' tank under its safety level before the trip's revised arrival, by how much),
//    eligible alternatives that pass the readiness check, an out-of-service truck excluded with its reason; each disruption type:
//    late before loading, late en route, truck suspended, driver on leave; stale bookings and on-time trips are not listed;
//  • POST /api/disruptions/{tripId}/resolve: reassign (trip moves to the alternative truck and driver, readiness enforced, audit on trip and order,
//    order owner and drivers notified), reschedule, accept the delay (acknowledged until something changes); validation;
//  • permissions (Sites:View, Costs:View, Ops/Assign:View, Assign:Edit) and company isolation.
// Run on a fresh database with the demo seed and the scenario (Seed__OpsScenario=true):
//   API=http://127.0.0.1:5601 node tests/ops-cycle-2.mjs
import { randomUUID } from 'node:crypto';
import { call as rawCall, token, login } from './fuauth.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1 } };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-4).toUpperCase();
const H = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const ksaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const hoursBetween = (a, b) => (new Date(b) - new Date(a)) / 3600e3;

const admin = await token('admin'), sup = await token('supervisor'), d1 = await token('driver1'), gulf = await token('gulf.admin');
const mkUser = async (u, role, levels, pw) => { await P(admin, '/api/users', { username: u, displayName: u, password: pw, role, ...(levels ? { levels } : {}) }); return (await login(u, pw)).token; };
const viewer = await mkUser(`oc2view.${tag.toLowerCase()}`, 'Custom', { Ops: 'View', Assign: 'View', Sites: 'View' }, 'OpsCycle2-Viewer-Pass');
const sitesOnly = await mkUser(`oc2site.${tag.toLowerCase()}`, 'Custom', { Sites: 'View' }, 'OpsCycle2-Sites-Pass');
const store = await mkUser(`oc2store.${tag.toLowerCase()}`, 'Storekeeper', null, 'OpsCycle2-Store-Pass');
ok(admin && sup && d1 && gulf && viewer && sitesOnly && store, 'sign in admin, supervisor, driver1, company B, a viewer (Ops/Assign/Sites: View), a Sites-only account and a storekeeper');

// ════ 0. the scenario ══════════════════════════════════════════════════════════════════════════════════════════════
const sites = (await G(admin, '/api/sites')).j;
const site = sites.find(s => s.site === 'موقع مشروع الجبيل — العرض');
ok(!!site && site.tanks.length === 2, `scenario site «${site?.site}» with ${site?.tanks.length} tanks (run with Seed__OpsScenario=true)`);
if (!site) process.exit(1);
let ov = await G(admin, `/api/sites/${site.id}/overview`);
ok(ov.s === 200 && ov.j.site.id === site.id, 'admin opens «تشغيل الموقع»');
const gen = ov.j.tanks.find(t => t.name === 'خزان المولدات'), main = ov.j.tanks.find(t => t.name === 'الخزان الرئيسي');
const order = (await G(admin, '/api/orders?size=50')).j.items.find(o => o.customerName === 'شركة الجبيل للمقاولات (عرض)');
const hub = (await G(admin, `/api/orders/${order.id}`)).j;
const trips = (await G(admin, `/api/trips?size=100`)).j.items.map(x => x.trip).filter(t => t.orderId === order.id).sort((a, b) => a.no.localeCompare(b.no));
const [trip1, trip2] = trips;
ok(trip1?.status === 'Approved' && trip2?.status === 'WaitingLoad', `order ${order.no}: trip 1 ${trip1?.no} approved, trip 2 ${trip2?.no} waiting to load`);

// ════ 1. overview numbers vs the ledger ═══════════════════════════════════════════════════════════════════════════
for (const t of [main, gen]) {
  const led = (await G(admin, `/api/sites/${site.id}/tanks/${t.id}/movements?take=1000`)).j;
  const asc = [...led.movements].reverse();
  const replay = asc.reduce((b, m) => (m.kind === 'Count' ? m.actual : b + m.qty), 0);
  const now = new Date(ov.j.now).getTime();
  let from = now - 14 * 86400e3; const first = new Date(asc[0].at).getTime(); if (first > from) from = first;
  const days = Math.max(1, (now - from) / 86400e3);
  const issued = asc.filter(m => m.kind === 'Issue' && new Date(m.at).getTime() >= from && new Date(m.at).getTime() <= now).reduce((s, m) => s - m.qty, 0);
  const actual = Math.round(issued / days);
  const rate = Math.max(t.plannedDaily, actual);
  ok(t.balance === led.tank.balance && t.balance === replay, `«${t.name}»: overview balance ${t.balance} = tank balance = ledger replay (${asc.length} movements)`);
  ok(near(t.actualDaily, actual, 1) && t.rate === rate && /الفعلي/.test(t.rateBasis), `«${t.name}»: actual 14-day usage ${t.actualDaily} = Σ issues ${issued} / ${days.toFixed(2)} days; rate ${t.rate} (planned ${t.plannedDaily}) — «${t.rateBasis}»`);
  ok(t.daysOfCover === Math.round((t.balance - t.safetyLevel) / rate * 100) / 100, `«${t.name}»: days of cover ${t.daysOfCover} = (${t.balance} − ${t.safetyLevel}) / ${rate}`);
  ok(near(hoursBetween(ov.j.now, t.belowSafetyAt), (t.balance - t.safetyLevel) / rate * 24, 0.01) && near(hoursBetween(ov.j.now, t.emptyAt), t.balance / rate * 24, 0.01),
    `«${t.name}»: under safety in ${hoursBetween(ov.j.now, t.belowSafetyAt).toFixed(2)} h, empty in ${hoursBetween(ov.j.now, t.emptyAt).toFixed(2)} h (linear at ${rate}/day)`);
  ok(t.sensor && t.sensor.diff === t.sensor.reading - t.balance && t.sensor.stale === false, `«${t.name}»: sensor ${t.sensor?.reading} (${t.sensor?.atText}) vs book ${t.balance} → ${t.sensor?.diff}`);
  ok(t.pct === Math.round(t.balance / t.capacity * 1000) / 10, `«${t.name}»: ${t.pct}% of ${t.capacity}`);
}
ok(gen.balance === 3400 && gen.safetyLevel === 2500 && gen.plannedDaily === 4800 && gen.actualDaily === 5040 && main.balance === 14290,
  `scenario numbers: generators ${gen.balance} / safety ${gen.safetyLevel}, planned ${gen.plannedDaily} vs actual ${gen.actualDaily}/day; main ${main.balance}`);

// projection vs the next arrival
const na = gen.nextArrival;
ok(na?.tripNo === trip2.no && na.late === true && new Date(gen.belowSafetyAt) < new Date(na.at), `generators' tank falls under safety ${gen.belowSafetyText} before ${na?.tripNo}'s expected arrival ${na?.atText} (${na?.basis})`);
const alert = ov.j.alerts.find(a => a.code === 'below-before-arrival' && a.tankId === gen.id);
ok(alert?.level === 'critical' && alert.title.includes(trip2.no) && alert.title.includes('قبل وصول') && alert.reason.length > 20,
  `alert: «${alert?.title}» — reason: «${alert?.reason?.slice(0, 120)}…»`);
const disAct = alert?.actions.find(x => x.kind === 'disruption'), ordAct = alert?.actions.find(x => x.kind === 'order');
ok(disAct?.tripId === trip2.id && ordAct?.prefill.customerId === site.id && ordAct.prefill.tankId === gen.id && ordAct.prefill.priority === 'Urgent' && ordAct.prefill.qty >= 1000,
  `alert actions: open ${trip2.no} in the disruption center; request an extra shipment (prefilled ${ordAct?.prefill.qty} L, urgent, due ${ordAct?.prefill.requestedTo?.slice(0, 16)})`);
ok(ov.j.alerts.some(a => a.code === 'no-arrival' && a.tankId === main.id && a.actions.some(x => x.kind === 'order')), 'main tank: under safety within 3 days and no trip to it → alert with «request an extra shipment»');
ok(ov.j.alerts.every(a => a.title && a.reason && a.actions.length > 0), `every alert (${ov.j.alerts.length}) has a title, a reason and at least one action`);
// shipments, approvals, recipients, ledger links, cost
const sh = ov.j.shipments.find(s => s.tripId === trip2.id);
ok(sh?.disrupted && sh.tank === 'خزان المولدات' && /السائق .*: التحميل/.test(sh.nextActor) && sh.plate === 'ع ر ض 1102', `shipment ${sh?.tripNo}: ${sh?.statusLabel}, ${sh?.plate}, next actor «${sh?.nextActor}», disrupted`);
ok(ov.j.orders.some(o => o.id === order.id && o.unplanned === 0), `open order ${order.no} listed (all of it on trips)`);
ok(ov.j.recipients[0]?.name?.includes('فيصل') && ov.j.recipients[0].phone === '0500000000' && !ov.j.recipients[0].masked, 'recipient and phone shown to the administrator');
const genLedger = ov.j.ledgers.find(l => l.tankId === gen.id);
const cnt = genLedger.movements.find(m => m.kind === 'Count' && m.countLink);
ok(cnt && cnt.countLink.difference === cnt.qty && /منذ/.test(cnt.countLink.text), `count #${cnt?.seq} linked: «${cnt?.countLink.text}»`);
const mainLedger = ov.j.ledgers.find(l => l.tankId === main.id);
ok(mainLedger.movements.some(m => m.kind === 'Receipt' && m.tripNo === trip1.no && m.qty === 9990), `main tank ledger shows the receipt of ${trip1.no} (9,990)`);
const c = ov.j.cost;
ok(c && c.qty === 9990 && near(c.transport, 9990 * 0.12, 0.01) && near(c.fuel, 9990 * 1.66, 0.01) && c.charges === 150 && near(c.perUnit, (9990 * 1.78 + 150) / 9990, 0.0001),
  `cost per unit: transport ${c?.transport} + fuel ${c?.fuel} + charges ${c?.charges} = ${c?.total} on ${c?.qty} → ${c?.perUnit}/L`);
// a count recorded from the page is in the ledger and the overview
const before = (await G(sup, `/api/sites/${site.id}/overview`)).j.tanks.find(t => t.id === main.id).balance;
await P(sup, `/api/sites/${site.id}/tanks/${main.id}/movements`, { kind: 'Issue', qty: 290, ref: `OC2-${tag}`, note: 'صرف من صفحة تشغيل الموقع' });
ov = await G(sup, `/api/sites/${site.id}/overview`);
ok(ov.j.tanks.find(t => t.id === main.id).balance === before - 290 && ov.j.ledgers.find(l => l.tankId === main.id).movements[0].ref === `OC2-${tag}`, `an issue of 290 from the page: main tank ${before} → ${before - 290}, first ledger row`);

// ════ 2. the scenario's disruption ═════════════════════════════════════════════════════════════════════════════════
let dl = await G(sup, '/api/disruptions');
let d2 = dl.j.items?.find(x => x.tripId === trip2.id);
ok(dl.s === 200 && d2?.severity === 'critical' && d2.reasons.some(r => r.code === 'late-eta'), `${trip2.no} in the disruption center: ${d2?.severityLabel} — «${d2?.reasons.map(r => r.text).join('، ')}»`);
ok(d2.order?.id === order.id && d2.site?.id === site.id && d2.tank?.id === gen.id, `affected: order ${d2.order?.no}, site ${d2.site?.site}, tank «${d2.tank?.name}»`);
const im = d2.tank.impact, ratePerH = d2.tank.rate.perDay / 24;
const expectedAt = gen.balance - ratePerH * hoursBetween(dl.j.now, d2.revisedEta);
ok(im.belowSafetyBeforeArrival && near(im.balanceAtArrival, expectedAt, 2) && near(im.shortBelowSafety, gen.safetyLevel - im.balanceAtArrival, 0.5) && im.hoursBelowSafety > 0,
  `impact: under safety ${im.belowSafetyText}, ${im.hoursBelowSafety} h before the revised arrival ${d2.revisedEtaText}; ${im.balanceAtArrival} L at arrival (${im.shortBelowSafety} under the level)`);
ok(new Date(d2.revisedEta) > new Date(Date.now()) && /موقع التعبئة/.test(d2.etaBasis), `revised arrival basis: «${d2.etaBasis}»`);
const alts = d2.alternatives, known = alts.filter(a => a.positionKnown);
ok(alts.length >= 2 && known.length >= 2 && known.every(a => a.diffMinutes < 0 && a.fits && !a.belowSafetyAtArrival), `${alts.length} eligible alternatives, ${known.length} with a known position, all earlier than the plan and above safety on arrival: `
  + known.map(a => `${a.plate} ${a.diffText} (${a.tankAtArrival} L)`).join(' · '));
ok(alts[0].plate === 'ع ر ض 1103' && alts[1].plate === 'ع ر ض 1104', `best first: ${alts[0].plate} (${alts[0].positionNote}), then ${alts[1].plate}`);
ok(alts.every(a => a.price.basis && a.price.diff === 0 && a.price.rate === 0.12), `price: ${alts[0].price.rate}/L, difference ${alts[0].price.diff} — «${alts[0].price.basis}»`);
let allPass = true;
for (const a of alts) {
  const chk = await G(sup, `/api/readiness/check?vehicleId=${a.vehicleId}&driverId=${a.driverId}&eta=${encodeURIComponent(a.arrival)}&excludeTripId=${trip2.id}`);
  if (chk.j.blocked) { allPass = false; console.log('  blocked', a.plate, chk.j.message); }
}
ok(allPass, `every alternative passes GET /api/readiness/check for its arrival (${alts.length} checked)`);
const out = d2.excluded.find(x => x.plate === 'ع ر ض 1105');
ok(out && out.blocks.some(b => b.code === 'vehicle-status' && /خارج الخدمة/.test(b.text)) && !alts.some(a => a.plate === 'ع ر ض 1105'), `excluded: ${out?.plate} — «${out?.blocks.map(b => b.text).join('، ')}»`);
ok(!alts.some(a => a.vehicleId === d2.vehicleId), "the trip's own truck is not offered as its alternative");

// ════ 3. each disruption type with trucks and drivers of our own ═══════════════════════════════════════════════════
const mk = async (path, body) => (await P(admin, path, body)).j;
const [TA, TB, TC] = [await mk('/api/master/vehicles', { plate: `تع ${tag}1`, capacity: 20000 }), await mk('/api/master/vehicles', { plate: `تع ${tag}2`, capacity: 20000 }), await mk('/api/master/vehicles', { plate: `تع ${tag}3`, capacity: 8000 })];
const [DA, DB, DC] = [await mk('/api/master/drivers', { name: `سائق تعثر أ ${tag}`, type: 'Aramco' }), await mk('/api/master/drivers', { name: `سائق تعثر ب ${tag}`, type: 'Aramco' }), await mk('/api/master/drivers', { name: `سائق تعثر ج ${tag}`, type: 'Aramco' })];
for (const [v, d] of [[TA, DA], [TB, DB], [TC, DC]]) await P(admin, `/api/assignments/vehicles/${v.id}`, { driverId: d.id });
const aramco = (await G(admin, '/api/master/stations')).j.find(s => s.type === 'Aramco');
let n = 0;
const newTrip = (body) => P(sup, '/api/trips', { customerId: site.id, stationId: aramco.id, sourceRef: `OC2-${tag}-${++n}`, product: 'ديزل', qtyRequested: 6000, rate: 0.1, ...body });
const find = async (id, tok = sup) => (await G(tok, '/api/disruptions')).j.items.find(x => x.tripId === id);

// (a) late before loading: ETA in 1 h, the route takes ~2.4 h
let r = await newTrip({ driverId: DA.id, vehicleId: TA.id, eta: H(1) });
const tA = r.j.trip;
let dA = await find(tA.id);
ok(r.s === 200 && dA?.reasons.some(x => x.code === 'late-load') && !dA.blocked && dA.tank === null && /أكثر من خزان/.test(dA.tankNote ?? ''),
  `late before loading: ${tA.no} (ETA in 1 h) — «${dA?.reasons[0]?.text}»; tank: «${dA?.tankNote}»`);
// (b) truck suspended → vehicle disruption, no arrival with the current truck
await P(sup, `/api/readiness/vehicles/${TA.id}/status`, { status: 'Suspended', reason: 'مخالفة سلامة — اختبار التعثر' });
dA = await find(tA.id);
ok(dA?.reasons.some(x => x.type === 'vehicle' && x.code === 'vehicle-status') && dA.blocked && dA.revisedEta == null && dA.severity === 'high', `truck suspended: «${dA?.reasons.find(x => x.type === 'vehicle')?.text}», no arrival expected, severity ${dA?.severityLabel}`);
await P(sup, `/api/readiness/vehicles/${TA.id}/status`, { status: 'Active', reason: 'انتهى الاختبار' });
// (c) readiness: the driver goes on leave today
const lv = await P(sup, '/api/readiness/leaves', { driverId: DA.id, from: ksaToday, to: ksaToday, kind: 'إجازة مرضية', note: 'اختبار التعثر' });
dA = await find(tA.id);
ok(lv.s === 200 && dA?.reasons.some(x => x.type === 'readiness' && x.code === 'driver-leave') && dA.blocked, `driver on leave: «${dA?.reasons.find(x => x.type === 'readiness')?.text}»`);
await P(sup, `/api/readiness/leaves/${lv.j.leave.id}/cancel`, { reason: 'انتهى الاختبار' });
dA = await find(tA.id);
ok(dA && !dA.blocked && dA.reasons.every(x => x.type === 'late'), 'leave cancelled: only the lateness remains');
// late en route: ETA 90 minutes ago, loaded and departed
r = await newTrip({ driverId: DB.id, vehicleId: TB.id, eta: H(-1.5) });
const tB = r.j.trip;
await P(admin, `/api/trips/${tB.id}/load`, { vehicleId: TB.id, qty: 6000, docNo: `L-${tag}-B`, odometer: 1000 });
await P(admin, `/api/trips/${tB.id}/depart`);
const dB = await find(tB.id);
ok(dB?.reasons.some(x => x.code === 'late-running') && dB.status === 'EnRoute' && dB.alternatives.length === 0 && /نقل الطلب/.test(dB.alternativesNote), `late en route: ${tB.no} — «${dB?.reasons[0]?.text}»; alternatives: «${dB?.alternativesNote}»`);
// not listed: on time, or an old booking that belongs to the close-out
r = await newTrip({ driverId: DC.id, vehicleId: TC.id, eta: H(24) });
const tC = r.j.trip;
r = await newTrip({ driverId: DC.id, vehicleId: TC.id, eta: H(-60), overrideReason: 'حجز قديم لاختبار التعثر' });
const tOld = r.j.trip;
const list3 = (await G(sup, '/api/disruptions')).j.items;
ok(!list3.some(x => x.tripId === tC.id) && tOld && !list3.some(x => x.tripId === tOld.id), `on-time ${tC.no} and stale ${tOld?.no} (ETA 60 h ago, «رحلة قديمة تحتاج إغلاقًا») are not listed`);
// a small truck is offered with its capacity gap
const d2b = await find(trip2.id);
const small = d2b.alternatives.find(a => a.plate === TC.plate) ?? d2b.excluded.find(x => x.plate === TC.plate);
ok(small && (small.fits === false ? /رحلة إضافية/.test(small.capacityNote) : small.blocks?.length > 0), `small truck ${TC.plate} (8,000 for 10,000): ${small?.capacityNote ?? small?.blocks?.map(b => b.text).join('، ')}`);

// ════ 4. decisions ═════════════════════════════════════════════════════════════════════════════════════════════════
const resolve = (tok, id, body) => P(tok, `/api/disruptions/${id}/resolve`, body);
ok((await resolve(viewer, trip2.id, { action: 'accept-delay', note: 'اطلاع فقط' })).s === 403, 'viewer (Assign: View) cannot decide → 403');
ok((await resolve(d1, trip2.id, { action: 'accept-delay', note: 'سائق' })).s === 403, 'driver cannot decide → 403');
ok((await resolve(store, trip2.id, { action: 'accept-delay', note: 'أمين مستودع' })).s === 403, 'storekeeper cannot decide → 403');
ok((await resolve(sup, trip2.id, { action: 'accept-delay' })).s === 400, 'a decision needs a note → 400');
ok((await resolve(sup, trip2.id, { action: 'split', note: 'تقسيم' })).s === 400, 'unknown action → 400');
ok((await resolve(sup, tC.id, { action: 'accept-delay', note: 'ليست متعثرة' })).s === 400, `${tC.no} is on time: nothing to resolve → 400`);
ok((await resolve(sup, randomUUID(), { action: 'accept-delay', note: 'غير موجودة' })).s === 404, 'unknown trip → 404');
ok((await resolve(sup, tB.id, { action: 'reassign', vehicleId: TC.id, note: 'محمّلة' })).s === 400, 'a loaded trip is not reassigned here (hand-over with the meter from the trip page) → 400');
ok((await resolve(sup, trip2.id, { action: 'reschedule', eta: H(-1), note: 'موعد في الماضي' })).s === 400, 'reschedule into the past → 400');

// reschedule (a): new ETA in 6 h → no longer late
const cnt0 = (await G(sup, '/api/disruptions/count')).j;
r = await resolve(sup, tA.id, { action: 'reschedule', eta: H(6), note: 'السائق يبدأ بعد الظهر' });
ok(r.s === 200 && r.j.disruption === null && near(hoursBetween(new Date().toISOString(), r.j.trip.eta), 6, 0.05), `reschedule ${tA.no} to ${r.j.trip?.etaText}: out of the center`);
let au = (await G(sup, `/api/trips/${tA.id}`)).j.audit;
ok(au.some(x => x.action === 'معالجة تعثر: موعد جديد' && /السائق يبدأ بعد الظهر/.test(x.detail)) && au.some(x => x.action === 'تعديل موعد وصول الرحلة'), 'trip audit: «معالجة تعثر: موعد جديد» with the note and the old → new ETA');
let notes = (await G(sup, '/api/notifications')).j;
ok(notes.some(x => x.text.includes(tA.no) && x.text.includes('موعد جديد')), `the trip's owner (supervisor, no customer order) is notified`);
// accept the delay (en route): acknowledged, out of the count, still listed
r = await resolve(sup, tB.id, { action: 'accept-delay', note: 'زحمة طريق، أبلغنا المستلم' });
const cnt1 = (await G(sup, '/api/disruptions/count')).j;
const accB = await find(tB.id);
ok(r.s === 200 && accB?.accepted?.note?.includes('زحمة طريق') && cnt1.open === cnt0.open - 2, `accept the delay of ${tB.no}: listed as accepted (by ${accB?.accepted?.by}); open ${cnt0.open} → ${cnt1.open}`);

// reassign the scenario trip: out-of-service truck refused, then the best alternative
r = await resolve(sup, trip2.id, { action: 'reassign', vehicleId: out.vehicleId, note: 'تجربة شاحنة خارج الخدمة' });
ok(r.s === 400 && r.j.blocks?.some(b => b.code === 'vehicle-status') && /خارج الخدمة/.test(r.j.error), `reassign to ${out.plate} refused: «${r.j.error?.slice(0, 90)}…»`);
ok((await resolve(gulf, trip2.id, { action: 'reassign', vehicleId: alts[0].vehicleId, note: 'غزو' })).s === 404, "company B cannot resolve company A's trip → 404");
const pick = alts[0];
r = await resolve(sup, trip2.id, { action: 'reassign', vehicleId: pick.vehicleId, note: 'الشاحنة الحالية في الأحساء؛ البديل عند رأس تنورة' });
ok(r.s === 200 && r.j.trip.vehicleId === pick.vehicleId && r.j.trip.driverId === pick.driverId && r.j.trip.plate === pick.plate && r.j.disruption === null,
  `reassign ${trip2.no} → ${r.j.trip?.plate} / ${r.j.trip?.driver}, arrival ${r.j.trip?.etaText}: out of the center`);
ok(near(hoursBetween(pick.arrival, r.j.trip.eta), 0, 0.1), `new ETA = the alternative's estimate (${pick.arrivalText})`);
const t2 = (await G(sup, `/api/trips/${trip2.id}`)).j;
ok(t2.view.trip.status === 'WaitingLoad' && t2.view.trip.snapshot.plate === pick.plate && t2.view.trip.snapshot.driverName === pick.driverName, 'the trip itself now shows the new truck and driver');
ok(t2.audit.some(x => x.action === 'معالجة تعثر: إسناد بديل' && x.detail.includes('ع ر ض 1102') && x.detail.includes(pick.plate)) && t2.audit.some(x => x.action === 'تغيير مركبة الطلب') && t2.audit.some(x => x.action === 'تغيير سائق الطلب'),
  'trip audit: «معالجة تعثر: إسناد بديل» (old → new truck and driver, reason), «تغيير مركبة الطلب», «تغيير سائق الطلب»');
const hist = (await G(sup, `/api/orders/${order.id}`)).j.history;
ok(hist.some(x => x.action === 'معالجة تعثر: إسناد بديل' && x.detail.includes(trip2.no)), `order ${order.no} history has the decision`);
notes = (await G(admin, '/api/notifications')).j;
ok(notes.some(x => x.text.includes('إسناد بديل') && x.text.includes(trip2.no) && x.ref === `/orders/${order.id}`), 'the order owner (admin) is notified with a link to the order');
ok((await G(admin, `/api/trips/${trip2.id}`)).j.view.trip.driverId === pick.driverId, 'the new driver holds the trip (notified «نُقل إليك الطلب»)');
const chk2 = await G(sup, `/api/readiness/check?vehicleId=${pick.vehicleId}&driverId=${pick.driverId}&eta=${encodeURIComponent(r.j.trip.eta)}&excludeTripId=${trip2.id}`);
ok(chk2.j.blocked === false, 'the new truck and driver still pass the readiness check for the trip');
ov = await G(sup, `/api/sites/${site.id}/overview`);
const gen2 = ov.j.tanks.find(t => t.id === gen.id);
ok(gen2.nextArrival?.tripNo === trip2.no && !gen2.nextArrival.late && new Date(gen2.nextArrival.at) < new Date(gen2.belowSafetyAt) && !ov.j.alerts.some(a => a.code === 'below-before-arrival' && a.tankId === gen.id),
  `site page after the decision: ${trip2.no} arrives ${gen2.nextArrival?.atText}, before the generators' tank reaches its safety level (${gen2.belowSafetyText}); the alert is gone`);

// ════ 5. permissions ═══════════════════════════════════════════════════════════════════════════════════════════════
ok((await G(d1, `/api/sites/${site.id}/overview`)).s === 403 && (await G(store, `/api/sites/${site.id}/overview`)).s === 403, 'overview: driver and storekeeper (no Sites) → 403');
ok((await G(d1, '/api/disruptions')).s === 403 && (await G(store, '/api/disruptions')).s === 403 && (await G(store, '/api/disruptions/count')).s === 403, 'disruptions: driver and storekeeper → 403');
const so = await G(sitesOnly, `/api/sites/${site.id}/overview`);
ok(so.s === 200 && so.j.cost === null && so.j.shipments === null && so.j.recipients[0].masked === true && !so.j.recipients[0].phone.includes('0500000'),
  `Sites: View only: tanks and alerts, no cost (Costs), no shipments (Ops), recipient phone masked (${so.j.recipients[0]?.phone})`);
ok(so.j.alerts.flatMap(a => a.actions).every(x => x.kind !== 'order' || x.allowed === false), 'Sites-only account: «request an extra shipment» shown as not allowed');
ok((await G(sitesOnly, '/api/disruptions')).s === 403, 'Sites-only account cannot open the disruption center (needs Ops or Assign)');
const vd = await G(viewer, '/api/disruptions');
ok(vd.s === 200 && vd.j.items.every(x => x.canResolve === false), 'viewer reads the disruption center; no decision form (canResolve false)');
ok((await G(admin, `/api/sites/${randomUUID()}/overview`)).s === 404, 'overview of an unknown site → 404');

// ════ 6. company isolation ═════════════════════════════════════════════════════════════════════════════════════════
ok((await G(gulf, `/api/sites/${site.id}/overview`)).s === 404, "company B: company A's site overview → 404");
const gd = await G(gulf, '/api/disruptions');
const aIds = new Set([trip2.id, tA.id, tB.id, tC.id]);
ok(gd.s === 200 && !gd.j.items.some(x => aIds.has(x.tripId)) && !JSON.stringify(gd.j).includes(site.id), `company B's disruption center has none of company A's trips or sites (${gd.j.items?.length} own)`);
ok((await resolve(gulf, tB.id, { action: 'accept-delay', note: 'غزو' })).s === 404, "company B cannot accept company A's delay → 404");
ok((await find(tB.id)).accepted?.note?.includes('زحمة طريق'), "company A's decision unchanged");

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
