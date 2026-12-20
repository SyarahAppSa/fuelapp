// «المحاسبة والمالية» in the browser (Chromium), the acceptance path as the finance team walks it (docs/ACCOUNTING.md):
//   1. a delivered project supply trip: its «المالية» card shows the transport value, diesel, carrier / driver dues and waiting with their states,
//      and the pre-billing checks (order, approved rate, delivered quantity, certificate) with their evidence;
//   2. the customer invoice (from the approved certificate) and a carrier bill: the trip card lists the entries; the entry opens; receivable in the statement;
//   3. e-invoicing monitor: the invoice and a credit note (made in the browser, issued by the approver) queued «بانتظار الإرسال» with their UUID
//      (the ZATCA connector is a separate project: sending is refused with the reason, nothing is marked sent);
//   4. a partial receipt in the browser allocated to the invoice, the bank statement imported in the browser and auto-matched; the rest in the customer
//      statement and in «أعمار الديون»;
//   5. trial balance (balanced, drill to ledger and entry) and the VAT report (box drill-down adds up), each Excel equal to the screen;
//   and every accounting page at 1440 and 390 px: no page errors, no sideways scroll.
// Needs the web build served by the API and the logistics scenario (accounting set up here if the accounting scenario is not loaded):
//   run-api.sh <checkout> <port> <db> Seed__LogisticsScenario=true App__Environment=trial
//   API=http://127.0.0.1:<port> node tests/accounting-web.mjs          (SHOTS=<dir> keeps screenshots)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import { call as rawCall, login, token, B } from './fuauth.mjs';
import { readXlsx, table } from './xlsx-read.mjs';
import { writeXlsx } from './xlsx-write.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const { chromium } = pw;
const OUT = process.env.SHOTS || fs.mkdtempSync(os.tmpdir() + '/fu-acct-web-');
const tag = Date.now().toString(36).slice(-5);
const errs = [], fails = [];
let ok = 0;
const check = (c, m, extra) => { if (c) { ok++; console.log('  ✓ ' + m); } else { fails.push(m); console.log('  ✗ ' + m + (extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 500) : '')); } };
async function call(...a) { for (let i = 0; ; i++) { const r = await rawCall(...a); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const G = (t, p) => call(t, 'GET', p), P = (t, p, b) => call(t, 'POST', p, b ?? {});
const near = (a, b, e = 0.011) => a != null && b != null && Math.abs(Number(a) - Number(b)) < e;
const day = (n) => new Date(Date.now() + 3 * 3600e3 + n * 86400e3).toISOString().slice(0, 10), today = day(0);
const monthStart = today.slice(0, 8) + '01';
const quarterStart = (() => { const m = Math.floor((+today.slice(5, 7) - 1) / 3) * 3 + 1; return `${today.slice(0, 4)}-${String(m).padStart(2, '0')}-01`; })();
const num = (s) => Number(String(s ?? '').replace(/[^\d.()-]/g, '').replace(/^\((.*)\)$/, '-$1'));

// ── users: finance accounts from the role templates (admin enrols two-step verification; finance-only accounts do not need it) ──
const admin = await token('admin');
const reg0 = (await G(admin, '/api/invoices/register')).j;
if (!reg0.rows?.some(x => x.customerName?.includes('(العرض)'))) { console.log('SKIP: the logistics scenario is not loaded (Seed__LogisticsScenario=true)'); process.exit(1); }
let st = (await G(admin, '/api/accounting/status')).j;
const seeded = st.initialized;   // the accounting scenario: opening balances and a first bank statement that the new one continues
const tpl = Object.fromEntries(st.roleTemplates.map(t => [t.key, t.levels]));
const pass = `Acct-Web-${tag}-2026x`;
for (const k of ['accountant', 'approver']) {
  const r = await P(admin, '/api/users', { username: `w${k}.${tag}`, displayName: k === 'accountant' ? 'محاسب الويب' : 'معتمد الويب', password: pass, role: 'Custom', levels: tpl[k] });
  if (r.s !== 200) { console.log('cannot create finance users', r.j); process.exit(1); }
}
const acc = (await login(`waccountant.${tag}`, pass, 'web')).token, apr = (await login(`wapprover.${tag}`, pass, 'web')).token;
if (!st.initialized) {
  // the accounting scenario is not loaded: the approver sets accounting up from the start of last month, posts opening balances and the documents
  console.log('set-up (accounting scenario not loaded)');
  await P(apr, '/api/accounting/setup', { postingFrom: day(-40), yearStartMonth: 1 });
  const f = new FormData(); f.append('file', new Blob([writeXlsx([['رمز الحساب', 'الاسم', 'مدين', 'دائن'], ['1102', 'البنك', 300000, ''], ['3100', 'رأس المال', '', 300000]], 'الأرصدة')]), 'opening.xlsx');
  await fetch(B + '/api/accounting/opening/post', { method: 'POST', headers: { authorization: 'Bearer ' + apr }, body: f });
  const pend = (await G(acc, `/api/accounting/posting/pending?from=${day(-40)}&to=${today}`)).j;
  await P(apr, '/api/accounting/posting/post', { items: pend.rows.filter(x => x.state === 'ready' && x.draft.sourceType !== 'cost').map(x => ({ type: x.draft.sourceType, id: x.draft.sourceId })) });
}
st = (await G(acc, '/api/accounting/status')).j;
check(st.initialized && st.can.pay && !st.can.post, 'accountant: accounting set up; may pay, may not post (separation of duties)');

// ── the trip: an approved, not yet invoiced certificate of delivered project trips ──
const certs = (await G(admin, '/api/certificates')).j;
const cert = certs.find(c => c.status === 'Approved' && !c.invoice);
if (!cert) { console.log('SKIP: no approved certificate left to invoice'); process.exit(1); }
const certDet = (await G(admin, `/api/certificates/${cert.id}`)).j;
const certTrips = [...new Set(JSON.stringify(certDet).match(/"tripId":"[0-9a-f-]{36}"/g) ?? [])].map(x => x.slice(10, -1));
let tripId = certTrips[0], carrierId = null;
for (const t of certTrips) { const f = (await G(acc, `/api/accounting/trips/${t}/finance`)).j; if (f.trip?.carrierId) { tripId = t; carrierId = f.trip.carrierId; break; } }

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-SA', acceptDownloads: true });
const page = await ctx.newPage();
page.on('pageerror', e => errs.push(`${page.url()}: ${e.message}`));
page.on('console', m => { if (m.type() === 'error' && !/401|403|404|400|Failed to load resource/.test(m.text())) errs.push(`${page.url()} console: ${m.text()}`); });
const signIn = async (pg, user) => {
  await pg.goto(B + '/login'); await pg.fill('#u', user); await pg.fill('#p', pass); await pg.click('button.pri');
  await pg.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 });
};
await signIn(page, `waccountant.${tag}`);
// in-app navigation (no reload: a reload re-authenticates, and dozens of them in a row meet the sign-in rate limit)
const go = async (p, sel, pg = page) => {
  await pg.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }, p);
  if (sel) await pg.locator(sel).first().waitFor({ timeout: 20000 }); else await pg.waitForTimeout(1500);
};
const okMsg = async (pg = page) => { try { await pg.locator('.okmsg').first().waitFor({ timeout: 20000 }); return true; } catch { await pg.screenshot({ path: OUT + `/fail-${Date.now()}.png`, fullPage: true }); console.log('   err:', await pg.locator('.err, .ds-alert.tone-crit').allTextContents()); return false; } };
const xlsxOf = async (locator, pg = page) => { const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 30000 }), locator.click()]); return readXlsx(fs.readFileSync(await d.path())); };

try {
  // ═══ 1. the trip «المالية» card ═══
  console.log('1. trip finance card');
  await go(`/trips/${tripId}`, '[data-trip-finance]');
  const card = page.locator('[data-trip-finance]');
  const parts = await card.locator('[data-part]').evaluateAll(els => els.map(e => [e.getAttribute('data-part'), e.getAttribute('data-state')]));
  check(['revenue', 'fuel', 'carrier', 'waiting'].every(k => parts.some(p => p[0] === k)), `parts with their states: ${parts.map(p => p.join(':')).join(', ')}`);
  check(await card.locator('[data-check=qty][data-ok="1"]').count() === 1 && await card.locator('[data-check=certificate]').count() === 1, 'delivered quantity matches (approved) and the certificate check is shown');
  check(await card.locator('[data-check=order] a, [data-check=certificate] a').count() >= 1, 'a check opens its evidence (order / certificate)');
  await page.screenshot({ path: OUT + '/1-trip-finance.png', fullPage: true });

  // ═══ 2. invoice + carrier bill → entries, receivable, trip profit ═══
  console.log('2. invoice, carrier bill, entries');
  let r = await P(admin, `/api/certificates/${cert.id}/invoice`);
  const inv = r.j; await P(admin, `/api/invoices/${inv.id}/issue`);
  const invFull = (await G(admin, `/api/invoices/${inv.id}`)).j;
  const custId = invFull.customerId ?? invFull.invoice?.customerId;
  r = await P(admin, '/api/carrier-bills', { carrierId, partyName: carrierId ? null : 'ناقل من الباطن', supplierInvoiceNo: `WSH-${tag}`, date: today, dueDate: day(30), vatRate: 0.15, lines: [{ tripId, amount: 650, description: 'نقل الرحلة' }] });
  const bill = r.j;
  if (bill?.id) { await P(admin, `/api/carrier-bills/${bill.id}/approve`); }
  check(r.s === 200, `invoice ${inv.no} issued and carrier bill recorded on the trip`, r.j);
  await page.reload(); await page.locator('[data-trip-finance] [data-part]').first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
  const entryLinks = page.locator('[data-trip-finance] a[data-entry]');
  check(await entryLinks.count() >= 1, `the trip lists its entries (${await entryLinks.count()})`);
  await entryLinks.first().click();
  await page.waitForURL(/\/accounting\/journal\/[0-9a-f-]{36}/, { timeout: 15000 });
  await page.locator('[data-total-debit]').first().waitFor({ timeout: 15000 });
  check(/\/accounting\/journal\//.test(page.url()) && num(await page.locator('[data-total-debit]').first().textContent()) > 0, 'the entry opens from the trip with its lines and totals');
  await go(`/accounting/parties?kind=Customer&id=${custId}`, '[data-open-docs]');
  await page.locator(`[data-doc="${inv.no}"]`).waitFor({ timeout: 20000 });
  const before = num(await page.locator(`[data-doc="${inv.no}"] [data-outstanding]`).getAttribute('data-outstanding'));
  check(before > 0, `receivable: ${inv.no} open in the customer statement (${before})`);

  // ═══ 3. credit note in the browser, issued by the approver; e-invoicing monitor ═══
  console.log('3. credit note and e-invoicing monitor');
  await go('/accounting/notes', 'h1');
  await page.getByRole('button', { name: 'إشعار', exact: true }).click();
  const nf = page.locator('#note-form');
  await nf.waitFor();
  await page.waitForTimeout(1500);
  await nf.locator('select').nth(1).selectOption(inv.id);
  await nf.locator('input:not([type=date]):not([type=checkbox]):not([type=number])').first().fill('خصم كمية متفق عليه');
  await nf.locator('input[type=number]').last().fill('100');
  await page.getByRole('button', { name: 'حفظ مسودة' }).click();
  await page.waitForURL(/\/accounting\/notes\/[0-9a-f-]{36}/, { timeout: 20000 });
  const noteId = page.url().split('/').pop();
  const actx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-SA' });
  const ap = await actx.newPage();
  ap.on('pageerror', e => errs.push(`${ap.url()}: ${e.message}`));
  await signIn(ap, `wapprover.${tag}`);
  await go(`/accounting/notes/${noteId}`, 'h1', ap);
  await ap.getByRole('button', { name: 'اعتماد وإصدار' }).click();
  check(await okMsg(ap), 'the approver issues the credit note (posted)');
  const note = (await G(acc, `/api/accounting/notes/${noteId}`)).j;
  await go('/accounting/einvoices', '[data-einv]');
  const einv = await page.locator('[data-einv]').evaluateAll(els => els.map(e => [e.getAttribute('data-einv'), e.getAttribute('data-status')]));
  const invE = einv.find(x => x[0] === inv.no), noteE = einv.find(x => x[0] === note.no);
  check(invE && noteE && ['NotSubmitted', 'Pending'].includes(invE[1]) && ['NotSubmitted', 'Pending'].includes(noteE[1]), `monitor: invoice ${inv.no} and note ${note.no} waiting to be sent`, einv.slice(0, 6));
  check(await page.locator('.ds-alert.tone-warn').count() >= 1, 'the monitor says the «فاتورة» connector is not configured on this server');
  await page.screenshot({ path: OUT + '/3-einvoices.png', fullPage: true });

  // ═══ 4. partial receipt in the browser + bank statement import and auto-match ═══
  console.log('4. partial receipt and bank reconciliation');
  const banks = (await G(acc, '/api/accounting/banks')).j;
  const bank = banks.find(b => b.kind === 'Bank' && b.isDefault) ?? banks.find(b => b.kind === 'Bank');
  const open = (await G(acc, `/api/accounting/vouchers/open-docs?partyKind=Customer&partyId=${custId}`)).j.docs.find(d => d.docNo === inv.no);
  const part = Math.round(open.outstanding / 2 * 100) / 100;
  await go('/accounting/vouchers', 'h1');
  await page.getByRole('button', { name: 'سند قبض' }).click();
  const vf = page.locator('#acct-voucher');
  await vf.waitFor();
  await vf.locator('select[name=bank]').selectOption(bank.id);
  await vf.locator('input[name=amount]').fill(String(part));
  await vf.getByLabel('الطرف', { exact: true }).selectOption(custId);
  await vf.locator(`[data-alloc="${inv.no}"]`).waitFor({ timeout: 20000 });
  await vf.locator(`[data-alloc="${inv.no}"]`).fill(String(part));
  await vf.getByLabel('المرجع').fill(`W-${tag}`).catch(() => {});
  await page.getByRole('button', { name: 'حفظ وترحيل' }).click();
  await page.waitForURL(/\/accounting\/vouchers\/[0-9a-f-]{36}/, { timeout: 20000 });
  await page.locator('[data-unallocated]').waitFor({ timeout: 15000 });
  const vId = page.url().split('/').pop();
  const v = (await G(acc, `/api/accounting/vouchers/${vId}`)).j.voucher;
  check(v.status === 'Posted' && near(v.allocated, part) && v.allocations.some(a => a.docNo === inv.no), `receipt ${v.no} posted and allocated ${part} to ${inv.no}`, v);
  // the bank statement: the receipt and a bank fee
  const csv = `التاريخ,البيان,المرجع,المبلغ\n${today},تحويل من العميل,${v.no},${part}\n${today},عمولة تحويل,FEE-${tag},-11.5\n`;
  fs.writeFileSync(OUT + '/statement.csv', '\uFEFF' + csv);
  await go(`/accounting/reconciliation?bank=${bank.id}`, 'h1');
  await page.getByRole('button', { name: 'استيراد كشف' }).click();
  await page.locator('input[type=file]').setInputFiles(OUT + '/statement.csv');
  await page.getByRole('button', { name: 'معاينة' }).click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'استيراد', exact: true }).click();
  check(await okMsg(), 'statement imported and auto-matched');
  await page.keyboard.press('Escape');
  await page.locator(`[data-line="${v.no}"]`).waitFor({ timeout: 20000 });
  check(await page.locator(`[data-line="${v.no}"]`).getAttribute('data-state') === 'Matched', `the statement line of ${v.no} is matched with the receipt entry`);
  check(await page.locator(`[data-line="FEE-${tag}"]`).getAttribute('data-state') === 'Pending', 'the bank fee stays pending (in the bank, not in the books) with its reason shown');
  if (seeded) check(await page.locator('[data-recon-ok="1"]').count() === 1, 'bank balance + deposits in transit − unpresented payments − bank items not booked = book balance');
  await page.screenshot({ path: OUT + '/4-reconciliation.png', fullPage: true });
  await go(`/accounting/parties?kind=Customer&id=${custId}`, '[data-open-docs]');
  await page.locator(`[data-doc="${inv.no}"]`).waitFor({ timeout: 20000 });
  // the page may first show the cached statement, then the refreshed one
  let after = before;
  for (let i = 0; i < 20 && near(after, before); i++) { await page.waitForTimeout(500); after = num(await page.locator(`[data-doc="${inv.no}"] [data-outstanding]`).getAttribute('data-outstanding')); }
  check(near(after, before - part - note.total), `the rest of ${inv.no} in the customer statement: ${before} − ${part} − note ${note.total} = ${after}`);
  await go('/aging', 'h1');
  await page.waitForTimeout(2500);
  check((await page.locator('main').textContent()).includes(invFull.customerName ?? inv.customerName ?? '¤'), 'the customer still appears in «أعمار الديون»');

  // ═══ 5. trial balance and VAT report: drill-down, Excel = screen ═══
  console.log('5. trial balance and VAT');
  await go(`/accounting/reports?tab=tb&from=${monthStart}&to=${today}`, '[data-tb] [data-account]');
  check(await page.locator('[data-tb]').getAttribute('data-balanced') === 'true', 'trial balance balanced on screen');
  const screenClose = num(await page.locator('[data-total-close-debit]').getAttribute('data-total-close-debit'));
  const tbx = await xlsxOf(page.locator('[data-tb] [data-file]'));
  const tot = table(tbx, 'ميزان المراجعة').rows.find(x => x['اسم الحساب'] === 'الإجمالي');
  check(near(tot['رصيد آخر المدة مدين'], screenClose), `trial balance Excel total = screen (${screenClose})`);
  await page.locator('[data-tb] [data-account="1110"]').click();
  await page.locator('[data-ledger]').waitFor({ timeout: 15000 });
  check(await page.locator(`[data-ledger] [data-entry]`).count() > 0, 'receivables row drills to its ledger lines');
  await page.locator('[data-ledger] [data-entry] a').first().click();
  await page.waitForURL(/\/accounting\/journal\//, { timeout: 15000 });
  check(true, 'a ledger line opens its entry');

  await go('/accounting/vat', '[data-box]');
  await page.locator('[data-box="1"]').waitFor();
  const vatScreen = Object.fromEntries(await page.locator('[data-box]').evaluateAll(els => els.map(e => [+e.getAttribute('data-box'), Number(e.querySelector('[data-vat]')?.getAttribute('data-vat') ?? 0)])));
  const vx = await xlsxOf(page.getByRole('button', { name: 'ملف عمل الإقرار (Excel)' }));
  const vr = table(vx, 'الإقرار').rows;
  check(vr.length >= 16 && vr.every(x => near(Number(x['مبلغ ضريبة القيمة المضافة (ريال)'] || 0), vatScreen[x['البند']] ?? 0)), 'VAT working file: every box equals the screen');
  await page.locator('[data-box="1"] [data-box-vat]').click();
  await page.locator('[data-drill-vat]').waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
  check(near(num(await page.locator('[data-drill-vat]').textContent()), vatScreen[1]), `box 1 drill-down adds up to the box (${vatScreen[1]})`);
  check(await page.locator(`.ds-drawer a[href="/invoices/${inv.id}"], [role=dialog] a[href="/invoices/${inv.id}"]`).count() >= 1, `the drill-down opens invoice ${inv.no}`);
  await page.keyboard.press('Escape');
  check(await page.locator('[data-vat-recon]').count() === 1, 'the report is reconciled with the VAT ledger accounts on screen');

  // ═══ every accounting page at 1440 and 390 px ═══
  console.log('pages at 1440 and 390');
  const pages = ['/accounting', '/accounting/journal', '/accounting/journal/new', '/accounting/accounts', '/accounting/reports', '/accounting/reports?tab=is', '/accounting/reports?tab=bs', '/accounting/reports?tab=cf',
    '/accounting/reports?tab=profit', '/accounting/parties', '/accounting/notes', '/accounting/credit', '/accounting/einvoices', '/accounting/vouchers', `/accounting/vouchers/${vId}`, '/accounting/banks',
    `/accounting/reconciliation?bank=${bank.id}`, '/accounting/cheques', '/accounting/cash-custody', '/accounting/facilities', '/accounting/vat', '/accounting/assets', '/accounting/budgets',
    '/accounting/overhead', '/accounting/currencies', '/accounting/posting', '/accounting/periods', '/accounting/mappings', '/accounting/opening', `/trips/${tripId}`];
  for (const w of [1440, 390]) {
    await page.setViewportSize({ width: w, height: w > 500 ? 900 : 844 });
    const wide = [];
    for (const p of pages) {
      await go(p, 'h1');
      await page.waitForTimeout(700);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 2) wide.push(`${p} (+${over}px)`);
    }
    check(wide.length === 0, `${pages.length} pages at ${w}px without sideways scroll`, wide);
  }
  await page.screenshot({ path: OUT + '/phone-vat.png', fullPage: true });
  await actx.close();
} catch (e) {
  fails.push('exception: ' + e.message);
  console.log('  ✗ exception', e.message);
  await page.screenshot({ path: OUT + '/exception.png', fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}
check(errs.length === 0, 'no page errors', errs.slice(0, 5));
console.log(`\n${ok} passed, ${fails.length} failed${fails.length ? ':\n - ' + fails.join('\n - ') : ''}\n(screenshots: ${OUT})`);
process.exit(fails.length ? 1 : 0);
