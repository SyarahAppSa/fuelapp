// «طلب من البداية للنهاية»: one customer order of 20,000 L split across two trucks, driven exactly as the driver app does it
// (fill report start → tank photos + meter photos → stages → submit, plus the trip workflow load/depart/arrive/unload/deliver with receipt),
// then operations review and approval. For the same order no. the script compares requested / loaded / delivered / remaining / difference /
// flag / status on every screen that shows them: order hub, orders list, each trip, fill report (detail + list), «توثيق التعبئة»,
// the fill-operations report and the dashboard, and prints one comparison table per order.
// Also: partial delivery, a difference beyond tolerance (and two differences that cancel out), a truck without a meter,
// a photo without location, offline capture uploaded late (same record, no duplicate), re-sending the same photo (clientId)
// and re-sending after «إعادة للسائق».
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5005 node tests/order-e2e.mjs
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { call as rawCall, token, nextCode, B, PASS } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const near = (a, b) => a != null && b != null && Math.abs(Number(a) - Number(b)) < 0.001;

const admin = await token('admin'), sup = await token('supervisor'), d1 = await token('driver1'), d2 = await token('driver2');
ok(admin && sup && d1 && d2, 'sign in admin, supervisor and both drivers');
const vehicles = (await G(admin, '/api/master/vehicles')).j, customers = (await G(admin, '/api/master/customers')).j, stations = (await G(admin, '/api/master/stations')).j;
const V1 = vehicles.find(v => v.plate === 'ر ط أ 4821'), V2 = vehicles.find(v => v.plate === 'ب ح د 1307');
const C1 = customers.find(c => c.name === 'مقاولات الجبيل');
const aramco = stations.find(s => s.type === 'Aramco');
const tol = (q) => Math.max(20, (q ?? 0) * 0.3 / 100);

// ── meters: running readings per truck (the second truck's baseline is recorded and approved first) ──────────────────
const meter = { [V1.id]: (await G(admin, `/api/meters/${V1.meterId}/ledger`)).j.last ?? 125000 };
let m2 = (await G(admin, `/api/meters/${V2.meterId}/ledger`)).j;
if (m2.last == null) {
  await P(admin, `/api/meters/${V2.meterId}/baseline`, { reading: 50000 }); await P(sup, `/api/meters/${V2.meterId}/approve-baseline`);
  m2 = (await G(admin, `/api/meters/${V2.meterId}/ledger`)).j;
}
meter[V2.id] = m2.last;
ok(meter[V1.id] != null && meter[V2.id] != null && !m2.baselinePending, `both trucks have an approved meter reading (${meter[V1.id]}, ${meter[V2.id]})`);

// ── photos exactly as the app sends them (multipart, clientId, capturedAt, location or the reason it is missing) ─────
const jpeg = () => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1]), Buffer.from(Array.from({ length: 300 }, () => Math.random() * 256 | 0)), Buffer.from([0xFF, 0xD9])]);
const sent = {};
async function pace(tok) { const s = (sent[tok] ??= []); while (s.length && Date.now() - s[0] > 61000) s.shift(); if (s.length >= 28) { await new Promise(r => setTimeout(r, 61000 - (Date.now() - s[0]))); return pace(tok); } s.push(Date.now()); }
async function photo(tok, id, kind, { clientId = randomUUID(), capturedAt = new Date(), lat = 26.95, lng = 49.57, note } = {}) {
  await pace(tok);
  const f = new FormData(); f.append('file', new Blob([jpeg()], { type: 'image/jpeg' }), 'p.jpg'); f.append('kind', kind); f.append('clientId', clientId);
  f.append('capturedAt', capturedAt.toISOString());
  if (lat != null) { f.append('lat', String(lat)); f.append('lng', String(lng)); } else if (note) f.append('locationNote', note);
  const r = await fetch(`${B}/api/fill-reports/${id}/photos`, { method: 'POST', headers: { authorization: 'Bearer ' + tok }, body: f });
  return { s: r.status, j: await r.json().catch(() => null), clientId };
}
const stage = (tok, id, st, body = {}) => P(tok, `/api/fill-reports/${id}/stages/${st}`, body);

/**
 * One truck, driver side, in the order the driver lives it: open the report and photograph the empty tank, load at the station
 * (trip «load» with the loading meter), photograph after filling + loading document and confirm the loaded quantity, depart, arrive,
 * photograph the full tank and the secret meter, check seals, unload and record the delivery with the customer's receipt,
 * photograph the empty tank and the meter, confirm the last stage and send the report.
 */
async function runTrip(tok, tripId, v, { loaded, reportLoaded = loaded, delivered, received = delivered, left = 0, outcome = 'Full', outcomeReason, tankState = 'فارغ', photoOpts = {}, docNo }) {
  const out = { photos: {} };
  const rep = (await P(tok, '/api/fill-reports/start', { tripId })).j;
  out.rep = rep;
  const shot = async (kind) => { out.photos[kind] = await photo(tok, rep.id, kind, photoOpts[kind] ?? {}); return out.photos[kind]; };
  await shot('tank-pre-fill'); await stage(tok, rep.id, 'pre-fill');
  const ms = meter[v.id], me = ms + loaded;
  out.load = await P(tok, `/api/trips/${tripId}/load`, { vehicleId: v.id, qty: loaded, docNo: docNo ?? `ARM-${tag}-${tripId.slice(0, 4)}`, odometer: 1000, meterStart: ms, meterEnd: me, capturedAt: new Date().toISOString() });
  meter[v.id] = me;
  await shot('tank-post-fill'); await shot('loading-doc');
  out.postFill = await stage(tok, rep.id, 'post-fill', { loadedQty: reportLoaded, loadingDocNo: docNo ?? `ARM-${tag}-${tripId.slice(0, 4)}` });
  out.depart = await P(tok, `/api/trips/${tripId}/depart`);
  out.arrive = await P(tok, `/api/trips/${tripId}/arrive`, { location: C1.site, lat: 26.95, lng: 49.57 });
  await shot('tank-arrival'); await shot('meter-before');
  const mb = meter[v.id], ma = mb + delivered;
  await stage(tok, rep.id, 'arrival', { meterBefore: mb });
  out.unload = await P(tok, `/api/trips/${tripId}/unload`, { sealsOk: true });
  out.deliver = await P(tok, `/api/trips/${tripId}/deliver`, { meterBefore: mb, meterAfter: ma, ticketNo: `TK-${tag}`, received, leftInTank: left, returned: 0, receiptNo: `RC-${tag}-${tripId.slice(0, 4)}`, hasMoreStops: false, capturedAt: new Date().toISOString() });
  meter[v.id] = ma;
  await shot('tank-post-unload'); await shot('meter-after');
  out.postUnload = await stage(tok, rep.id, 'post-unload', { meterAfter: ma, tankState, outcome, outcomeReason });
  out.submit = await P(tok, `/api/fill-reports/${rep.id}/submit`);
  return out;
}

async function newOrder(qty, note) {
  const r = await P(sup, '/api/orders', { customerId: C1.id, type: 'TransportAndSupply', product: 'ديزل', qtyRequested: qty, priority: 'Scheduled', customerRef: `PO-${tag}-${note}`, transportRatePerLiter: 0.12, fuelPricePerLiter: 1.7 });
  await attachRequiredDocs(sup, r.j.order.id);   // «أمر الشراء من العميل» is required before dispatch
  return r.j.order;
}
async function dispatch(o, v, qty, extra = {}) {
  const r = await P(sup, `/api/orders/${o.id}/trips`, { vehicleId: v.id, stationId: aramco.id, sourceRef: `AR-${tag}-${o.no.slice(-4)}`, qty, ...extra });
  return r.j;
}

// ── comparison: the same order no. on every screen ────────────────────────────────────────────────────────────────
const fmt = (v) => v == null ? '—' : typeof v === 'number' ? v.toLocaleString('en-US') : String(v);
async function screens(orderId) {
  const hub = (await G(sup, `/api/orders/${orderId}`)).j;
  const o = hub.order, no = o.no;
  const listRow = (await G(sup, `/api/orders?q=${encodeURIComponent(no)}`)).j.items.find(x => x.id === orderId);
  const trips = [];
  for (const t of hub.trips) {
    const tv = (await G(sup, `/api/trips/${t.id}`)).j.view;
    const rep = t.fillReport ? (await G(sup, `/api/fill-reports/${t.fillReport.id}`)).j : null;
    const repRow = t.fillReport ? (await G(sup, `/api/fill-reports?q=${encodeURIComponent(t.no)}`)).j.items.find(x => x.id === t.fillReport.id) : null;
    const ld = (await G(sup, `/api/fill-reports/loading?q=${encodeURIComponent(t.no)}`)).j.items?.find(x => x.tripNo === t.no);
    const ops = (await G(sup, `/api/reports/fill-operations?customerId=${C1.id}`)).j.rows.find(x => x.no === t.no);
    trips.push({ t, tv, rep, repRow, ld, ops });
  }
  return { hub, o, listRow, trips };
}
function table(title, s) {
  const rows = [];
  const T = s.o.totals;
  rows.push({ screen: 'المركز: الطلب', ref: s.o.no, requested: T.requested, loaded: T.loaded, delivered: T.delivered, receipt: T.receipt, remaining: T.remaining, difference: T.difference, flag: T.differenceFlag, status: s.o.statusLabel });
  rows.push({ screen: 'قائمة الطلبات', ref: s.listRow?.no, requested: s.listRow?.totals.requested, loaded: s.listRow?.totals.loaded, delivered: s.listRow?.totals.delivered, receipt: s.listRow?.totals.receipt, remaining: s.listRow?.totals.remaining, difference: s.listRow?.totals.difference, flag: s.listRow?.totals.differenceFlag, status: s.listRow?.statusLabel });
  for (const x of s.trips) {
    rows.push({ screen: '  المركز: رحلة', ref: x.t.no, requested: x.t.qtyRequested, loaded: x.t.loaded, delivered: x.t.delivered, receipt: x.t.receipt, remaining: null, difference: x.t.difference, flag: x.t.differenceFlag, status: x.t.statusLabel });
    const c = x.tv.reconciliation;
    rows.push({ screen: '  الرحلة (المطابقة)', ref: x.tv.trip.no, requested: x.tv.trip.qtyRequested, loaded: c.loaded, delivered: c.delivered, receipt: c.receipt, remaining: c.leftInTank, difference: c.difference, flag: c.differenceFlag, status: x.tv.statusLabel });
    if (x.rep) rows.push({ screen: '  تقرير التعبئة', ref: x.rep.no, requested: x.rep.quantities.requested, loaded: x.rep.quantities.loaded, delivered: x.rep.quantities.delivered, receipt: null, remaining: null, difference: x.rep.quantities.difference, flag: x.repRow?.flagged, status: x.rep.status });
    if (x.ld) rows.push({ screen: '  توثيق التعبئة', ref: x.ld.orderNo, requested: x.ld.qtyRequested, loaded: x.ld.loadedQty, delivered: null, receipt: null, remaining: null, difference: null, flag: x.ld.status === 'NeedsReview', status: x.ld.statusLabel });
    if (x.ops) rows.push({ screen: '  تقرير عمليات التعبئة', ref: x.ops.no, requested: null, loaded: x.ops.loaded, delivered: x.ops.computed, receipt: x.ops.receipt, remaining: null, difference: x.ops.loadDifference, flag: x.ops.differenceFlag, status: x.ops.status });
  }
  console.log(`\n── ${title}: ${s.o.no}`);
  console.table(rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, fmt(v)]))));
}

const dash0 = (await G(sup, '/api/dashboard/summary')).j;

// ════ 1. The full order: 20,000 L on two trucks ═══════════════════════════════════════════════════════════════════════
const O1 = await newOrder(20000, 'main');
ok(O1?.status === 'New' && O1.qtyRequested === 20000, `order ${O1?.no} created: 20,000 L, status «${O1?.statusLabel}»`);
const a1 = await dispatch(O1, V1, 12000), a2 = await dispatch(O1, V2, 8000);
ok(a1.tripNo && a2.tripNo && a2.warnings.every(w => !w.includes('تتجاوز')), `two trips dispatched: ${a1.tripNo} (12,000 L, ${V1.plate}) and ${a2.tripNo} (8,000 L, ${V2.plate}); planned = requested, no excess warning`);
let s1 = await screens(O1.id);
ok(s1.o.status === 'Planned' && s1.o.totals.planned === 20000 && s1.o.totals.toDispatch === 0 && s1.o.totals.remaining === 20000, `hub before execution: «${s1.o.statusLabel}», planned 20,000, remaining 20,000`);
ok((await G(d1, '/api/fill-reports/mine')).j.find(x => x.tripId === a1.tripId)?.orderNo === O1.no && (await G(d2, '/api/fill-reports/mine')).j.find(x => x.tripId === a2.tripId)?.orderNo === O1.no, 'each driver sees his trip with the order no. in the app');

// truck 1: clean, but «إعادة للسائق» once for the meter photo
const r1 = await runTrip(d1, a1.tripId, V1, { loaded: 12000, delivered: 11990 });
ok(r1.load.s === 200 && r1.deliver.s === 200 && r1.submit.s === 200, `truck 1 executed through the trip API and the fill report (load ${r1.load.s}, deliver ${r1.deliver.s}, submit ${r1.submit.s})`);
ok(r1.deliver.j.trip.status === 'AwaitingApproval' && r1.submit.j.status === 'Submitted', `truck 1: trip «${r1.deliver.j.statusLabel}», report «${r1.submit.j.status}» (−10 L within tolerance)`);
let mid = await screens(O1.id);
ok(mid.o.status === 'InProgress' && mid.o.totals.delivered === 11990 && mid.o.totals.remaining === 8010, `after truck 1: order «${mid.o.statusLabel}», delivered 11,990, remaining ${mid.o.totals.remaining}`);

// operations return the report for the meter photo; the driver re-sends (the app re-sends the old clientId too, from its queue)
const ret = await P(sup, `/api/fill-reports/${r1.rep.id}/return`, { note: 'صورة العداد بعد التفريغ غير واضحة، أعد تصويرها' });
ok(ret.j.status === 'Returned', 'operations return truck 1’s report to the driver («إعادة للسائق»)');
// one approval for the operation: a returned report means the trip is no longer ready to approve → «تحت المراجعة» until a written decision
ok((await G(sup, `/api/trips/${a1.tripId}`)).j.view.trip.status === 'UnderReview', 'the returned report puts truck 1’s trip «تحت المراجعة»');
const again = await photo(d1, r1.rep.id, 'meter-after', { clientId: r1.photos['meter-after'].clientId });
ok(again.j?.duplicate === true && again.j.id === r1.photos['meter-after'].j.id, 'the old photo re-sent from the offline queue (same clientId) is recognised, not stored again');
const newer = await photo(d1, r1.rep.id, 'meter-after');
await stage(d1, r1.rep.id, 'post-unload', { meterAfter: meter[V1.id], tankState: 'فارغ' });
const resub = await P(d1, `/api/fill-reports/${r1.rep.id}/submit`);
const resub2 = await P(d1, `/api/fill-reports/${r1.rep.id}/submit`);
ok(newer.s === 200 && resub.j.status === 'Submitted' && resub2.j.status === 'Submitted' && resub.j.id === r1.rep.id, 'driver retakes the photo and sends again: same report, sent once (a second send changes nothing)');
ok(resub.j.photos.find(p => p.kind === 'meter-after').retakes === 1 && resub.j.quantities.delivered === 11990, 'old meter photo kept as history (1 retake), quantities unchanged');
const mineAfter = (await G(d1, '/api/fill-reports/mine')).j.filter(x => x.tripId === a1.tripId);
ok(mineAfter.length === 1 && mineAfter[0].report.id === r1.rep.id, 'the driver still has one record for the trip');

// truck 2: one photo without location, one captured offline and uploaded 40 minutes later
const offlineAt = new Date(Date.now() - 40 * 60000);
const r2 = await runTrip(d2, a2.tripId, V2, { loaded: 8000, delivered: 7995, photoOpts: { 'tank-arrival': { lat: null, note: 'GPS غير متاح داخل موقع العميل' }, 'tank-pre-fill': { capturedAt: offlineAt } } });
ok(r2.deliver.s === 200 && r2.submit.s === 200 && r2.deliver.j.trip.status === 'AwaitingApproval', `truck 2 executed (trip «${r2.deliver.j.statusLabel}», report «${r2.submit.j.status}»)`);
const lateRetry = await photo(d2, r2.rep.id, 'tank-pre-fill', { clientId: r2.photos['tank-pre-fill'].clientId, capturedAt: offlineAt });
ok(lateRetry.j?.duplicate === true, 'the offline photo sent a second time by the queue is the same record (duplicate: true)');
const ld2 = (await G(sup, `/api/fill-reports/${r2.rep.id}/loading`)).j;
const pre = ld2.slots.find(x => x.kind === 'tank-pre-fill');
ok(pre.versions.length === 1 && pre.versions[0].lateMinutes >= 39 && new Date(pre.versions[0].capturedAt) < new Date(pre.versions[0].uploadedAt), `offline photo: one version, captured ${pre.versions[0].lateMinutes} min before upload («وصلت بعد …»)`);
const arr = ld2.slots.find(x => x.kind === 'tank-arrival').versions[0];
ok(arr.lat == null && arr.locationNote === 'GPS غير متاح داخل موقع العميل', 'photo without location keeps the driver’s reason');
ok(ld2.record.status === 'NeedsReview' && ld2.record.reasons.some(x => x.includes('بدون موقع')), `«توثيق التعبئة» flags the photo without location: ${ld2.record.reasons.join('؛ ')}`);
const rep2 = (await G(sup, `/api/fill-reports/${r2.rep.id}`)).j;
ok(rep2.photos.find(p => p.kind === 'tank-arrival').locationNote === 'GPS غير متاح داخل موقع العميل', 'the fill report detail shows the same reason on the same photo');

// review and approval
let s = await screens(O1.id);
ok(s.o.status === 'Delivered' && s.o.totals.delivered === 19985 && s.o.totals.loaded === 20000, `both trucks unloaded → order «${s.o.statusLabel}»: loaded 20,000, delivered 19,985 (−15 L within tolerance)`);
// one approval per operation (report ⇄ trip): truck 1 from the report (its trip is under review since the return: the note is the decision),
// truck 2 from the trip (its sent report is approved with it)
const ap1 = await P(sup, `/api/fill-reports/${r1.rep.id}/approve`, { note: 'أُعيد تصوير العداد، مطابق' });
ok(ap1.j.status === 'Approved' && ap1.j.trip?.status === 'Approved', `«اعتماد العملية» on fill report ${r1.rep.no} approves it and trip ${a1.tripNo}`);
const ap2 = await P(sup, `/api/trips/${a2.tripId}/approve`, { note: 'الصورة بدون موقع داخل موقع العميل، مقبولة' });
ok(ap2.j.trip?.status === 'Approved' && (await G(sup, `/api/fill-reports/${r2.rep.id}`)).j.status === 'Approved', `«اعتماد العملية» on trip ${a2.tripNo} approves it and fill report ${r2.rep.no}`);
s = await screens(O1.id);
table('الطلب الكامل (20,000 لتر على رحلتين)', s);
const T = s.o.totals;
ok(T.requested === 20000 && T.loaded === 20000 && T.delivered === 19985 && T.receipt === 19985 && T.remaining === 15 && T.trips === 2 && T.openTrips === 0, `order totals: requested 20,000 · loaded ${T.loaded} · delivered ${T.delivered} · receipt ${T.receipt} · remaining ${T.remaining}`);
ok(s.listRow.totals.delivered === T.delivered && s.listRow.totals.remaining === T.remaining && s.listRow.status === s.o.status, 'orders list shows the same totals and status as the hub');
ok(s.trips.reduce((a, x) => a + x.t.loaded, 0) === T.loaded && s.trips.reduce((a, x) => a + x.t.delivered, 0) === T.delivered, 'sum of the trips in the hub = order totals');
for (const x of s.trips) {
  const c = x.tv.reconciliation, n = x.t.no;
  ok(x.tv.orderNo === s.o.no && x.rep.orderNo === s.o.no && x.ld.orderNo === s.o.no, `${n}: trip, fill report and «توثيق التعبئة» all carry order no. ${s.o.no}`);
  ok(near(c.loaded, x.t.loaded) && near(x.rep.quantities.loaded, x.t.loaded) && near(x.ld.loadedQty, x.t.loaded) && near(x.ops.loaded, x.t.loaded), `${n}: loaded ${x.t.loaded} identical in hub, trip, fill report, «توثيق التعبئة» and the fill-operations report`);
  ok(near(c.delivered, x.t.delivered) && near(x.rep.quantities.delivered, x.t.delivered) && near(x.ops.computed, x.t.delivered), `${n}: delivered ${x.t.delivered} identical in hub, trip, fill report and the fill-operations report`);
  ok(near(x.t.difference, x.rep.quantities.difference) && near(x.ops.loadDifference, x.t.difference), `${n}: difference loaded→delivered ${x.t.difference} identical in hub, fill report and the fill-operations report`);
  ok(x.t.differenceFlag === false && x.tv.reconciliation.differenceFlag === false && x.repRow.flagged === false && x.ops.differenceFlag === false, `${n}: no difference flag anywhere`);
  ok(x.t.status === 'Approved' && x.ops.status === 'معتمدة' && x.rep.status === 'Approved' && x.t.fillReport.status === 'Approved', `${n}: approval reflected in the hub, the trip, the report and the fill-operations report`);
}
ok(s.o.status === 'Delivered' && s.o.totals.differenceFlag === false, `after approval the order stays «${s.o.statusLabel}» (closing is a manual step with a reason)`);
const cl = await P(sup, `/api/orders/${O1.id}/close`, { reason: 'تم التوريد واعتماد الرحلتين' });
ok(cl.j.order?.status === 'Closed' && cl.j.order.totals.delivered === 19985, `ops close the order → «${cl.j.order?.statusLabel}», totals unchanged`);

// ════ 2. Partial delivery: one truck brings part of its load back ═══════════════════════════════════════════════════
const O2 = await newOrder(10000, 'partial');
const b1 = await dispatch(O2, V1, 6000), b2 = await dispatch(O2, V2, 4000);
const q1 = await runTrip(d1, b1.tripId, V1, { loaded: 6000, delivered: 6000 });
const q2 = await runTrip(d2, b2.tripId, V2, { loaded: 4000, delivered: 2500, left: 1500, outcome: 'Partial', outcomeReason: 'خزان العميل امتلأ', tankState: 'متبقي 1500 لتر' });
ok(q2.deliver.s === 200 && q2.submit.j.status === 'NeedsReview' && /تفريغ جزئي/.test(q2.submit.j.reviewReasons), `partial truck: delivered 2,500 of 4,000 (1,500 L documented as left in the tank); report «بحاجة إلى مراجعة»: ${q2.submit.j.reviewReasons}`);
let sp = await screens(O2.id);
table('تسليم جزئي', sp);
ok(sp.o.status === 'InProgress' && sp.o.totals.delivered === 8500 && sp.o.totals.remaining === 1500 && sp.o.totals.openTrips === 0, `order stays «${sp.o.statusLabel}» with remaining ${sp.o.totals.remaining} L although both trips finished`);
const pt = sp.trips.find(x => x.t.id === b2.tripId);
ok(pt.t.status === 'UnderReview' && pt.ops.status === 'تحت المراجعة' && /تفريغ جزئي/.test(pt.tv.trip.reviewReason), `partial trip goes to review on the trip side too («${pt.t.statusLabel}»: ${pt.tv.trip.reviewReason}), like its fill report`);
ok(pt.t.difference === -1500 && pt.rep.quantities.difference === -1500 && pt.ops.loadDifference === -1500 && pt.tv.reconciliation.difference === -1500, 'partial trip: difference −1,500 the same in hub, trip, fill report and fill-operations');
ok(pt.t.differenceFlag && pt.tv.reconciliation.differenceFlag && pt.ops.differenceFlag && pt.repRow.flagged && sp.o.totals.differenceFlag, `partial trip: −1,500 L flagged on every screen (hub ${pt.t.differenceFlag}, trip ${pt.tv.reconciliation.differenceFlag}, report list ${pt.repRow.flagged}, fill-operations ${pt.ops.differenceFlag}, order ${sp.o.totals.differenceFlag})`);
ok(sp.o.totals.differenceFlag === sp.trips.some(x => x.t.differenceFlag), 'order flag = any of its trips flagged');

// ════ 3. Difference beyond tolerance, and two differences that cancel out ════════════════════════════════════════════
const O3 = await newOrder(5000, 'diff');
const c1 = await dispatch(O3, V1, 5000);
const x1 = await runTrip(d1, c1.tripId, V1, { loaded: 5000, delivered: 4700 });
ok(x1.deliver.j.trip.status === 'UnderReview' && x1.submit.j.status === 'NeedsReview', `−300 L (tolerance ${tol(5000)}): trip «${x1.deliver.j.statusLabel}», fill report «بحاجة إلى مراجعة»`);
const sd = await screens(O3.id);
table('فرق كمية خارج الحد', sd);
const dt = sd.trips[0];
ok(dt.t.difference === -300 && dt.rep.quantities.difference === -300 && dt.ops.loadDifference === -300, `difference −300 shown the same in hub (${dt.t.difference}), fill report (${dt.rep.quantities.difference}) and fill-operations (${dt.ops.loadDifference})`);
ok(dt.t.differenceFlag && dt.tv.reconciliation.differenceFlag && dt.repRow.flagged && dt.ops.differenceFlag && sd.o.totals.differenceFlag, 'flag raised on every screen: hub trip, trip, fill report list, fill-operations report and the order');
ok(sd.o.status === 'InProgress' && sd.o.totals.remaining === 300, `order «${sd.o.statusLabel}», remaining ${sd.o.totals.remaining} (delivered 4,700 of 5,000)`);
const res = await P(sup, `/api/trips/${c1.tripId}/resolve`, { note: 'تسرب مثبت؛ يُحمّل على السائق' });
ok(res.j.trip?.status === 'Approved', 'supervisor resolves the review with a written decision');
const sd2 = await screens(O3.id);
ok(sd2.trips[0].t.differenceFlag && sd2.o.totals.differenceFlag && sd2.trips[0].ops.differenceFlag, 'after the decision the difference stays visible (flag kept for the record)');

const O4 = await newOrder(10000, 'cancel-out');
const e1 = await dispatch(O4, V1, 5000), e2 = await dispatch(O4, V2, 5000);
await runTrip(d1, e1.tripId, V1, { loaded: 5000, delivered: 5100, received: 5100 });
await runTrip(d2, e2.tripId, V2, { loaded: 5000, delivered: 4900, received: 4900 });
const sc = await screens(O4.id);
table('فرقان يلغي أحدهما الآخر', sc);
ok(sc.trips.every(x => x.t.status === 'UnderReview' && x.t.differenceFlag), 'each truck is +100 / −100 L beyond tolerance → both trips under review and flagged');
ok(sc.o.totals.difference === 0 && sc.o.totals.differenceFlag === true, `order net difference ${sc.o.totals.difference} but the order is still flagged (${sc.o.totals.differenceFlag}) because its trips are`);

// ════ 4. A truck without a secret meter: delivered = the customer's receipt everywhere ═════════════════════════════
const plain = (await P(admin, '/api/master/vehicles', { plate: `ن ق ل ${tag.slice(0, 4)}`, capacity: 8000 })).j;
await P(admin, `/api/assignments/vehicles/${plain.id}`, { driverId: (await G(d2, '/api/me')).j.driverId });
const O5 = await newOrder(3000, 'nometer');
const f1 = await dispatch(O5, plain, 3000, { overrideReason: 'شاحنة جديدة؛ الوثائق قيد الرفع' });
ok(f1.tripNo, `dispatched ${f1.tripNo} on a truck without a meter`);
await P(d2, `/api/trips/${f1.tripId}/load`, { vehicleId: plain.id, qty: 3000, docNo: `ARM-${tag}-NM`, odometer: 10 });
await P(d2, `/api/trips/${f1.tripId}/depart`); await P(d2, `/api/trips/${f1.tripId}/arrive`, { location: C1.site }); await P(d2, `/api/trips/${f1.tripId}/unload`, { sealsOk: true });
const nm = await P(d2, `/api/trips/${f1.tripId}/deliver`, { received: 2990, leftInTank: 0, returned: 0, receiptNo: `RC-${tag}-NM`, hasMoreStops: false });
ok(nm.s === 200 && nm.j.trip.status === 'UnderReview' && /بدون عداد/.test(nm.j.trip.reviewReason), `no meter → review: ${nm.j.trip.reviewReason}`);
const sn = await screens(O5.id);
table('شاحنة بدون عداد', sn);
const nt = sn.trips[0];
ok(nt.t.delivered === 2990 && nt.tv.reconciliation.delivered === 2990 && nt.ops.computed === 2990 && sn.o.totals.delivered === 2990, `delivered by receipt 2,990 the same in hub (${nt.t.delivered}), trip (${nt.tv.reconciliation.delivered}) and fill-operations (${nt.ops.computed})`);
ok(nt.tv.reconciliation.difference === -10 && nt.t.difference === -10 && nt.ops.loadDifference === -10 && nt.tv.reconciliation.unsettled === 10, `difference −10 the same on hub, trip and fill-operations (unsettled ${nt.tv.reconciliation.unsettled})`);
ok(nt.t.differenceFlag === false && nt.tv.reconciliation.differenceFlag === false && nt.ops.differenceFlag === false && sn.o.totals.differenceFlag === false && nt.ops.difference == null, 'within tolerance: not flagged anywhere; no meter-vs-receipt difference without a meter');

// ════ 4b. The fill report tells a different story than the trip (typed loaded qty / meter readings) ═══════════════════
const O6 = await newOrder(3000, 'mismatch');
const g1 = await dispatch(O6, V1, 3000);
const mm = await runTrip(d1, g1.tripId, V1, { loaded: 3000, reportLoaded: 2700, delivered: 3000 });
ok(mm.submit.j.status === 'NeedsReview' && /تختلف عن سند التحميل في الرحلة/.test(mm.submit.j.reviewReasons), `report says 2,700 loaded, the trip's loading document 3,000 → report «بحاجة إلى مراجعة»: ${mm.submit.j.reviewReasons}`);
const sm = await screens(O6.id);
table('تقرير يخالف الرحلة', sm);
const mmx = sm.trips[0];
ok(mmx.ld.status === 'NeedsReview' && mmx.ld.reasons.some(x => x.includes('تختلف عن سند التحميل')) && mmx.repRow.flagged, `«توثيق التعبئة» flags the same mismatch (${mmx.ld.statusLabel}): the report and its loading record no longer disagree silently`);
const gx = (await call(d1, 'POST', '/api/fill-reports/start', { tripId: (await dispatch(O6, V1, 100)).tripId })).j;
await photo(d1, gx.id, 'tank-pre-fill'); await stage(d1, gx.id, 'pre-fill');
const tq = (await G(d1, '/api/trips?size=5')).j.items.find(x => x.trip.id === gx.tripId);
await P(d1, `/api/trips/${gx.tripId}/load`, { vehicleId: V1.id, qty: 100, docNo: `ARM-${tag}-P`, odometer: 1, meterStart: meter[V1.id], meterEnd: meter[V1.id] + 100 }); meter[V1.id] += 100;
await photo(d1, gx.id, 'tank-post-fill');
const pf = await stage(d1, gx.id, 'post-fill', {});
ok(tq && pf.s === 200 && pf.j.stages.postFill.loadedQty === 100 && pf.j.stages.postFill.loadedFromTrip === true, 'report started before loading: «بعد التعبئة» takes the loaded quantity from the trip’s loading record when the driver leaves it empty');

// ════ 5. Dashboard: the period totals move by exactly what these orders loaded and delivered ═══════════════════════════
const dash1 = (await G(sup, '/api/dashboard/summary')).j;
const all = [s, sp, sd2, sc, sn, await screens(O6.id)];
const L = all.reduce((a, x) => a + x.o.totals.loaded, 0), D = all.reduce((a, x) => a + x.o.totals.delivered, 0);
console.log(`\n── لوحة المعلومات: المحمّل +${dash1.loaded - dash0.loaded} (الطلبات ${L}) · المسلّم +${dash1.delivered - dash0.delivered} (الطلبات ${D}) · العمليات +${dash1.operations - dash0.operations}`);
ok(dash1.loaded - dash0.loaded === L, `dashboard loaded grew by ${dash1.loaded - dash0.loaded} = sum loaded of the orders (${L})`);
ok(dash1.delivered - dash0.delivered === D, `dashboard delivered grew by ${dash1.delivered - dash0.delivered} = sum delivered of the orders (${D})`);
ok(dash1.operations - dash0.operations === 10, `dashboard operations +${dash1.operations - dash0.operations} (10 loaded trips)`);
const cust = dash1.byCustomer.find(x => x.label === C1.name)?.value - (dash0.byCustomer.find(x => x.label === C1.name)?.value ?? 0);
ok(cust === D, `dashboard «by customer» for ${C1.name} grew by ${cust} = delivered`);

// ════ 6. The same numbers in the browser (when the dashboard build is served by the API; WEB=0 skips) ══════════════════
const served = process.env.WEB !== '0' && (await fetch(B + '/login')).headers.get('content-type')?.includes('text/html');
if (!served) console.log('SKIP browser check: the web build is not served by this API (copy web/dist to backend/src/FuelUp.Api/wwwroot)');
else {
  const require = createRequire(import.meta.url);
  let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
  const browser = await pw.chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(B + '/login');
  await page.fill('#u', 'supervisor'); await page.fill('#p', PASS); await page.click('button.pri');
  await page.waitForSelector('#code'); await page.fill('#code', await nextCode('supervisor')); await page.click('button.pri');
  await page.waitForSelector('nav', { timeout: 15000 });
  const web = [];
  const t3 = sd.trips[0].t.no, t4 = sc.trips[0].t.no;
  // order hub
  await page.goto(`${B}/orders/${O3.id}`);
  const hubRow = page.locator('tr', { hasText: t3 }).first(); await hubRow.waitFor();
  // the hub groups the quantities in one cell: each value carries data-q
  const q = async (k) => (await hubRow.locator(`[data-q="${k}"]`).innerText()).trim();
  web.push({ screen: 'المركز (المتصفح)', trip: t3, loaded: await q('loaded'), delivered: await q('delivered'), difference: await q('diff'), flagged: await hubRow.locator('td.diff').count() > 0 });
  // trips list
  await page.goto(`${B}/trips`);
  const trRow = page.locator('tr', { hasText: t3 }).first(); await trRow.waitFor();
  // the trips list also groups loaded → delivered (+ difference) in one cell: each value carries data-q
  const tq = async (k) => (await trRow.locator(`[data-q="${k}"]`).innerText()).trim();
  web.push({ screen: 'الرحلات (المتصفح)', trip: t3, loaded: await tq('loaded'), delivered: await tq('delivered'), difference: await tq('diff'), flagged: await trRow.locator('td.diff').count() > 0 });
  // fill-operations report
  await page.goto(`${B}/fill-report`);
  const foRow = page.locator('tr', { hasText: t3 }).first(); await foRow.waitFor();
  // the report groups loaded → delivered (+ difference) in one cell too: read the data-q values, not column positions
  const fq = async (k) => (await foRow.locator(`[data-q="${k}"]`).innerText()).trim();
  web.push({ screen: 'تقرير عمليات التعبئة (المتصفح)', trip: t3, loaded: await fq('loaded'), delivered: await fq('delivered'), difference: await fq('diff'), flagged: (await foRow.getAttribute('class'))?.includes('flag') });
  // the cancel-out order: hub tile shows the order flagged
  await page.goto(`${B}/orders/${O4.id}`);
  await page.locator('tr', { hasText: t4 }).first().waitFor();
  const tile = await page.locator('.tile', { hasText: 'فرق المسلّم عن المحمّل' }).innerText();
  await browser.close();
  console.log('\n── المتصفح: ' + sd.o.no); console.table(web);
  ok(web.every(w => w.loaded === '5,000' && w.delivered === '4,700' && w.difference === '-300' && w.flagged), 'browser: hub, trips list and fill-operations report all show loaded 5,000 · delivered 4,700 · difference −300, flagged');
  ok(tile.includes('يتجاوز المسموح'), `browser: the cancel-out order ${sc.o.no} shows «يتجاوز المسموح» on the hub`);
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
}
