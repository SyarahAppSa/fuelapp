// «تنزيل Excel» in the browser (Chromium) on the real dashboard and portal:
//   the list button on «عروض الأسعار» and «طلبات العملاء» downloads every row matching the tab / filter (row count = the server's total), with an
//   Arabic file name and the table's Arabic headers; «تنزيل المحدد» exports only the ticked rows; a record (quote, order, trip) downloads its Excel
//   (header block + its lines) and opens the A4 «طباعة / PDF» page; a user without «التصدير: تعديل» sees no button and the server refuses (403);
//   the contractor portal exports its own site only and cannot export an office list; every export is written to the audit log.
// Needs the dashboard served by the API (web build copied to backend/src/FuelUp.Api/wwwroot) and psql access to the API's database (audit check).
//   DB_NAME=fu_x API=http://127.0.0.1:5801 MFA_STORE=/tmp/mfa.json OUT_DIR=/tmp/shots node tests/exports-web.mjs
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { call as rawCall, login as rawLogin, nextCode, B } from './fuauth.mjs';
import { readXlsx } from './xlsx-read.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
async function login(...args) { for (let i = 0; ; i++) { const r = await rawLogin(...args); if (r.s !== 429 || i > 10) return r; await new Promise(res => setTimeout(res, 15000)); } }
let passes = 0, fails = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) passes++; else { fails++; process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 600)); } };
const out = process.env.OUT_DIR || tmpdir(); mkdirSync(out, { recursive: true });
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const monthStart = today.slice(0, 8) + '01';
const DAY = /\d{4}-\d{2}-\d{2}/.source;

// the audit log is read straight from the database (there is no API for it): the owner role, like security.mjs
const DB = { name: process.env.DB_NAME || 'fuelup', user: process.env.DB_OWNER_USER || 'fuelup', pw: process.env.DB_OWNER_PASSWORD || 'fuelup' };
let CID = '';   // row-level security: the company of the admin token (JWT «cid»), as security.mjs does
const sql = (q) => { try { return execFileSync('psql', ['-h', 'localhost', '-U', DB.user, '-d', DB.name, '-tA', '-v', 'ON_ERROR_STOP=1', '-c', `select set_config('app.company_id','${CID}',false); ${q}`], { env: { ...process.env, PGPASSWORD: DB.pw }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim().split('\n').pop() } catch (e) { return 'ERR ' + (e.stderr || '').toString() } };

// a header spec, as the dashboard sends it (base64url JSON)
const spec = (title, columns, extra = {}) => ({ 'X-FuelUp-Export': Buffer.from(JSON.stringify({ title, sheets: [{ name: title, columns, ...extra }] })).toString('base64url') });
async function apiExport(tok, path, title, columns, extra) {
  const r = await fetch(B + path, { headers: { authorization: 'Bearer ' + tok, ...spec(title, columns, extra) } });
  return { s: r.status, cd: r.headers.get('content-disposition') ?? '', buf: Buffer.from(await r.arrayBuffer()) };
}
/** Data rows of a sheet: below the header, without the «الإجمالي» row. */
function dataRows(wb, sheet) { const r = wb.rows(sheet) ?? []; return r.slice(1).filter(x => x.length && x.some(v => v !== '') && x[0] !== 'الإجمالي') }

// ── data through the API ──────────────────────────────────────────────────────────────────────────────────────────────
const admin = (await login('admin', undefined, 'web')).token;
const meAdmin = (await G(admin, '/api/me')).j;
CID = JSON.parse(Buffer.from(admin.split('.')[1], 'base64url').toString()).cid;
const pass = `Export-Web-${tag}-2026x`;
const siteA = (await P(admin, '/api/master/customers', { name: `موقع التنزيل أ ${tag}`, project: 'مشروع التنزيل', site: 'الحي الصناعي' })).j;
const siteB = (await P(admin, '/api/master/customers', { name: `موقع التنزيل ب ${tag}`, project: 'مشروع آخر', site: 'الميناء' })).j;
await P(admin, `/api/sites/${siteA.id}/tanks`, { name: 'خزان 1', product: 'ديزل', capacity: 30000, safetyLevel: 5000, dailyUsage: 2000 });
await P(admin, `/api/sites/${siteB.id}/tanks`, { name: 'خزان 9', product: 'ديزل', capacity: 20000, safetyLevel: 4000, dailyUsage: 1000 });
const contract = (await P(admin, '/api/contracts', { customerId: siteA.id, title: `عقد التنزيل ${tag}`, from: monthStart, paymentDays: 30, status: 'Active' })).j;
await P(admin, '/api/tariffs', { side: 'Sell', contractId: contract.id, customerId: siteA.id, product: 'ديزل', basis: 'PerTrip', rate: 1200, from: monthStart });
const station = (await G(admin, '/api/master/stations')).j[0];
const quotes = [];
for (let i = 0; i < 4; i++) quotes.push((await P(admin, '/api/quotes', { customerId: siteA.id, stationId: station.id, type: 'Transport', product: 'ديزل', qty: 8000 + i * 1000, estTrips: 1 + i % 2 })).j);
await P(admin, `/api/quotes/${quotes[0].id}/approve`, { note: 'معتمد' });
const conv = (await P(admin, `/api/quotes/${quotes[0].id}/convert`)).j;
ok(quotes.every(q => q?.id) && conv?.orderId, `data: ${quotes.length} quotes (one approved and converted to order)`, conv);
const noExportUser = `x.noexp.${tag}`, contrUser = `x.contr.${tag}`;
await P(admin, '/api/users', { username: noExportUser, displayName: 'موظف بلا تصدير', password: pass, role: 'Custom', levels: { Sales: 'View', Ops: 'View' } });
await P(admin, '/api/users', { username: contrUser, displayName: 'مهندس موقع التنزيل', password: pass, role: 'Contractor', siteIds: [siteA.id] });
const noExp = (await login(noExportUser, pass, 'web')).token, contr = (await login(contrUser, pass, 'web')).token;
const auditBefore = Number(sql(`select count(*) from audit where entity = 'export'`));
let exportsDone = 8;   // successful downloads below: 2 by the API, 6 in the browser (+1 for the trip) — a refused export is no file and writes no row


// ── API: the export header on the page's own endpoints ─────────────────────────────────────────────────────────────────
const qcols = [{ path: 'no', label: 'العرض' }, { path: 'amount', label: 'القيمة', type: 'money', sum: true }, { path: 'statusLabel', label: 'الحالة' }];
const x1 = await apiExport(admin, '/api/quotes', 'عروض الأسعار', qcols);
ok(x1.s === 200 && x1.buf.subarray(0, 2).toString() === 'PK', `admin: GET /api/quotes + export header → xlsx (${x1.buf.length} bytes)`);
ok(new RegExp(`filename\\*=UTF-8''${encodeURIComponent('عروض الأسعار').replace(/%20/g, '%20')}`, 'i').test(x1.cd) || decodeURIComponent(x1.cd).includes('عروض الأسعار'), `Arabic file name in Content-Disposition (${decodeURIComponent(x1.cd).slice(0, 90)})`);
const r403 = await apiExport(noExp, '/api/quotes', 'عروض الأسعار', qcols);
ok(r403.s === 403, `no «التصدير: تعديل»: the export is refused (${r403.s})`);
ok((await G(noExp, '/api/quotes')).s === 200, 'the same user still opens the list (View)');
const cOffice = await apiExport(contr, '/api/sites', 'المواقع', [{ path: 'name', label: 'الموقع' }]);
ok(cOffice.s === 403, `contractor: an office list cannot be exported (${cOffice.s})`);
const cPortal = await apiExport(contr, '/api/portal/sites', 'مواقعي', [{ path: 'name', label: 'الموقع' }, { path: 'tanks.length', label: 'الخزانات', type: 'count' }]);
const cwb = cPortal.s === 200 ? readXlsx(cPortal.buf) : null;
const cRows = cwb ? dataRows(cwb, 'مواقعي') : [];
ok(cPortal.s === 200 && cRows.length === 1 && cRows[0][0] === siteA.name && !cRows.some(r => r[0] === siteB.name), `contractor portal export: its own site only (${cRows.map(r => r[0]).join('، ')})`);
const post = await fetch(B + '/api/quotes', { method: 'POST', headers: { authorization: 'Bearer ' + admin, 'content-type': 'application/json', ...spec('x', qcols) }, body: '{}' });
ok(post.status === 400, `the export header on a POST is refused (${post.status})`);
const bad = await fetch(B + '/api/quotes', { headers: { authorization: 'Bearer ' + admin, 'X-FuelUp-Export': 'not-json' } });
ok(bad.status === 400, `a malformed export header is refused (${bad.status})`);

// ── browser ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Chromium keeps a non-ASCII download name only under a UTF-8 locale (under LANG=C it saves the file as «download»)
const browser = await pw.chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
const errors = [];
async function session(user, password, { scheme = 'light', width = 1440, portal = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: scheme, locale: 'ar-SA', acceptDownloads: true });
  await ctx.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1 } });   // record «طباعة» without a dialog
  const page = await ctx.newPage(); page.on('pageerror', e => errors.push(`${user}: ${e.message}`));
  await page.goto(B + '/login');
  const ready = portal ? '.pt-nav' : '#side-menu nav';
  for (let i = 0; ; i++) {
    await page.fill('#u', user); await page.fill('#p', password); await page.click('button.pri');
    try { await page.waitForSelector(`#code, ${ready}`, { timeout: 15000, state: 'attached' }); break } catch (e) { if (i > 4) throw e; await page.waitForTimeout(20000) }
  }
  if (await page.locator('#code').count()) { await page.fill('#code', await nextCode(user)); await page.click('button.pri'); }
  await page.waitForSelector(ready, { timeout: 20000, state: 'attached' });
  return page;
}
async function grab(page, selector, name) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click(selector)]);
  const f = join(out, `${name}-${tag}.xlsx`); await dl.saveAs(f);
  return { name: dl.suggestedFilename(), wb: readXlsx(readFileSync(f)) };
}
const shot = (page, name) => page.screenshot({ path: join(out, name), fullPage: true });

try {
  const A = await session('admin', 'FuelUp@2026');

  // 1. quotes: a status tab → every matching row, Arabic headers, a totals row, the info sheet
  console.log('quotes list');
  await A.goto(B + '/quotes'); await A.waitForSelector('[data-act=export]');
  const all = (await G(admin, '/api/quotes')).j;
  const st = all.find(q => q.status === 'Draft') ?? all[0];
  const expected = all.filter(q => q.status === st.status).length;
  await A.locator('.ds-stabs button', { hasText: st.statusLabel }).first().click(); await A.waitForTimeout(400);
  const q1 = await grab(A, '[data-act=export]', 'quotes');
  ok(new RegExp(`^عروض الأسعار ${DAY}\\.xlsx$`).test(q1.name), `file name «${q1.name}»`);
  const head = q1.wb.rows('عروض الأسعار')?.[0] ?? [];
  ok(['العرض', 'العميل', 'الموقع', 'الكمية (لتر)', 'قيمة العرض (ر.س)', 'الحالة'].every(h => head.includes(h)), `Arabic headers as on screen: ${head.slice(0, 8).join(' | ')}`);
  const qrows = dataRows(q1.wb, 'عروض الأسعار');
  ok(qrows.length === expected, `tab «${st.statusLabel}»: ${qrows.length} rows = the server's ${expected}`);
  ok(qrows.every(r => r[head.indexOf('الحالة')] === st.statusLabel), 'every row has the tab status (in Arabic)');
  ok((q1.wb.rows('عروض الأسعار') ?? []).some(r => r[0] === 'الإجمالي'), 'a «الإجمالي» totals row');
  const info = q1.wb.rows('معلومات التنزيل') ?? [];
  ok(info.flat().some(v => String(v).includes(st.statusLabel)) && info.flat().some(v => String(v).includes(meAdmin.displayName)), 'the «معلومات التنزيل» sheet: filters and who downloaded');

  // 2. «تنزيل المحدد»: two ticked rows
  console.log('bulk selection');
  await A.locator('.ds-stabs button').first().click(); await A.waitForTimeout(300);
  const boxes = A.locator('input[data-sel]');
  await boxes.nth(0).check(); await boxes.nth(1).check();
  ok(await A.locator('[data-act=export-selected]').isVisible(), '«تنزيل المحدد» appears with the selection');
  const sel = await grab(A, '[data-act=export-selected]', 'quotes-selected');
  ok(dataRows(sel.wb, 'عروض الأسعار').length === 2 && /\(المحدد\)/.test(sel.name), `the selected rows only (2), file «${sel.name}»`);

  // 3. orders: a status filter → rows = the total the page itself got from the server
  console.log('orders list');
  await A.goto(B + '/orders'); await A.waitForSelector('[data-act=export]');
  const counts = (await G(admin, '/api/orders?page=1&size=1')).j;
  const tabs = A.locator('.ds-stabs button');
  let picked = null;
  for (let i = 1; i < await tabs.count(); i++) { const n = Number(((await tabs.nth(i).locator('.ds-stabs-n').textContent().catch(() => '')) ?? '').replace(/\D/g, '')); if (n > 0) { picked = i; break } }
  let total = counts.total;
  if (picked != null) {
    const [resp] = await Promise.all([A.waitForResponse(r => r.url().includes('/api/orders?') && r.url().includes('status=') && !r.request().headers()['x-fuelup-export'], { timeout: 15000 }), tabs.nth(picked).click()]);
    total = (await resp.json()).total;
    await A.waitForTimeout(300);
  }
  const o1 = await grab(A, '[data-act=export]', 'orders');
  const orows = dataRows(o1.wb, 'طلبات العملاء');
  ok(new RegExp(`^طلبات العملاء ${DAY}\\.xlsx$`).test(o1.name), `file name «${o1.name}»`);
  ok(orows.length === total, `orders: ${orows.length} rows = the server's matching total ${total} (all pages, not the 20 on screen)`);

  // 4. a record: Excel (header block + lines) and «طباعة / PDF»
  console.log('records');
  await A.goto(B + `/quotes/${quotes[1].id}`); await A.waitForSelector('[data-act=doc-excel]');
  const d1 = await grab(A, '[data-act=doc-excel]', 'quote-doc');
  ok(/^عرض سعر /.test(d1.name) && d1.wb.sheets.includes('البيانات'), `quote Excel «${d1.name}»: sheets ${d1.wb.sheets.join('، ')}`);
  const fields = d1.wb.rows('البيانات') ?? [];
  ok(fields.flat().includes(quotes[1].no), 'the header block carries the quote number');
  await A.click('[data-act=doc-print]'); await A.waitForSelector('.xprint', { state: 'attached' });
  await A.waitForFunction(() => (window.__printed || 0) > 0, null, { timeout: 5000 });
  ok(((await A.locator('.xprint').textContent()) ?? '').includes(quotes[1].no), 'the A4 print page shows the quote and the browser print dialog opens');
  await A.evaluate(() => window.dispatchEvent(new Event('afterprint'))); await A.waitForTimeout(200);
  ok(await A.locator('.xprint').count() === 0, 'the print page is removed after printing');
  await A.goto(B + `/orders/${conv.orderId}`); await A.waitForSelector('[data-act=doc-excel]');
  const d2 = await grab(A, '[data-act=doc-excel]', 'order-doc');
  ok(d2.wb.sheets.includes('البيانات') && d2.wb.sheets.length >= 3, `order Excel: ${d2.wb.sheets.join('، ')}`);
  const tl = (await G(admin, '/api/trips?page=1&size=1')).j;
  const tripId = tl.items?.[0]?.trip?.id;
  ok(!!tripId, 'a trip to open', Object.keys(tl ?? {}));
  if (tripId) {
    await A.goto(B + `/trips/${tripId}`); await A.waitForSelector('[data-act=doc-excel]');
    const d3 = await grab(A, '[data-act=doc-excel]', 'trip-doc');
    ok(d3.wb.sheets.includes('البيانات'), `trip Excel: ${d3.wb.sheets.join('، ')}`);
    await A.click('[data-act=doc-print]'); await A.waitForSelector('.xprint', { state: 'attached' });
    ok(await A.locator('.xprint table').count() > 0, 'trip print page: its lines as tables');
    await A.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    exportsDone++;
  }

  // 5. phone width and dark mode: the button collapses to its icon, no horizontal scroll
  await A.setViewportSize({ width: 390, height: 844 }); await A.emulateMedia({ colorScheme: 'dark' });
  await A.goto(B + '/quotes'); await A.waitForSelector('[data-act=export]');
  const lbl = await A.locator('[data-act=export] .ds-xlbl').boundingBox();
  ok(!lbl || lbl.width <= 2, 'at 390 px the label is hidden (icon only)');
  ok(await A.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal scroll at 390 px');
  await shot(A, 'exports-quotes-390-dark.png');

  // 6. no «التصدير: تعديل»: no button
  console.log('no export permission');
  const N = await session(noExportUser, pass);
  await N.goto(B + '/quotes'); await N.waitForSelector('.ds-stabs'); await N.waitForTimeout(800);
  ok(await N.locator('[data-act=export]').count() === 0, 'no «تنزيل Excel» without the export permission');
  await N.goto(B + `/quotes/${quotes[1].id}`); await N.waitForSelector('[data-act=doc-print]');
  ok(await N.locator('[data-act=doc-excel]').count() === 0, 'record: «طباعة / PDF» stays, Excel is hidden');

  // 7. contractor portal: its own site
  console.log('contractor portal');
  const K = await session(contrUser, pass, { portal: true });
  await K.goto(B + '/portal/sites'); await K.waitForSelector('[data-act=export]');
  const k1 = await grab(K, '[data-act=export]', 'portal-sites');
  const ks = dataRows(k1.wb, 'المواقع');
  ok(ks.length === 1 && ks[0][0] === siteA.name, `portal «مواقعي» Excel: only «${siteA.name}» (${ks.map(r => r[0]).join('، ')})`);
} catch (e) {
  console.log('FLOW ERROR', e.message.split('\n')[0]); fails++; process.exitCode = 1
  for (const [i, c] of browser.contexts().entries()) for (const pg of c.pages()) { console.log('  at', pg.url()); await pg.screenshot({ path: join(out, `exports-fail-${i}.png`), fullPage: true }).catch(() => { }) }
}
await browser.close();
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);

// ── audit: every export is a row (who, page, filters, row count) ──────────────────────────────────────────────────────
const auditAfter = Number(sql(`select count(*) from audit where entity = 'export'`));
const last = sql(`select detail from audit where entity = 'export' and user_id = '${meAdmin.id}' and detail like '%عروض الأسعار%' order by id desc limit 1`);
ok(auditAfter - auditBefore === exportsDone, `audit: one row per export (${auditAfter - auditBefore} rows for ${exportsDone} downloads)`);
ok(/صف/.test(last) && /\/quotes|\/api\/quotes/.test(last), `audit detail: ${last.slice(0, 160)}`);
const contrAudit = sql(`select count(*) from audit a join users u on u.id = a.user_id where a.entity = 'export' and u.username = '${contrUser}'`);
ok(Number(contrAudit) >= 2, `the contractor's exports are audited too (${contrAudit})`);
console.log(`\n${passes} passed, ${fails} failed`);
