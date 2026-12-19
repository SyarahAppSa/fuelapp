// «مستخلص إنجاز النقل» + «أوامر التغيير» — the customer's acceptance scenario (docs/REQUIREMENTS-LOGISTICS.md, message 2), through the API only:
//   a project contract with an item (per trip, site A) and a sell tariff → quote → approved → order; 8 trips driven by the driver and approved;
//   the contractor opens a certificate for the period: it collects the 8 trips; the consultant approves 7 and returns 1 (the unloading site changed);
//   the contractor opens a change order for that trip with the diversion cost, attaches the approval document, gets it approved (recorded only: the trip
//   was delivered), adds the change-order line and resubmits the returned line linked to it; the consultant approves. A final table shows what is
//   approved and pending at each step, the amount before / after the change and who approved every step.
//   Also: a trip cannot be put in a second certificate; a site change on a trip not delivered yet moves the trip; roles are enforced.
// Run: API=http://127.0.0.1:5621 MFA_STORE=/tmp/mfa.json node tests/certificates-e2e.mjs
import { call as rawCall, token, B } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 600)); } };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const money = (v) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);   // KSA day
const monthStart = today.slice(0, 8) + '01';

const admin = await token('admin');
ok(!!admin, 'admin signs in');

// ── people: the contractor (sales + operations), the consultant (reviewer: Approve) and a driver with his own truck ─────────────
const contractorUser = `contractor.${tag}`, consultantUser = `consultant.${tag}`, driverUser = `pcdriver.${tag}`;
const pw = `Project-Cert-${tag}-2026x`;
let r = await P(admin, '/api/users', { username: contractorUser, displayName: 'م. خالد (المقاول)', password: pw, role: 'Custom', levels: { Sales: 'Edit', Ops: 'Edit', Master: 'View' } });
ok(r.s === 200, 'admin creates the contractor account (Sales + Ops: Edit, no Approve)', r.j);
r = await P(admin, '/api/users', { username: consultantUser, displayName: 'م. سارة (الاستشاري)', password: pw, role: 'Custom', levels: { Approve: 'Edit', Sales: 'View' } });
ok(r.s === 200, 'admin creates the consultant account (Approve: Edit, Sales: View)', r.j);
const driver = (await P(admin, '/api/master/drivers', { name: `سائق المشروع ${tag}`, type: 'SmallTruck' })).j;
r = await P(admin, '/api/users', { username: driverUser, displayName: driver.name, password: pw, role: 'Driver', driverId: driver.id });
ok(r.s === 200, 'admin creates the driver account', r.j);
const truck = (await P(admin, '/api/master/vehicles', { plate: `م ش ر ${tag.slice(0, 4)}`, capacity: 32000 })).j;
await P(admin, `/api/assignments/vehicles/${truck.id}`, { driverId: driver.id });
const { login } = await import('./fuauth.mjs');
const contractor = (await login(contractorUser, pw, 'web')).token, consultant = (await login(consultantUser, pw, 'web')).token, drv = (await login(driverUser, pw, 'mobile')).token;
ok(contractor && consultant && drv, 'contractor, consultant and driver sign in (two-step verification enrolled)');

// ── the project: two sites, a contract with an item for site A (1,500 per trip, 20 trips) and a sell tariff ─────────────────
const siteA = (await P(admin, '/api/master/customers', { name: `مشروع الجبيل ${tag}`, project: 'توسعة الجبيل', site: 'الموقع أ — البوابة 3' })).j;
const siteB = (await P(admin, '/api/master/customers', { name: `مشروع الجبيل ${tag}`, project: 'توسعة الجبيل', site: 'الموقع ب — الردم الشمالي' })).j;
// registered directly as signed (status Active skips the approval flow, so it needs Approve: Edit, i.e. the admin)
const contract = (await P(admin, '/api/contracts', { customerId: siteA.id, title: `نقل ديزل مشروع الجبيل ${tag}`, from: monthStart, to: null, paymentDays: 30, status: 'Active' })).j;
ok(contract?.no?.startsWith('CT-'), `contract ${contract?.no} for the project`);
r = await P(contractor, `/api/contracts/${contract.id}/items`, { code: '1.1', description: 'نقل ديزل بالصهريج إلى الموقع أ', unit: 'Trip', unitPrice: 1500, qty: 20, siteId: siteA.id, product: 'ديزل' });
const item = r.j;
ok(r.s === 200 && item.value === 30000 && item.remaining === 20, `item 1.1: 20 trips × 1,500 = ${money(item.value)}; remaining ${item.remaining}`, r.j);
r = await P(contractor, `/api/contracts/${contract.id}/items`, { code: '1.1', description: 'مكرر', unit: 'Trip', unitPrice: 1, qty: 1 });
ok(r.s === 400, `a second item with the same code is refused: ${r.j?.error ?? r.j?.message ?? r.s}`);
await P(contractor, '/api/tariffs', { side: 'Sell', contractId: contract.id, customerId: siteA.id, product: 'ديزل', basis: 'PerTrip', rate: 1500, from: monthStart });
const station = (await G(admin, '/api/master/stations')).j.find(s => s.type === 'Aramco') ?? (await G(admin, '/api/master/stations')).j[0];
const quote = (await P(contractor, '/api/quotes', { customerId: siteA.id, stationId: station.id, type: 'Transport', product: 'ديزل', qty: 45000, estTrips: 9 })).j;
await P(admin, `/api/quotes/${quote.id}/approve`, { note: 'معتمد' });
const conv = (await P(contractor, `/api/quotes/${quote.id}/convert`)).j;
const order = (await G(admin, `/api/orders/${conv.orderId}`)).j.order;
const linked = (await G(contractor, `/api/contracts/${contract.id}/items`)).j.orders;
ok(conv.orderNo && linked.some(o => o.id === order.id), `quote ${quote.no} → order ${order?.no} linked to contract ${contract.no}`, linked);
await attachRequiredDocs(admin, order.id);

// ── 8 executed trips: dispatched, driven by the driver (load → depart → arrive → unload → deliver), approved by operations ───
async function trip(n, { drive = true } = {}) {
  const d = await P(admin, `/api/orders/${order.id}/trips`, { vehicleId: truck.id, driverId: driver.id, stationId: station.id, sourceRef: `AR-${tag}-${n}`, qty: 5000, overrideReason: 'شاحنة المشروع؛ الوثائق قيد الرفع' });
  if (!d.j?.tripId) { ok(false, `dispatch trip ${n}`, d.j); return null; }
  if (!drive) return d.j;
  const id = d.j.tripId;
  const steps = [
    await P(drv, `/api/trips/${id}/load`, { vehicleId: truck.id, qty: 5000, docNo: `ARM-${tag}-${n}`, odometer: 1000 + n }),
    await P(drv, `/api/trips/${id}/depart`),
    await P(drv, `/api/trips/${id}/arrive`, { location: n === 8 ? siteB.site : siteA.site, lat: 27.0, lng: 49.6 }),
    await P(drv, `/api/trips/${id}/unload`, { sealsOk: true }),
    await P(drv, `/api/trips/${id}/deliver`, { received: 5000, leftInTank: 0, returned: 0, receiptNo: `RC-${tag}-${n}`, hasMoreStops: false }),
  ];
  const bad = steps.find(s => s.s !== 200);
  if (bad) { ok(false, `driver steps of trip ${n}`, bad.j); return null; }
  const st = steps[4].j.trip.status;
  const ap = st === 'AwaitingApproval' ? await P(admin, `/api/trips/${id}/approve`, { note: 'مطابق' }) : await P(admin, `/api/trips/${id}/resolve`, { note: 'شاحنة بدون عداد: الاستلام حسب سند العميل 5,000 لتر' });
  return { ...d.j, status: ap.j?.trip?.status ?? ap.j?.view?.trip?.status ?? (await G(admin, `/api/trips/${id}`)).j.view.trip.status };
}
const trips = [];
for (let n = 1; n <= 8; n++) trips.push(await trip(n));
ok(trips.every(t => t?.status === 'Approved'), `8 trips executed and approved: ${trips.map(t => t?.tripNo).join('، ')}`);
const diverted = trips[7];

// ── step 1: certificate collects the 8 trips ───────────────────────────────────────────────────────────────────────
const steps = [];
const snap = (label, d) => {
  const c = d.certificate;
  steps.push({ step: label, status: c.statusLabel, claimed: c.totals.claimed, approved: c.totals.approved, pending: c.totals.pending, before: c.totals.beforeChanges, after: c.totals.afterChanges, lines: `${c.approvedLines}/${c.lines}` });
};
const cand = (await G(contractor, `/api/certificates/candidates?contractId=${contract.id}&from=${monthStart}&to=${today}`)).j;
ok(cand.filter(x => x.available).length === 8, `preview: ${cand.filter(x => x.available).length} executions available for the period`, cand);
r = await P(contractor, '/api/certificates', { contractId: contract.id, periodFrom: monthStart, periodTo: today, reviewerName: 'م. سارة', reviewerOrg: 'مكتب الاستشاري — دار الهندسة', notes: 'المستخلص الأول' });
let cert = r.j;
const certId = cert.certificate?.id;
ok(r.s === 200 && cert.certificate.lines === 8 && cert.certificate.totals.claimed === 12000, `${cert.certificate?.no}: 8 lines collected, claimed ${money(cert.certificate?.totals.claimed)}`, r.j);
snap('1. إنشاء المستخلص (مسودة)', cert);
r = await P(contractor, '/api/certificates', { contractId: contract.id, periodFrom: monthStart, periodTo: today, reviewerName: 'x' });
ok(r.s === 400, `a second certificate for the same period finds nothing new: ${r.j?.error ?? r.j?.message}`);
r = await P(contractor, `/api/certificates/${certId}/lines`, { tripIds: [trips[0].tripId] });
ok(r.s === 400 && /مدرج في المستخلص/.test(JSON.stringify(r.j)), `the same trip cannot be added twice: ${r.j?.error ?? r.j?.message}`);

r = await P(consultant, `/api/certificates/${certId}/submit`, {});
ok(r.s === 403, 'the consultant cannot send the certificate (contractor side)');
r = await P(contractor, `/api/certificates/${certId}/submit`, { note: 'نرجو الاعتماد' });
cert = r.j;
ok(r.s === 200 && cert.certificate.status === 'Submitted' && cert.certificate.reviewLines === 8, `sent to ${cert.certificate?.reviewerName} (${cert.certificate?.reviewerOrg}): 8 lines under review`, r.j);
snap('2. إرسال للاستشاري', cert);

// ── step 2: the consultant approves 7 and returns the diverted trip ───────────────────────────────────────────────────
const lines = cert.groups.flatMap(g => g.lines);
const lineOf = (tripId) => lines.find(l => l.tripId === tripId);
r = await P(contractor, `/api/certificates/${certId}/decide`, { lines: [{ lineId: lines[0].id, approve: true }] });
ok(r.s === 403, 'the contractor cannot approve his own certificate lines');
r = await P(consultant, `/api/certificates/${certId}/decide`, {
  onBehalfOf: 'م. سارة — مكتب الاستشاري',
  lines: trips.map((t, i) => i < 7 ? { lineId: lineOf(t.tripId).id, approve: true } : { lineId: lineOf(t.tripId).id, approve: false, reason: 'تغيّر موقع التفريغ إلى الموقع ب؛ يلزم أمر تغيير معتمد بتكلفة التحويل' }),
});
cert = r.j;
ok(r.s === 200 && cert.certificate.status === 'PartiallyApproved' && cert.certificate.totals.approved === 10500 && cert.certificate.totals.pending === 1500,
  `consultant: 7 approved (${money(cert.certificate?.totals.approved)}), 1 returned (${money(cert.certificate?.totals.returned)}) → ${cert.certificate?.statusLabel}`, r.j);
snap('3. الاستشاري يعتمد 7 ويعيد 1', cert);
const returned = cert.groups.flatMap(g => g.lines).find(l => l.status === 'Returned');
ok(returned?.tripId === diverted.tripId && /الموقع ب/.test(returned.returnReason), `returned line ${returned?.ref}: «${returned?.returnReason}»`);
const itemNow = cert.groups[0].item;
ok(itemNow.approvedQty === 7 && itemNow.remaining === 13, `item 1.1: approved ${itemNow.approvedQty} of 20 trips, remaining ${itemNow.remaining}`);

// ── step 3: change order for the diverted trip (+350 diversion cost, +1 day), approval document attached, approved ─────────
r = await P(contractor, '/api/change-orders', { kind: 'Site', tripId: diverted.tripId, newSiteId: siteB.id, priceImpact: 350, scheduleDays: 1, reason: 'طلب المالك تحويل التفريغ إلى الموقع ب (الردم الشمالي) بعد الإسناد' });
const co = r.j;
ok(r.s === 200 && co.no.startsWith('CO-') && co.contractItemId === item.id && /الموقع أ/.test(co.originalValue) && /الموقع ب/.test(co.newValue),
  `${co.no}: «${co.originalValue}» → «${co.newValue}», +${money(co.priceImpact)}, +${co.scheduleDays} day, item ${co.item}`, r.j);
const pdf = new Blob([Buffer.from('%PDF-1.4\n% موافقة المالك على تكلفة التحويل\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')], { type: 'application/pdf' });
const f = new FormData(); f.append('file', pdf, 'owner-approval-diversion.pdf'); f.append('kind', 'approval');
const up = await fetch(`${B}/api/change-orders/${co.id}/files`, { method: 'POST', headers: { authorization: 'Bearer ' + contractor }, body: f });
ok(up.status === 200, `approval document attached to ${co.no}`);
const bad = new FormData(); bad.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'x.html');
ok((await fetch(`${B}/api/change-orders/${co.id}/files`, { method: 'POST', headers: { authorization: 'Bearer ' + contractor }, body: bad })).status === 400, 'an HTML file is refused');
r = await P(contractor, `/api/change-orders/${co.id}/approve`, {});
ok(r.s === 403, 'the contractor cannot approve his change order');
await P(contractor, `/api/change-orders/${co.id}/submit`, { note: 'مرفق موافقة المالك' });
r = await P(consultant, `/api/change-orders/${co.id}/approve`, { note: 'التكلفة مطابقة لموافقة المالك' });
ok(r.s === 200 && r.j.status === 'Approved' && r.j.effect === 'recorded', `${co.no} approved by ${r.j?.decidedBy}; effect: ${r.j?.effectNote}`, r.j);
const tripAfter = (await G(admin, `/api/trips/${diverted.tripId}`)).j.view.trip;
ok(tripAfter.customerId === siteA.id, 'the delivered trip keeps its recorded site; the original stays in the change order');

// ── step 4: the contractor adds the change-order line and resubmits the returned line linked to it ────────────────────
r = await P(contractor, `/api/certificates/${certId}/lines`, { changeOrderIds: [co.id] });
cert = r.j;
ok(r.s === 200 && cert.certificate.totals.afterChanges === 12350, `change-order line added: before ${money(cert.certificate?.totals.beforeChanges)} → after ${money(cert.certificate?.totals.afterChanges)}`, r.j);
snap('4. إضافة بند أمر التغيير', cert);
r = await P(contractor, `/api/certificates/${certId}/submit`, { corrections: [{ lineId: returned.id, correction: `أُرفق أمر التغيير ${co.no} المعتمد بتكلفة التحويل`, changeOrderId: co.id }] });
cert = r.j;
ok(r.s === 200 && cert.certificate.reviewLines === 2, `resubmitted: the returned line + the change-order line under review (${money(cert.certificate?.totals.underReview)})`, r.j);
snap('5. إعادة الإرسال بعد الاستكمال', cert);
r = await P(contractor, `/api/certificates/${certId}/lines`, { changeOrderIds: [co.id] });
ok(r.s === 400, 'the change order cannot be added twice either');

// ── step 5: the consultant approves both ──────────────────────────────────────────────────────────────────────────
const open = cert.groups.flatMap(g => g.lines).filter(l => l.status === 'Submitted');
r = await P(consultant, `/api/certificates/${certId}/decide`, { lines: open.map(l => ({ lineId: l.id, approve: true })) });
cert = r.j;
ok(r.s === 200 && cert.certificate.status === 'Approved' && cert.certificate.totals.approved === 12350 && cert.certificate.totals.pending === 0,
  `${cert.certificate?.no} ${cert.certificate?.statusLabel}: approved ${money(cert.certificate?.totals.approved)}, pending ${money(cert.certificate?.totals.pending)}`, r.j);
snap('6. الاستشاري يعتمد البند المستكمل وأمر التغيير', cert);
r = await P(contractor, `/api/certificates/${certId}/lines`, { tripIds: [trips[1].tripId] });
ok(r.s === 400, 'an approved certificate takes no more lines');

// ── a site change on a trip not delivered yet moves the trip ──────────────────────────────────────────────────────────
const t9 = await trip(9, { drive: false });
const co2 = (await P(contractor, '/api/change-orders', { kind: 'Site', tripId: t9.tripId, newSiteId: siteB.id, priceImpact: 0, reason: 'تحويل الرحلة قبل التحميل' })).j;
await P(contractor, `/api/change-orders/${co2.id}/submit`, {});
r = await P(consultant, `/api/change-orders/${co2.id}/approve`, {});
const t9After = (await G(admin, `/api/trips/${t9.tripId}`)).j.view.trip;
ok(r.j?.effect === 'applied' && t9After.customerId === siteB.id, `${co2.no} on ${t9.tripNo} (not loaded): applied — the trip now goes to site B; original «${co2.originalValue}» kept on the change order`);
await P(admin, `/api/trips/${t9.tripId}/cancel`, { note: 'تنظيف بعد الاختبار' });

// ── final tables ──────────────────────────────────────────────────────────────────────────────────────────────────
console.log('\n══ المستخلص خطوة بخطوة ══');
console.table(steps.map(s => ({ 'الخطوة': s.step, 'الحالة': s.status, 'المطالب': money(s.claimed), 'المعتمد': money(s.approved), 'المعلّق': money(s.pending), 'قبل التغيير': money(s.before), 'بعد التغيير': money(s.after), 'بنود معتمدة': s.lines })));
const final = (await G(contractor, `/api/certificates/${certId}`)).j;
console.log(`\n══ ${final.certificate.no} — العقد ${final.contract.no} — المراجع: ${final.certificate.reviewerName} (${final.certificate.reviewerOrg}) ══`);
console.table(final.groups.flatMap(g => g.lines).map(l => ({
  'البند': l.ref, 'النوع': l.kind === 'Trip' ? 'رحلة' : 'أمر تغيير', 'الكمية': l.qty, 'السعر': money(l.unitPrice), 'المبلغ': money(l.amount), 'الحالة': l.statusLabel,
  'المعتمد': money(l.approvedAmount), 'اعتمده': l.decidedBy, 'سبب الإرجاع': l.returnReason ?? '', 'الاستكمال': l.correction ?? '',
})));
const t = final.certificate.totals;
console.log(`المبلغ قبل التغيير ${money(t.beforeChanges)} · أوامر التغيير ${money(t.changeOrders)} · بعد التغيير ${money(t.afterChanges)} · المعتمد ${money(t.approved)} · المعلّق ${money(t.pending)}`);
console.log('\n══ سجل الاعتماد ══');
console.table(final.trail.map(e => ({ 'الوقت': new Date(e.at).toISOString().slice(11, 19), 'الإجراء': e.action, 'البند': e.line ?? '—', 'بواسطة': e.by, 'عن': e.onBehalfOf ?? '', 'ملاحظة': (e.note ?? '').slice(0, 70) })).filter(x => x['البند'] === '—' || x['البند'] === diverted.tripNo || x['البند'] === co.no));
const coFinal = (await G(contractor, `/api/change-orders/${co.id}`)).j;
console.log(`\n══ ${co.no} ══  ${coFinal.changeOrder.originalValue} → ${coFinal.changeOrder.newValue} · +${money(coFinal.changeOrder.priceImpact)} · ${coFinal.changeOrder.statusLabel} · أرسله ${coFinal.changeOrder.submittedBy} · اعتمده ${coFinal.changeOrder.decidedBy} · المرفقات ${coFinal.files.map(x => x.fileName).join('، ')} · مستخلص ${coFinal.changeOrder.certificate?.no}`);
console.table(coFinal.history.map(h => ({ 'الإجراء': h.action, 'بواسطة': h.by })));
ok(final.trail.some(e => e.action === 'إعادة للاستكمال' && e.by === 'م. سارة (الاستشاري)' && e.onBehalfOf) && final.trail.some(e => e.action === 'إعادة الإرسال بعد الاستكمال' && e.by === 'م. خالد (المقاول)'),
  'the trail records who sent, who returned (on behalf of the consultant office), who resubmitted and who approved each line');
const items = (await G(contractor, `/api/contracts/${contract.id}/items`)).j;
ok(items.items[0].approvedQty === 8 && items.items[0].remaining === 12 && items.items[0].changeOrdersApproved === 350, `contract item 1.1 after the certificate: approved 8 trips, remaining 12, change orders ${money(items.items[0].changeOrdersApproved)}`);
console.log(JSON.stringify({ contractId: contract.id, certificateId: certId, changeOrderId: co.id, contractor: contractorUser, consultant: consultantUser, password: pw }));

// ── the project owner reviews the certificate from its portal account (read-only, only its own sites) ────────────────────────
r = await P(admin, '/api/users', { username: `owner.${tag}`, displayName: 'بوابة المقاول', password: pw, role: 'Contractor', siteIds: [siteA.id] });
const r2 = await P(admin, '/api/users', { username: `owner2.${tag}`, displayName: 'بوابة موقع آخر', password: pw, role: 'Contractor', siteIds: [siteB.id] });
const owner = (await login(`owner.${tag}`, pw, 'web')).token, other = (await login(`owner2.${tag}`, pw, 'web')).token;
ok(r.s === 200 && r2.s === 200 && owner && other, 'portal accounts for the project site and for another site sign in');
const pl = (await G(owner, '/api/portal/certificates')).j;
const pd = (await G(owner, `/api/portal/certificates/${certId}`)).j;
ok(pl.some?.(c => c.id === certId) && pd.certificate?.totals.approved === final.certificate.totals.approved && pd.trail?.length === final.trail.length,
  `the portal shows ${final.certificate.no}: approved ${money(pd.certificate?.totals.approved)}, the same lines and trail as the office`, pd);
const po = await G(other, `/api/portal/certificates/${certId}`), pol = (await G(other, '/api/portal/certificates')).j;
const pw1 = await P(owner, `/api/certificates/${certId}/decide`, { lines: [{ lineId: pd.groups[0].lines[0].id, approve: true }] });
ok(po.s === 404 && Array.isArray(pol) && !pol.some(c => c.id === certId) && pw1.s === 403, 'another site\'s account cannot see it; the portal account cannot decide through the office API');
