// «النواقص التشغيلية» in the browser (Chromium), on the data tests/ops-gaps.mjs leaves behind (run it first, same database and MFA store):
//  • every trip number in «الرحلات» opens the trip page /trips/{id}; the drawer has «فتح صفحة الرحلة»;
//  • the trip page: timeline, gates with waiting minutes and the time source, stops (tank / direct to equipment) with the recipient's signature
//    or code, waiting charges, links (order, invoice, carrier bill), profit; the staged trip shows both stages and the confirmed hand-over;
//  • the contract form has the waiting tariff; «الانتظار عند البوابات» groups by customer / site / carrier and downloads Excel;
//  • portal: carrier B sees its stage in «رحلاتي» and the hand-over in «التسليم بين المراحل»; the contractor sees the recipient, the equipment
//    fueled and the signature in «التوريدات»;
//  • no console errors, no horizontal scroll at 390 px, light and dark screenshots.
//   API=http://127.0.0.1:5740 node tests/ops-gaps.mjs && API=http://127.0.0.1:5740 node tests/ops-gaps-web.mjs
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }

let pass = 0, fail = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) pass++; else { fail++; process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 500)); } };
const st = JSON.parse(readFileSync(process.env.OPS_GAPS_STATE || new URL('./.ops-gaps.json', import.meta.url).pathname, 'utf8'));
const SHOTS = process.env.SHOTS || '/tmp/claude-0/s/926516560513/scratchpad/ops-gaps-ui';
mkdirSync(SHOTS, { recursive: true });
const isXlsx = (f) => { const b = readFileSync(f); return b.length > 1000 && b[0] === 0x50 && b[1] === 0x4b; };

const browser = await pw.chromium.launch();
async function session(username, password, { dark = false, viewport = { width: 1440, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, colorScheme: dark ? 'dark' : 'light' });
  if (dark) await ctx.addInitScript(() => { try { localStorage.setItem('fuelup:theme', 'dark') } catch { } });   // the app's own theme choice (light by default)
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {   // a throttled sign-in (429 from /api/auth, retried above) is not a page error
    if (m.type() === 'error' && !/status of 40[34]/.test(m.text()) && !(/status of 429/.test(m.text()) && /\/api\/auth\//.test(m.location()?.url ?? ''))) errors.push(m.text() + ' ' + (m.location()?.url ?? ''));
  });
  await page.goto(B + '/login');
  // the sign-in endpoint is rate limited per address: wait and try again rather than fail
  for (let i = 0; ; i++) {
    await page.fill('#u', username); await page.fill('#p', password); await page.click('button.pri');
    if (await page.waitForSelector('#code', { timeout: 8000 }).then(() => true).catch(() => false)) break;
    if (i > 8) throw new Error(`sign-in of ${username} failed`);
    await page.waitForTimeout(10000); await page.goto(B + '/login');
  }
  await page.fill('#code', await nextCode(username)); await page.click('button.pri');
  for (let i = 0; i < 6 && !(await page.waitForSelector('aside.side nav, .pt-nav', { state: 'attached', timeout: 6000 }).then(() => true).catch(() => false)); i++) {
    if (!(await page.locator('body').textContent()).includes('طلبات كثيرة')) break;
    await page.waitForTimeout(20000); await page.fill('#code', await nextCode(username)); await page.click('button.pri');   // throttled: wait and send a fresh code
  }
  try { await page.waitForSelector('aside.side nav, .pt-nav', { state: 'attached', timeout: 20000 }) }
  catch (e) { await page.screenshot({ path: `${SHOTS}/login-${username}.png` }); console.log((await page.locator('body').textContent()).slice(0, 400)); throw e }
  return { ctx, page, errors };
}
const shot = (p, name) => p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
async function wide(p, label) {
  const w = await p.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 390, `${label}: no horizontal scroll at 390 px (page width ${w})`);
}
// every page load re-reads the session and the menus; the API's per-user request budget can run out on a fast run → wait and load again
const go = async (p, path, sel) => {
  for (let i = 0; ; i++) {
    // in-app navigation (as a click on a link) once the app is open; a full load only the first time or on a retry
    if (i === 0 && p.url().startsWith(B) && !p.url().includes('/login')) await p.evaluate(u => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate')) }, path);
    else await p.goto(B + path);
    if (await p.waitForSelector(sel, { timeout: 20000 }).then(() => true).catch(() => false)) break;
    if (i >= 2) throw new Error(`${path}: ${sel} not shown`);
    await p.waitForTimeout(30000);
  }
  await p.waitForLoadState('networkidle');
};

// ════ 1. office: trips list → trip page ═══════════════════════════════════════════════════════════════════════════════
const A = await session('admin', PASS);
let p = A.page;
await go(p, '/trips', '[data-trip-link]');
const link = p.locator(`a[data-trip-link]:has-text("${st.T.no}")`);
if (await link.count() === 0) { await p.fill('input[type=search]', st.T.no).catch(() => { }); await p.waitForTimeout(800); }
ok(await link.count() > 0, `«الرحلات»: trip number ${st.T.no} is a link`);
await link.first().click();
await p.waitForSelector('[data-trip-no]');
ok(new URL(p.url()).pathname === `/trips/${st.T.id}`, `the link opens /trips/${st.T.id}`);
await p.waitForSelector('[data-timeline]'); await p.waitForLoadState('networkidle');
ok((await p.locator('[data-trip-no]').textContent()).includes(st.T.no), 'trip page header shows the trip number');
ok(await p.locator('[data-timeline] [data-ev]').count() >= 10, `timeline: ${await p.locator('[data-timeline] [data-ev]').count()} events`);
const gates = p.locator('[data-gates] [data-gate]');
ok(await gates.count() === 3, `gates: ${await gates.count()} (loading and two stops)`);
ok(await p.locator('[data-gates] [data-minutes="120"]').count() >= 1 && await p.locator('[data-gates] [data-source]').count() > 0, 'loading gate waited 120 min, with the time source shown');
ok(await p.waitForSelector('[data-stop="1"][data-target=tank] [data-recipient=Signature] img', { timeout: 8000 }).then(() => true).catch(() => false), 'stop 1: tank, recipient signature image');
ok(await p.locator('[data-stop="2"][data-target=equipment] [data-recipient=Code]').count() === 1 && (await p.locator('[data-stop="2"]').textContent()).includes(st.equipment), `stop 2: direct to «${st.equipment}», confirmed by code`);
ok(await p.locator('[data-charges] [data-charge]').count() >= 1, 'waiting charges listed');
const links = await p.locator('[data-links]').textContent();
ok(await p.locator('[data-links] [data-link]').count() >= 1 && links.includes('طلب العميل'), 'links: the order (and the documents issued for it)');
ok(await p.locator('[data-profit]').count() === 1, 'profit panel for the admin');
await shot(p, 'trip-page-light');

await go(p, `/trips/${st.S.id}`, '[data-stages]');
ok(await p.locator('[data-stages] [data-stage]').count() === 2, 'staged trip: two stages');
ok(await p.locator('[data-stages] [data-handover=Confirmed]').count() === 1, 'the hand-over between carriers is shown confirmed');
await shot(p, 'trip-staged-light');

// drawer → page
await go(p, '/trips', '[data-trip-link]');
await p.locator(`tr[data-id="${st.T.id}"] td`).nth(3).click();   // the status cell (0 = «تحديد» checkbox, 1 = trip no link, 2 = order link)
ok(await p.waitForSelector('[data-open-page]', { timeout: 8000 }).then(() => true).catch(() => false), 'the trip drawer offers «فتح صفحة الرحلة»');

// contract waiting tariff
await go(p, '/contracts', '[data-wait-tariff]');
ok(await p.locator('[data-wait-tariff] input[name=waitFreeMinutes]').count() === 1 && await p.locator('[data-wait-tariff] input[name=waitRatePerHour]').count() === 1
  && await p.locator('[data-wait-tariff] input[name=waitCarrierRatePerHour]').count() === 1, 'contract form: free minutes, rate per hour, carrier rate per hour');

// waiting report
await go(p, '/reports/waiting', '[data-list=waiting]');
await p.waitForSelector(`[data-rows] tr[data-trip="${st.T.no}"]`, { timeout: 15000 }).catch(() => { });
ok(await p.locator(`[data-rows] tr[data-trip="${st.T.no}"]`).count() === 3, `«الانتظار عند البوابات»: 3 gates of ${st.T.no}`);
ok(await p.locator(`tr[data-group-row="${st.site.name}"]`).count() === 1, `grouped by customer: «${st.site.name}»`);
await p.click('[data-group=carrier]'); await p.waitForTimeout(300);
ok(new URL(p.url()).searchParams.get('by') === 'carrier' && await p.locator('tr[data-group-row]').count() >= 1, 'grouping by carrier');
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-export]')]);
const f = `${SHOTS}/waiting.xlsx`; await dl.saveAs(f);
ok(isXlsx(f), `Excel downloaded (${dl.suggestedFilename()}, ${statSync(f).size} bytes)`);
await shot(p, 'waiting-report-light');
ok(A.errors.length === 0, `no console errors in the office pages${A.errors.length ? ': ' + A.errors.join(' | ') : ''}`);

// dark + 390 px (same session: the sign-in endpoints are rate limited)
const D = A;
await p.evaluate(() => localStorage.setItem('fuelup:theme', 'dark')); await p.setViewportSize({ width: 390, height: 844 }); await p.reload();
for (const [path, sel, name] of [[`/trips/${st.T.id}`, '[data-timeline]', 'trip-page'], [`/trips/${st.S.id}`, '[data-stages]', 'trip-staged'], ['/reports/waiting', '[data-list=waiting]', 'waiting-report']]) {
  await go(p, path, sel); await p.waitForTimeout(400); await wide(p, name); await shot(p, `${name}-390-dark`);
}
const darkBg = async () => p.evaluate(() => { const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number); return document.documentElement.dataset.theme === 'dark' && r + g + b < 200 });
ok(await darkBg(), 'dark mode applied (data-theme=dark, dark page background)');
ok(D.errors.length === 0, `no console errors at 390 px / dark${D.errors.length ? ': ' + D.errors.join(' | ') : ''}`);
await D.ctx.close();

// ════ 2. portal: carrier B and the contractor ══════════════════════════════════════════════════════════════════════
const C = await session(st.carrierB, st.password);
p = C.page;
ok((await p.locator('.pt-nav a').allTextContents()).map(x => x.trim()).includes('التسليم بين المراحل'), 'carrier nav has «التسليم بين المراحل»');
await go(p, '/portal/trips', '[data-list]'); await p.waitForTimeout(500);
const sRow = p.locator(`tr[data-trip="${st.S.no}"]`);
ok(await sRow.count() === 1 && await sRow.locator('[data-stage]').count() === 1, `«رحلاتي»: ${st.S.no} shown once, as carrier B's stage`);
await go(p, '/portal/handovers', '[data-list=carrier-handovers]'); await p.waitForTimeout(500);
ok(await p.locator('tr[data-ack-state=Confirmed]').count() >= 1, '«التسليم بين المراحل»: the hand-over it confirmed');
await shot(p, 'portal-handovers-light');
await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300); await wide(p, 'carrier «التسليم بين المراحل»');
ok(C.errors.length === 0, `no console errors on the carrier pages${C.errors.length ? ': ' + C.errors.join(' | ') : ''}`);
await C.ctx.close();

const K = await session(st.contractor, st.password, { dark: true });
p = K.page;
await go(p, '/portal/deliveries', '[data-list=deliveries]'); await p.waitForTimeout(500);
const kRow = p.locator(`tr[data-trip="${st.T.no}"]`);
ok(await kRow.count() === 1 && (await kRow.textContent()).includes(st.equipment) && await kRow.locator('[data-recipient]').count() === 2, `«التوريدات»: ${st.T.no} with the equipment fueled and two recipients`);
await kRow.locator('[data-signature]').first().click();
ok(await p.waitForSelector('img.pt-sig', { timeout: 8000 }).then(() => true).catch(() => false), 'the recipient signature opens');
ok(await darkBg(), 'contractor portal in dark mode');
await shot(p, 'portal-deliveries-dark');
await p.keyboard.press('Escape');
await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300); await wide(p, 'contractor «التوريدات»');
await shot(p, 'portal-deliveries-390-dark');
ok(K.errors.length === 0, `no console errors on the contractor pages${K.errors.length ? ': ' + K.errors.join(' | ') : ''}`);
await K.ctx.close();

await browser.close();
console.log(`\n${pass} passed, ${fail} failed  (screenshots: ${SHOTS})`);
