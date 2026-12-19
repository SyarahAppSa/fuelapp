// «نواقص المواقع» in the browser (Chromium): the four site gaps on their pages.
//  • استيراد الطلبات: upload an Excel file, the review screen marks each row (OK / warning / error), the user picks the site of an unmatched row
//    and leaves out a bad row, confirms, sees the created orders; reloading shows the batch confirmed (no second confirm);
//  • القابلة للإرجاع: the overdue list, the batch drawer (QR, movements), a return recorded from the drawer, the site page section, QR labels;
//  • سجل المعدات: add an entry from the page, its page (QR, usage, transfers), the tank-issue picker offers it on the site page;
//  • وحدات النظام: switching a module off hides its menu item and its page says «غير مفعّلة»; on again restores it;
//  • the contractor portal page «القابلة للإرجاع» (its site only).
// Every page: no console errors, no horizontal scroll at 390 px, light and dark screenshots.
// Run on a fresh database with the demo seed and the web build served by the API (web/dist copied to backend/src/FuelUp.Api/wwwroot):
//   API=http://127.0.0.1:5760 SHOTS=/tmp/site-gaps-ui node tests/site-gaps-web.mjs
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { call as rawCall, token, login, nextCode, authPace, B, PASS } from './fuauth.mjs';
import { writeXlsx } from './xlsx-write.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }

let pass = 0, fail = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) pass++; else { fail++; process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 500)); } };
async function call(...a) { for (let i = 0; ; i++) { const r = await rawCall(...a); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const P = (t, p, b) => call(t, 'POST', p, b ?? {}), G = (t, p) => call(t, 'GET', p), PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const tag = Date.now().toString(36).slice(-5);
const ksaDay = (o = 0) => new Date(Date.now() + 3 * 3600e3 + o * 86400e3).toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400e3).toISOString();
const SHOTS = process.env.SHOTS || '/tmp/claude-0/s/926516560513/scratchpad/site-gaps-ui';
mkdirSync(SHOTS, { recursive: true });

// ════ data through the API ═══════════════════════════════════════════════════════════════════════════════════════
const admin = await token('admin');
ok(!!admin, 'admin signs in');
const customers = (await G(admin, '/api/master/customers')).j;
const C1 = customers.find(c => c.name === 'مقاولات الجبيل'), C2 = customers.find(c => c.name === 'مصنع الدمام');
const code1 = `JW${tag}`.toUpperCase();
ok((await PUT(admin, `/api/master/customers/${C1.id}/code`, { code: code1, reason: 'رمز ملفات العميل' })).s === 200, `site code «${code1}» set for «${C1.name}»`);
const rb = await P(admin, '/api/returnables/batches', { customerId: C1.id, kind: 'Ibc', qty: 4, description: `حاويات ${tag}`, at: daysAgo(12), dueBack: ksaDay(-3), unitValue: 400, lateFeePerDay: 3 });
const RB = rb.j.batch;
ok(rb.s === 200 && RB.state === 'overdue', `overdue IBC batch ${RB?.code} at «${C1.name}»`, rb.j);
await P(admin, '/api/returnables/batches', { customerId: C2.id, kind: 'Pallet', qty: 20, dueBack: ksaDay(10) });
const eq = await P(admin, '/api/equipment', { code: `GW-${tag}`.toUpperCase(), name: `مولد الويب ${tag}`, type: 'مولد', customerId: C1.id, meterType: 'Hours', operator: 'ناصر' });
ok(eq.s === 200, 'equipment registered through the API', eq.j);
// a contractor bound to C1 (enrolled now, so the browser signs in with the next code)
const cu = `kweb.${tag}`, cpw = `Contractor-Web-${tag}-26`;
ok((await P(admin, '/api/users', { username: cu, displayName: 'مقاول الويب', password: cpw, role: 'Contractor', siteIds: [C1.id] })).s === 200, 'contractor account for the portal');
await login(cu, cpw);

// ════ browser ════════════════════════════════════════════════════════════════════════════════════════════════════
const browser = await pw.chromium.launch();
async function open(viewport = { width: 1440, height: 900 }, colorScheme = 'light') {
  const ctx = await browser.newContext({ viewport, colorScheme, acceptDownloads: true });
  if (colorScheme === 'dark') await ctx.addInitScript(() => { try { localStorage.setItem('fuelup:theme', 'dark') } catch { /* */ } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/status of 40[34]/.test(m.text())) errors.push(m.text()); });
  return { ctx, page, errors };
}
async function signIn(s, user, pwd) {
  await authPace(); await authPace();   // the browser's sign-in and code calls count against the per-minute sign-in limit too
  await s.page.goto(B + '/login');
  await s.page.fill('#u', user); await s.page.fill('#p', pwd); await s.page.click('button.pri');
  await s.page.waitForSelector('#code, aside.side nav, .pt-nav', { state: 'attached', timeout: 20000 });
  if (await s.page.locator('#code').count()) { await s.page.fill('#code', await nextCode(user)); await s.page.click('button.pri'); }
  await s.page.waitForSelector('aside.side nav, .pt-nav', { state: 'attached', timeout: 20000 });
}
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true });
const wide = async (p, label, max = 390) => { const w = await p.evaluate(() => document.documentElement.scrollWidth); ok(w <= max, `${label}: no horizontal scroll at ${max} px (page width ${w})`); };
const navText = async (p) => (await p.locator('aside.side nav').textContent()) ?? '';
// in-app navigation (a full reload would spend a sign-in refresh, and those are limited per minute)
const go = async (p, path, sel) => {
  await p.evaluate(x => { history.pushState({}, '', x); dispatchEvent(new PopStateEvent('popstate')) }, path);
  try { await p.waitForSelector(sel, { timeout: 20000 }) } catch (e) { await shot(p, 'failed-' + path.replace(/\W+/g, '_')); console.log('      page text:', ((await p.locator('main').textContent().catch(() => '')) ?? '').slice(0, 400)); throw e }
  await p.waitForTimeout(250);
};

const A = await open();
let p = A.page;
await signIn(A, 'admin', PASS);
const nav0 = await navText(p);
ok(['استيراد الطلبات', 'القابلة للإرجاع', 'سجل المعدات', 'وحدات النظام'].every(x => nav0.includes(x)), 'the menu offers «استيراد الطلبات», «القابلة للإرجاع», «سجل المعدات» and «وحدات النظام»');

// ── 1. order import ──
await go(p, '/orders', 'h1');
ok(await p.locator('a:has-text("استيراد من Excel")').count() === 1, '«طلبات العملاء» has the «استيراد من Excel» button');
await go(p, '/orders/import', '[data-page=order-import]');
ok(await p.locator('.sg-steps li').count() === 4 && await p.locator('button:has-text("تنزيل القالب")').count() === 1, 'import page: the four steps and the template button');
const dl = p.waitForEvent('download');
await p.click('button:has-text("تنزيل القالب")');
const tpl = await dl;
const tplPath = await tpl.path();
const tplBuf = tplPath ? (await import('node:fs')).readFileSync(tplPath) : Buffer.alloc(0);
ok(tplBuf.length > 1000 && tplBuf[0] === 0x50 && tplBuf[1] === 0x4b, `the template downloads as an Excel file (${tplBuf.length} bytes)`);
const file = `${SHOTS}/orders-${tag}.xlsx`;
writeFileSync(file, writeXlsx([
  ['الموقع / العميل', 'المنتج', 'الكمية', 'التاريخ المطلوب', 'رقم أمر الشراء', 'ملاحظات'],
  [code1, 'ديزل', 9000, new Date(ksaDay(2) + 'T00:00:00Z'), `PO-W1-${tag}`, 'بالرمز'],
  [`موقع لا يوجد ${tag}`, 'ديزل', 4000, new Date(ksaDay(3) + 'T00:00:00Z'), `PO-W2-${tag}`, ''],
  ['مصنع الدمام', 'ديزل', 'كثير', new Date(ksaDay(3) + 'T00:00:00Z'), `PO-W3-${tag}`, ''],
]));
await p.setInputFiles('input[type=file][aria-label="ملف الطلبات"]', file);
await p.waitForSelector('[data-page=order-import-batch]', { timeout: 20000 });
await p.waitForSelector('tr[data-row="2"]');
const st = async (r) => p.locator(`tr[data-row="${r}"]`).getAttribute('data-state');
ok(await st(2) === 'Ok' && await st(3) === 'Error' && await st(4) === 'Error', `review screen: row 2 OK (by code), row 3 unknown site, row 4 bad quantity (${await st(2)}/${await st(3)}/${await st(4)})`);
ok(await p.locator('[data-action=confirm]').isDisabled(), 'confirm is disabled while rows have errors');
await shot(p, 'import-review');
await p.selectOption('select[data-row="3"]', C2.id);
await p.waitForFunction(() => document.querySelector('tr[data-row="3"]')?.getAttribute('data-state') !== 'Error');
ok((await st(3)) !== 'Error', `the user picks the site of row 3 → ${await st(3)}`);
await p.click('input[data-skip="4"]');
await p.waitForFunction(() => document.querySelector('tr[data-row="4"]')?.getAttribute('data-state') === 'skip');
ok(!(await p.locator('[data-action=confirm]').isDisabled()), 'row 4 left out → confirm enabled');
await p.click('[data-action=confirm]');
await p.waitForSelector('[data-created] tr[data-order]', { timeout: 20000 });
const made = await p.locator('[data-created] tr[data-order]').count();
ok(made === 2 && await p.locator('[data-page=order-import-batch][data-status=Confirmed]').count() === 1, `two orders created and listed on the batch page (${made})`);
const bid = new URL(p.url()).pathname.split('/').pop();
await go(p, '/orders', 'h1'); await go(p, `/orders/import/${bid}`, '[data-page=order-import-batch]');
ok(await p.locator('[data-action=confirm]').count() === 0 && await p.locator('[data-created] tr[data-order]').count() === 2, 'reloaded: confirmed, no confirm button, same two orders');
await go(p, '/orders/import', '[data-page=order-import]');
ok(await p.locator('tr[data-batch]').count() >= 1, 'the batch is listed on the import page');

// ── 2. returnables ──
await go(p, '/returnables?tab=overdue', '[data-page=returnables]');
await p.waitForSelector(`tr[data-code="${RB.code}"]`);
ok(await p.locator(`tr[data-code="${RB.code}"][data-state=overdue]`).count() === 1, `the overdue tab lists ${RB.code}`);
await p.locator(`tr[data-code="${RB.code}"]`).click();
await p.waitForSelector(`[data-batch="${RB.code}"] .sg-qr img`);
ok(await p.locator(`[data-batch="${RB.code}"] tr[data-move=Delivered]`).count() === 1, 'the drawer shows the QR and the delivery movement');
await shot(p, 'returnables-drawer');
await p.click('button:has-text("إرجاع / فقد")');
await p.fill('form[aria-label="حركة إرجاع"] input[name=qty]', '3');
await p.click('form[aria-label="حركة إرجاع"] button[type=submit]');
await p.waitForSelector(`[data-batch="${RB.code}"] tr[data-move=Returned]`, { timeout: 15000 });
const after = (await G(admin, `/api/returnables/batches/${RB.id}`)).j.batch;
ok(after.returned === 3 && after.outstanding === 1, `3 returned from the drawer → 1 still at the site (${after.returned}/${after.outstanding})`);
ok(await p.locator('button:has-text("رسوم الإرجاع")').count() === 1, 'the overdue batch offers «رسوم الإرجاع»');
await p.keyboard.press('Escape');
await go(p, `/returnables/labels?ids=${RB.id}`, '.labels .label');
ok(await p.locator('.labels .label').count() === 4 && await p.locator(`.label[data-label="FUELUP:RT:${RB.code}/4"]`).count() === 1, 'QR labels: one per container («/1» … «/4»)');
await go(p, `/sites/${C1.id}`, `[data-returnables="${C1.id}"]`);
await p.waitForSelector(`[data-returnables="${C1.id}"] [data-kind=Ibc]`);
ok(Number(await p.locator(`[data-returnables="${C1.id}"] [data-kind=Ibc]`).getAttribute('data-outstanding')) >= 1, 'the site page shows the returnables balance per kind');
await shot(p, 'site-returnables');

// ── 3. equipment ──
await go(p, '/equipment', '[data-page=equipment]');
await p.click('button:has-text("معدة جديدة")');
await p.fill('#eq-form input[name=code]', `HX-${tag}`); await p.fill('#eq-form input[name=name]', `حفار الويب ${tag}`);
await p.selectOption('#eq-form select[name=type]', 'حفار');
await p.waitForSelector(`#eq-form select[name=customerId] option[value="${C1.id}"]`, { state: 'attached' });
await p.selectOption('#eq-form select[name=customerId]', C1.id);
await p.click('#eq-form button[type=submit]');
await p.waitForSelector(`tr[data-code="HX-${tag.toUpperCase()}"]`, { timeout: 15000 });
ok(true, 'equipment added from the page and listed');
await p.locator(`tr[data-code="HX-${tag.toUpperCase()}"]`).click();
await p.waitForSelector('[data-page=equipment-view] .sg-qr img');
ok((await p.locator('h1').textContent()).includes('حفار الويب'), 'equipment page with its QR and usage tiles');
await shot(p, 'equipment-view');
const tanks = (await G(admin, `/api/sites/${C1.id}/overview`)).j.tanks ?? [];
if (tanks.some(t => t.isActive)) {
  await go(p, `/sites/${C1.id}`, 'h1');
  await p.locator('button:has-text("صرف")').first().click();
  await p.waitForSelector('#so-equipment', { state: 'attached' });
  const opts = await p.locator('#so-equipment option').evaluateAll(os => os.map(o => o.value));
  ok(opts.includes(`حفار الويب ${tag}`), 'the tank-issue picker offers the registered equipment (free text still allowed)', opts);
  await p.keyboard.press('Escape');
} else ok(true, 'no active tank at the demo site: issue picker check skipped (covered by site-gaps.mjs)');

// ── 4. module toggles ──
await go(p, '/admin/modules', '[data-module=returnables]');
await p.click('[data-module=returnables] .sg-switch');
await p.waitForSelector('[data-module=returnables][data-enabled=false]');
await p.waitForFunction(() => !document.querySelector('aside.side nav')?.textContent?.includes('القابلة للإرجاع'));
ok(!(await navText(p)).includes('القابلة للإرجاع'), 'returnables switched off → its menu item disappears');
await shot(p, 'modules');
await go(p, '/returnables', '[data-module-off=returnables]');
ok((await p.locator('[data-module-off]').textContent()).includes('غير مفعّلة'), 'its page says the module is off');
await go(p, `/sites/${C1.id}`, 'h1');
ok(await p.locator('[data-returnables]').count() === 0, 'the site page hides the returnables section');
await go(p, '/admin/modules', '[data-module=returnables]');
await p.click('[data-module=returnables] .sg-switch');
await p.waitForSelector('[data-module=returnables][data-enabled=true]');
await p.waitForFunction(() => document.querySelector('aside.side nav')?.textContent?.includes('القابلة للإرجاع'));
ok((await navText(p)).includes('القابلة للإرجاع'), 'switched on again → back in the menu');
ok(A.errors.length === 0, `no console errors on the office pages${A.errors.length ? ': ' + A.errors.join(' | ') : ''}`);

// ── 390 px, dark ──
const D = await open({ width: 390, height: 844 }, 'dark');
await signIn(D, 'admin', PASS);
ok(await D.page.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'dark', 'dark theme on');
const batchId = (await G(admin, '/api/order-imports')).j[0].id;
for (const [path, sel, n] of [['/orders/import', '[data-page=order-import]', 'import'], [`/orders/import/${batchId}`, '[data-page=order-import-batch]', 'import-batch'],
  ['/returnables', '[data-page=returnables]', 'returnables'], [`/sites/${C1.id}`, '[data-returnables]', 'site'], ['/equipment', '[data-page=equipment]', 'equipment'],
  [`/equipment/${eq.j.id}`, '[data-page=equipment-view]', 'equipment-view'], ['/admin/modules', '[data-page=modules]', 'modules']]) {
  await go(D.page, path, sel);
  await wide(D.page, `«${n}» (dark)`);
  await shot(D.page, `${n}-390-dark`);
}
await go(D.page, '/returnables', `tr[data-code="${RB.code}"]`);
await D.page.locator(`tr[data-code="${RB.code}"]`).click();
await D.page.waitForSelector(`[data-batch="${RB.code}"]`);
await D.page.waitForTimeout(500); await wide(D.page, 'batch drawer (dark)'); await D.page.screenshot({ path: `${SHOTS}/returnables-drawer-390-dark.png` });
ok(D.errors.length === 0, `no console errors at 390 px / dark${D.errors.length ? ': ' + D.errors.join(' | ') : ''}`);
await D.ctx.close();

// ── contractor portal ──
const K = await open({ width: 390, height: 844 });
await signIn(K, cu, cpw);
ok(await K.page.locator('.pt-nav a:has-text("القابلة للإرجاع")').count() === 1, 'contractor portal: «القابلة للإرجاع» in the menu');
await K.page.click('.pt-nav a:has-text("القابلة للإرجاع")');
await K.page.waitForSelector(`tr[data-code="${RB.code}"]`);
const kSites = await K.page.locator('[data-rt-site]').evaluateAll(xs => xs.map(x => x.getAttribute('data-rt-site')));
ok(kSites.length === 1 && kSites[0] === C1.name, `the contractor sees its own site only (${kSites.join('، ')})`);
await wide(K.page, 'portal «القابلة للإرجاع»'); await shot(K.page, 'portal-returnables-390');
ok(K.errors.length === 0, `no console errors in the portal${K.errors.length ? ': ' + K.errors.join(' | ') : ''}`);
await PUT(admin, '/api/settings/modules', { modules: { returnables: false } });
await authPace(); await K.page.goto(B + '/portal/sites'); await K.page.waitForSelector('.pt-nav'); await K.page.waitForTimeout(500);
ok(await K.page.locator('.pt-nav a:has-text("القابلة للإرجاع")').count() === 0, 'returnables off → gone from the portal menu');
await PUT(admin, '/api/settings/modules', { modules: { returnables: true } });
await K.ctx.close();
await A.ctx.close();
await browser.close();
console.log(`\nsite-gaps-web: ${pass} passed, ${fail} failed · screenshots in ${SHOTS}`);
