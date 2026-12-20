// «البوابة» in the browser (Chromium): the admin creates a carrier account and a contractor account from «المستخدمون والصلاحيات»
// (role «ناقل (بوابة)» bound to the carrier, «مقاول (بوابة)» bound to a site), both enrol two-step verification on first sign-in,
// and each sees only its portal: no office shell, menu or «لوحة عملي», and no call to an office endpoint.
//   carrier: accepts one order, declines another (a reason is required), then sees its trip (period, totals, Excel) and its bill
//            with total / paid / remaining and the payment;
//   contractor: its site with the tank balance and the low-balance warning, the balance equation, receipts (meter = receipt),
//            consumption per equipment (L/unit), deliveries, cost per site (Excel) and an approved certificate (read-only), the quotes
//            offered to its site; «PDF رسمي» of the carrier's bill, the contractor's invoice, certificate and quote (GET /api/portal/…/pdf).
// Also: no console errors, no horizontal scroll at 390 px, light and dark screenshots.
// Run on a fresh database with the demo seed, the web build served by the API (web/dist copied to backend/src/FuelUp.Api/wwwroot):
//   API=http://127.0.0.1:5641 MFA_STORE=/tmp/portal-mfa.json SHOTS=/tmp/portal-ui node tests/portal-web.mjs
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { call as rawCall, token, totp, nextCode, B, PASS } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }

let pass = 0, fail = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) pass++; else { fail++; process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 500)); } };
async function call(...a) { for (let i = 0; ; i++) { const r = await rawCall(...a); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const P = (t, p, b) => call(t, 'POST', p, b ?? {}), G = (t, p) => call(t, 'GET', p), PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const tag = Date.now().toString(36).slice(-5);
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), monthStart = today.slice(0, 8) + '01';
const near = (a, b, e = 0.01) => a != null && b != null && Math.abs(Number(a) - Number(b)) < e;
const num = (s) => Number(String(s ?? '').replace(/[^\d.-]/g, ''));
const isXlsx = (f) => { const b = readFileSync(f); return b.length > 1000 && b[0] === 0x50 && b[1] === 0x4b; };   // a zip (xlsx) file
const isPdf = (f) => readFileSync(f).subarray(0, 5).toString() === '%PDF-';
/** «PDF رسمي» inside `scope` (a bill card, an invoice row, the record page): the server's own PDF of that record. */
async function officialPdf(page, scope, no, label) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), scope.locator('[data-act="doc-pdf"]').first().click()]);
  const f = `${SHOTS}/${no}.pdf`; await d.saveAs(f);
  ok(isPdf(f) && statSync(f).size > 10000, `${label}: «PDF رسمي» downloads a PDF (${statSync(f).size} bytes; its name is checked in official-pdf.mjs)`);
}
const SHOTS = process.env.SHOTS || '/tmp/claude-0/s/926516560513/scratchpad/portal-ui';
mkdirSync(SHOTS, { recursive: true });

// ════ 1. data through the API: contract + item, carrier with its truck and price, two orders given to the carrier ═══════════════
const admin = await token('admin'), sup = await token('supervisor'), d2 = await token('driver2');
ok(admin && sup && d2, 'admin, supervisor and driver2 sign in');
const vehicles = (await G(admin, '/api/master/vehicles')).j, customers = (await G(admin, '/api/master/customers')).j, stations = (await G(admin, '/api/master/stations')).j;
const drivers = (await G(admin, '/api/master/drivers')).j;
const V2 = vehicles.find(v => v.plate === 'ب ح د 1307'), C1 = customers.find(c => c.name === 'مقاولات الجبيل'), aramco = stations.find(s => s.type === 'Aramco');
let m2 = (await G(admin, `/api/meters/${V2.meterId}/ledger`)).j;
if (m2.last == null) { await P(admin, `/api/meters/${V2.meterId}/baseline`, { reading: 50000 }); await P(sup, `/api/meters/${V2.meterId}/approve-baseline`); m2 = (await G(admin, `/api/meters/${V2.meterId}/ledger`)).j; }
let meter = m2.last;
const ct = (await P(admin, '/api/contracts', { customerId: C1.id, title: `عقد بوابة ${tag}`, from: monthStart, to: null, paymentDays: 30, status: 'Active' })).j;
const item = await P(admin, `/api/contracts/${ct.id}/items`, { code: '1.1', description: 'نقل ديزل بالصهريج إلى الموقع', unit: 'Trip', unitPrice: 1500, qty: 10, siteId: C1.id, product: 'ديزل' });
await P(admin, '/api/tariffs', { side: 'Sell', contractId: ct.id, customerId: C1.id, stationId: aramco.id, product: 'ديزل', basis: 'PerLiter', rate: 0.12, from: monthStart });
const cr = (await P(admin, '/api/carriers', { name: `ناقل البوابة ${tag}`, crNo: '2051' + tag, approved: true, paymentDays: 45, services: ['نقل وقود'] })).j;
await PUT(admin, `/api/carriers/${cr.id}/fleet`, { vehicleIds: [V2.id], driverIds: V2.driverId ? [V2.driverId] : [] });
await P(admin, '/api/tariffs', { side: 'Buy', carrierId: cr.id, stationId: aramco.id, product: 'ديزل', basis: 'PerLiter', rate: 0.07, from: monthStart });
ok(ct?.id && item.s === 200 && cr?.id, `contract ${ct?.no} with item 1.1 for «${C1.name}», carrier «${cr?.name}» with ${V2.plate} at 0.07/L`, item.j);
const S2 = (await P(admin, '/api/master/customers', { name: `موقع آخر ${tag}`, project: 'مشروع آخر', site: 'الدمام' })).j;
async function carrierOrder(site, qty, manual) {
  const q = (await P(admin, '/api/quotes', { customerId: site.id, stationId: aramco.id, type: 'Transport', product: 'ديزل', qty, estTrips: 1, carrierId: cr.id, notes: `بوابة ${tag}`,
    ...(manual ? { basis: 'PerLiter', rate: 0.12, manualReason: 'سعر متفق عليه للاختبار' } : {}) })).j;
  await P(admin, `/api/quotes/${q.id}/approve`, { note: 'معتمد' });
  const c = (await P(admin, `/api/quotes/${q.id}/convert`)).j;
  const id = c.orderId ?? c.orders?.[0]?.orderId;
  return (await G(admin, `/api/orders/${id}`)).j.order;
}
const O1 = await carrierOrder(C1, 8000), O2 = await carrierOrder(S2, 5000, true);
ok(O1?.no && O2?.no, `orders given to the carrier: ${O1?.no} (8,000 L to ${C1.name}) and ${O2?.no} (5,000 L to another site)`);

// ════ 2. browser: the admin creates the two portal accounts from «المستخدمون والصلاحيات» ════════════════════════════════
const browser = await pw.chromium.launch();
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
async function open(viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [], api = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) api.push({ path: u.pathname, status: r.status() }); });
  return { ctx, page, errors, api };
}
const A = await open();
await A.page.goto(B + '/login');
await A.page.fill('#u', 'admin'); await A.page.fill('#p', PASS); await A.page.click('button.pri');
await A.page.waitForSelector('#code'); await A.page.fill('#code', await nextCode('admin')); await A.page.click('button.pri');
await A.page.waitForSelector('aside.side nav', { state: 'attached', timeout: 20000 });
await A.page.goto(B + '/users');
await A.page.waitForSelector('#new-user select[name=role]');
const roleOpts = await A.page.locator('#new-user select[name=role] option').allTextContents();
ok(roleOpts.includes('ناقل (بوابة)') && roleOpts.includes('مقاول (بوابة)'), `the role list offers «ناقل (بوابة)» and «مقاول (بوابة)»`, roleOpts);
const PW = `Portal-Web-${tag}-2026x`, carrierUser = `pcarrier.${tag}`, contractorUser = `pcontractor.${tag}`;
async function createUser(username, display, role, bind) {
  await A.page.fill('#new-user input[name=username]', username); await A.page.fill('#new-user input[name=displayName]', display); await A.page.fill('#new-user input[name=password]', PW);
  await A.page.selectOption('#new-user select[name=role]', role);
  await bind();
  await A.page.click('#new-user button[type=submit]');
  for (let i = 0; i < 40 && !(await G(admin, '/api/users')).j.some?.(u => u.username === username); i++) await A.page.waitForTimeout(250);
  await A.page.waitForSelector('.okmsg, .err', { timeout: 15000 });
  return (await A.page.locator('.okmsg, .err').last().textContent()) ?? '';
}
await A.page.selectOption('#new-user select[name=role]', 'Carrier');
ok(await A.page.locator('#new-user select[name=driverId]').count() === 0 && await A.page.locator('#new-user [data-scope=carrier]').count() === 1, 'choosing «ناقل (بوابة)» hides the driver link and asks for the carrier');
let t = await createUser(carrierUser, `مشرف ${cr.name}`, 'Carrier', async () => { await A.page.waitForSelector(`#new-user select[name=carrierId] option[value="${cr.id}"]`, { state: 'attached' }); await A.page.selectOption('#new-user select[name=carrierId]', cr.id); });
ok(t.includes('أُنشئ حساب البوابة'), `carrier account created from the web: ${t.trim()}`);
await A.page.selectOption('#new-user select[name=role]', 'Contractor');
t = await createUser(contractorUser, 'مهندس الموقع (المقاول)', 'Contractor', async () => { const cb = A.page.locator(`#new-user input[name=siteIds][value="${C1.id}"]`); await cb.waitFor({ state: 'attached' }); await cb.check(); });
ok(t.includes('أُنشئ حساب البوابة'), `contractor account created from the web: ${t.trim()}`);
const users = (await G(admin, '/api/users')).j;
const uc = users.find(u => u.username === carrierUser), uk = users.find(u => u.username === contractorUser);
ok(uc?.role === 'Carrier' && uc.carrierId === cr.id && uc.permissions.length === 0, 'stored: carrier role, bound to the carrier, no office permission', uc);
ok(uk?.role === 'Contractor' && uk.siteIds?.length === 1 && uk.siteIds[0] === C1.id && uk.permissions.length === 0, 'stored: contractor role, bound to its one site, no office permission', uk);
await A.page.fill('input[aria-label="تصفية المستخدمين"]', `pcarrier.${tag}`);
await A.page.waitForTimeout(500);
ok(/بوابة الناقل/.test(await A.page.locator(`tr[data-user="${carrierUser}"]`).textContent()), 'the users list shows the portal binding instead of permissions');
await A.page.locator(`tr[data-user="${carrierUser}"]`).click();
await A.page.waitForSelector('.ds-drawer, [role=dialog]');
ok(await A.page.locator('.perm-group').count() === 0 && await A.page.locator('[role=dialog] select[name=carrierId]').count() === 1, 'editing a portal account shows its carrier, not the permission grid');
await A.page.keyboard.press('Escape');
await A.ctx.close();

// ════ 3. portal sign-in (first time: enrol two-step verification in the browser) ══════════════════════════════════════════
async function portalLogin(username, viewport) {
  const s = await open(viewport);
  await s.page.goto(B + '/login');
  await s.page.fill('#u', username); await s.page.fill('#p', PW); await s.page.click('button.pri');
  await s.page.waitForSelector('#code');
  const secret = (await s.page.locator('.secret').textContent()).trim();
  await s.page.fill('#code', totp(secret, Math.floor(Date.now() / 30000))); await s.page.click('button.pri');
  await s.page.waitForSelector('.codes'); await s.page.click('button:has-text("حفظتها")');
  await s.page.waitForSelector('.pt-nav', { timeout: 20000 });
  await s.page.waitForTimeout(800);
  return s;
}
const officeCalls = (s) => s.api.filter(x => !/^\/api\/(portal\/|me$|auth\/)/.test(x.path));
const forbidden = (s) => s.api.filter(x => x.status === 403);
async function noOffice(s, who) {
  const p = s.page;
  ok(await p.locator('aside.side, .topbar, #side-menu').count() === 0, `${who}: no office shell (side menu, top bar)`);
  ok(!(await p.locator('body').textContent()).includes('لوحة عملي'), `${who}: «لوحة عملي» never shown`);
}
async function wide(p, label) {
  const w = await p.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 390, `${label}: no horizontal scroll at 390 px (page width ${w})`);
}
async function navTo(p, label) { await p.click(`.pt-nav a:has-text("${label}")`); await p.waitForLoadState('networkidle'); await p.waitForTimeout(300); }

const C = await portalLogin(carrierUser);
let p = C.page;
ok(new URL(p.url()).pathname === '/portal/orders', `carrier lands on «طلباتي» (${new URL(p.url()).pathname})`);
const cNav = (await p.locator('.pt-nav a').allTextContents()).map(x => x.trim());
ok(JSON.stringify(cNav) === JSON.stringify(['طلباتي', 'رحلاتي', 'التسليم بين المراحل', 'فواتيري ومدفوعاتي']), `carrier nav: ${cNav.join(' · ')}`);
ok((await p.locator('[data-account]').textContent()).includes(cr.name), 'carrier header names its company');
await noOffice(C, 'carrier');

// ── «طلباتي»: accept O1, decline O2 (reason required) ──
const row = (no) => p.locator(`tr[data-no="${no}"]`);
await row(O1.no).waitFor();
ok(await row(O1.no).getAttribute('data-answer') === 'pending' && await row(O2.no).getAttribute('data-answer') === 'pending', 'both orders wait for an answer («انتظار»)');
ok((await row(O1.no).textContent()).includes('560.00'), 'the order shows the carrier its own expected amount (8,000 × 0.07 = 560)');
await shot(p, 'carrier-orders-light');
await row(O1.no).locator('[data-act=accept]').click();
await p.waitForSelector(`tr[data-no="${O1.no}"][data-answer=accepted]`);
ok((await row(O1.no).locator('[data-answer]').first().textContent()).includes('مقبول'), `${O1.no} accepted from the portal («مقبول»)`);
await row(O2.no).locator('[data-act=decline]').click();
await p.click('[data-act=confirm-decline]');
ok((await p.locator('[role=dialog] .err').textContent()).includes('اكتب سبب الاعتذار'), 'declining without a reason is refused on the page');
await p.fill('[role=dialog] textarea[name=reason]', 'لا تتوفر شاحنة في الموعد المطلوب');
await p.click('[data-act=confirm-decline]');
await p.waitForSelector(`tr[data-no="${O2.no}"][data-answer=declined]`);
ok((await row(O2.no).textContent()).includes('لا تتوفر شاحنة'), `${O2.no} declined with its reason («معتذر»)`);
const supN = JSON.stringify((await G(sup, '/api/notifications')).j);
ok(supN.includes(`قبل الناقل «${cr.name}» الطلب ${O1.no}`) && supN.includes(`اعتذر الناقل «${cr.name}» عن الطلب ${O2.no}: لا تتوفر شاحنة`), 'operations are notified of both answers (with the reason)');
await p.click('.ds-stabs button:has-text("معتذر")');
ok(await p.locator('tbody tr').count() === 1, 'the «معتذر» tab lists the declined order only');
await p.goto(B + '/portal/sites'); await p.waitForSelector('.pt-nav');
ok(new URL(p.url()).pathname === '/portal/orders', 'a contractor page is not offered to the carrier (back to «طلباتي»)');
await p.goto(B + '/dashboard'); await p.waitForSelector('.pt-nav');
ok(new URL(p.url()).pathname === '/portal/orders' && await p.locator('aside.side').count() === 0, 'an office address opens the portal, not the office');

// ════ 4. the order is executed (API): dispatch on the carrier truck, drive, approve, tank issues, bill, certificate, its invoice ═══
const tank = (await P(admin, `/api/sites/${C1.id}/tanks`, { name: `خزان البوابة ${tag}`, product: 'ديزل', capacity: 50000, safetyLevel: 8000, dailyUsage: 1500, isActive: true })).j;
await PUT(admin, `/api/orders/${O1.id}/tank`, { tankId: tank.id });
await attachRequiredDocs(sup, O1.id);
const disp = (await P(sup, `/api/orders/${O1.id}/trips`, { vehicleId: V2.id, stationId: aramco.id, sourceRef: `AR-${tag}`, qty: 8000 })).j;
const trip = disp.tripId;
const steps = [
  await P(d2, `/api/trips/${trip}/load`, { vehicleId: V2.id, qty: 8000, docNo: `ARM-${tag}`, odometer: 1000, meterStart: meter, meterEnd: meter + 8000, capturedAt: new Date().toISOString() }),
  await P(d2, `/api/trips/${trip}/depart`),
  await P(d2, `/api/trips/${trip}/arrive`, { location: C1.site, lat: 26.95, lng: 49.57 }),
  await P(d2, `/api/trips/${trip}/unload`, { sealsOk: true }),
];
meter += 8000;
steps.push(await P(d2, `/api/trips/${trip}/deliver`, { meterBefore: meter, meterAfter: meter + 7998, ticketNo: `TK-${tag}`, received: 7998, leftInTank: 0, returned: 0, receiptNo: `RC-${tag}`, hasMoreStops: false, capturedAt: new Date().toISOString() }));
ok(trip && steps.every(s => s.s === 200), `trip ${disp.tripNo} on ${V2.plate}: loaded 8,000, delivered 7,998 (meter = receipt RC-${tag})`, steps.find(s => s.s !== 200)?.j);
let ap = await P(sup, `/api/trips/${trip}/approve`, { note: 'مطابق' });
if (ap.s !== 200) ap = await P(sup, `/api/trips/${trip}/resolve`, { note: 'مطابق للسند' });
ok(ap.s === 200, 'operations approve the trip', ap.j);
for (const [q, e, m] of [[600, 'مولد 3', 1200], [450, 'مولد 3', 1215], [900, 'حفار 12', 5400]])
  await P(admin, `/api/sites/${C1.id}/tanks/${tank.id}/movements`, { kind: 'Issue', qty: q, equipment: e, equipmentMeter: m, receivedBy: 'مشغل المعدة', ref: `SR-${m}` });
const bill = (await P(admin, '/api/carrier-bills', { carrierId: cr.id, supplierInvoiceNo: `INV-${tag}`, date: today, vatRate: 0.15, lines: [{ tripId: trip, amount: 560 }] })).j;
await P(admin, `/api/carrier-bills/${bill.id}/approve`, { note: 'مطابق' });
const pb = await P(admin, `/api/carrier-bills/${bill.id}/pay`, { amount: 300, method: 'تحويل', ref: `TRX-${tag}` });
ok(bill?.no && pb.s === 200, `carrier bill ${bill?.no} 560 + VAT = 644, approved, 300 paid`, pb.j);
let cert = await P(admin, '/api/certificates', { contractId: ct.id, periodFrom: monthStart, periodTo: today, reviewerName: 'م. سارة', reviewerOrg: 'مكتب الاستشاري' });
const certId = cert.j?.certificate?.id;
const sub = await P(admin, `/api/certificates/${certId}/submit`, { note: 'نرجو الاعتماد' });
const lines = sub.j?.groups?.flatMap(g => g.lines) ?? [];
const dec = await P(admin, `/api/certificates/${certId}/decide`, { lines: lines.map(l => ({ lineId: l.id, approve: true })) });
ok(cert.s === 200 && sub.s === 200 && dec.s === 200 && dec.j.certificate.totals.approved === 1500, `certificate ${cert.j?.certificate?.no}: 1 trip × 1,500 sent and approved`, dec.j ?? cert.j);
// the trip is billed through its certificate (v1.9: a certified trip never goes on the order invoice, and the other way round)
const inv = (await P(admin, `/api/certificates/${certId}/invoice`)).j, iss = (await P(admin, `/api/invoices/${inv.id}/issue`)).j;
await P(admin, `/api/invoices/${inv.id}/collect`, { amount: 500, method: 'تحويل' });
ok(iss?.no && inv.certificateId === certId, `customer invoice ${iss?.no} drafted from the certificate and issued (${iss?.total}), 500 collected`);

// ════ 5. carrier: the trip and the bill ════════════════════════════════════════════════════════════════════════════════
await navTo(p, 'رحلاتي');
await p.waitForSelector(`tr[data-trip="${disp.tripNo}"]`);
const tr = await p.locator(`tr[data-trip="${disp.tripNo}"]`).textContent();
ok(tr.includes('560.00') && tr.includes(bill.no) && tr.includes('7,998'), `«رحلاتي»: ${disp.tripNo} delivered 7,998 L, due 560, in bill ${bill.no}`, tr);
ok(near(num(await p.locator('[data-total=amount] [data-value]').textContent()), 560) && num(await p.locator('[data-total=trips] [data-value]').textContent()) === 1, 'period totals: 1 trip, 560 due');
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-act=excel]')]);
const f1 = `${SHOTS}/carrier-trips.xlsx`; await dl.saveAs(f1);
ok(isXlsx(f1), `Excel of the trips downloaded (${dl.suggestedFilename()}, ${statSync(f1).size} bytes)`);
await shot(p, 'carrier-trips-light');
await navTo(p, 'فواتيري ومدفوعاتي');
const bc = p.locator(`[data-bill="${bill.no}"]`); await bc.waitFor();
const bv = async (k) => num(await bc.locator(`[data-v=${k}]`).textContent());
ok(near(await bv('total'), 644) && near(await bv('paid'), 300) && near(await bv('remaining'), 344), `bill ${bill.no}: total 644, paid 300, remaining 344`);
ok(await bc.locator('tr[data-payment]').count() === 1 && (await bc.textContent()).includes(`TRX-${tag}`), 'the payment is listed with its reference');
await officialPdf(p, bc, bill.no, `bill ${bill.no}`);
await shot(p, 'carrier-bills-light');
ok(officeCalls(C).length === 0, `carrier pages call /api/portal only (no office endpoint): ${[...new Set(officeCalls(C).map(x => x.path))].join(', ') || 'none'}`);
ok(forbidden(C).length === 0, `no 403 answer on the carrier pages (${forbidden(C).map(x => x.path).join(', ') || 'none'})`);
ok(C.errors.length === 0, `no console errors on the carrier pages${C.errors.length ? ': ' + C.errors.join(' | ') : ''}`);
// dark + phone
await p.click('.theme-t');
for (const [l, n] of [['طلباتي', 'orders'], ['رحلاتي', 'trips'], ['فواتيري ومدفوعاتي', 'bills']]) { await navTo(p, l); await shot(p, `carrier-${n}-dark`); }
await p.setViewportSize({ width: 390, height: 844 });
for (const [l, n] of [['طلباتي', 'orders'], ['رحلاتي', 'trips'], ['فواتيري ومدفوعاتي', 'bills']]) { await navTo(p, l); await wide(p, `carrier «${l}»`); await shot(p, `carrier-${n}-390-dark`); }
await p.click('.theme-t'); await navTo(p, 'طلباتي'); await shot(p, 'carrier-orders-390-light');
ok(C.errors.length === 0, `carrier: still no console errors after theme and phone checks${C.errors.length ? ': ' + C.errors.join(' | ') : ''}`);
await p.click('.pt-out'); await p.waitForURL(/\/login/);
ok(true, 'carrier signs out');
await C.ctx.close();

// ════ 6. contractor ════════════════════════════════════════════════════════════════════════════════════════════════════
const K = await portalLogin(contractorUser);
p = K.page;
ok(new URL(p.url()).pathname === '/portal/sites', `contractor lands on «مواقعي» (${new URL(p.url()).pathname})`);
const kNav = (await p.locator('.pt-nav a').allTextContents()).map(x => x.trim());
ok(JSON.stringify(kNav) === JSON.stringify(['مواقعي', 'التوريدات', 'تكلفة المواقع', 'عروض الأسعار', 'المستخلصات', 'القابلة للإرجاع']), `contractor nav: ${kNav.join(' · ')}`);
ok((await p.locator('[data-account]').textContent()).includes(C1.name), 'contractor header names its site');
await noOffice(K, 'contractor');
const site = p.locator(`[data-site="${C1.name}"]`); await site.waitFor();
const tk = site.locator(`[data-tank="${tank.name}"]`);
ok(near(num(await tk.locator('[data-balance]').textContent()), 7998 - 1950, 1), `«مواقعي»: tank «${tank.name}» balance ${await tk.locator('[data-balance]').textContent()} L (7,998 received − 1,950 issued)`);
ok(await tk.getAttribute('data-low') === '1' && await p.locator('.pt-warn').count() === 1, 'balance under the safety level (8,000): the tank and the page warn');
await shot(p, 'contractor-sites-light');
await site.locator('[data-act=open-site]').click();
await p.waitForSelector('[data-equation]');
const eq = p.locator(`[data-tank="${tank.name}"] [data-equation]`);
ok(near(num(await eq.locator('[data-term=received] b').textContent()), 7998) && near(num(await eq.locator('[data-term=issued] b').textContent()), 1950) && near(num(await eq.locator('[data-term=closing] b').textContent()), 6048),
  `balance equation: + received 7,998 − issued 1,950 = closing 6,048 (${(await eq.textContent()).replace(/\s+/g, ' ')})`);
const rc = p.locator(`tr[data-receipt="${disp.tripNo}"]`);
ok(await rc.count() === 1 && await rc.locator('[data-check=ok]').count() === 1 && (await rc.textContent()).includes(`RC-${tag}`), `receipt ${disp.tripNo}: meter 7,998 = receipt RC-${tag}`);
const gen = p.locator('tr[data-equipment="مولد 3"]');
ok(near(num(await gen.locator('[data-lpu]').textContent()), 30) && (await gen.textContent()).includes('1,050'), '«الاستهلاك حسب المعدة»: مولد 3 1,050 L, 30 L per hour');
ok(await p.locator('tr[data-equipment="حفار 12"]').count() === 1, '«حفار 12» listed too');
await shot(p, 'contractor-site-light');
await navTo(p, 'التوريدات');
const dr = p.locator(`tr[data-trip="${disp.tripNo}"]`); await dr.waitFor();
ok((await dr.textContent()).includes('7,998') && await dr.locator('[data-check=ok]').count() === 1 && !(await p.locator('main').textContent()).includes(cr.name), `«التوريدات»: ${disp.tripNo} 7,998 L, meter = receipt; the carrier is not shown`);
await shot(p, 'contractor-deliveries-light');
await navTo(p, 'تكلفة المواقع');
const cs = p.locator(`tr[data-site="${C1.name}"]`); await cs.waitFor();
const perL = Math.round(iss.total / 7998 * 10000) / 10000;
ok(near(num(await cs.locator('[data-per-liter]').textContent()), perL, 0.0001) && (await cs.textContent()).includes(Number(iss.total).toLocaleString('en-US', { minimumFractionDigits: 2 })), `«تكلفة المواقع»: ${C1.name} invoiced ${iss.total}, ${perL} SAR per litre`);
ok(await p.locator(`tr[data-invoice="${iss.no}"]`).count() === 1, `invoice ${iss.no} listed`);
await officialPdf(p, p.locator(`tr[data-invoice="${iss.no}"]`), iss.no, `invoice ${iss.no}`);
const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('[data-act=excel]')]);
const f2 = `${SHOTS}/site-costs.xlsx`; await dl2.saveAs(f2);
ok(isXlsx(f2), `Excel of cost per site downloaded (${dl2.suggestedFilename()}, ${statSync(f2).size} bytes)`);
await shot(p, 'contractor-costs-light');
await navTo(p, 'المستخلصات');
const certNo = cert.j.certificate.no;
await p.locator(`tr[data-no="${certNo}"]`).click();
await p.waitForSelector('[data-sum=approved]');
ok(near(num(await p.locator('[data-sum=approved]').textContent()), 1500) && near(num(await p.locator('[data-sum=after]').textContent()), 1500) && near(num(await p.locator('[data-total=pending] [data-value]').textContent()), 0),
  `certificate ${certNo}: approved 1,500, pending 0, after changes 1,500`);
ok(await p.locator('.pj-trail li').count() >= 2 && await p.locator('[data-act=approve], [data-act=return], [data-act=submit], [data-act=approve-all]').count() === 0, 'approval trail shown; no decide or send button');
await officialPdf(p, p.locator('main'), certNo, `certificate ${certNo}`);
await shot(p, 'contractor-certificate-light');
// «عروض الأسعار»: the quote converted into O1 (to the contractor's site) is listed with its «PDF رسمي»; the one to the other site is not
await navTo(p, 'عروض الأسعار');
await p.waitForSelector('tr[data-quote]');
const kQuotes = await p.locator('tr[data-quote]').evaluateAll(rs => rs.map(r => r.getAttribute('data-quote')));
const allQuotes = [(await G(admin, '/api/quotes')).j].map(j => Array.isArray(j) ? j : j.items ?? [])[0], mineQ = allQuotes.filter(q => q.customerId === C1.id && ['Approved', 'Converted', 'Expired'].includes(q.status)).map(q => q.no);
ok(kQuotes.length === mineQ.length && mineQ.every(n => kQuotes.includes(n)) && allQuotes.filter(q => q.customerId === S2.id).every(q => !kQuotes.includes(q.no)),
  `«عروض الأسعار»: ${kQuotes.join('، ')} (the offered quotes of its site; none of the other site)`);
await officialPdf(p, p.locator(`tr[data-quote="${kQuotes[0]}"]`), kQuotes[0], `quote ${kQuotes[0]}`);
await shot(p, 'contractor-quotes-light');
ok(officeCalls(K).length === 0, `contractor pages call /api/portal only: ${[...new Set(officeCalls(K).map(x => x.path))].join(', ') || 'none'}`);
ok(forbidden(K).length === 0, `no 403 answer on the contractor pages (${forbidden(K).map(x => x.path).join(', ') || 'none'})`);
ok(K.errors.length === 0, `no console errors on the contractor pages${K.errors.length ? ': ' + K.errors.join(' | ') : ''}`);
await p.click('.theme-t');
const kPages = [['مواقعي', 'sites'], ['التوريدات', 'deliveries'], ['تكلفة المواقع', 'costs'], ['عروض الأسعار', 'quotes'], ['المستخلصات', 'certificates'], ['القابلة للإرجاع', 'returnables']];
for (const [l, n] of kPages) { await navTo(p, l); await shot(p, `contractor-${n}-dark`); }
await p.goto(`${B}/portal/sites/${C1.id}`); await p.waitForSelector('[data-equation]'); await shot(p, 'contractor-site-dark');
await p.goto(`${B}/portal/certificates/${certId}`); await p.waitForSelector('[data-sum=approved]'); await shot(p, 'contractor-certificate-dark');
await p.setViewportSize({ width: 390, height: 844 });
for (const [l, n] of kPages) { await navTo(p, l); await wide(p, `contractor «${l}»`); await shot(p, `contractor-${n}-390-dark`); }
await p.goto(`${B}/portal/sites/${C1.id}`); await p.waitForSelector('[data-equation]'); await wide(p, 'contractor site page'); await shot(p, 'contractor-site-390-dark');
await p.goto(`${B}/portal/certificates/${certId}`); await p.waitForSelector('[data-sum=approved]'); await wide(p, 'contractor certificate'); await shot(p, 'contractor-certificate-390-dark');
await p.click('.theme-t'); await p.goto(`${B}/portal/sites/${C1.id}`); await p.waitForSelector('[data-equation]'); await shot(p, 'contractor-site-390-light');
await p.goto(B + '/portal/orders'); await p.waitForSelector('.pt-nav');
ok(new URL(p.url()).pathname === '/portal/sites', 'a carrier page is not offered to the contractor (back to «مواقعي»)');
ok(K.errors.length === 0, `contractor: still no console errors after theme and phone checks${K.errors.length ? ': ' + K.errors.join(' | ') : ''}`);
await K.ctx.close();
await browser.close();
console.log(`\nportal-web: ${pass} passed, ${fail} failed · screenshots in ${SHOTS}`);
