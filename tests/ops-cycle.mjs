// «دورة التشغيل الموحّدة» (docs/OPS-CYCLE.md), part 1: company settings, site tanks and their ledger, the automatic tank receipt on approval,
// trip charges, invoices and «مطابقة الشحنة».
//  • settings: read by office accounts, changed only by Users:Edit, validated;
//  • tanks: create / edit (Sites:Edit), issue, transfer, count (book vs actual), balance never below zero, concurrent issues serialised,
//    the ledger replays to the balance; company B cannot see or touch company A's tanks (API and, with DB_NAME, PostgreSQL RLS);
//  • an approved trip adds its receipt to the tank exactly once — approval by the trip («/approve», «/resolve») and by the fill report, retries included;
//    a trip whose tank cannot be resolved is not added (reason shown) until its tank is set;
//  • reconciliation: the stage chain, the difference and the first stage where it appears (loaded vs receipt case), cost per unit;
//  • invoices: draft totals with VAT and approved charges, no trip invoiced twice, an issued invoice never changes.
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5401 [DB_NAME=oc_x] node tests/ops-cycle.mjs
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { call as rawCall, token, B } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1 } };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const near = (a, b) => Math.abs(a - b) < 0.005;

const admin = await token('admin'), sup = await token('supervisor'), d1 = await token('driver1'), d2 = await token('driver2'), gulf = await token('gulf.admin');
ok(admin && sup && d1 && d2 && gulf, 'sign in admin, supervisor, both drivers and company B admin');

// ════ 1. company settings ═══════════════════════════════════════════════════════════════════════════════════════════
const s0 = await G(sup, '/api/settings/company');
ok(s0.s === 200 && s0.j.settings.currency === 'SAR' && s0.j.settings.timeZone === 'Asia/Riyadh' && s0.j.settings.vatRate === 0.15 && s0.j.settings.locale === 'ar-SA' && s0.j.canEdit === false,
  `supervisor reads the settings (defaults ${s0.j?.settings?.timeZone} / ${s0.j?.settings?.currency} / ${s0.j?.settings?.locale} / VAT ${s0.j?.settings?.vatRate}), cannot edit`);
ok((await G(d1, '/api/settings/company')).s === 403, 'driver cannot read the company settings');
const good = { timeZone: 'Asia/Riyadh', currency: 'SAR', locale: 'ar-SA', volumeUnit: 'L', vatRate: 0.15 };
ok((await PUT(sup, '/api/settings/company', good)).s === 403, 'supervisor (Users: View) cannot change the settings');
ok((await PUT(admin, '/api/settings/company', { ...good, timeZone: 'Mars/Olympus' })).s === 400, 'unknown time zone refused');
ok((await PUT(admin, '/api/settings/company', { ...good, currency: 'riyal' })).s === 400, 'invalid currency refused');
ok((await PUT(admin, '/api/settings/company', { ...good, volumeUnit: 'barrel' })).s === 400, 'unknown unit refused');
ok((await PUT(admin, '/api/settings/company', { ...good, vatRate: 1.5 })).s === 400, 'VAT above 100 % refused');
const s1 = await PUT(admin, '/api/settings/company', { ...good, timeZone: 'Asia/Dubai', currency: 'aed', vatRate: 0.05 });
ok(s1.s === 200 && s1.j.settings.currency === 'AED' && s1.j.settings.timeZone === 'Asia/Dubai' && s1.j.settings.vatRate === 0.05, 'admin changes time zone, currency (upper-cased) and VAT');
ok((await G(gulf, '/api/settings/company')).j.settings.currency === 'SAR', "company B's settings are untouched by company A's change");
ok((await PUT(admin, '/api/settings/company', good)).s === 200 && (await G(admin, '/api/settings/company')).j.settings.currency === 'SAR', 'settings restored (SAR, 15 %)');

// ════ 2. tanks and their ledger ═════════════════════════════════════════════════════════════════════════════════════
const vehicles = (await G(admin, '/api/master/vehicles')).j, customers = (await G(admin, '/api/master/customers')).j, stations = (await G(admin, '/api/master/stations')).j;
const V1 = vehicles.find(v => v.plate === 'ر ط أ 4821'), V2 = vehicles.find(v => v.plate === 'ب ح د 1307');
const C1 = customers.find(c => c.name === 'مقاولات الجبيل'), C2 = customers.find(c => c.name !== C1.name);
const aramco = stations.find(s => s.type === 'Aramco');
const tankBody = (name, extra = {}) => ({ name, product: 'ديزل', capacity: 30000, safetyLevel: 3000, dailyUsage: 4000, ...extra });
const tk1 = await P(sup, `/api/sites/${C1.id}/tanks`, tankBody(`الرئيسي ${tag}`, { sensorId: 'LVL-1', sensorReading: 0 }));
ok(tk1.s === 200 && tk1.j.balance === 0 && tk1.j.daysOfCover === 0, `supervisor (Sites: Edit) adds tank «${tk1.j?.name}»`);
const T1 = tk1.j;
ok((await P(d1, `/api/sites/${C1.id}/tanks`, tankBody('سائق'))).s === 403, 'driver cannot add a tank');
ok((await P(sup, `/api/sites/${C1.id}/tanks`, tankBody(`الرئيسي ${tag}`))).s === 400, 'same tank name on the same site refused');
ok((await P(sup, `/api/sites/${C1.id}/tanks`, tankBody('خطأ', { safetyLevel: 40000 }))).s === 400, 'safety level above capacity refused');
ok((await P(sup, `/api/sites/${randomUUID()}/tanks`, tankBody('x'))).s === 404, 'tank on an unknown site → 404');
const T2 = (await P(sup, `/api/sites/${C1.id}/tanks`, tankBody(`المولدات ${tag}`, { capacity: 12000, safetyLevel: 2000, dailyUsage: 3000 }))).j;
const upd = await PUT(sup, `/api/sites/${C1.id}/tanks/${T2.id}`, tankBody(`المولدات ${tag}`, { capacity: 15000, safetyLevel: 2500, dailyUsage: 3000 }));
ok(upd.s === 200 && upd.j.capacity === 15000, 'tank edited (capacity 15,000)');
ok((await G(d1, `/api/sites/${C1.id}/tanks`)).s === 403 && (await G(sup, `/api/sites/${C1.id}/tanks`)).j.length >= 2, 'tanks listed for Sites: View, not for the driver');

const mv = (tok, tank, body, site = C1.id) => P(tok, `/api/sites/${site}/tanks/${tank}/movements`, body);
const c1 = await mv(sup, T1.id, { kind: 'Count', qty: 5000, note: 'جرد افتتاحي', ref: 'OPEN' });
ok(c1.s === 200 && c1.j[0].balanceAfter === 5000 && c1.j[0].bookBefore === 0 && c1.j[0].qty === 5000, 'opening count: book 0, actual 5,000 → difference +5,000, balance 5,000');
const i1 = await mv(sup, T1.id, { kind: 'Issue', qty: 1200, ref: 'ISS-1', note: 'مولد' });
ok(i1.s === 200 && i1.j[0].qty === -1200 && i1.j[0].balanceAfter === 3800, 'issue 1,200 → −1,200, balance 3,800');
const over = await mv(sup, T1.id, { kind: 'Issue', qty: 99999 });
ok(over.s === 400 && /لا يكفي/.test(over.j.error), `issue above the book balance refused: «${over.j?.error}»`);
ok((await mv(sup, T1.id, { kind: 'Count', qty: 100 })).s === 400, 'a count needs a note');
ok((await mv(d1, T1.id, { kind: 'Issue', qty: 1 })).s === 403, 'driver cannot record a movement');
ok((await mv(sup, T1.id, { kind: 'Receipt', qty: 1 })).s === 400, 'manual «Receipt» refused (receipts come from approved trips)');
const tr = await mv(sup, T1.id, { kind: 'Transfer', qty: 800, toTankId: T2.id, ref: 'TR-1' });
ok(tr.s === 200 && tr.j.length === 2 && tr.j[0].qty === -800 && tr.j[0].balanceAfter === 3000 && tr.j[1].qty === 800 && tr.j[1].balanceAfter === 800, 'transfer 800: −800 (3,000) and +800 into the second tank (800)');
const cnt = await mv(sup, T1.id, { kind: 'Count', qty: 2950, note: 'قياس بالعصا' });
ok(cnt.j[0].bookBefore === 3000 && cnt.j[0].actual === 2950 && cnt.j[0].qty === -50 && cnt.j[0].balanceAfter === 2950, 'count: book 3,000, actual 2,950 → difference −50, balance 2,950');
// concurrent issues on one tank are serialised (row lock): 10 × 100 → −1,000, unique sequence
const par = await Promise.all(Array.from({ length: 10 }, () => mv(sup, T1.id, { kind: 'Issue', qty: 100 })));
const led = (await G(sup, `/api/sites/${C1.id}/tanks/${T1.id}/movements`)).j;
const seqs = led.movements.map(m => m.seq);
ok(par.every(r => r.s === 200) && led.tank.balance === 1950 && new Set(seqs).size === seqs.length && Math.max(...seqs) === seqs.length, `10 concurrent issues: all saved, balance ${led.tank.balance}, ${seqs.length} unique sequence numbers`);
const replay = [...led.movements].reverse().reduce((b, m) => (m.kind === 'Count' ? m.actual : b + m.qty), 0);
const chain = [...led.movements].reverse().every((m, i, a) => i === 0 || near(m.kind === 'Count' ? m.actual : a[i - 1].balanceAfter + m.qty, m.balanceAfter));
ok(replay === led.tank.balance && chain, `ledger replays to the balance (${replay}) and every balance-after follows the previous one`);

// company isolation
const iso = [
  await G(gulf, `/api/sites/${C1.id}/tanks`), await G(gulf, `/api/sites/${C1.id}/tanks/${T1.id}/movements`), await mv(gulf, T1.id, { kind: 'Issue', qty: 1 }),
  await PUT(gulf, `/api/sites/${C1.id}/tanks/${T1.id}`, tankBody('غزو')), await P(gulf, `/api/sites/${C1.id}/tanks`, tankBody('غزو')),
];
const gl = await G(gulf, '/api/sites');
ok(iso.every(r => r.s === 404) && gl.s === 200 && !JSON.stringify(gl.j).includes(T1.id), `company B: tanks, ledger, movement, edit and add on company A's site → ${iso.map(r => r.s).join('/')}; its site list has none of A's tanks`);
ok((await G(sup, `/api/sites/${C1.id}/tanks/${T1.id}/movements`)).j.tank.balance === 1950, "company A's tank unchanged after company B's attempts");
if (process.env.DB_NAME) {
  const psql = (sql) => execFileSync('psql', ['-h', 'localhost', '-U', 'fuelup_app', '-d', process.env.DB_NAME, '-tAc', sql], { env: { ...process.env, PGPASSWORD: 'fuelup_app_dev' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  const gulfCo = (await G(gulf, '/api/me')).j;
  const seen = psql(`SELECT set_config('app.company_id', (SELECT company_id::text FROM users WHERE username = 'gulf.admin'), false); SELECT count(*) FROM site_tanks WHERE id = '${T1.id}'`).split('\n').pop();
  const seenM = psql(`SELECT set_config('app.company_id', (SELECT company_id::text FROM users WHERE username = 'gulf.admin'), false); SELECT count(*) FROM tank_movements WHERE tank_id = '${T1.id}'`).split('\n').pop();
  const none = psql(`SELECT count(*) FROM tank_movements`);
  const own = psql(`SELECT set_config('app.company_id', (SELECT company_id::text FROM users WHERE username = 'admin'), false); SELECT count(*) FROM tank_movements WHERE tank_id = '${T1.id}'`).split('\n').pop();
  ok(gulfCo.username === 'gulf.admin' && seen === '0' && seenM === '0' && none === '0' && Number(own) === led.movements.length, `PostgreSQL RLS: as company A ${own} ledger rows; as company B the tank and its ledger rows are invisible (${seen}/${seenM}); with no company set none (${none})`);
  let blocked = false;
  try { psql(`SELECT set_config('app.company_id', (SELECT company_id::text FROM users WHERE username = 'admin'), false); UPDATE tank_movements SET qty = 0 WHERE tank_id = '${T1.id}'`); } catch { blocked = true; }
  ok(blocked, 'tank ledger is append-only for the application role (UPDATE refused)');
} else console.log('SKIP database-level checks (set DB_NAME)');

// ════ 3. auto receipt on approval ═══════════════════════════════════════════════════════════════════════════════════
const ledgerOf = async (v) => (await G(admin, `/api/meters/${v.meterId}/ledger`)).j;
let m2 = await ledgerOf(V2);
if (m2.last == null) { await P(admin, `/api/meters/${V2.meterId}/baseline`, { reading: 50000 }); await P(sup, `/api/meters/${V2.meterId}/approve-baseline`); m2 = await ledgerOf(V2); }
const meter = { [V1.id]: (await ledgerOf(V1)).last ?? 0, [V2.id]: m2.last };
async function newOrder(note) {
  const o = (await P(sup, '/api/orders', { customerId: C1.id, type: 'TransportAndSupply', product: 'ديزل', qtyRequested: 20000, priority: 'Scheduled', customerRef: `PO-${tag}-${note}`, transportRatePerLiter: 0.12, fuelPricePerLiter: 1.7 })).j.order;
  await attachRequiredDocs(sup, o.id);   // «أمر الشراء من العميل» is required before dispatch
  return o;
}
async function dispatch(o, v, n) { const r = await P(sup, `/api/orders/${o.id}/trips`, { vehicleId: v.id, stationId: aramco.id, sourceRef: `AR-${tag}-${n}`, qty: 10000 }); if (!r.j?.tripId) console.log('dispatch', r.s, JSON.stringify(r.j)); return r.j; }
const receipts = async (tripId) => (await G(sup, `/api/sites/${C1.id}/tanks/${T1.id}/movements`)).j.movements.concat((await G(sup, `/api/sites/${C1.id}/tanks/${T2.id}/movements`)).j.movements)
  .filter(m => m.tripId === tripId && m.kind === 'Receipt');
const O = await newOrder('ops');
ok((await PUT(sup, `/api/orders/${O.id}/tank`, { tankId: T1.id })).s === 200, `order ${O.no}: destination tank set to «${T1.name}» (two tanks on the site)`);
ok((await PUT(sup, `/api/orders/${O.id}/tank`, { tankId: randomUUID() })).s === 400, 'a tank outside the order\'s site is refused');

// trip A — trip workflow, receipt short of the meter (loaded vs receipt difference) → review → «/resolve»
const A = await dispatch(O, V2, 'A');
const ms = meter[V2.id];
await P(d2, `/api/trips/${A.tripId}/load`, { vehicleId: V2.id, qty: 10000, docNo: `ARM-${tag}-A`, odometer: 1000, meterStart: ms, meterEnd: ms + 10000, capturedAt: new Date().toISOString() });
await P(d2, `/api/trips/${A.tripId}/depart`); await P(d2, `/api/trips/${A.tripId}/arrive`, { location: C1.site }); await P(d2, `/api/trips/${A.tripId}/unload`, { sealsOk: true });
const dlA = await P(d2, `/api/trips/${A.tripId}/deliver`, { meterBefore: ms + 10000, meterAfter: ms + 20000, received: 9900, leftInTank: 0, returned: 0, receiptNo: `RC-${tag}-A`, hasMoreStops: false, capturedAt: new Date().toISOString() });
meter[V2.id] = ms + 20000;
ok(dlA.j?.trip?.status === 'UnderReview', `trip A delivered: meter 10,000, receipt 9,900 → «${dlA.j?.statusLabel}»`);
ok((await receipts(A.tripId)).length === 0, 'not approved yet → nothing added to the tank');
const rsA = await P(sup, `/api/trips/${A.tripId}/resolve`, { note: 'فرق السند: يُحسم من المورد' });
let rA = await receipts(A.tripId);
ok(rsA.s === 200 && rA.length === 1 && rA[0].qty === 9900 && rA[0].balanceAfter === 1950 + 9900 && rA[0].orderId === O.id, `«/resolve» approves → one receipt of 9,900 into «${T1.name}» (balance ${rA[0]?.balanceAfter})`);
const rsA2 = await P(sup, `/api/trips/${A.tripId}/resolve`, { note: 'مرة ثانية' });
ok(rsA2.s === 400 && (await receipts(A.tripId)).length === 1, 'resolving again → refused, still one receipt');

// trip B — fill report only, approval from the fill report
const Btrip = await dispatch(O, V1, 'B');
const jpeg = () => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1]), Buffer.from(Array.from({ length: 300 }, () => Math.random() * 256 | 0)), Buffer.from([0xFF, 0xD9])]);
async function photo(tok, id, kind) {
  const f = new FormData(); f.append('file', new Blob([jpeg()], { type: 'image/jpeg' }), 'p.jpg'); f.append('kind', kind); f.append('clientId', randomUUID());
  f.append('capturedAt', new Date().toISOString()); f.append('lat', '26.95'); f.append('lng', '49.57');
  for (let i = 0; ; i++) { const r = await fetch(`${B}/api/fill-reports/${id}/photos`, { method: 'POST', headers: { authorization: 'Bearer ' + tok }, body: f }); if (r.status !== 429 || i > 30) return r.status; await new Promise(res => setTimeout(res, 3000)); }
}
const stage = (id, st, body = {}) => P(d1, `/api/fill-reports/${id}/stages/${st}`, body);
const rep = (await P(d1, '/api/fill-reports/start', { tripId: Btrip.tripId })).j;
await photo(d1, rep.id, 'tank-pre-fill'); await stage(rep.id, 'pre-fill');
await photo(d1, rep.id, 'tank-post-fill'); await photo(d1, rep.id, 'loading-doc'); await stage(rep.id, 'post-fill', { loadedQty: 10000, loadingDocNo: `ARM-${tag}-B` });
await photo(d1, rep.id, 'tank-arrival'); await photo(d1, rep.id, 'meter-before');
const mb = meter[V1.id];
await stage(rep.id, 'arrival', { meterBefore: mb });
await photo(d1, rep.id, 'tank-post-unload'); await photo(d1, rep.id, 'meter-after');
const pu = await stage(rep.id, 'post-unload', { meterAfter: mb + 9990, tankState: 'فارغ', receiptNo: `RC-${tag}-B`, received: 9990 });
meter[V1.id] = mb + 9990;
await P(d1, `/api/fill-reports/${rep.id}/submit`);
ok(pu.s === 200 && (await G(sup, `/api/trips/${Btrip.tripId}`)).j.view.trip.status === 'AwaitingApproval', 'trip B documented only in the fill report → awaiting approval');
const apB = await P(sup, `/api/fill-reports/${rep.id}/approve`, { note: 'مطابق' });
let rB = await receipts(Btrip.tripId);
ok(apB.j?.trip?.status === 'Approved' && rB.length === 1 && rB[0].qty === 9990 && rB[0].balanceAfter === 1950 + 9900 + 9990, `approval from the fill report → one receipt of 9,990 (balance ${rB[0]?.balanceAfter})`);
await P(sup, `/api/fill-reports/${rep.id}/approve`, { note: 'مطابق' });
const apB3 = await P(sup, `/api/trips/${Btrip.tripId}/approve`, { note: 'مرة ثانية' });
ok(apB3.s === 400 && (await receipts(Btrip.tripId)).length === 1, 'approving again from the report and from the trip → still one receipt');
const tripAudit = (await G(sup, `/api/trips/${Btrip.tripId}`)).j.audit;
ok(tripAudit.filter(a => a.action === 'إضافة الكمية لرصيد خزان الموقع').length === 1, 'trip audit: «إضافة الكمية لرصيد خزان الموقع» once');

// trip C — another order without a tank on a site with two tanks: approved but not added, until its tank is set
const O2 = await newOrder('notank');
const Ct = await dispatch(O2, V2, 'C');
const ms3 = meter[V2.id];
await P(d2, `/api/trips/${Ct.tripId}/load`, { vehicleId: V2.id, qty: 10000, docNo: `ARM-${tag}-C`, odometer: 1100, meterStart: ms3, meterEnd: ms3 + 10000, capturedAt: new Date().toISOString() });
await P(d2, `/api/trips/${Ct.tripId}/depart`); await P(d2, `/api/trips/${Ct.tripId}/arrive`, { location: C1.site }); await P(d2, `/api/trips/${Ct.tripId}/unload`, { sealsOk: true });
await P(d2, `/api/trips/${Ct.tripId}/deliver`, { meterBefore: ms3 + 10000, meterAfter: ms3 + 20000, received: 10000, leftInTank: 0, returned: 0, receiptNo: `RC-${tag}-C`, hasMoreStops: false, capturedAt: new Date().toISOString() });
meter[V2.id] = ms3 + 20000;
const apC = await P(sup, `/api/trips/${Ct.tripId}/approve`, { note: 'مطابق' });
const recC = (await G(sup, `/api/orders/${O2.id}/reconciliation`)).j.trips[0].stages.find(s => s.key === 'tank');
ok(apC.j?.trip?.status === 'Approved' && (await receipts(Ct.tripId)).length === 0 && recC.qty == null && /لم يُضف للمخزون/.test(recC.status) && /أكثر من خزان/.test(recC.status),
  `approved without a resolvable tank → not added; reconciliation: «${recC.status}»`);
ok((await PUT(d2, `/api/trips/${Ct.tripId}/tank`, { tankId: T2.id })).s === 403, 'driver cannot set the trip tank');
const setC = await PUT(sup, `/api/trips/${Ct.tripId}/tank`, { tankId: T2.id });
ok(setC.s === 200 && setC.j.receipt?.qty === 10000 && setC.j.receipt.balanceAfter === 10800 && (await receipts(Ct.tripId)).length === 1, `setting the trip tank adds the approved trip once (balance ${setC.j.receipt?.balanceAfter})`);
ok((await PUT(sup, `/api/trips/${Ct.tripId}/tank`, { tankId: T1.id })).s === 400 && (await receipts(Ct.tripId)).length === 1, 'tank of a trip already added cannot change');

// ════ 4. charges ════════════════════════════════════════════════════════════════════════════════════════════════════
const ch1 = await P(sup, '/api/charges', { tripId: Btrip.tripId, kind: 'Waiting', amount: 150, note: 'انتظار ساعتين عند البوابة' });
const ch2 = await P(sup, '/api/charges', { tripId: A.tripId, kind: 'Other', amount: 80, note: 'رسوم مرفوضة' });
const ch3 = await P(sup, '/api/charges', { tripId: A.tripId, kind: 'Toll', amount: 40, note: 'رسوم بانتظار الاعتماد' });
ok(ch1.s === 200 && ch1.j.status === 'Pending' && ch1.j.amount === 150, 'supervisor adds a 150 waiting charge (pending)');
ok((await P(d1, '/api/charges', { tripId: Btrip.tripId, kind: 'Waiting', amount: 10, note: 'سائق' })).s === 403, 'driver cannot add a charge');
ok((await P(sup, '/api/charges', { tripId: Btrip.tripId, kind: 'Bribe', amount: 10, note: 'نوع غير معروف' })).s === 400, 'unknown charge kind refused');
ok((await P(d1, `/api/charges/${ch1.j.id}/approve`, {})).s === 403, 'driver cannot approve a charge');
ok((await P(sup, `/api/charges/${ch1.j.id}/approve`, { note: 'مثبت' })).j?.status === 'Approved', 'supervisor (Approve: Edit) approves the charge');
ok((await P(sup, `/api/charges/${ch1.j.id}/approve`, {})).s === 400, 'deciding twice refused');
ok((await P(sup, `/api/charges/${ch2.j.id}/reject`, {})).s === 400 && (await P(sup, `/api/charges/${ch2.j.id}/reject`, { note: 'غير مبرر' })).j?.status === 'Rejected', 'rejection needs a reason');

// ════ 5. reconciliation ═════════════════════════════════════════════════════════════════════════════════════════════
let rc = (await G(sup, `/api/orders/${O.id}/reconciliation`)).j;
const trA = rc.trips.find(t => t.id === A.tripId), trB = rc.trips.find(t => t.id === Btrip.tripId);
const st = (t, k) => t.stages.find(s => s.key === k);
ok(trA.stages.map(s => s.qty).join(',') === '10000,10000,10000,9900,9900,', `trip A chain: ${trA.stages.map(s => s.qty ?? '—').join(' → ')}`);
ok(trA.firstDiffStage === 'receipt' && st(trA, 'receipt').isFirstDiff && st(trA, 'receipt').diffFromPrevious === -100 && st(trA, 'receipt').withinTolerance === false
  && st(trA, 'delivered').diffFromPrevious === 0 && st(trA, 'tank').diffFromPrevious === 0, 'trip A: the difference (−100, outside the tolerance) first appears at «المؤكَّد بسند الاستلام»');
ok(st(trA, 'tank').detail.balanceAfter === 11850 && st(trA, 'tank').detail.tankName === T1.name && st(trA, 'receipt').approvedBy && /قرار التسوية/.test(st(trA, 'receipt').note), 'trip A: tank stage shows the tank and balance after; receipt stage shows the approver and the settlement decision');
ok(trB.firstDiffStage === 'delivered' && st(trB, 'delivered').diffFromPrevious === -10 && st(trB, 'delivered').withinTolerance && trB.fillReport?.no === rep.no, 'trip B: −10 at the meter (within tolerance), linked to its fill report');
const evB = st(trB, 'loaded').evidence.filter(e => e.attachmentId);
const evD = st(trB, 'delivered').evidence.filter(e => e.attachmentId);
ok(evB.some(e => /سند التحميل/.test(e.label)) && evD.length >= 2 && evB.every(e => e.url === `/api/attachments/${e.attachmentId}`), `evidence: loaded stage ${evB.length} photos incl. the loading document, delivered stage ${evD.length} photos`);
const img = await fetch(B + evB[0].url, { headers: { authorization: 'Bearer ' + sup } });
ok(img.status === 200 && img.headers.get('content-type').startsWith('image/'), 'evidence opens through the attachment download (image)');
ok(rc.cost && near(rc.cost.fuel, 19890 * 1.7) && near(rc.cost.transport, 19890 * 0.12) && rc.cost.charges === 150 && rc.cost.pendingCharges === 40 && near(rc.cost.costPerLiter, Math.round((19890 * 1.82 + 150) / 19890 * 10000) / 10000) && rc.cost.currency === 'SAR',
  `cost: fuel ${rc.cost?.fuel}, transport ${rc.cost?.transport}, approved charges ${rc.cost?.charges} (pending ${rc.cost?.pendingCharges} not counted), ${rc.cost?.costPerLiter} SAR per liter`);
ok(rc.totals.find(t => t.key === 'receipt').qty === 19890 && rc.totals.find(t => t.key === 'tank').qty === 19890 && rc.totals.find(t => t.key === 'requested').qty === 20000, 'order totals per stage (requested 20,000, receipt 19,890, tank 19,890)');
ok((await G(d1, `/api/orders/${O.id}/reconciliation`)).s === 403 && (await G(gulf, `/api/orders/${O.id}/reconciliation`)).s === 404, 'reconciliation: driver 403, company B 404');

// ════ 6. invoices ═══════════════════════════════════════════════════════════════════════════════════════════════════
ok((await P(sup, `/api/orders/${O.id}/invoice`)).s === 403, 'supervisor (Costs: View) cannot draft an invoice');
const inv = await P(admin, `/api/orders/${O.id}/invoice`);
const I = inv.j;
const expSub = Math.round((9900 * 1.82 + 9990 * 1.82 + 150) * 100) / 100, expVat = Math.round(expSub * 0.15 * 100) / 100;
ok(inv.s === 200 && /^INV-\d{4}-\d{4}$/.test(I.no) && I.status === 'Draft' && I.currency === 'SAR' && I.lines.length === 3, `admin drafts ${I?.no}: ${I?.lines?.length} lines (2 trips + the approved charge)`);
ok(near(I.subtotal, expSub) && near(I.vat, expVat) && near(I.total, expSub + expVat) && near(I.lines.find(l => l.tripId === A.tripId && l.kind === 'Trip').amount, 18018) && near(I.lines.find(l => l.kind === 'Charge').amount, 150),
  `totals: subtotal ${I.subtotal} (= ${expSub}), VAT 15 % ${I.vat}, total ${I.total}`);
ok(!I.lines.some(l => l.kind === 'Charge' && l.amount === 40 || l.amount === 80), 'pending and rejected charges are not invoiced');
const again = await P(admin, `/api/orders/${O.id}/invoice`);
ok(again.s === 400, `second draft on the same order → refused («${again.j?.error}»): no trip invoiced twice`);
rc = (await G(sup, `/api/orders/${O.id}/reconciliation`)).j;
const invStage = st(rc.trips.find(t => t.id === A.tripId), 'invoiced');
ok(invStage.qty === 9900 && invStage.docNo === I.no && near(invStage.detail.lineAmount, 18018), `reconciliation «المفوتر»: ${invStage.qty} on ${invStage.docNo}, line ${invStage.detail.lineAmount}`);
ok((await G(sup, '/api/invoices')).s === 200 && (await G(d1, '/api/invoices')).s === 403 && (await G(gulf, `/api/invoices/${I.id}`)).s === 404, 'invoices: Costs: View reads, driver 403, company B 404');
ok((await P(sup, `/api/invoices/${I.id}/issue`)).s === 403, 'supervisor cannot issue');
const iss = await P(admin, `/api/invoices/${I.id}/issue`);
ok(iss.s === 200 && iss.j.status === 'Issued' && iss.j.issuedAt && near(iss.j.total, I.total), `${I.no} issued`);
ok((await P(admin, `/api/invoices/${I.id}/issue`)).s === 400, 'issuing again refused (an issued invoice never changes)');
// the charge approved after the invoice goes into a new draft, the invoiced trips do not
await P(sup, `/api/charges/${ch3.j.id}/approve`, { note: 'إيصال الطريق' });
const inv2 = await P(admin, `/api/orders/${O.id}/invoice`);
ok(inv2.s === 200 && inv2.j.lines.length === 1 && inv2.j.lines[0].kind === 'Charge' && near(inv2.j.total, 46) && inv2.j.no !== I.no, `a charge approved later → new draft ${inv2.j?.no} with that charge only (40 + VAT = ${inv2.j?.total})`);
if (process.env.DB_NAME) {
  const psql = (sql) => execFileSync('psql', ['-h', 'localhost', '-U', 'fuelup_app', '-d', process.env.DB_NAME, '-tAc', sql], { env: { ...process.env, PGPASSWORD: 'fuelup_app_dev' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  let blocked = false;
  try { psql(`SELECT set_config('app.company_id', (SELECT company_id::text FROM users WHERE username = 'admin'), false); UPDATE invoices SET total = 0 WHERE id = '${I.id}'`); } catch { blocked = true; }
  let linesBlocked = false;
  try { psql(`SELECT set_config('app.company_id', (SELECT company_id::text FROM users WHERE username = 'admin'), false); UPDATE invoice_lines SET amount = 0 WHERE invoice_id = '${I.id}'`); } catch { linesBlocked = true; }
  ok(blocked && linesBlocked, 'database: an issued invoice and its lines cannot be updated');
}
ok(near((await G(admin, `/api/invoices/${I.id}`)).j.total, I.total), 'issued invoice unchanged');

console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
