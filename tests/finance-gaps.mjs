// «النواقص المالية والتعاقدية» (docs/LOGISTICS.md, release after 1.8): the customer invoice register with collections and due dates,
// receivables / payables aging (+ Excel), contract versions with internal approval (separation of duties) and the customer's signature record,
// amending a signed contract (the old version stays in force until the new one is signed), contracting modes (bundle, weekly reservation)
// with reserved / executed / remaining and the bundle warning, and the rate limits (many parallel reads pass; sign-in stays strict).
//
// Run on a fresh database with the demo seed AND the logistics scenario (it brings issued invoices and delivered trips):
//   Seed__LogisticsScenario=true …  then  API=http://127.0.0.1:5720 node tests/finance-gaps.mjs
import { randomUUID } from 'node:crypto';
import { call as rawCall, token, login, B } from './fuauth.mjs';
import { readXlsx } from './xlsx-read.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (!c && extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 600) : '')); if (!c) process.exitCode = 1 };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const near = (a, b, e = 0.01) => a != null && b != null && Math.abs(Number(a) - Number(b)) < e;
const day = (n) => new Date(Date.now() + 3 * 3600e3 + n * 86400e3).toISOString().slice(0, 10), today = day(0);
async function xlsx(tok, path) {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(B + path, { headers: { authorization: 'Bearer ' + tok } });
    if (r.status === 429) { await r.arrayBuffer(); await new Promise(res => setTimeout(res, 3000)); continue; }
    return { s: r.status, wb: r.status === 200 ? readXlsx(Buffer.from(await r.arrayBuffer())) : null };
  }
}
async function upload(tok, path, bytes, type, name, kind) {
  const f = new FormData(); f.append('file', new Blob([bytes], { type }), name); if (kind) f.append('kind', kind);
  const r = await fetch(B + path, { method: 'POST', headers: { authorization: 'Bearer ' + tok }, body: f });
  return { s: r.status, j: await r.json().catch(() => null) };
}
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1]), Buffer.alloc(200, 7), Buffer.from([0xFF, 0xD9])]);

const admin = await token('admin');
ok(!!admin, 'admin signs in');
// a second sales user (the internal approver) and a sales user without Approve (cannot register a contract as already signed)
const pw = `Finance-Gaps-${tag}-2026x`;
let r = await P(admin, '/api/users', { username: `sales2.${tag}`, displayName: 'م. ريم (مديرة المبيعات)', password: pw, role: 'Custom', levels: { Sales: 'Edit', Costs: 'View' } });
ok(r.s === 200, 'admin creates a second sales account (Sales: Edit, Costs: View) — the approver', r.j);
r = await P(admin, '/api/users', { username: `seller.${tag}`, displayName: 'بائع', password: pw, role: 'Custom', levels: { Sales: 'Edit' } });
ok(r.s === 200, 'admin creates a seller (Sales: Edit only)', r.j);
const sales2 = (await login(`sales2.${tag}`, pw, 'web')).token, seller = (await login(`seller.${tag}`, pw, 'web')).token;
ok(sales2 && seller, 'both sign in (two-step verification enrolled)');
const site = (await P(admin, '/api/master/customers', { name: `مقاولات الفجر ${tag}`, project: 'مشروع الفجر', site: 'الموقع أ' })).j;
const site2 = (await P(admin, '/api/master/customers', { name: `مقاولات الفجر ${tag}`, project: 'مشروع الفجر', site: 'الموقع ب' })).j;
const station = (await G(admin, '/api/master/stations')).j[0];

// ════ 1. contract version 1: draft → submitted → approved by another user → sent → signed (PDF) → in force ════════════════
const terms = { customerId: site.id, title: `عقد نقل الفجر ${tag}`, from: today, to: null, paymentDays: 15, status: 'Draft', supportTerms: 'تغطية 24 ساعة',
  bundleUnit: 'Trips', bundleQty: 2, bundleFrom: today, bundleTo: day(60), bundlePrice: 3000, weeklyTrips: 5, allocations: [{ siteId: site.id, tripsPerWeek: 3 }, { siteId: site2.id, tripsPerWeek: 2 }] };
r = await P(admin, '/api/contracts', terms);
const ct = r.j;
ok(r.s === 200 && ct.status === 'Draft' && ct.draftVersion?.no === 1 && ct.version === 0, `contract ${ct.no} created as a draft: version 1 open, nothing in force`, r.j);
ok((await P(admin, '/api/contracts', { ...terms, weeklyTrips: 4 })).s === 400, 'weekly reservation split (3 + 2) above the weekly capacity (4) refused');
ok((await P(admin, '/api/contracts', { ...terms, bundleQty: null })).s === 400, 'a bundle without its quantity refused');
r = await P(admin, '/api/tariffs', { side: 'Sell', contractId: ct.id, customerId: site.id, stationId: station.id, product: 'ديزل', basis: 'PerTrip', rate: 1500, from: today });
ok(r.s === 200, 'sell tariff 1,500 per trip on the contract');
let look = (await G(admin, `/api/tariffs/lookup?side=Sell&customerId=${site.id}&stationId=${station.id}&product=${encodeURIComponent('ديزل')}`)).j;
ok(!look.found || look.contract !== ct.no, 'a draft contract does not price quotes yet');
r = await PUT(admin, `/api/contracts/${ct.id}`, { ...terms, paymentDays: 20 });
ok(r.s === 200 && r.j.paymentDays === 20 && r.j.draftVersion?.no === 1, 'editing the draft edits version 1 (payment days 20)', r.j);
r = await P(seller, '/api/contracts', { ...terms, status: 'Active' });
ok(r.s === 403, 'registering a contract as already signed (skipping the flow) needs Approve: Edit — a seller is refused', r.j);
ok((await P(admin, `/api/contracts/${ct.id}/approve`, {})).s === 400, 'approving a draft not submitted refused');
r = await P(admin, `/api/contracts/${ct.id}/submit`, { note: 'جاهز للمراجعة' });
ok(r.s === 200 && r.j.status === 'Submitted', 'version 1 submitted for internal approval', r.j);
ok((await PUT(admin, `/api/contracts/${ct.id}`, { ...terms, paymentDays: 25 })).s === 400, 'terms of a submitted version are frozen (edit refused)');
r = await P(admin, `/api/contracts/${ct.id}/approve`, {});
ok(r.s === 400 && /غير من أعدّه/.test(r.j.error), 'the author cannot approve his own version (separation of duties)', r.j);
let det = (await G(sales2, `/api/contracts/${ct.id}`)).j;
ok(det.versions[0].canApprove === true && det.versions[0].tariffs.length === 1, 'another sales user is offered «اعتماد»; the version holds a snapshot of the contract\'s tariff', det.versions?.[0]);
r = await P(sales2, `/api/contracts/${ct.id}/approve`, { note: 'الشروط مطابقة' });
ok(r.s === 200 && r.j.status === 'Approved', 'approved internally by the second sales user', r.j);
ok((await P(admin, `/api/contracts/${ct.id}/send`, {})).s === 400, 'sending without a recipient refused');
r = await P(admin, `/api/contracts/${ct.id}/send`, { recipient: 'م. سعد — مدير المشتريات', note: 'سُلّم باليد' });
ok(r.s === 200 && r.j.status === 'Sent', 'sent to the customer for signature', r.j);
det = (await G(admin, `/api/contracts/${ct.id}`)).j;
ok(det.versions[0].sentVia === 'manual' && det.signature.provider === 'manual', 'no e-signature provider connected: recorded as a manual hand-over (hook left in IContractSignature)');
r = await P(admin, `/api/contracts/${ct.id}/sign`, { signedBy: 'سعد', signedOn: today });
ok(r.s === 400, 'signing without the signed PDF refused', r.j);
ok((await upload(admin, `/api/contracts/${ct.id}/versions/1/files`, jpeg, 'image/jpeg', 'scan.jpg', 'signed')).s === 400, 'the signed copy must be a PDF (an image as «signed» refused)');
const annex = await upload(admin, `/api/contracts/${ct.id}/versions/1/files`, jpeg, 'image/jpeg', 'annex.jpg', 'attachment');
ok(annex.s === 200, 'an annex (image) attached to version 1');
const signed = await upload(admin, `/api/contracts/${ct.id}/versions/1/files`, pdf, 'application/pdf', 'signed-v1.pdf', 'signed');
ok(signed.s === 200 && signed.j.kind === 'signed', 'signed contract (PDF) uploaded to version 1');
ok((await P(admin, `/api/contracts/${ct.id}/sign`, { signedBy: 'سعد', signedOn: day(2), attachmentId: signed.j.id })).s === 400, 'a signature date in the future refused');
r = await P(admin, `/api/contracts/${ct.id}/sign`, { signedBy: 'سعد القحطاني', signedByTitle: 'مدير المشتريات', signedOn: today, attachmentId: signed.j.id });
ok(r.s === 200 && r.j.status === 'Signed' && r.j.contractStatus === 'Active' && r.j.version === 1, 'customer\'s signature recorded: version 1 signed, contract active', r.j);
look = (await G(admin, `/api/tariffs/lookup?side=Sell&customerId=${site.id}&stationId=${station.id}&product=${encodeURIComponent('ديزل')}`)).j;
ok(look.found && look.contract === ct.no, 'the signed contract now prices quotes');
const dl = await fetch(`${B}/api/contracts/${ct.id}/files/${signed.j.id}`, { headers: { authorization: 'Bearer ' + sales2 } });
ok(dl.status === 200 && (await dl.text()).startsWith('%PDF'), 'the signed PDF downloads for a sales user');
ok((await upload(admin, `/api/contracts/${ct.id}/versions/1/files`, pdf, 'application/pdf', 'late.pdf', 'attachment')).s === 400, 'files of a signed version are frozen');

// ════ 2. amending a signed contract: version 2 draft, version 1 stays in force until 2 is signed ═════════════════════════
r = await PUT(admin, `/api/contracts/${ct.id}`, { ...terms, paymentDays: 30 });
ok(r.s === 200 && r.j.draftVersion?.no === 2 && r.j.paymentDays === 20 && /الإصدار 1 ساري/.test(r.j.message ?? ''), 'changing the terms opens version 2 (draft); the live terms stay those of version 1 (20 days)', r.j);
ok((await P(admin, `/api/contracts/${ct.id}/versions`, {})).j.no === 2, 'asking for a new version again returns the open version 2 (one open version at most)');
await P(admin, `/api/contracts/${ct.id}/submit`, {});
ok((await P(admin, `/api/contracts/${ct.id}/return`, {})).s === 400, 'returning a version needs a reason');
r = await P(sales2, `/api/contracts/${ct.id}/return`, { note: 'راجع مهلة السداد' });
ok(r.s === 200 && r.j.status === 'Draft', 'version 2 returned to draft with a reason');
r = await PUT(sales2, `/api/contracts/${ct.id}`, { ...terms, paymentDays: 30, supportTerms: 'تغطية 24 ساعة؛ استجابة خلال 4 ساعات' });
ok(r.s === 200, 'the second sales user edits version 2 — now he is its last editor');
await P(sales2, `/api/contracts/${ct.id}/submit`, {});
ok((await P(sales2, `/api/contracts/${ct.id}/approve`, {})).s === 400, 'the last editor cannot approve it either');
ok((await P(admin, `/api/contracts/${ct.id}/approve`, {})).s === 400, 'nor its creator (admin opened version 2)');
const third = await P(admin, '/api/users', { username: `sales3.${tag}`, displayName: 'م. نورة', password: pw, role: 'Custom', levels: { Sales: 'Edit' } });
const sales3 = (await login(`sales3.${tag}`, pw, 'web')).token;
r = await P(sales3, `/api/contracts/${ct.id}/approve`, {});
ok(third.s === 200 && r.s === 200 && r.j.status === 'Approved', 'a third sales user approves version 2', r.j);
await P(admin, `/api/contracts/${ct.id}/send`, { recipient: 'سعد القحطاني' });
let list = (await G(admin, '/api/contracts')).j.find(c => c.id === ct.id);
ok(list.version === 1 && list.openVersion?.no === 2 && list.openVersion.status === 'Sent' && list.paymentDays === 20 && list.inForce, 'while version 2 is with the customer, version 1 (20 days) is still in force', list);
const s2 = await upload(admin, `/api/contracts/${ct.id}/versions/2/files`, pdf, 'application/pdf', 'signed-v2.pdf', 'signed');
r = await P(admin, `/api/contracts/${ct.id}/sign`, { signedBy: 'سعد القحطاني', signedOn: today, attachmentId: s2.j.id });
ok(r.s === 200 && r.j.version === 2, 'version 2 signed');
det = (await G(admin, `/api/contracts/${ct.id}`)).j;
ok(det.contract.paymentDays === 30 && det.inForceVersion === 2 && det.versions.find(v => v.no === 1).status === 'Superseded' && det.versions.find(v => v.no === 2).diff.some(d => d.includes('مهلة السداد')),
  'version 2 in force (30 days); version 1 superseded; the change is listed in words', det.versions);
const actions = det.history.map(h => h.action);
ok(['إنشاء العقد', 'إرسال الإصدار للاعتماد الداخلي', 'اعتماد الإصدار داخليًا', 'إرسال الإصدار للعميل للتوقيع', 'تسجيل توقيع العميل', 'تعديل عقد ساري: إصدار جديد', 'إعادة الإصدار للتعديل']
  .every(a => actions.includes(a)), `history timeline (${det.history.length} events) records every step with who and when`, actions);
r = await PUT(admin, `/api/contracts/${ct.id}`, { ...terms, paymentDays: 30, supportTerms: 'تغطية 24 ساعة؛ استجابة خلال 4 ساعات', status: 'Suspended' });
ok(r.s === 200 && r.j.status === 'Suspended' && !r.j.draftVersion, 'suspending a signed contract is an operating status (no new version)');
await PUT(admin, `/api/contracts/${ct.id}`, { ...terms, paymentDays: 30, supportTerms: 'تغطية 24 ساعة؛ استجابة خلال 4 ساعات', status: 'Active' });
r = await P(admin, '/api/contracts', { ...terms, customerId: site2.id, title: `عقد ورقي ${tag}`, status: 'Active', bundleUnit: null, weeklyTrips: null, allocations: [] });
det = (await G(admin, `/api/contracts/${r.j.id}`)).j;
ok(r.s === 200 && r.j.status === 'Active' && det.versions[0].direct && det.versions[0].status === 'Signed', 'admin (Approve: Edit) registers a paper contract signed before the system: version 1 signed «مباشر»', det.versions?.[0]);

// ════ 3. contracting modes: bundle of 2 trips, weekly reservation 3 + 2, warning on a quote that exceeds the bundle ══════════
det = (await G(admin, `/api/contracts/${ct.id}`)).j;
const u = det.usage;
ok(u?.bundle?.reserved === 2 && u.bundle.unitLabel === 'رحلة' && u.bundle.remaining === 2 && u.weekly?.reserved === 5 && u.weekly.sites.length === 2 && u.weekly.sites[0].reserved === 3,
  'usage: bundle 2 trips (0 executed, 2 remaining); weekly 5 trips split 3 / 2 between the two sites', u);
r = await P(admin, '/api/quotes', { customerId: site.id, stationId: station.id, type: 'Transport', product: 'ديزل', qty: 96000, estTrips: 3, notes: `عرض الباقة ${tag}` });
ok(r.s === 200 && r.j.contractNo === ct.no, `quote ${r.j.no} priced by the contract (3 trips)`, r.j);
const qid = r.j.id;
let qd = (await G(admin, `/api/quotes/${qid}`)).j;
ok(/يتجاوز الباقة/.test(qd.bundleWarning ?? '') && /المتبقي 2 رحلة/.test(qd.bundleWarning), 'the quote warns it exceeds the bundle (2 left, 3 asked) before approval', qd.bundleWarning);
const bc = (await G(admin, `/api/contracts/${ct.id}/bundle-check?trips=2`)).j;
ok(bc.exceeds === false && (await G(admin, `/api/contracts/${ct.id}/bundle-check?trips=3`)).j.exceeds === true, 'bundle check: 2 trips fit, 3 exceed');
await P(admin, `/api/quotes/${qid}/approve`, {});
r = await P(admin, `/api/quotes/${qid}/convert`, {});
ok(r.s === 200 && r.j.warnings?.length === 1 && /يتجاوز الباقة/.test(r.j.warnings[0]), 'converting still works and returns the warning (the extra trips are priced outside the bundle)', r.j);
ok((await G(sales2, `/api/contracts/${ct.id}/usage?weekOf=${day(-7)}`)).j.weekly?.weekStart < det.usage.weekly.weekStart, 'weekly usage of another week (week navigation)');

// ════ 4. the logistics scenario: invoice register, due dates, collection with an operation key, aging + Excel ════════════════
const reg = (await G(admin, '/api/invoices/register')).j;
const scen = reg.rows.filter(x => x.customerName?.includes('(العرض)'));
if (scen.length < 2) console.log('SKIP invoices / receivables: the logistics scenario is not loaded (Seed__LogisticsScenario=true)');
else {
  const A = scen.find(x => x.state === 'partial'), Bi = scen.find(x => x.state === 'open');
  ok(A && Bi && A.paymentDays === 5 && A.dueDate === day(-1) && A.overdue && A.daysOverdue === 1 && A.bucket === 'd1_30',
    `scenario invoices: issued on day −6 under 5 payment days → due ${day(-1)}, overdue 1 day (bucket 1–30)`, A);
  ok(near(reg.totals.outstanding, reg.rows.reduce((s, x) => s + x.outstanding, 0)) && near(reg.totals.collected + reg.totals.outstanding, reg.totals.issued.amount) && reg.tabs.overdue >= 2,
    `totals: issued ${reg.totals.issued.amount} = collected ${reg.totals.collected} + outstanding ${reg.totals.outstanding}; ${reg.tabs.overdue} overdue`, reg.totals);
  const f = (await G(admin, `/api/invoices/register?status=overdue&customerId=${A.customerId}`)).j;
  ok(f.rows.length >= 1 && f.rows.every(x => x.overdue && x.customerId === A.customerId), 'filters: overdue × customer');
  ok((await G(admin, `/api/invoices/register?from=${day(-30)}&to=${day(-20)}`)).j.rows.every(x => !x.customerName?.includes('(العرض)')), 'filter: a period before the issue day excludes them');
  const key = randomUUID();
  const c1 = await P(admin, `/api/invoices/${Bi.id}/collect`, { amount: 100, date: today, method: 'تحويل بنكي', ref: `R-${tag}`, clientId: key });
  const c2 = await P(admin, `/api/invoices/${Bi.id}/collect`, { amount: 100, date: today, method: 'تحويل بنكي', ref: `R-${tag}`, clientId: key });
  let d = (await G(admin, `/api/invoices/${Bi.id}?detail=true`)).j;
  ok(c1.s === 200 && c2.s === 200 && d.collections.length === 1 && near(d.money.collected, 100) && d.money.state === 'partial', 'collection sent twice with the same operation key is recorded once', d.money);
  ok(d.invoice.lines.length >= 1 && d.money.dueDate === Bi.dueDate && d.company?.name, 'invoice detail: lines, collections, due date and the company header for printing');
  const rest = d.money.outstanding;
  await P(admin, `/api/invoices/${Bi.id}/collect`, { amount: rest, date: today, clientId: randomUUID() });
  d = (await G(admin, `/api/invoices/${Bi.id}?detail=true`)).j;
  ok(d.money.state === 'paid' && d.money.outstanding === 0 && !d.money.overdue, 'collected in full: «محصلة بالكامل», no longer overdue');
  ok((await P(admin, `/api/invoices/${Bi.id}/collect`, { amount: 1 })).s === 400, 'nothing left to collect: refused');

  const ag = (await G(admin, '/api/reports/receivables-aging')).j;
  const pa = ag.parties.find(p => p.id === A.customerId);
  ok(pa && near(pa.buckets[1], A.outstanding) && near(ag.totals.total, ag.parties.reduce((s, p) => s + p.total, 0)) && near(ag.totals.total, ag.totals.buckets.reduce((s, x) => s + x, 0)),
    'receivables aging: the customer\'s outstanding in 1–30; buckets add up to the total', ag.totals);
  const drill = (await G(admin, `/api/reports/receivables-aging?customerId=${A.customerId}`)).j;
  ok(drill.docs.length >= 1 && drill.docs.every(x => x.partyId === A.customerId) && drill.docs.some(x => x.no === A.no), 'drill-down to the customer\'s invoices');
  const xa = await xlsx(admin, '/api/reports/receivables-aging?format=xlsx');
  const rowA = xa.wb?.rows('الأعمار').find(x => x[0] === pa?.name);
  ok(xa.s === 200 && rowA && near(rowA[3], pa.buckets[1]) && near(rowA[7], pa.total), 'receivables aging Excel = screen (row of the customer)', rowA);
  const xr = await xlsx(admin, '/api/invoices/register?status=unpaid&format=xlsx');
  const unpaid = (await G(admin, '/api/invoices/register?status=unpaid')).j;
  const xrows = xr.wb?.rows('الفواتير') ?? [];
  const xtot = xrows.find(x => x[0] === 'الإجمالي');
  ok(xr.s === 200 && xrows.length - 2 === unpaid.rows.length && near(xtot?.[13], unpaid.rows.reduce((s, x) => s + x.outstanding, 0)), 'invoice register Excel (unpaid) = screen: same rows and outstanding total', xtot);
  ok((await G(sales2, '/api/invoices/register?format=xlsx')).s === 403, 'Excel needs Export: Edit (Costs: View alone refused)');
}

// ════ 5. payables aging: a carrier bill due 95 days ago, approved, partly paid ═════════════════════════════════════════════
const carrier = (await P(admin, '/api/carriers', { name: `ناقل الأعمار ${tag}`, approved: true, paymentDays: 10 })).j;
const bill = (await P(admin, '/api/carrier-bills', { carrierId: carrier.id, supplierInvoiceNo: `AG-${tag}`, date: day(-100), dueDate: day(-95), vatRate: 0.15, lines: [{ description: 'نقل', amount: 1000 }] })).j;
const bill2 = (await P(admin, '/api/carrier-bills', { carrierId: carrier.id, supplierInvoiceNo: `AG2-${tag}`, date: day(-3), vatRate: 0, lines: [{ description: 'نقل', amount: 500 }] })).j;
ok(bill2.dueDate === day(7), 'a bill without a due date is due after the carrier\'s payment days (10)', bill2);
await P(admin, `/api/carrier-bills/${bill.id}/approve`); await P(admin, `/api/carrier-bills/${bill2.id}/approve`);
await P(admin, `/api/carrier-bills/${bill.id}/pay`, { amount: 150, clientId: randomUUID() });
const pay = (await G(admin, '/api/reports/payables-aging')).j;
const pc = pay.parties.find(p => p.name === carrier.name);
ok(pc && near(pc.buckets[4], 1000) && near(pc.buckets[0], 500) && pc.oldest === 95 && near(pc.total, 1500), 'payables aging: 1,000 in > 90 days (1,150 − 150 paid), 500 not due yet', pc);
const xp = await xlsx(admin, `/api/reports/payables-aging?format=xlsx`);
ok(xp.s === 200 && near(xp.wb.rows('الأعمار').find(x => x[0] === carrier.name)?.[6], 1000), 'payables aging Excel = screen');
ok((await G(admin, `/api/reports/payables-aging?party=${encodeURIComponent(carrier.name)}`)).j.docs.length === 2, 'drill-down to the carrier\'s bills');

// ════ 6. permissions and company isolation of the new endpoints ═══════════════════════════════════════════════════════════
const d1 = await token('driver1'), gulf = await token('gulf.admin');
for (const p of ['/api/invoices/register', '/api/reports/receivables-aging', '/api/reports/payables-aging', `/api/contracts/${ct.id}`]) ok((await G(d1, p)).s === 403, `driver refused ${p}`);
ok((await G(seller, '/api/invoices/register')).s === 403 && (await G(seller, `/api/contracts/${ct.id}`)).j.invoices === null, 'a seller (no Costs) reads the contract without its invoices and cannot open the register');
ok((await G(gulf, `/api/contracts/${ct.id}`)).s === 404 && (await P(gulf, `/api/contracts/${ct.id}/submit`, {})).s === 404 && (await G(gulf, `/api/contracts/${ct.id}/files/${signed.j.id}`)).s === 404,
  'company B cannot read, move or download company A\'s contract');
const gr = (await G(gulf, '/api/invoices/register')).j;
ok(!JSON.stringify(gr).includes('(العرض)') && !(await G(gulf, '/api/reports/payables-aging')).j.parties.some(p => p.name === carrier.name), 'company B\'s register and aging hold nothing of company A');

// ════ 7. rate limits: a burst of parallel reads passes; sign-in keeps its strict per-IP limit (security.mjs) ══════════════
// 140 reads at once by one fresh account: more than the write bucket (120) allows, within the read bucket (240)
const reader = (await login(`sales3.${tag}`, pw, 'web')).token;
// waves of 10 concurrent requests, back to back (a few seconds in all): the limiter counts tokens, not concurrency,
// and small waves keep the DB connection pool and the test machine's memory out of the picture.
const burst = [];
for (let w = 0; w < 14; w++) burst.push(...await Promise.all(Array.from({ length: 10 }, (_, i) => rawCall(reader, 'GET', i ? '/api/me' : '/api/contracts'))));
ok(burst.every(x => x.s === 200), `140 rapid reads by one user: no 429 (${burst.filter(x => x.s === 200).length} × 200)`, burst.filter(x => x.s !== 200).map(x => [x.s, x.j]));
const writes = [];
for (let i = 0; i < 8; i++) writes.push(...await Promise.all(Array.from({ length: 20 }, () => rawCall(reader, 'POST', `/api/contracts/${randomUUID()}/submit`, {}))));
ok(writes.some(x => x.s === 429), `writes keep the stricter bucket: ${writes.filter(x => x.s === 429).length} of 160 rapid writes refused with 429`);

console.log(process.exitCode ? '\nSOME CHECKS FAILED' : '\nall checks passed');
