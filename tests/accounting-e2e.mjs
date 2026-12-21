// «المحاسبة والمالية» (docs/ACCOUNTING.md) end to end over the API, on the logistics scenario:
//   set-up and opening balances (Excel preview → post), back-posting the scenario's documents (idempotent), the acceptance path —
//   (1) a project supply trip with approved delivered quantity, (2) the certificate invoice + a carrier bill + a trip expense → entries, receivables,
//   trip profit, (3) e-invoicing seam (no connector: listed «بانتظار الإرسال», sending refused with the reason), (4) a partial receipt matched
//   against a bank statement line → the rest in the customer statement and aging, (5) trial balance and VAT return with drill-down, Excel = screen —
//   and the controls: separation of create / review / approve / post / pay, posted entries immutable (reversal only), idempotent receipts,
//   period close, credit limits, cheques, cash custody, budgets, fixed assets.
//
// Run on a fresh database with the logistics scenario:
//   run-api.sh <checkout> <port> <db> Seed__LogisticsScenario=true App__Environment=trial
//   API=http://127.0.0.1:<port> node tests/accounting-e2e.mjs
import { randomUUID } from 'node:crypto';
import { call as rawCall, token, login, B } from './fuauth.mjs';
import { readXlsx, table } from './xlsx-read.mjs';
import { writeXlsx } from './xlsx-write.mjs';

async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
let fails = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (!c && extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 700) : '')); if (!c) { process.exitCode = 1; fails++ } };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const near = (a, b, e = 0.011) => a != null && b != null && Math.abs(Number(a) - Number(b)) < e;
const day = (n) => new Date(Date.now() + 3 * 3600e3 + n * 86400e3).toISOString().slice(0, 10), today = day(0);
const monthStart = today.slice(0, 8) + '01';
async function file(tok, path) {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(B + path, { headers: { authorization: 'Bearer ' + tok } });
    if (r.status === 429) { await r.arrayBuffer(); await new Promise(res => setTimeout(res, 3000)); continue; }
    const buf = Buffer.from(await r.arrayBuffer());
    return { s: r.status, type: r.headers.get('content-type'), buf, wb: r.status === 200 && /spreadsheet/.test(r.headers.get('content-type') ?? '') ? readXlsx(buf) : null };
  }
}
async function upload(tok, path, bytes, name, fields = {}) {
  const f = new FormData(); f.append('file', new Blob([bytes]), name);
  for (const [k, v] of Object.entries(fields)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  for (let i = 0; i < 30; i++) {
    const r = await fetch(B + path, { method: 'POST', headers: { authorization: 'Bearer ' + tok }, body: f });
    if (r.status === 429) { await new Promise(res => setTimeout(res, 3000)); continue; }
    return { s: r.status, j: await r.json().catch(() => null) };
  }
}

const admin = await token('admin');
ok(!!admin, 'admin signs in');
const reg0 = (await G(admin, '/api/invoices/register')).j;
if (!reg0.rows?.some(x => x.customerName?.includes('(العرض)'))) { console.log('SKIP: the logistics scenario is not loaded (Seed__LogisticsScenario=true)'); process.exit(1); }

// ════ 0. finance accounts from the role templates (محاسب / مراجع / معتمد) ════════════════════════════════════════════════
let st = (await G(admin, '/api/accounting/status')).j;
ok(st.initialized === false && st.roleTemplates?.length === 3, 'accounting not set up yet; three role templates offered (محاسب، مراجع، معتمد)', st);
const pw = `Acct-${tag}-Strong-2026x`;
const tpl = Object.fromEntries(st.roleTemplates.map(t => [t.key, t.levels]));
const mk = async (key, name) => {
  const r = await P(admin, '/api/users', { username: `${key}.${tag}`, displayName: name, password: pw, role: 'Custom', levels: tpl[key] });
  ok(r.s === 200, `admin creates ${name} from the «${key}» template`, r.j);
  return (await login(`${key}.${tag}`, pw, 'web')).token;
};
const acc = await mk('accountant', 'المحاسب'), rev = await mk('reviewer', 'المراجع'), apr = await mk('approver', 'المعتمد');
ok(acc && rev && apr, 'the three finance users sign in (no two-step verification for finance-only accounts)');

// ════ 1. set-up ═══════════════════════════════════════════════════════════════════════════════════════════════════════
const postingFrom = day(-30);
ok((await P(acc, '/api/accounting/setup', { postingFrom })).s === 403, 'the accountant cannot set up accounting (needs «إقفال الفترات والإعدادات»)');
let r = await P(apr, '/api/accounting/setup', { postingFrom, yearStartMonth: 1 });
ok(r.s === 200, `the approver sets up accounting from ${postingFrom}: default chart, mappings, tax codes, cash box and bank`, r.j);
ok((await P(apr, '/api/accounting/setup', { postingFrom })).s === 400, 'set-up twice refused');
const accounts = (await G(acc, '/api/accounting/accounts')).j;
const A = (code) => accounts.find(a => a.code === code);
ok(accounts.length > 60 && A('1110')?.control === 'ar' && A('2160')?.control === 'vat' && A('1')?.isPostable === false, `chart: ${accounts.length} accounts, AR / VAT control accounts, headers not postable`);
const maps = (await G(acc, '/api/accounting/mappings')).j;
ok(maps.every(m => m.accountId) && maps.some(m => m.key === 'revenue_project'), `every posting rule (${maps.length}) mapped to an account`);
const banks = (await G(acc, '/api/accounting/banks')).j;
const bank = banks.find(b => b.kind === 'Bank' && b.isDefault), cash = banks.find(b => b.kind === 'Cash');
ok(bank && cash && banks.some(b => b.kind === 'Cheques'), 'bank, cash box and cheque boxes created');

// ════ 2. opening balances: Excel → preview (errors) → post ════════════════════════════════════════════════════════════
const tplFile = await file(acc, '/api/accounting/opening/template');
ok(tplFile.s === 200 && tplFile.wb?.sheets.includes('الأرصدة') && tplFile.wb?.sheets.includes('الذمم'), 'opening balances template: sheets «الأرصدة» and «الذمم»');
const bad = writeXlsx([['رمز الحساب', 'الاسم', 'مدين', 'دائن'], ['1102', 'البنك', 100000, ''], ['9999', 'غير موجود', 5, ''], ['3100', 'رأس المال', '', 90000]], 'الأرصدة');
r = await upload(acc, '/api/accounting/opening/preview', bad, 'opening.xlsx');
ok(r.s === 200 && r.j.ok === false && r.j.errors.some(e => /9999/.test(e.error)) && r.j.errors.some(e => /غير متوازنة/.test(e.error)), 'preview lists the unknown account and the imbalance', r.j?.errors);
const good = writeXlsx([['رمز الحساب', 'الاسم', 'مدين', 'دائن'], ['1102', 'البنك', 250000, ''], ['1101', 'الصندوق', 15000, ''], ['1210', 'الشاحنات', 400000, ''],
  ['1290', 'مجمع الإهلاك', '', 80000], ['3100', 'رأس المال', '', 585000]], 'الأرصدة');
r = await upload(acc, '/api/accounting/opening/preview', good, 'opening.xlsx');
ok(r.s === 200 && r.j.ok === true && near(r.j.summary.debit, 665000) && near(r.j.summary.credit, 665000), 'a balanced file previews clean (665,000 each side)', r.j);
ok((await upload(acc, '/api/accounting/opening/post', good, 'opening.xlsx')).s === 403, 'the accountant cannot post the opening entry');
r = await upload(apr, '/api/accounting/opening/post', good, 'opening.xlsx');
ok(r.s === 200 && r.j.no, `opening balances posted as ${r.j?.no}`, r.j);
ok((await upload(apr, '/api/accounting/opening/post', good, 'opening.xlsx')).s === 400, 'a second opening file is refused (reverse the first to replace it)');

// ════ 3. back-posting the scenario's documents (history is not auto-posted; the preview shows each entry) ═══════════════
let pend = (await G(acc, `/api/accounting/posting/pending?from=${postingFrom}&to=${today}`)).j;
const ready = pend.rows.filter(x => x.state === 'ready');
ok(ready.length >= 4 && ready.every(x => near(x.draft.debit, x.draft.credit)), `${ready.length} approved documents ready to post, each balanced (${[...new Set(ready.map(x => x.kind))].join('، ')})`, pend.counts);
const costsPending = pend.rows.filter(x => x.draft.sourceType === 'cost');
const items = ready.filter(x => x.draft.sourceType !== 'cost').map(x => ({ type: x.draft.sourceType, id: x.draft.sourceId }));
ok((await P(acc, '/api/accounting/posting/post', { items })).s === 403, 'the accountant cannot post documents (needs «الترحيل»)');
r = await P(apr, '/api/accounting/posting/post', { items });
ok(r.s === 200 && r.j.rows.every(x => x.entryNo), `the approver posts them: ${r.j?.rows?.length} entries`, r.j);
r = await P(apr, '/api/accounting/posting/post', { items });
ok(r.s === 200 && r.j.rows.every(x => x.already), 'posting the same documents again changes nothing (idempotent by source and event)');
for (const c of costsPending) await P(apr, `/api/accounting/posting/costs/${c.draft.sourceId}/approve`);
pend = (await G(acc, `/api/accounting/posting/pending?from=${postingFrom}&to=${today}`)).j;
ok(pend.counts.ready === 0, 'nothing left to post (operating costs approved by finance)', pend.counts);
let tb = (await G(acc, `/api/accounting/reports/trial-balance?from=${monthStart}&to=${today}`)).j;
ok(tb.balanced, `trial balance balanced: debit ${tb.totals.closeDebit} = credit ${tb.totals.closeCredit}`, tb.totals);
let rec = (await G(acc, '/api/accounting/parties/reconcile')).j;
ok(near(rec.ar.difference, 0) && near(rec.ap.difference, 0), 'AR and AP control accounts equal the open invoices and bills', rec);

// ════ 4. acceptance (1)+(2): certificate invoice, carrier bill, trip expense → entries, receivables, trip profit ═════════
const certs = (await G(admin, '/api/certificates')).j;
const cert = certs.find(c => c.status === 'Approved' && !c.invoice);
ok(cert && cert.totals.approved > 0, `approved certificate ${cert?.no} (${cert?.totals?.approved}) not invoiced yet`);
const certDet = (await G(admin, `/api/certificates/${cert.id}`)).j;
const certTrips = [...new Set(JSON.stringify(certDet).match(/"tripId":"[0-9a-f-]{36}"/g) ?? [])].map(x => x.slice(10, -1));
// a trip carried by a carrier when the certificate has one (its bill goes to that carrier), else the first trip with a subcontractor bill by name
let tripId = certTrips[0], tripCarrier = null;
for (const t of certTrips) { const f = (await G(acc, `/api/accounting/trips/${t}/finance`)).j; if (f.trip?.carrierId) { tripId = t; tripCarrier = f.trip.carrierId; break; } }
ok(!!tripId, 'the certificate is made of delivered project trips');
const tf0 = (await G(acc, `/api/accounting/trips/${tripId}/finance`)).j;
ok(tf0.trip && tf0.checks.some(c => c.key === 'qty') && tf0.checks.some(c => c.key === 'certificate') && tf0.parts.length >= 5, `trip ${tf0.trip?.no}: finance tab with ${tf0.parts?.length} cost/revenue parts and the pre-billing checks (${tf0.checks?.map(c => c.label + (c.ok ? ' ✓' : ' ✗')).join('، ')})`, tf0);
ok(tf0.trip.delivered > 0 && tf0.checks.find(c => c.key === 'qty').detail.includes('مسلّم'), `approved delivered quantity ${tf0.trip.delivered} shown with its proof`, tf0.checks);

r = await P(admin, `/api/certificates/${cert.id}/invoice`);
ok(r.s === 200 && r.j.id, `certificate invoice drafted ${r.j?.no}`, r.j);
const certInv = r.j;
r = await P(admin, `/api/invoices/${certInv.id}/issue`);
ok(r.s === 200, 'invoice issued', r.j);
let je = (await G(acc, `/api/accounting/journal?sourceType=invoice&sourceId=${certInv.id}`)).j.rows;
ok(je.length === 1 && je[0].status === 'Posted' && je[0].kind === 'System', `issuing posted ${je[0]?.no} automatically`, je);
let ent = (await G(acc, `/api/accounting/journal/${je[0].id}`)).j;
const invTotal = ent.lines.filter(l => l.code === '1110').reduce((s, l) => s + l.debit, 0);
ok(ent.lines.some(l => l.code === '4140' && l.credit > 0) && ent.lines.some(l => l.code === '2160' && l.credit > 0) && near(invTotal, ent.entry.totalDebit) && ent.entry.link === `/invoices/${certInv.id}`,
  `entry: Dr AR ${invTotal} / Cr project revenue + output VAT; it opens the invoice`, ent.lines);
ok((await G(acc, `/api/accounting/journal?sourceId=${certInv.id}`)).j.rows.length === 1, 'the entry is found from the invoice');

r = await P(admin, '/api/carrier-bills', { carrierId: tripCarrier, partyName: tripCarrier ? null : 'ناقل من الباطن', supplierInvoiceNo: `SH-${tag}`, date: today, dueDate: day(30), vatRate: 0.15, lines: [{ tripId, amount: 800, description: 'نقل رحلة المشروع' }] });
ok(r.s === 200, 'carrier bill recorded for the project trip', r.j);
const bill = r.j;
r = await P(admin, `/api/carrier-bills/${bill.id}/approve`);
ok(r.s === 200, 'carrier bill approved', r.j);
je = (await G(acc, `/api/accounting/journal?sourceType=bill&sourceId=${bill.id}`)).j.rows;
ent = je[0] && (await G(acc, `/api/accounting/journal/${je[0].id}`)).j;
ok(ent && ent.lines.some(l => l.code === '5100' && near(l.debit, 800) && l.tripId === tripId) && ent.lines.some(l => l.code === '1150' && near(l.debit, 120)) && ent.lines.some(l => l.code === (tripCarrier ? '2110' : '2120') && near(l.credit, 920)),
  `approval posted: Dr transport cost 800 (trip) + input VAT 120 / Cr ${tripCarrier ? 'carriers' : 'suppliers'} payable 920`, ent?.lines);

r = await P(admin, '/api/costs', { kind: 'Toll', tripId, amount: 150, vendor: 'بوابة الطريق', externalRef: `TL-${tag}` });
ok(r.s === 200, 'trip expense (toll 150) recorded by operations', r.j);
const cost = r.j;
let costs = (await G(acc, '/api/accounting/posting/costs?pending=true')).j;
ok(costs.some(c => c.id === cost.id && c.state === 'recorded'), 'finance sees it «مسجّل — بانتظار اعتماد المالية»');
ok((await P(acc, `/api/accounting/posting/costs/${cost.id}/approve`)).s === 403, 'the accountant cannot approve expenses');
r = await P(apr, `/api/accounting/posting/costs/${cost.id}/approve`);
ok(r.s === 200 && r.j.entryNo, `the approver approves the expense: posted ${r.j?.entryNo}`, r.j);
ok((await P(apr, `/api/accounting/posting/costs/${cost.id}/approve`)).j.already === true, 'approving it again posts nothing more');

const tf = (await G(acc, `/api/accounting/trips/${tripId}/finance`)).j;
ok(tf.entries.length >= 2 && tf.gl.cost >= 950 && tf.parts.find(p => p.key === 'carrier')?.state === 'posted' && tf.parts.find(p => p.key === 'toll')?.state === 'posted',
  `trip finance: ${tf.entries.length} entries, posted cost ${tf.gl.cost}, carrier and toll «مرحّل»; profit ${tf.profit}`, tf);
const prof = (await G(acc, `/api/accounting/reports/profitability?by=trip&from=${monthStart}&to=${today}`)).j;
ok(prof.rows.some(x => x.id === tripId && x.cost >= 950), 'profitability by trip from the books lists the trip with its cost');
const profC = (await G(acc, `/api/accounting/reports/profitability?by=contract&from=${monthStart}&to=${today}`)).j;
ok(profC.rows.some(x => x.id === cert.contractId && x.revenue >= cert.totals.approved - 0.01), 'profitability by project: the certificate revenue on its contract');

// ════ 5. acceptance (3): e-invoicing — one connector (FuelUp.Zatca); the invoice's e-document lives there, not in accounting ════
r = await G(admin, `/api/invoices/${certInv.id}/einvoice`);
ok(r.s === 200 && r.j.configured === false && r.j.document === null, 'the issued invoice has no e-document while no unit is active (one connector: /api/invoices/{id}/einvoice)', r.j);
ok((await G(acc, '/api/accounting/einvoices')).s === 404, 'no second e-invoicing monitor in accounting');

// ════ 6. acceptance (4): partial receipt, idempotent, bank statement match, statement and aging ═══════════════════════
const custId = certInv.customerId;
const key = randomUUID();
const receipt = { partyKind: 'Customer', partyId: custId, bankAccountId: bank.id, amount: 5000, date: today, method: 'تحويل بنكي', ref: `TRX-${tag}`, allocations: [{ docType: 'invoice', docId: certInv.id, amount: 5000 }], clientId: key };
ok((await P(rev, '/api/accounting/vouchers/receipts', receipt)).s === 403, 'the reviewer cannot record receipts');
const r1 = await P(acc, '/api/accounting/vouchers/receipts', receipt);
const r2 = await P(acc, '/api/accounting/vouchers/receipts', receipt);
ok(r1.s === 200 && r2.s === 200 && r1.j.id === r2.j.id && r1.j.status === 'Posted', `partial receipt ${r1.j?.no} posted; sent twice with the same key it is recorded once`, [r1.j, r2.j]);
const rv = r1.j;
ok((await P(acc, '/api/accounting/vouchers/receipts', { ...receipt, clientId: randomUUID(), amount: 999999, allocations: [{ docType: 'invoice', docId: certInv.id, amount: 999999 }] })).s === 400, 'allocating more than the invoice outstanding refused');
let invDet = (await G(admin, `/api/invoices/${certInv.id}?detail=true`)).j;
ok(near(invDet.money.collected, 5000) && invDet.money.state === 'partial', `invoice register: collected 5,000, outstanding ${invDet.money.outstanding}`, invDet.money);
const csv = `Date,Description,Reference,Amount\n${today},Incoming transfer ${rv.no},${rv.no},5000.00\n${today},Bank charges,FEE-${tag},-25.00\n`;
r = await upload(acc, `/api/accounting/reconciliation/${bank.id}/preview`, Buffer.from(csv), 'statement.csv', { map: { headerRow: 1, dateCol: 1, descriptionCol: 2, refCol: 3, amountCol: 4 } });
ok(r.s === 200 && r.j.lines.length === 2 && near(r.j.totals.deposits, 5000), 'bank statement CSV previewed with the mapped columns', r.j);
r = await upload(acc, `/api/accounting/reconciliation/${bank.id}/import`, Buffer.from(csv), 'statement.csv', { map: { headerRow: 1, dateCol: 1, descriptionCol: 2, refCol: 3, amountCol: 4 } });
ok(r.s === 200 && r.j.lines === 2 && r.j.matched === 1, 'imported: the receipt line auto-matched by amount, date and reference', r.j);
ok((await upload(acc, `/api/accounting/reconciliation/${bank.id}/import`, Buffer.from(csv), 'statement.csv', { map: { headerRow: 1, dateCol: 1, descriptionCol: 2, refCol: 3, amountCol: 4 } })).s === 400, 'the same statement again: every line already imported');
let recon = (await G(acc, `/api/accounting/reconciliation/${bank.id}?from=${monthStart}&to=${today}`)).j;
const feeLine = recon.rows.find(x => x.amount === -25);
ok(recon.summary.matched === 1 && recon.summary.pending === 1 && feeLine.state === 'Pending' && recon.rows.find(x => x.amount === 5000).book[0].entryNo, 'reconciliation: one matched (with its entry), the bank fee pending', recon.summary);
r = await P(apr, `/api/accounting/reconciliation/lines/${feeLine.id}/book`, { accountId: A('6500').id, memo: 'عمولة تحويل' });
ok(r.s === 200 && r.j.no, `the fee booked from the statement (${r.j?.no}) and matched`, r.j);
recon = (await G(acc, `/api/accounting/reconciliation/${bank.id}?from=${monthStart}&to=${today}`)).j;
ok(recon.summary.pending === 0, 'nothing pending on the statement', recon.summary);
r = await P(apr, `/api/accounting/reconciliation/${bank.id}/lock`, { to: today });
ok(r.s === 200 && r.j.locked === 2, 'reconciliation locked up to today', r.j);
ok((await P(acc, `/api/accounting/reconciliation/lines/${feeLine.id}/unmatch`)).s === 400, 'a locked line cannot be unmatched');
const stmt = (await G(acc, `/api/accounting/parties/statement?kind=Customer&id=${custId}&from=${monthStart}&to=${today}`)).j;
const openDoc = stmt.openDocs.find(d => d.docId === certInv.id);
ok(openDoc && near(openDoc.outstanding, invDet.money.outstanding) && stmt.rows.some(x => x.entryNo === rv.no || near(x.credit, 5000)), `customer statement: the invoice remains open with ${openDoc?.outstanding}, the receipt in the movements`, stmt);
const aging = (await G(admin, `/api/reports/receivables-aging?customerId=${custId}`)).j;
ok(aging.docs.some(d => d.id === certInv.id && near(d.outstanding, invDet.money.outstanding)), 'receivables aging shows the same remainder');
const stx = await file(acc, `/api/accounting/parties/statement?kind=Customer&id=${custId}&from=${monthStart}&to=${today}&format=xlsx`);
const stRows = table(stx.wb, 'كشف الحساب').rows;
ok(stx.s === 200 && near(stRows.at(-1)['الرصيد'], stmt.closing), 'statement Excel: the closing balance equals the screen', [stRows.at(-1), stmt.closing]);
const stPdf = await file(acc, `/api/accounting/parties/statement?kind=Customer&id=${custId}&from=${monthStart}&to=${today}&format=pdf`);
ok(stPdf.s === 200 && stPdf.type === 'application/pdf', 'statement PDF');
ok((await P(acc, `/api/accounting/parties/statement/send?kind=Customer&id=${custId}`, { to: 'finance@example.com' })).s === 400, 'e-mail hook: no provider connected → refused with the reason');
const pdfV = await file(acc, `/api/accounting/vouchers/${rv.id}/pdf`);
ok(pdfV.s === 200 && pdfV.type === 'application/pdf', 'printable receipt voucher (PDF with company header and amount in words)');

// ════ 7. separation of duties, immutability, reversal ═════════════════════════════════════════════════════════════════════
const manual = { date: today, memo: `قيد تسوية ${tag}`, lines: [{ accountId: A('6200').id, debit: 3000, credit: 0, memo: 'إيجار', split: [{ contractId: cert.contractId, pct: 60 }, { vehicleId: null, contractId: null, pct: 40 }] },
  { accountId: A('1101').id, debit: 0, credit: 3000 }] };
ok((await P(acc, '/api/accounting/journal', manual)).s === 400, 'a cost-centre split part without a project or truck refused');
manual.lines[0].split = [{ contractId: cert.contractId, pct: 60 }, { contractId: cert.contractId, vehicleId: tf.trip ? null : null, pct: 40 }];
ok((await P(acc, '/api/accounting/journal', { ...manual, lines: [{ ...manual.lines[0], debit: 2999 }, manual.lines[1]] })).s === 400, 'an unbalanced entry refused');
r = await P(acc, '/api/accounting/journal', manual);
ok(r.s === 200 && r.j.status === 'Draft', `manual entry ${r.j?.no} saved as a draft`, r.j);
const jv = r.j;
ent = (await G(acc, `/api/accounting/journal/${jv.id}`)).j;
ok(ent.lines.length === 3 && ent.lines.filter(l => l.code === '6200').map(l => l.debit).join() === '1800,1200', 'the 3,000 line split 60 / 40 over the cost centres', ent.lines);
ok((await P(rev, `/api/accounting/journal/${jv.id}/review`)).s === 400, 'reviewing a draft not submitted refused');
ok((await P(acc, `/api/accounting/journal/${jv.id}/submit`)).s === 200, 'the accountant submits it');
r = await P(acc, `/api/accounting/journal/${jv.id}/review`);
ok(r.s === 403 || r.s === 400, 'the accountant cannot review (own entry / no right)', r.j);
ok((await P(rev, `/api/accounting/journal/${jv.id}/approve`)).s === 403, 'the reviewer cannot approve');
ok((await P(rev, `/api/accounting/journal/${jv.id}/review`)).s === 200, 'the reviewer reviews');
ok((await P(apr, `/api/accounting/journal/${jv.id}/post`)).s === 400, 'posting before approval refused');
ok((await P(apr, `/api/accounting/journal/${jv.id}/approve`)).s === 200, 'the approver approves');
r = await P(apr, `/api/accounting/journal/${jv.id}/post`);
ok(r.s === 200 && r.j.status === 'Posted', 'and posts it', r.j);
ok((await PUT(acc, `/api/accounting/journal/${jv.id}`, manual)).s === 400, 'a posted entry cannot be edited');
ok((await P(apr, `/api/accounting/journal/${jv.id}/post`)).s === 400, 'posting twice refused');
ok((await P(apr, `/api/accounting/journal/${jv.id}/reverse`, { reason: '' })).s === 400, 'reversal needs a reason');
r = await P(apr, `/api/accounting/journal/${jv.id}/reverse`, { reason: 'تحميل خاطئ على المشروع' });
ok(r.s === 200 && r.j.no, `reversed by ${r.j?.no}, linked to the original`, r.j);
ent = (await G(acc, `/api/accounting/journal/${jv.id}`)).j;
ok(ent.entry.reversedBy?.no === r.j.no && ent.audit.some(x => /عكس/.test(x.action)), 'the original shows its reversal and the audit trail');
ok((await P(apr, `/api/accounting/journal/${jv.id}/reverse`, { reason: 'مرة ثانية' })).s === 400, 'reversing twice refused');

// ════ 8. credit note, VAT return with drill-down, Excel = screen, approval and filing ════════════════════════════════════
r = await P(acc, '/api/accounting/notes', { kind: 'Credit', invoiceId: certInv.id, date: today, reason: 'خصم كمية مرتجعة', subtotal: 1000, isReturn: true, returnQty: 2 });
ok(r.s === 200 && near(r.j.vat, 150) && near(r.j.total, 1150), `sales return (credit note) ${r.j?.no}: 1,000 + VAT 150`, r.j);
const cn = r.j;
ok((await P(acc, `/api/accounting/notes/${cn.id}/issue`)).s === 403, 'the accountant cannot issue it');
r = await P(apr, `/api/accounting/notes/${cn.id}/issue`);
ok(r.s === 200 && r.j.entry?.no, `issued and posted ${r.j?.entry?.no}`, r.j);
invDet = (await G(admin, `/api/invoices/${certInv.id}?detail=true`)).j;
ok(near(invDet.money.outstanding, openDoc.outstanding - 1150), 'the invoice outstanding falls by the note');
r = await G(acc, `/api/accounting/notes/${cn.id}`);
ok(r.s === 200 && r.j.einvoice?.configured === false && r.j.einvoice.document === null && r.j.entry?.no, 'the note shows its e-invoicing state from the connector (no unit yet: posted now, sent once linked)', r.j.einvoice);
ok((await P(acc, `/api/accounting/notes/${cn.id}/einvoice`)).s === 403, 'sending a note to the authority needs «الفوترة الإلكترونية» rights');

const vat = (await G(acc, `/api/accounting/vat/report?from=${monthStart}&to=${today}`)).j;
const b1 = vat.boxes.find(b => b.no === 1), b7 = vat.boxes.find(b => b.no === 7), b16 = vat.boxes.find(b => b.no === 16);
ok(b1.amount > 0 && near(b1.adjustment, -1000) && b7.vat > 0, `VAT return: box 1 sales ${b1.amount} (adjustment ${b1.adjustment}), box 7 input VAT ${b7.vat}, net ${b16.vat}`, vat.boxes);
ok(near(vat.recon.differenceOutput, 0) && near(vat.recon.differenceInput, 0), 'the return equals the VAT ledger accounts (output and input)', vat.recon);
const drill = (await G(acc, `/api/accounting/vat/lines?from=${monthStart}&to=${today}&box=1`)).j;
ok(near(drill.reduce((s, l) => s + l.vat, 0), b1.vat) && drill.some(l => l.link === `/invoices/${certInv.id}`) && drill.some(l => l.adjustment), 'box 1 drill-down: its lines add up to the box and open the invoice; the note is an adjustment');
const vx = await file(acc, `/api/accounting/vat/report?from=${monthStart}&to=${today}&format=xlsx`);
const vrows = table(vx.wb, 'الإقرار').rows;
ok(vx.s === 200 && vrows.every(x => near(x['مبلغ ضريبة القيمة المضافة (ريال)'], vat.boxes.find(b => b.no === x['البند']).vat)), 'VAT working file: every box equals the screen');
r = await P(acc, '/api/accounting/vat/returns', { from: monthStart, to: today, corrections: 0, carriedForward: 0, notes: 'إقرار الشهر' });
ok(r.s === 200 && near(r.j.netVat, b16.vat), 'return saved as a draft', r.j);
const vr = r.j;
ok((await P(acc, `/api/accounting/vat/returns/${vr.id}/approve`)).s === 403, 'the accountant cannot approve the return');
r = await P(apr, `/api/accounting/vat/returns/${vr.id}/approve`);
ok(r.s === 200 && r.j.status === 'Approved' && r.j.settlementEntry, `approved: snapshot kept, VAT accounts settled by ${r.j?.settlementEntry}`, r.j);
r = await P(apr, `/api/accounting/vat/returns/${vr.id}/file`, { filingRef: `ZATCA-${tag}`, filedOn: today });
ok(r.s === 200 && r.j.status === 'Filed', 'filing reference recorded', r.j);
ok((await P(acc, '/api/accounting/vat/returns', { from: monthStart, to: today })).s === 400, 'a filed return does not change');
const snap = (await G(acc, `/api/accounting/vat/returns/${vr.id}`)).j;
ok(snap.snapshot?.boxes?.length === 16 && snap.filingRef === `ZATCA-${tag}`, 'the approved copy of the period (16 boxes) and its filing reference');

// ════ 9. acceptance (5): trial balance with drill-down, Excel = screen ════════════════════════════════════════════════
tb = (await G(acc, `/api/accounting/reports/trial-balance?from=${monthStart}&to=${today}`)).j;
ok(tb.balanced, `trial balance balanced after all the above (${tb.totals.closeDebit})`, tb.totals);
const arRow = tb.rows.find(x => x.code === '1110');
const led = (await G(acc, `/api/accounting/reports/ledger?accountId=${arRow.accountId}&from=${monthStart}&to=${today}`)).j;
ok(near(led.debit, arRow.moveDebit) && near(led.credit, arRow.moveCredit) && near(led.closing, arRow.closeDebit - arRow.closeCredit), 'AR row drills to its ledger: same movement and closing', [led.debit, led.credit, led.closing, arRow]);
ok(led.rows.some(x => x.link === `/invoices/${certInv.id}`) && led.rows.every(x => x.entryNo), 'each ledger line opens its entry and source document');
const tbx = await file(acc, `/api/accounting/reports/trial-balance?from=${monthStart}&to=${today}&format=xlsx`);
const tbr = table(tbx.wb, 'ميزان المراجعة').rows;
const tot = tbr.find(x => x['اسم الحساب'] === 'الإجمالي');
ok(tbx.s === 200 && tbr.length === tb.rows.length + 1 && near(tot['رصيد آخر المدة مدين'], tb.totals.closeDebit) && near(tot['حركة الفترة دائن'], tb.totals.moveCredit), 'trial balance Excel = screen (rows and totals)');
const tbl = (await G(acc, `/api/accounting/reports/trial-balance?from=${monthStart}&to=${today}&level=1`)).j;
ok(tbl.balanced && tbl.rows.length <= 6, 'trial balance rolled up to level 1 still balances');
const isr = (await G(acc, `/api/accounting/reports/income-statement?from=${monthStart}&to=${today}`)).j;
const bs = (await G(acc, `/api/accounting/reports/balance-sheet?at=${today}`)).j;
ok(bs.balanced && near(bs.assets, bs.liabilitiesAndEquity), `balance sheet: assets ${bs.assets} = liabilities + equity + result ${bs.liabilitiesAndEquity}`, bs);
const cf = (await G(acc, `/api/accounting/reports/cash-flow?from=${monthStart}&to=${today}`)).j;
ok(cf.reconciles, `cash flow (indirect) reconciles to the change in cash ${cf.cashChange}`, cf);
ok(isr.net !== undefined && (await file(acc, `/api/accounting/reports/income-statement?from=${monthStart}&to=${today}&format=xlsx`)).s === 200, 'income statement + Excel');
ok((await file(rev, `/api/accounting/reports/trial-balance?from=${monthStart}&to=${today}&format=xlsx`)).s === 200, 'the reviewer exports too (Export: Edit in the template)');

// ════ 10. treasury: cheques, cash custody, credit limit ═══════════════════════════════════════════════════════════════
const invB = reg0.rows.find(x => x.state === 'open');
r = await P(acc, '/api/accounting/cheques/received', { chequeNo: `CHQ-${tag}`, bankName: 'الراجحي', partyKind: 'Customer', partyId: invB.customerId, amount: 500, issueDate: today, dueDate: day(10), autoAllocate: true, clientId: randomUUID() });
ok(r.s === 200 && r.j.status === 'InHand' && r.j.postDated, `post-dated cheque ${r.j?.no} received (due in 10 days), allocated by due date`, r.j);
const chq = r.j;
ok((await P(acc, `/api/accounting/cheques/${chq.id}/collect`, { bankAccountId: bank.id })).s === 400, 'collecting before its due date refused');
r = await P(acc, `/api/accounting/cheques/${chq.id}/bounce`, { reason: 'رصيد غير كافٍ' });
ok(r.s === 200 && r.j.status === 'Bounced', 'bounced: the receipt reversed', r.j);
const invBDet = (await G(admin, `/api/invoices/${invB.id}?detail=true`)).j;
ok(near(invBDet.money.outstanding, invB.outstanding), 'the invoice owes the same again after the bounce');
const drivers = (await G(admin, '/api/master/drivers')).j;
r = await P(acc, '/api/accounting/cash-custody', { holderKind: 'Other', holderName: 'م. فهد — مشرف المشروع', bankAccountId: cash.id, amount: 2000, purpose: 'مصروفات الموقع', contractId: cert.contractId, clientId: randomUUID() });
ok(r.s === 200 && r.j.voucherNo, `cash custody ${r.j?.no} given (voucher ${r.j?.voucherNo})`, r.j);
const cu = r.j;
r = await P(acc, `/api/accounting/cash-custody/${cu.id}/settlements`, { date: today, lines: [{ accountId: A('5190').id, description: 'مستلزمات', amount: 1000, vat: 150, receiptNo: 'R-1', vendor: 'مؤسسة التوريد' }], returned: 350, returnBankAccountId: cash.id });
ok(r.s === 200, 'settlement drafted: 1,150 of expenses + 350 returned', r.j);
r = await P(apr, `/api/accounting/cash-custody/settlements/${r.j.id}/approve`);
ok(r.s === 200 && r.j.entryNo, `settlement approved and posted ${r.j?.entryNo}`, r.j);
const cuDet = (await G(acc, `/api/accounting/cash-custody/${cu.id}`)).j;
ok(near(cuDet.custody.remaining, 500), 'custody: 500 still with the holder', cuDet.custody);
r = await PUT(apr, `/api/accounting/credit/${custId}`, { creditLimit: 1000, block: true, category: 'مقاولات', region: 'الشرقية' });
ok(r.s === 200, 'credit limit 1,000 (blocking) and classification set', r.j);
const credit = (await G(acc, '/api/accounting/credit?over=true')).j;
ok(credit.rows.some(x => x.id === custId && x.over), 'the customer is flagged over its limit');

// ════ 11. fixed assets, budgets, period close ═════════════════════════════════════════════════════════════════════════
r = await P(acc, '/api/accounting/assets', { code: `TRK-${tag}`, name: 'شاحنة صهريج 32 ألف', category: 'Truck', cost: 360000, salvage: 0, lifeMonths: 60, inService: day(-60), funding: 'none' });
ok(r.s === 200, 'fixed asset registered (in the opening balances)', r.j);
const lastMonth = day(-31).slice(0, 8) + '01';
const dp = (await G(acc, `/api/accounting/assets/depreciation?month=${lastMonth}`)).j;
ok(dp.rows.some(x => near(x.charge, 6000 * x.months)), 'depreciation preview: 6,000 a month', dp);
r = await P(apr, '/api/accounting/assets/depreciation', { month: lastMonth });
ok(r.s === 200 && r.j.entryNo, `depreciation posted ${r.j?.entryNo}`, r.j);
ok((await P(apr, '/api/accounting/assets/depreciation', { month: lastMonth })).s === 400, 'the same month twice refused');
const years = (await G(acc, '/api/accounting/periods')).j;
r = await P(acc, '/api/accounting/budgets', { name: `موازنة ${tag}`, yearId: years.find(y => y.start <= today && y.end >= today).id, alertPct: 0.9,
  lines: [{ accountId: A('5100').id, annual: 1200 }, { accountId: A('4140').id, contractId: cert.contractId, annual: 100000 }] });
ok(r.s === 200, 'budget created', r.j);
const br = (await G(acc, `/api/accounting/budgets/${r.j.id}/report?to=${today}`)).j;
ok(br.rows.find(x => x.code === '5100')?.alert === 'over', 'carrier cost over its budget → alert «تجاوز»', br.rows);
const period = years.flatMap(y => y.periods).find(p => p.start <= lastMonth && p.end >= lastMonth);
ok((await P(acc, `/api/accounting/periods/${period.id}/status`, { status: 'Closed' })).s === 403, 'the accountant cannot close a period');
r = await P(apr, `/api/accounting/periods/${period.id}/status`, { status: 'Closed' });
ok(r.s === 200, `period ${period.name} closed`, r.j);
r = await P(acc, '/api/accounting/journal', { date: lastMonth, memo: 'قيد في فترة مقفلة', lines: [{ accountId: A('6200').id, debit: 10, credit: 0 }, { accountId: A('1101').id, debit: 0, credit: 10 }] });
ok(r.s === 400 && /مقفلة/.test(r.j.error), 'a new entry in the closed period refused', r.j);
ok((await P(apr, `/api/accounting/periods/${period.id}/status`, { status: 'Open' })).s === 400, 're-opening needs a reason');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
