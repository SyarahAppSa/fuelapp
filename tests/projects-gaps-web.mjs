// Browser run (Chromium) of the v1.9 project features on the real dashboard and portal:
//   admin creates the consultant «استشاري» on «المستخدمون» (role + contract picker); the office adds a measured item and claims lump-sum progress on a
//   certificate and sends it; the consultant signs in to its portal, partly approves the lump claim and approves the rest; the office drafts the invoice
//   from the certificate, issues it and downloads the Excel; the downtime log (form + attachment + report) and the project cost center (+ Excel);
//   the contractor portal Excel; light + dark, and no horizontal scroll at 390 px.
// Needs the dashboard served by the API (web build copied to backend/src/FuelUp.Api/wwwroot).
//   OUT_DIR=/tmp/shots API=http://127.0.0.1:5701 MFA_STORE=/tmp/mfa.json node tests/projects-gaps-web.mjs
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { call as rawCall, login as rawLogin, nextCode, B } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
async function login(...args) { for (let i = 0; ; i++) { const r = await rawLogin(...args); if (r.s !== 429 || i > 10) return r; await new Promise(res => setTimeout(res, 15000)); } }
let passes = 0, fails = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) passes++; else { fails++; process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 500)); } };
const out = process.env.OUT_DIR || tmpdir(); mkdirSync(out, { recursive: true });
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const monthStart = today.slice(0, 8) + '01';

// ── data through the API ─────────────────────────────────────────────────────────────────────────────────────────
const admin = (await login('admin', undefined, 'web')).token;
const pass = `Gaps-Web-${tag}-2026x`;
const staffUser = `gw.staff.${tag}`, driverUser = `gw.driver.${tag}`, consUser = `gw.consultant.${tag}`, contrUser = `gw.contractor.${tag}`;
await P(admin, '/api/users', { username: staffUser, displayName: 'م. خالد (المقاول)', password: pass, role: 'Custom', levels: { Sales: 'Edit', Ops: 'Edit', Export: 'Edit' } });
const driver = (await P(admin, '/api/master/drivers', { name: `سائق ويب نواقص ${tag}`, type: 'SmallTruck' })).j;
await P(admin, '/api/users', { username: driverUser, displayName: driver.name, password: pass, role: 'Driver', driverId: driver.id });
const truck = (await P(admin, '/api/master/vehicles', { plate: `و ن ق ${tag.slice(0, 4)}`, capacity: 32000 })).j;
await P(admin, `/api/assignments/vehicles/${truck.id}`, { driverId: driver.id });
const staffApi = (await login(staffUser, pass, 'web')).token, drv = (await login(driverUser, pass, 'mobile')).token;
const siteA = (await P(admin, '/api/master/customers', { name: `مشروع نيوم ${tag}`, project: 'نيوم', site: 'الموقع أ' })).j;
// an Active contract is registered as already signed: Approve: Edit (admin); the staff account still builds its items
const contract = (await P(admin, '/api/contracts', { customerId: siteA.id, title: `أعمال نيوم ${tag}`, from: monthStart, paymentDays: 30, status: 'Active' })).j;
await P(staffApi, `/api/contracts/${contract.id}/items`, { code: '1.1', description: 'نقل ديزل إلى الموقع أ', unit: 'Trip', unitPrice: 1500, qty: 20, siteId: siteA.id, product: 'ديزل' });
await P(staffApi, `/api/contracts/${contract.id}/items`, { code: '2.1', description: 'تجهيز محطة التزويد', unit: 'Lump', unitPrice: 80000, qty: 1 });
await P(staffApi, '/api/tariffs', { side: 'Sell', contractId: contract.id, customerId: siteA.id, product: 'ديزل', basis: 'PerTrip', rate: 1500, from: monthStart });
const station = (await G(admin, '/api/master/stations')).j.find(s => s.type === 'Aramco');
const quote = (await P(staffApi, '/api/quotes', { customerId: siteA.id, stationId: station.id, type: 'Transport', product: 'ديزل', qty: 10000, estTrips: 2 })).j;
await P(admin, `/api/quotes/${quote.id}/approve`, { note: 'معتمد' });
const order = (await P(staffApi, `/api/quotes/${quote.id}/convert`)).j;
await attachRequiredDocs(admin, order.orderId);
const trips = [];
for (let n = 1; n <= 2; n++) {
  const d = (await P(admin, `/api/orders/${order.orderId}/trips`, { vehicleId: truck.id, driverId: driver.id, stationId: station.id, sourceRef: `GW-${tag}-${n}`, qty: 5000, overrideReason: 'شاحنة المشروع' })).j;
  const id = d.tripId;
  await P(drv, `/api/trips/${id}/load`, { vehicleId: truck.id, qty: 5000, docNo: `ARM-GW-${tag}-${n}`, odometer: 10 + n });
  await P(drv, `/api/trips/${id}/depart`); await P(drv, `/api/trips/${id}/arrive`, { location: siteA.site });
  await P(drv, `/api/trips/${id}/unload`, { sealsOk: true });
  const dl = await P(drv, `/api/trips/${id}/deliver`, { received: 5000, leftInTank: 0, returned: 0, receiptNo: `RC-GW-${tag}-${n}`, hasMoreStops: false });
  if (dl.j?.trip?.status === 'AwaitingApproval') await P(admin, `/api/trips/${id}/approve`, { note: 'مطابق' }); else await P(admin, `/api/trips/${id}/resolve`, { note: 'حسب سند العميل' });
  trips.push(d);
}
const cert = (await P(staffApi, '/api/certificates', { contractId: contract.id, periodFrom: monthStart, periodTo: today, reviewerName: 'م. سارة', reviewerOrg: 'دار الهندسة' })).j.certificate;
ok(cert?.lines === 2, `data: contract ${contract.no}, certificate ${cert?.no} with 2 trips`);
await P(admin, '/api/users', { username: contrUser, displayName: 'مهندس موقع نيوم', password: pass, role: 'Contractor', siteIds: [siteA.id] });
await login(contrUser, pass, 'web');   // enrol two-step verification once

// ── browser ───────────────────────────────────────────────────────────────────────────────────────────────────────
// a UTF-8 locale: headless Chromium under LANG=C saves Arabic file names («مستخلص … .xlsx») as plain «download»
const browser = await pw.chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
const errors = [];
async function session(user, password, { scheme = 'light', width = 1440, portal = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: scheme, locale: 'ar-SA', acceptDownloads: true });
  const page = await ctx.newPage(); page.on('pageerror', e => errors.push(`${user}: ${e.message}`));
  await page.goto(B + '/login');
  const ready = portal ? '.pt-nav' : '#side-menu nav';
  for (let i = 0; ; i++) {   // sign-in is rate limited per minute: wait and try again
    await page.fill('#u', user); await page.fill('#p', password); await page.click('button.pri');
    try { await page.waitForSelector(`#code, ${ready}`, { timeout: 15000, state: 'attached' }); break } catch (e) { if (i > 4) throw e; await page.waitForTimeout(20000) }
  }
  if (await page.locator('#code').count()) { await page.fill('#code', await nextCode(user)); await page.click('button.pri'); }
  await page.waitForSelector(ready, { timeout: 20000, state: 'attached' });
  return page;
}
const shot = (page, name) => page.screenshot({ path: join(out, name), fullPage: true });
async function excel(page, label) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('[data-act=excel]')]);
  ok(/\.xlsx$/.test(dl.suggestedFilename()), `${label}: Excel downloaded (${dl.suggestedFilename()})`);
}

// 1. admin creates the consultant on «المستخدمون»
const A = await session('admin', 'FuelUp@2026');
await A.goto(B + '/users');
await A.waitForSelector('#new-user select[name=role]');
await A.selectOption('#new-user select[name=role]', 'Consultant');
await A.fill('#new-user input[name=username]', consUser); await A.fill('#new-user input[name=displayName]', 'م. سارة (الاستشاري)'); await A.fill('#new-user input[name=password]', pass);
const cb = A.locator(`#new-user input[name=contractIds][value="${contract.id}"]`); await cb.waitFor({ state: 'attached' }); await cb.check();
ok(await A.locator('#new-user select[name=driverId]').count() === 0 && await A.locator('#new-user [data-scope=contracts]').count() === 1, '«استشاري (بوابة)»: no driver link, the contract picker instead');
await shot(A, 'pg-01-users-consultant.png');
await A.click('#new-user button[type=submit]');
let cu; for (let i = 0; i < 40 && !cu; i++) { cu = (await G(admin, '/api/users')).j.find?.(u => u.username === consUser); if (!cu) await A.waitForTimeout(250); }
ok(cu?.role === 'Consultant' && cu.contractIds?.[0] === contract.id && cu.permissions.length === 0, 'stored: consultant bound to the contract, no office permission', cu);
await login(consUser, pass, 'web');   // enrol two-step verification once

// 2. office: measured item on the contract items page, lump claim on the certificate, send
const S = await session(staffUser, pass);
await S.goto(B + `/projects/contracts/${contract.id}/items`);
await S.click('[data-act=add-item]');
await S.fill('#item-form input[name=code]', '3.1'); await S.fill('#item-form input[name=description]', 'توريد مياه للرش');
await S.selectOption('#item-form select[name=unit]', 'Measured');
await S.fill('#item-form input[name=unitName]', 'م³'); await S.fill('#item-form input[name=unitPrice]', '12.5'); await S.fill('#item-form input[name=qty]', '1000');
await S.click('[data-act=save-item]');
await S.waitForSelector('tr[data-code="3.1"]');
ok(/م³/.test(await S.locator('tr[data-code="3.1"]').innerText()) && /0%/.test(await S.locator('tr[data-code="2.1"]').innerText()), 'items page: measured item 3.1 (م³) added; lump item 2.1 shows its progress (0%)');
await shot(S, 'pg-02-items.png');
await S.goto(B + `/projects/certificates/${cert.id}`); await S.waitForSelector('tr[data-ref]');
await S.click('[data-act=progress]');
const lumpId = (await G(staffApi, `/api/contracts/${contract.id}/items`)).j.items.find(i => i.code === '2.1').id;
await S.selectOption('select[name=contractItemId]', lumpId);
await S.fill('input[name=cumulative]', '30');
await S.waitForSelector('[data-progress-preview] [data-amount="24000"]');
ok(true, 'progress modal previews 30% × 80,000 = 24,000');
await shot(S, 'pg-03-progress-claim.png');
await S.click('[data-act=confirm-progress]');
await S.waitForSelector('tr[data-ref="2.1-%"][data-status="Draft"]');
await S.click('[data-act=submit]'); await S.click('[data-act=confirm-submit]');
await S.waitForSelector('tr[data-ref="2.1-%"][data-status="Submitted"]');
ok((await S.locator('[data-total=claimed]').innerText()).includes('27,000.00'), 'certificate sent: 2 trips 3,000 + lump 24,000 = 27,000 claimed');

// 3. consultant portal: partial approval of the lump claim, approve the rest
const R = await session(consUser, pass, { portal: true });
ok(/بوابة الاستشاري/.test(await R.locator('.pt-top').innerText()) && await R.locator('#side-menu').count() === 0, 'consultant gets the portal (no office shell)');
await R.goto(B + '/portal/review'); await R.waitForSelector(`tr[data-no="${cert.no}"]`); await R.click(`tr[data-no="${cert.no}"]`);
await R.waitForSelector('[data-review]');
await R.click('tr[data-ref="2.1-%"] [data-act=partial]');
await R.fill('input[name=approvedQty]', '25'); await R.fill('input[name=reason]', 'المضخة الثانية لم تُختبر');
await R.click('[data-act=confirm-partial]');
await R.waitForSelector('tr[data-ref="2.1-%"][data-status="Approved"]');
await R.click('[data-act=approve-all]').catch(async () => { for (const t of trips) await R.click(`tr[data-ref="${t.tripNo}"] [data-act=approve]`) });
await R.waitForSelector(`tr[data-ref="${trips[1].tripNo}"][data-status="Approved"]`);
ok((await R.locator('[data-sum=approved]').innerText()).includes('23,000.00') && /الاستشاري/.test(await R.locator('tr[data-ref="2.1-%"]').innerText()), 'consultant: approved 23,000 (lump 25% = 20,000), recorded as «الاستشاري»');
await shot(R, 'pg-04-consultant-review.png');
await excel(R, 'consultant portal');

// 4. office: invoice from the certificate, issue, Excel
await A.goto(B + `/projects/certificates/${cert.id}`); await A.waitForSelector('[data-act=invoice]');
await A.click('[data-act=invoice]');
await A.waitForSelector('[data-act=issue]');
ok((await A.locator('[data-inv-total]').innerText()).includes('26,450.00'), 'invoice drafted from the certificate: 23,000 + VAT = 26,450.00');
await A.click('[data-act=issue]'); await A.waitForSelector('[data-act=collect]');
ok(await A.locator('[data-act=progress]').count() === 0, 'invoiced certificate is frozen (no new claims)');
await shot(A, 'pg-05-certificate-invoiced.png');
await excel(A, 'office certificate');

// 5. downtime log
await S.goto(B + '/projects/downtime'); await S.click('[data-act=add-downtime]');
await S.selectOption('#dt-form select[name=contractId]', contract.id);
const start = new Date(Date.now() + 3 * 3600e3 - 5 * 3600e3).toISOString().slice(0, 16), end = new Date(Date.now() + 3 * 3600e3 - 2 * 3600e3).toISOString().slice(0, 16);
await S.fill('#dt-form input[name=start]', start); await S.fill('#dt-form input[name=end]', end);
await S.fill('#dt-form input[name=subjectName]', 'مضخة 2'); await S.selectOption('#dt-form select[name=reason]', 'Breakdown');
await S.fill('#dt-form input[name=estimatedCost]', '1200');
await S.click('[data-act=save-downtime]');
await S.waitForSelector('[data-act=attach]', { state: 'attached' });
await S.setInputFiles('[data-act=attach]', { name: 'pump.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') });
await S.waitForSelector('text=pump.pdf');
ok(true, 'downtime recorded from the form and a PDF attached');
await S.keyboard.press('Escape');
await S.waitForSelector('tr[data-no] [data-hours="3"]');
ok(/عطل معدة/.test(await S.locator('tr[data-no]').first().innerText()), 'the log lists the stop: 3 h, «عطل معدة»');
await S.click('[role=tab]:has-text("التقرير")');
await S.waitForSelector('tr[data-reason="Breakdown"]');
await shot(S, 'pg-06-downtime-report.png');
await excel(S, 'downtime report');

// 6. cost center
await A.goto(B + '/projects/cost-centers'); await A.waitForSelector(`tr[data-no="${contract.no}"]`); await A.click(`tr[data-no="${contract.no}"]`);
await A.waitForSelector('[data-sum=revenue]');
ok((await A.locator('[data-sum=invoiced]').innerText()).includes('26,450.00') && await A.locator('tr[data-trip]').count() === 2, 'cost center: invoiced 26,450.00, 2 trips listed');
await shot(A, 'pg-07-cost-center.png');
await excel(A, 'cost center');

// 7. contractor portal: Excel of its certificate
const K = await session(contrUser, pass, { portal: true });
await K.goto(B + `/portal/certificates/${cert.id}`); await K.waitForSelector('[data-act=excel]');
await excel(K, 'contractor portal');

// dark + phone
await A.emulateMedia({ colorScheme: 'dark' });
for (const [u, n] of [[`/projects/certificates/${cert.id}`, 'pg-08-dark-certificate.png'], ['/projects/downtime?tab=report', 'pg-09-dark-downtime.png'], [`/projects/cost-centers/${contract.id}`, 'pg-10-dark-cost-center.png']]) { await A.goto(B + u); await A.waitForTimeout(900); await shot(A, n) }
await A.setViewportSize({ width: 390, height: 844 });
for (const [u, n] of [[`/projects/certificates/${cert.id}`, 'pg-11-phone-certificate.png'], ['/projects/downtime', 'pg-12-phone-downtime.png'], ['/projects/downtime?tab=report', 'pg-13-phone-report.png'], ['/projects/cost-centers', 'pg-14-phone-cc-list.png'], [`/projects/cost-centers/${contract.id}`, 'pg-15-phone-cost-center.png'], [`/projects/contracts/${contract.id}/items`, 'pg-16-phone-items.png']]) {
  await A.goto(B + u); await A.waitForTimeout(900);
  const w = await A.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 390, `390 px: ${u} has no horizontal scroll (${w})`);
  await shot(A, n);
}
await R.emulateMedia({ colorScheme: 'dark' }); await R.setViewportSize({ width: 390, height: 844 });
for (const [u, n] of [['/portal/review', 'pg-17-phone-consultant-list.png'], [`/portal/review/${cert.id}`, 'pg-18-phone-consultant-cert.png'], ['/portal/change-orders', 'pg-19-phone-consultant-co.png']]) {
  await R.goto(B + u); await R.waitForTimeout(900);
  const w = await R.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 390, `390 px dark: ${u} has no horizontal scroll (${w})`);
  await shot(R, n);
}
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
console.log(`\n${passes} passed, ${fails} failed — screenshots in ${out}`);
