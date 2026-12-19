// «نواقص المشاريع» (v1.9) through the API: the six features added after the certificate workflow, each checked end to end.
//   1. invoice from an approved certificate (approved lines + approved change orders; returned lines out; VAT; once; linked both ways; no double billing with order invoices)
//   2. lump-sum («مقطوع») and measured («بالكمية») items claimed by cumulative progress, partial approval, capped at 100% / the contracted quantity
//   3. certificate Excel in the customer's format (office, contractor portal, consultant portal; nobody else's)
//   4. the consultant portal role «استشاري»: bound to its contracts, two-step verification, decides lines and change orders as itself
//   5. downtime log «سجل التوقف» with attachment and the reasons / per-contract report (+ Excel)
//   6. project cost center per contract (+ Excel)
// Run: API=http://127.0.0.1:5701 MFA_STORE=/tmp/mfa.json node tests/projects-gaps.mjs
import { call as rawCall, login as rawLogin, B } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
import { readXlsx } from './xlsx-read.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
async function login(...args) { for (let i = 0; ; i++) { const r = await rawLogin(...args); if (r.s !== 429 || i > 10) return r; await new Promise(res => setTimeout(res, 15000)); } }
let fails = 0, passes = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) passes++; else { fails++; process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 700)); } };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const U = (t, p, b) => call(t, 'PUT', p, b ?? {});
const D = (t, p) => call(t, 'DELETE', p);
const err = (r) => r.j?.error ?? r.j?.message ?? r.j?.title ?? r.s;
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
const money = (v) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tag = Date.now().toString(36).slice(-5);
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const monthStart = today.slice(0, 8) + '01';
async function xlsx(tok, path) {
  const r = await fetch(B + path, { headers: { authorization: 'Bearer ' + tok } });
  const buf = Buffer.from(await r.arrayBuffer());
  return { s: r.status, type: r.headers.get('content-type') ?? '', name: r.headers.get('content-disposition') ?? '', wb: r.status === 200 ? await readXlsx(buf) : null };
}
const rowsOf = (wb, name) => (wb.rows(name) ?? []).filter(r => r.some(v => v !== '' && v != null));
const flat = (wb, name) => rowsOf(wb, name).map(r => r.map(c => c ?? '').join(' | ')).join('\n');
const upload = async (tok, path, name, type, bytes) => {
  const f = new FormData(); f.append('file', new Blob([bytes], { type }), name);
  const r = await fetch(B + path, { method: 'POST', headers: { authorization: 'Bearer ' + tok }, body: f });
  return { s: r.status, j: await r.json().catch(() => null) };
};
const PDF = Buffer.from('%PDF-1.4\n% downtime evidence\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

const admin = (await login('admin', undefined, 'web')).token;
ok(!!admin, 'admin signs in');

// ── accounts, sites, two project contracts ────────────────────────────────────────────────────────────────────────
const pw = `Project-Gaps-${tag}-2026x`;
const staffUser = `pg.staff.${tag}`, driverUser = `pg.driver.${tag}`;
await P(admin, '/api/users', { username: staffUser, displayName: 'م. خالد (المقاول)', password: pw, role: 'Custom', levels: { Sales: 'Edit', Ops: 'Edit', Master: 'View' } });
const driver = (await P(admin, '/api/master/drivers', { name: `سائق نواقص ${tag}`, type: 'SmallTruck' })).j;
await P(admin, '/api/users', { username: driverUser, displayName: driver.name, password: pw, role: 'Driver', driverId: driver.id });
const truck = (await P(admin, '/api/master/vehicles', { plate: `ن ق ص ${tag.slice(0, 4)}`, capacity: 32000 })).j;
await P(admin, `/api/assignments/vehicles/${truck.id}`, { driverId: driver.id });
const staff = (await login(staffUser, pw, 'web')).token, drv = (await login(driverUser, pw, 'mobile')).token;
const siteA = (await P(admin, '/api/master/customers', { name: `مشروع ينبع ${tag}`, project: 'توسعة ينبع', site: 'الموقع أ — البوابة 2' })).j;
const siteB = (await P(admin, '/api/master/customers', { name: `مشروع ينبع ${tag}`, project: 'توسعة ينبع', site: 'الموقع ب — الرصيف' })).j;
const siteC = (await P(admin, '/api/master/customers', { name: `مشروع رابغ ${tag}`, project: 'محطة رابغ', site: 'الموقع الرئيسي' })).j;
// an Active contract is registered as already signed: Approve: Edit (admin); the staff account still builds its items
const C1 = (await P(admin, '/api/contracts', { customerId: siteA.id, title: `أعمال مشروع ينبع ${tag}`, from: monthStart, paymentDays: 30, status: 'Active' })).j;
const C2 = (await P(admin, '/api/contracts', { customerId: siteC.id, title: `أعمال محطة رابغ ${tag}`, from: monthStart, paymentDays: 30, status: 'Active' })).j;
ok(C1?.no && C2?.no, `contracts ${C1?.no} (ينبع) and ${C2?.no} (رابغ)`);

// ════ 2. items: per trip, lump-sum, measured ══════════════════════════════════════════════════════════════════════
let r = await P(staff, `/api/contracts/${C1.id}/items`, { code: '1.1', description: 'نقل ديزل إلى الموقع أ', unit: 'Trip', unitPrice: 1500, qty: 20, siteId: siteA.id, product: 'ديزل' });
const itTrip = r.j;
r = await P(staff, `/api/contracts/${C1.id}/items`, { code: '2.1', description: 'تجهيز وتشغيل محطة التزويد بالموقع', unit: 'Lump', unitPrice: 80000, qty: 1 });
const itLump = r.j;
ok(r.s === 200 && itLump.unit === 'Lump' && itLump.value === 80000 && itLump.progress === 0 && itLump.progressCap === 100, `item 2.1 lump-sum ${money(itLump?.value)}: progress ${itLump?.progress}% of ${itLump?.progressCap}%`, r.j);
r = await P(staff, `/api/contracts/${C1.id}/items`, { code: '3.1', description: 'توريد مياه للرش (م³)', unit: 'Measured', unitName: 'م³', unitPrice: 12.5, qty: 1000 });
const itMeas = r.j;
ok(r.s === 200 && itMeas.unitLabel === 'م³' && itMeas.value === 12500 && itMeas.progressCap === 1000, `item 3.1 measured: 1,000 ${itMeas?.unitLabel} × 12.5 = ${money(itMeas?.value)}`, r.j);
r = await P(staff, `/api/contracts/${C1.id}/items`, { code: '2.2', description: 'مقطوع بكسور', unit: 'Lump', unitPrice: 1000.123, qty: 1 });
ok(r.s === 400, `a lump value beyond halalas is refused: ${err(r)}`);
r = await P(staff, `/api/contracts/${C1.id}/items`, { code: '3.2', description: 'بالكمية بلا كمية', unit: 'Measured', unitName: 'م', unitPrice: 10, qty: 0 });
ok(r.s === 400, `a measured item needs its contracted quantity: ${err(r)}`);
await P(staff, '/api/tariffs', { side: 'Sell', contractId: C1.id, customerId: siteA.id, product: 'ديزل', basis: 'PerTrip', rate: 1500, from: monthStart });
const c2Lump = (await P(staff, `/api/contracts/${C2.id}/items`, { code: 'A', description: 'تشغيل محطة رابغ', unit: 'Lump', unitPrice: 50000, qty: 1 })).j;

// ── order with trips ──────────────────────────────────────────────────────────────────────────────────────────────
const station = (await G(admin, '/api/master/stations')).j.find(s => s.type === 'Aramco') ?? (await G(admin, '/api/master/stations')).j[0];
const quote = (await P(staff, '/api/quotes', { customerId: siteA.id, stationId: station.id, type: 'Transport', product: 'ديزل', qty: 25000, estTrips: 5 })).j;
await P(admin, `/api/quotes/${quote.id}/approve`, { note: 'معتمد' });
const conv = (await P(staff, `/api/quotes/${quote.id}/convert`)).j;
await attachRequiredDocs(admin, conv.orderId);
async function trip(n) {
  const d = (await P(admin, `/api/orders/${conv.orderId}/trips`, { vehicleId: truck.id, driverId: driver.id, stationId: station.id, sourceRef: `PG-${tag}-${n}`, qty: 5000, overrideReason: 'شاحنة المشروع' })).j;
  const id = d.tripId;
  await P(drv, `/api/trips/${id}/load`, { vehicleId: truck.id, qty: 5000, docNo: `ARM-PG-${tag}-${n}`, odometer: 500 + n });
  await P(drv, `/api/trips/${id}/depart`); await P(drv, `/api/trips/${id}/arrive`, { location: siteA.site });
  await P(drv, `/api/trips/${id}/unload`, { sealsOk: true });
  const dl = await P(drv, `/api/trips/${id}/deliver`, { received: 5000, leftInTank: 0, returned: 0, receiptNo: `RC-PG-${tag}-${n}`, hasMoreStops: false });
  if (dl.j?.trip?.status === 'AwaitingApproval') await P(admin, `/api/trips/${id}/approve`, { note: 'مطابق' }); else await P(admin, `/api/trips/${id}/resolve`, { note: 'حسب سند العميل' });
  return { ...d, status: (await G(admin, `/api/trips/${id}`)).j.view.trip.status };
}
const trips = [await trip(1), await trip(2), await trip(3)];
ok(trips.every(t => t.status === 'Approved'), `order ${conv.orderNo}: 3 approved trips ${trips.map(t => t.tripNo).join('، ')}`);

// ════ certificate 1: 3 trips + progress claims ═════════════════════════════════════════════════════════════════════
r = await P(staff, '/api/certificates', { contractId: C1.id, periodFrom: monthStart, periodTo: today, reviewerName: 'م. سارة', reviewerOrg: 'دار الهندسة' });
let cert = r.j; const certId = cert.certificate?.id;
ok(r.s === 200 && cert.certificate.lines === 3 && cert.certificate.totals.claimed === 4500, `${cert.certificate?.no}: 3 trip lines (${money(cert.certificate?.totals.claimed)})`, r.j);

// trip 4 executed after the certificate was opened: billed through the normal order invoice
trips.push(await trip(4));
r = await P(admin, `/api/orders/${conv.orderId}/invoice`);
const orderInv = r.j;
ok(r.s === 200 && orderInv.lines.length === 1 && orderInv.lines[0].tripId === trips[3].tripId,
  `1. order invoice ${orderInv?.no} bills trip 4 only — trips 1–3 are in ${cert.certificate.no} and are billed through it (${orderInv?.lines?.length} line)`, r.j);
const cand = (await G(staff, `/api/certificates/candidates?contractId=${C1.id}&from=${monthStart}&to=${today}`)).j;
const c4 = cand.find(x => x.id === trips[3].tripId);
ok(c4 && !c4.available && /مفوترة في فاتورة الطلب/.test(c4.problem), `1. trip 4 cannot enter a certificate: «${c4?.problem}»`, cand);
r = await P(staff, `/api/certificates/${certId}/lines`, { tripIds: [trips[3].tripId] });
ok(r.s === 400, `1. adding the invoiced trip 4 to the certificate is refused: ${err(r)}`);

r = await P(staff, `/api/certificates/${certId}/progress`, { contractItemId: itLump.id, cumulative: 30, note: 'تركيب الخزانات والمضخات' });
cert = r.j;
const lumpLine = cert.groups?.flatMap(g => g.lines).find(l => l.kind === 'Progress' && l.contractItemId === itLump.id);
ok(r.s === 200 && lumpLine?.amount === 24000 && lumpLine.prevProgress === 0 && lumpLine.cumProgress === 30 && lumpLine.qty === 30,
  `2. lump claim: cumulative 30% (previous 0%) → current 30% × 80,000 = ${money(lumpLine?.amount)}`, r.j);
r = await P(staff, `/api/certificates/${certId}/progress`, { contractItemId: itLump.id, cumulative: 50 });
ok(r.s === 400 && /مطالبة إنجاز مفتوحة/.test(err(r)), `2. a second open claim on the same item is refused: ${err(r)}`);
r = await P(staff, `/api/certificates/${certId}/progress`, { contractItemId: itMeas.id, cumulative: 1200 });
ok(r.s === 400, `2. a measured claim beyond the contracted 1,000 m³ is refused: ${err(r)}`);
r = await P(staff, `/api/certificates/${certId}/progress`, { contractItemId: itMeas.id, cumulative: 200 });
cert = r.j;
const measLine = cert.groups?.flatMap(g => g.lines).find(l => l.kind === 'Progress' && l.contractItemId === itMeas.id);
ok(r.s === 200 && measLine?.amount === 2500 && measLine.qty === 200, `2. measured claim: 200 m³ × 12.5 = ${money(measLine?.amount)}`, r.j);
r = await P(staff, `/api/certificates/${certId}/progress`, { contractItemId: itTrip.id, cumulative: 5 });
ok(r.s === 400, `2. a per-trip item is not claimed by progress: ${err(r)}`);
r = await P(staff, `/api/certificates/${certId}/submit`, { note: 'المستخلص الأول' });
cert = r.j;
ok(r.s === 200 && cert.certificate.reviewLines === 5 && cert.certificate.totals.claimed === 31000, `submitted: 5 lines, claimed ${money(cert.certificate?.totals.claimed)}`, r.j);

// contract 2: a certificate of progress only (no trips)
r = await P(staff, '/api/certificates', { contractId: C2.id, periodFrom: monthStart, periodTo: today, reviewerName: 'استشاري رابغ' });
const cert2 = r.j?.certificate;
ok(r.s === 200 && cert2?.lines === 0, `2. contract ${C2.no} with a lump item opens an empty certificate ${cert2?.no} for its progress claims`, r.j);
await P(staff, `/api/certificates/${cert2.id}/progress`, { contractItemId: c2Lump.id, cumulative: 10 });
r = await P(staff, `/api/certificates/${cert2.id}/submit`, {});
ok(r.s === 200 && r.j.certificate.totals.claimed === 5000, `${cert2.no}: 10% of 50,000 = ${money(r.j.certificate?.totals.claimed)} sent`, r.j);

// ════ 4. consultant role ══════════════════════════════════════════════════════════════════════════════════════════
const consUser = `pg.consultant.${tag}`, cons2User = `pg.consultant2.${tag}`, contrUser = `pg.contractor.${tag}`;
r = await P(admin, '/api/users', { username: consUser, displayName: 'م. سارة (الاستشاري)', password: pw, role: 'Consultant' });
ok(r.s === 400, `4. a consultant without contracts is refused: ${err(r)}`);
r = await P(admin, '/api/users', { username: consUser, displayName: 'م. سارة (الاستشاري)', password: pw, role: 'Consultant', contractIds: [C1.id], siteIds: [siteA.id] });
ok(r.s === 400, `4. a consultant with sites is refused: ${err(r)}`);
r = await P(admin, '/api/users', { username: consUser, displayName: 'م. سارة (الاستشاري)', password: pw, role: 'Consultant', contractIds: [crypto.randomUUID()] });
ok(r.s >= 400, `4. a consultant bound to an unknown contract is refused: ${err(r)}`);
r = await P(admin, '/api/users', { username: consUser, displayName: 'م. سارة (الاستشاري)', password: pw, role: 'Consultant', contractIds: [C1.id], levels: { Approve: 'Edit', Costs: 'Edit' } });
ok(r.s === 400, `4. a consultant with office permissions is refused: ${err(r)}`);
r = await P(admin, '/api/users', { username: consUser, displayName: 'م. سارة (الاستشاري)', password: pw, role: 'Consultant', contractIds: [C1.id] });
const consId = r.j?.id;
ok(r.s === 200, '4. admin creates the consultant bound to contract 1', r.j);
await P(admin, '/api/users', { username: cons2User, displayName: 'استشاري رابغ', password: pw, role: 'Consultant', contractIds: [C2.id] });
await P(admin, '/api/users', { username: contrUser, displayName: 'مهندس الموقع', password: pw, role: 'Contractor', siteIds: [siteA.id] });
const users = (await G(admin, '/api/users')).j;
const cu = users.find(u => u.username === consUser);
ok(cu?.role === 'Consultant' && cu.contractIds?.length === 1 && cu.contractIds[0] === C1.id && (cu.permissions ?? []).length === 0, '4. stored: consultant role, one contract, no office permission', cu);
const lc = await login(consUser, pw, 'web');
ok(lc.enrolled === true && !!lc.token, '4. the consultant must enrol two-step verification at first sign-in');
const cons = lc.token, cons2 = (await login(cons2User, pw, 'web')).token, contr = (await login(contrUser, pw, 'web')).token;
r = await G(cons, '/api/portal/me');
ok(r.j?.kind === 'consultant' && r.j.contracts.length === 1 && r.j.contracts[0].id === C1.id, `4. portal: «استشاري» of ${r.j?.contracts?.[0]?.no}`, r.j);
for (const p of ['/api/certificates', `/api/certificates/${certId}`, '/api/change-orders', '/api/orders', '/api/downtime', '/api/projects/cost-centers'])
  ok((await G(cons, p)).s === 403, `4. office ${p} is closed to the consultant (403)`);
r = await P(cons, `/api/certificates/${certId}/decide`, { lines: [{ lineId: lumpLine.id, approve: true }] });
ok(r.s === 403, '4. the office decide endpoint is closed to the consultant');
let list = (await G(cons, '/api/portal/consultant/certificates')).j;
ok(list.length === 1 && list[0].id === certId, `4. consultant 1 sees only ${cert.certificate.no}`, list);
list = (await G(cons2, '/api/portal/consultant/certificates')).j;
ok(list.length === 1 && list[0].id === cert2.id, `4. consultant 2 (contract ${C2.no}) sees only ${cert2.no}`, list);
ok((await G(cons2, `/api/portal/consultant/certificates/${certId}`)).s === 404, '4. consultant 2 cannot open the certificate of contract 1 (404)');
r = await P(cons2, `/api/portal/consultant/certificates/${certId}/decide`, { lines: [{ lineId: lumpLine.id, approve: true }] });
ok(r.s === 404, '4. consultant 2 cannot decide lines of contract 1 (404)');
ok((await G(contr, '/api/portal/consultant/certificates')).s === 403 && (await G(cons, '/api/portal/certificates')).s === 403, '4. contractor and consultant portals are separate (403 each way)');

// the consultant decides through the portal as itself
const all = cert.groups.flatMap(g => g.lines);
const tl = (i) => all.find(l => l.tripId === trips[i].tripId);
r = await P(cons, `/api/portal/consultant/certificates/${certId}/decide`, {
  onBehalfOf: 'should be ignored',
  lines: [
    { lineId: tl(0).id, approve: true }, { lineId: tl(1).id, approve: true },
    { lineId: tl(2).id, approve: false, reason: 'تغيّر موقع التفريغ؛ يلزم أمر تغيير' },
    { lineId: lumpLine.id, approve: true, approvedQty: 25, reason: 'المضخة الثانية لم تُختبر' },
    { lineId: measLine.id, approve: true },
  ],
});
let d = r.j;
const lines = () => d.groups.flatMap(g => g.lines);
const lump1 = lines().find(l => l.id === lumpLine.id);
ok(r.s === 200 && d.certificate.totals.approved === 25500 && lump1.approvedAmount === 20000 && lump1.approvedQty === 25,
  `4/2. consultant: trips 1–2 approved, trip 3 returned, lump approved 25 of 30 points (${money(lump1?.approvedAmount)}), measured approved → approved ${money(d.certificate?.totals.approved)}`, r.j);
ok(lines().filter(l => l.decidedAt).every(l => l.decidedRole === 'Consultant' && l.decidedBy === 'م. سارة (الاستشاري)') && d.trail.filter(e => e.byRole === 'Consultant').every(e => !e.onBehalfOf) && d.trail.some(e => e.byRole === 'Consultant'),
  '4. every decision is recorded as the consultant account itself (role Consultant, no «on behalf»)', d.trail.slice(-3));
{
  const e = await xlsx(cons, `/api/portal/consultant/certificates/${certId}/export`);
  const t = e.wb ? flat(e.wb, 'المستخلص') : '';
  ok(e.s === 200 && /تغيّر موقع التفريغ/.test(t) && /المضخة الثانية/.test(t) && /مُعاد|معاد/.test(t), '3. consultant portal Excel right after the review: the returned line with its reason and the partial-approval reason', t.slice(0, 400));
}
const itemsNow = (await G(staff, `/api/contracts/${C1.id}/items`)).j.items;
const lumpNow = itemsNow.find(i => i.id === itLump.id);
ok(lumpNow.progress === 25 && near(lumpNow.approvedQty, 0.25) && lumpNow.approvedAmount === 20000 && !lumpNow.openClaim, `2. item 2.1 now at ${lumpNow.progress}% approved (${money(lumpNow.approvedAmount)}), no open claim`, lumpNow);

// change order for trip 3, decided by the consultant in the portal
r = await P(staff, '/api/change-orders', { kind: 'Site', tripId: trips[2].tripId, newSiteId: siteB.id, priceImpact: 350, scheduleDays: 0, reason: 'تحويل التفريغ إلى الرصيف' });
const co = r.j;
await P(staff, `/api/change-orders/${co.id}/submit`, { note: 'للاعتماد' });
let cl = (await G(cons, '/api/portal/consultant/change-orders')).j;
ok(cl.some(x => x.id === co.id) && !(await G(cons2, '/api/portal/consultant/change-orders')).j.some(x => x.id === co.id), `4. ${co.no} appears for consultant 1 only`);
ok((await P(cons2, `/api/portal/consultant/change-orders/${co.id}/approve`, {})).s === 404, '4. consultant 2 cannot decide it (404)');
r = await P(cons, `/api/portal/consultant/change-orders/${co.id}/approve`, { note: 'معتمد من الاستشاري' });
ok(r.s === 200 && r.j.status === 'Approved' && (await G(staff, `/api/change-orders/${co.id}`)).j.changeOrder?.decidedRole === 'Consultant', `4. consultant approves ${co.no} in the portal (recorded as Consultant)`, r.j);

// ════ 1. invoice from the certificate ═════════════════════════════════════════════════════════════════════════════
r = await P(staff, `/api/certificates/${certId}/lines`, { changeOrderIds: [co.id] });
r = await P(staff, `/api/certificates/${certId}/submit`, { note: 'أمر التغيير' });
d = r.j;
ok(r.s === 200 && d.certificate.reviewLines === 1 && d.invoiceable === false, '1. change-order line sent; the certificate is not invoiceable while a line is under review');
r = await P(admin, `/api/certificates/${certId}/invoice`);
ok(r.s === 400, `1. invoice refused while a line is under review: ${err(r)}`);
ok((await P(staff, `/api/certificates/${certId}/invoice`)).s === 403, '1. drafting the invoice needs Costs: Edit (staff without it: 403)');
const coLine = d.groups.flatMap(g => g.lines).find(l => l.kind === 'ChangeOrder');
r = await P(admin, `/api/certificates/${certId}/decide`, { onBehalfOf: 'م. سارة — هاتفيًا', lines: [{ lineId: coLine.id, approve: true }] });
d = r.j;
const coDec = d.groups.flatMap(g => g.lines).find(l => l.id === coLine.id);
ok(r.s === 200 && coDec.decidedRole !== 'Consultant' && d.trail.some(e => e.onBehalfOf === 'م. سارة — هاتفيًا'), '4. staff can still decide on behalf of the consultant (named)');
ok(d.invoiceable === true && d.certificate.totals.approved === 25850, `1. all lines decided; approved ${money(d.certificate.totals.approved)} → invoiceable`);
r = await P(admin, `/api/certificates/${certId}/invoice`);
const inv = r.j;
const kinds = (inv?.lines ?? []).map(l => l.kind).sort().join(',');
ok(r.s === 200 && inv.certificateId === certId && inv.subtotal === 25850 && near(inv.vat, 3877.5) && near(inv.total, 29727.5) && inv.lines.length === 5 && kinds === 'ChangeOrder,Progress,Progress,Trip,Trip',
  `1. invoice ${inv?.no}: 2 trips 3,000 + lump 20,000 + measured 2,500 + change order 350 = ${money(inv?.subtotal)} + VAT ${money(inv?.vat)} = ${money(inv?.total)}; returned trip 3 left out`, r.j);
ok(!inv.lines.some(l => l.tripId === trips[2].tripId) && inv.lines.every(l => l.certificateLineId), '1. every invoice line points to its certificate line; the returned line is not invoiced');
r = await P(admin, `/api/certificates/${certId}/invoice`);
ok(r.s === 400, `1. a second invoice for the same certificate is refused: ${err(r)}`);
d = (await G(staff, `/api/certificates/${certId}`)).j;
ok(d.certificate.invoice?.id === inv.id && d.canEdit === false && d.invoiceable === false, `1. the certificate shows its invoice ${d.certificate.invoice?.no} and is frozen`);
const invView = (await G(admin, `/api/invoices/${inv.id}`)).j;
ok((invView.invoice ?? invView).certificateNo === cert.certificate.no, `1. the invoice shows its certificate ${(invView.invoice ?? invView).certificateNo}`, invView);
r = await P(staff, `/api/certificates/${certId}/progress`, { contractItemId: itMeas.id, cumulative: 300 });
ok(r.s === 400 && /مفوتر/.test(err(r)), `1. an invoiced certificate takes no new claims: ${err(r)}`);
r = await P(admin, `/api/orders/${conv.orderId}/invoice`);
ok(r.s === 400, `1. the order invoice still finds nothing new (trips 1–2 billed by the certificate, 3 still certified, 4 invoiced): ${err(r)}`);
r = await P(admin, `/api/invoices/${inv.id}/issue`);
ok(r.s === 200, `1. invoice ${inv.no} issued`);
await P(admin, `/api/invoices/${inv.id}/collect`, { amount: 10000, method: 'تحويل' });

// returned trip 3 released for a later certificate
const t3 = d.groups.flatMap(g => g.lines).find(l => l.tripId === trips[2].tripId);
r = await D(staff, `/api/certificates/${certId}/lines/${t3.id}`);
ok(r.s === 200 || r.s === 204, `1. after invoicing, the returned trip-3 line is withdrawn for a later certificate (${r.s})`, r.j);
r = await P(staff, '/api/certificates', { contractId: C1.id, periodFrom: monthStart, periodTo: today, reviewerName: 'م. سارة' });
const certB = r.j;
ok(r.s === 200 && certB.certificate.lines === 1 && certB.groups[0].lines[0].tripId === trips[2].tripId, `1. next certificate ${certB.certificate?.no} collects trip 3 only (trip 4 stays with its order invoice)`, r.j);
r = await P(staff, `/api/certificates/${certB.certificate.id}/progress`, { contractItemId: itLump.id, cumulative: 60 });
const lump2 = r.j?.groups?.flatMap(g => g.lines).find(l => l.kind === 'Progress');
ok(r.s === 200 && lump2.prevProgress === 25 && lump2.qty === 35 && lump2.amount === 28000, `2. next lump claim: cumulative 60%, previous approved 25% → ${lump2?.qty} points = ${money(lump2?.amount)}`, r.j);
r = await P(staff, `/api/certificates/${certB.certificate.id}/progress`, { contractItemId: itMeas.id, cumulative: 150 });
ok(r.s === 400, `2. a cumulative quantity below what is approved (200) is refused: ${err(r)}`);

// ════ 3. Excel ════════════════════════════════════════════════════════════════════════════════════════════════════
let x = await xlsx(staff, `/api/certificates/${certId}/export`);
ok(x.s === 403, '3. office export needs Export: Edit (staff without it: 403)');
x = await xlsx(admin, `/api/certificates/${certId}/export`);
const sheet = x.wb ? flat(x.wb, 'المستخلص') : '';
ok(x.s === 200 && /spreadsheetml/.test(x.type) && x.name.includes(cert.certificate.no), `3. office: ${cert.certificate.no}.xlsx downloaded`);
ok(/2\.1/.test(sheet) && /3\.1/.test(sheet) && sheet.includes(co.no) && /25850|25,850/.test(sheet) && /29727\.5|29,727\.5/.test(sheet),
  '3. sheet «المستخلص»: items 2.1 / 3.1, the change order, totals 25,850 and net 29,727.50', sheet.slice(-900));
x = await xlsx(contr, `/api/portal/certificates/${certId}/export`);
ok(x.s === 200 && x.wb, '3. contractor portal: own certificate exported');
ok((await xlsx(contr, `/api/portal/certificates/${cert2.id}/export`)).s === 404, '3. contractor portal: another site\'s certificate → 404');
ok((await xlsx(cons, `/api/portal/consultant/certificates/${certId}/export`)).s === 200, '3. consultant portal: certificate of its contract exported');
ok((await xlsx(cons2, `/api/portal/consultant/certificates/${certId}/export`)).s === 404, '3. consultant 2: certificate of another contract → 404');

// ════ 5. downtime ═════════════════════════════════════════════════════════════════════════════════════════════════
const h = (hoursAgo) => new Date(Date.now() - hoursAgo * 3600e3).toISOString();
const dt = (b) => P(staff, '/api/downtime', { contractId: C1.id, subject: 'Equipment', subjectName: 'مضخة 2', reason: 'Breakdown', estimatedCost: 0, ...b });
r = await dt({ start: h(10), end: h(6), estimatedCost: 1200, vehicleId: truck.id, tripId: trips[0].tripId });
const dt1 = r.j;
ok(r.s === 200 && dt1.no?.startsWith('DT-') && dt1.hours === 4 && dt1.tripNo === trips[0].tripNo, `5. ${dt1?.no}: breakdown 4 h, cost 1,200, linked to trip ${dt1?.tripNo}`, r.j);
r = await dt({ start: h(30), end: h(27), subject: 'Team', subjectName: 'فريق التفريغ', reason: 'Weather', estimatedCost: 900 });
r = await dt({ start: h(50), end: h(48), reason: 'Breakdown', estimatedCost: 600 });
r = await dt({ start: h(3), end: null, subject: 'Team', subjectName: 'فريق الموقع', reason: 'Other', reasonText: 'انتظار تصريح الدفاع المدني', estimatedCost: 300 });
const dtOpen = r.j;
ok(r.s === 200 && dtOpen.open === true && dtOpen.hours >= 2.9, `5. open stop ${dtOpen?.no} counts hours until now (${dtOpen?.hours} h)`, r.j);
ok((await dt({ start: h(2), end: h(4) })).s === 400, '5. end before start is refused');
ok((await dt({ start: h(2), reason: 'Other' })).s === 400, '5. «أخرى» needs the reason text');
ok((await dt({ start: new Date(Date.now() + 86400e3).toISOString() })).s === 400, '5. a start in the future is refused');
ok((await dt({ start: h(2), tripId: trips[0].tripId, contractId: C2.id })).s === 400, '5. a trip of another contract is refused');
ok((await P(cons, '/api/downtime', { contractId: C1.id, start: h(1), subject: 'Team', subjectName: 'فريق', reason: 'Weather', estimatedCost: 0 })).s === 403, '5. the consultant cannot write the downtime log');
r = await U(staff, `/api/downtime/${dtOpen.id}`, { contractId: C1.id, start: h(3), end: h(1), subject: 'Team', subjectName: 'فريق الموقع', reason: 'Other', reasonText: 'انتظار تصريح الدفاع المدني', estimatedCost: 300 });
ok(r.s === 200 && r.j.open === false && near(r.j.hours, 2), `5. the open stop is closed: 2 h`, r.j);
r = await upload(staff, `/api/downtime/${dt1.id}/files`, 'breakdown.pdf', 'application/pdf', PDF);
ok(r.s === 200, '5. a PDF is attached to the breakdown');
ok((await upload(staff, `/api/downtime/${dt1.id}/files`, 'x.html', 'text/html', '<script>1</script>')).s === 400, '5. an HTML file is refused');
r = await G(staff, `/api/downtime/${dt1.id}`);
ok(r.j?.files?.length === 1 && r.j.entry.files === 1, '5. the stop lists its attachment');
const fileRes = await fetch(`${B}/api/downtime/${dt1.id}/files/${r.j.files[0].id}`, { headers: { authorization: 'Bearer ' + staff } });
ok(fileRes.status === 200, '5. the attachment opens');
r = await G(staff, `/api/downtime/report?contractId=${C1.id}`);
const rep = r.j;
ok(r.s === 200 && rep.summary.count === 4 && near(rep.summary.hours, 11) && rep.summary.cost === 3000 && rep.reasons[0].reason === 'Breakdown' && rep.reasons[0].count === 2 && near(rep.reasons[0].hours, 6),
  `5. report: 4 stops, ${rep?.summary?.hours} h, ${money(rep?.summary?.cost)}; most frequent «${rep?.reasons?.[0]?.label}» ×${rep?.reasons?.[0]?.count} (${rep?.reasons?.[0]?.hours} h, ${rep?.reasons?.[0]?.share}%)`, rep);
ok(rep.contracts.length === 1 && rep.contracts[0].contractNo === C1.no && rep.contracts[0].topReason === 'عطل' || rep.contracts[0]?.topReason, `5. per contract: ${rep.contracts[0]?.contractNo} — ${rep.contracts[0]?.hours} h, top reason «${rep.contracts[0]?.topReason}»`);
ok((await G(staff, `/api/downtime?contractId=${C1.id}&reason=Weather`)).j.length === 1, '5. the log filters by reason');
x = await xlsx(staff, `/api/downtime/report?contractId=${C1.id}&format=xlsx`);
ok(x.s === 403, '5. downtime Excel needs Export: Edit');
x = await xlsx(admin, `/api/downtime/report?contractId=${C1.id}&format=xlsx`);
ok(x.s === 200 && rowsOf(x.wb, 'الأسباب').length >= 4 && rowsOf(x.wb, 'السجل').length === 5 && /مضخة 2/.test(flat(x.wb, 'السجل')), '5. Excel: sheets الأسباب / حسب العقد / السجل');

// ════ 6. cost center ══════════════════════════════════════════════════════════════════════════════════════════════
const tank = (await P(admin, `/api/sites/${siteA.id}/tanks`, { name: `خزان ينبع ${tag}`, product: 'ديزل', capacity: 50000, safetyLevel: 2000, dailyUsage: 1500, isActive: true })).j;
const recv = await P(admin, `/api/sites/${siteA.id}/tanks/${tank.id}/movements`, { kind: 'Count', qty: 5000, ref: `OPEN-${tag}`, note: 'جرد افتتاحي — مشرف الموقع' });
r = await P(admin, `/api/sites/${siteA.id}/tanks/${tank.id}/movements`, { kind: 'Issue', qty: 300, equipment: 'مولد 1', equipmentMeter: 100, receivedBy: 'المشغل', ref: `SR-${tag}` });
ok(r.s === 200, `6. 300 L issued from the project site tank to «مولد 1» (${recv.s}/${r.s})`, r.j);
ok((await G(staff, `/api/projects/${C1.id}/cost-center`)).s === 403, '6. the cost center needs Costs: View');
r = await G(admin, `/api/projects/${C1.id}/cost-center`);
const cc = r.j, s = cc?.summary;
ok(r.s === 200 && s.trips === 4 && near(s.fuelIssued, 300) && s.downtimeCost === 3000 && near(s.downtimeHours, 11), `6. ${C1.no}: ${s?.trips} trips, ${s?.fuelIssued} L issued on site, downtime ${money(s?.downtimeCost)} / ${s?.downtimeHours} h`, cc?.summary);
ok(near(s.otherRevenue, 22850) && s.revenue > 22850 && near(s.profit, s.revenue - s.totalCost) && near(s.totalCost, s.tripCosts + s.downtimeCost),
  `6. revenue ${money(s.revenue)} (trips ${money(s.tripRevenue)} + approved progress / change orders ${money(s.otherRevenue)}); costs ${money(s.totalCost)}; net ${money(s.profit)} (${s.margin}%)`, s);
ok(near(s.invoiced, 29727.5) && near(s.collected, 10000) && near(s.outstanding, 19727.5) && cc.certificates.length === 2 && cc.orderInvoices.length === 1,
  `6. invoiced (issued) ${money(s.invoiced)}, collected ${money(s.collected)}, outstanding ${money(s.outstanding)}; 2 certificates, 1 order invoice (draft)`, { s, c: cc.certificates, o: cc.orderInvoices });
ok(cc.fuel.some(f => f.equipment === 'مولد 1' && near(f.liters, 300)) && cc.downtime.some(x => x.reason === 'عطل' || x.count === 2), '6. fuel per equipment and downtime per reason listed', { f: cc.fuel, d: cc.downtime });
const list6 = (await G(admin, '/api/projects/cost-centers')).j;
ok(list6.some(x => x.id === C1.id) && list6.some(x => x.id === C2.id), '6. both project contracts in the cost-center list');
x = await xlsx(admin, `/api/projects/${C1.id}/cost-center?format=xlsx`);
ok(x.s === 200 && ['الخلاصة', 'الرحلات', 'صرف الوقود', 'التوقف', 'المستخلصات والفواتير'].every(n => rowsOf(x.wb, n).length >= 1) && rowsOf(x.wb, 'الرحلات').length >= 5,
  '6. Excel: الخلاصة / الرحلات / صرف الوقود / التوقف / المستخلصات والفواتير');

// ════ 4. scope change revokes the consultant's sessions ═══════════════════════════════════════════════════════════
r = await U(admin, `/api/users/${consId}/permissions`, { username: consUser, displayName: 'م. سارة (الاستشاري)', role: 'Consultant', contractIds: [C1.id, C2.id] });
ok(r.s === 204 || r.s === 200, `4. admin adds contract 2 to the consultant (${r.s})`, r.j);
ok((await G(cons, '/api/portal/me')).s === 401, '4. the consultant\'s open session is revoked on the scope change (401)');
const cons3 = (await login(consUser, pw, 'web')).token;
list = (await G(cons3, '/api/portal/consultant/certificates')).j;
ok(list.length === 2 && list.some(c => c.id === cert2.id) && list.some(c => c.id === certId), `4. signed in again: the sent certificates of both contracts (${list.length}; the draft stays with the contractor)`);

console.log(`\n${passes} passed, ${fails} failed`);
