// «لوحة عملي» on the server: the action inbox (يحتاج إجراء), the assignment readiness list (جاهزية الإسناد), the unified search and the
// hand-off to the next owner, checked with the owner's three examples created by Seed__WorkBoardScenario=true:
//   1) a transport order without «أمر الشراء من العميل» → dispatch refused → the order owner attaches it → the dispatcher gets «جاهز للإسناد» + a notification
//   2) a truck whose mandatory insurance expired → not ready → the documents owner renews it → the dispatcher is told the truck is ready
//   3) a custody hand-over from the storekeeper to a driver → the driver accepts from their own account → the storekeeper is notified
// For each: the reason names the record, the owner is right, the record link resolves, the action works, the item leaves the first owner,
// the next owner gets it. Also permissions (by section, not role name) and search (Arabic letter forms, digits, phone suffix, company isolation).
//
// Run on a fresh database with the demo seed, the driver demo kit and the work-board demo accounts + scenario, e.g.:
//   run-api.sh <checkout> 5501 wb_a Seed__Demo=true App__Environment=trial Seed__WorkBoardScenario=true \
//     Demo__DriverPassword=… Demo__AdminUsername=wb.admin Demo__AdminPassword=… Demo__OpsUsername=wb.ops Demo__OpsPassword=… \
//     Demo__StorekeeperUsername=wb.store Demo__StorekeeperPassword=…
//   API=http://127.0.0.1:5501 WB_ADMIN=wb.admin:… WB_OPS=wb.ops:… WB_STORE=wb.store:… WB_DRIVER=fuelup_driver_demo:… node tests/work-board.mjs
import { call as rawCall, login, token, B } from './fuauth.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const acct = (v, d) => { const [u, ...p] = (process.env[v] || d).split(':'); return { u, p: p.join(':') } };
const A = acct('WB_ADMIN', 'wb.admin:Admin-Demo-Pass-26'), O = acct('WB_OPS', 'wb.ops:Ops-Demo-Pass-2026'),
  S = acct('WB_STORE', 'wb.store:Store-Demo-Pass-26'), D = acct('WB_DRIVER', 'fuelup_driver_demo:Driver-Demo-Pass-26');

const admin = (await login(A.u, A.p)).token, ops = (await login(O.u, O.p)).token, store = (await login(S.u, S.p)).token, drv = (await login(D.u, D.p)).token;
ok(admin && ops && store && drv, `the four demo accounts sign in (${A.u}, ${O.u}, ${S.u}, ${D.u})`);
const gulf = await token('gulf.admin');
ok(!!gulf, 'second company admin signs in (isolation checks)');

const inbox = async (t, q = '') => (await G(t, '/api/work/inbox' + q)).j;
const find = (box, kind, no) => box.items.find(i => i.kind === kind && (!no || i.recordNo === no || i.reason.includes(no)));
const notes = async (t) => (await G(t, '/api/notifications')).j;
const spa = (await fetch(B + '/')).headers.get('content-type')?.includes('text/html');
async function resolves(t, link) {
  // the web route (when the web build is served by the API) and the API record behind it
  const web = spa ? (await fetch(B + link)).status : 200;
  const m = link.match(/^\/(orders|documents)\/([0-9a-f-]{36})/) ?? (link.startsWith('/my-custody') ? [0, 'my-custody'] : null);
  const api = !m ? '/api/work/inbox' : m[1] === 'orders' ? `/api/orders/${m[2]}` : m[1] === 'documents' ? `/api/documents/${m[2]}` : '/api/custody/my';
  const r = await G(t, api);
  return { ok: web === 200 && r.s === 200, web, api, s: r.s };
}

// ── what each role sees (decided by permissions) ─────────────────────────────────────────────────────────────────
const bA = await inbox(admin), bO = await inbox(ops), bS = await inbox(store), bD = await inbox(drv);
const show = (n, b) => console.log(`   ${n}: ${b.total} items (act ${b.act}, follow ${b.follow}, overdue ${b.overdue}) ${Object.entries(b.counts).map(([k, v]) => `${k}=${v.total}`).join(' ')}`);
show(A.u, bA); show(O.u, bO); show(S.u, bS); show(D.u, bD);
ok(bA.items.every(i => i.id && i.kind && i.kindLabel && i.title && i.reason && i.recordType && i.recordId && i.link && i.owner && i.severity && Array.isArray(i.actions)),
  'every item carries kind, title, reason, record type/id/no, link, owner, severity and the actions the caller may take');
ok(Object.values(bO.counts).reduce((s, c) => s + c.total, 0) === bO.total, 'counts per kind add up to the total');

const o1 = find(bO, 'order-doc-missing'), t1 = find(bO, 'truck-not-ready', 'INS-WB-2027'), c1 = find(bD, 'custody-accept');
ok(!!o1 && !!t1 && !!c1, 'the three examples are on the board: order missing a document, truck not ready, custody awaiting acceptance');
if (!o1 || !t1 || !c1) { console.log('scenario not seeded (Seed__WorkBoardScenario=true on a fresh database)'); process.exit(1) }

ok(!find(bS, 'order-doc-missing') && !find(bS, 'truck-not-ready') && !find(bD, 'order-doc-missing') && !find(bD, 'truck-not-ready'),
  'storekeeper and driver see no order or fleet items (no Ops / Documents permission)');
ok(!find(bO, 'custody-accept'), 'operations (custody view only) does not get the custody hand-over');
ok((await G(drv, '/api/work/readiness')).s === 403 && (await G(store, '/api/work/readiness')).s === 200 && (await G(ops, '/api/work/readiness')).s === 200,
  'readiness list: operations and the storekeeper (truck file) may read it, the driver may not (403)');
ok((await G(null, '/api/work/inbox')).s === 401 && (await G(null, '/api/search?q=ab')).s === 401, 'inbox and search need sign-in');

// ── 1) order missing «أمر الشراء» ────────────────────────────────────────────────────────────────────────────────
console.log(`\n1) ${o1.recordNo}: «${o1.reason}» → ${o1.owner}`);
ok(o1.reason.includes(o1.recordNo) && o1.reason.includes('أمر الشراء'), `reason names the order and the missing document: «${o1.reason}»`);
ok(o1.relation === 'act' && o1.owner.includes('الطلبات') && o1.nextOwner.includes('الإسناد'), `owner «${o1.owner}», next «${o1.nextOwner}»`);
ok(o1.actions.some(a => a.key === 'upload' && a.href === `/api/orders/${o1.recordId}/documents` && a.param === 'customer-po'), 'inline action: attach the purchase order');
let rs = await resolves(ops, o1.link); ok(rs.ok, `record link ${o1.link} resolves (web ${rs.web}, ${rs.api} ${rs.s})`);
const hub0 = (await G(ops, `/api/orders/${o1.recordId}`)).j;
ok(hub0.missingDocuments?.length === 1 && hub0.nextActor?.role?.includes('الطلبات'), `order hub: missing document + next actor «${hub0.nextActor?.role}: ${hub0.nextActor?.action}»`);
const docs0 = (await G(ops, `/api/orders/${o1.recordId}/documents`)).j;
ok(docs0.blocked && docs0.message.includes('ناقص مستند'), `order documents: «${docs0.message}»`);

const veh = (await G(admin, '/api/master/vehicles')).j, stations = (await G(admin, '/api/master/stations')).j;
const ready = (await G(ops, '/api/work/readiness')).j;
const station = stations.find(s => s.type === 'Aramco') ?? stations[0];
const wbTruck = veh.find(v => v.plate === 'ع م ل 2027'), okTruck = ready.trucks.find(r => r.ready && r.id !== wbTruck.id);
const dispatch = (t, v) => P(t, `/api/orders/${o1.recordId}/trips`, { vehicleId: v.id, driverId: v.pairId ?? null, stationId: station.id, sourceRef: `WB-${Date.now() % 100000}`, qty: 12000 });
let dsp = await dispatch(ops, okTruck);
ok(dsp.s === 400 && JSON.stringify(dsp.j).includes('ناقص مستند') && dsp.j.overridable === false, `dispatch refused before the document (400, not overridable): «${dsp.j.error ?? JSON.stringify(dsp.j).slice(0, 160)}»`);
dsp = await P(ops, `/api/orders/${o1.recordId}/trips`, { vehicleId: okTruck.id, driverId: okTruck.pairId, stationId: station.id, sourceRef: 'WB-OVR', qty: 12000, overrideReason: 'محاولة تجاوز المستند' });
ok(dsp.s === 400, 'an override reason does not bypass a missing required document (policy: not overridable)');

// non-owners cannot attach
const pdf = () => new Blob([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')], { type: 'application/pdf' });
async function attach(t, code = 'customer-po') {
  const f = new FormData(); f.append('file', pdf(), 'po.pdf'); f.append('code', code);
  const r = await fetch(`${B}/api/orders/${o1.recordId}/documents`, { method: 'POST', headers: { authorization: 'Bearer ' + t }, body: f });
  return { s: r.status, j: await r.json().catch(() => null) };
}
ok((await attach(store)).s === 403 && (await attach(drv)).s === 403, 'storekeeper and driver cannot attach order documents (403)');
ok((await attach(gulf)).s === 404, 'another company cannot attach to this order (404)');
const opsNotes0 = (await notes(ops)).length;
const up = await attach(admin);
ok(up.s === 200, `admin (order owner) attaches «أمر الشراء من العميل» (${up.s})`);
const docs1 = (await G(ops, `/api/orders/${o1.recordId}/documents`)).j;
ok(!docs1.blocked && docs1.required[0].present && docs1.required[0].files.length === 1, 'the order is no longer flagged; the file is listed under its requirement');
const bA1 = await inbox(admin), bO1 = await inbox(ops);
ok(!find(bA1, 'order-doc-missing', o1.recordNo) && !find(bO1, 'order-doc-missing', o1.recordNo), 'the «ناقص مستند» item left the order owner');
const o1n = find(bO1, 'order-dispatch', o1.recordNo);
ok(!!o1n && o1n.relation === 'act' && o1n.owner.includes('الإسناد'), `the dispatcher now has «${o1n?.title}» (${o1n?.owner}): «${o1n?.reason}»`);
const n1 = (await notes(ops)).find(n => n.text.includes(o1.recordNo) && n.text.includes('جاهز للإسناد'));
ok((await notes(ops)).length > opsNotes0 && !!n1 && n1.ref === `/dispatch?order=${o1.recordId}`, `dispatcher notified: «${n1?.text}» → ${n1?.ref}`);
ok(!(await notes(admin)).some(n => n.text.includes(o1.recordNo) && n.text.includes('جاهز للإسناد')), 'the person who attached it is not notified of their own step');
const hub1 = (await G(ops, `/api/orders/${o1.recordId}`)).j;
ok(hub1.nextActor?.role?.includes('الإسناد') && hub1.missingDocuments.length === 0, `order hub next actor: «${hub1.nextActor?.role}: ${hub1.nextActor?.action}»`);

// ── 2) truck not ready: expired insurance ────────────────────────────────────────────────────────────────────────
console.log(`\n2) ${t1.recordNo}: «${t1.reason}» → ${t1.owner}`);
ok(t1.reason.includes('INS-WB-2027') && t1.reason.includes('ع م ل 2027') && t1.reason.includes('منتهية'), `reason names the truck and the document number: «${t1.reason}»`);
ok(t1.owner.includes('الوثائق') && t1.nextOwner.includes('الإسناد') && t1.overdue, `owner «${t1.owner}», next «${t1.nextOwner}», overdue`);
rs = await resolves(admin, t1.link); ok(rs.ok && t1.link.startsWith('/documents/'), `record link ${t1.link} resolves (web ${rs.web}, ${rs.api} ${rs.s})`);
const rowT = ready.trucks.find(r => r.id === wbTruck.id);
ok(rowT && !rowT.ready && rowT.blocks.some(b => b.code === 'doc-expired' && b.text.includes('INS-WB-2027') && b.fixer && b.fixLink === t1.link),
  `readiness list: ${rowT?.name} «${rowT?.state}» — ${rowT?.blocks.map(b => `${b.text} (يصلحه: ${b.fixer})`).join(' / ')}`);
ok(rowT.blocks.find(b => b.code === 'doc-expired').canFix === true, 'operations (Documents: Edit) may fix it');
ok((await G(store, '/api/work/readiness')).j.trucks.find(r => r.id === wbTruck.id).blocks.every(b => b.canFix === false), 'the storekeeper sees the block but cannot fix it');
const freeDriver = ready.drivers.find(d => d.ready && !d.pairId) ?? ready.drivers.find(d => d.ready && d.id !== okTruck.pairId);
dsp = await dispatch(ops, { id: wbTruck.id, pairId: rowT.pairId ?? freeDriver.id });
ok(dsp.s === 400 && dsp.j.blocks?.some(b => b.code === 'doc-expired' && b.text.includes('ع م ل 2027')) && !dsp.j.blocks.some(b => b.code === 'order-doc-missing'), `dispatch on the truck refused while the insurance is expired; the order-document block is gone: «${dsp.j.error}»`);
const docId = t1.link.split('/')[2];
const opsNotes1 = (await notes(ops)).length;
const expiry = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10);
const ren = await P(admin, `/api/documents/${docId}/renew`, { number: 'INS-WB-2028', issuer: 'شركة التأمين (تجريبي)', expiry, issueDate: new Date().toISOString().slice(0, 10), note: 'تجديد من لوحة العمل' });
ok(ren.s === 200, `documents owner renews the insurance (INS-WB-2028, to ${expiry}) (${ren.s}${ren.s === 200 ? '' : ' ' + JSON.stringify(ren.j)})`);
const bO2 = await inbox(ops);
ok(!find(bO2, 'truck-not-ready', 'ع م ل 2027') && !find(await inbox(admin), 'truck-not-ready', 'ع م ل 2027'), 'the «غير جاهزة» item left the documents owner');
const rowT2 = (await G(ops, '/api/work/readiness')).j.trucks.find(r => r.id === wbTruck.id);
ok(rowT2.ready, `readiness list: ${rowT2.name} «${rowT2.state}»`);
const n2 = (await notes(ops)).find(n => n.text.includes('ع م ل 2027') && n.text.includes('جاهزة'));
ok((await notes(ops)).length > opsNotes1 && !!n2, `dispatcher notified: «${n2?.text}»`);
dsp = await dispatch(ops, { id: wbTruck.id, pairId: rowT2.pairId ?? freeDriver.id });
ok(dsp.s === 200 && !!dsp.j.tripNo, `dispatch allowed after both fixes: ${o1.recordNo} → ${dsp.j.tripNo} on ع م ل 2027`);
const bO3 = await inbox(ops);
ok(!find(bO3, 'order-dispatch', o1.recordNo), 'the dispatcher’s «جاهز للإسناد» item is done once the full quantity is dispatched');
const tv = (await G(ops, `/api/trips/${dsp.j.tripId}`)).j;
ok(!!tv.nextActor?.role, `trip view next actor: «${tv.nextActor?.role}: ${tv.nextActor?.action}»`);

// ── 3) custody hand-over awaiting the employee's acceptance ──────────────────────────────────────────────────────
console.log(`\n3) ${c1.recordNo}: «${c1.reason}» → ${c1.owner} (${c1.ownerUser})`);
ok(c1.reason.includes('P-') && c1.recordNo.startsWith('TR-'), `reason names the part and the transfer: ${c1.recordNo} «${c1.reason}»`);
ok(c1.relation === 'act' && c1.owner === 'المستلم' && c1.nextOwner.includes('أمين المستودع'), `owner: the receiving employee (${c1.ownerUser}); next «${c1.nextOwner}»`);
ok(c1.actions.some(a => a.key === 'accept') && c1.actions.some(a => a.key === 'reject' && a.needsReason), 'driver actions: accept, reject (with a reason)');
rs = await resolves(drv, c1.link); ok(rs.ok && c1.link === '/my-custody', `record link ${c1.link} resolves (web ${rs.web}, ${rs.api} ${rs.s})`);
const s1 = find(bS, 'custody-accept', c1.recordNo);
ok(s1 && s1.relation === 'follow' && s1.followNote.includes('بانتظار قبول الموظف') && s1.actions.every(a => a.key === 'open') && s1.link.startsWith('/custody'),
  `storekeeper follows (no accept on the employee's behalf): «${s1?.followNote}» → ${s1?.link}`);
const storeNotes0 = (await notes(store)).length;
const acc = await P(drv, c1.actions.find(a => a.key === 'accept').href, { note: 'استلمت' });
ok(acc.s === 200, `driver accepts from their own account (${acc.s})`);
ok(!find(await inbox(drv), 'custody-accept', c1.recordNo) && !find(await inbox(store), 'custody-accept', c1.recordNo), 'the item left the driver and the storekeeper’s follow-up closed');
const n3 = (await notes(store)).find(n => n.text.includes(c1.recordNo));
ok((await notes(store)).length > storeNotes0 && !!n3 && n3.text.includes('قبل'), `storekeeper notified: «${n3?.text}»`);
const mine = (await G(drv, '/api/custody/my')).j;
ok(JSON.stringify(mine).includes(c1.reason.match(/P-\d{6}/)[0]), 'the part is now in the driver’s custody («عهدتي»)');

// ── filters and permissions on the inbox ─────────────────────────────────────────────────────────────────────────
const only = await inbox(ops, '?kind=order-dispatch');
ok(only.items.every(i => i.kind === 'order-dispatch'), '?kind= filters the items (counts stay for all kinds)');
const mineOnly = await inbox(store, '?mine=true');
ok(mineOnly.items.every(i => i.relation === 'act'), '?mine=true keeps only items the caller must act on');
ok((await inbox(gulf)).items.every(i => ![o1.recordId, wbTruck.id, docId, c1.recordId].includes(i.recordId)), 'second company’s inbox shows none of these records');

// ── search ───────────────────────────────────────────────────────────────────────────────────────────────────────
const S_ = async (t, q) => (await G(t, '/api/search?q=' + encodeURIComponent(q))).j;
const titles = (r, type) => (r.groups?.find(g => g.type === type)?.items ?? []).map(i => i.title);
const sn = o1.recordNo.slice(-6);   // e.g. 2612-0002
const arab = sn.replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
let r = await S_(ops, arab);
ok(titles(r, 'order').includes(o1.recordNo), `Arabic-Indic digits «${arab}» find order ${o1.recordNo} (normalized «${r.normalized}»)`);
r = await S_(ops, 'ع م ل ٢٠٢٧');
ok(titles(r, 'vehicle').includes('ع م ل 2027'), '«ع م ل ٢٠٢٧» finds the truck');
r = await S_(admin, 'ins-wb-2028');
ok(titles(r, 'document').some(t => t.includes('INS-WB-2028')), `document number, case-insensitive: ${titles(r, 'document')}`);
r = await S_(ops, 'عميل تجريبى');   // ى for ي
ok(titles(r, 'order').includes(o1.recordNo) && titles(r, 'customer').length > 0, '«عميل تجريبى» (ى/ي) finds the customer and their orders');
r = await S_(ops, 'سـائق تجريبي');   // tatweel
ok(titles(r, 'driver').some(t => t.includes('سائق تجريبي')), 'tatweel ignored: «سـائق» finds the driver');
r = await S_(ops, '٠٠٠٠');
ok(titles(r, 'driver').length > 0 && r.groups.find(g => g.type === 'driver').items.every(i => !/05\d{8}/.test(i.subtitle)), 'phone suffix «٠٠٠٠» finds the driver; the full number is not shown');
r = await S_(store, 'إطار');
const r2 = await S_(store, 'اطار');
ok(titles(r, 'part').length > 0 && JSON.stringify(titles(r, 'part')) === JSON.stringify(titles(r2, 'part')), `«إطار» and «اطار» find the same parts (${titles(r, 'part').join(', ')})`);
ok(!titles(r, 'order').length && !(await S_(store, sn)).groups.some(g => g.type === 'order'), 'storekeeper: no orders in search (no Ops permission)');
ok(!(await S_(drv, 'سائق')).groups.some(g => ['order', 'driver', 'user', 'customer', 'part'].includes(g.type)), 'driver: no orders, drivers, users, customers or parts in search');
ok(titles(await S_(admin, A.u), 'user').length > 0 && !titles(await S_(ops, O.u), 'user').length, 'users are searchable by the admin only');
ok((await G(ops, '/api/search?q=' + encodeURIComponent('ـ'))).s === 400, 'a query under two letters (after folding) is refused');
const g1 = await S_(gulf, sn), g2 = await S_(gulf, 'INS-WB'), g3 = await S_(gulf, 'ع م ل'), g4 = await S_(gulf, 'إطار');
ok(g1.total === 0 && g2.total === 0 && !titles(g3, 'vehicle').includes('ع م ل 2027') && !titles(g4, 'part').length, 'second company finds nothing of the first (orders, documents, trucks, parts)');
ok((await G(gulf, `/api/orders/${o1.recordId}/documents`)).s === 404, 'second company cannot read this order’s documents (404)');

// ── policy ───────────────────────────────────────────────────────────────────────────────────────────────────────
const pol = (await G(ops, '/api/order-docs/policy')).j;
ok(pol.required?.[0]?.code === 'customer-po' && pol.required[0].types.length === 2 && pol.overridable === false, 'policy: «أمر الشراء من العميل» required for both order types, not overridable');
ok((await call(ops, 'PUT', '/api/order-docs/policy', pol)).s === 403 && (await call(store, 'PUT', '/api/order-docs/policy', pol)).s === 403, 'only master-data editors change the policy (403 for operations and storekeeper)');
ok((await call(admin, 'PUT', '/api/order-docs/policy', pol)).s === 200, 'admin restores the policy');
