// Browser check (Chromium) of «المشتريات والمستودعات» + «الصيانة» + «مركز الخدمة», driven the way the office works them:
// item form → purchase request (draft → submit) → approval by a separate approver (pur.approver, over the API) → RFQ to two suppliers →
// two quotations → comparison marks the lowest → award → PO submit → approval → goods receipt → post (stock goes up) → Excel of the
// orders list; service center: check-in of a new customer's vehicle → estimate → send → customer approval → start → technician time →
// quality check → delivery with invoice WSI-…; every new page at 1440 and 390 (light and dark): no sideways scroll, no page errors;
// module «workshop» off: its menu disappears and its page says «غير مفعّلة».
// Fresh database with the demo seed and the purchasing scenario, web build in wwwroot:
//   Seed__PurchasingScenario=true Demo__PurchasingPassword=<strong password>  →  API=http://127.0.0.1:5924 PUR_PASSWORD=<same> node tests/purchasing-web.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import { token, nextCode, login, call, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const OUT = process.env.SHOTS || fs.mkdtempSync(os.tmpdir() + '/fu-pur-web-');
fs.mkdirSync(OUT, { recursive: true });
const RUN = String(Date.now()).slice(-5);
const errs = [], fails = [];
let passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { fails.push(m); console.log('  ✗ ' + m); } };
const admin = await token('admin');
const approver = (await login('pur.approver', process.env.PUR_PASSWORD || 'Pur-Demo-2026x')).token;
const manager = (await login('pur.manager', process.env.PUR_PASSWORD || 'Pur-Demo-2026x')).token;
if (!approver) { console.log('pur.approver cannot sign in: run with Seed__PurchasingScenario=true and Demo__PurchasingPassword=PUR_PASSWORD'); process.exit(1); }

const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-SA', acceptDownloads: true });
const page = await ctx.newPage();
page.on('pageerror', e => errs.push(`${page.url()}: ${e.message}`));
page.on('console', m => { if (m.type() === 'error' && !/401|403|Failed to load resource/.test(m.text())) errs.push(`${page.url()} console: ${m.text()}`); });
await page.goto(B + '/login');
await page.fill('#u', 'admin'); await page.fill('#p', PASS); await page.click('button.pri');
await Promise.race([page.waitForSelector('#code', { timeout: 15000 }).then(async () => { await page.fill('#code', await nextCode('admin')); await page.click('button.pri'); }),
  page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 })]);
await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 });
const go = async (p) => { await page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }, p); await page.waitForSelector('main h1', { timeout: 20000 }); await page.waitForTimeout(800); };
// a full load (after another user changed the record over the API: the page's cache would still show the old state)
const fresh = async (p) => { await page.goto(B + p); await page.waitForSelector('main h1', { timeout: 30000 }); await page.waitForTimeout(800); };
const toast = async () => {
  const t = page.locator('.ds-toast').first();
  await t.waitFor({ timeout: 20000 });
  const ok = await t.evaluate(e => e.classList.contains('ok')), text = await t.innerText();
  for (const x of await page.locator('.ds-toast .x').all()) await x.click().catch(() => {});
  if (!ok) { await page.screenshot({ path: OUT + '/fail.png', fullPage: true }); throw new Error('toast: ' + text); }
  return text;
};
const act = async (a, scope = page) => { await scope.locator(`[data-act="${a}"]`).first().click(); };
const submit = async (form) => { await page.locator(`#${form} [data-act="submit"]`).click(); };
const idFrom = (re) => (page.url().match(re) ?? [])[1];
const api = (t, m, p, b) => call(t, m, p, b);

try {
  // ── item form ──
  await go('/inventory/items');
  await act('new-item');
  await page.fill('#item-form [name=code]', `W-${RUN}`); await page.fill('#item-form [name=name]', `فلتر هواء ${RUN}`);
  const catVal = await page.locator('#item-form [name=categoryId] option').nth(1).getAttribute('value');
  if (catVal) await page.selectOption('#item-form [name=categoryId]', catVal);
  await page.fill('#item-form [name=unit]', 'حبة');
  await submit('item-form'); await toast();
  const item = (await api(admin, 'GET', '/api/inventory/items')).j.rows.find(r => r.code === `W-${RUN}`);
  check(item, `item form saves W-${RUN}`);

  // ── purchase request → approval by another user ──
  await go('/purchasing/requests');
  await act('new-request');
  await page.selectOption('#request-form [name=item-0]', item.id); await page.fill('#request-form [name=qty-0]', '6'); await page.fill('#request-form [name=price-0]', '40');
  await submit('request-form'); await toast();
  await page.waitForURL(/\/purchasing\/requests\/[0-9a-f-]{36}/);
  const prId = idFrom(/requests\/([0-9a-f-]{36})/);
  await act('submit'); await toast();
  check((await api(admin, 'POST', `/api/purchasing/requests/${prId}/approve`, { note: 'x' })).s >= 400, 'the requester cannot approve his own request');
  check((await api(approver, 'POST', `/api/purchasing/requests/${prId}/approve`, { note: 'معتمد' })).s === 200, 'a separate approver approves it');
  await fresh(`/purchasing/requests/${prId}`);
  check(await page.locator('[data-status="Approved"]').count() > 0, 'the request page shows «معتمد»');

  // ── RFQ → two quotations → comparison → award ──
  await act('to-rfq');
  const sups = page.locator('#rfq-form [name=sup]');
  await sups.nth(0).check(); await sups.nth(1).check();
  await submit('rfq-form'); await toast();
  await page.waitForURL(/\/purchasing\/rfqs\/[0-9a-f-]{36}/);
  const rfqId = idFrom(/rfqs\/([0-9a-f-]{36})/);
  if (await page.locator('[data-act="send"]').count()) { await act('send'); await toast(); }
  for (const price of ['44', '41']) {
    await act('add-quote'); await page.fill('#quote-form [name=qp-1]', price); await submit('quote-form'); await toast();
  }
  check(await page.locator('.pu-cmp td.best').count() >= 1, 'quote comparison marks the lowest offer');
  const rfqD = (await api(admin, 'GET', `/api/purchasing/rfqs/${rfqId}`)).j;
  const lowIdx = rfqD.quotes.findIndex(q => q.id === rfqD.lowestQuoteId);
  check(rfqD.quotes.length === 2 && rfqD.quotes[lowIdx]?.lines?.[0]?.unitPrice === 41, 'two quotations recorded; the lowest is 41');
  // the «ترسية» buttons follow the RFQ's supplier order (those with a quotation)
  const low = rfqD.quotes[lowIdx], quoted = rfqD.rfq.suppliers.filter(x => rfqD.quotes.some(q => q.supplierId === x.id));
  await page.locator('[data-act="award"]').nth(quoted.findIndex(x => x.id === low.supplierId)).click();
  await submit('award-form'); await toast();
  await page.waitForURL(/\/purchasing\/orders\/[0-9a-f-]{36}/);
  const poId = idFrom(/orders\/([0-9a-f-]{36})/);

  // ── PO → approval → receipt → post ──
  await act('submit'); await toast();
  for (const t of [approver, manager]) {
    const s = (await api(admin, 'GET', `/api/purchasing/orders/${poId}`)).j.order.status;
    if (s === 'PendingApproval') await api(t, 'POST', `/api/purchasing/orders/${poId}/approve`, { note: 'معتمد' });
  }
  check((await api(admin, 'GET', `/api/purchasing/orders/${poId}`)).j.order.status === 'Approved', 'the PO is approved by the approval levels');
  await fresh(`/purchasing/orders/${poId}`);
  await act('receive');
  await page.fill('#grn-form [name=grn-1]', '6');
  await submit('grn-form'); await toast();
  await page.waitForURL(/\/purchasing\/receipts\/[0-9a-f-]{36}/);
  await act('post'); await toast();
  const after = (await api(admin, 'GET', `/api/inventory/items/${item.id}`)).j.item;
  check(after.onHand === 6 && Math.abs(after.avgCost - 41) < 0.01, `receipt posted: stock 6 at the awarded price (${after.onHand} @ ${after.avgCost})`);
  check(await page.locator('[data-status="Posted"]').count() > 0, 'the receipt page shows «مرحّل»');

  // ── Excel of the orders list ──
  await go('/purchasing/orders');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: 'تنزيل Excel' }).first().click()]);
  const xf = OUT + '/orders.xlsx'; await dl.saveAs(xf);
  check(fs.statSync(xf).size > 2000 && fs.readFileSync(xf).subarray(0, 2).toString() === 'PK', 'orders list downloads as Excel');
  await go(`/purchasing/orders/${poId}`);
  check(await page.getByRole('button', { name: /طباعة/ }).count() > 0, 'the PO page offers print / PDF');

  // ── service center: check-in → invoice ──
  await go('/workshop/jobs');
  await act('check-in');
  await page.selectOption('#ws-checkin [name=customer]', 'new');
  await page.fill('#ws-checkin [name=cName]', `عميل المتصفح ${RUN}`); await page.fill('#ws-checkin [name=cPhone]', `0501${RUN}0`);
  await page.fill('#ws-checkin [name=plate]', `ب ${RUN}`); await page.fill('#ws-checkin [name=km]', '1200');
  await page.fill('#ws-checkin [name=complaint]', 'صوت في المحرك');
  await page.locator('#ws-checkin .ws-chip input').first().check();
  await submit('ws-checkin'); await toast();
  await page.waitForURL(/\/workshop\/jobs\/[0-9a-f-]{36}/);
  const jobId = idFrom(/jobs\/([0-9a-f-]{36})/);
  await act('estimate');
  const svc = await page.locator('#ws-estimate [name=svc-0] option').nth(1).getAttribute('value');
  await page.selectOption('#ws-estimate [name=svc-0]', svc);
  await submit('ws-estimate'); await toast();
  await act('send'); await toast();
  await act('approval'); await submit('ws-approval'); await toast();
  await act('start'); await toast();
  await act('time'); await page.fill('#ws-time [name=hours]', '1.5'); await submit('ws-time'); await toast();
  await act('qc'); await submit('ws-qc'); await toast();
  await act('deliver'); await submit('ws-deliver'); await toast();
  const job = (await api(admin, 'GET', `/api/workshop/jobs/${jobId}`)).j;
  check(job.job.stage === 'Delivered' && job.job.invoiceNo?.startsWith('WSI-') && job.events.filter(e => e.event === 'workshop_invoice').length === 1, `job card to delivery: invoice ${job.job.invoiceNo}, one accounting event`);
  check(await page.locator('[data-status="Delivered"]').count() > 0 && (await page.locator('main').innerText()).includes(job.job.invoiceNo), 'the job page shows «سُلّمت وفُوترت» and the invoice number');

  // ── every page: 1440 / 390, light / dark ──
  const ids = {
    item: item.id, pr: prId, rfq: rfqId, po: poId, grn: (await api(admin, 'GET', '/api/purchasing/receipts')).j[0]?.id, job: jobId,
    wo: (await api(admin, 'GET', '/api/maintenance/work-orders')).j[0]?.id, st: (await api(admin, 'GET', '/api/inventory/stocktakes')).j[0]?.id,
    cust: job.job.customerId,
  };
  const pages = ['/inventory/items', `/inventory/items/${ids.item}`, '/inventory/warehouses', '/inventory/stock', '/inventory/issues', '/inventory/transfers', '/inventory/adjustments', '/inventory/stocktakes',
    ids.st && `/inventory/stocktakes/${ids.st}`, '/purchasing/requests', `/purchasing/requests/${ids.pr}`, '/purchasing/rfqs', `/purchasing/rfqs/${ids.rfq}`, '/purchasing/orders', `/purchasing/orders/${ids.po}`,
    '/purchasing/receipts', ids.grn && `/purchasing/receipts/${ids.grn}`, '/purchasing/returns', '/purchasing/landed-costs', '/purchasing/matches', '/purchasing/suppliers',
    '/maintenance/work-orders', ids.wo && `/maintenance/work-orders/${ids.wo}`, '/maintenance/plans', '/maintenance/costs',
    '/workshop/jobs', `/workshop/jobs/${ids.job}`, '/workshop/customers', `/workshop/customers/${ids.cust}`, '/workshop/reports', '/workshop/setup'].filter(Boolean);
  for (const [w, dark] of [[1440, false], [390, false], [390, true]]) {
    await page.setViewportSize({ width: w, height: 860 });
    await page.evaluate(d => { try { localStorage.setItem('fuelup:theme', d ? 'dark' : 'light') } catch { } document.documentElement.dataset.theme = d ? 'dark' : 'light' }, dark);
    const wide = [], noH1 = [];
    for (const p of pages) {
      await go(p).catch(() => noH1.push(p));
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      if (sw > w + 1) wide.push(`${p} (${sw})`);
    }
    check(!wide.length && !noH1.length, `${pages.length} pages at ${w}${dark ? ' dark' : ''}: a title each, no sideways scroll${wide.length ? ' — wide: ' + wide.join(', ') : ''}${noH1.length ? ' — no h1: ' + noH1.join(', ') : ''}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // ── module switch ──
  check((await api(admin, 'PUT', '/api/settings/modules', { modules: { workshop: false }, reason: 'اختبار الواجهة' })).s === 200, 'workshop module switched off');
  await page.reload(); await page.waitForSelector('aside.side nav', { state: 'attached', timeout: 20000 });
  await go('/workshop/jobs').catch(() => {});
  await page.waitForTimeout(1500);
  const txt = await page.locator('main').innerText();
  const menu = await page.locator('aside.side nav a[href="/workshop/jobs"]').count();
  check(txt.includes('غير مفعّلة') && menu === 0, 'module off: no menu entry, the page says «غير مفعّلة»');
  await api(admin, 'PUT', '/api/settings/modules', { modules: { workshop: true }, reason: 'اختبار الواجهة' });
} catch (e) {
  fails.push('flow stopped: ' + e.message.split('\n')[0]);
  await page.screenshot({ path: OUT + '/stopped.png', fullPage: true }).catch(() => {});
  console.log('  ✗ flow stopped at', page.url(), '—', e.message.split('\n')[0]);
} finally {
  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''}`);
  await browser.close();
  console.log(`\n${passed} passed, ${fails.length} failed${fails.length ? ':\n  - ' + fails.join('\n  - ') : ''}\n(files: ${OUT})`);
  process.exitCode = fails.length ? 1 : 0;
}
