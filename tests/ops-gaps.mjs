// «النواقص التشغيلية» (docs/LOGISTICS.md §11): the trip page, gate waiting with automatic waiting charges and their report, the recipient's
// confirmation (signature or one-time code), direct fueling of equipment from the tanker, and a trip carried in stages by two carriers.
//  • contract waiting tariff (free minutes, sell rate per hour, optional carrier rate) validated;
//  • gate times from the app (driver) and the office (manual / GPS with a reason, never «app»), audited; pending auto charges follow the times,
//    still need the usual approval, and are frozen once decided; the waiting report groups by customer / site / carrier and exports Excel;
//  • recipient: name + phone with a PNG signature or a 6-digit code delivered to the site's contractor account (never the driver), wrong code counted;
//  • direct fueling: a stop to equipment is consumption (same equipment name as tank issues) and never enters the tank balance;
//  • stages: stage 1 taken from the trip, the hand-over documented and confirmed by the receiving carrier, each carrier sees and bills only its
//    own stage, the trip's carrier cost is the sum of the stages;
//  • /api/trips/{id}/detail: timeline, gates, stops, charges, links, money only with Costs: View.
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5740 node tests/ops-gaps.mjs
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { call as rawCall, token, login, B } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
import { readXlsx } from './xlsx-read.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
let fails = 0, passes = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1 } else passes++; };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const DEL = (t, p) => call(t, 'DELETE', p);
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const near = (a, b, e = 0.01) => a != null && b != null && Math.abs(Number(a) - Number(b)) < e;
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const NOW = Date.now();   // one base for every recorded time, so the minutes between them are exact
const ago = (min) => new Date(NOW - min * 60e3).toISOString();

const admin = await token('admin'), sup = await token('supervisor'), d1 = await token('driver1'), d2 = await token('driver2');
ok(admin && sup && d1 && d2, 'sign in admin, supervisor and both drivers');
const vehicles = (await G(admin, '/api/master/vehicles')).j, customers = (await G(admin, '/api/master/customers')).j, stations = (await G(admin, '/api/master/stations')).j;
const V2 = vehicles.find(v => v.plate === 'ب ح د 1307');
const C1 = customers.find(c => c.name === 'مقاولات الجبيل');
const aramco = stations.find(s => s.type === 'Aramco');
let m2 = (await G(admin, `/api/meters/${V2.meterId}/ledger`)).j;
if (m2.last == null) { await P(admin, `/api/meters/${V2.meterId}/baseline`, { reading: 50000 }); await P(sup, `/api/meters/${V2.meterId}/approve-baseline`); m2 = (await G(admin, `/api/meters/${V2.meterId}/ledger`)).j; }
let meter = m2.last;

// ════ 1. setup: two carriers (A owns V2), contract with a waiting tariff, site tank, portal accounts ═══════════════════
const crA = (await P(admin, '/api/carriers', { name: `ناقل أ ${tag}`, crNo: '2051' + tag, approved: true, paymentDays: 30, services: ['نقل وقود'] })).j;
const crB = (await P(admin, '/api/carriers', { name: `ناقل ب ${tag}`, crNo: '2052' + tag, approved: true, paymentDays: 30, services: ['نقل وقود'] })).j;
const fleet = await PUT(admin, `/api/carriers/${crA.id}/fleet`, { vehicleIds: [V2.id], driverIds: V2.driverId ? [V2.driverId] : [] });
await P(admin, '/api/tariffs', { side: 'Buy', carrierId: crA.id, stationId: aramco.id, product: 'ديزل', basis: 'PerLiter', rate: 0.07, from: today });
ok(crA?.id && crB?.id && fleet.s === 200, `carriers «${crA?.name}» (truck ${V2.plate}) and «${crB?.name}»`);

const ctBody = (extra) => ({ customerId: C1.id, title: `عقد انتظار ${tag}`, from: today, to: null, paymentDays: 30, status: 'Active', supportTerms: null, notes: null, ...extra });
ok((await P(admin, '/api/contracts', ctBody({ waitFreeMinutes: 60, waitCarrierRatePerHour: 80 }))).s === 400, 'carrier waiting rate without the customer rate refused');
ok((await P(admin, '/api/contracts', ctBody({ waitRatePerHour: 120 }))).s === 400, 'waiting rate without free minutes refused');
ok((await P(admin, '/api/contracts', ctBody({ waitFreeMinutes: 2000, waitRatePerHour: 120 }))).s === 400, 'free minutes above a day refused');
ok((await P(sup, '/api/contracts', ctBody({ waitFreeMinutes: 60, waitRatePerHour: 120 }))).s === 403, 'operations supervisor cannot set a contract tariff (Sales: Edit)');
const ct = await P(admin, '/api/contracts', ctBody({ waitFreeMinutes: 60, waitRatePerHour: 120, waitCarrierRatePerHour: 80 }));
ok(ct.s === 200 && ct.j.waitFreeMinutes === 60 && ct.j.waitRatePerHour === 120 && ct.j.waitCarrierRatePerHour === 80, `contract ${ct.j?.no}: 60 free minutes, then 120 SAR/hour (carrier 80)`);
const ctList = (await G(admin, `/api/contracts?customerId=${C1.id}`)).j;
ok((ctList.rows ?? ctList).some?.(c => c.id === ct.j.id && c.waitRatePerHour === 120), 'contract list shows the waiting tariff');

const tank = (await P(admin, `/api/sites/${C1.id}/tanks`, { name: `خزان ${tag}`, product: 'ديزل', capacity: 50000, safetyLevel: 1000, dailyUsage: 1000, isActive: true })).j;
const PW = 'Portal-Accounts-2026x';
const mk = (username, role, extra) => P(admin, '/api/users', { username, displayName: username, password: PW, role, ...extra });
await mk(`cra.${tag}`, 'Carrier', { carrierId: crA.id }); await mk(`crb.${tag}`, 'Carrier', { carrierId: crB.id }); await mk(`site.${tag}`, 'Contractor', { siteIds: [C1.id] });
const ctA = (await login(`cra.${tag}`, PW)).token, ctB = (await login(`crb.${tag}`, PW)).token, ktok = (await login(`site.${tag}`, PW)).token;
ok(tank?.id && ctA && ctB && ktok, 'site tank and portal accounts (carrier A, carrier B, the site contractor) ready');

async function newTrip(n) {
  const o = (await P(sup, '/api/orders', { customerId: C1.id, type: 'TransportAndSupply', product: 'ديزل', qtyRequested: 10000, priority: 'Scheduled', customerRef: `PO-${tag}-${n}`, transportRatePerLiter: 0.12, fuelPricePerLiter: 1.7 })).j.order;
  await attachRequiredDocs(sup, o.id);
  await PUT(sup, `/api/orders/${o.id}/tank`, { tankId: tank.id });
  const r = await P(sup, `/api/orders/${o.id}/trips`, { vehicleId: V2.id, stationId: aramco.id, sourceRef: `AR-${tag}-${n}`, qty: 10000 });
  if (!r.j?.tripId) console.log('dispatch', r.s, JSON.stringify(r.j));
  return { order: o, id: r.j?.tripId, no: r.j?.tripNo };
}
const load = (id) => { const ms = meter; meter += 10000; return P(d2, `/api/trips/${id}/load`, { vehicleId: V2.id, qty: 10000, docNo: `ARM-${tag}-${id.slice(0, 4)}`, odometer: 1000, meterStart: ms, meterEnd: ms + 10000, capturedAt: new Date().toISOString() }); };
const deliver = (id, qty, more, extra = {}) => { const mb = meter; meter += qty; return P(d2, `/api/trips/${id}/deliver`, { meterBefore: mb, meterAfter: mb + qty, received: qty, leftInTank: 0, returned: 0, receiptNo: `RC-${tag}-${id.slice(0, 4)}-${mb}`, hasMoreStops: more, capturedAt: new Date().toISOString(), ...extra }); };

// ════ 2. trip T: gate times, two stops (tank + direct to equipment), recipient confirmation ═══════════════════════════
const T = await newTrip('T');
ok(T.id, `trip ${T.no} dispatched on ${V2.plate}`);
ok((await P(d1, `/api/trips/${T.id}/station-arrival`, {})).s === 403, "another driver cannot record this trip's station arrival");
const sa = await P(d2, `/api/trips/${T.id}/station-arrival`, {});
ok(sa.s === 200 && (await P(d2, `/api/trips/${T.id}/station-arrival`, {})).s === 400, 'driver records «وصلت لموقع التحميل» once (source: app)');
ok((await load(T.id)).s === 200, 'loaded 10,000 L');
ok((await P(d2, `/api/trips/${T.id}/station-arrival`, {})).s === 400, 'station arrival after loading refused');
await P(d2, `/api/trips/${T.id}/depart`);
await P(d2, `/api/trips/${T.id}/arrive`, { location: C1.site, lat: 26.95, lng: 49.57 });
ok((await P(d2, `/api/trips/${T.id}/site-departure`, {})).s === 400, 'site departure before unloading refused');
await P(d2, `/api/trips/${T.id}/unload`, { sealsOk: true });
const dl1 = await deliver(T.id, 7000, true);
ok(dl1.s === 200, 'stop 1: 7,000 L into the site tank (more stops)');

// signature on stop 1
const png = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), Buffer.from('signature-' + tag)]).toString('base64');   // a real 1×1 PNG
ok((await P(d2, `/api/trips/${T.id}/recipient`, { name: 'م. سالم', phone: '0500000001', method: 'Signature', signature: 'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64') })).s === 400, 'a signature that is not a PNG/JPEG image is refused');
ok((await P(d2, `/api/trips/${T.id}/recipient`, { name: 'م. سالم', method: 'Signature' })).s === 400, 'signature method without the image refused');
ok((await P(d1, `/api/trips/${T.id}/recipient`, { name: 'م. سالم', method: 'Signature', signature: 'data:image/png;base64,' + png })).s === 403, 'another driver cannot confirm the recipient');
const sig = await P(d2, `/api/trips/${T.id}/recipient`, { name: 'م. سالم', phone: '0500000001', method: 'Signature', signature: 'data:image/png;base64,' + png });
ok(sig.s === 200 && sig.j.signatureId && sig.j.seq === 1, 'stop 1 confirmed by the recipient with a signature');
ok((await P(d2, `/api/trips/${T.id}/recipient`, { name: 'آخر', method: 'Signature', signature: 'data:image/png;base64,' + png })).s === 400, 'a stop is confirmed once');
ok((await P(d2, `/api/trips/${T.id}/site-departure`, {})).s === 200 && (await P(d2, `/api/trips/${T.id}/site-departure`, {})).s === 400, 'driver records leaving the site of stop 1 (once)');

// stop 2: direct fueling of equipment
const eqName = `حفار ${tag}`;
await P(admin, `/api/sites/${C1.id}/tanks/${tank.id}/movements`, { kind: 'Count', qty: 1000, note: 'جرد افتتاحي' });
const issue = await P(admin, `/api/sites/${C1.id}/tanks/${tank.id}/movements`, { kind: 'Issue', qty: 500, equipment: eqName, equipmentMeter: 1000, receivedBy: 'المشغل', ref: 'SR-1' });
ok(issue.s === 200, `opening count 1,000 L; the site issues 500 L from its tank to «${eqName}» (hour meter 1,000)`);
await P(d2, `/api/trips/${T.id}/arrive`, { location: C1.site, lat: 26.95, lng: 49.57 });
await P(d2, `/api/trips/${T.id}/unload`, { sealsOk: true });
ok((await deliver(T.id, 3000, false, { equipment: eqName, equipmentMeter: 900, operator: 'خالد' })).s === 400, 'direct fueling with a meter below the last tank-issue reading is refused');
meter -= 3000;
const dl2 = await deliver(T.id, 3000, false, { equipment: eqName, equipmentMeter: 1012, operator: 'خالد' });
ok(dl2.s === 200 && dl2.j.trip.deliveries.find(d => d.seq === 2)?.equipment === eqName, `stop 2: 3,000 L straight from the tanker into «${eqName}» (meter 1,012, operator خالد)`);
ok((await PUT(d2, `/api/trips/${T.id}/stops/2/equipment`, { equipment: eqName, equipmentMeter: 999, operator: 'خالد' })).s === 400, 'correcting the equipment meter below the last reading refused');
ok((await PUT(d2, `/api/trips/${T.id}/stops/2/equipment`, { equipmentMeter: 5 })).s === 400, 'a meter without equipment refused');
ok((await PUT(d1, `/api/trips/${T.id}/stops/2/equipment`, { equipment: eqName })).s === 403, 'another driver cannot change the stop target');
ok((await PUT(d2, `/api/trips/${T.id}/stops/9/equipment`, { equipment: eqName })).s === 404, 'unknown stop → 404');
ok((await PUT(d2, `/api/trips/${T.id}/stops/2/equipment`, { equipment: eqName, equipmentMeter: 1012, operator: 'خالد بن علي' })).s === 200, 'driver corrects the operator name before approval');

// one-time code on stop 2: only the site's account sees it
ok((await P(d2, `/api/trips/${T.id}/recipient`, { name: 'أبو فهد', method: 'Code', code: '123456' })).s === 400, 'a code before one was sent is refused');
const rc = await P(d2, `/api/trips/${T.id}/recipient/code`, {});
ok(rc.s === 200 && rc.j.seq === 2 && rc.j.sentTo >= 1 && !JSON.stringify(rc.j).replace(/\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)/g, '').match(/\b\d{6}\b/), `code sent to ${rc.j?.sentTo} site account(s); the driver's answer carries no code`);
const codes = (await G(ktok, '/api/portal/deliveries/codes')).j;
const mine = codes.find?.(c => c.tripId === T.id && c.seq === 2);
ok(mine && /^\d{6}$/.test(mine.code ?? ''), `the site contractor sees the code for ${T.no} stop 2 in its portal`);
ok((await G(d2, '/api/portal/deliveries/codes')).s === 403 && (await G(ctA, '/api/portal/deliveries/codes')).s === 403, 'drivers and carriers cannot read delivery codes');
const wrong = mine.code === '000000' ? '000001' : '000000';
const bad = await P(d2, `/api/trips/${T.id}/recipient`, { name: 'أبو فهد', phone: '0500000002', method: 'Code', code: wrong });
ok(bad.s === 400 && /غير صحيح/.test(bad.j.error), 'a wrong code is refused (attempt counted)');
const good = await P(d2, `/api/trips/${T.id}/recipient`, { name: 'أبو فهد', phone: '0500000002', method: 'Code', code: mine.code });
ok(good.s === 200 && good.j.recipientMethod === 'Code', 'the right code confirms stop 2');
ok(!(await G(ktok, '/api/portal/deliveries/codes')).j.some(c => c.tripId === T.id), 'a used code is no longer listed');

// gate times by the office (manual / GPS) → automatic waiting charges
const tm = (tok, body) => PUT(tok, `/api/trips/${T.id}/times`, { reason: 'سجل البوابة', ...body });
ok((await tm(d2, { point: 'stationArrival', at: ago(300), source: 'Manual' })).s === 403, 'a driver cannot set gate times by hand');
ok((await tm(sup, { point: 'stationArrival', at: ago(300), source: 'App' })).s === 400, 'the office cannot claim the «app» source');
ok((await tm(sup, { point: 'stationArrival', at: ago(300), source: 'Manual', reason: '' })).s === 400, 'a time without a reason refused');
ok((await tm(sup, { point: 'stopArrival', seq: 1, at: ago(-60), source: 'Manual' })).s === 400, 'a time in the future refused');
ok((await tm(sup, { point: 'bogus', at: ago(1), source: 'Manual' })).s === 400, 'unknown time point refused');
const t1 = await tm(sup, { point: 'stationArrival', at: ago(300), source: 'Gps' });
const t2 = await tm(sup, { point: 'loadStart', at: ago(180), source: 'Manual' });
ok(t1.s === 200 && t2.s === 200, 'office records the station arrival (GPS, 5 h ago) and the load start (manual, 3 h ago)');
ok((await tm(sup, { point: 'unloadStart', seq: 1, at: ago(400), source: 'Manual' })).s === 400, 'unloading start before the arrival at that stop refused');
await tm(sup, { point: 'stopArrival', seq: 1, at: ago(150), source: 'Manual' });
await tm(sup, { point: 'unloadStart', seq: 1, at: ago(90), source: 'Manual' });
await tm(sup, { point: 'siteDeparture', seq: 1, at: ago(70), source: 'Manual' });
await tm(sup, { point: 'stopArrival', seq: 2, at: ago(60), source: 'Manual' });
await tm(sup, { point: 'unloadStart', seq: 2, at: ago(30), source: 'Manual' });
let det = (await G(admin, `/api/trips/${T.id}/detail`)).j;
const gate = (k) => det.gates.find(g => g.key === k);
ok(gate('loading')?.minutes === 120 && gate('loading').billable === 60 && near(gate('loading').amount, 120) && near(gate('loading').carrierAmount, 80),
  `loading gate: ${gate('loading')?.minutes} min, 60 free → 60 billable = ${gate('loading')?.amount} SAR (carrier ${gate('loading')?.carrierAmount})`);
ok(gate('unloading:1')?.minutes === 60 && gate('unloading:1').billable === 0 && gate('unloading:1').onSiteMinutes === 80, 'stop 1: 60 min waiting (within the free hour), 80 min on site');
ok(gate('unloading:2')?.minutes === 30 && gate('unloading:2').billable === 0, 'stop 2: 30 min, nothing to charge');
const autos = () => det.charges.filter(c => c.source === 'auto');
ok(autos().length === 1 && autos()[0].gate === 'loading' && autos()[0].status === 'Pending' && near(autos()[0].amount, 120) && autos()[0].minutes === 120,
  'one automatic waiting charge proposed (loading, 120 SAR, pending approval)');
ok(gate('loading').arrivedSource === 'Gps' && gate('loading').startSource === 'Manual', 'each time keeps its source (GPS / manual)');

await tm(sup, { point: 'stopArrival', seq: 1, at: ago(200), source: 'Manual' });
det = (await G(admin, `/api/trips/${T.id}/detail`)).j;
ok(gate('unloading:1')?.minutes === 110 && autos().length === 2 && near(autos().find(c => c.gate === 'unloading:1')?.amount, 100), 'stop 1 arrival corrected to 110 min → a second proposal of 100 SAR');
await tm(sup, { point: 'stopArrival', seq: 1, at: ago(120), source: 'Manual' });
det = (await G(admin, `/api/trips/${T.id}/detail`)).j;
ok(autos().length === 1, 'arrival corrected back within the free minutes → the pending proposal is withdrawn');
const loadCharge = autos()[0];
const apc = await P(sup, `/api/charges/${loadCharge.id}/approve`, { note: 'سجل البوابة مطابق' });
ok(apc.s === 200 && apc.j.status === 'Approved', 'the loading waiting charge is approved through the usual charge approval');
await tm(sup, { point: 'loadStart', at: ago(240), source: 'Manual' });
det = (await G(admin, `/api/trips/${T.id}/detail`)).j;
ok(near(autos()[0].amount, 120) && autos()[0].status === 'Approved' && gate('loading').minutes === 60, 'a decided charge never changes when the times change later');
ok((await P(d2, `/api/trips/${T.id}/waiting/propose`, {})).s === 403 && (await P(sup, `/api/trips/${T.id}/waiting/propose`, {})).s === 200, 'recompute: operations only');
await tm(sup, { point: 'loadStart', at: ago(180), source: 'Manual' });

// approval: tank gets only the tank stop
const apT = await P(sup, `/api/trips/${T.id}/approve`, { note: 'مطابق' });
ok(apT.j?.trip?.status === 'Approved', `trip ${T.no} approved`);
ok((await tm(sup, { point: 'stationArrival', at: ago(301), source: 'Manual' })).s === 400, 'times of an approved trip cannot change');
ok((await PUT(d2, `/api/trips/${T.id}/stops/2/equipment`, { equipment: 'أخرى' })).s === 400, 'stop target of an approved trip cannot change');
const mv = (await G(admin, `/api/sites/${C1.id}/tanks/${tank.id}/movements`)).j;
const rcv = mv.movements.filter(m => m.tripId === T.id && m.kind === 'Receipt');
ok(rcv.length === 1 && rcv[0].qty === 7000 && mv.tank.balance === 1000 - 500 + 7000, `tank receipt 7,000 L only (stop 2 went to equipment); balance ${mv.tank.balance}`);
const cons = (await G(admin, `/api/sites/${C1.id}/consumption?from=${today}&to=${today}`)).j;
const eq = cons.equipment.find(e => e.equipment === eqName);
ok(eq && near(eq.liters, 3500) && near(eq.fromTank, 500) && near(eq.direct, 3000) && eq.times === 2 && eq.issues.some(i => i.source === 'direct' && i.tripId === T.id) && near(eq.meterSpan, 12),
  `site consumption: «${eqName}» 3,500 L = 500 from the tank + 3,000 direct (${T.no}); meter 1,000 → 1,012`);
ok(near(cons.totals.direct, 3000) && near(cons.tanks.find(x => x.id === tank.id).closing, 7500), 'consumption totals: direct 3,000 L outside the tank; tank closing 7,500 (1,000 − 500 + 7,000)');
const kcons = (await G(ktok, `/api/portal/sites/${C1.id}/consumption?from=${today}&to=${today}`)).j;
ok(kcons.equipment?.some(e => e.equipment === eqName && near(e.direct, 3000)), 'the contractor portal shows both sources too');
const rec = (await G(admin, `/api/orders/${T.order.id}/reconciliation`)).j;
const recTrip = rec.trips?.find(x => x.tripId === T.id || x.id === T.id) ?? rec.trips?.[0];
const tankStage = recTrip?.stages?.find(s => s.key === 'tank');
ok(tankStage && near(tankStage.qty, 10000) && /تزويد مباشر/.test(tankStage.note ?? ''), `reconciliation «tank» stage: ${tankStage?.qty} = 7,000 tank + 3,000 direct («${tankStage?.note}»)`);

// the trip page
ok((await G(d1, `/api/trips/${T.id}/detail`)).s === 403 && (await G(ctA, `/api/trips/${T.id}/detail`)).s === 403, "another driver and a carrier cannot open the trip page");
ok((await G(admin, `/api/trips/${randomUUID()}/detail`)).s === 404, 'unknown trip → 404');
det = (await G(admin, `/api/trips/${T.id}/detail`)).j;
const keys = det.timeline.map(e => e.key);
ok(['created', 'stationArrival', 'loadStart', 'loaded', 'departure', 'arrival:1', 'unload:1', 'delivered:1', 'recipient:1', 'siteDeparture:1', 'arrival:2', 'delivered:2', 'recipient:2', 'approved'].every(k => keys.includes(k))
  && det.timeline.find(e => e.key === 'approved').done, `timeline: ${keys.length} events from creation to approval`);
const st2 = det.stops.find(s => s.seq === 2), st1 = det.stops.find(s => s.seq === 1);
ok(st1.target === 'tank' && st1.recipient?.method === 'Signature' && st1.recipient.signatureId && st2.target === 'equipment' && st2.operator === 'خالد بن علي' && st2.recipient?.method === 'Code',
  'stops: stop 1 to the tank with a signature, stop 2 direct to equipment confirmed by code');
ok(det.photos.some(p => p.kind === 'signature') && det.order?.no === T.order.no && det.contract?.no === ct.j.no && det.receipt?.qty === 7000 && det.directQty === 3000 && det.profit && det.can.costs,
  'trip page: signature photo, order link, contract, tank receipt, direct litres, profit (admin)');
ok(near(det.profit?.waiting?.amount, 80) && det.profit.waiting.basis === 'recorded', `profit: the carrier's share of the approved waiting is a recorded cost (${det.profit?.waiting?.amount})`);
const dd = (await G(d2, `/api/trips/${T.id}/detail`)).j;
ok(dd.view && dd.profit === null && dd.charges.every(c => c.amount === null) && dd.carrierBills === null && dd.invoice === null, "the trip's driver opens the page without any money");
const sigFile = await fetch(`${B}/api/portal/deliveries/${T.id}/signature?seq=1`, { headers: { authorization: 'Bearer ' + ktok } });
ok(sigFile.status === 200 && sigFile.headers.get('content-type') === 'image/png', 'the site contractor downloads the recipient signature');
ok((await fetch(`${B}/api/portal/deliveries/${T.id}/signature?seq=1`, { headers: { authorization: 'Bearer ' + ctA } })).status === 403, 'a carrier cannot');
const kd = (await G(ktok, '/api/portal/deliveries')).j;
const kRow = kd.rows.find(r => r.id === T.id);
ok(kRow && near(kRow.direct, 3000) && kRow.equipment === eqName && kRow.recipient.includes('م. سالم') && kRow.stops.length === 2 && kRow.stops[1].recipient?.method === 'Code', 'portal deliveries: recipient per stop and the equipment fueled');

// waiting report: from the KSA day of the earliest gate time (5 h ago) — after midnight in Riyadh that is yesterday
const wFrom = new Date(NOW - 300 * 60e3 + 3 * 3600e3).toISOString().slice(0, 10);
const wr = await G(admin, `/api/reports/waiting?from=${wFrom}&to=${today}`);
const wrT = wr.j.rows?.filter(r => r.tripId === T.id) ?? [];
ok(wr.s === 200 && wrT.length === 3 && near(wrT.find(r => r.gate === 'loading')?.approved, 120) && wrT.find(r => r.gate === 'loading').minutes === 120, `waiting report: 3 gates for ${T.no}, loading 120 min, 120 SAR approved`);
const byC = wr.j.byCustomer.find(x => x.id === C1.id), byK = wr.j.byCarrier.find(x => x.id === crA.id);
ok(byC && byC.gates >= 3 && byC.approved >= 120 && byK && byK.gates >= 3 && wr.j.bySite.length >= 2, `grouped: ${C1.name} avg ${byC?.avgMinutes} min, carrier «${crA.name}» ${byK?.totalMinutes} min in total`);
ok((await G(admin, `/api/reports/waiting?from=${wFrom}&to=${today}&carrierId=${crB.id}`)).j.rows.every(r => r.carrierId === crB.id), 'carrier filter');
const sw = (await G(sup, `/api/reports/waiting?from=${wFrom}&to=${today}`)).j;
ok(sw.rows.length > 0 && (sw.money ? true : sw.rows.every(r => r.claimed === null)), 'supervisor reads the report (amounts only with Costs: View)');
ok((await G(d2, '/api/reports/waiting')).s === 403 && (await G(ktok, '/api/reports/waiting')).s === 403, 'drivers and portal accounts cannot read the waiting report');
const wx = await fetch(`${B}/api/reports/waiting?from=${wFrom}&to=${today}&format=xlsx`, { headers: { authorization: 'Bearer ' + admin } });
const wbuf = Buffer.from(await wx.arrayBuffer());
let sheets = null; try { sheets = await readXlsx(wbuf); } catch { }
ok(wx.status === 200 && /spreadsheetml/.test(wx.headers.get('content-type') ?? '') && wbuf.length > 1000, `waiting report Excel (${wbuf.length} bytes)` + (sheets ? `, sheets: ${Object.keys(sheets).join('، ')}` : ''));

// ════ 3. trip S in two stages: carrier A (its truck) → carrier B ════════════════════════════════════════════════════
const S = await newTrip('S');
const stageBody = (extra) => ({ carrierId: crB.id, from: 'ساحة التبادل — الجبيل الصناعية', to: C1.site, cost: 400, note: 'المرحلة الأخيرة', ...extra });
ok((await P(d2, `/api/trips/${S.id}/stages`, stageBody())).s === 403, 'a driver cannot split a trip into stages');
ok((await P(sup, `/api/trips/${S.id}/stages`, stageBody({ vehicleId: V2.id }))).s === 400, "a truck of carrier A cannot run carrier B's stage");
const sg = await P(sup, `/api/trips/${S.id}/stages`, stageBody());
ok(sg.s === 200 && sg.j.seq === 2 && sg.j.carrierId === crB.id && sg.j.cost === 400, 'stage 2 for carrier B (400 SAR) added');
let sd = (await G(admin, `/api/trips/${S.id}/detail`)).j;
const s1 = sd.stages.find(s => s.seq === 1), s2 = sd.stages.find(s => s.seq === 2);
ok(sd.stages.length === 2 && s1.carrierId === crA.id && s1.plate === V2.plate && near(s1.cost, 700) && s1.costSource === 'trip' && s1.to === 'ساحة التبادل — الجبيل الصناعية',
  `stage 1 taken from the trip: «${s1?.carrierName}», ${s1?.plate}, ${s1?.cost} SAR (the trip's buy price), to the exchange point`);
ok((await P(sup, `/api/trips/${S.id}/stages/${s2.id}/handover`, { qty: 10000, note: 'قبل التحميل' })).s === 400, 'no hand-over before loading');
ok((await P(sup, `/api/trips/${S.id}/stages/${s1.id}/handover`, { qty: 10000, note: 'المرحلة الأولى' })).s === 400, 'stage 1 starts with loading, not a hand-over');
await load(S.id); await P(d2, `/api/trips/${S.id}/depart`);
const ho = await P(sup, `/api/trips/${S.id}/stages/${s2.id}/handover`, { qty: 10000, note: 'تسليم في ساحة التبادل، الأختام سليمة', holder: `${crB.name} — مشرف الساحة` });
ok(ho.s === 200 && ho.j.fromStage === 1 && ho.j.toStage === 2 && ho.j.ack === 'Pending', 'hand-over stage 1 → stage 2 recorded (10,000 L, holder, pending the receiver)');
ok((await P(sup, `/api/trips/${S.id}/stages/${s2.id}/handover`, { qty: 10000, note: 'مرة ثانية' })).s === 400, 'a stage receives the load once');
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1]), Buffer.from('ho' + tag), Buffer.from([0xFF, 0xD9])]);
const f = new FormData(); f.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'h.jpg'); f.append('ownerType', 'handover'); f.append('ownerId', ho.j.id); f.append('kind', 'handover');
const up = await fetch(`${B}/api/attachments`, { method: 'POST', headers: { authorization: 'Bearer ' + sup }, body: f });
ok(up.status === 200, 'hand-over photo attached (owner «handover»)');
const hA = (await G(ctA, '/api/portal/carrier/handovers')).j, hB = (await G(ctB, '/api/portal/carrier/handovers')).j;
const hb = hB.find?.(h => h.id === ho.j.id), ha = hA.find?.(h => h.id === ho.j.id);
ok(hb?.canAck && hb.direction === 'in' && hb.photos === 1 && ha && !ha.canAck && ha.direction === 'out' && !JSON.stringify(hB).includes('700'), 'carrier B sees the hand-over to confirm (with its photo); carrier A sees it as handed on; no prices');
ok((await P(ctA, `/api/portal/carrier/handovers/${ho.j.id}/ack`, { confirmed: true })).s === 404, 'the handing carrier cannot confirm its own hand-over');
ok((await P(ctB, `/api/portal/carrier/handovers/${ho.j.id}/ack`, { confirmed: false })).s === 400, 'a dispute needs a note');
const ack = await P(ctB, `/api/portal/carrier/handovers/${ho.j.id}/ack`, { confirmed: true, receivedQty: 9995, note: 'استلمنا' });
ok(ack.s === 200 && ack.j.ack === 'Confirmed' && ack.j.receivedQty === 9995, 'carrier B confirms receiving 9,995 L from its portal');
ok((await P(ctB, `/api/portal/carrier/handovers/${ho.j.id}/ack`, { confirmed: true })).s === 400, 'confirmed once');
ok((await P(sup, `/api/trips/${S.id}/handovers/${ho.j.id}/ack`, { confirmed: true })).s === 400, 'operations cannot answer it again');
ok((await DEL(sup, `/api/trips/${S.id}/stages/${s2.id}`)).s === 400, 'a stage that received the load cannot be deleted');

// each carrier sees only its own stage
const tA = (await G(ctA, '/api/portal/carrier/trips')).j.rows.filter(r => r.tripId === S.id), tB = (await G(ctB, '/api/portal/carrier/trips')).j.rows.filter(r => r.tripId === S.id);
ok(tA.length === 1 && /المرحلة 1/.test(tA[0].stage) && near(tA[0].amount, 700) && tB.length === 1 && /المرحلة 2/.test(tB[0].stage) && near(tB[0].amount, 400) && near(tB[0].loaded, 9995),
  `carrier portals: A sees «${tA[0]?.stage}» ${tA[0]?.amount}, B sees «${tB[0]?.stage}» ${tB[0]?.amount} (received ${tB[0]?.loaded})`);
const cbx = await fetch(`${B}/api/portal/carrier/trips?format=xlsx`, { headers: { authorization: 'Bearer ' + ctB } });
ok(cbx.status === 200, "carrier B's trips Excel includes its stage");

// carrier bills per stage
const unbB = (await G(admin, `/api/carrier-bills/unbilled?carrierId=${crB.id}`)).j;
const ub = (unbB.rows ?? unbB).find?.(x => x.stageId === s2.id);
ok(ub && near(ub.estimate, 400) && !(unbB.rows ?? unbB).some(x => x.id === S.id && !x.stageId), "carrier B's unbilled list holds its stage only");
const billBody = (carrierId, line) => ({ carrierId, supplierInvoiceNo: `INV-${tag}-${carrierId.slice(0, 4)}-${Math.random().toString(36).slice(2, 6)}`, date: today, vatRate: 0.15, lines: [line] });
ok((await P(admin, '/api/carrier-bills', billBody(crB.id, { tripId: S.id, amount: 400 }))).s === 400, 'a staged trip is billed per stage (whole-trip line refused)');
ok((await P(admin, '/api/carrier-bills', billBody(crA.id, { tripId: S.id, stageId: s2.id, amount: 400 }))).s === 400, "carrier A cannot bill carrier B's stage");
const billB = await P(admin, '/api/carrier-bills', billBody(crB.id, { tripId: S.id, stageId: s2.id, amount: 420 }));
ok(billB.s === 200, 'carrier B bills its stage (420 SAR)');
ok((await P(admin, '/api/carrier-bills', billBody(crB.id, { tripId: S.id, stageId: s2.id, amount: 420 }))).s === 400, 'the same stage cannot be billed twice');
ok((await PUT(sup, `/api/trips/${S.id}/stages/${s2.id}`, stageBody({ cost: 1 }))).s === 400, 'a billed stage cannot be edited');
const unbA = (await G(admin, `/api/carrier-bills/unbilled?carrierId=${crA.id}`)).j;
ok((unbA.rows ?? unbA).some?.(x => x.stageId === s1.id), "carrier A's stage 1 is still unbilled");

// finish S; profit sums the stages
await P(d2, `/api/trips/${S.id}/arrive`, { location: C1.site, lat: 26.95, lng: 49.57 });
await P(d2, `/api/trips/${S.id}/unload`, { sealsOk: true });
await deliver(S.id, 10000, false);
const apS = await P(sup, `/api/trips/${S.id}/approve`, { note: 'مطابق' });
ok(apS.j?.trip?.status === 'Approved', `trip ${S.no} delivered and approved`);
ok((await P(sup, `/api/trips/${S.id}/stages`, stageBody())).s === 400, 'stages of an approved trip cannot change');
sd = (await G(admin, `/api/trips/${S.id}/detail`)).j;
ok(near(sd.profit?.carrierCost?.amount, 700 + 420) && sd.profit.carrierCost.basis === 'estimated', `trip profit: carrier cost ${sd.profit?.carrierCost?.amount} = stage 1 (700, estimate) + stage 2 (420, billed)`);
ok(sd.handovers.some(h => h.kind === 'Stage' && h.ack === 'Confirmed' && h.receivedQty === 9995 && h.photos === 1) && sd.timeline.some(e => e.key.startsWith('handover:')), 'trip page: documented hand-over on the timeline');
ok(sd.carrierBills.some(b => b.stageId === s2.id), 'trip page links the carrier bill of stage 2');
const prof = (await G(admin, `/api/reports/trip-profit?carrierId=${crB.id}`)).j;
ok(JSON.stringify(prof).includes(S.no), 'trip-profit filtered by carrier B lists the staged trip');

// the driver app: the trip's own driver records the hand-over at the stage point (another driver cannot)
const S2 = await newTrip('S2');
const sg2 = (await P(sup, `/api/trips/${S2.id}/stages`, stageBody({ cost: 300 }))).j;
await load(S2.id); await P(d2, `/api/trips/${S2.id}/depart`);
ok((await P(d1, `/api/trips/${S2.id}/stages/${sg2.id}/handover`, { qty: 10000, note: 'ليس سائق الرحلة' })).s === 403, "another driver cannot record this trip's stage hand-over");
const ho2 = await P(d2, `/api/trips/${S2.id}/stages/${sg2.id}/handover`, { qty: 10000, note: 'الأختام: 5521، 5522 — سليمة', at: new Date().toISOString() });
ok(ho2.s === 200 && ho2.j.fromStage === 1 && ho2.j.toStage === 2 && ho2.j.ack === 'Pending', 'the trip\'s driver records the hand-over stage 1 → 2 from the app (pending the receiver)');
const sd2 = (await G(admin, `/api/trips/${S2.id}/detail`)).j;
ok(sd2.handovers.some(h => h.kind === 'Stage' && h.qty === 10000 && /5521/.test(h.note) && h.by === 'خالد الدوسري'), 'trip page: hand-over by the driver with quantity and seals');
ok((await P(ctB, `/api/portal/carrier/handovers/${ho2.j.id}/ack`, { confirmed: true, receivedQty: 10000 })).s === 200, 'carrier B confirms the hand-over recorded by the driver');
await P(d2, `/api/trips/${S2.id}/arrive`, { location: C1.site }); await P(d2, `/api/trips/${S2.id}/unload`, { sealsOk: true }); await deliver(S2.id, 10000, false);
const apS2 = await P(sup, `/api/trips/${S2.id}/approve`, { note: 'مطابق' });
ok(apS2.j?.trip?.status === 'Approved', `trip ${S2.no} delivered and approved` + (apS2.s === 200 ? '' : ` (${apS2.s} ${JSON.stringify(apS2.j)})`));

// what the browser checks (tests/ops-gaps-web.mjs) open next, on the same database and MFA store
writeFileSync(process.env.OPS_GAPS_STATE || new URL('./.ops-gaps.json', import.meta.url).pathname, JSON.stringify({
  tag, T: { id: T.id, no: T.no }, S: { id: S.id, no: S.no }, site: { id: C1.id, name: C1.name }, contract: ct.j.no, carrierA: `cra.${tag}`, carrierB: `crb.${tag}`, contractor: `site.${tag}`, password: PW, equipment: eqName,
}, null, 1));
console.log(`\n${passes} passed, ${fails} failed`);
