// «لوحة عملي» × «دورة التشغيل الموحّدة» (docs/OPS-CYCLE.md): the operations-cycle items on the work board, on one trial database that runs
// both scenarios (Seed__OpsScenario=true and Seed__WorkBoardScenario=true) with the work-board demo accounts:
//  • «رحلة متعثرة» (disruption): the scenario's delayed trip → the assigner acts (Assign: Edit), link /disruptions?trip=…; accepting the delay
//    with a written reason removes it;
//  • «خزان موقع تحت حد الأمان»: the generators' tank projected under its safety level before the next arrival → the sites owner acts (Sites: Edit),
//    link /sites/:id; the same rule (alert code) as «تشغيل الموقع»;
//  • «رسوم رحلة بانتظار الاعتماد»: a charge added on a trip → the approver acts (approve from the board), the item leaves;
//  • «فاتورة مسودة بانتظار الإصدار»: the scenario's invoice draft → Costs: Edit only;
//  • the scenario order carries its «أمر الشراء من العميل» (not blocked by the required-document policy);
//  • none of these reach the storekeeper; search finds site tanks and invoices (by permission, inside the company).
// Run (see tests/README.md): API=http://127.0.0.1:5703 WB_ADMIN=… WB_OPS=… WB_STORE=… node tests/work-board-ops.mjs
import { call as rawCall, login, token, B } from './fuauth.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const acct = (v, d) => { const [u, ...p] = (process.env[v] || d).split(':'); return { u, p: p.join(':') } };
const A = acct('WB_ADMIN', 'wb.admin:Admin-Demo-Pass-26'), O = acct('WB_OPS', 'wb.ops:Ops-Demo-Pass-2026'), S = acct('WB_STORE', 'wb.store:Store-Demo-Pass-26');
const admin = (await login(A.u, A.p)).token, ops = (await login(O.u, O.p)).token, store = (await login(S.u, S.p)).token, gulf = await token('gulf.admin');
ok(admin && ops && store && gulf, `sign in ${A.u}, ${O.u}, ${S.u} and company B`);
const inbox = async (t) => (await G(t, '/api/work/inbox')).j;
const OPS_KINDS = ['disruption', 'tank-below-safety', 'charge-approval', 'invoice-draft'];

// ── the scenario ──────────────────────────────────────────────────────────────────────────────────────────────────
const site = (await G(admin, '/api/sites')).j.find(s => s.site === 'موقع مشروع الجبيل — العرض');
ok(!!site, 'ops scenario site present (Seed__OpsScenario=true)');
if (!site) process.exit(1);
const ov = (await G(admin, `/api/sites/${site.id}/overview`)).j;
const gen = ov.tanks.find(t => t.name === 'خزان المولدات');
const order = (await G(admin, '/api/orders?size=50')).j.items.find(o => o.customerRef === 'PO-JB-DEMO-001');
const trips = (await G(admin, '/api/trips?size=100')).j.items.map(x => x.trip).filter(t => t.orderId === order.id).sort((a, b) => a.no.localeCompare(b.no));
const [trip1, trip2] = trips;
const inv = (await G(admin, `/api/invoices?orderId=${order.id}`)).j[0];
ok(!!gen && !!trip2 && inv?.status === 'Draft', `scenario: tank «${gen?.name}», delayed trip ${trip2?.no}, invoice draft ${inv?.no}`);

// the PO policy: the scenario order carries its purchase order (attached by the seed), so it is not «ناقص مستند»
const docs = (await G(admin, `/api/orders/${order.id}/documents`)).j;
ok(docs.missing?.length === 0 && !docs.blocked && docs.required?.some(r => r.code === 'customer-po' && r.present), `order ${order.no}: «أمر الشراء من العميل» attached, nothing missing (applies: ${docs.applies})`);

let bA = await inbox(admin), bO = await inbox(ops), bS = await inbox(store);
const show = (n, b) => console.log(`   ${n}: ${b.total} items — ${OPS_KINDS.map(k => `${k}=${b.counts[k]?.total ?? 0}`).join(' ')} · work-board kinds: ${Object.keys(b.counts).filter(k => !OPS_KINDS.includes(k)).join(', ')}`);
show(A.u, bA); show(O.u, bO); show(S.u, bS);
ok(!bA.items.some(i => i.kind === 'order-doc-missing' && i.recordId === order.id), 'the scenario order is not on the board as «ناقص مستند»');
ok(bO.items.some(i => i.kind === 'order-doc-missing') && bO.items.some(i => i.kind === 'truck-not-ready'), 'the work-board scenario items are still there next to the ops-cycle items');

// ── disruption ────────────────────────────────────────────────────────────────────────────────────────────────────
const dO = bO.items.find(i => i.kind === 'disruption' && i.recordId === trip2.id), dA = bA.items.find(i => i.kind === 'disruption' && i.recordId === trip2.id);
ok(!!dO && !!dA, `«رحلة متعثرة» ${trip2.no} on the board of admin and operations`);
ok(dO?.relation === 'act' && dO.owner === 'مسؤول الإسناد' && dO.link === `/disruptions?trip=${trip2.id}` && dO.severity === 'high',
  `owner «${dO?.owner}» acts, link ${dO?.link}, severity ${dO?.severity}`);
ok(/مضى موعد الوصول|لم تُحمَّل/.test(dO?.reason ?? '') && dO.reason.includes('خزان المولدات'), `reason names the delay and the tank: «${dO?.reason}»`);
const dis = (await G(ops, '/api/disruptions')).j;
const dRow = dis.items.find(x => x.tripId === trip2.id);
ok(!!dRow, 'the same trip is open in «مركز معالجة التعثر» (the link resolves)');

// ── tank under its safety level before the next arrival ─────────────────────────────────────────────────────────────
const tA = bA.items.find(i => i.kind === 'tank-below-safety' && i.recordId === gen.id), tO = bO.items.find(i => i.kind === 'tank-below-safety' && i.recordId === gen.id);
const alert = ov.alerts.find(a => a.tankId === gen.id && ['below-safety', 'below-before-arrival', 'no-arrival'].includes(a.code));
ok(!!alert && !!tA && !!tO, `«خزان المولدات»: site page alert «${alert?.code}» and the board item for admin and operations`);
ok(tA && tA.id.endsWith(':' + alert?.code), `board item uses the same rule as the site page (${tA?.id})`);
ok(tO?.relation === 'act' && tO.owner === 'مسؤول تشغيل المواقع' && tO.link === `/sites/${site.id}` && tO.severity === 'high', `owner «${tO?.owner}», link ${tO?.link}`);
ok(tO?.actions.some(a => a.href === `/disruptions?trip=${trip2.id}`), 'action: open the delayed trip in the disruption center');
ok((await G(ops, tO.link.replace('/sites/', '/api/sites/') + '/overview')).s === 200, 'the link resolves (/api/sites/:id/overview 200)');
ok(!bA.items.some(i => i.kind === 'tank-below-safety' && i.recordNo === 'الخزان الرئيسي' && !ov.alerts.some(a => a.tankId === i.recordId)), 'no tank item without a site-page alert');

// ── invoice draft: Costs: Edit only ──────────────────────────────────────────────────────────────────────────────
const iA = bA.items.find(i => i.kind === 'invoice-draft' && i.recordId === inv.id);
ok(!!iA && iA.relation === 'act' && iA.owner === 'المالية (الفواتير)' && iA.link === `/orders/${order.id}/reconciliation` && iA.title.includes(inv.no), `admin (Costs: Edit): «${iA?.title}» — ${iA?.reason}`);
ok(!bO.items.some(i => i.kind === 'invoice-draft'), 'operations (Costs: View) does not get invoice drafts');

// ── charge waiting for approval: add → board → approve from the board → gone ─────────────────────────────────────
const ch = await P(ops, '/api/charges', { tripId: trip1.id, kind: 'Toll', amount: 45, note: 'رسوم طريق — اختبار لوحة العمل' });
ok(ch.s === 200, `operations adds a charge on ${trip1.no} (${ch.s})`);
bA = await inbox(admin); bO = await inbox(ops);
const cA = bA.items.find(i => i.kind === 'charge-approval' && i.id.endsWith(ch.j.id));
ok(!!cA && cA.relation === 'act' && cA.owner === 'معتمد العمليات' && cA.reason.includes('45.00'), `approver item: «${cA?.title}» — ${cA?.reason}`);
const approve = cA?.actions.find(a => a.key === 'approve');
ok(approve?.kind === 'post' && cA.actions.some(a => a.key === 'reject' && a.needsReason), 'actions: approve, reject with a written reason');
ok((await P(admin, approve.href, {})).s === 200, 'admin approves from the board');
bA = await inbox(admin); bO = await inbox(ops);
ok(!bA.items.some(i => i.id === cA.id) && !bO.items.some(i => i.id === cA.id), 'the charge leaves every board once decided');
const rec = (await G(admin, `/api/orders/${order.id}/reconciliation`)).j;
ok(JSON.stringify(rec).includes(ch.j.id), 'the approved charge is on «مطابقة الشحنة» of the order');

// ── storekeeper: none of the ops-cycle items ─────────────────────────────────────────────────────────────────────
ok(!bS.items.some(i => OPS_KINDS.includes(i.kind)) && bS.items.some(i => i.kind === 'custody-accept'), 'storekeeper: custody items only, no ops-cycle items (no Ops / Assign / Sites / Costs)');

// ── accept the delay → the disruption item leaves ───────────────────────────────────────────────────────────────
const res = await P(ops, `/api/disruptions/${trip2.id}/resolve`, { action: 'accept-delay', note: 'اختبار لوحة العمل: التأخير مقبول' });
ok(res.s === 200, `operations accepts the delay (${res.s})`);
bO = await inbox(ops);
ok(!bO.items.some(i => i.kind === 'disruption' && i.recordId === trip2.id), 'the accepted disruption leaves the board');

// ── search: site tanks and invoices, by permission, inside the company ──────────────────────────────────────────
const groups = async (t, q) => (await G(t, `/api/search?q=${encodeURIComponent(q)}`)).j.groups ?? [];
const gT = await groups(ops, 'المولدات');
ok(gT.find(g => g.type === 'tank')?.items.some(h => h.id === gen.id && h.link === `/sites/${site.id}`), 'search «المولدات» → the tank, link /sites/:id');
const gI = await groups(admin, inv.no);
ok(gI.find(g => g.type === 'invoice')?.items.some(h => h.id === inv.id && h.link === `/orders/${order.id}/reconciliation`), `search «${inv.no}» → the invoice`);
ok(!(await groups(store, 'المولدات')).some(g => g.type === 'tank') && !(await groups(store, inv.no)).some(g => g.type === 'invoice'), 'storekeeper: no tanks or invoices in search');
ok(!(await groups(gulf, 'المولدات')).some(g => g.type === 'tank') && !(await groups(gulf, inv.no)).some(g => g.type === 'invoice'), 'company B: no tanks or invoices of company A');
console.log(process.exitCode ? 'work-board-ops: FAILED' : 'work-board-ops: all passed');
