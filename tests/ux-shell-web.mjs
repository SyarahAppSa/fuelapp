// «واجهة الاستخدام الموحدة» in the browser (Chromium), driven as office users work it (docs/UX.md):
//   • the screen search (Ctrl/⌘+K): Arabic letter forms folded («ميزان المراجعه» finds «ميزان المراجعة»), keyboard navigation (↓ + Enter opens the
//     screen), and «آخر الشاشات» when nothing is typed;
//   • favourites: the star on a module home adds the screen to «المفضلة» in the side menu and on «لوحة عملي»; kept on the server, so it survives a
//     reload, and it is per user (another account of the same company and the other company's admin do not see it);
//   • the notification centre: a submitted purchase request shows (bell badge + item) for an approver and not for the requester or a viewer; opening it
//     goes to the request and marks it read; «تعليم الكل كمقروء» clears the badge; the other company never sees it;
//   • module home pages: a module the company turns off leaves the menu and its home says «غير مفعّلة»; an account without the module's sections is sent
//     back to the start; every home lists its screens in the four groups;
//   • 1440 and 390 px, light and dark: no page error, no failed API call, no sideways scroll (screenshots at deviceScaleFactor 2 when SHOTS is set).
// Needs the web build served by the API (web/dist copied to backend/src/FuelUp.Api/wwwroot); any seed (the logistics scenario gives the charts data):
//   run-api.sh <checkout> <port> <db> Seed__LogisticsScenario=true
//   API=http://127.0.0.1:<port> node tests/ux-shell-web.mjs        (SHOTS=<dir> keeps screenshots)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import { call as rawCall, token, login, nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const SHOTS = process.env.SHOTS || '';
const OUT = SHOTS || fs.mkdtempSync(os.tmpdir() + '/fu-ux-');
fs.mkdirSync(OUT, { recursive: true });
const tag = Date.now().toString(36).slice(-5);
let ok = 0; const fails = [];
const check = (c, m) => { if (c) { ok++; console.log('  ✓ ' + m) } else { fails.push(m); console.log('  ✗ ' + m) } };
async function call(...a) { for (let i = 0; ; i++) { const r = await rawCall(...a); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const G = async (t, p) => (await call(t, 'GET', p)).j;

// ── accounts: a purchase requester, an approver and a viewer of company A; company B's admin ────────────────────────
const admin = await token('admin'), gulf = await token('gulf.admin');
const pass = `Ux-Shell-${tag}-2026x`;
const mk = async (u, role, levels) => (await call(admin, 'POST', '/api/users', { username: `${u}.${tag}`, displayName: { req: 'طالب شراء', appr: 'معتمد مشتريات', view: 'مطلع' }[u], password: pass, role, levels })).s === 200;
check(await mk('req', 'Custom', { PurchaseRequest: 'Edit' }) && await mk('appr', 'Custom', { PurchaseApprove: 'Edit', Purchasing: 'View' }) && await mk('view', 'Viewer'),
  'requester, approver and viewer accounts created');
const req = (await login(`req.${tag}`, pass)).token, appr = (await login(`appr.${tag}`, pass)).token, view = (await login(`view.${tag}`, pass)).token;
// the modules this test turns off come back on whatever happens
const restoreModules = async () => call(admin, 'PUT', '/api/settings/modules', { modules: { maintenance: true }, reason: 'ux-shell-web: إعادة التفعيل' });
await restoreModules();
// a clean start on a database used before: no favourites for the two admins
for (const t of [admin, gulf]) for (const f of await G(t, '/api/me/favorites')) await call(t, 'DELETE', `/api/me/favorites/${f.screenId}`);

const browser = await pw.chromium.launch();
async function session(user, password, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-SA', deviceScaleFactor: SHOTS ? 2 : 1, ...opts });
  const page = await ctx.newPage();
  page.errs = [];
  page.on('pageerror', e => page.errs.push(`${page.url()}: ${e.message}`));
  page.on('response', r => { if (r.status() >= 500 && r.url().includes('/api/')) page.errs.push(`${r.status()} ${r.url().replace(B, '')}`); });
  await page.goto(B + '/login'); await page.fill('#u', user); await page.fill('#p', password); await page.click('button.pri');
  await page.waitForFunction(() => document.querySelector('#code') || !location.pathname.startsWith('/login'), null, { timeout: 30000 });
  if (await page.locator('#code').count()) { await page.fill('#code', await nextCode(user)); await page.click('button.pri'); }
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 30000 });
  await page.waitForSelector('#side-menu', { timeout: 20000 });
  return page;
}
// client-side navigation (a full reload refreshes the session, and sign-in calls are rate limited)
const go = async (page, p, wait = 1200) => { await page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }, p); await page.waitForTimeout(wait); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shot = (page, name) => SHOTS ? page.screenshot({ path: `${OUT}/${name}.png` }) : null;
const theme = (page, t) => page.evaluate(t => { localStorage.setItem('fuelup:theme', t); document.documentElement.setAttribute('data-theme', t); }, t);
const openPalette = async (page) => { await page.keyboard.press('Escape'); await page.keyboard.press('Control+k'); await page.waitForSelector('.pal input', { timeout: 5000 }); };

try {
  const A = await session('admin', PASS);

  console.log('module home pages from the screen registry');
  const homes = await A.locator('#side-menu a[href^="/m/"]').evaluateAll(n => n.map(a => a.getAttribute('href')));
  check(['/m/ops', '/m/accounting', '/m/hr', '/m/payroll', '/m/purchasing', '/m/warehouses', '/m/maintenance', '/m/finance', '/m/einvoicing', '/m/admin'].every(h => homes.includes(h)),
    `the menu lists a home page per module (${homes.length}: ${homes.join(' ')})`);
  for (const m of ['accounting', 'hr', 'payroll', 'purchasing', 'warehouses', 'maintenance', 'workshop', 'finance', 'einvoicing', 'ops', 'sales', 'fleet', 'projects', 'admin']) {
    await go(A, `/m/${m}`);
    const groups = await A.locator('[data-group]').evaluateAll(n => n.map(x => x.getAttribute('data-group')));
    const screens = await A.locator(`[data-page="${m}-home"] [data-screen]`).count();
    check(groups.length >= 2 && groups.every(g => ['البيانات الأساسية', 'الإدخالات اليومية', 'التقارير', 'الإعدادات'].includes(g)) && screens >= 3,
      `/m/${m}: ${screens} screens in ${groups.join('، ')}`);
  }
  await go(A, '/m/accounting');
  const all = await A.locator('[data-screen]').count();
  await A.fill('.trade-search input', 'الميزانيه'); await A.waitForTimeout(300);   // ه for ة, «ال» dropped
  const found = await A.locator('[data-screen]').allTextContents();
  check(found.length > 0 && found.length < all && found.some(t => t.includes('الموازنات') || t.includes('المركز المالي')), `in-module search «الميزانيه» keeps ${found.length} of ${all}: ${found.map(t => t.slice(0, 18)).join('، ')}`);
  await A.fill('.trade-search input', 'لا-يوجد-شيء'); await A.waitForTimeout(300);
  check(await A.locator('[data-screen]').count() === 0 && await A.getByText('لا توجد شاشة بهذا الاسم.').count() === 1, 'a search with no match says so');
  await A.fill('.trade-search input', '');
  for (const m of ['crm', 'customs', 'shipping', 'yards']) {   // the trade homes use the same registry
    await go(A, `/${m}`);
    check(await A.locator(`[data-page="${m}-home"] [data-screen]`).count() >= 5 && await A.locator(`[data-page="${m}-home"] .fav-star`).count() >= 5, `/${m}: home from the registry, with stars`);
  }

  console.log('screen search (Ctrl+K)');
  await go(A, '/');
  await openPalette(A);
  await A.fill('.pal input', 'ميزان المراجعه');
  await A.waitForSelector('.pal [data-group="page"] .pal-hit', { timeout: 5000 });
  check((await A.locator('.pal [data-group="page"] .pal-hit').first().innerText()).includes('ميزان المراجعة'), '«ميزان المراجعه» (ه for ة) finds «ميزان المراجعة» first');
  await A.fill('.pal input', 'اجازات');
  await A.waitForSelector('.pal [data-group="page"] .pal-hit', { timeout: 5000 });
  check((await A.locator('.pal [data-group="page"]').innerText()).includes('الإجازات'), '«اجازات» (no hamza) finds «الإجازات»');
  await A.fill('.pal input', 'مسير');
  await A.waitForSelector('.pal [data-group="page"] .pal-hit', { timeout: 5000 });
  const firstHit = await A.locator('.pal .pal-hit').first().innerText();
  await A.keyboard.press('ArrowDown'); await A.keyboard.press('ArrowUp');
  check(await A.locator('.pal .pal-hit.on').first().innerText() === firstHit, 'arrow keys move the selection');
  await A.keyboard.press('Enter'); await A.waitForTimeout(1200);
  check(A.url().includes('/hr/payroll'), `Enter opens the selected screen (${new URL(A.url()).pathname})`);
  await openPalette(A);
  await A.waitForSelector('.pal [data-group="recent"] .pal-hit', { timeout: 5000 });
  check((await A.locator('.pal [data-group="recent"] .pal-hit').first().innerText()).includes('الرواتب'), 'with nothing typed: «آخر الشاشات», the payroll screen first');
  await A.fill('.pal input', 'طالب شراء');   // the requester account made above: records are found next to the screens
  check(await A.waitForSelector('.pal [data-group="user"] .pal-hit', { timeout: 10000 }).then(() => true, () => false), 'records are still searched next to the screens');
  await A.keyboard.press('Escape');

  console.log('favourites (per user, on the server)');
  await go(A, '/m/accounting');
  const row = A.locator('.mh-row', { has: A.locator('[data-screen="/accounting/reports?tab=tb"]') });
  await row.locator('.fav-star').click(); await A.waitForTimeout(800);
  check(await row.locator('.fav-star[aria-pressed="true"]').count() === 1, 'the star on «ميزان المراجعة» is on');
  const favGroup = A.locator('#side-menu [data-nav-group="favorites"]');
  check(await favGroup.count() === 1 && (await favGroup.innerText()).includes('المفضلة'), 'the side menu shows «المفضلة»');
  await go(A, '/m/hr');
  await A.locator('.top-star').click(); await A.waitForTimeout(800);   // star the current page from the top bar
  check(await A.locator('.top-star[aria-pressed="true"]').count() === 1, 'the top-bar star adds the current page (HR home)');
  const favApi = (await G(admin, '/api/me/favorites')).map(f => f.screenId);
  check(favApi.includes('acct.tb') && favApi.includes('home.hr'), `kept on the server: ${favApi.join(', ')}`);
  await A.reload(); await A.waitForSelector('#side-menu [data-nav-group="favorites"]', { timeout: 20000 });
  const g = A.locator('#side-menu [data-nav-group="favorites"]');
  if (!(await g.getAttribute('class')).includes('open')) await g.locator('.nav-gh').click();
  check(await g.locator('a[href="/accounting/reports?tab=tb"]').isVisible() && await g.locator('a[href="/m/hr"]').isVisible(), 'after a reload both favourites are in the side menu');
  await go(A, '/');
  check(await A.locator('[data-strip="favorites"] a[href="/accounting/reports?tab=tb"]').count() === 1, '«لوحة عملي» shows the favourites');
  await go(A, '/bi');
  check(await A.locator('.bi-favs a[href="/m/hr"]').count() === 1 && await A.locator('#recent .fav-chips li').count() >= 2, '«لوحة المؤشرات» shows the favourites and «آخر الشاشات»');
  // per user: company A's viewer and company B's admin see none of them; B's favourite never reaches A
  check((await G(view, '/api/me/favorites')).length === 0, "another user of the same company does not get admin's favourites");
  check((await G(gulf, '/api/me/favorites')).length === 0, "company B's admin does not get them either");
  const before = (await G(admin, '/api/me/favorites')).map(f => f.screenId).join();
  await call(gulf, 'PUT', '/api/me/favorites/acct.vat');
  check((await G(admin, '/api/me/favorites')).map(f => f.screenId).join() === before && (await G(gulf, '/api/me/favorites')).some(f => f.screenId === 'acct.vat'), "company B's favourite stays B's");
  await call(gulf, 'DELETE', '/api/me/favorites/acct.vat');
  check((await call(admin, 'PUT', '/api/me/favorites/' + encodeURIComponent('../x'))).s === 400, 'a malformed screen id is refused');
  // un-star from the side menu entry's page
  await go(A, '/accounting/reports?tab=tb');
  await A.locator('.top-star').click(); await A.waitForTimeout(800);
  check(!(await G(admin, '/api/me/favorites')).some(f => f.screenId === 'acct.tb'), 'the top-bar star removes it again');

  console.log('notification centre (by permission)');
  const pr = (await call(req, 'POST', '/api/purchasing/requests', { department: 'الصيانة', purpose: `اختبار الإشعارات ${tag}`, lines: [{ description: 'خدمة معايرة', qty: 1 }] })).j;
  check((await call(req, 'POST', `/api/purchasing/requests/${pr.id}/submit`, {})).s === 200, `requester submits ${pr.no}`);
  const key = `pr-approve:${pr.id}`;
  const has = async (t) => (await G(t, '/api/notices')).items.some(i => i.key === key);
  check(await has(appr) && await has(admin), 'the approver and the admin get «اعتمد طلب الشراء»');
  check(!(await has(req)) && !(await has(view)), 'the requester and the viewer do not');
  check(!(await G(gulf, '/api/notices')).items.some(i => i.key === key || i.link.includes(pr.id)), "company B's admin does not");
  // «لوحة عملي» lists the same step as the bell (one inbox), for the same people only
  const inInbox = async (t) => (await G(t, '/api/work/inbox')).items.some(i => i.id === key && i.relation === 'act');
  check(await inInbox(appr) && !(await inInbox(req)) && !(await inInbox(view)) && !(await G(gulf, '/api/work/inbox')).items.some(i => i.link.includes(pr.id)),
    '«لوحة عملي» shows it to the approver too, and not to the requester, the viewer or company B');
  const P = await session(`appr.${tag}`, pass);
  await P.waitForSelector('button.bell .badge', { timeout: 15000 }).catch(() => {});
  const badge0 = Number(await P.locator('button.bell .badge').innerText().catch(() => '0'));
  check(badge0 >= 1, `the approver's bell shows ${badge0} unread`);
  await P.click('button.bell'); await P.waitForTimeout(400);
  const item = P.locator(`.bell-item[data-key="${key}"]`);
  check(await item.count() === 1 && (await item.innerText()).includes(pr.no) && (await item.getAttribute('class')).includes('unread'), 'the request is in the panel, unread');
  check(await P.locator('.nc-groups a[data-kind="pr-approve"]').count() === 1, 'the panel sums it under «طلبات شراء بانتظار الاعتماد»');
  await shot(P, 'notifications-1440');
  await item.click(); await P.waitForTimeout(1500);
  check(new URL(P.url()).pathname === `/purchasing/requests/${pr.id}`, 'opening it goes to the request');
  check((await G(appr, '/api/notices')).items.find(i => i.key === key)?.read === true, 'and marks it read (server, this user only)');
  check((await G(admin, '/api/notices')).items.find(i => i.key === key)?.read === false, "the admin's copy stays unread");
  await P.click('button.bell'); await P.waitForTimeout(300);
  check(await P.locator(`.bell-item[data-key="${key}"]:not(.unread)`).count() === 1, 'the item shows as read');
  await P.keyboard.press('Escape');
  await A.reload(); await A.waitForSelector('button.bell', { timeout: 20000 });
  await A.click('button.bell'); await A.waitForTimeout(400);
  if (await A.locator('.nc-all').count()) { await A.click('.nc-all'); await A.waitForTimeout(1200); }
  check((await G(admin, '/api/notices')).unread === 0 && await A.locator('button.bell .badge').count() === 0, '«تعليم الكل كمقروء» clears the badge');
  await A.keyboard.press('Escape');

  console.log('modules off / sections missing');
  check((await call(admin, 'PUT', '/api/settings/modules', { modules: { maintenance: false }, reason: 'ux-shell-web: إيقاف مؤقت' })).s === 200, 'admin turns «الصيانة» off');
  await A.reload(); await A.waitForSelector('#side-menu', { timeout: 20000 });
  check(await A.locator('#side-menu a[href="/m/maintenance"]').count() === 0 && await A.locator('#side-menu a[href="/maintenance/plans"]').count() === 0, 'its home and screens leave the menu');
  await go(A, '/m/maintenance');
  check(await A.locator('[data-module-off]').count() === 1, 'its home says «غير مفعّلة»');
  await openPalette(A); await A.fill('.pal input', 'الصيانة الوقائية'); await A.waitForTimeout(700);
  check(!(await A.locator('.pal [data-group="page"]').innerText().catch(() => '')).includes('الصيانة الوقائية'), 'the search no longer offers its screens');
  await A.keyboard.press('Escape');
  await restoreModules();
  await A.reload(); await A.waitForSelector('#side-menu', { timeout: 20000 });
  check(await A.locator('#side-menu a[href="/m/maintenance"]').count() === 1, 'turned back on: its home is in the menu again');
  const R = await session(`req.${tag}`, pass);
  const rHomes = await R.locator('#side-menu a[href^="/m/"]').evaluateAll(n => n.map(a => a.getAttribute('href')));
  check(rHomes.includes('/m/purchasing') && rHomes.every(h => ['/m/purchasing', '/m/warehouses'].includes(h)), `the requester (purchase requests only) has the purchasing home and the item catalogue's, nothing else (${rHomes.join(' ')})`);
  await go(R, '/m/purchasing');
  const rScreens = await R.locator('[data-screen]').evaluateAll(n => n.map(a => a.getAttribute('data-screen')));
  check(rScreens.includes('/purchasing/requests') && !rScreens.includes('/purchasing/suppliers'), `and only the screens his section opens (${rScreens.join(' ')})`);
  await go(R, '/m/payroll');
  check(new URL(R.url()).pathname === '/', 'and /m/payroll sends him back to the start');
  const V = await session(`view.${tag}`, pass);
  await V.click('button.bell'); await V.waitForTimeout(400);
  check(await V.locator('.bell-item[data-kind="pr-approve"]').count() === 0, "the viewer's bell has no approval items");
  await V.keyboard.press('Escape');

  console.log('layout: 1440 / 390, light / dark');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    for (const t of ['light', 'dark']) {
      await A.setViewportSize({ width: w, height: h }); await theme(A, t);
      for (const [p, name] of [['/', 'dashboard'], ['/m/accounting', 'module-home'], ['/bi', 'bi'], ['/m/purchasing', 'module-purchasing'], ['/customs', 'customs-home']]) {
        await go(A, p, 1500);
        const o = await overflow(A);
        check(o <= 1, `${p} @${w} ${t}: no sideways scroll (${o})`);
        if (t === 'light' || w === 390) await shot(A, `${name}-${w}-${t}`);
      }
      await openPalette(A); await A.fill('.pal input', 'قيد'); await A.waitForTimeout(700);
      check(await overflow(A) <= 1, `search open @${w} ${t}: no sideways scroll`);
      await shot(A, `search-${w}-${t}`);
      await A.keyboard.press('Escape');
      await A.click('button.bell'); await A.waitForTimeout(400);
      const box = await A.locator('.nc').boundingBox();
      check(box && box.x >= 0 && box.x + box.width <= w + 1 && await overflow(A) <= 1, `notifications open @${w} ${t}: inside the screen`);
      await shot(A, `notifications-${w}-${t}`);
      await A.keyboard.press('Escape');
    }
  }
  await theme(A, 'light');

  for (const p of [A, P, R, V]) check(p.errs.length === 0, `no page errors or failed API calls (${p.errs.slice(0, 5).join(' | ')})`);
} catch (e) {
  fails.push('exception: ' + e.message); console.log('  ✗ exception: ' + e.stack);
} finally {
  await restoreModules();
  await browser.close();
}
console.log(`\n${ok} passed, ${fails.length} failed${SHOTS ? ' — screenshots in ' + OUT : ''}`);
if (fails.length) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
