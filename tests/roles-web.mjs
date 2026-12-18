// Browser check (Chromium) of the dashboard per role: every page an account lands on works for its sections, actions the
// server allows are shown, actions it refuses are hidden. Needs the web build served by the API (web/dist copied to
// backend/src/FuelUp.Api/wwwroot) and the sample data (Seed__Sample=true …):  API=http://127.0.0.1:5104 node tests/roles-web.mjs
import { createRequire } from 'node:module';
import { call, login, nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const tag = Date.now().toString(36).slice(-5);

const admin = (await login('admin')).token;
const mk = async (u, role, levels, pw2) => ok((await call(admin, 'POST', '/api/users', { username: u, displayName: u, password: pw2, role, ...(levels ? { levels } : {}) })).s === 200, `admin creates ${u}`);
await mk(`wrev.${tag}`, 'Custom', { FillReports: 'Edit' }, 'Reviewer-Web-Pass-2026');
await mk(`wstore.${tag}`, 'Storekeeper', null, 'Store-Web-Pass-2026x');
await mk(`wdocs.${tag}`, 'Custom', { Documents: 'View' }, 'Docs-Web-Pass-2026x');
const frWithOrder = (await call(admin, 'GET', '/api/fill-reports')).j.items.find(r => r.status !== 'Draft');
const frDet = (await call(admin, 'GET', `/api/fill-reports/${frWithOrder.id}`)).j;

const browser = await pw.chromium.launch();
async function session(username, password, mfa = false) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(B + '/login');
  await page.fill('#u', username); await page.fill('#p', password); await page.click('button.pri');
  if (mfa) { await page.waitForSelector('#code'); await page.fill('#code', await nextCode(username)); await page.click('button.pri'); }
  await page.waitForSelector('aside.side nav a', { timeout: 15000, state: 'attached' });
  await page.waitForTimeout(1200);
  return { page, errors };
}
const refusedOnScreen = (page) => page.locator('.err', { hasText: 'ليست لديك صلاحية' }).count();
const nav = async (page) => (await page.locator('aside.side nav a').allTextContents()).map(s => s.trim());

// driver: no dashboard section → starts on a page he can use, never on a refused dashboard
{
  const { page, errors } = await session('driver1', PASS);
  ok(!page.url().endsWith('/') || await page.locator('h1', { hasText: 'لوحة التحكم' }).count() === 0, `driver lands on ${new URL(page.url()).pathname}, not on the dashboard`);
  ok(await refusedOnScreen(page) === 0, 'driver: no «ليست لديك صلاحية» on his start page');
  ok(!(await nav(page)).includes('وثائق المركبات والسائقين'), 'driver: fleet documents not in his menu (server refuses them)');
  ok(errors.length === 0, 'driver: no page errors ' + errors.join(' | '));
}
// reviewer (FillReports: Edit only): starts on «لوحة عملي» (his fill-report items), the order number is not a link to a page he cannot open
{
  const { page, errors } = await session(`wrev.${tag}`, 'Reviewer-Web-Pass-2026');
  ok(new URL(page.url()).pathname === '/' && await page.locator('aside.side nav a.active', { hasText: 'لوحة عملي' }).count() === 1, `reviewer lands on ${new URL(page.url()).pathname} (expected «لوحة عملي» at /)`);
  ok(await refusedOnScreen(page) === 0, 'reviewer: no «ليست لديك صلاحية» on his start page');
  await page.goto(B + `/fill-reports/${frWithOrder.id}`);
  await page.waitForSelector('section.hero', { timeout: 15000 });
  if (frDet.orderNo) ok(await page.locator('section.hero a[href^="/orders/"]').count() === 0 && await page.locator('section.hero', { hasText: frDet.orderNo }).count() === 1,
    `reviewer sees the order number ${frDet.orderNo} as text, not as a link to the order hub (Ops only)`);
  ok(errors.length === 0, 'reviewer: no page errors ' + errors.join(' | '));
}
// storekeeper (Custody: Edit, VehicleFile: View): starts on «لوحة عملي»; fleet documents are open to him on the server → in his menu
{
  const { page, errors } = await session(`wstore.${tag}`, 'Store-Web-Pass-2026x');
  ok(new URL(page.url()).pathname === '/' && await page.locator('aside.side nav a.active', { hasText: 'لوحة عملي' }).count() === 1, `storekeeper lands on ${new URL(page.url()).pathname} (expected «لوحة عملي» at /)`);
  ok((await nav(page)).includes('وثائق المركبات والسائقين'), 'storekeeper: fleet documents in his menu (server allows VehicleFile office accounts)');
  ok(errors.length === 0, 'storekeeper: no page errors ' + errors.join(' | '));
}
// documents viewer without the export permission: no Excel button (the server refuses the export)
{
  const { page, errors } = await session(`wdocs.${tag}`, 'Docs-Web-Pass-2026x');
  await page.goto(B + '/documents'); await page.waitForSelector('h1:has-text("وثائق المركبات والسائقين")', { timeout: 15000 }); await page.waitForTimeout(800);
  ok(await page.locator('button', { hasText: 'تصدير Excel' }).count() === 0, 'documents viewer without Export: no «تصدير Excel» button');
  ok(errors.length === 0, 'documents viewer: no page errors ' + errors.join(' | '));
}
// operations supervisor (Custody: View + VehicleFile: Edit): the server lets him open / close work orders → the form is shown
{
  const { page, errors } = await session('supervisor', PASS, true);
  ok(new URL(page.url()).pathname === '/' && await page.locator('aside.side nav a.active', { hasText: 'لوحة عملي' }).count() === 1 && await page.locator('aside.side nav a', { hasText: 'لوحة التحكم' }).count() === 1, 'supervisor starts on «لوحة عملي»; «لوحة التحكم» stays in his menu');
  await page.goto(B + '/custody?tab=wo'); await page.waitForTimeout(1500);
  ok(await page.locator('h3', { hasText: 'فتح أمر صيانة' }).count() === 1, 'supervisor sees «فتح أمر صيانة» (allowed by the server)');
  ok(await page.locator('button', { hasText: '+ استلام قطعة جديدة' }).count() === 0, 'supervisor does not get stock actions (Custody: View)');
  ok(errors.length === 0, 'supervisor: no page errors ' + errors.join(' | '));
}
await browser.close();
