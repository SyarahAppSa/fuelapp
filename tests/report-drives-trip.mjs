// «التقرير يحرّك الرحلة»: the driver documents the run ONLY in «تقرير التعبئة» (4 tank photos + meter photos + readings + receipt);
// the server records the trip's loading / arrival / delivery from the report stages (same domain path as /load … /deliver), so the order hub,
// the trips list, the fill-operations report and the dashboard move with the report. One approval approves both (report ⇄ trip),
// «إعادة للسائق» puts the trip under review, re-sending (same clientId / same stage) changes nothing, a partial unloading goes to review,
// and a trip already advanced through the trip workflow is not loaded or delivered a second time.
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5005 node tests/report-drives-trip.mjs
import { randomUUID } from 'node:crypto';
import { call as rawCall, token, B } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);

const admin = await token('admin'), sup = await token('supervisor'), d1 = await token('driver1'), d2 = await token('driver2');
ok(admin && sup && d1 && d2, 'sign in admin, supervisor and both drivers');
const vehicles = (await G(admin, '/api/master/vehicles')).j, customers = (await G(admin, '/api/master/customers')).j, stations = (await G(admin, '/api/master/stations')).j;
const V1 = vehicles.find(v => v.plate === 'ر ط أ 4821'), V2 = vehicles.find(v => v.plate === 'ب ح د 1307');
const C1 = customers.find(c => c.name === 'مقاولات الجبيل');
const aramco = stations.find(s => s.type === 'Aramco');

// meters: running reading per truck (the second truck's baseline recorded and approved first, as in order-e2e)
const ledger = async (v) => (await G(admin, `/api/meters/${v.meterId}/ledger`)).j;
let m2 = await ledger(V2);
if (m2.last == null) { await P(admin, `/api/meters/${V2.meterId}/baseline`, { reading: 50000 }); await P(sup, `/api/meters/${V2.meterId}/approve-baseline`); m2 = await ledger(V2); }
const meter = { [V1.id]: (await ledger(V1)).last ?? 0, [V2.id]: m2.last };

const jpeg = () => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1]), Buffer.from(Array.from({ length: 300 }, () => Math.random() * 256 | 0)), Buffer.from([0xFF, 0xD9])]);
const sent = {};
async function pace(tok) { const s = (sent[tok] ??= []); while (s.length && Date.now() - s[0] > 61000) s.shift(); if (s.length >= 28) { await new Promise(r => setTimeout(r, 61000 - (Date.now() - s[0]))); return pace(tok); } s.push(Date.now()); }
async function photo(tok, id, kind, clientId = randomUUID()) {
  await pace(tok);
  const f = new FormData(); f.append('file', new Blob([jpeg()], { type: 'image/jpeg' }), 'p.jpg'); f.append('kind', kind); f.append('clientId', clientId);
  f.append('capturedAt', new Date().toISOString()); f.append('lat', '26.95'); f.append('lng', '49.57');
  const r = await fetch(`${B}/api/fill-reports/${id}/photos`, { method: 'POST', headers: { authorization: 'Bearer ' + tok }, body: f });
  return { s: r.status, j: await r.json().catch(() => null), clientId };
}
const stage = (tok, id, st, body = {}) => P(tok, `/api/fill-reports/${id}/stages/${st}`, body);
const trip = async (id) => (await G(sup, `/api/trips/${id}`)).j;
const hub = async (oid) => (await G(sup, `/api/orders/${oid}`)).j;
const opsRow = async (no) => (await G(sup, `/api/reports/fill-operations?customerId=${C1.id}`)).j.rows.find(x => x.no === no);
const listRow = async (id) => (await G(sup, '/api/trips?size=100')).j.items.find(x => x.trip.id === id);
const audits = (t, action) => t.audit.filter(a => a.action === action).length;

async function newOrder(qty, note) {
  const o = (await P(sup, '/api/orders', { customerId: C1.id, type: 'TransportAndSupply', product: 'ديزل', qtyRequested: qty, priority: 'Scheduled', customerRef: `PO-${tag}-${note}`, transportRatePerLiter: 0.12, fuelPricePerLiter: 1.7 })).j.order;
  await attachRequiredDocs(sup, o.id);   // «أمر الشراء من العميل» is required before dispatch
  return o;
}
async function dispatch(o, v, qty) { return (await P(sup, `/api/orders/${o.id}/trips`, { vehicleId: v.id, stationId: aramco.id, sourceRef: `AR-${tag}-${o.no.slice(-4)}-${qty}`, qty })).j; }

const dash0 = (await G(sup, '/api/dashboard/summary')).j;

// ════ 1. Report only: 20,000 L on two trips; trip 1 documented ONLY in the fill report ═════════════════════════════════
const O = await newOrder(20000, 'main');
const a1 = await dispatch(O, V1, 10000), a2 = await dispatch(O, V2, 10000);
ok(O?.no && a1.tripId && a2.tripId, `order ${O?.no}: 20,000 L on ${a1.tripNo} (${V1.plate}) and ${a2.tripNo} (${V2.plate})`);

const rep = (await P(d1, '/api/fill-reports/start', { tripId: a1.tripId })).j;
const pPre = await photo(d1, rep.id, 'tank-pre-fill');
await stage(d1, rep.id, 'pre-fill');
await photo(d1, rep.id, 'tank-post-fill'); await photo(d1, rep.id, 'loading-doc');
const pf = await stage(d1, rep.id, 'post-fill', { loadedQty: 10000, loadingDocNo: `ARM-${tag}-1` });
ok(pf.s === 200, `post-fill stage saved (${pf.s}${pf.j?.error ? ' ' + pf.j.error : ''})`);
let t1 = await trip(a1.tripId);
ok(t1.view.trip.status === 'Loaded' && t1.view.trip.loading?.qty === 10000 && t1.view.trip.loading?.docNo === `ARM-${tag}-1`, `after post-fill the trip is «${t1.view.statusLabel}» with loading 10,000 L, document ARM-${tag}-1`);
let h = await hub(O.id);
ok(h.order.totals.loaded === 10000 && h.trips.find(x => x.id === a1.tripId)?.status === 'Loaded', `order hub: loaded ${h.order.totals.loaded}, trip «${h.trips.find(x => x.id === a1.tripId)?.statusLabel}»`);
ok((await listRow(a1.tripId))?.reconciliation.loaded === 10000, 'trips list: loaded 10,000');
ok((await opsRow(a1.tripNo))?.loaded === 10000, 'fill-operations report: the trip appears with loaded 10,000');
ok(t1.audit.some(a => a.action === 'بدء التنفيذ واعتماد التحميل' && (a.detail ?? '').includes('تقرير التعبئة')), 'trip audit: loading recorded from the fill report');

// re-sending the stage (offline queue) and the photo (same clientId) changes nothing
const pf2 = await stage(d1, rep.id, 'post-fill', { loadedQty: 10000, loadingDocNo: `ARM-${tag}-1` });
const dup = await photo(d1, rep.id, 'tank-pre-fill', pPre.clientId);
t1 = await trip(a1.tripId);
ok(pf2.s === 200 && dup.j?.duplicate === true && audits(t1, 'بدء التنفيذ واعتماد التحميل') === 1 && t1.view.trip.loading.qty === 10000, 're-sent post-fill stage + photo with the same clientId: one loading, no duplicate');

await photo(d1, rep.id, 'tank-arrival'); await photo(d1, rep.id, 'meter-before');
const mb = meter[V1.id], ma = mb + 9990;
const ar = await stage(d1, rep.id, 'arrival', { meterBefore: mb });
t1 = await trip(a1.tripId);
ok(ar.s === 200 && t1.view.trip.status === 'Arrived' && t1.view.trip.deliveries.length === 1, `arrival stage → trip «${t1.view.statusLabel}»`);

await photo(d1, rep.id, 'tank-post-unload'); const pAfter = await photo(d1, rep.id, 'meter-after');
const pu = await stage(d1, rep.id, 'post-unload', { meterAfter: ma, tankState: 'فارغ', receiptNo: `RC-${tag}-1`, received: 9990 });
meter[V1.id] = ma;
ok(pu.s === 200, `post-unload stage with readings + receipt saved (${pu.s}${pu.j?.error ? ' ' + pu.j.error : ''})`);
t1 = await trip(a1.tripId);
ok(t1.view.trip.status === 'AwaitingApproval' && t1.view.reconciliation.delivered === 9990 && t1.view.reconciliation.receipt === 9990, `after post-unload the trip is «${t1.view.statusLabel}»: delivered ${t1.view.reconciliation.delivered}, receipt ${t1.view.reconciliation.receipt}`);
h = await hub(O.id);
ok(h.order.totals.delivered === 9990 && h.order.totals.remaining === 10010, `order hub: delivered ${h.order.totals.delivered}, remaining ${h.order.totals.remaining}`);
const lr = await listRow(a1.tripId), op = await opsRow(a1.tripNo);
ok(lr?.reconciliation.delivered === 9990 && op?.computed === 9990 && op.receipt === 9990 && op.loadDifference === -10, `trips list delivered ${lr?.reconciliation.delivered}; fill-operations delivered ${op?.computed}, receipt ${op?.receipt}, difference ${op?.loadDifference}`);
const rdet = (await G(sup, `/api/fill-reports/${rep.id}`)).j;
ok(rdet.quantities.delivered === 9990 && rdet.quantities.loaded === 10000 && rdet.trip?.status === 'AwaitingApproval', `fill report shows the same quantities and the trip status «${rdet.trip?.statusLabel}»`);
const ldg = await ledger(V1);
ok(ldg.last === ma && ldg.readings.filter(r => r.tripId === a1.tripId).length === 2, 'meter ledger: the two unloading readings recorded once, on the trip');

// resend post-unload (same body) and the last photo → nothing changes
const pu2 = await stage(d1, rep.id, 'post-unload', { meterAfter: ma, tankState: 'فارغ', receiptNo: `RC-${tag}-1`, received: 9990 });
const dup2 = await photo(d1, rep.id, 'meter-after', pAfter.clientId);
t1 = await trip(a1.tripId);
ok(pu2.s === 200 && dup2.j?.duplicate === true && t1.view.trip.deliveries.length === 1 && t1.view.reconciliation.delivered === 9990 && audits(t1, 'تسجيل التسليم') === 1
  && (await ledger(V1)).readings.filter(r => r.tripId === a1.tripId).length === 2, 're-sent post-unload stage + photo: one delivery, ledger unchanged');

const sub = await P(d1, `/api/fill-reports/${rep.id}/submit`);
ok(sub.j?.status === 'Submitted', `report sent: «${sub.j?.status}»`);
const sub2 = await P(d1, `/api/fill-reports/${rep.id}/submit`);
const pu3 = await stage(d1, rep.id, 'post-unload', { meterAfter: ma, tankState: 'فارغ', receiptNo: `RC-${tag}-1`, received: 9990 });
t1 = await trip(a1.tripId);
ok(sub2.j?.status === 'Submitted' && pu3.s === 200 && t1.view.trip.deliveries.length === 1, 'submit and the last stage re-sent after sending (offline queue): no change');

const dash1 = (await G(sup, '/api/dashboard/summary')).j;
ok(dash1.loaded - dash0.loaded === 10000 && dash1.delivered - dash0.delivered === 9990, `dashboard: loaded +${dash1.loaded - dash0.loaded}, delivered +${dash1.delivered - dash0.delivered}`);

// one approval: the report's approval approves the trip
const ap = await P(sup, `/api/fill-reports/${rep.id}/approve`, { note: 'مطابق' });
t1 = await trip(a1.tripId);
ok(ap.j?.status === 'Approved' && ap.j.trip?.status === 'Approved' && t1.view.trip.status === 'Approved' && t1.view.trip.approvedBy, `«اعتماد العملية» on the report → report «${ap.j?.status}», trip «${t1.view.statusLabel}»`);
ok(t1.audit.some(a => a.action === 'اعتماد العملية') && ap.j.history.some(x => x.action === 'اعتماد تقرير التعبئة'), 'audit entries on both the trip and the report');
ok((await P(sup, `/api/fill-reports/${rep.id}/approve`, { note: 'مطابق' })).j?.status === 'Approved' && audits(await trip(a1.tripId), 'اعتماد العملية') === 1, 'approving again (retry) changes nothing');

// ════ 2. Mixed: trip 2 through the trip workflow first, then the report → no duplicate ══════════════════════════════════
const ms2 = meter[V2.id], me2 = ms2 + 10000;
const load2 = await P(d2, `/api/trips/${a2.tripId}/load`, { vehicleId: V2.id, qty: 10000, docNo: `ARM-${tag}-2`, odometer: 1000, meterStart: ms2, meterEnd: me2, capturedAt: new Date().toISOString() });
ok(load2.s === 200 && load2.j.trip.status === 'Loaded', 'old trip workflow still works: /load');
const rep2 = (await P(d2, '/api/fill-reports/start', { tripId: a2.tripId })).j;
await photo(d2, rep2.id, 'tank-pre-fill'); await stage(d2, rep2.id, 'pre-fill');
await photo(d2, rep2.id, 'tank-post-fill');
const pf22 = await stage(d2, rep2.id, 'post-fill', {});
let t2 = await trip(a2.tripId);
ok(pf22.s === 200 && pf22.j.stages.postFill.loadedQty === 10000 && pf22.j.stages.postFill.loadedFromTrip && audits(t2, 'بدء التنفيذ واعتماد التحميل') === 1 && t2.view.trip.loading.qty === 10000, 'report post-fill after /load: quantity taken from the trip, no second loading');
await P(d2, `/api/trips/${a2.tripId}/depart`);
await P(d2, `/api/trips/${a2.tripId}/arrive`, { location: C1.site, lat: 26.95, lng: 49.57 });
await photo(d2, rep2.id, 'tank-arrival'); await photo(d2, rep2.id, 'meter-before');
await stage(d2, rep2.id, 'arrival', { meterBefore: me2 });
t2 = await trip(a2.tripId);
ok(t2.view.trip.status === 'Arrived' && t2.view.trip.deliveries.length === 1, 'report arrival after /arrive: no second arrival');
await P(d2, `/api/trips/${a2.tripId}/unload`, { sealsOk: true });
const dl2 = await P(d2, `/api/trips/${a2.tripId}/deliver`, { meterBefore: me2, meterAfter: me2 + 9995, ticketNo: `TK-${tag}`, received: 9995, leftInTank: 0, returned: 0, receiptNo: `RC-${tag}-2`, hasMoreStops: false, capturedAt: new Date().toISOString() });
meter[V2.id] = me2 + 9995;
ok(dl2.s === 200 && dl2.j.trip.status === 'AwaitingApproval', `old trip workflow: /deliver → «${dl2.j.statusLabel}»`);
await photo(d2, rep2.id, 'tank-post-unload'); await photo(d2, rep2.id, 'meter-after');
const pu22 = await stage(d2, rep2.id, 'post-unload', { meterAfter: me2 + 9995, tankState: 'فارغ', receiptNo: `RC-${tag}-2`, received: 9995 });
t2 = await trip(a2.tripId);
ok(pu22.s === 200 && t2.view.trip.deliveries.length === 1 && t2.view.reconciliation.delivered === 9995 && audits(t2, 'تسجيل التسليم') === 1, 'report post-unload after /deliver: no second delivery');
const sub22 = (await P(d2, `/api/fill-reports/${rep2.id}/submit`)).j;
ok(sub22.status === 'Submitted', `report 2 sent: «${sub22.status}» (matches the trip)`);
// one approval the other way: approving the trip approves its sent report
const apt = await P(sup, `/api/trips/${a2.tripId}/approve`, { note: 'مطابق' });
const r2 = (await G(sup, `/api/fill-reports/${rep2.id}`)).j;
ok(apt.j?.trip?.status === 'Approved' && r2.status === 'Approved' && r2.history.some(x => x.action.startsWith('اعتماد تقرير التعبئة')), `trip «اعتماد العملية» → report «${r2.status}» (audited on the report)`);

h = await hub(O.id);
const T = h.order.totals;
ok(T.loaded === 20000 && T.delivered === 19985 && T.remaining === 15 && h.order.status === 'Delivered' && T.openTrips === 0, `order: loaded ${T.loaded}, delivered ${T.delivered}, remaining ${T.remaining}, «${h.order.statusLabel}», open trips ${T.openTrips}`);
const opsAll = (await G(sup, `/api/reports/fill-operations?customerId=${C1.id}`)).j.rows.filter(x => x.orderNo === O.no);
ok(opsAll.length === 2 && opsAll.reduce((s, x) => s + x.loaded, 0) === T.loaded && opsAll.reduce((s, x) => s + x.computed, 0) === T.delivered && opsAll.every(x => x.status === 'معتمدة'), 'fill-operations report: same loaded / delivered / approval as the order');
const dash2 = (await G(sup, '/api/dashboard/summary')).j;
ok(dash2.loaded - dash0.loaded === T.loaded && dash2.delivered - dash0.delivered === T.delivered, `dashboard: loaded +${dash2.loaded - dash0.loaded}, delivered +${dash2.delivered - dash0.delivered} = the order`);

// ════ 3. Partial delivery from the report → review; approval needs the written decision ═════════════════════════════════
const OP = await newOrder(8000, 'partial');
const ap3 = await dispatch(OP, V1, 8000);
const rp = (await P(d1, '/api/fill-reports/start', { tripId: ap3.tripId })).j;
for (const k of ['tank-pre-fill', 'tank-post-fill', 'tank-arrival', 'meter-before', 'tank-post-unload', 'meter-after']) await photo(d1, rp.id, k);
await stage(d1, rp.id, 'pre-fill'); await stage(d1, rp.id, 'post-fill', { loadedQty: 8000 });
const pmb = meter[V1.id];
await stage(d1, rp.id, 'arrival', { meterBefore: pmb });
const ppu = await stage(d1, rp.id, 'post-unload', { meterAfter: pmb + 5000, tankState: 'متبقٍ فيه وقود', outcome: 'Partial', outcomeReason: 'خزان العميل امتلأ', receiptNo: `RC-${tag}-P`, received: 5000 });
meter[V1.id] = pmb + 5000;
let t3 = await trip(ap3.tripId);
ok(ppu.s === 200 && t3.view.trip.status === 'UnderReview' && /تفريغ جزئي/.test(t3.view.trip.reviewReason ?? ''), `partial unloading → trip «${t3.view.statusLabel}»: ${t3.view.trip.reviewReason}`);
const subp = (await P(d1, `/api/fill-reports/${rp.id}/submit`)).j;
ok(subp.status === 'NeedsReview', `report «${subp.status}»: ${subp.reviewReasons}`);
const hp = await hub(OP.id);
ok(hp.order.totals.loaded === 8000 && hp.order.totals.delivered === 5000 && hp.order.totals.remaining === 3000, `order: loaded 8,000, delivered ${hp.order.totals.delivered}, remaining ${hp.order.totals.remaining}`);
ok((await P(sup, `/api/fill-reports/${rp.id}/approve`, {})).s === 400, 'approval without the review decision is refused (same rule as the trip)');
const app = await P(sup, `/api/fill-reports/${rp.id}/approve`, { note: 'تفريغ جزئي مقبول، الباقي في رحلة لاحقة' });
t3 = await trip(ap3.tripId);
ok(app.j?.status === 'Approved' && t3.view.trip.status === 'Approved' && t3.view.trip.resolution?.includes('تفريغ جزئي مقبول'), 'approval with the decision → report and trip approved, the decision kept on the trip');

// ════ 4. Mixed with a different quantity → flagged; «إعادة للسائق» puts the trip under review ═════════════════════════════
const OM = await newOrder(6000, 'mixed');
const am = await dispatch(OM, V1, 6000);
const lms = meter[V1.id];
await P(d1, `/api/trips/${am.tripId}/load`, { vehicleId: V1.id, qty: 6000, docNo: `ARM-${tag}-M`, odometer: 1000, meterStart: lms, meterEnd: lms + 6000, capturedAt: new Date().toISOString() });
const rm = (await P(d1, '/api/fill-reports/start', { tripId: am.tripId })).j;
for (const k of ['tank-pre-fill', 'tank-post-fill', 'tank-arrival', 'meter-before']) await photo(d1, rm.id, k);
await stage(d1, rm.id, 'pre-fill'); await stage(d1, rm.id, 'post-fill', { loadedQty: 6500 });
await stage(d1, rm.id, 'arrival', { meterBefore: lms + 6000 });
let t4 = await trip(am.tripId);
ok(t4.view.trip.loading.qty === 6000 && t4.view.trip.status === 'Arrived' && audits(t4, 'بدء التنفيذ واعتماد التحميل') === 1, 'report with a different loaded quantity does not change the trip loading (6,000 kept); arrival recorded once');
for (const k of ['tank-post-unload', 'meter-after']) await photo(d1, rm.id, k);
await stage(d1, rm.id, 'post-unload', { meterAfter: lms + 11995, tankState: 'فارغ', receiptNo: `RC-${tag}-M`, received: 5995 });
meter[V1.id] = lms + 11995;
t4 = await trip(am.tripId);
const subm = (await P(d1, `/api/fill-reports/${rm.id}/submit`)).j;
ok(t4.view.trip.status === 'AwaitingApproval' && subm.status === 'NeedsReview' && /تختلف عن سند التحميل/.test(subm.reviewReasons ?? ''), `trip «${t4.view.statusLabel}», report flagged: ${subm.reviewReasons}`);
const ret = await P(sup, `/api/fill-reports/${rm.id}/return`, { note: 'الكمية المحمّلة لا تطابق سند التحميل، صحّحها' });
t4 = await trip(am.tripId);
ok(ret.j?.status === 'Returned' && t4.view.trip.status === 'UnderReview' && (t4.view.trip.reviewReason ?? '').includes('أُعيد تقرير التعبئة'), `«إعادة للسائق» → report «${ret.j?.status}», trip «${t4.view.statusLabel}»`);
ok((await P(sup, `/api/trips/${am.tripId}/resolve`, { note: 'اعتماد قبل التصحيح' })).s === 400, 'the trip cannot be approved while its report is back with the driver');
await stage(d1, rm.id, 'post-fill', { loadedQty: 6000 });
const resub = (await P(d1, `/api/fill-reports/${rm.id}/submit`)).j;
t4 = await trip(am.tripId);
ok(resub.status === 'Submitted' && t4.view.trip.loading.qty === 6000 && t4.view.trip.deliveries.length === 1, 'driver corrects and re-sends: report clean, trip loading/delivery unchanged');
const apm = await P(sup, `/api/trips/${am.tripId}/resolve`, { note: 'صحّح السائق الكمية، مطابق' });
const rmd = (await G(sup, `/api/fill-reports/${rm.id}`)).j;
ok(apm.j?.trip?.status === 'Approved' && rmd.status === 'Approved', 'one decision on the trip approves the trip and the re-sent report');

// ════ 5. Permissions ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
ok((await P(d1, `/api/fill-reports/${rep.id}/approve`, { note: 'x' })).s === 403, 'a driver cannot approve');
