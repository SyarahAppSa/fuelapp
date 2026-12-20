// Browser check (Chromium) of «الفواتير», «أعمار الديون» and the one contract page («تفاصيل العقد»), driven as an office user:
//  1. a new contract (bundle of trips + weekly reservation over two sites) is created as a draft and opens its page; submitted by the author,
//     who is not offered «اعتماد»; approved by another Sales: Edit user; sent to the customer; signed with the signed PDF uploaded → in force,
//     history lists every step; usage cards (bundle, week) shown. Old project URLs redirect to the contract page (items tab embedded).
//  2. «الفواتير»: totals, overdue tab, invoice page (lines, due date), collection with a double click recorded once, Excel downloaded.
//  3. «أعمار الديون»: buckets, drill-down to a customer's invoices, payables tab, Excel.
//  4. Rate limit: the busiest pages opened quickly one after another (twice) — not a single 429.
//  5. The new pages at 1440 and 390, light and dark: no sideways scroll, no page errors.
// Needs the web build served by the API and the logistics scenario (Seed__LogisticsScenario=true) for invoices:
//   API=http://127.0.0.1:5720 node tests/finance-gaps-web.mjs        (SHOTS=<dir> also saves screenshots)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import { call, login, token, nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const { chromium } = pw;
const SHOTS = process.env.SHOTS || '';
const OUT = SHOTS || fs.mkdtempSync(os.tmpdir() + '/fu-finance-');
const RUN = String(Date.now()).slice(-5);
const errs = [], fails = [];
let ok = 0, n429 = 0, apiCalls = 0;
const check = (c, m) => { if (c) { ok++; console.log('  ✓ ' + m); } else { fails.push(m); console.log('  ✗ ' + m); } };
const admin = await token('admin');   // enrols two-step verification for the browser sign-in below
// a second Sales: Edit user: the approver of a version must be someone else than its author
const approverName = `appr.${RUN}`, approverPass = 'Approver-Gaps-Web-2026';
await call(admin, 'POST', '/api/users', { username: approverName, displayName: 'معتمد العقود', password: approverPass, role: 'Custom', levels: { Sales: 'Edit' } });
const approver = (await login(approverName, approverPass, 'web')).token;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-SA', acceptDownloads: true });
const page = await ctx.newPage();
page.on('request', r => { if (r.url().includes('/api/')) apiCalls++; });
page.on('response', r => { if (r.status() === 429) { n429++; console.log('   [net] 429', r.request().method(), r.url().replace(B, '')); } });
page.on('pageerror', e => errs.push(`${page.url()}: ${e.message}`));
page.on('console', m => { if (m.type() === 'error' && !/401|403|Failed to load resource/.test(m.text())) errs.push(`${page.url()} console: ${m.text()}`); });
await page.goto(B + '/login');
await page.fill('#u', 'admin'); await page.fill('#p', PASS); await page.click('button.pri');
await Promise.race([page.waitForSelector('#code', { timeout: 15000 }).then(async () => { await page.fill('#code', await nextCode('admin')); await page.click('button.pri'); }),
  page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 })]);
await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 });
const go = async (p, wait = 2000) => { await page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }, p); await page.waitForTimeout(wait); };
const ok$ = async () => { try { await page.locator('.okmsg').first().waitFor({ timeout: 15000 }); } catch (e) { await page.screenshot({ path: OUT + '/fail.png', fullPage: true }); console.log('  .err:', (await page.locator('.err').allTextContents()).join(' | ')); throw e; } };
const pdf = OUT + '/signed.pdf'; fs.writeFileSync(pdf, '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
let contractId = '', invoiceId = '';

try {
  // ── 1. contract: draft → submitted → approved (another user) → sent → signed ──
  console.log('contract flow');
  const customers = (await call(admin, 'GET', '/api/master/customers')).j;
  const byName = customers.reduce((m, c) => { (m[c.name] ??= []).push(c); return m; }, {});
  const multi = Object.values(byName).find(v => v.length >= 2) ?? [customers[0], customers[1]];
  await go('/contracts');
  const kf = page.locator('form[data-contract-form]').first();
  await kf.locator('select[name=customerId]').selectOption(multi[0].id);
  await kf.locator('input[name=title]').fill(`عقد باقة ${RUN}`);
  await kf.locator('input[name=paymentDays]').fill('15');
  await kf.getByRole('radio', { name: 'باقة رحلات' }).click();
  await kf.locator('input[name=bundleQty]').fill('20');
  await kf.locator('input[name=bundlePrice]').fill('30000');
  await kf.locator('input[name=weekly]').check();
  await kf.locator('input[name=weeklyTrips]').fill('5');
  await kf.getByRole('button', { name: 'توزيع على موقع' }).click();
  await kf.getByRole('button', { name: 'توزيع على موقع' }).click();
  await kf.locator('select[aria-label="موقع التوزيع 1"]').selectOption(multi[0].id);
  await kf.locator('input[aria-label="رحلات الموقع 1"]').fill('3');
  await kf.locator('select[aria-label="موقع التوزيع 2"]').selectOption(multi[1].id);
  await kf.locator('input[aria-label="رحلات الموقع 2"]').fill('2');
  await kf.getByRole('button', { name: 'إنشاء العقد' }).click();
  await page.waitForURL(u => /^\/contracts\/[0-9a-f-]{36}$/.test(u.pathname), { timeout: 15000 });
  contractId = new URL(page.url()).pathname.split('/')[2];
  await page.locator('[data-contract]').waitFor();
  check(await page.locator('[data-status=Draft]').isVisible() && await page.locator('[data-open-version=Draft]').isVisible(), 'new contract opens its page as a draft (version 1)');
  check(await page.locator('[data-bundle]').isVisible() && await page.locator('[data-weekly]').isVisible(), 'terms tab: bundle and weekly reservation usage shown');
  check((await page.locator('[data-weekly] tr[data-site]').count()) === 2, 'weekly reservation split over the two sites');
  await page.getByRole('button', { name: 'الأسبوع السابق' }).click(); await page.waitForTimeout(1200);
  check(await page.locator('[data-week]').first().textContent() !== null, 'week navigation');
  await page.getByRole('tab', { name: /الإصدارات/ }).click();
  await page.getByRole('button', { name: 'إرسال للاعتماد' }).click();
  await page.locator('.ds-modal, [role=dialog]').getByRole('button', { name: 'إرسال للاعتماد' }).click();
  await ok$();
  await page.locator('[data-flow=Submitted]').waitFor({ timeout: 15000 });
  check(await page.locator('[data-needs-other]').isVisible() && !(await page.getByRole('button', { name: 'اعتماد الإصدار' }).count()), 'the author is not offered «اعتماد»: another user approves');
  const ap = await call(approver, 'POST', `/api/contracts/${contractId}/approve`, { note: 'مراجعة المبيعات' });
  check(ap.s === 200 && ap.j.status === 'Approved', 'another Sales: Edit user approves the version');
  await page.reload();   // the approval was made by another user (another browser): reload as that user's colleague would
  await page.locator('[data-flow=Approved]').waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'إرسال للعميل للتوقيع' }).click();
  await page.locator('input[name=recipient]').fill('م. سعد — مدير المشتريات');
  await page.getByRole('button', { name: 'تسجيل الإرسال' }).click();
  await ok$();
  await page.locator('[data-flow=Sent]').waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'تسجيل توقيع العميل' }).click();
  const sf = page.locator('[data-sign-form]');
  await sf.locator('input[type=file]').setInputFiles(pdf);
  await sf.locator('input[name=signedBy]').fill('سعد العتيبي');
  await sf.locator('input[name=signedByTitle]').fill('مدير المشتريات');
  await page.getByRole('button', { name: 'تسجيل التوقيع' }).click();
  await page.locator('[data-status=Active]').waitFor({ timeout: 15000 });
  check(await page.locator('[data-in-force="1"]').isVisible() && !(await page.locator('[data-open-version]').count()), 'signed: the contract is in force with version 1, no open version');
  check(await page.locator('[data-version-no="1"][data-version-status=Signed]').getByText('سعد العتيبي').isVisible(), 'version 1 shows who signed');
  const hist = await page.locator('[data-history] li').allTextContents();
  check(['إنشاء العقد', 'إرسال الإصدار للاعتماد', 'اعتماد الإصدار', 'إرسال الإصدار للعميل', 'رفع نسخة العقد الموقعة', 'تسجيل توقيع العميل'].every(a => hist.some(h => h.includes(a))), `history lists every step (${hist.length})`);
  // amend: a new draft version while version 1 stays in force
  await page.getByRole('button', { name: 'فتح إصدار جديد للتعديل' }).click();
  await page.locator('[role=dialog] textarea').fill('تمديد الباقة');
  await page.locator('[role=dialog]').getByRole('button', { name: 'فتح الإصدار' }).click();
  await page.locator('[data-open-version=Draft]').waitFor({ timeout: 15000 });
  check(await page.locator('[data-status=Active]').isVisible() && await page.locator('[data-in-force="1"]').isVisible(), 'amending: version 2 is a draft, version 1 stays in force');

  // old project URLs → the contract page
  await go('/projects/contracts');
  check(new URL(page.url()).pathname === '/contracts' && new URL(page.url()).searchParams.get('type') === 'project', '/projects/contracts redirects to /contracts?type=project');
  await go(`/projects/contracts/${contractId}/items`);
  check(new URL(page.url()).pathname === `/contracts/${contractId}` && new URL(page.url()).searchParams.get('tab') === 'items', 'old items URL redirects to the contract page, items tab');
  check(await page.locator('.ct-embed [data-act=add-item]').isVisible() && (await page.locator('h1:visible').count()) === 1, 'items embedded with one visible page header');

  // ── 2. invoices ──
  console.log('invoices');
  const reg = (await call(admin, 'GET', '/api/invoices/register')).j;
  const target = reg.rows.find(r => r.outstanding > 1);
  await go('/invoices');
  await page.locator('[data-band=invoices] [data-kpi=outstanding]').waitFor();
  const kpi = (await page.locator('[data-band=invoices] [data-kpi=outstanding]').textContent()) ?? '';
  check(reg.totals.outstanding === 0 || /\d/.test(kpi), 'totals band: issued / collected / outstanding / overdue');
  await page.locator('[data-tab=overdue]').click(); await page.waitForTimeout(1500);
  const odRows = await page.locator('tr[data-id]').count();
  check(odRows === reg.tabs.overdue, `overdue tab lists ${reg.tabs.overdue} invoice(s)`);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تصدير Excel' }).click()]);
  const xf = OUT + '/invoices.xlsx'; await dl.saveAs(xf);
  check(fs.readFileSync(xf).subarray(0, 2).toString() === 'PK', 'invoices Excel downloaded');
  if (target) {
    invoiceId = target.id;
    await go(`/invoices/${target.id}`);
    await page.locator(`[data-invoice="${target.no}"]`).waitFor();
    check(await page.locator('[data-due]').isVisible(), `invoice page: due date ${target.dueDate}`);
    const before = (await call(admin, 'GET', `/api/invoices/${target.id}/collections`)).j.length;
    await page.getByRole('button', { name: 'تسجيل تحصيل' }).click();
    await page.locator('input[name=amount]').fill('1');
    await page.getByRole('button', { name: 'تسجيل السداد' }).dblclick();
    await ok$(); await page.waitForTimeout(1000);
    const after = (await call(admin, 'GET', `/api/invoices/${target.id}/collections`)).j.length;
    check(after === before + 1, `double click on «تسجيل السداد» records one collection (${before} → ${after})`);
  } else console.log('  (no invoice with an outstanding amount: collection step skipped — run with Seed__LogisticsScenario=true)');

  // ── 3. aging ──
  console.log('aging');
  await go('/aging');
  await page.locator('[data-bucket=current]').waitFor();
  check((await page.locator('[data-bucket]').count()) === 6, 'receivables: total and five buckets');
  const parties = await page.locator('tr[data-party]').count();
  if (parties) {
    await page.locator('tr[data-party]').first().click(); await page.waitForTimeout(800);
    const pname = await page.locator('tr[data-party]').first().getAttribute('data-party');
    check(((await page.locator('[data-docs] h2, [data-docs] .ds-card-t').first().textContent()) ?? '').includes(pname ?? '§') || (await page.locator('[data-docs] tr[data-doc]').count()) > 0, `drill-down to ${pname}'s invoices`);
  }
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تصدير Excel' }).click()]);
  const af = OUT + '/aging.xlsx'; await dl2.saveAs(af);
  check(fs.readFileSync(af).subarray(0, 2).toString() === 'PK', 'aging Excel downloaded');
  await page.getByRole('tab', { name: /الناقلين/ }).click(); await page.waitForTimeout(1500);
  check(new URL(page.url()).searchParams.get('tab') === 'payables' && await page.locator('[data-bucket=d90]').isVisible(), 'payables tab with its buckets');
} catch (e) { await page.screenshot({ path: OUT + '/fail.png', fullPage: true }); console.log('FLOW ERROR at', page.url(), e.message.split('\n')[0], '| .err:', (await page.locator('.err').allTextContents()).join(' | ')); fails.push('flow: ' + e.message.split('\n')[0]); }

// ── 4. rate limit: the busiest pages one after another, quickly, twice ──
console.log('rate limit');
const orderId = (await call(admin, 'GET', '/api/orders?size=1')).j.items?.[0]?.id;
const busy = ['/', '/dashboard', '/orders', ...(orderId ? [`/orders/${orderId}`] : []), '/dispatch', '/trips', '/disruptions', '/sites', '/quotes', '/contracts', ...(contractId ? [`/contracts/${contractId}`] : []), '/invoices', '/aging', '/carrier-bills', '/profit'];
const n429Before = n429, callsBefore = apiCalls, t0 = Date.now();
for (let round = 0; round < 2; round++) for (const p of busy) await go(p, 700);
await page.waitForTimeout(2000);
check(n429 === n429Before, `${busy.length * 2} quick page opens (${apiCalls - callsBefore} API requests in ${Math.round((Date.now() - t0) / 1000)} s): no 429`);

// ── 5. the new pages at 1440 and 390, light and dark ──
const pages = ['/invoices', '/invoices?status=overdue', '/aging', '/aging?tab=payables', ...(invoiceId ? [`/invoices/${invoiceId}`] : []),
  ...(contractId ? ['', '?tab=tariffs', '?tab=items', '?tab=versions', '?tab=invoices'].map(t => `/contracts/${contractId}${t}`) : []), '/contracts'];
for (const theme of ['light', 'dark']) {
  for (const w of [1440, 390]) {
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
    await page.evaluate(t => { localStorage.setItem('fuelup:theme', t); document.documentElement.setAttribute('data-theme', t); }, theme);
    for (const p of pages) {
      await go(p, 1800);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      check(sw <= w, `${p} ${w} ${theme}: no horizontal scroll (${sw})`);
      if (SHOTS) await page.screenshot({ path: `${OUT}/${p.replace(/[/?=]/g, '_').replace(/^_/, '').slice(0, 60)}-${w}-${theme}.png`, fullPage: w === 1440 });
    }
  }
}
check(errs.length === 0, `no page errors (${errs.length})`);
errs.forEach(e => console.log('   ' + e));
console.log(`\n${ok} passed, ${fails.length} failed`);
fails.forEach(f => console.log(' FAIL ' + f));
await browser.close();
process.exit(fails.length ? 1 : 0);
