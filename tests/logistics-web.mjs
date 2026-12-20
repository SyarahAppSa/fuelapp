// Browser check (Chromium) of the sales / finance pages, driven the way an office user works them:
// carrier (+ fleet) → contract with a sell line → buy and allowance tariffs (end a line) → quote priced from the tariff, carrier picked,
// margin shown, split across two delivery sites → approve → convert (one order per site) → order hub price trail; generate driver
// allowances → approve → partial pay; direct supplier bill (VAT) → approve → pay, duplicate supplier number refused; fuel cost;
// trip / truck profit with estimated figures marked and Excel export. Then every page at 1440 and 390, light and dark: no sideways scroll,
// no page errors. Needs the web build served by the API (web/dist copied to backend/src/FuelUp.Api/wwwroot) and sample data:
//   API=http://127.0.0.1:5201 node tests/logistics-web.mjs        (SHOTS=<dir> also saves screenshots and the downloaded Excel files)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import { token, nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const { chromium } = pw;
const SHOTS = process.env.SHOTS || '';
const OUT = SHOTS || fs.mkdtempSync(os.tmpdir() + '/fu-logistics-');
const RUN = String(Date.now()).slice(-5);
const CN = 'ناقل الشمال ' + RUN, INV = 'INV-' + RUN;
const errs = [], fails = [];
let ok = 0;
const check = (c, m) => { if (c) { ok++; console.log('  ✓ ' + m); } else { fails.push(m); console.log('  ✗ ' + m); } };
await token('admin');   // enrols two-step verification for the browser sign-in below (no-op when admin is exempt)
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-SA', acceptDownloads: true });
const page = await ctx.newPage();
page.on('response', r => { if (r.status() === 401 || r.status() === 429) console.log('   [net]', r.status(), r.request().method(), r.url().replace(B, '')); });
page.on('pageerror', e => errs.push(`${page.url()}: ${e.message}`));
page.on('console', m => { if (m.type() === 'error' && !/401|403|Failed to load resource/.test(m.text())) errs.push(`${page.url()} console: ${m.text()}`); });
await page.goto(B + '/login');
await page.fill('#u', 'admin'); await page.fill('#p', PASS); await page.click('button.pri');
await Promise.race([page.waitForSelector('#code', { timeout: 15000 }).then(async () => { await page.fill('#code', await nextCode('admin')); await page.click('button.pri'); }),
  page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 })]);
await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 });
// Client-side navigation: a full reload refreshes the session each time, and the auth endpoints are rate limited (20/min).
const go = async (p) => { await page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }, p); await page.waitForTimeout(2500); };
const ok$ = async (scope = page) => { try { await scope.locator('.okmsg').first().waitFor({ timeout: 15000 }); } catch (e) { await page.screenshot({ path: OUT + '/fail.png', fullPage: true }); console.log('  .err:', (await page.locator('.err').allTextContents()).join(' | '), errs); throw e; } };
const errText = async () => (await page.locator('.err').allTextContents()).join(' | ');
const optVal = async (sel, i) => page.locator(sel).first().locator('option').nth(i).getAttribute('value');

try {
// 1. carriers
console.log('carriers');
await go('/carriers');
await page.getByRole('button', { name: 'ناقل جديد' }).click();
const cf = page.locator('form[data-carrier-form]');
await cf.locator('input[name=name]').fill(CN);
await cf.locator('input[name=phone]').fill('0551234567');
await cf.locator('input[name=paymentDays]').fill('45');
await cf.getByRole('button', { name: 'نقل ديزل' }).click();
await cf.locator('input[name=approved]').check();
await cf.getByRole('button', { name: 'إضافة الناقل' }).click();
await ok$();
check(await page.locator('[data-fleet]').isVisible(), 'carrier created, fleet section shown');
const vboxes = page.locator('[data-fleet] input[name=vehicle]');
await vboxes.nth(0).check(); await vboxes.nth(1).check();
await page.locator('[data-fleet] input[name=driver]').nth(0).check();
await page.getByRole('button', { name: 'حفظ الأسطول' }).click();
await page.getByText('حُدّث أسطول الناقل.').waitFor();
await page.keyboard.press('Escape');
await page.waitForTimeout(800);
const crow = page.locator('tr', { hasText: CN });
check((await crow.textContent()).includes('معتمد'), 'carrier listed as approved');
check(/2/.test(await crow.locator('td').nth(2).textContent()), 'carrier has 2 trucks');

// 2. contracts & tariffs
console.log('contracts');
await go('/contracts');
const kf = page.locator('form[data-contract-form]').first();
const cust1 = await optVal('form[data-contract-form] select[name=customerId]', 1);
await kf.locator('select[name=customerId]').selectOption(cust1);
await kf.locator('input[name=title]').fill('نقل ديزل للمشاريع 2027');
// a contract already signed on paper, registered directly (status «ساري», needs Approve: Edit); the flow draft → signed is in finance-gaps-web.mjs
await kf.locator('select[name=status]').selectOption('Active');
await kf.getByRole('button', { name: 'إنشاء العقد' }).click();
await page.waitForURL(u => /^\/contracts\/[0-9a-f-]{36}$/.test(u.pathname), { timeout: 15000 });
await page.locator('[data-contract]').waitFor();
check(await page.locator('.ds-ph').getByText('نافذ اليوم').first().isVisible(), 'contract in force, contract page opened');
await page.getByRole('tab', { name: /التعرفة/ }).click();
await page.getByRole('button', { name: 'سطر سعر جديد' }).click();
const tf = page.locator('[data-contract-tariffs] form[data-tariff-form=Sell]');
await tf.locator('input[name=rate]').fill('0.12');
await tf.locator('input[name=product]').fill('ديزل');
await tf.getByRole('button', { name: 'إضافة السطر' }).click();
await page.locator('[data-contract-tariffs] tr', { hasText: '0.12' }).first().waitFor({ timeout: 15000 });
check(true, 'sell tariff line on contract');
await go('/contracts');
await page.getByRole('tab', { name: 'التعرفة' }).click();
await page.getByRole('button', { name: /شراء من ناقل/ }).click();
const bf = page.locator('form[data-tariff-form=Buy]');
await bf.locator('select[name=carrierId]').selectOption({ label: CN });
await bf.locator('input[name=rate]').fill('0.08');
await bf.getByRole('button', { name: 'إضافة السطر' }).click();
await page.locator('tr', { hasText: CN }).first().waitFor({ timeout: 15000 });
check(true, 'buy tariff for carrier');
await page.getByRole('button', { name: /رد السائق/ }).first().click();
const af = page.locator('form[data-tariff-form=Allowance]');
await af.getByRole('radio', { name: 'للرحلة' }).click();
await af.locator('input[name=rate]').fill('150');
await af.locator('input[name=from]').fill('2026-01-01');
await af.getByRole('button', { name: 'إضافة السطر' }).click();
await page.locator('tr', { hasText: '150' }).first().waitFor({ timeout: 15000 });
check(true, 'allowance tariff');
// end a line (keeps history)
await page.locator('tr', { hasText: '150' }).first().getByRole('button', { name: 'إنهاء' }).click();
await page.locator('.ds-modal input[type=date]').fill('2027-12-31');
await page.locator('.ds-modal').getByRole('button', { name: 'إنهاء السريان' }).click();
await page.locator('.ds-modal').waitFor({ state: 'detached' });
await page.locator('tr', { hasText: '2027-12-31' }).first().waitFor({ timeout: 10000 }).catch(() => {});   // the list refreshes after the dialog closes
check((await page.locator('tr', { hasText: '150' }).first().textContent()).includes('2027-12-31'), 'tariff line end date set');

// 3. quote
console.log('quote');
await go('/quotes/new');
const qf = page.locator('form[data-quote-form]');
await qf.locator('select[name=customerId]').selectOption(cust1);
await qf.locator('input[name=qty]').fill('20000');
await qf.locator('input[name=estTrips]').fill('2');
await page.locator('[data-source=tariff]').waitFor({ timeout: 15000 });
check((await page.locator('[data-source=tariff]').textContent()).includes('0.12'), 'price source = tariff 0.12');
await page.locator('tr[data-carrier]').nth(1).waitFor();
const carrierRow = page.locator('tr[data-carrier]', { hasText: CN });
await carrierRow.click();
await page.waitForTimeout(300);
const margin = await page.locator('[data-margin]').textContent();
check(margin.replace(/,/g, '').includes('800.00'), `expected margin 2400-1600 = 800 (${margin})`);
// split between two sites
await page.getByRole('button', { name: 'توزيع على أكثر من موقع' }).click();
const site2 = await optVal('[data-sites] select', 2);
await page.locator('[data-sites] select').nth(1).selectOption(site2 === cust1 ? await optVal('[data-sites] select', 3) : site2);
await page.locator('[data-sites] input[type=number]').nth(0).fill('12000');
await page.locator('[data-sites] input[type=number]').nth(1).fill('8000');
if (SHOTS) await page.screenshot({ path: `${OUT}/flow-quote-form-1440.png`, fullPage: true });
await page.getByRole('button', { name: 'حفظ العرض (مسودة)' }).click();
await page.waitForURL(/\/quotes\/[0-9a-f-]{36}$/, { timeout: 15000 }).catch(async () => console.log('  form error:', await errText()));
await page.locator('[data-estimate]').waitFor({ timeout: 15000 });
check(true, 'quote detail shows profitability estimate');
await page.locator('[data-quote-sites] tr').nth(1).waitFor();
check(await page.locator('[data-quote-sites] tr').count() >= 2, 'quote detail shows 2 sites');
await page.getByRole('button', { name: 'اعتماد العرض' }).click();
await page.locator('.ds-modal').getByRole('button', { name: 'اعتماد' }).click();
await page.getByRole('button', { name: 'تحويل إلى طلب' }).waitFor({ timeout: 15000 });
check((await page.locator('[data-history]').textContent()).includes('اعتماد عرض السعر'), 'history shows approval with user');
await page.getByRole('button', { name: 'تحويل إلى طلب' }).click();
await page.locator('.ds-modal').getByRole('button', { name: 'تحويل' }).click();
await page.locator('[data-quote-sites] a[data-order]').nth(1).waitFor({ timeout: 15000 });
check(await page.locator('[data-quote-sites] a[data-order]').count() === 2, 'converted: two orders linked');
if (SHOTS) await page.screenshot({ path: `${OUT}/flow-quote-detail-1440.png`, fullPage: true });
await page.locator('[data-quote-sites] a[data-order]').first().click();
await page.locator('[data-price-trail]').waitFor({ timeout: 15000 });
check((await page.locator('[data-price-trail]').textContent()).includes(CN), 'order hub shows price trail + carrier');

// 4. allowances
console.log('allowances');
await go('/allowances');
await page.getByRole('button', { name: 'احتساب الردود لفترة' }).click();
await page.locator('.ds-modal input[type=date]').first().fill('2026-01-01');
await page.locator('.ds-modal').getByRole('button', { name: 'احتساب', exact: true }).click();
await page.locator('[data-created]').waitFor({ timeout: 20000 });
const created = Number(await page.locator('[data-created]').textContent());
check(created >= 0, `generated ${created} allowances (0 on a re-run: generation is idempotent)`);
await page.locator('.ds-modal').getByRole('button', { name: 'تم' }).click();
const firstPending = page.locator('tr[data-id]', { has: page.getByRole('button', { name: 'اعتماد' }) }).first();
await firstPending.getByRole('button', { name: 'اعتماد' }).click();
await page.locator('tr[data-id]').getByRole('button', { name: 'سداد' }).first().waitFor({ timeout: 15000 });
await page.locator('tr[data-id]').getByRole('button', { name: 'سداد' }).first().click();
await page.locator('.ds-modal input[name=amount]').fill('10');
await page.locator('.ds-modal').getByRole('button', { name: 'تسجيل السداد' }).click();
await page.locator('.okmsg', { hasText: 'سُجّل السداد' }).waitFor({ timeout: 15000 });
check(true, 'allowance approved and partially paid (10 SAR)');
await page.getByRole('tab', { name: /حسب السائق/ }).click();
check(/[1-9]/.test(await page.locator('tfoot').textContent()), 'per-driver totals footer');

// 5. carrier bills (direct supplier)
console.log('bills');
await go('/carrier-bills');
await page.getByRole('button', { name: 'فاتورة جديدة' }).click();
const nb = page.locator('form[data-bill-form]');
await nb.getByRole('radio', { name: 'فاتورة مورد مباشرة' }).click();
await nb.locator('input[name=partyName]').fill('ورشة الخليج');
await nb.locator('input[name=supplierInvoiceNo]').fill(INV);
await nb.locator('input[aria-label="وصف البند 1"]').fill('صيانة فرامل');
await nb.locator('input[aria-label="مبلغ البند 1"]').fill('1000');
check((await page.locator('[data-bill-totals]').textContent()).includes('1,150.00'), 'bill total with 15% VAT = 1,150');
await nb.getByRole('button', { name: 'تسجيل الفاتورة' }).click();
await page.getByRole('button', { name: 'اعتماد الفاتورة' }).waitFor({ timeout: 15000 });
await page.getByRole('button', { name: 'اعتماد الفاتورة' }).click();
await page.getByRole('button', { name: 'تسجيل سداد' }).click();
await page.locator('.ds-modal').getByRole('button', { name: 'سداد المتبقي كاملًا' }).click();
await page.locator('.ds-modal').getByRole('button', { name: 'تسجيل السداد' }).click();
await page.locator('.ds-drawer').getByText('مسددة').first().waitFor({ timeout: 15000 });
check(true, 'bill approved and paid in full');
// duplicate supplier number refused
await page.keyboard.press('Escape');
await page.getByRole('button', { name: 'فاتورة جديدة' }).click();
await nb.getByRole('radio', { name: 'فاتورة مورد مباشرة' }).click();
await nb.locator('input[name=partyName]').fill('ورشة الخليج');
await nb.locator('input[name=supplierInvoiceNo]').fill(INV);
await nb.locator('input[aria-label="مبلغ البند 1"]').fill('10');
await nb.getByRole('button', { name: 'تسجيل الفاتورة' }).click();
await nb.locator('.err').waitFor({ timeout: 15000 });
check((await nb.locator('.err').textContent()).includes('مسجّلة من قبل'), 'duplicate supplier invoice refused');
await page.keyboard.press('Escape');

// 6. costs
console.log('costs');
await go('/costs');
const cfm = page.locator('form[data-cost-form]');
const v1 = await optVal('form[data-cost-form] select[required]', 1);
await cfm.locator('select[required]').first().selectOption(v1);
await cfm.locator('input[name=liters]').fill('300');
await cfm.locator('input[name=amount]').fill('225');
await cfm.locator('input[name=vendor]').fill('محطة ساسكو');
await cfm.getByRole('button', { name: 'تسجيل التكلفة' }).click();
await ok$(cfm);
await page.locator('tr[data-id]', { hasText: '225.00' }).first().waitFor({ timeout: 15000 });
check(true, 'fuel cost recorded and listed');

// 7. profit
console.log('profit');
await go(`/profit?from=2026-11-01&to=${new Date().toISOString().slice(0, 10)}`);
await page.locator('tr[data-id]').first().waitFor({ timeout: 20000 });
check(await page.locator('.sl-fig.est').count() > 0, 'estimated figures marked');
const tip = await page.locator('tr[data-id] .sl-fig.est').first().getAttribute('title');
check(/تقديري/.test(tip), `estimated figure tooltip: ${tip}`);
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تنزيل Excel' }).click()]);
const file = `${OUT}/trip-profit.xlsx`; await dl.saveAs(file);
check(fs.readFileSync(file).subarray(0, 2).toString() === 'PK' && fs.statSync(file).size > 3000, `Excel downloaded (${dl.suggestedFilename()}, ${fs.statSync(file).size} bytes)`);
await page.getByRole('tab', { name: 'حسب الشاحنة' }).click();
await page.locator('tr[data-id]').first().waitFor({ timeout: 20000 });
await page.locator('tr[data-id]').first().click();
await page.locator('[data-drill]').waitFor();
check(page.url().includes('vehicleId='), 'truck row drills into its trips');
const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تنزيل Excel' }).click()]);
const f2 = `${OUT}/trip-profit-truck.xlsx`; await dl2.saveAs(f2);
check(fs.readFileSync(f2).subarray(0, 2).toString() === 'PK', 'trip Excel with truck filter downloaded');

} catch (e) { await page.screenshot({ path: OUT + '/fail.png', fullPage: true }); console.log('FLOW ERROR at', page.url(), e.message.split('\n')[0], '| .err:', (await page.locator('.err').allTextContents()).join(' | ')); fails.push('flow: ' + e.message.split('\n')[0]); }
// screenshots: every page at 1440 and 390, light and dark; no horizontal scroll, no page errors
const pages = ['/carriers', '/contracts', '/contracts?tab=tariffs', '/quotes', '/quotes/new', '/allowances', '/carrier-bills', '/costs', '/profit', '/profit?tab=trucks', '/master'];
for (const theme of ['light', 'dark']) {
  for (const w of [1440, 390]) {
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
    await page.evaluate(t => { localStorage.setItem('fuelup:theme', t); document.documentElement.setAttribute('data-theme', t); }, theme);
    for (const p of pages) {
      await go(p);
      await page.waitForTimeout(1500);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      check(sw <= w, `${p} ${w} ${theme}: no horizontal scroll (${sw})`);
      if (SHOTS) await page.screenshot({ path: `${OUT}/${p.replace(/[/?=]/g, '_').replace(/^_/, '') || 'root'}-${w}-${theme}.png`, fullPage: w === 1440 });
    }
    // quote detail
    await go('/quotes'); await page.locator('tr[data-id]').first().click(); await page.waitForTimeout(1500);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    check(sw <= w, `quote detail ${w} ${theme}: no horizontal scroll (${sw})`);
    if (SHOTS) await page.screenshot({ path: `${OUT}/quote-detail-${w}-${theme}.png`, fullPage: w === 1440 });
  }
}
check(errs.length === 0, `no page errors (${errs.length})`);
errs.forEach(e => console.log('   ' + e));
console.log(`\n${ok} passed, ${fails.length} failed`);
fails.forEach(f => console.log(' FAIL ' + f));
await browser.close();
process.exit(fails.length ? 1 : 0);
