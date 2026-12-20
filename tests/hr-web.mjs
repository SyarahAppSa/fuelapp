// Browser check (Chromium) of «الموارد البشرية والرواتب» as an HR / payroll office works it (docs/HR.md):
// employees list + file (tabs, Excel), organisation, documents, a leave entered and approved, a manual attendance day, the open
// month's payroll run reviewed → approved → locked → paid with its payslip PDF, register Excel and bank file, a bonus that its maker
// cannot approve, an end-of-service preview saved as a draft, the payroll settings and «خدماتي»; then every HR page at 1440 and 390,
// light and dark: no sideways scroll, no page errors. Needs the web build in backend/src/FuelUp.Api/wwwroot and the HR scenario:
//   API=http://127.0.0.1:5901 node tests/hr-web.mjs      (API on a fresh database with Seed__HrScenario=true and Seed__HrPassword=<strong password>,
//   so this month's run is prepared by «payroll» and the admin may review it; SHOTS=<dir> saves screenshots)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import { token, nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const { chromium } = pw;
const SHOTS = process.env.SHOTS || '';
const OUT = SHOTS || fs.mkdtempSync(os.tmpdir() + '/fu-hr-');
const errs = [], fails = [];
let ok = 0;
const check = (c, m) => { if (c) { ok++; console.log('  ✓ ' + m); } else { fails.push(m); console.log('  ✗ ' + m); } };
await token('admin');
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-SA', acceptDownloads: true });
const page = await ctx.newPage();
page.on('pageerror', e => errs.push(`${page.url()}: ${e.message}`));
page.on('console', m => { if (m.type() === 'error' && !/401|403|Failed to load resource/.test(m.text())) errs.push(`${page.url()} console: ${m.text()}`); });
await page.goto(B + '/login');
await page.fill('#u', 'admin'); await page.fill('#p', PASS); await page.click('button.pri');
await Promise.race([page.waitForSelector('#code', { timeout: 15000 }).then(async () => { await page.fill('#code', await nextCode('admin')); await page.click('button.pri'); }),
  page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 })]);
await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 });
const go = async (p) => { await page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }, p); await page.waitForTimeout(2000); };
const okMsg = async (text) => {
  try { await (text ? page.getByText(text).first() : page.locator('.okmsg').first()).waitFor({ timeout: 15000 }); }
  catch (e) { await page.screenshot({ path: OUT + '/fail.png', fullPage: true }); console.log('  .err:', (await page.locator('.err').allTextContents()).join(' | ')); throw e; }
};
const dl = async (click) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), click()]); const f = `${OUT}/${d.suggestedFilename()}`; await d.saveAs(f); return { name: d.suggestedFilename(), head: fs.readFileSync(f).subarray(0, 4).toString(), size: fs.statSync(f).size }; };
const ksaToday = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

try {
  console.log('menu');
  await go('/hr/employees');
  for (const l of ['الموظفون', 'الإجازات', 'الحضور والدوام', 'الرواتب', 'نهاية الخدمة', 'خدماتي'])
    check(await page.locator('#side-menu nav a, nav a').filter({ hasText: new RegExp(`^\\s*${l}\\s*$`) }).count() > 0, `menu has «${l}»`);

  console.log('employees');
  const rows = page.locator('tr[data-id]');
  await rows.first().waitFor();
  check(await rows.count() >= 7, `employees listed (${await rows.count()})`);
  const xl = await dl(() => page.getByRole('button', { name: 'تنزيل Excel' }).click());
  check(xl.head.startsWith('PK') && xl.size > 3000, `employees Excel (${xl.name}, ${xl.size} bytes)`);
  await rows.first().click();
  await page.waitForURL(u => /^\/hr\/employees\/[0-9a-f-]{36}$/.test(u.pathname));
  await page.getByRole('tab', { name: /الوثائق/ }).waitFor();
  for (const t of ['الوثائق', 'الإجازات', 'الحضور', 'الراتب والقسائم', 'التدريب والتقييم']) { await page.getByRole('tab', { name: new RegExp(t) }).click(); await page.waitForTimeout(400); }
  check(errs.length === 0, 'employee file: every tab opens');
  const exp = await dl(() => page.getByRole('button', { name: 'شهادة خبرة' }).click());
  check(exp.head === '%PDF', `experience certificate PDF (${exp.size} bytes)`);

  console.log('organisation and documents');
  await go('/hr/org'); check((await page.locator('main').innerText()).includes('العمليات والنقل'), 'organisation tree shows departments');
  await go('/hr/documents'); check(await page.locator('tr').filter({ hasText: /تنتهي قريبًا|ينتهي قريبًا|قريب/ }).count() > 0, 'documents: one expiring soon flagged');

  console.log('leaves');
  await go('/hr/leaves');
  await page.locator('[data-act=add-leave]').click();
  const lf = page.locator('form#hr-leave');
  const empOpt = await lf.locator('select[name=employeeId] option').nth(2).getAttribute('value');
  await lf.locator('select[name=employeeId]').selectOption(empOpt);
  await lf.locator('select[name=typeId]').selectOption({ index: 0 });
  const far = new Date(Date.parse(ksaToday) + (40 + Math.floor(Math.random() * 300)) * 864e5).toISOString().slice(0, 10);
  await lf.locator('input[name=from]').fill(far); await lf.locator('input[name=to]').fill(far);
  await lf.locator('textarea[name=reason]').fill('مراجعة طبية');
  await page.locator('[data-act=save-leave]').click();
  await page.locator('form#hr-leave').waitFor({ state: 'detached', timeout: 15000 });
  const pending = page.locator('tr[data-no]').filter({ hasText: 'مراجعة طبية' }).first();
  await pending.waitFor();
  await pending.locator('[data-act=approve-leave]').click();
  await okMsg('اعتُمدت الإجازة');
  await page.locator('.ds-stabs').getByRole('button', { name: /معتمدة/ }).click(); await page.waitForTimeout(600);
  check(await page.locator('tr[data-no]').filter({ hasText: 'مراجعة طبية' }).count() === 1, 'leave entered, approved and listed as approved');
  for (const t of ['الأرصدة', 'التقويم', 'أنواع الإجازات']) { await page.getByRole('tab', { name: t }).click(); await page.waitForTimeout(800); }
  check(await page.getByText('إجازة سنوية').first().isVisible(), 'leave types listed');

  console.log('attendance');
  await go('/hr/attendance');
  await page.locator('[data-act=add-attendance]').click();
  const af = page.locator('form#hr-att');
  await af.locator('select[name=employeeId]').selectOption(empOpt);
  await af.locator('input[name=day]').fill(ksaToday);
  await af.locator('input[name=in]').fill('08:40'); await af.locator('input[name=out]').fill('19:00');
  await page.locator('[data-act=save-attendance]').click();
  await page.locator('form#hr-att').waitFor({ state: 'detached', timeout: 15000 });
  await page.waitForTimeout(1000);
  check(await page.locator('tr[data-id]').filter({ hasText: '08:40' }).count() >= 1, 'manual attendance day listed');
  await page.getByRole('tab', { name: 'الدوامات' }).click(); await page.waitForTimeout(800);
  check(await page.getByText('08:00 → 17:00').or(page.getByText(/→/)).first().isVisible(), 'shifts listed');

  console.log('payroll');
  await go('/hr/payroll');
  const runRows = page.locator('tr[data-id]');
  await runRows.first().waitFor();
  check(await runRows.filter({ hasText: 'مدفوع' }).count() >= 1, 'last month listed as paid');
  await runRows.filter({ hasText: 'قيد الإعداد' }).first().click();
  await page.waitForURL(u => /^\/hr\/payroll\/[0-9a-f-]{36}$/.test(u.pathname));
  await page.locator('tr[data-emp]').first().waitFor();
  check(await page.locator('tr[data-emp]').count() >= 7, `run lines (${await page.locator('tr[data-emp]').count()})`);
  await page.locator('tr[data-emp]').first().click();
  check(await page.locator('.hr-items-t').isVisible(), 'line breakdown modal');
  const slip = await dl(() => page.locator('[data-act=payslip]').click());
  check(slip.head === '%PDF', `payslip PDF (${slip.size} bytes)`);
  await page.keyboard.press('Escape'); await page.waitForTimeout(500);
  for (const [act, msg] of [['review', 'رُوجع المسير'], ['approve', 'اعتُمد المسير'], ['lock', 'أُقفل المسير']]) {
    await page.locator(`[data-act=${act}]`).click(); await okMsg(msg); await page.waitForTimeout(1200);
  }
  check(await page.locator('.ds-ph, header').getByText('مقفل').first().isVisible().catch(() => false) || await page.getByText('مقفل').first().isVisible(), 'run locked');
  const bank = await dl(() => page.locator('[data-act=bank-file]').click());
  check(/^(H|EDR)/.test(bank.head) || bank.size > 50, `bank transfer file (${bank.name}, ${bank.size} bytes)`);
  const reg = await dl(() => page.locator('[data-act=register]').click());
  check(reg.head.startsWith('PK'), `payroll register Excel (${reg.name})`);
  await page.locator('[data-act=pay]').click();
  await page.locator('form#hr-pay input[name=reference]').fill('TRX-HR-WEB');
  await page.locator('[data-act=confirm-pay]').click();
  await okMsg('سُجّل صرف الرواتب');
  await page.getByRole('tab', { name: /الأحداث المحاسبية/ }).click(); await page.waitForTimeout(800);
  check(await page.getByText('استحقاق الرواتب').first().isVisible() && await page.getByText('صرف الرواتب').first().isVisible(), 'accrual and payment accounting events shown');
  await page.getByRole('tab', { name: 'التكلفة' }).click(); await page.waitForTimeout(1000);
  check(await page.getByText('حسب الإدارة').isVisible(), 'cost by department');

  console.log('adjustments');
  await go('/hr/payroll/adjustments');
  await page.locator('[data-act=add-adjustment]').click();
  const jf = page.locator('form#hr-adj');
  await jf.locator('select[name=employeeId]').selectOption(empOpt);
  const next = new Date(Date.parse(ksaToday.slice(0, 7) + '-01') + 40 * 864e5).toISOString().slice(0, 7);
  await jf.locator('input[type=month]').fill(next);
  await jf.locator('input[name=amount]').fill('750');
  await jf.locator('textarea[name=reason]').fill('مكافأة تميز اختبار الويب');
  await page.locator('[data-act=save-adjustment]').click();
  await jf.waitFor({ state: 'detached', timeout: 15000 });
  const adjRow = page.locator('tr[data-id]').filter({ hasText: 'مكافأة تميز اختبار الويب' });
  await adjRow.waitFor();
  check(await adjRow.locator('[data-act=approve]').count() === 0, 'maker cannot approve own bonus (no approve button)');

  console.log('end of service');
  await go('/hr/eos');
  await page.locator('[data-act=new-eos]').click();
  const dlg = page.getByRole('dialog');
  await dlg.locator('select').first().selectOption(empOpt);
  await dlg.getByText('مكافأة نهاية الخدمة').waitFor({ timeout: 15000 });
  check(await dlg.getByText('الصافي المستحق').isVisible(), 'EOS preview computed');
  await page.locator('[data-act=save-eos]').click();
  await page.locator('[data-act=save-eos]').waitFor({ state: 'detached', timeout: 15000 });
  await page.waitForTimeout(1200);
  check(await page.getByRole('dialog').getByText('مسودة').first().isVisible(), 'EOS draft saved and opened');
  await page.keyboard.press('Escape');

  console.log('settings and self-service');
  await go('/hr/payroll/settings');
  await page.locator('[data-act=save-settings]').click();
  await okMsg('حُفظت إعدادات الرواتب');
  check(true, 'payroll settings saved unchanged');
  await go('/my-hr');
  check(await page.getByText('خدماتي').first().isVisible(), 'self-service page opens');
} catch (e) {
  fails.push('flow: ' + e.message.split('\n')[0]);
  console.log('  ✗', e.message.split('\n')[0]);
  await page.screenshot({ path: OUT + '/fail.png', fullPage: true }).catch(() => {});
}

// every HR page at 1440 and 390, light and dark: no horizontal scroll
const pages = ['/hr/employees', '/hr/org', '/hr/documents', '/hr/leaves', '/hr/attendance', '/hr/payroll', '/hr/payroll/adjustments', '/hr/payroll/settings', '/hr/eos', '/hr/training', '/my-hr'];
await go('/hr/employees'); await page.locator('tr[data-id]').first().waitFor().catch(() => {});
const empUrl = await page.locator('tr[data-id] a').first().getAttribute('href').catch(() => null);
await go('/hr/payroll'); const runId = await page.locator('tr[data-id]').first().getAttribute('data-id').catch(() => null);
if (empUrl) pages.push(empUrl);
if (runId) pages.push('/hr/payroll/' + runId);
for (const theme of ['light', 'dark']) {
  for (const w of [1440, 390]) {
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
    await page.evaluate(t => { localStorage.setItem('fuelup:theme', t); document.documentElement.setAttribute('data-theme', t); }, theme);
    for (const p of pages) {
      await go(p);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      check(sw <= w, `${p} ${w} ${theme}: no horizontal scroll (${sw})`);
      if (SHOTS) await page.screenshot({ path: `${OUT}/${p.replace(/[/?=]/g, '_').replace(/^_/, '')}-${w}-${theme}.png`, fullPage: w === 1440 });
    }
  }
}
check(errs.length === 0, `no page errors (${errs.length})`);
errs.forEach(e => console.log('   ' + e));
console.log(`\n${ok} passed, ${fails.length} failed`);
fails.forEach(f => console.log(' FAIL ' + f));
await browser.close();
process.exit(fails.length ? 1 : 0);
