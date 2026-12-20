// «التجارة واللوجستيات» in the browser (Chromium), driven as an office user works it (docs/TRADE.md):
//   • the menu group «التجارة واللوجستيات» with its four modules; each module home lists its screens in four groups and the search filters them;
//   • a clearance transaction created from the form (customer, B/L, a container) opens its record page; the list's Excel has the same rows as the screen;
//   • the trade invoice page offers print / PDF and the official PDF downloads;
//   • a viewer («اطلاع فقط») sees the lists without the «new» buttons; an operations supervisor has no trade menu;
//   • every trade page at 1440 and 390 (light, and dark at 390): no page error, no failed API call, no sideways scroll.
// Needs the web build served by the API (web/dist copied to backend/src/FuelUp.Api/wwwroot) and the trade sample (Seed__TradeScenario=true):
//   API=http://127.0.0.1:5940 node tests/trade-web.mjs        (SHOTS=<dir> also saves screenshots and the downloaded files)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import { call, token, login, nextCode, B, PASS } from './fuauth.mjs';
import { readXlsx } from './xlsx-read.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const SHOTS = process.env.SHOTS || '';
const OUT = SHOTS || fs.mkdtempSync(os.tmpdir() + '/fu-trade-');
const tag = Date.now().toString(36).slice(-5).toUpperCase();
let ok = 0; const fails = [];
const check = (c, m) => { if (c) { ok++; console.log('  ✓ ' + m) } else { fails.push(m); console.log('  ✗ ' + m) } };
const admin = await token('admin');
const G = async (p, t = admin) => (await call(t, 'GET', p)).j;
const CUST = 'شركة البحر الأحمر للتجارة (العرض)';
const scenario = (await G('/api/trade/customers')).find(c => c.name === CUST);
if (!scenario) { console.log('The trade sample is missing: start the API with Seed__TradeScenario=true'); process.exit(1); }
// a viewer and an operations supervisor for the role checks
const vName = `tweb.view.${tag.toLowerCase()}`, vPass = 'Trade-Web-Viewer-2026';
check((await call(admin, 'POST', '/api/users', { username: vName, displayName: 'مطلع التجارة', password: vPass, role: 'Viewer' })).s === 200, `viewer ${vName} created`);
await token('supervisor'); await login(vName, vPass);   // enrols two-step verification so the browser sign-in can answer the code

const browser = await pw.chromium.launch();
async function session(user, password, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-SA', acceptDownloads: true, ...opts });
  const page = await ctx.newPage();
  page.errs = [];
  page.on('pageerror', e => page.errs.push(`${page.url()}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/401|403|Failed to load resource/.test(m.text())) page.errs.push(`${page.url()} console: ${m.text()}`); });
  page.on('response', r => { if (r.status() >= 500 && r.url().includes('/api/')) page.errs.push(`${r.status()} ${r.url().replace(B, '')}`); });
  await page.goto(B + '/login'); await page.fill('#u', user); await page.fill('#p', password); await page.click('button.pri');
  await page.waitForFunction(() => document.querySelector('#code') || !location.pathname.startsWith('/login'), null, { timeout: 30000 });
  if (await page.locator('#code').count()) { await page.fill('#code', await nextCode(user)); await page.click('button.pri'); }
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 30000 });
  return page;
}
// client-side navigation (a full reload refreshes the session, and sign-in calls are rate limited)
const go = async (page, p, wait = 1500) => { await page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }, p); await page.waitForTimeout(wait); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

try {
  const A = await session('admin', PASS);

  console.log('menu and module homes');
  await A.waitForSelector('#side-menu .nav-gh', { timeout: 20000 });
  const grp = A.locator('#side-menu .nav-gh', { hasText: 'التجارة واللوجستيات' });
  check(await grp.count() === 1, 'menu group «التجارة واللوجستيات»');
  if (await grp.count()) { await grp.click(); await A.waitForTimeout(300); }
  for (const [to, label] of [['/crm', 'علاقات العملاء'], ['/customs', 'التخليص الجمركي'], ['/shipping', 'الشحن الدولي'], ['/yards', 'ساحات التخزين']])
    check(await A.locator(`#side-menu a[href="${to}"]`, { hasText: label }).isVisible(), `menu link «${label}»`);
  for (const m of ['crm', 'customs', 'shipping', 'yards']) {
    await go(A, `/${m}`);
    const groups = await A.locator('[data-group]').evaluateAll(n => n.map(x => x.getAttribute('data-group')));
    check(['البيانات الأساسية', 'الإدخالات اليومية', 'التقارير', 'الإعدادات'].every(g => groups.includes(g)), `/${m}: screens in the four groups (${groups.join('، ')})`);
  }
  await go(A, '/customs');
  const allScreens = await A.locator('[data-screen]').count();
  await A.fill('.trade-search input', 'فاتورة'); await A.waitForTimeout(300);
  const found = await A.locator('[data-screen]').allTextContents();
  check(found.length > 0 && found.length < allScreens && found.every(t => t.includes('فاتور')), `search «فاتورة» keeps ${found.length} of ${allScreens} screens, all about invoices`);
  await A.fill('.trade-search input', 'لا-يوجد-شيء'); await A.waitForTimeout(300);
  check(await A.locator('[data-screen]').count() === 0 && await A.getByText('لا توجد شاشة بهذا الاسم.').count() === 1, 'a search with no match says so');

  console.log('clearance transaction from the form');
  await go(A, '/customs/txns');
  await A.getByRole('button', { name: 'معاملة', exact: true }).click();
  const form = A.locator('form[aria-label="معاملة تخليص"]');
  await form.locator('select[required]').first().selectOption(scenario.id);
  await form.locator('input[name=docNo]').fill(`WEB-${tag}`);
  await form.locator('input[name=declarationNo]').fill(`DEC-${tag}`).catch(() => { });
  await form.getByRole('button', { name: 'حاوية' }).click();
  await form.locator('[data-box="0"] input').first().fill(`WEBU${tag}`.slice(0, 11));
  await form.getByRole('button', { name: 'حفظ' }).click();
  await A.waitForURL(/\/customs\/txns\/[0-9a-f-]{36}$/, { timeout: 15000 }).catch(() => { });
  const txnId = A.url().split('/').pop();
  const txn = (await G(`/api/customs/txns/${txnId}`))?.txn;
  check(txn?.docNo === `WEB-${tag}` && txn.containers?.length === 1 && txn.customerName === CUST, `saved and opened ${txn?.no} (B/L WEB-${tag}, one container)`);
  check((await A.locator('h1').textContent())?.includes(txn?.no ?? '—'), 'the record page shows its number');
  if (SHOTS) await A.screenshot({ path: `${OUT}/txn.png`, fullPage: true });

  console.log('list Excel = screen');
  await go(A, '/customs/txns?tab=all', 2500);
  const onScreen = await A.locator('tr[data-no]').count();
  const [dl] = await Promise.all([A.waitForEvent('download', { timeout: 30000 }), A.locator('[data-act=export]').first().click()]);
  const file = `${OUT}/customs-txns-${tag}.xlsx`; await dl.saveAs(file);
  const wb = readXlsx(fs.readFileSync(file));
  const rows = (wb.rows(wb.sheets[0]) ?? []).slice(1).filter(x => x.length && x.some(v => v !== '') && x[0] !== 'الإجمالي');
  check(onScreen > 0 && rows.length === onScreen, `Excel «${dl.suggestedFilename()}»: ${rows.length} rows = ${onScreen} on screen`);
  check(rows.some(r => r.includes(txn?.no)), 'the new transaction is in the file');

  console.log('trade invoice page');
  const inv = (await G('/api/trade/invoices?module=customs')).rows.find(i => i.customerName === CUST && i.status === 'Issued');
  await go(A, `/trade/invoices/${inv.id}`, 2500);
  check((await A.locator('h1').textContent())?.includes(inv.no), `invoice ${inv.no} opens`);
  const pdf = await A.request.get(`${B}/api/trade/invoices/${inv.id}/pdf`, { headers: { authorization: 'Bearer ' + admin } });
  check(pdf.status() === 200 && (await pdf.body()).subarray(0, 4).toString() === '%PDF', 'official PDF of the invoice');
  check(await A.getByRole('button', { name: /طباعة|PDF/ }).count() > 0, 'print / PDF offered on the page');

  console.log('every trade page at 1440 and 390');
  const id = async (p) => { const j = await G(p); return (j?.rows ?? j)?.[0]?.id; };
  const ids = { lead: await id('/api/crm/leads'), opp: await id('/api/crm/opportunities'), tk: await id('/api/crm/tickets'), ag: await id('/api/customs/agreements'),
    sh: await id('/api/shipping/shipments'), sc: await id('/api/yards/contracts'), yi: await id('/api/yards/items') };
  const pages = ['/crm', '/crm/leads', `/crm/leads/${ids.lead}`, '/crm/opportunities', `/crm/opportunities/${ids.opp}`, '/crm/activities', '/crm/tickets', `/crm/tickets/${ids.tk}`,
    '/crm/campaigns', '/crm/customers', `/crm/customers/${scenario.id}`, '/crm/lookups', '/crm/settings', '/crm/reports',
    '/customs', '/customs/agreements', `/customs/agreements/${ids.ag}`, '/customs/txns', `/customs/txns/${txnId}`, '/customs/payment-requests', '/customs/invoices', '/customs/statement',
    '/customs/balances', '/customs/openings', '/customs/events', '/customs/lookups', '/customs/reports', '/customs/reports/status',
    '/shipping', '/shipping/shipments', `/shipping/shipments/${ids.sh}`, '/shipping/invoices', '/shipping/reports', '/shipping/reports/profit', '/shipping/lookups',
    '/yards', '/yards/setup', '/yards/contracts', `/yards/contracts/${ids.sc}`, '/yards/items', `/yards/items/${ids.yi}`, '/yards/gate-in', '/yards/billing', '/yards/invoices',
    '/yards/statement', '/yards/balances', '/yards/reports', '/yards/reports/dwell', `/trade/invoices/${inv.id}`];
  const bad = [];
  for (const p of pages) { await go(A, p); const o = await overflow(A); if (o > 0) bad.push(`1440 ${p} +${o}px`); }
  check(bad.length === 0, `${pages.length} pages at 1440: no sideways scroll` + (bad.length ? ' — ' + bad.join(', ') : ''));
  check(A.errs.length === 0, 'no page errors or failed calls at 1440' + (A.errs.length ? ' — ' + A.errs.slice(0, 5).join(' | ') : ''));
  for (const scheme of ['light', 'dark']) {
    const M = await session('admin', PASS, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: scheme });
    await M.evaluate(t => { localStorage.setItem('fuelup:theme', t); document.documentElement.setAttribute('data-theme', t); }, scheme);
    const mb = [];
    for (const p of pages) { await go(M, p, 1200); const o = await overflow(M); if (o > 0) mb.push(`${p} +${o}px`); if (SHOTS && ['/customs', `/customs/txns/${txnId}`, '/yards/billing'].includes(p)) await M.screenshot({ path: `${OUT}/390-${scheme}${p.replace(/\//g, '_').slice(0, 40)}.png` }).catch(() => { }); }
    check(mb.length === 0, `${pages.length} pages at 390 (${scheme}): no sideways scroll` + (mb.length ? ' — ' + mb.join(', ') : ''));
    check(M.errs.length === 0, `no page errors at 390 (${scheme})` + (M.errs.length ? ' — ' + M.errs.slice(0, 5).join(' | ') : ''));
    await M.context().close();
  }

  console.log('roles');
  const V = await session(vName, vPass);
  await go(V, '/customs/txns', 2500);
  check(await V.locator('tr[data-no]').count() > 0 && await V.getByRole('button', { name: 'معاملة', exact: true }).count() === 0, 'viewer reads the transactions, without the «new» button');
  await go(V, '/yards/items', 2000);
  check(await V.locator('h1').count() > 0 && V.errs.length === 0, 'viewer opens the yard stock without errors');
  const S = await session('supervisor', PASS);
  await go(S, '/', 1500); await S.waitForSelector('#side-menu a', { timeout: 20000 });
  check(await S.locator('a[href="/customs"]').count() === 0 && await S.locator('a[href="/crm"]').count() === 0, 'operations supervisor (no trade section) has no trade menu');
} catch (e) {
  fails.push('exception: ' + e.message); console.log(e);
} finally {
  await browser.close();
}
console.log(`\n${ok} passed, ${fails.length} failed` + (fails.length ? '\n  ' + fails.join('\n  ') : ''));
if (fails.length) process.exitCode = 1;
