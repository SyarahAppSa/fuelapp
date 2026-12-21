// «الفوترة الإلكترونية» in the browser (pages/EInvoicing.tsx), after zatca-e2e.mjs on the same database (ZATCA_SANDBOX=1):
// the menu link, «متابعة الفوترة الإلكترونية» (tabs with counts, a cleared invoice, the details drawer with the phase-2 QR, attempts and the
// readable copy, XML download, Excel), «إعدادات الفوترة الإلكترونية» (entity, active unit with its steps done, buyers), the e-invoice card on
// the invoice page, a read-only viewer (no edit buttons), and no horizontal scroll at 390 px. Screenshots in SHOTS (or a temp folder).
//
// run: API=http://localhost:<port> [SHOTS=<folder>] node zatca-web.mjs   (web dashboard built into wwwroot)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import { call, login, nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const { chromium } = pw;
const OUT = process.env.SHOTS || fs.mkdtempSync(os.tmpdir() + '/fu-zatca-');
const errs = [], fails = [];
let ok = 0;
const check = (c, m) => { if (c) { ok++; console.log('  ✓ ' + m) } else { fails.push(m); console.log('  ✗ ' + m) } };

const admin = (await login('admin')).token;
const docs = (await call(admin, 'GET', '/api/einvoicing/documents')).j;
const cleared = docs.rows?.find(r => r.sourceKind === 'invoice' && r.status === 'Cleared');
if (!cleared) { console.log('run zatca-e2e.mjs with ZATCA_SANDBOX=1 on this database first'); process.exit(1) }

const browser = await chromium.launch();
async function session(user, pass, width = 1440) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, locale: 'ar-SA', acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', e => errs.push(`${page.url()}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/401|403|Failed to load resource/.test(m.text())) errs.push(`${page.url()} console: ${m.text()}`) });
  await page.goto(B + '/login');
  await page.fill('#u', user); await page.fill('#p', pass); await page.click('button.pri');
  await Promise.race([page.waitForSelector('#code', { timeout: 15000 }).then(async () => { await page.fill('#code', await nextCode(user)); await page.click('button.pri') }),
    page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 })]).catch(() => {});
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 });
  const go = async (p, wait = 2000) => { await page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, p); await page.waitForTimeout(wait) };
  return { ctx, page, go };
}
const shot = (page, name, fullPage = true) => page.screenshot({ path: OUT + '/' + name, fullPage, timeout: 15000 }).catch(e => console.log('   (screenshot skipped:', e.message.split('\n')[0] + ')'));
const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

try {
  const { page, go } = await session('admin', PASS);
  console.log('monitoring');
  await go('/einvoicing');
  await page.waitForSelector(`[data-doc="${cleared.sourceNo}"]`, { timeout: 15000 });
  check(await page.locator('a[href="/einvoicing"]').count() > 0, 'menu link «الفوترة الإلكترونية»');
  check(await page.locator('h1', { hasText: 'متابعة الفوترة الإلكترونية' }).count() === 1, 'page title');
  const tabText = await page.locator('.ds-stabs').first().innerText();
  check(tabText.includes('معتمدة') && tabText.includes('مُبلّغ عنها') && tabText.includes('مرفوضة') && tabText.includes('تحتاج بيانات'), 'status tabs: pending / cleared / reported / rejected / needs');
  check(await page.locator(`[data-doc="${cleared.sourceNo}"] [data-status=Cleared]`).count() === 1, `${cleared.sourceNo} shows «معتمدة من الهيئة»`);
  await shot(page, 'einv-monitor.png');
  await page.locator(`[data-doc="${cleared.sourceNo}"]`).click();
  await page.waitForSelector(`[data-doc-detail="${cleared.sourceNo}"]`, { timeout: 15000 });
  const drawer = page.locator(`[data-doc-detail="${cleared.sourceNo}"]`);
  check(await drawer.locator('img[data-qr]').count() === 1, 'details: phase-2 QR of the cleared invoice');
  const dt = await drawer.innerText();
  check(dt.includes(cleared.uuid) && dt.includes('CLEARED') && dt.includes('اعتماد'), 'details: UUID and the attempts log (clearance, CLEARED)');
  check(dt.includes('البائع') && dt.includes('المشتري') && dt.includes('الإجمالي شامل الضريبة'), 'details: readable copy (seller, buyer, totals)');
  await shot(page, 'einv-detail.png', false);
  const [xml] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'XML المعتمد من الهيئة' }).click()]);
  const xmlText = fs.readFileSync(await xml.path(), 'utf8');
  check(xml.suggestedFilename().endsWith('-cleared.xml') && xmlText.includes(cleared.uuid), 'cleared XML downloaded from the drawer');
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'النسخة المقروءة PDF' }).click()]);
  check(fs.readFileSync(await pdf.path()).subarray(0, 5).toString() === '%PDF-', 'readable PDF downloaded');
  await page.keyboard.press('Escape'); await page.waitForTimeout(500);
  const [xl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-export="الفوترة الإلكترونية"] [data-act=export]').click()]);
  const xlPath = OUT + '/einv-export.xlsx'; await xl.saveAs(xlPath);
  check(fs.readFileSync(xlPath).subarray(0, 2).toString() === 'PK', `Excel: ${xl.suggestedFilename()}`);
  await go('/einvoicing?status=reported');
  check(await page.locator('[data-status=Reported]').count() >= 1 && await page.locator('[data-status=Cleared]').count() === 0, 'tab «مُبلّغ عنها» filters the list');

  console.log('settings');
  await go('/einvoicing/settings', 2500);
  check(await page.locator('form[data-form=profile] input[name=vatNumber]').inputValue() === '399999999900003', 'billing entity form filled');
  check(await page.locator('[data-unit-status=Active]').count() >= 1, 'an active unit listed');
  await page.locator('[data-unit-status=Active] [data-act=wizard]').first().click();
  await page.waitForSelector('[data-wizard=Active]');
  check(await page.locator('.einv-steps li.done').count() === 4, 'unit: the four onboarding steps done');
  check(await page.locator('[data-check][data-passed=true]').count() === 6, 'unit: six compliance checks passed');
  check(!(await page.locator('[data-wizard]').innerText()).match(/BEGIN|PRIVATE/), 'no key material on the page');
  await shot(page, 'einv-unit.png');
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  check(await page.locator('#buyers [data-buyer]').count() >= 1, 'buyers tax data listed');
  check(await page.locator('[data-card=test-documents]').count() === 1, 'sandbox test documents card (non-production unit)');
  await shot(page, 'einv-settings.png');

  console.log('invoice page');
  await go(`/invoices/${cleared.sourceId}`, 2500);
  check(await page.locator('[data-einvoice=Cleared] [data-einv-status=Cleared]').count() === 1, 'invoice page: e-invoice card «معتمدة من الهيئة»');
  await shot(page, 'einv-invoice.png');

  console.log('mobile 390');
  const m = await session('admin', PASS, 390);
  for (const p of ['/einvoicing', '/einvoicing/settings', `/invoices/${cleared.sourceId}`]) { await m.go(p, 2500); check(await noScroll(m.page), `${p}: no horizontal scroll at 390 px`) }
  await shot(m.page, 'einv-mobile.png');

  console.log('viewer');
  const name = `einv.v.${Date.now().toString(36)}`;
  await call(admin, 'POST', '/api/users', { username: name, displayName: name, password: 'Viewer-EInv-Web-2026', role: 'Viewer' });
  const v = await session(name, 'Viewer-EInv-Web-2026');
  await v.go('/einvoicing/settings', 2500);
  check(await v.page.locator('form[data-form=profile] input[name=vatNumber]').isDisabled(), 'viewer: entity form read-only');
  check(await v.page.getByRole('button', { name: 'إضافة وحدة' }).count() === 0, 'viewer: no «إضافة وحدة»');
  await v.go('/einvoicing', 2000);
  await shot(v.page, 'einv-viewer.png');
  await v.page.waitForSelector(`[data-doc="${cleared.sourceNo}"]`, { timeout: 15000 });
  await v.page.locator(`[data-doc="${cleared.sourceNo}"]`).click();
  await v.page.waitForSelector(`[data-doc-detail="${cleared.sourceNo}"]`);
  check(await v.page.locator('[data-act=retry]').count() === 0, 'viewer: no retry button');
} catch (e) { fails.push(String(e)); console.log('  ✗', e) } finally { await browser.close() }

if (errs.length) { console.log('page errors:\n  ' + errs.join('\n  ')); fails.push('page errors') }
console.log(`\n${ok} passed, ${fails.length} failed (screenshots: ${OUT})`);
process.exit(fails.length ? 1 : 0);
