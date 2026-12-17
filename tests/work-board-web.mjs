// Browser check (Chromium, KSA time zone, RTL) of «لوحة عملي» at 1440 px and 390 px (deviceScaleFactor 2), with the owner's three examples
// (Seed__WorkBoardScenario=true on a fresh database, see tests/work-board.mjs):
//   operations: sees the order missing «أمر الشراء» and the truck with the expired insurance → attaches the PO from the board (inline upload)
//               → the order moves to «جاهز للإسناد»; renews the insurance from the record link → the truck leaves the list and is ready
//   storekeeper: follows the custody hand-over (no accept button) → the driver accepts in «عهدتي» → the follow-up closes, the bell says so
//   admin: Ctrl/⌘+K search with Arabic letter forms and Arabic-Indic digits; the bell shows the hand-off; the analytics dashboard stays reachable
// Needs the web build served by the API (web/dist copied to backend/src/FuelUp.Api/wwwroot). Screenshots go to SHOTS.
//   API=http://127.0.0.1:5501 WB_ADMIN=… WB_OPS=… WB_STORE=… WB_DRIVER=… SHOTS=/tmp/workboard node tests/work-board-web.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { login, nextCode, secretOf, B } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const SHOTS = process.env.SHOTS || '/tmp/workboard'; mkdirSync(SHOTS, { recursive: true });
const acct = (v, d) => { const [u, ...p] = (process.env[v] || d).split(':'); return { u, p: p.join(':') } };
const A = acct('WB_ADMIN', 'wb.admin:Admin-Demo-Pass-26'), O = acct('WB_OPS', 'wb.ops:Ops-Demo-Pass-2026'),
  S = acct('WB_STORE', 'wb.store:Store-Demo-Pass-26'), D = acct('WB_DRIVER', 'fuelup_driver_demo:Driver-Demo-Pass-26');
// enrol two-step verification over the API first where the role needs it (the browser then types the next code)
for (const x of [A, O, S, D]) ok(!!(await login(x.u, x.p)).token, `${x.u} signs in`);

const browser = await pw.chromium.launch();
const errors = [];
async function session(x, width) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, deviceScaleFactor: 2, timezoneId: 'Asia/Riyadh', locale: 'ar-SA', isMobile: width < 500, hasTouch: width < 500 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${x.u}@${width}: ${e.message}`));
  await page.goto(B + '/login');
  await page.fill('#u', x.u); await page.fill('#p', x.p); await page.click('button.pri');
  if (secretOf(x.u)) { await page.waitForSelector('#code'); await page.fill('#code', await nextCode(x.u)); await page.click('button.pri'); }
  await page.waitForSelector('aside.side nav a', { timeout: 20000, state: 'attached' });
  return { page, ctx };
}
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const spa = (page, path) => page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path);
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const board = async (page) => { await page.waitForSelector('[data-headline]', { timeout: 15000 }); await page.waitForTimeout(400); };
const item = (page, kind, text) => page.locator(`[data-kind="${kind}"]`, text ? { hasText: text } : undefined);

// ── operations, desktop: landing page, the two examples, inline upload ──────────────────────────────────────────────
{
  const { page, ctx } = await session(O, 1440);
  await board(page);
  ok(new URL(page.url()).pathname === '/' && await page.locator('aside.side nav a.active', { hasText: 'لوحة عملي' }).count() === 1, 'operations lands on «لوحة عملي»');
  const dates = await page.locator('.wb-dates').innerText();
  ok(/20\d\d/.test(dates) && /14\d\d/.test(dates) && dates.includes('هـ'), `greeting with Gregorian and Hijri (Umm al-Qura) dates: «${dates.replace(/\s+/g, ' ')}»`);
  ok((await page.locator('[data-headline]').innerText()).includes('2'), `headline: «${(await page.locator('[data-headline]').innerText()).replace(/\s+/g, ' ')}»`);
  ok(await item(page, 'order-doc-missing').count() === 1 && await item(page, 'truck-not-ready', 'INS-WB-2027').count() === 1, 'inbox: order missing «أمر الشراء» + truck with expired insurance INS-WB-2027');
  ok(await page.locator('.wb-ready [data-fleet="ع م ل 2027"] .blocks li', { hasText: 'INS-WB-2027' }).count() === 1, 'readiness list: ع م ل 2027 blocked, naming the document and who fixes it');
  await shot(page, '1-ops-1440-before');
  // drill-down tile
  await page.click('[data-tile="truck-not-ready"]'); await page.waitForTimeout(400);
  // only that kind remains (one truck in the work-board scenario; the ops-cycle scenario, when loaded too, adds its out-of-service demo truck)
  const shown = await page.locator('[data-kind]').count();
  ok(shown >= 1 && shown === await page.locator('[data-kind="truck-not-ready"]').count() && new URL(page.url()).searchParams.get('kind') === 'truck-not-ready', `count tile filters the inbox (?kind=truck-not-ready: ${shown})`);
  await page.click('[data-tile="truck-not-ready"]');
  // open the order from the board: hub shows the flag, the documents panel and the next actor
  const orderNo = await item(page, 'order-doc-missing').getAttribute('data-record');
  await item(page, 'order-doc-missing').locator('a.wi-title').click();
  await page.waitForSelector('[data-doc-missing]', { timeout: 10000 });
  ok((await page.locator('[data-next-actor]').innerText()).includes('مسؤول الطلبات'), `order hub ${orderNo}: «ناقص مستند» + next actor «${(await page.locator('[data-next-actor]').innerText()).replace(/\s+/g, ' ')}»`);
  await shot(page, '2-ops-1440-order-hub-missing-po');
  await spa(page, '/'); await board(page);
  // attach the purchase order right from the board
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), item(page, 'order-doc-missing').locator('[data-action="upload"]').click()]);
  await chooser.setFiles({ name: 'po.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') });
  await page.waitForSelector(`[data-kind="order-dispatch"][data-record="${orderNo}"]`, { timeout: 15000 });
  ok(await item(page, 'order-doc-missing').count() === 0, `after the upload ${orderNo} left «ناقص مستند» and moved to «جاهز للإسناد» (dispatcher)`);
  ok((await item(page, 'order-dispatch', orderNo).innerText()).includes('مسؤول التوزيع'), 'the new item is owned by the dispatcher');
  await shot(page, '3-ops-1440-after-po');
  // the truck: open the document from the item and renew it
  await item(page, 'truck-not-ready', 'INS-WB-2027').locator('a', { hasText: 'تجديد الوثيقة' }).click();
  await page.waitForSelector('button:has-text("تجديد الوثيقة")', { timeout: 10000 });
  await page.click('button:has-text("تجديد الوثيقة")');
  const form = page.locator('form.filter');
  const exp = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10);
  for (const [n, v] of [['number', 'INS-WB-2028'], ['issuer', 'شركة التأمين (تجريبي)'], ['issueDate', new Date().toISOString().slice(0, 10)], ['expiry', exp], ['note', 'تجديد من لوحة العمل']])
    if (await form.locator(`input[name="${n}"]`).count()) await form.locator(`input[name="${n}"]`).fill(v);
  if (await form.locator('input[type="file"][required]').count()) await form.locator('input[type="file"]').setInputFiles({ name: 'ins.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await form.locator('button.pri').click();
  await page.waitForSelector('.okmsg', { timeout: 10000 });
  await spa(page, '/'); await board(page);
  await page.waitForTimeout(800);
  ok(await item(page, 'truck-not-ready', 'ع م ل 2027').count() === 0 && await page.locator('.wb-ready [data-fleet="ع م ل 2027"]').count() === 0, 'after the renewal ع م ل 2027 left the inbox and the «not ready» list');
  await page.uncheck('.wb-ready input[type="checkbox"]');
  ok((await page.locator('.wb-ready [data-fleet="ع م ل 2027"]').innerText()).includes('جاهز للإسناد'), 'readiness list: ع م ل 2027 «جاهز للإسناد»');
  await shot(page, '4-ops-1440-after-renewal');
  await ctx.close();
}

// ── storekeeper, phone: follows the hand-over; driver accepts in «عهدتي» ─────────────────────────────────────────
{
  const { page, ctx } = await session(S, 390);
  await board(page);
  const f = item(page, 'custody-accept');
  ok(await page.locator('.seg button.on', { hasText: 'الكل' }).count() === 1, 'nothing to act on → the board opens on «الكل» so the follow-ups show');
  await page.click('.seg button:has-text("أتابعه")');
  await page.waitForSelector('[data-kind="custody-accept"]', { timeout: 5000 });
  ok(await f.count() === 1 && (await f.innerText()).includes('بانتظار قبول الموظف') && await f.locator('[data-action="accept"]').count() === 0, 'storekeeper: the hand-over is a follow-up «بانتظار قبول الموظف…», with no accept button');
  ok(await fits(page), 'storekeeper @390: no horizontal scroll');
  await shot(page, '5-store-390-before');

  const drv = await session(D, 390);
  await drv.page.waitForTimeout(800);
  ok(new URL(drv.page.url()).pathname !== '/', `driver keeps his own start page (${new URL(drv.page.url()).pathname})`);
  await spa(drv.page, '/my-custody');
  await drv.page.waitForSelector('button:has-text("استلمت")', { timeout: 10000 });
  await shot(drv.page, '6-driver-390-my-custody-before');
  await drv.page.click('button:has-text("استلمت")');
  await drv.page.waitForSelector('.okmsg', { timeout: 10000 });
  ok(await drv.page.locator('button:has-text("استلمت")').count() === 0, 'driver accepts the custody in «عهدتي» (web; the driver app has no custody screen)');
  await shot(drv.page, '7-driver-390-my-custody-after');
  await drv.ctx.close();

  await page.reload(); await board(page);
  await page.click('.seg button:has-text("الكل")');
  ok(await item(page, 'custody-accept').count() === 0, 'storekeeper: the follow-up closed after the acceptance');
  await page.click('button.bell'); await page.waitForTimeout(300);
  ok(await page.locator('.bell-item', { hasText: 'قبل' }).count() >= 1, `storekeeper bell: «${(await page.locator('.bell-item', { hasText: 'قبل' }).first().innerText().catch(() => '')).split('\n')[0]}»`);
  await shot(page, '8-store-390-after');
  await ctx.close();
}

// ── admin: search, bell, dashboard; and the phone layout ─────────────────────────────────────────────────────────
for (const width of [1440, 390]) {
  const { page, ctx } = await session(A, width);
  await board(page);
  ok(await fits(page), `admin @${width}: no horizontal scroll on «لوحة عملي»`);
  await shot(page, `9-admin-${width}-board`);
  await page.keyboard.press('Control+k');
  await page.waitForSelector('.pal input', { timeout: 5000 });
  await page.fill('.pal input', 'ع م ل ٢٠٢٧');
  await page.waitForSelector('.pal [data-group="vehicle"] .pal-hit', { timeout: 10000 });
  ok((await page.locator('.pal [data-group="vehicle"]').innerText()).includes('ع م ل 2027'), `Ctrl+K «ع م ل ٢٠٢٧» (Arabic-Indic digits) finds the truck @${width}`);
  await page.fill('.pal input', 'اطار');
  await page.waitForSelector('.pal [data-group="part"] .pal-hit', { timeout: 10000 });
  ok((await page.locator('.pal [data-group="part"]').innerText()).includes('P-000001'), '«اطار» (without hamza) finds the tyre «إطار»');
  await page.fill('.pal input', 'عميل تجريبى');
  await page.waitForSelector('.pal [data-group="order"] .pal-hit', { timeout: 10000 });
  await shot(page, `10-admin-${width}-palette`);
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/orders\//, { timeout: 10000 });
  ok(true, `Enter opens the first hit (${new URL(page.url()).pathname})`);
  if (width === 1440) {
    await page.click('button.bell'); await page.waitForTimeout(300);
    ok(await page.locator('.bell-item', { hasText: 'جاهزة للإسناد' }).count() >= 1, 'admin (dispatcher) bell: the renewed truck is ready');
    ok(await page.locator('.bell-item', { hasText: 'جاهز للإسناد' }).count() >= 1, 'admin (dispatcher) bell: the order is ready for dispatch');
    await page.keyboard.press('Escape');
    await spa(page, '/dashboard'); await page.waitForSelector('h1:has-text("لوحة التحكم")', { timeout: 10000 });
    ok(true, 'the analytics dashboard stays reachable at /dashboard («لوحة التحكم» in the menu)');
    await spa(page, '/?from=2026-11&to=2026-11'); await page.waitForTimeout(500);
    ok(new URL(page.url()).pathname === '/dashboard' && new URL(page.url()).search.includes('from=2026-11'), 'old dashboard links (/?from=…) open the dashboard');
  }
  await ctx.close();
}
ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
await browser.close();
console.log('screenshots: ' + SHOTS);
