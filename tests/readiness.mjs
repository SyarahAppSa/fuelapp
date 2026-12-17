// Assignment & fleet readiness (الإسناد وجاهزية الأسطول):
//  • trip classification: «رحلة جارية» / «حجز قادم» / «بانتظار الاعتماد» / «رحلة قديمة تحتاج إغلاقًا» in the trips list, the dispatch board and the truck file;
//    closing a stale trip with a reason (audited); a trip is never cancelled without a reason;
//  • server-side checks on dispatch (orders), POST /api/trips, handover and truck assignment, each blocked / allowed / override:
//    time conflict of the same tanker or the same driver (running trip: no override; scheduled booking: override), truck in the workshop (override),
//    truck «موقوفة / خارج الخدمة» (no override), driver on leave (no override), expired mandatory document (override);
//    the refusal names the cause and the conflicting trip no. / work order / document / leave; overrides need a reason and are audited;
//  • permissions and company isolation of the new endpoints.
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5101 node tests/readiness.mjs
import { call as rawCall, token, login } from './fuauth.mjs';
import { attachRequiredDocs } from './order-docs.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-4).toUpperCase();
const H = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const ksaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const ksaDay = (d) => { const x = new Date(ksaToday + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };

const admin = await token('admin'), sup = await token('supervisor'), d1 = await token('driver1'), gulf = await token('gulf.admin');
await call(admin, 'POST', '/api/users', { username: `rdview.${tag.toLowerCase()}`, displayName: 'مطلع الجاهزية', password: 'Readiness-Viewer-Pass-26', role: 'Custom', levels: { Ops: 'View', Assign: 'View' } });
const viewer = (await login(`rdview.${tag.toLowerCase()}`, 'Readiness-Viewer-Pass-26')).token;
ok(admin && sup && d1 && viewer && gulf, 'sign in admin, supervisor, driver1, a read-only viewer (Ops/Assign: View) and the other company');

// ── fixtures: three trucks with three drivers of our own, a customer order ────────────────────────────────────────
const mk = async (path, body) => (await P(admin, path, body)).j;
const [VA, VB, VC] = [await mk('/api/master/vehicles', { plate: `جا ${tag}1`, capacity: 30000 }), await mk('/api/master/vehicles', { plate: `جا ${tag}2`, capacity: 30000 }), await mk('/api/master/vehicles', { plate: `جا ${tag}3`, capacity: 30000 })];
const [DA, DB, DC] = [await mk('/api/master/drivers', { name: `سائق جاهزية أ ${tag}`, type: 'Aramco' }), await mk('/api/master/drivers', { name: `سائق جاهزية ب ${tag}`, type: 'Aramco' }), await mk('/api/master/drivers', { name: `سائق جاهزية ج ${tag}`, type: 'Aramco' })];
ok(VA?.id && VB?.id && VC?.id && DA?.id && DB?.id && DC?.id, 'three trucks and three drivers created');
for (const [v, d] of [[VA, DA], [VB, DB], [VC, DC]]) await P(admin, `/api/assignments/vehicles/${v.id}`, { driverId: d.id });
const customer = (await G(admin, '/api/master/customers')).j.find(c => c.name === 'مقاولات الجبيل');
const aramco = (await G(admin, '/api/master/stations')).j.find(s => s.type === 'Aramco');
const order = (await P(sup, '/api/orders', { customerId: customer.id, type: 'Transport', product: 'ديزل', qtyRequested: 500000, priority: 'Scheduled' })).j.order;
await attachRequiredDocs(sup, order.id);   // «أمر الشراء من العميل» is required before dispatch
ok(order?.id, 'customer order for the dispatches ' + order?.no);
let n = 0;
const dispatch = (body) => P(sup, `/api/orders/${order.id}/trips`, { stationId: aramco.id, sourceRef: `RD-${tag}-${++n}`, qty: 5000, ...body });
const newTrip = (body) => P(sup, '/api/trips', { customerId: customer.id, stationId: aramco.id, sourceRef: `RT-${tag}-${++n}`, product: 'ديزل', qtyRequested: 3000, ...body });
const tripAudit = async (id) => (await G(sup, `/api/trips/${id}`)).j.audit;
const runAs = async (id, vehicleId) => {   // load and depart (admin may act as the driver); the trucks of this test have no meter
  const l = await P(admin, `/api/trips/${id}/load`, { vehicleId, qty: 3000, docNo: `L-${id.slice(0, 6)}`, odometer: 1000 });
  await P(admin, `/api/trips/${id}/depart`);
  return l;
};

// ── 1. classification ────────────────────────────────────────────────────────────────────────────────────────────
let r = await dispatch({ vehicleId: VA.id, eta: H(24) });
const bookA = r.j;
ok(r.s === 200 && bookA.tripNo, `truck A booked for tomorrow (${bookA.tripNo})`);
let tv = (await G(sup, `/api/trips/${bookA.tripId}`)).j.view;
ok(tv.phase === 'upcoming' && tv.phaseLabel === 'حجز قادم', `a trip assigned and waiting to load, ETA in the future → «${tv.phaseLabel}»`);

r = await newTrip({ driverId: DC.id, vehicleId: VC.id });
const runC = r.j.trip;
ok(r.s === 200 && runC?.no, 'trip for truck C created ' + runC?.no);
r = await runAs(runC.id, VC.id);
tv = (await G(sup, `/api/trips/${runC.id}`)).j.view;
ok(r.s === 200 && tv.trip.status === 'EnRoute' && tv.phase === 'running' && tv.phaseLabel === 'رحلة جارية', `loaded and en route → «${tv.phaseLabel}»`);

r = await newTrip({ driverId: DA.id, vehicleId: VA.id, eta: H(-60) });
const oldA = r.j.trip;
ok(r.s === 200, 'an old booking (scheduled 60 h ago, never loaded) recorded ' + oldA?.no);
tv = (await G(sup, `/api/trips/${oldA.id}`)).j.view;
ok(tv.phase === 'stale' && tv.phaseLabel === 'رحلة قديمة تحتاج إغلاقًا' && tv.staleReason?.includes('بانتظار التحميل منذ'), `waiting to load 60 h after its time → «${tv.phaseLabel}» (${tv.staleReason})`);

r = await newTrip({ driverId: DB.id, vehicleId: VB.id });
const doneB = r.j.trip;
await runAs(doneB.id, VB.id);
await P(admin, `/api/trips/${doneB.id}/arrive`, { location: customer.site });
await P(admin, `/api/trips/${doneB.id}/unload`, { sealsOk: true });
r = await P(admin, `/api/trips/${doneB.id}/deliver`, { received: 3000, leftInTank: 0, returned: 0, receiptNo: `RC-${tag}`, hasMoreStops: false });
tv = (await G(sup, `/api/trips/${doneB.id}`)).j.view;
ok(['AwaitingApproval', 'UnderReview'].includes(tv.trip.status) && tv.phase === 'awaiting', `unloaded, not yet approved → «${tv.phaseLabel}»`);

let list = (await G(sup, `/api/trips?phase=stale&size=100`)).j;
ok(list.items.some(x => x.trip.id === oldA.id) && list.items.every(x => x.phase === 'stale'), 'trips list filters «رحلة قديمة تحتاج إغلاقًا»');
list = (await G(sup, `/api/trips?vehicleId=${VA.id}`)).j;
ok(list.phases?.upcoming >= 1 && list.phases?.stale >= 1 && list.items.every(x => x.trip.vehicleId === VA.id), `trips of truck A counted by phase: ${JSON.stringify(list.phases)}`);
list = (await G(sup, `/api/trips?phase=running&size=100`)).j;
ok(list.items.some(x => x.trip.id === runC.id) && !list.items.some(x => x.trip.id === bookA.tripId), 'a booking is not listed as a running trip');
ok((await G(sup, '/api/trips?phase=nonsense')).s === 400, 'unknown phase refused');

// closing stale trips
r = await P(sup, `/api/trips/${bookA.tripId}/close-stale`, { reason: 'تنظيف' });
ok(r.s === 400 && r.j.error?.includes('حجز قادم') && r.j.error?.includes(bookA.tripNo), 'a current booking cannot be closed as stale: ' + r.j.error);
ok((await P(sup, `/api/trips/${oldA.id}/close-stale`, {})).s === 400, 'closing a stale trip without a reason refused');
ok((await P(viewer, `/api/trips/${oldA.id}/close-stale`, { reason: 'تنظيف قديم' })).s === 403, 'viewer cannot close stale trips (403)');
r = await P(sup, `/api/trips/${oldA.id}/close-stale`, { reason: 'لم يتم التحميل وأُعيد جدولة الطلب' });
ok(r.s === 200 && r.j.trip.status === 'Cancelled' && r.j.phase === 'closed', 'stale booking never loaded → cancelled');
let au = await tripAudit(oldA.id);
ok(au.some(x => x.action === 'إغلاق رحلة قديمة (إلغاء)' && x.detail?.includes('أُعيد جدولة') && x.detail?.includes('بانتظار التحميل منذ')), 'closure audited with the reason and why it was stale');
r = await newTrip({ driverId: DA.id, vehicleId: VA.id });
ok((await P(sup, `/api/trips/${r.j.trip?.id}/cancel`, {})).s === 400, 'a trip is never cancelled without a reason');
ok((await P(sup, `/api/trips/${r.j.trip?.id}/cancel`, { note: 'أُدخل بالخطأ' })).j.trip?.status === 'Cancelled', 'cancel with a reason works');

// ── 2. time conflicts: same tanker / same driver ────────────────────────────────────────────────────────────────
r = await dispatch({ vehicleId: VA.id, eta: H(27) });
ok(r.s === 400 && r.j.blocks?.[0]?.code === 'booking-conflict' && r.j.error?.includes(bookA.tripNo) && r.j.error?.includes(VA.plate) && r.j.overridable,
  'same tanker, overlapping time → refused naming the booked trip: ' + r.j.error);
r = await dispatch({ vehicleId: VA.id, eta: H(40) });
ok(r.s === 200, 'same tanker after the booking ends (no overlap) → allowed');
r = await dispatch({ vehicleId: VB.id, driverId: DA.id, eta: H(23) });
ok(r.s === 400 && r.j.blocks?.some(b => b.code === 'booking-conflict' && b.ref === bookA.tripNo) && r.j.error?.includes(DA.name), 'same driver on another truck at an overlapping time → refused: ' + r.j.error);
r = await dispatch({ vehicleId: VA.id, eta: H(26), overrideReason: 'العميل قدّم الموعد — موافقة مدير التشغيل' });
const overA = r.j;
ok(r.s === 200 && overA.warnings?.some(w => w.startsWith('تجاوز:') && w.includes(bookA.tripNo)), 'booking conflict overridden with a written reason');
au = await tripAudit(overA.tripId);
ok(au.some(x => x.action === 'تجاوز موانع الإسناد' && x.detail?.includes('موافقة مدير التشغيل') && x.detail?.includes(bookA.tripNo)), 'override audited on the trip with reason and the conflicting trip');
const hub = (await G(sup, `/api/orders/${order.id}`)).j;
ok(hub.history.some(h => h.action === 'تجاوز موانع الإسناد' && h.detail?.includes(bookA.tripNo)), 'override audited on the order too');

r = await dispatch({ vehicleId: VC.id, eta: H(2) });
ok(r.s === 400 && r.j.blocks?.[0]?.code === 'running-conflict' && r.j.error?.includes(runC.no) && r.j.error?.includes('رحلة جارية') && !r.j.overridable && r.j.error?.includes('لا يقبل هذا المانع التجاوز'),
  'tanker in a running trip, new trip within its time → refused: ' + r.j.error);
r = await dispatch({ vehicleId: VC.id, eta: H(2), overrideReason: 'ضروري' });
ok(r.s === 400 && r.j.blocks?.[0]?.code === 'running-conflict', 'a running-trip conflict cannot be overridden');
r = await dispatch({ vehicleId: VC.id });
ok(r.s === 200 && r.j.warnings?.some(w => w.includes(runC.no) && w.includes('رحلة جارية')), 'without an ETA the trip is queued after the running one (warning names it)');
r = await newTrip({ driverId: DC.id, vehicleId: VA.id, eta: H(1) });
ok(r.s === 400 && r.j.blocks?.some(b => b.code === 'running-conflict' && b.ref === runC.no) && r.j.error?.includes(DC.name), 'POST /api/trips: driver busy in a running trip on another truck → refused: ' + r.j.error);

// ── 3. truck in the workshop ────────────────────────────────────────────────────────────────────────────────────
const wo = (await P(admin, '/api/custody/workorders', { vehicleId: VB.id, type: 'صيانة فرامل', description: 'تغيير فحمات الفرامل' })).j;
ok(wo?.no, 'work order opened on truck B ' + wo?.no);
r = await newTrip({ driverId: DB.id, vehicleId: VB.id });
ok(r.s === 400 && r.j.blocks?.[0]?.code === 'maintenance' && r.j.error?.includes(wo.no) && r.j.error?.includes('في الصيانة') && r.j.overridable, 'POST /api/trips on a truck with an open work order → refused naming it: ' + r.j.error);
r = await dispatch({ vehicleId: VB.id });
ok(r.s === 400 && r.j.error?.includes(wo.no), 'dispatch on it refused too');
r = await dispatch({ vehicleId: VB.id, overrideReason: 'أمر صيانة بسيط لا يمنع التشغيل' });
ok(r.s === 200, 'workshop override with a reason → allowed');
au = await tripAudit(r.j.tripId);
ok(au.some(x => x.action === 'تجاوز موانع الإسناد' && x.detail?.includes(wo.no)), 'workshop override audited');
await P(admin, `/api/custody/workorders/${wo.id}/close`, { note: 'تم' });
let chk = (await G(sup, `/api/readiness/check?vehicleId=${VB.id}`)).j;
ok(!chk.blocks?.some(b => b.code === 'maintenance'), 'work order closed → no longer blocks');

// ── 4. truck suspended / out of service ────────────────────────────────────────────────────────────────────────
ok((await P(d1, `/api/readiness/vehicles/${VB.id}/status`, { status: 'Suspended', reason: 'x x x' })).s === 403, 'driver cannot change a truck status (403)');
ok((await P(sup, `/api/readiness/vehicles/${VB.id}/status`, { status: 'Suspended' })).s === 400, 'status change without a reason refused');
r = await P(sup, `/api/readiness/vehicles/${VB.id}/status`, { status: 'Suspended', reason: 'مخالفة سلامة — بانتظار الفحص' });
ok(r.s === 200 && r.j?.statusLabel === 'موقوفة', 'supervisor suspends truck B with a reason');
r = await dispatch({ vehicleId: VB.id, overrideReason: 'محاولة تجاوز' });
ok(r.s === 400 && r.j.blocks?.[0]?.code === 'vehicle-status' && r.j.error?.includes('«موقوفة»') && r.j.error?.includes('مخالفة سلامة') && !r.j.overridable, 'suspended truck → refused, even with an override reason: ' + r.j.error);
r = await P(sup, `/api/assignments/vehicles/${VB.id}`, { driverId: DA.id });
ok(r.s === 400 && r.j.error?.includes('موقوفة'), 'a suspended truck cannot be assigned to another driver: ' + r.j.error);
let board = (await G(sup, '/api/dispatch')).j;
let tb = board.trucks.find(t => t.id === VB.id);
ok(tb?.states?.includes('موقوفة') && !tb.available && tb.blocked, 'dispatch board marks it «موقوفة»');
r = await P(sup, `/api/readiness/vehicles/${VC.id}/status`, { status: 'OutOfService', reason: 'عطل محرك' });
ok(r.s === 400 && r.j.error?.includes(runC.no), 'a truck in a running trip cannot be taken out of service: ' + r.j.error);
r = await P(sup, `/api/readiness/vehicles/${VB.id}/status`, { status: 'Active', reason: 'اجتاز الفحص' });
ok(r.s === 200 && r.j.statusLabel === 'في الخدمة', 'back in service');
let vf = (await G(sup, `/api/readiness/vehicles/${VB.id}`)).j;
ok(vf.history?.length === 2 && vf.history[0].newValue === 'Active' && vf.history[1].detail.includes('مخالفة سلامة'), 'status changes audited (old → new, reason)');

// ── 5. driver on leave ──────────────────────────────────────────────────────────────────────────────────────────
ok((await P(viewer, '/api/readiness/leaves', { driverId: DB.id, from: ksaDay(0), to: ksaDay(2), kind: 'إجازة سنوية' })).s === 403, 'viewer cannot record a leave (403)');
ok((await P(sup, '/api/readiness/leaves', { driverId: DB.id, from: ksaDay(2), to: ksaDay(0), kind: 'إجازة سنوية' })).s === 400, 'leave ending before it starts refused');
r = await P(sup, '/api/readiness/leaves', { driverId: DB.id, from: ksaDay(0), to: ksaDay(2), kind: 'إجازة سنوية', note: 'سفر' });
const leave = r.j.leave ?? {};
ok(r.s === 200 && leave.id, 'leave of driver B recorded (today → +2 days)');
ok((await P(sup, '/api/readiness/leaves', { driverId: DB.id, from: ksaDay(1), to: ksaDay(4), kind: 'إجازة مرضية' })).s === 400, 'overlapping leave refused');
r = await dispatch({ vehicleId: VB.id, eta: H(3), overrideReason: 'محاولة' });
ok(r.s === 400 && r.j.blocks?.some(b => b.code === 'driver-leave') && r.j.error?.includes(`في إجازة سنوية من ${ksaDay(0)} إلى ${ksaDay(2)}`) && r.j.error?.includes(DB.name) && !r.j.overridable,
  'driver on leave → refused with the leave dates, no override: ' + r.j.error);
r = await dispatch({ vehicleId: VB.id, eta: H(24 * 5) });
ok(r.s === 200, 'after the leave → allowed');
r = await P(sup, `/api/trips/${runC.id}/handover`, { toDriverId: DB.id, note: 'تبديل', meterReading: 0, remaining: 3000 });
ok(r.s === 400 && r.j.error?.includes('لا يمكن نقل الرحلة') && r.j.error?.includes('إجازة'), 'handover to a driver on leave refused: ' + r.j.error);
r = await P(sup, `/api/assignments/vehicles/${VA.id}`, { driverId: DB.id });
ok(r.s === 400 && r.j.error?.includes('إجازة'), 'truck assignment to a driver on leave refused');
board = (await G(sup, '/api/dispatch')).j;
const bd = board.drivers.find(d => d.id === DB.id);
ok(bd?.states?.includes('إجازة سنوية') && !bd.available && bd.onLeave, 'dispatch board shows the driver on leave');
ok([].concat((await G(sup, `/api/readiness/leaves?driverId=${DB.id}`)).j).some(x => x?.id === leave.id && x.current), 'leaves list');
r = await P(sup, `/api/readiness/leaves/${leave.id}/cancel`, { reason: 'ألغى السائق الإجازة' });
ok(r.s === 200 && r.j.cancelledAt, 'leave cancelled with a reason');
chk = (await G(sup, `/api/readiness/check?vehicleId=${VB.id}`)).j;
ok(!chk.blocks?.some(b => b.code === 'driver-leave'), 'cancelled leave no longer blocks');

// ── 6. expired mandatory document ───────────────────────────────────────────────────────────────────────────────
const meta = (await G(admin, '/api/documents/meta')).j;
const licence = meta.types.find(t => t.name === 'رخصة القيادة');
const expired = ksaDay(-5);
ok((await P(admin, '/api/documents', { typeId: licence.id, ownerId: DA.id, number: `LIC-${tag}`, expiry: expired })).s === 200, 'licence of driver A registered, expired 5 days ago');
r = await newTrip({ driverId: DA.id, vehicleId: VA.id, eta: H(24 * 4) });
ok(r.s === 400 && r.j.error === `لا يمكن إسناد الرحلة: وثيقة «رخصة القيادة» للسائق ${DA.name} منتهية بتاريخ ${expired}. للإسناد رغم ذلك اكتب سبب التجاوز.` && r.j.blocks?.[0]?.code === 'doc-expired',
  'POST /api/trips with an expired licence → refused naming type, driver and expiry: ' + r.j.error);
r = await newTrip({ driverId: DA.id, vehicleId: VA.id, eta: H(24 * 4), overrideReason: 'التجديد قيد الإصدار' });
ok(r.s === 200, 'override with a reason → allowed');
au = await tripAudit(r.j.trip?.id);
ok(au.some(x => x.action === 'تجاوز جاهزية الوثائق' && x.detail?.includes('التجديد قيد الإصدار') && x.detail?.includes('«رخصة القيادة»')), 'document override audited on the trip');

// ── 7. handover: receiving driver busy ─────────────────────────────────────────────────────────────────────────
const runB = (await newTrip({ driverId: DB.id, vehicleId: VB.id })).j.trip;
await runAs(runB.id, VB.id);
r = await P(sup, `/api/trips/${runC.id}/handover`, { toDriverId: DB.id, note: 'تبديل', meterReading: 0, remaining: 3000 });
ok(r.s === 400 && r.j.blocks?.some(b => b.code === 'running-conflict' && b.ref === runB.no), 'handover to a driver in another running trip refused: ' + r.j.error);
r = await P(sup, `/api/assignments/vehicles/${VC.id}`, { driverId: DB.id });
ok(r.s === 400 && r.j.error?.includes(runC.no) && r.j.error?.includes('نقل الطلب'), 'truck in a running trip cannot be re-assigned to another driver: ' + r.j.error);

// ── 8. truck file, board and pre-check ─────────────────────────────────────────────────────────────────────────
vf = (await G(sup, `/api/readiness/vehicles/${VA.id}`)).j;
ok(vf.vehicle?.plate === VA.plate && vf.counts?.upcoming >= 2 && vf.trips.every(t => ['running', 'upcoming', 'awaiting', 'stale'].includes(t.phase)) && vf.closed.some(t => t.id === oldA.id),
  `truck file classifies its trips ${JSON.stringify(vf?.counts)}, closed ones apart`);
board = (await G(sup, '/api/dispatch')).j;
const ta = board.trucks.find(t => t.id === VA.id), tc = board.trucks.find(t => t.id === VC.id);
ok(ta?.available && ta.states.some(s => /حجز|حجوزات/.test(s)) && !ta.states.includes('رحلة جارية'), `truck A with bookings only is still available: ${ta?.states?.join('، ')}`);
ok(!tc?.available && tc.states.includes('رحلة جارية') && tc.runningTrip === runC.no, 'truck C shows «رحلة جارية» ' + tc?.runningTrip);
chk = (await G(sup, `/api/readiness/check?vehicleId=${VA.id}&eta=${encodeURIComponent(H(25))}`)).j;
ok(chk.blocked && chk.blocks?.some(b => b.code === 'booking-conflict') && chk.message?.includes(bookA.tripNo), 'pre-check (for the web form) returns the same causes');
ok((await G(d1, `/api/readiness/check?vehicleId=${VA.id}`)).s === 403, 'driver cannot use the pre-check (403)');

// ── 9. times sent as Saudi local time (+03:00) by the dashboard forms ─────────────────────────────────────────────
const ksaLocal = (h) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Riyadh', dateStyle: 'short', timeStyle: 'short' }).format(new Date(Date.now() + h * 3600e3)).replace(' ', 'T') + ':00+03:00';
r = await P(sup, '/api/orders', { customerId: customer.id, type: 'Transport', product: 'ديزل', qtyRequested: 1000, priority: 'Scheduled', requestedFrom: ksaLocal(1), requestedTo: ksaLocal(48) });
ok(r.s === 200 && r.j.order?.id, 'order with a delivery window in +03:00 (as the orders form sends it) is saved, not a 500: ' + r.s);
r = await dispatch({ vehicleId: VC.id, eta: ksaLocal(24 * 8) });
ok(r.s === 200, 'dispatch with an ETA in +03:00 (as the dispatch board sends it) is saved: ' + r.s);
r = await dispatch({ vehicleId: VC.id, eta: ksaLocal(24 * 8 + 2) });
ok(r.s === 400 && r.j.blocks?.some(b => b.code === 'booking-conflict'), 'and the next one two hours later meets the booking conflict');

// ── 9. company isolation ───────────────────────────────────────────────────────────────────────────────────────
ok((await G(gulf, `/api/readiness/vehicles/${VA.id}`)).s === 404, "other company cannot open the truck's readiness file");
ok((await P(gulf, `/api/readiness/vehicles/${VA.id}/status`, { status: 'Suspended', reason: 'هجوم' })).s === 404, "other company cannot suspend the truck");
ok((await P(gulf, '/api/readiness/leaves', { driverId: DA.id, from: ksaDay(0), to: ksaDay(1), kind: 'إجازة' })).s === 404, "other company cannot record a leave for the driver");
ok(![].concat((await G(gulf, '/api/readiness/leaves?all=true')).j).some(x => x?.driverId === DB.id), "other company does not see the leaves");
ok((await P(gulf, `/api/trips/${runC.id}/close-stale`, { reason: 'هجوم' })).s === 404, 'other company cannot close our trips');
