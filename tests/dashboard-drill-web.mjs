// Browser check (Chromium, KSA time zone) of the dashboard drill-downs: every number is a link that opens the records behind it
// with the same period and filters, each card says «الآن» or «للفترة المختارة», the definitions are on the page, the report's default
// period is in KSA days, and the Excel downloaded from the screen holds every row the screen counts.
// Needs the dashboard served by the API (web build copied to backend/src/FuelUp.Api/wwwroot) and the sample data (Seed__Sample=true …).
//   API=http://127.0.0.1:5103 PERIOD=2026-11 node tests/dashboard-drill-web.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { call, token, nextCode, B, PASS } from './fuauth.mjs';
import { readXlsx, table } from './xlsx-read.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const PERIOD = process.env.PERIOD || '2026-11';
const [Y, M] = PERIOD.split('-').map(Number);
const from = `${PERIOD}-01`, to = `${PERIOD}-${String(new Date(Date.UTC(Y, M, 0)).getUTCDate()).padStart(2, '0')}`;
const n = (t) => Number(String(t).replace(/[^\d.-]/g, ''));

const admin = await token('admin');   // enrols two-step verification for the browser sign-in below
const D = (await call(admin, 'GET', `/api/dashboard/summary?from=${from}&to=${to}`)).j;

const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Riyadh', locale: 'ar-SA', acceptDownloads: true });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(B + '/login');
await page.fill('#u', 'admin'); await page.fill('#p', PASS); await page.click('button.pri');
await page.waitForSelector('#code'); await page.fill('#code', await nextCode('admin')); await page.click('button.pri');
await page.waitForSelector('nav', { timeout: 15000 });

// in-app navigation (no full reload: each reload refreshes the session, and sign-in calls are rate-limited per IP)
const spa = (path) => page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path);
const dash = async () => {
  await spa(`/dashboard?from=${PERIOD}&to=${PERIOD}`);
  try { await page.waitForSelector('[data-card="operations"]', { timeout: 15000 }) }
  catch { ok(false, `dashboard ${PERIOD}: the numbers are not links to their records (no drill-down cards)`); await browser.close(); process.exit(1) }
};
await dash();

// every card: a link, with its scope written on it
const cards = await page.$$eval('[data-card]', els => els.map(e => ({ id: e.dataset.card, scope: e.dataset.scope, href: e.getAttribute('href'), tag: e.querySelector('.scope')?.textContent ?? '' })));
const now = cards.filter(c => c.scope === 'now'), period = cards.filter(c => c.scope === 'period');
ok(cards.length >= 17 && cards.every(c => c.tag), `${cards.length} dashboard cards, each labelled: ${cards.map(c => c.id + '=' + c.tag).join('، ')}`);
ok(now.every(c => c.tag === 'الآن') && period.every(c => c.tag === 'للفترة المختارة'), '«الآن» on current-state cards, «للفترة المختارة» on period cards');
ok(['open', 'awaitingApproval', 'underReview', 'customers', 'vehicles'].every(id => now.some(c => c.id === id)) && ['operations', 'loaded', 'delivered', 'netDifference', 'trucks'].every(id => period.some(c => c.id === id)),
  'open / awaiting / under review / fleet counts are «الآن»; operations, loaded, delivered, difference, trucks are «للفترة المختارة»');
ok(cards.filter(c => c.href).every(c => c.scope !== 'period' || c.href.includes(`from=${from}&to=${to}`)), 'every period link carries the same period');
ok(await page.locator('[data-glossary]').count() === 1 && (await page.locator('[data-glossary]').innerText()).includes('المحمّل مقابل المسلّم')
  && (await page.locator('[data-glossary]').innerText()).includes('قراءة العداد مقابل السند'), 'definitions «المحمّل مقابل المسلّم» and «قراءة العداد مقابل السند» on the dashboard');

// period cards → fill-operations report with the same totals
const summaryOf = async () => {
  await page.waitForSelector('[data-summary] [data-k="count"]');
  await page.waitForLoadState('networkidle');
  return Object.fromEntries(await page.$$eval('[data-summary] [data-k]', els => els.map(e => [e.dataset.k, e.textContent])));
};
for (const [card, key, expected] of [['operations', 'count', D.operations], ['loaded', 'loaded', D.loaded], ['delivered', 'computed', D.delivered], ['netDifference', 'loadDifference', D.netDifference], ['loadedNotDelivered', 'loadedNotDelivered', D.loadedNotDelivered]]) {
  await dash();
  const shown = n(await page.locator(`[data-card="${card}"] [data-value]`).innerText());
  await page.click(`[data-card="${card}"]`);
  const s = await summaryOf();
  ok(shown === expected && n(s[key]) === expected && await page.inputValue('#from') === from && await page.inputValue('#to') === to,
    `card «${card}» ${shown} → report ${key} ${s[key]} for ${from} … ${to}`);
}

// current-state cards → trips list with the same count
for (const [card, expected] of [['open', D.open], ['awaitingApproval', D.awaitingApproval], ['underReview', D.underReview]]) {
  await dash();
  await page.click(`[data-card="${card}"]`);
  await page.waitForSelector('[data-filters] [data-total]');
  const total = n(await page.getAttribute('[data-filters] [data-total]', 'data-total'));
  ok(total === expected, `card «${card}» ${expected} → trips list ${total} (${await page.locator('[data-filters] .chip').allInnerTexts()})`);
}

// top lists, station links, status legend, 12-month links
await dash();
const cust = D.byCustomer[0], drv = D.byDriver[0], st = D.byStation[0];
for (const [sel, key, p, what] of [[`[data-card="byCustomer"] a.tl-row >> nth=0`, 'computed', cust, 'top customer'], [`[data-card="byDriver"] a.tl-row >> nth=0`, 'loaded', drv, 'top driver'],
  [`[data-card="byStation"] .chart-links a >> nth=0`, 'loaded', st, 'station']]) {
  await dash();
  await page.click(sel);
  const s = await summaryOf();
  ok(n(s[key]) === p.value && page.url().includes(p.id), `${what} «${p.label}» ${p.value} L → report ${key} ${s[key]} (filtered by id)`);
}
await dash();
const stx = D.byStatus[0];
await page.click(`[data-card="byStatus"] .legend a >> nth=0`);
await page.waitForSelector('[data-filters] [data-total]');
await page.waitForLoadState('networkidle');
ok(n(await page.getAttribute('[data-filters] [data-total]', 'data-total')) === stx.value && page.url().includes('dateBy=created'),
  `status «${stx.label}» ${stx.value} trips → trips list created in the period: ${await page.getAttribute('[data-filters] [data-total]', 'data-total')}`);
await dash();
await page.click(`[data-card="monthly"] a[data-month="${PERIOD}"]`);
ok(n((await summaryOf()).loaded) === D.loaded, `12-month chart ${PERIOD} → report loaded ${D.loaded}`);

// Excel downloaded from the screen = the rows the screen counts, with the definitions sheet
const shownCount = n((await summaryOf()).count);
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button.rx')]);
const wb = readXlsx(readFileSync(await dl.path()));
const T = table(wb, 'العمليات');
ok(T.rows.length === shownCount && wb.sheets.includes('تعريفات'), `Excel from the screen: ${T.rows.length} rows = ${shownCount} on screen; sheets ${wb.sheets.join('، ')}`);

// the period may also come as full KSA days in the address (not only yyyy-mm)
await spa(`/dashboard?from=${from}&to=${to}`);
await page.waitForSelector('[data-card="operations"]');
await page.waitForLoadState('networkidle');
ok((await page.getAttribute('[data-card="operations"]', 'href'))?.includes(`from=${from}&to=${to}`) && n(await page.locator('[data-card="operations"] [data-value]').innerText()) === D.operations,
  `dashboard /dashboard?from=${from}&to=${to}: same period and ${D.operations} operations (full dates are not replaced by the current month)`);
const half = `${PERIOD}-15`;
await spa(`/dashboard?from=${from}&to=${half}`);
await page.waitForFunction(h => document.querySelector('[data-card="operations"]')?.getAttribute('href')?.includes('to=' + h), half, { timeout: 10000 }).catch(() => {});
const Dh = (await call(admin, 'GET', `/api/dashboard/summary?from=${from}&to=${half}`)).j;
await page.waitForLoadState('networkidle');
ok(n(await page.locator('[data-card="operations"] [data-value]').innerText()) === Dh.operations, `dashboard /dashboard?from=${from}&to=${half}: ${Dh.operations} operations of the half month`);
await spa('/dashboard?from=2026-13&to=garbage');
await page.waitForSelector('.err[role=alert]', { timeout: 5000 }).catch(() => {});
ok(await page.locator('.err[role=alert]').count() === 1, 'an invalid period in the address is reported, not silently replaced');

// report default period: KSA month (not the UTC date of the browser's local midnight)
await spa('/fill-report');
await page.waitForSelector('#from');
await page.waitForFunction(() => document.querySelector('#from')?.value?.endsWith('-01'), null, { timeout: 5000 }).catch(() => {});
const ksaToday = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
ok(await page.inputValue('#from') === ksaToday.slice(0, 8) + '01' && await page.inputValue('#to') === ksaToday,
  `report default period in KSA days: ${await page.inputValue('#from')} … ${await page.inputValue('#to')}`);
ok((await page.locator('th[title]').count()) >= 2, 'difference columns carry their definition as a tooltip');

ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
await browser.close();
