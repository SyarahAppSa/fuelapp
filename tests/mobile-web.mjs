// Browser check (Chromium, phone 390×844) of the dashboard on a narrow screen: the side menu opens as a drawer from the header
// button (aria-expanded, closes on navigation / backdrop / Escape) and the wide pages do not scroll sideways
// (documentElement.scrollWidth ≤ 390 on /dispatch, /orders, /trips). Needs the web build served by the API (web/dist copied to
// backend/src/FuelUp.Api/wwwroot):  API=http://127.0.0.1:5201 node tests/mobile-web.mjs
import { clickNav } from './nav.mjs';
import { createRequire } from 'node:module';
import { token, nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) pass++; else { fail++; process.exitCode = 1 } };
const W = 390;

await token('admin');   // enrols two-step verification for the browser sign-in below
const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'Asia/Riyadh', locale: 'ar-SA' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(B + '/login');
await page.fill('#u', 'admin'); await page.fill('#p', PASS); await page.click('button.pri');
await page.waitForSelector('#code'); await page.fill('#code', await nextCode('admin')); await page.click('button.pri');
await page.waitForSelector('.menu-btn', { timeout: 15000 });

const btn = page.locator('.menu-btn');
const expanded = () => btn.getAttribute('aria-expanded');
const navVisible = () => page.locator('#side-menu nav a').first().isVisible();
ok(await btn.isVisible() && await expanded() === 'false' && !(await navVisible()), 'phone: menu button in the header, menu closed (aria-expanded=false)');

await btn.click();
await page.waitForTimeout(300);
ok(await expanded() === 'true' && await navVisible() && await page.locator('.side-backdrop').isVisible(), 'menu button opens the side menu as a drawer over a backdrop (aria-expanded=true)');
const box = await page.locator('#side-menu').boundingBox();
ok(box && Math.round(box.x + box.width) === W && box.width < W, `drawer slides in from the right (RTL): x ${box?.x} width ${box?.width}`);

await clickNav(page, '#side-menu nav a[href="/trips"]');
await page.waitForURL(/\/trips/);
await page.waitForTimeout(300);
ok(new URL(page.url()).pathname === '/trips' && await expanded() === 'false' && !(await navVisible()), 'a link in the drawer navigates to /trips and closes the drawer');

await btn.click(); await page.waitForTimeout(300);
await page.keyboard.press('Escape'); await page.waitForTimeout(300);
ok(await expanded() === 'false' && !(await navVisible()), 'Escape closes the drawer');
await btn.click(); await page.waitForTimeout(300);
await page.mouse.click(30, 600); await page.waitForTimeout(300);
ok(await expanded() === 'false' && !(await navVisible()), 'a tap on the backdrop closes the drawer');

for (const path of ['/dispatch', '/orders', '/trips', '/']) {
  await page.goto(B + path);
  await page.waitForSelector('h1', { timeout: 15000 });
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  const wide = sw > W ? await page.evaluate((w) => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().left < -1 || e.getBoundingClientRect().right > w + 1)
    .filter(e => !e.closest('.tblw') && !e.closest('#side-menu')).slice(0, 5).map(e => `${e.tagName.toLowerCase()}.${e.className}`).join(' '), W) : '';
  ok(sw <= W, `${path}: page width ${sw} ≤ ${W} (no sideways scroll)${wide ? ' — too wide: ' + wide : ''}`);
}

// dispatch with an order and a truck picked (the assignment form and the readiness check open under the tables)
await page.goto(B + '/dispatch');
await page.waitForSelector('h1'); await page.waitForLoadState('networkidle');
const firstOrder = page.locator('.dispatch tr.click').first();
if (await firstOrder.count()) {
  await firstOrder.click();
  const truck = page.locator('.dispatch tr.click', { hasText: 'لتر' }).first();
  if (await truck.count()) await truck.click();
  await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  ok(sw <= W, `/dispatch with an order and a truck picked: page width ${sw} ≤ ${W}`);
}

ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
await browser.close();
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
