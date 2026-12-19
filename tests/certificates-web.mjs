// Browser run (Chromium) of the customer's certificate scenario on the real dashboard, each step by the account that does it:
// the contractor creates the certificate from the 8 approved trips and sends it; the consultant approves 7 line by line and returns 1 with a reason;
// the contractor opens a change order for that trip (site A → site B, +350, +1 day) with the approval PDF and sends it; the consultant approves it;
// the contractor adds the change-order line and resubmits the returned line; the consultant approves both → 12,350 approved, nothing pending.
// Also: «المشاريع» in the sidebar, the contract items page, light + dark screenshots and no horizontal scroll at 390 px.
// Needs the dashboard served by the API (web build copied to backend/src/FuelUp.Api/wwwroot).
//   OUT_DIR=/tmp/shots API=http://127.0.0.1:5621 MFA_STORE=/tmp/mfa.json node tests/certificates-web.mjs
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { call as rawCall, token, login, nextCode, B } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const out = process.env.OUT_DIR || tmpdir(); mkdirSync(out, { recursive: true });
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const monthStart = today.slice(0, 8) + '01';

// ── data through the API: accounts, project, contract + item, order with 8 approved trips ─────────────────────────
const admin = await token('admin');
const pass = `Project-Web-${tag}-2026x`;
const contractorUser = `pcw.contractor.${tag}`, consultantUser = `pcw.consultant.${tag}`, driverUser = `pcw.driver.${tag}`;
await P(admin, '/api/users', { username: contractorUser, displayName: 'م. خالد (المقاول)', password: pass, role: 'Custom', levels: { Sales: 'Edit', Ops: 'Edit' } });
await P(admin, '/api/users', { username: consultantUser, displayName: 'م. سارة (الاستشاري)', password: pass, role: 'Custom', levels: { Approve: 'Edit', Sales: 'View' } });
const driver = (await P(admin, '/api/master/drivers', { name: `سائق مشروع ويب ${tag}`, type: 'SmallTruck' })).j;
await P(admin, '/api/users', { username: driverUser, displayName: driver.name, password: pass, role: 'Driver', driverId: driver.id });
const truck = (await P(admin, '/api/master/vehicles', { plate: `و ب م ${tag.slice(0, 4)}`, capacity: 32000 })).j;
await P(admin, `/api/assignments/vehicles/${truck.id}`, { driverId: driver.id });
const contractorApi = (await login(contractorUser, pass, 'web')).token; await login(consultantUser, pass, 'web');   // enrol two-step verification once
const drv = (await login(driverUser, pass, 'mobile')).token;
const siteA = (await P(admin, '/api/master/customers', { name: `مشروع الدمام ${tag}`, project: 'محطة الدمام', site: 'الموقع أ — البوابة 1' })).j;
const siteB = (await P(admin, '/api/master/customers', { name: `مشروع الدمام ${tag}`, project: 'محطة الدمام', site: 'الموقع ب — الساحة الجنوبية' })).j;
// registered directly as signed (status Active skips the approval flow, so it needs Approve: Edit, i.e. the admin)
const contract = (await P(admin, '/api/contracts', { customerId: siteA.id, title: `نقل ديزل محطة الدمام ${tag}`, from: monthStart, paymentDays: 30, status: 'Active' })).j;
await P(contractorApi, `/api/contracts/${contract.id}/items`, { code: '1.1', description: 'نقل ديزل بالصهريج إلى الموقع أ', unit: 'Trip', unitPrice: 1500, qty: 20, siteId: siteA.id, product: 'ديزل' });
await P(contractorApi, '/api/tariffs', { side: 'Sell', contractId: contract.id, customerId: siteA.id, product: 'ديزل', basis: 'PerTrip', rate: 1500, from: monthStart });
const station = (await G(admin, '/api/master/stations')).j.find(s => s.type === 'Aramco');
const quote = (await P(contractorApi, '/api/quotes', { customerId: siteA.id, stationId: station.id, type: 'Transport', product: 'ديزل', qty: 40000, estTrips: 8 })).j;
await P(admin, `/api/quotes/${quote.id}/approve`, { note: 'معتمد' });
const order = (await P(contractorApi, `/api/quotes/${quote.id}/convert`)).j;
await attachRequiredDocs(admin, order.orderId);
const trips = [];
for (let n = 1; n <= 8; n++) {
  const d = (await P(admin, `/api/orders/${order.orderId}/trips`, { vehicleId: truck.id, driverId: driver.id, stationId: station.id, sourceRef: `WB-${tag}-${n}`, qty: 5000, overrideReason: 'شاحنة المشروع' })).j;
  const id = d.tripId;
  await P(drv, `/api/trips/${id}/load`, { vehicleId: truck.id, qty: 5000, docNo: `ARM-W-${tag}-${n}`, odometer: 100 + n });
  await P(drv, `/api/trips/${id}/depart`); await P(drv, `/api/trips/${id}/arrive`, { location: n === 8 ? siteB.site : siteA.site });
  await P(drv, `/api/trips/${id}/unload`, { sealsOk: true });
  const dl = await P(drv, `/api/trips/${id}/deliver`, { received: 5000, leftInTank: 0, returned: 0, receiptNo: `RC-W-${tag}-${n}`, hasMoreStops: false });
  if (dl.j?.trip?.status === 'AwaitingApproval') await P(admin, `/api/trips/${id}/approve`, { note: 'مطابق' }); else await P(admin, `/api/trips/${id}/resolve`, { note: 'بدون عداد: حسب سند العميل' });
  trips.push(d);
}
const approved = await Promise.all(trips.map(async t => (await G(admin, `/api/trips/${t.tripId}`)).j.view.trip.status));
ok(approved.every(s => s === 'Approved'), `data: contract ${contract.no}, order ${order.orderNo}, 8 approved trips ${trips[0].tripNo} … ${trips[7].tripNo}`);
const diverted = trips[7];

// ── browser ───────────────────────────────────────────────────────────────────────────────────────────────────────
const browser = await pw.chromium.launch();
const errors = [];
async function session(user, scheme = 'light', width = 1440) {
  const ctx = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: scheme, locale: 'ar-SA' });
  const page = await ctx.newPage(); page.on('pageerror', e => errors.push(`${user}: ${e.message}`));
  await page.goto(B + '/login');
  await page.fill('#u', user); await page.fill('#p', pass); await page.click('button.pri');
  await page.waitForSelector('#code, #side-menu nav', { timeout: 15000, state: 'attached' });   // office accounts with two-step verification get the code step
  if (await page.locator('#code').count()) { await page.fill('#code', await nextCode(user)); await page.click('button.pri'); }
  await page.waitForSelector('#side-menu nav', { timeout: 15000, state: 'attached' });
  return page;
}
const shot = (page, name) => page.screenshot({ path: join(out, name), fullPage: true });
const C = await session(contractorUser), R = await session(consultantUser);

// sidebar «المشاريع»
const navText = await C.locator('nav').innerText();
ok(/المشاريع/.test(navText), 'the contractor sees the «المشاريع» section in the sidebar');
await C.goto(B + '/projects/contracts'); await C.locator(`text=${contract.no}`).first().click();
// /projects/contracts opens the one contract page (/contracts?type=project → /contracts/:id); the items are its «البنود» tab
await C.getByRole('tab', { name: /البنود/ }).click();
await C.waitForSelector('tr[data-code="1.1"]');
ok(/20/.test(await C.locator('tr[data-code="1.1"]').innerText()), 'contract items page lists item 1.1 (20 trips)');
await shot(C, 'pc-01-contract-items.png');

// 1. contractor creates the certificate and sends it
await C.goto(B + '/projects/certificates');
await C.getByRole('button', { name: 'مستخلص جديد' }).click();
await C.selectOption('#cert-new select[name=contractId]', contract.id);
await C.waitForSelector('.pj-preview[data-available="8"]');
await C.fill('#cert-new input[name=reviewerName]', 'م. سارة'); await C.fill('#cert-new input[name=reviewerOrg]', 'مكتب الاستشاري — دار الهندسة');
await shot(C, 'pc-02-new-certificate.png');
await C.getByRole('button', { name: 'إنشاء المستخلص' }).click();
await C.waitForURL(/\/projects\/certificates\/[0-9a-f-]+$/);
const certUrl = C.url();
await C.waitForSelector('tr[data-ref]');
ok(await C.locator('tr[data-ref][data-status="Draft"]').count() === 8, 'the certificate collected the 8 trips as draft lines');
await C.click('[data-act=submit]'); await C.click('[data-act=confirm-submit]');
await C.waitForSelector('tr[data-ref][data-status="Submitted"] >> nth=7');
await shot(C, 'pc-03-certificate-sent.png');
ok(await C.locator('[data-act=approve]').count() === 0, 'the contractor has no approve buttons');

// 2. consultant approves 7 one by one and returns the diverted trip
await R.goto(certUrl); await R.waitForSelector('tr[data-ref]');
for (const t of trips.slice(0, 7)) {
  await R.click(`tr[data-ref="${t.tripNo}"] [data-act=approve]`);
  await R.waitForSelector(`tr[data-ref="${t.tripNo}"][data-status="Approved"]`);
}
await R.click(`tr[data-ref="${diverted.tripNo}"] [data-act=return]`);
await R.fill('textarea[name=reason]', 'تغيّر موقع التفريغ إلى الموقع ب؛ يلزم أمر تغيير معتمد بتكلفة التحويل');
await R.click('[data-act=confirm-return]');
await R.waitForSelector(`tr[data-ref="${diverted.tripNo}"][data-status="Returned"]`);
const sumApproved = await R.locator('[data-sum=approved]').innerText();
ok(sumApproved.includes('10,500.00') && /معتمد جزئيًا/.test(await R.locator('.ds-ph').innerText()), `consultant: 7 approved (${sumApproved}), 1 returned → «معتمد جزئيًا»`);
ok(/الموقع ب/.test(await R.locator(`tr[data-ref="${diverted.tripNo}"] [data-reason]`).innerText()), 'the return reason is shown on the line');
await shot(R, 'pc-04-consultant-7-approved-1-returned.png');

// 3. contractor: change order for the diverted trip, with the approval PDF, sent for approval
await C.goto(B + '/projects/change-orders/new');
await C.selectOption('#co-form select[name=contractId]', contract.id);
await C.waitForFunction(() => document.querySelectorAll('#co-form select[name=orderId] option').length > 1);
await C.selectOption('#co-form select[name=orderId]', order.orderId);
await C.selectOption('#co-form select[name=tripId]', diverted.tripId);
await C.selectOption('#co-form select[name=newSiteId]', siteB.id);
await C.fill('#co-form input[name=priceImpact]', '350'); await C.fill('#co-form input[name=scheduleDays]', '1');
await C.fill('#co-form textarea[name=reason]', 'طلب المالك تحويل التفريغ إلى الموقع ب بعد الإسناد');
await shot(C, 'pc-05-change-order-form.png');
await C.click('[data-act=save-co]');
await C.waitForURL(/\/projects\/change-orders\/[0-9a-f-]+$/);
const coUrl = C.url();
await C.setInputFiles('input[data-upload]', { name: 'owner-approval-diversion.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') });
await C.waitForSelector('text=owner-approval-diversion.pdf');
await C.click('[data-act=co-submit]');
await C.waitForSelector('[data-status="Submitted"]');
ok(/الموقع أ/.test(await C.locator('[data-original]').innerText()) && /الموقع ب/.test(await C.locator('[data-new]').innerText()), 'change order shows the original site and the new one, with the attachment');
await shot(C, 'pc-06-change-order-sent.png');

// 4. consultant approves the change order (the trip was delivered: recorded only)
await R.goto(coUrl); await R.click('[data-act=co-approve]');
await R.waitForSelector('[data-effect=recorded]');
ok(/م. سارة/.test(await R.locator('[data-decided-by]').innerText()), 'consultant approved the change order; effect «سُجّل فقط» and the approver are shown');
await shot(R, 'pc-07-change-order-approved.png');

// 5. contractor adds the change-order line and resubmits the returned line linked to it
await C.goto(certUrl); await C.waitForSelector('tr[data-ref]');
await C.click('[data-act=add-co]'); await C.locator('.pj-pick input[type=checkbox]:not([disabled])').first().check(); await C.click('[data-act=confirm-add-co]');
await C.waitForSelector('tr[data-ref^="CO-"][data-status="Draft"]');
await C.click(`tr[data-ref="${diverted.tripNo}"] [data-act=fix]`);
await C.fill('textarea[name=correction]', 'أُرفق أمر التغيير المعتمد بتكلفة التحويل');
await C.click('[data-act=resubmit]');
await C.waitForSelector(`tr[data-ref="${diverted.tripNo}"][data-status="Submitted"]`);
await C.waitForSelector('tr[data-ref^="CO-"][data-status="Submitted"]');
ok((await C.locator('[data-sum=after]').innerText()).includes('12,350.00'), 'resubmitted with the change-order line: total after the change 12,350.00');
await shot(C, 'pc-08-resubmitted.png');

// 6. consultant approves both
await R.goto(certUrl); await R.click('[data-act=approve-all]');
await R.waitForSelector('tr[data-ref^="CO-"][data-status="Approved"]');
const fin = await R.locator('[data-sum=approved]').innerText();
ok(fin.includes('12,350.00') && /معتمد/.test(await R.locator('.ds-ph [data-status]').first().innerText()), `final: approved ${fin}, status «معتمد»`);
const trail = await R.locator('.pj-trail').innerText();
ok(/إعادة للاستكمال/.test(trail) && /إعادة الإرسال بعد الاستكمال/.test(trail) && /م. سارة/.test(trail) && /م. خالد/.test(trail), 'approval trail shows who returned, who resubmitted and who approved');
await shot(R, 'pc-09-certificate-approved.png');

// dark theme + phone (390 px): no horizontal scroll on every project page
const D = C; await D.emulateMedia({ colorScheme: 'dark' });   // same signed-in pages (sign-in is rate limited per minute)
for (const [u, n] of [[certUrl, 'pc-10-dark-certificate.png'], [coUrl, 'pc-11-dark-change-order.png'], [B + '/projects/certificates', 'pc-12-dark-list.png']]) { await D.goto(u); await D.waitForTimeout(800); await shot(D, n) }
const M = R; await M.setViewportSize({ width: 390, height: 844 });
for (const [u, n] of [[B + '/projects/certificates', 'pc-13-phone-list.png'], [certUrl, 'pc-14-phone-certificate.png'], [coUrl, 'pc-15-phone-change-order.png'], [B + '/projects/change-orders', 'pc-16-phone-co-list.png'], [B + `/projects/contracts/${contract.id}/items`, 'pc-17-phone-items.png']]) {
  await M.goto(u); await M.waitForTimeout(900);
  const w = await M.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 390, `390 px: ${u.replace(B, '')} has no horizontal scroll (${w})`);
  await shot(M, n);
}
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
console.log(`screenshots in ${out}`);
