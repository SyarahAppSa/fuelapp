// Browser check (Chromium) of fleet readiness on the real dashboard: trips list classified (رحلة جارية / حجز قادم / رحلة قديمة تحتاج إغلاقًا) with
// closing a stale trip, the dispatch board's pre-check and refusal (overridable booking conflict with a written reason; suspended truck without override),
// the truck file «الجاهزية والرحلات» tab and the drivers' leaves on the assignment page.
// Needs the dashboard served by the API (web build copied to backend/src/FuelUp.Api/wwwroot).
//   OUT_DIR=/tmp/shots API=http://127.0.0.1:5101 node tests/readiness-web.mjs
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call, token, nextCode, B, PASS } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const out = process.env.OUT_DIR || tmpdir();
const tag = Date.now().toString(36).slice(-4).toUpperCase();
const H = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const local = (h) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Riyadh', dateStyle: 'short', timeStyle: 'short' }).format(new Date(Date.now() + h * 3600e3)).replace(' ', 'T');

// data
const admin = await token('admin'), sup = await token('supervisor');
const mk = async (path, body) => (await call(admin, 'POST', path, body)).j;
const VA = await mk('/api/master/vehicles', { plate: `وب ${tag}1`, capacity: 30000 }), VB = await mk('/api/master/vehicles', { plate: `وب ${tag}2`, capacity: 30000 });
const DA = await mk('/api/master/drivers', { name: `سائق ويب أ ${tag}`, type: 'Aramco' }), DB = await mk('/api/master/drivers', { name: `سائق ويب ب ${tag}`, type: 'Aramco' });
await call(admin, 'POST', `/api/assignments/vehicles/${VA.id}`, { driverId: DA.id });
await call(admin, 'POST', `/api/assignments/vehicles/${VB.id}`, { driverId: DB.id });
const customer = (await call(admin, 'GET', '/api/master/customers')).j[0], aramco = (await call(admin, 'GET', '/api/master/stations')).j.find(s => s.type === 'Aramco');
const order = (await call(sup, 'POST', '/api/orders', { customerId: customer.id, type: 'Transport', product: 'ديزل', qtyRequested: 90000, priority: 'Urgent' })).j.order;
await attachRequiredDocs(sup, order.id);   // «أمر الشراء من العميل» is required before dispatch
const booking = (await call(sup, 'POST', `/api/orders/${order.id}/trips`, { vehicleId: VA.id, stationId: aramco.id, sourceRef: `WB-${tag}-1`, qty: 5000, eta: H(24) })).j;
const stale = (await call(sup, 'POST', '/api/trips', { customerId: customer.id, driverId: DA.id, vehicleId: VA.id, stationId: aramco.id, sourceRef: `WB-${tag}-0`, product: 'ديزل', qtyRequested: 2000, eta: H(-72) })).j.trip;
await call(sup, 'POST', `/api/readiness/vehicles/${VB.id}/status`, { status: 'Suspended', reason: 'بانتظار فحص السلامة' });
ok(booking.tripNo && stale?.no, `data: booking ${booking.tripNo} (tomorrow), stale ${stale?.no}, truck ${VB.plate} suspended`);

const browser = await pw.chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(B + '/login');
await page.fill('#u', 'supervisor'); await page.fill('#p', PASS); await page.click('button.pri');
await page.waitForSelector('#code'); await page.fill('#code', await nextCode('supervisor')); await page.click('button.pri');
await page.waitForSelector('nav a[href="/trips"]', { timeout: 15000, state: 'attached' });

// trips: phase filter + close stale
await page.goto(B + '/trips');
await page.getByRole('button', { name: /^رحلة قديمة تحتاج إغلاقًا/ }).click();
await page.waitForSelector(`text=${stale.no}`);
const chips = await page.locator('tbody .chip.ph-stale').allInnerTexts();
ok(chips.length > 0 && chips.every(c => c === 'رحلة قديمة تحتاج إغلاقًا'), `trips list «رحلة قديمة تحتاج إغلاقًا» filter shows only stale trips (${chips.length})`);
ok(await page.locator('tbody tr', { hasText: stale.no }).locator('text=بانتظار التحميل منذ').count() === 1, 'the stale reason is shown in the row');
await page.screenshot({ path: join(out, 'rd-trips-stale.png'), fullPage: true });
await page.locator('tbody tr', { hasText: stale.no }).click();
await page.waitForSelector('text=إغلاق رحلة قديمة');
await page.fill('input[name="reason"]', 'لم تُحمّل — أُعيدت جدولة الطلب');
await page.getByRole('button', { name: 'إغلاق الرحلة القديمة' }).click();
await page.waitForSelector('text=أُغلقت الرحلة القديمة.', { timeout: 10000 }).catch(() => null);
const st = (await call(sup, 'GET', `/api/trips/${stale.id}`)).j.view;
ok(st.trip.status === 'Cancelled' && st.phase === 'closed', 'closed from the drawer with a reason → cancelled');

// «إلغاء الطلب» from the drawer (the form used to fail with «Failed to construct 'FormData'» before sending)
const toCancel = (await call(sup, 'POST', '/api/trips', { customerId: customer.id, driverId: DA.id, stationId: aramco.id, sourceRef: `WB-${tag}-C`, product: 'ديزل', qtyRequested: 1000 })).j.trip;
await page.goto(B + `/trips?open=${toCancel.id}`);
const cancelForm = page.locator('.drawer form', { has: page.getByRole('button', { name: 'إلغاء الطلب' }) });
await cancelForm.locator('input[name="note"]').fill('أُدخل بالخطأ');
await cancelForm.getByRole('button', { name: 'إلغاء الطلب' }).click();
const cancelMsg = await page.waitForSelector('.drawer [role="status"]', { timeout: 10000 }).then(x => x.innerText()).catch(() => '');
ok(cancelMsg === 'أُلغي الطلب.' && (await call(sup, 'GET', `/api/trips/${toCancel.id}`)).j.view.trip.status === 'Cancelled', 'trip cancelled from the drawer with its reason: ' + cancelMsg);

// dispatch board: pre-check, overridable refusal, override, non-overridable refusal
await page.goto(B + `/dispatch?order=${order.id}`);
await page.locator('tr', { hasText: VA.plate }).first().click();
await page.fill('input[name="sourceRef"]', `WB-${tag}-2`);
await page.selectOption('select[name="stationId"]', aramco.id);
await page.fill('input[name="eta"]', local(26));
await page.waitForSelector('.blocks li');
const pre = await page.locator('.blocks li').first().innerText();
ok(pre.includes('تعارض موعد') && pre.includes(booking.tripNo) && pre.includes('يقبل التجاوز'), 'pre-check shows the booking conflict before sending: ' + pre.replace(/\s+/g, ' '));
await page.fill('textarea[name="overrideReason"]', 'العميل قدّم الموعد — موافقة المشرف');
await page.screenshot({ path: join(out, 'rd-dispatch-precheck.png'), fullPage: true });
await page.getByRole('button', { name: 'إسناد الرحلة' }).click();
await page.waitForSelector('.okmsg', { timeout: 8000 }).catch(async e => { await page.screenshot({ path: join(out, 'rd-debug.png'), fullPage: true }); throw e });
const done = await page.locator('.okmsg').innerText();
ok(done.includes('أُسندت الرحلة') && done.includes('تجاوز:'), 'dispatched with the written override; the result lists it: ' + done.replace(/\s+/g, ' ').slice(0, 160));

await page.locator('tr', { hasText: VB.plate }).first().click();
ok(await page.locator('tr', { hasText: VB.plate }).first().locator('.chip', { hasText: 'موقوفة' }).count() === 1, 'suspended truck shows «موقوفة» on the board');
await page.fill('input[name="sourceRef"]', `WB-${tag}-3`);
await page.selectOption('select[name="stationId"]', aramco.id);
await page.waitForSelector('.blocks li');
await page.getByRole('button', { name: 'إسناد الرحلة' }).click();
await page.waitForSelector('[role="alert"] .blocks li');
const refusal = await page.locator('[role="alert"]').innerText();
ok(refusal.includes('موقوفة') && refusal.includes('لا يقبل التجاوز') && await page.locator('[role="alert"] textarea').count() === 0, 'suspended truck: refusal names the cause, no override field: ' + refusal.replace(/\s+/g, ' ').slice(0, 160));
await page.screenshot({ path: join(out, 'rd-dispatch-refused.png'), fullPage: true });

// truck file: readiness tab
await page.goto(B + `/custody/truck/${VA.id}`);
await page.getByRole('button', { name: 'الجاهزية والرحلات' }).click();
await page.waitForSelector('text=الرحلات المفتوحة');
const tf = await page.locator('body').innerText();
ok(tf.includes(booking.tripNo) && tf.includes('حجز قادم') && tf.includes(stale.no), 'truck file lists its bookings and, apart, the closed stale trip');
await page.screenshot({ path: join(out, 'rd-truck-file.png'), fullPage: true });

// assignment page: leave
await page.goto(B + '/assign');
await page.waitForSelector('text=إجازات السائقين');
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const form = page.locator('form', { hasText: 'تسجيل الإجازة' });
await form.locator('select[name="driverId"]').selectOption(DB.id);
await form.locator('input[name="from"]').fill(today);
await form.locator('input[name="to"]').fill(today);
await form.getByRole('button', { name: 'تسجيل الإجازة' }).click();
await page.waitForSelector('text=سُجّلت الإجازة.');
await page.screenshot({ path: join(out, 'rd-assign-leave.png'), fullPage: true });
const leaveRow = page.locator('tr', { hasText: DB.name }).filter({ hasText: 'إجازة سنوية' });
await leaveRow.first().waitFor({ timeout: 10000 }).catch(() => null);
ok(await leaveRow.filter({ hasText: 'اليوم' }).count() === 1, 'leave recorded from the assignment page and marked «اليوم»');
ok(errors.length === 0, 'no script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
