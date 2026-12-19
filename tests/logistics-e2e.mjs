// «الدورة اللوجستية» (phase 1 acceptance): quote → carrier choice with expected margin → approve → convert to order → two trips
// (own truck + carrier truck) → delivery through the driver flow → approval → driver allowance (tariff), diesel cost, carrier bill →
// customer invoice → trip profit, and the per-truck Excel matched cell by cell against the on-screen report.
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5005 node tests/logistics-e2e.mjs
import { randomUUID } from 'node:crypto';
import { call as rawCall, token, login, B } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
import { readXlsx } from './xlsx-read.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const near = (a, b, e = 0.01) => a != null && b != null && Math.abs(Number(a) - Number(b)) < e;
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);

const admin = await token('admin'), sup = await token('supervisor'), d1 = await token('driver1'), d2 = await token('driver2');
ok(admin && sup && d1 && d2, 'sign in admin, supervisor and both drivers');
const vehicles = (await G(admin, '/api/master/vehicles')).j, customers = (await G(admin, '/api/master/customers')).j, stations = (await G(admin, '/api/master/stations')).j;
const drivers = (await G(admin, '/api/master/drivers')).j;
const V1 = vehicles.find(v => v.plate === 'ر ط أ 4821'), V2 = vehicles.find(v => v.plate === 'ب ح د 1307');
const C1 = customers.find(c => c.name === 'مقاولات الجبيل');
const aramco = stations.find(s => s.type === 'Aramco');
const meter = { [V1.id]: (await G(admin, `/api/meters/${V1.meterId}/ledger`)).j.last ?? 125000 };
let m2 = (await G(admin, `/api/meters/${V2.meterId}/ledger`)).j;
if (m2.last == null) { await P(admin, `/api/meters/${V2.meterId}/baseline`, { reading: 50000 }); await P(sup, `/api/meters/${V2.meterId}/approve-baseline`); m2 = (await G(admin, `/api/meters/${V2.meterId}/ledger`)).j; }
meter[V2.id] = m2.last;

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
async function runTrip(tok, tripId, v, { site, loaded, reportLoaded = loaded, delivered, received = delivered, left = 0, outcome = 'Full', outcomeReason, tankState = 'فارغ', photoOpts = {}, docNo }) {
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
  out.arrive = await P(tok, `/api/trips/${tripId}/arrive`, { location: site ?? C1.site, lat: 26.95, lng: 49.57 });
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


// ════ 1. Sales setup: contract, sell tariff, an approved carrier with its buy tariff, the driver allowance tariff ═════
const ct = await P(admin, '/api/contracts', { customerId: C1.id, title: `عقد نقل ديزل ${tag}`, from: today, to: null, paymentDays: 30, status: 'Active', supportTerms: null, notes: null });
ok(ct.s === 200 && /^CT-/.test(ct.j.no), `contract ${ct.j.no} for ${C1.name}`);
const sell = await P(admin, '/api/tariffs', { side: 'Sell', contractId: ct.j.id, customerId: C1.id, stationId: aramco.id, product: 'ديزل', basis: 'PerLiter', rate: 0.12, from: today });
const cr = await P(admin, '/api/carriers', { name: `ناقل الشرقية ${tag}`, crNo: '2050' + tag, approved: true, paymentDays: 45, services: ['نقل وقود'] });
const crDriver = drivers.find(d => vehicles.some(v => v.id === V2.id) && d.name && d.id === V2.driverId) ?? null;
const fleet = await PUT(admin, `/api/carriers/${cr.j.id}/fleet`, { vehicleIds: [V2.id], driverIds: crDriver ? [crDriver.id] : [] });
const buy = await P(admin, '/api/tariffs', { side: 'Buy', carrierId: cr.j.id, stationId: aramco.id, product: 'ديزل', basis: 'PerLiter', rate: 0.07, from: today });
const allow = await P(admin, '/api/tariffs', { side: 'Allowance', customerId: C1.id, product: 'ديزل', basis: 'PerTrip', rate: 250, from: today });
ok(sell.s === 200 && cr.s === 200 && fleet.s === 200 && buy.s === 200 && allow.s === 200, `sell tariff 0.12/L, carrier «${cr.j.name}» (approved, ${V2.plate} in its fleet) with buy tariff 0.07/L, allowance 250/trip`);

const S2 = (await P(admin, '/api/master/customers', { name: `${C1.name} — موقع الميناء ${tag}`, project: 'مشروع الميناء', site: 'ميناء الجبيل التجاري، البوابة 4', recipient: 'مشرف الموقع' })).j;
ok(S2?.id, `second delivery site of the same contractor: «${S2?.name}»`);

// ════ 2. Quote 20,000 L: own fleet vs carrier compared, expected margin seen before approving the price ════════════
const opts = (await G(admin, `/api/quotes/carrier-options?customerId=${C1.id}&stationId=${aramco.id}&product=${encodeURIComponent('ديزل')}&qty=20000&trips=2&basis=PerLiter`)).j;
const optCarrier = (opts.options ?? opts).find?.(o => o.carrierId === cr.j.id);
ok(optCarrier && near(optCarrier.cost, 1400), `carrier options list «${cr.j.name}» at 1,400 SAR for 20,000 L (0.07 × 20,000)`);
const bad = await P(admin, '/api/quotes', { customerId: C1.id, stationId: aramco.id, type: 'Transport', product: 'ديزل', qty: 20000, estTrips: 2, carrierId: cr.j.id, sites: [{ siteId: C1.id, qty: 12000 }, { siteId: S2.id, qty: 7000 }] });
ok(bad.s === 400, 'a site split that does not add up to the quote quantity is refused');
const q = await P(admin, '/api/quotes', { customerId: C1.id, stationId: aramco.id, type: 'Transport', product: 'ديزل', qty: 20000, estTrips: 2, carrierId: cr.j.id, notes: `عرض ${tag}`,
  sites: [{ siteId: C1.id, qty: 12000 }, { siteId: S2.id, qty: 8000 }] });
ok(q.j.sites?.length === 2, `quote split between two sites: ${q.j.sites?.map(x => `${x.siteName} ${x.qty}`).join(' + ')}`);
ok(q.s === 200 && q.j.rateSource === 'tariff' && near(q.j.amount, 2400) && near(q.j.margin, 1000), `quote ${q.j.no}: 20,000 L × 0.12 = ${q.j.amount} from the contract tariff; carrier cost 1,400 → expected margin ${q.j.margin}`);
ok(q.j.estimate?.complete && near(q.j.estimate.margin, 1000) && q.j.estimate.lines.length === 1, `profitability before approval: ${q.j.estimate?.lines.map(l => `${l.label} ${l.amount} (${l.source})`).join('، ')} → margin ${q.j.estimate?.margin} (${q.j.estimate?.marginPct}%)`);
const own = await P(admin, '/api/quotes', { customerId: C1.id, stationId: aramco.id, type: 'Transport', product: 'ديزل', qty: 20000, estTrips: 2, notes: `أسطول ذاتي ${tag}` });
ok(own.j.estimate?.lines.some(l => l.label === 'مستحق السائق' && near(l.amount, 500)), `own-fleet alternative shows its own cost lines: ${own.j.estimate?.lines.map(l => `${l.label} ${l.amount ?? '—'}`).join('، ')}`);
const noApprove = await P(sup, `/api/quotes/${q.j.id}/approve`, {});
ok(noApprove.s === 403, 'operations supervisor cannot approve a price (403)');
const appr = await P(admin, `/api/quotes/${q.j.id}/approve`, { note: 'هامش مقبول' });
const conv = await P(admin, `/api/quotes/${q.j.id}/convert`);
ok(appr.j.status === 'Approved' && conv.s === 200 && conv.j.orders?.length === 2, `quote approved → converted to one order per site: ${conv.j.orders?.map(o => `${o.orderNo} (${o.qty})`).join('، ')}`);
const oA = conv.j.orders.find(o => o.customerId === C1.id), oB = conv.j.orders.find(o => o.customerId === S2.id);
const conv2 = await P(admin, `/api/quotes/${q.j.id}/convert`);
ok(conv2.s >= 400, 'converting the same quote twice is refused');
const hub = (await G(admin, `/api/orders/${oA.orderId}`)).j, order = hub.order, orderB = (await G(admin, `/api/orders/${oB.orderId}`)).j.order;
ok(order.qtyRequested === 12000 && orderB.qtyRequested === 8000 && orderB.customerId === S2.id && hub.pricing?.quoteNo === q.j.no && hub.pricing?.carrierId === cr.j.id && (hub.pricing?.priceNote ?? '').includes(q.j.no), `order keeps the price trail: «${hub.pricing?.priceNote}»`);
await attachRequiredDocs(sup, order.id); await attachRequiredDocs(sup, orderB.id);
const tank = await P(admin, `/api/sites/${C1.id}/tanks`, { name: `خزان المشروع ${tag}`, product: 'ديزل', capacity: 50000, safetyLevel: 2000, dailyUsage: 1500, isActive: true });
const setTank = await PUT(admin, `/api/orders/${order.id}/tank`, { tankId: tank.j.id });
ok(tank.s === 200 && setTank.s === 200, `the order's deliveries go to tank «${tank.j.name}» at ${C1.name}`);

// ── portal accounts, and the carrier answers the order from its account before dispatch ──
const PW = 'Portal-Accounts-2026x';
const mk = (username, role, extra) => P(admin, '/api/users', { username, displayName: username, password: PW, role, ...extra });
const badRole = await mk(`cr.bad.${tag}`, 'Carrier', {});
const badLevels = await mk(`cr.bad2.${tag}`, 'Carrier', { carrierId: cr.j.id, levels: { Ops: 'View' } });
ok(badRole.s === 400 && badLevels.s === 400, 'a carrier account needs its carrier and can never carry office rights');
const uc = await mk(`carrier.${tag}`, 'Carrier', { carrierId: cr.j.id }), uk = await mk(`contractor.${tag}`, 'Contractor', { siteIds: [C1.id] });
ok(uc.s === 200 && uk.s === 200, 'carrier account (bound to the carrier) and contractor account (bound to site 1 only) created by the admin');
const ctok = (await login(`carrier.${tag}`, PW)).token, ktok = (await login(`contractor.${tag}`, PW)).token;
ok(ctok && ktok, 'both portal accounts sign in (two-step verification enrolled)');
const decl0 = await P(ctok, `/api/portal/carrier/orders/${orderB.id}/respond`, { accept: false });
const acc = await P(ctok, `/api/portal/carrier/orders/${orderB.id}/respond`, { accept: true, note: 'جاهزون' });
ok(decl0.s === 400 && acc.s === 200 && acc.j.accepted === true, 'carrier accepts the order from its portal (declining without a reason is refused)');
const supN = (await G(sup, '/api/notifications')).j;
ok(JSON.stringify(supN).includes(`قبل الناقل «${cr.j.name}» الطلب ${orderB.no}`), 'operations are notified of the carrier\'s answer');

// ════ 3. Dispatch: own truck 12,000 L, carrier truck 8,000 L ════════════════════════════════════════════════════════
const disp = (o, v, qty) => P(sup, `/api/orders/${o.id}/trips`, { vehicleId: v.id, stationId: aramco.id, sourceRef: `AR-${tag}-${qty}`, qty });
const a1 = (await disp(order, V1, 12000)).j, a2 = (await disp(orderB, V2, 8000)).j;
ok(a1.tripId && a2.tripId, `two trips, one per site: ${a1.tripNo} (${V1.plate}, own) and ${a2.tripNo} (${V2.plate}, carrier)`);
const t2 = (await G(sup, `/api/trips/${a2.tripId}`)).j.view.trip;
ok(t2.carrierId === cr.j.id && near(t2.carrierCost, 560), `carrier trip priced at the quoted carrier rate: ${t2.carrierCost} (0.07 × 8,000, source ${t2.carrierCostSource})`);
const declLate = await P(ctok, `/api/portal/carrier/orders/${orderB.id}/respond`, { accept: false, note: 'لا توجد شاحنة' });
ok(declLate.s === 400 && /بدأ تنفيذ/.test(declLate.j.error), 'once its truck is dispatched the carrier can no longer decline from the portal');

// ════ 4. Delivery by the drivers, operations approval ═══════════════════════════════════════════════════════════════
const r1 = await runTrip(d1, a1.tripId, V1, { loaded: 12000, delivered: 11995 });
const r2 = await runTrip(d2, a2.tripId, V2, { site: S2.site, loaded: 8000, delivered: 7998 });
ok(r1.deliver.s === 200 && r2.deliver.s === 200 && r1.submit.s === 200 && r2.submit.s === 200, 'both deliveries recorded through the driver flow (load → depart → arrive → unload → deliver, fill report sent)');
const ap1 = await P(sup, `/api/trips/${a1.tripId}/approve`, { note: 'مطابق' }), ap2 = await P(sup, `/api/trips/${a2.tripId}/approve`, { note: 'مطابق' });
ok(ap1.j.trip?.status === 'Approved' && ap2.j.trip?.status === 'Approved', 'operations approve both trips');
const rec = (await G(sup, `/api/orders/${order.id}/reconciliation`)).j;
ok(rec && rec.s !== 404, 'shipment reconciliation available for the order');

// ════ 4b. Site balance and consumption traced to equipment ═════════════════════════════════════════════════════════
let cons = (await G(admin, `/api/sites/${C1.id}/consumption?from=${today}&to=${today}`)).j;
let ct1 = cons.tanks.find(x => x.id === tank.j.id);
const rc1 = ct1?.receipts.find(x => x.tripId === a1.tripId), rc2 = ct1?.receipts.find(x => x.tripId === a2.tripId);
ok(ct1 && near(ct1.received, 11995) && near(ct1.closing, ct1.balanceNow), `site tank received ${ct1?.received} L from its approved trip; closing = book balance ${ct1?.balanceNow}`);
ok(rc1 && near(rc1.qty, 11995) && near(rc1.meterDelivered, 11995) && near(rc1.receiptQty, 11995) && rc1.orderNo === order.no && rc1.receiptNo, `${a1.tripNo}: tank receipt ${rc1?.qty} = meter ${rc1?.meterDelivered} = receipt ${rc1?.receiptQty} (${rc1?.receiptNo}), order ${rc1?.orderNo}`);
ok(!rc2, `${a2.tripNo} went to the other site, so it is not in this site's tank`);
const issue = (qty, equipment, equipmentMeter, ref) => P(admin, `/api/sites/${C1.id}/tanks/${tank.j.id}/movements`, { kind: 'Issue', qty, equipment, equipmentMeter, receivedBy: 'مشغل المعدة', ref });
const i1 = await issue(600, 'مولد 3', 1200, 'SR-1'), i2 = await issue(450, 'مولد 3', 1215, 'SR-2'), i3 = await issue(900, 'حفار 12', 5400, 'SR-3');
const back = await issue(100, 'مولد 3', 1100, 'SR-4');
ok(i1.s === 200 && i2.s === 200 && i3.s === 200 && back.s >= 400, 'issues to «مولد 3» (twice, hour meter 1,200 → 1,215) and «حفار 12»; a meter reading lower than the last is refused');
cons = (await G(admin, `/api/sites/${C1.id}/consumption?from=${today}&to=${today}`)).j;
ct1 = cons.tanks.find(x => x.id === tank.j.id);
const gen3 = cons.equipment.find(x => x.equipment === 'مولد 3');
ok(near(ct1.issued, 1950) && near(ct1.closing, ct1.opening + ct1.received - 1950) && near(ct1.closing, ct1.balanceNow), `tank: opening ${ct1.opening} + received ${ct1.received} − issued ${ct1.issued} = closing ${ct1.closing} = book balance`);
ok(gen3 && near(gen3.liters, 1050) && gen3.times === 2 && near(gen3.meterSpan, 15) && near(gen3.litersPerUnit, 30), `«مولد 3»: 1,050 L in 2 issues, 15 hours → ${gen3?.litersPerUnit} L/hour; each issue traceable to its voucher and receiver`);


// ════ 5. Dues and costs: driver allowance, diesel, carrier bill ═════════════════════════════════════════════════════
const gen = await P(admin, '/api/allowances/generate', {});
const al1 = gen.j.rows?.find(x => x.tripId === a1.tripId);
ok(al1 && near(al1.amount, 250) && !gen.j.rows.some(x => x.tripId === a2.tripId), `allowance generated from the tariff for the own-fleet trip (250), none for the carrier trip`);
const alAp = await P(admin, `/api/allowances/${al1.id}/approve`, { note: 'معتمد' });
ok(alAp.s === 200, 'allowance approved');
const fuel = await P(admin, '/api/costs', { kind: 'Fuel', vehicleId: V1.id, tripId: a1.tripId, liters: 180, amount: 297, vendor: 'محطة الجبيل', externalRef: `FU-${tag}` });
const fuelDup = await P(admin, '/api/costs', { kind: 'Fuel', vehicleId: V1.id, tripId: a1.tripId, liters: 180, amount: 297, vendor: 'محطة الجبيل', externalRef: `FU-${tag}` });
ok(fuel.s === 200 && fuelDup.s >= 400, 'diesel 180 L / 297 SAR recorded on the own trip; the same receipt twice is refused');
const unb = (await G(admin, `/api/carrier-bills/unbilled?carrierId=${cr.j.id}`)).j;
ok((unb.rows ?? unb).some?.(x => (x.tripId ?? x.id) === a2.tripId), 'the carrier trip appears in «رحلات لم تُفوتر»');
const bill = await P(admin, '/api/carrier-bills', { carrierId: cr.j.id, supplierInvoiceNo: `INV-${tag}`, date: today, vatRate: 0.15, lines: [{ tripId: a2.tripId, amount: 560 }] });
const billDup = await P(admin, '/api/carrier-bills', { carrierId: cr.j.id, supplierInvoiceNo: `INV2-${tag}`, date: today, vatRate: 0.15, lines: [{ tripId: a2.tripId, amount: 560 }] });
ok(bill.s === 200 && billDup.s >= 400, `carrier bill ${bill.j.no} for the trip (560); billing the same trip again is refused`);
ok((await P(admin, `/api/carrier-bills/${bill.j.id}/approve`, { note: 'مطابق' })).s === 200, 'carrier bill approved');

// ════ 6. Customer invoice ═══════════════════════════════════════════════════════════════════════════════════════════
const inv = await P(admin, `/api/orders/${order.id}/invoice`), invB = await P(admin, `/api/orders/${orderB.id}/invoice`);
const iss = await P(admin, `/api/invoices/${inv.j.id}/issue`), issB = await P(admin, `/api/invoices/${invB.j.id}/issue`);
ok(inv.s === 200 && iss.s === 200 && issB.s === 200, `invoices ${iss.j?.no} (${iss.j?.subtotal}) and ${issB.j?.no} (${issB.j?.subtotal}) drafted from the delivered quantities of each site and issued`);
const subtotal = Number(iss.j?.subtotal) + Number(issB.j?.subtotal);
// due date fixed on issue: issue day + the contract's payment days (30 here)
const plus = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
ok(iss.j?.contractId === ct.j.id && iss.j?.paymentDays === 30 && iss.j?.dueDate === plus(iss.j?.issueDate, 30), `invoice ${iss.j?.no} due ${iss.j?.dueDate} = issued ${iss.j?.issueDate} + 30 days of contract ${ct.j.no}`);

// ════ 7. Profit: trip report, truck report, Excel matches the screen ════════════════════════════════════════════════
const tp = (await G(admin, `/api/reports/trip-profit`)).j;
const p1 = tp.rows.find(r => r.tripId === a1.tripId), p2 = tp.rows.find(r => r.tripId === a2.tripId);
ok(p1 && p2 && near(p1.revenue.amount + p2.revenue.amount, subtotal), `trip revenues ${p1?.revenue.amount} + ${p2?.revenue.amount} = invoice subtotal ${subtotal}`);
ok(p1.revenue.basis === 'recorded' && p1.fuel.basis === 'recorded' && near(p1.fuel.amount, 297) && near(p1.allowance.amount, 250) && p1.allowance.basis === 'recorded', `own trip: revenue ${p1.revenue.amount}, diesel 297, allowance 250 — all recorded`);
ok(near(p1.profit, p1.revenue.amount - 297 - 250 - p1.toll.amount - p1.waiting.amount - p1.other.amount) && !p1.estimated, `own trip profit ${p1.profit} (${p1.margin}%)`);
ok(near(p2.carrierCost.amount, 560) && p2.carrierCost.basis === 'recorded' && near(p2.profit, p2.revenue.amount - 560) && !p2.estimated, `carrier trip: revenue ${p2.revenue.amount} − carrier bill 560 = profit ${p2.profit}`);
const tk = (await G(admin, `/api/reports/truck-profit`)).j;
const allTrips = (await G(admin, `/api/reports/trip-profit`)).j;
ok(tk.trucks.reduce((x, t) => x + t.trips, 0) === tk.summary.trips && tk.summary.trips === allTrips.rows.length, `trips of all truck rows (incl. «بدون شاحنة») = trips in the report (${tk.summary.trips})`);
ok(near(tk.summary.revenue, allTrips.summary.revenue ?? allTrips.rows.reduce((a, r) => a + r.revenue.amount, 0)) && near(tk.summary.tripProfit, allTrips.rows.reduce((a, r) => a + r.profit, 0)), `truck report totals agree with the trip report (revenue ${tk.summary.revenue}, profit of trips ${tk.summary.tripProfit})`);
const xr = await fetch(`${B}/api/reports/truck-profit?format=xlsx`, { headers: { authorization: 'Bearer ' + admin } });
const wb = readXlsx(Buffer.from(await xr.arrayBuffer()));
ok(xr.status === 200 && wb.sheets.includes('ربحية الشاحنات') && wb.sheets.includes('رحلات الشاحنات'), `truck profit Excel: sheets ${wb.sheets.join('، ')}`);
const xrows = wb.rows('ربحية الشاحنات').slice(1);
let match = 0;
for (const t of tk.trucks) {
  const x = xrows.find(r => r[0] === t.plate);
  if (x && near(x[4], t.revenue) && near(x[12], t.costs) && near(x[13], t.profit) && x[2] === t.trips) match++;
  else console.log('  mismatch', t.plate, x, t);
}
ok(match === tk.trucks.length && xrows.filter(r => r[0]).length >= tk.trucks.length, `every truck in the Excel matches the screen: ${match}/${tk.trucks.length} (revenue, costs, profit, trips)`);
const xt = wb.rows('رحلات الشاحنات');
const h = xt[0], iNo = h.indexOf('رقم الرحلة'), iProfit = h.indexOf('الربح');
const xp1 = xt.find(r => r[iNo] === a1.tripNo), xp2 = xt.find(r => r[iNo] === a2.tripNo);
ok(iNo >= 0 && iProfit >= 0 && near(xp1?.[iProfit], p1.profit) && near(xp2?.[iProfit], p2.profit), `trip rows in the Excel carry the same profit (${a1.tripNo}: ${xp1?.[iProfit]}, ${a2.tripNo}: ${xp2?.[iProfit]})`);

// ════ 8. Payments ═══════════════════════════════════════════════════════════════════════════════════════════════════
const pay = await P(admin, `/api/allowances/${al1.id}/pay`, { amount: 250, method: 'تحويل' });
const pb = await P(admin, `/api/carrier-bills/${bill.j.id}/pay`, { amount: 300, method: 'تحويل' });
const col = await P(admin, `/api/invoices/${inv.j.id}/collect`, { amount: 1000, method: 'تحويل' });
ok(pay.s === 200 && pb.s === 200 && col.s === 200, 'allowance paid, carrier bill partly paid (300 of 644), customer invoice partly collected');
const key = randomUUID();
const k1 = await P(admin, `/api/carrier-bills/${bill.j.id}/pay`, { amount: 100, method: 'تحويل', clientId: key });
const k2 = await P(admin, `/api/carrier-bills/${bill.j.id}/pay`, { amount: 100, method: 'تحويل', clientId: key });
const billNow = (await G(admin, `/api/carrier-bills/${bill.j.id}`)).j;
ok(k1.s === 200 && k2.s === 200 && near(billNow.paid ?? billNow.bill?.paid, 400), `the same payment sent twice (same key) is recorded once: paid ${billNow.paid ?? billNow.bill?.paid} of 644`);
const over = await P(admin, `/api/allowances/${al1.id}/pay`, { amount: 1, method: 'تحويل' });
ok(over.s >= 400, 'paying an allowance beyond its amount is refused');

// ════ 9. Portal: the carrier and the contractor review from their own accounts ═══════════════════════════════════════

const me = (await G(ctok, '/api/portal/me')).j;
const co = (await G(ctok, '/api/portal/carrier/orders')).j;
const coB = co.find?.(x => x.id === orderB.id);
ok(me.kind === 'carrier' && coB && near(coB.rate, 0.07) && near(coB.expected, 560) && coB.qty === 8000, `carrier sees order ${orderB.no}: 8,000 L at its own price 0.07 → ${coB?.expected} SAR`);
ok(!JSON.stringify(co).includes('0.12') && !JSON.stringify(co).includes('transportRate') && !JSON.stringify(co).includes('fuelPrice'), 'the selling price never reaches the carrier');
const ctp = (await G(ctok, '/api/portal/carrier/trips')).j;
const ctr = ctp.rows.find(r => r.tripId === a2.tripId);
ok(ctr && near(ctr.amount, 560) && ctr.billNo === bill.j.no && near(ctr.delivered, 7998) && !ctp.rows.some(r => r.tripId === a1.tripId), `carrier's trips: ${a2.tripNo} delivered 7,998 L, due 560, bill ${ctr?.billNo}; our own truck's trip is not visible`);
const cbx = await fetch(`${B}/api/portal/carrier/trips?format=xlsx`, { headers: { authorization: 'Bearer ' + ctok } });
const cbw = readXlsx(Buffer.from(await cbx.arrayBuffer())); const cbr = cbw.rows('رحلاتي');
ok(cbx.status === 200 && cbr.slice(1).filter(r => r[0]).length === ctp.rows.length && near(cbr.find(r => r[0] === a2.tripNo)?.[10], 560), 'carrier\'s Excel has the same trips and amounts as its screen');
const cb = (await G(ctok, '/api/portal/carrier/bills')).j;
ok(near(cb.summary.total, 644) && near(cb.summary.paid, 400) && near(cb.summary.remaining, 244) && cb.bills[0].payments.length === 2, `carrier's bills: total 644, paid ${cb.summary.paid}, remaining ${cb.summary.remaining}`);
const denied = await Promise.all(['/api/orders', '/api/quotes', '/api/reports/trip-profit', '/api/carriers', '/api/master/vehicles', '/api/portal/sites'].map(u => G(ctok, u)));
ok(denied.every(r => r.s === 403), `carrier account is refused by the office and contractor endpoints (${denied.map(r => r.s).join(',')})`);

const ks = (await G(ktok, '/api/portal/sites')).j;
ok(ks.length === 1 && ks[0].id === C1.id && ks[0].tanks.some(t => t.id === tank.j.id), `contractor sees its one site «${ks[0]?.name}» with its tank`);
const kc = (await G(ktok, `/api/portal/sites/${C1.id}/consumption?from=${today}&to=${today}`)).j;
const kOther = await G(ktok, `/api/portal/sites/${S2.id}/consumption`);
ok(kc.equipment?.some(e => e.equipment === 'مولد 3' && near(e.litersPerUnit, 30)) && kOther.s === 404, 'contractor sees consumption per equipment on its site; the other site is not found for it');
const kd = (await G(ktok, '/api/portal/deliveries')).j;
const kd1 = kd.rows.find(r => r.id === a1.tripId);
ok(kd1 && near(kd1.delivered, 11995) && near(kd1.meter, 11995) && near(kd1.received, 11995) && kd1.receiptNo && !kd.rows.some(r => r.id === a2.tripId) && !JSON.stringify(kd).includes('carrier'), `contractor's deliveries: ${a1.tripNo} 11,995 L (meter = receipt ${kd1?.receiptNo}); nothing of the other site, no carrier`);
const kcost = (await G(ktok, '/api/portal/site-costs')).j;
const ks1 = kcost.sites.find(x => x.siteId === C1.id);
ok(ks1 && near(ks1.total, iss.j.total) && near(ks1.paid, 1000) && near(ks1.liters, 11995) && near(ks1.perLiter, Math.round(iss.j.total / 11995 * 10000) / 10000, 0.0001), `cost per site: ${ks1?.site} invoiced ${ks1?.total}, paid ${ks1?.paid}, ${ks1?.liters} L → ${ks1?.perLiter} SAR/L`);
const kx = await fetch(`${B}/api/portal/site-costs?format=xlsx`, { headers: { authorization: 'Bearer ' + ktok } });
const kw = readXlsx(Buffer.from(await kx.arrayBuffer())); const kr = kw.rows('تكلفة المواقع').find(r => r[0] === ks1?.site);
ok(kx.status === 200 && near(kr?.[6], ks1.total) && near(kr?.[3], ks1.liters) && near(kr?.[9], ks1.perLiter, 0.0001), 'contractor\'s Excel matches its screen (total, litres, cost per litre)');
const kden = await Promise.all(['/api/orders', '/api/invoices', `/api/sites/${C1.id}/consumption`, '/api/portal/carrier/orders', '/api/reports/truck-profit'].map(u => G(ktok, u)));
ok(kden.every(r => r.s === 403), `contractor account is refused by the office and carrier endpoints (${kden.map(r => r.s).join(',')})`);
console.log(process.exitCode ? '\nlogistics-e2e: FAILURES' : '\nlogistics-e2e: all passed');
