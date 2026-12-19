// «نواقص المواقع» (docs/LOGISTICS.md): the four site gaps through the API.
//  1. order import from Excel: template, upload, row checks (site by code / name / «name — site», ambiguous and unknown sites, product,
//     quantity, date, a PO with an open order or twice in the file), review fixes (site, leave out), confirm through OrderService as one batch,
//     confirming again — or twice at the same moment — creates nothing new;
//  2. returnables: a batch of IBC containers delivered on a trip with a due-back date, returns / loss (never more than is at the site), the site
//     balance, the overdue list, the QR lookup, the «رسوم إرجاع» trip charge (suggested amount, one pending at a time, approval), the contractor portal;
//  3. module toggles: everything on by default, admins switch a module off (menu flag, 403 with the module's name on its endpoints), company B untouched;
//  4. equipment register: code / name unique, issues pick it by id, code or name, free-text issues typed before it was registered join by name,
//     rate (L/hour) and anomalies (meter not moving, above the type's norm), the meter going back refused, transfer to another site with a return
//     date and transport cost (overdue), issues refused at the wrong site, the return closes the transfer.
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5760 node tests/site-gaps.mjs
import { randomUUID } from 'node:crypto';
import { call as rawCall, token, login, B } from './fuauth.mjs';
import { writeXlsx } from './xlsx-write.mjs';
import { readXlsx } from './xlsx-read.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
let pass = 0, fails = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) pass++; else { fails++; process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 600)); } };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);
const ksaDay = (offset = 0) => new Date(Date.now() + 3 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400e3).toISOString();
async function upload(tok, path, buf, name = 'orders.xlsx') {
  for (let i = 0; ; i++) {
    const f = new FormData(); f.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name);
    const r = await fetch(B + path, { method: 'POST', headers: { authorization: 'Bearer ' + tok }, body: f });
    const t = await r.text(); let j; try { j = JSON.parse(t) } catch { j = t }
    if (r.status !== 429 || i > 30) return { s: r.status, j };
    await new Promise(res => setTimeout(res, 3000));
  }
}

const admin = await token('admin'), sup = await token('supervisor'), d1 = await token('driver1'), gulf = await token('gulf.admin');
ok(admin && sup && d1 && gulf, 'sign in admin, supervisor, driver and company B admin');
const customers = (await G(admin, '/api/master/customers')).j;
const C1 = customers.find(c => c.name === 'مقاولات الجبيل'), C2 = customers.find(c => c.name === 'مصنع الدمام');
ok(C1 && C2, `demo sites found («${C1?.name}», «${C2?.name}»)`);

// ════ 3. module toggles (first: everything else relies on the defaults) ═══════════════════════════════════════════════
const me0 = (await G(admin, '/api/me')).j;
ok(me0.modules && Object.values(me0.modules).every(v => v === true) && ['logistics', 'projects', 'portal', 'returnables', 'orderImport', 'equipment'].every(k => k in me0.modules),
  'every module is on by default for an existing company (/api/me.modules)', me0.modules);
const m0 = await G(sup, '/api/settings/modules');
ok(m0.s === 200 && m0.j.canEdit === false && m0.j.modules.length >= 6 && m0.j.modules.every(m => m.label && m.description), 'office accounts read «وحدات النظام» (supervisor: read only)');
ok((await G(d1, '/api/settings/modules')).s === 403, 'the driver cannot read the module settings');
ok((await PUT(sup, '/api/settings/modules', { modules: { returnables: false } })).s === 403, 'supervisor (Users: View) cannot switch modules');
ok((await PUT(admin, '/api/settings/modules', { modules: { teleport: false } })).s === 400, 'an unknown module key is refused');
const off = await PUT(admin, '/api/settings/modules', { modules: { returnables: false, logistics: false }, reason: 'اختبار' });
ok(off.s === 200 && off.j.modules.find(m => m.key === 'returnables').enabled === false && off.j.modules.find(m => m.key === 'logistics').enabled === false, 'admin switches «القابلة للإرجاع» and «النقليات والمبيعات» off');
const meOff = (await G(sup, '/api/me')).j.modules;
ok(meOff.returnables === false && meOff.logistics === false && meOff.projects === true, 'the menu flags follow (/api/me.modules)');
const r403 = await G(admin, '/api/returnables');
ok(r403.s === 403 && /غير مفعّلة/.test(r403.j.error) && r403.j.module === 'returnables', `a switched-off module's endpoint → 403 with a clear message: «${r403.j?.error}»`);
const q403 = await G(admin, '/api/quotes');
ok(q403.s === 403 && /النقليات/.test(q403.j.error), 'quotes refused while «النقليات والمبيعات» is off');
ok((await G(admin, '/api/contracts')).s === 200, 'contracts stay readable while «المشاريع» is on (shared by both modules)');
ok((await G(admin, '/api/carriers')).s === 200 && (await P(admin, '/api/carriers', { name: `ناقل ${tag}`, approved: true })).s === 403, 'carriers stay listed (dispatch, master data) but cannot be added');
ok((await G(d1, '/api/returnables')).s === 403, 'a driver gets 403 either way');
ok((await G(gulf, '/api/me')).j.modules.returnables === true && (await G(gulf, '/api/returnables')).s === 200, "company B's modules are untouched by company A's change");
const on = await PUT(admin, '/api/settings/modules', { modules: { returnables: true, logistics: true } });
ok(on.s === 200 && on.j.modules.every(m => m.enabled) && (await G(admin, '/api/returnables')).s === 200 && (await G(admin, '/api/quotes')).s === 200, 'switched back on: the endpoints answer again (no data lost)');
const hist = (await G(admin, '/api/settings/modules')).j;
ok(hist.modules.every(m => m.enabled), 'all modules on again');

// ════ 1. order import ═══════════════════════════════════════════════════════════════════════════════════════════════════
const tpl = await fetch(B + '/api/order-imports/template', { headers: { authorization: 'Bearer ' + sup } });
const tplBuf = Buffer.from(await tpl.arrayBuffer());
const tplWb = readXlsx(tplBuf);
ok(tpl.status === 200 && tplWb.sheets.includes('الطلبات') && tplWb.sheets.includes('المواقع') && tplWb.rows('الطلبات')[0].join('|').includes('رقم أمر الشراء'),
  `template downloaded (${tplWb.sheets.join(' + ')}) with the six columns: ${tplWb.rows('الطلبات')[0]?.join(' | ')}`);
ok(tplWb.rows('المواقع').some(r => r.includes(C1.name)), 'the template lists the sites to copy from');
ok((await G(d1, '/api/order-imports/template')).s === 403, 'the driver cannot download it');
// site codes and two sites with the same name (ambiguous)
const code1 = `JUB${tag}`.toUpperCase();
ok((await PUT(admin, `/api/master/customers/${C1.id}/code`, { code: code1.toLowerCase() })).j?.code === code1, `site code «${code1}» set on «${C1.name}» (upper-cased)`);
ok((await PUT(admin, `/api/master/customers/${C2.id}/code`, { code: code1 })).s === 400, 'the same code on a second site is refused');
ok((await PUT(sup, `/api/master/customers/${C2.id}/code`, { code: 'X1' })).s === 403, 'supervisor (Master: View) cannot set a code');
const twinName = `موقع مكرر ${tag}`;
const tw1 = (await P(admin, '/api/master/customers', { name: twinName, site: 'الشمال', code: `TWA${tag}` })).j, tw2 = (await P(admin, '/api/master/customers', { name: twinName, site: 'الجنوب' })).j;
ok(tw1?.id && tw2?.id && tw1.code === `TWA${tag}`.toUpperCase(), 'two sites with the same name created (one with a code)');
// an open order with PO «PO-OPEN-tag» on C1 (duplicate detection)
const poOpen = `PO-OPEN-${tag}`;
const open = await P(sup, '/api/orders', { customerId: C1.id, type: 'Transport', product: 'ديزل', qtyRequested: 5000, priority: 'Scheduled', customerRef: poOpen });
ok(open.s === 200, `open order ${open.j?.no} with PO ${poOpen}`);
const H = ['العميل / الموقع', 'المنتج', 'الكمية (لتر)', 'تاريخ التسليم المطلوب', 'رقم أمر الشراء', 'ملاحظات'];
const rows = [H,
  [code1, 'ديزل', 12000, ksaDay(2), `PO-A-${tag}`, 'بالرمز'],                       // 2 ok (code)
  [`${C2.name} — ${C2.site}`, 'ديزل', 8000, ksaDay(3), `PO-B-${tag}`, ''],          // 3 ok («name — site»)
  [`موقع لا يوجد ${tag}`, 'ديزل', 3000, ksaDay(3), `PO-C-${tag}`, ''],              // 4 error: unknown site → fixed by the user
  [C1.name, 'ديزل', 0, ksaDay(3), `PO-D-${tag}`, ''],                              // 5 error: qty 0 → left out
  [C1.name, 'ديزل', 'كثير', ksaDay(3), `PO-E-${tag}`, ''],                         // 6 error: qty not a number → left out
  [C1.name, 'ديزل', 4000, ksaDay(4), poOpen, 'مكرر مع طلب مفتوح'],                   // 7 warning: PO has an open order
  [C2.name, 'وقود طائرات', 2000, ksaDay(4), `PO-G-${tag}`, ''],                     // 8 warning: unknown product
  [C2.name, 'ديزل', 2500, ksaDay(-3), `PO-H-${tag}`, ''],                          // 9 warning: date passed
  [C2.name, 'ديزل', 2600, ksaDay(5), `PO-H-${tag}`, ''],                           // 10 warning: same PO twice in the file
  [twinName, 'ديزل', 1500, '31/12/2026', `PO-J-${tag}`, ''],                       // 11 error: ambiguous → picked
  [C2.name, 'ديزل', 1000, 'غدًا', `PO-K-${tag}`, ''],                              // 12 error: date not understood → left out
  ['', '', '', '', '', ''],                                                         // empty row: ignored
  [`twa${tag}`, 'ديزل', 700, new Date(Date.UTC(2027, 0, 5)), `PO-L-${tag}`, 'رمز بحروف صغيرة وتاريخ إكسل'],   // 14 ok (code, any case; Excel date)
];
ok((await upload(d1, '/api/order-imports', writeXlsx(rows))).s === 403, 'the driver cannot upload orders');
ok((await upload(sup, '/api/order-imports', Buffer.from('not excel'), 'x.xlsx')).s === 400, 'a file that is not Excel → 400 with a message');
ok((await upload(sup, '/api/order-imports', writeXlsx(rows), 'x.csv')).s === 400, 'a non-.xlsx file name → 400');
const up = await upload(sup, '/api/order-imports', writeXlsx(rows), `طلبات ${tag}.xlsx`);
const B1 = up.j;
const row = (n) => B1.rows.find(r => r.row === n);
ok(up.s === 200 && B1.status === 'Draft' && B1.no?.startsWith('IMP-') && B1.rows.length === 12, `batch ${B1.no} uploaded: ${B1.rows?.length} rows read (the empty row ignored)`, up.j);
ok(row(2).state === 'Ok' && row(2).customerId === C1.id && row(2).matchedBy === 'code', 'row 2: site matched by code → سليم');
ok(row(3).state === 'Ok' && row(3).customerId === C2.id, 'row 3: «name — site» matched');
ok(row(4).state === 'Error' && /لم يُعثر/.test(row(4).messages[0]), `row 4: unknown site → خطأ «${row(4).messages[0]}»`);
ok(row(5).state === 'Error' && row(5).messages.some(m => /أكبر من صفر/.test(m)), 'row 5: quantity 0 → خطأ');
ok(row(6).state === 'Error' && row(6).messages.some(m => /ليست رقمًا/.test(m)), 'row 6: quantity not a number → خطأ');
ok(row(7).state === 'Warning' && row(7).messages.some(m => m.includes(poOpen) && /طلب مفتوح SO-/.test(m)), `row 7: duplicate of open order → تنبيه «${row(7).messages.join(' / ')}»`);
ok(row(8).state === 'Warning' && row(8).messages.some(m => /منتج غير معروف/.test(m)), 'row 8: unknown product → تنبيه');
ok(row(9).state === 'Warning' && row(9).messages.some(m => /مضى/.test(m)), 'row 9: requested date passed → تنبيه');
ok(row(10).state === 'Warning' && row(10).messages.some(m => /الصف 9/.test(m)), 'row 10: same PO as row 9 in the file → تنبيه');
ok(row(11).state === 'Error' && row(11).candidates.length === 2 && row(11).candidates.every(c => c.name === twinName), 'row 11: two sites with that name → خطأ with both as candidates');
ok(row(11).requestedDate === '2026-12-31', 'row 11: dd/MM/yyyy date read');
ok(row(12).state === 'Error' && row(12).messages.some(m => /غير مفهوم/.test(m)), 'row 12: date not understood → خطأ');
ok(row(14).state === 'Ok' && row(14).customerId === tw1.id && row(14).requestedDate === '2027-01-05', 'row 14: lower-case code and an Excel date cell');
ok(B1.counts.ok === 3 && B1.counts.warning === 4 && B1.counts.error === 5, `counts: سليم ${B1.counts.ok} · تنبيه ${B1.counts.warning} · خطأ ${B1.counts.error}`, B1.counts);
const early = await P(sup, `/api/order-imports/${B1.id}/confirm`, {});
ok(early.s === 400 && /4/.test(early.j.error) && (await G(sup, '/api/orders?q=' + encodeURIComponent(`PO-A-${tag}`))).j.total === 0, `confirming with errors refused, nothing created: «${early.j?.error}»`);
ok((await PUT(d1, `/api/order-imports/${B1.id}/rows`, { rows: [{ row: 5, skip: true }] })).s === 403, 'the driver cannot change the review');
ok((await PUT(sup, `/api/order-imports/${B1.id}/rows`, { rows: [{ row: 99, skip: true }] })).s === 404, 'an unknown row → 404');
const fix = await PUT(sup, `/api/order-imports/${B1.id}/rows`, { rows: [{ row: 4, customerId: C2.id }, { row: 11, customerId: tw2.id }, { row: 5, skip: true }, { row: 6, skip: true }, { row: 12, skip: true }, { row: 8, skip: true }] });
const F = fix.j, frow = (n) => F.rows.find(r => r.row === n);
ok(fix.s === 200 && frow(4).state === 'Ok' && frow(4).matchedBy === 'user' && frow(11).customerId === tw2.id && frow(11).state === 'Ok', 'review: site of rows 4 and 11 picked → سليم');
ok(F.counts.skipped === 4 && F.counts.error === 0, `rows 5, 6, 8, 12 left out → ${F.counts.ok} سليم, ${F.counts.warning} تنبيه, 0 خطأ`);
const again = await G(sup, `/api/order-imports/${B1.id}`);
ok(again.j.rows.find(r => r.row === 4).customerId === C2.id, 'the picked site is kept on reload (re-check keeps the user choice)');
// confirm twice at the same moment: one set of orders only
const [cA, cB] = await Promise.all([P(sup, `/api/order-imports/${B1.id}/confirm`, { type: 'Transport', priority: 'Urgent' }), P(sup, `/api/order-imports/${B1.id}/confirm`, { type: 'Transport', priority: 'Urgent' })]);
const made = [cA, cB].find(r => r.j?.created > 0) ?? cA;
ok(cA.s === 200 && cB.s === 200 && cA.j.created + cB.j.created === 8 && [cA.j.created, cB.j.created].includes(0), `two confirmations at once: ${cA.j?.created} + ${cB.j?.created} orders (one created all 8, the other none)`, [cA.j, cB.j]);
const C = made.j;
ok(C.status === 'Confirmed' && C.orders.length === 8 && C.rows.filter(r => !r.skip).every(r => r.orderNo?.startsWith('SO-')), `batch ${C.no} confirmed; its page lists ${C.orders?.length} orders, each row with its order no.`);
const third = await P(sup, `/api/order-imports/${B1.id}/confirm`, {});
ok(third.s === 200 && third.j.created === 0 && third.j.orders.length === 8, 'confirming the same batch again creates nothing new');
const o2 = C.orders.find(o => o.row === 2);
const hub = (await G(sup, `/api/orders/${o2.id}`)).j.order;
ok(hub.customerId === C1.id && hub.qtyRequested === 12000 && hub.customerRef === `PO-A-${tag}` && hub.priority === 'Urgent' && hub.notes.includes(C.no), `order ${o2.no}: site, quantity, PO, priority and the batch in its notes`);
ok(hub.requestedTo?.startsWith(ksaDay(2)) && hub.requestedFrom?.startsWith(ksaDay(1)), `requested date ${ksaDay(2)} carried to the delivery window (${hub.requestedFrom} → ${hub.requestedTo})`);
const listed = (await G(sup, '/api/orders?size=50&q=' + encodeURIComponent(`-${tag}`))).j;
ok(listed.items.filter(o => o.customerRef?.endsWith(tag)).length === 9, 'orders list: the 8 imported + the open one (no duplicates)');
ok((await PUT(sup, `/api/order-imports/${B1.id}/rows`, { rows: [{ row: 5, skip: false }] })).s === 400, 'a confirmed batch cannot be changed');
const list = (await G(sup, '/api/order-imports')).j;
ok(list.some(b => b.id === B1.id && b.status === 'Confirmed' && b.counts.created === 8), 'the batches list shows it confirmed with 8 orders');
// company B cannot see or confirm company A's batch
ok((await G(gulf, `/api/order-imports/${B1.id}`)).s === 404 && (await P(gulf, `/api/order-imports/${B1.id}/confirm`, {})).s === 404, "company B: company A's batch → 404");
ok(!(await G(gulf, '/api/order-imports')).j.some(b => b.id === B1.id), "company B's list has no batch of company A");
// module off → import refused
await PUT(admin, '/api/settings/modules', { modules: { orderImport: false } });
ok((await upload(sup, '/api/order-imports', writeXlsx(rows))).s === 403, 'order import off → upload refused (403)');
await PUT(admin, '/api/settings/modules', { modules: { orderImport: true } });

// ════ 2. returnables ═════════════════════════════════════════════════════════════════════════════════════════════════════
const trips = (await G(admin, '/api/trips?size=100')).j.items.map(x => x.trip);
const tripC1 = trips.find(t => t.customerId === C1.id && t.status !== 'Cancelled'), tripOther = trips.find(t => t.customerId !== C1.id && t.status !== 'Cancelled')
  ?? (await P(sup, '/api/trips', { customerId: C2.id, stationId: (await G(admin, '/api/master/stations')).j[0].id, sourceRef: `RT-${tag}`, product: 'ديزل', qtyRequested: 1000 })).j?.trip;
ok(tripC1 && tripOther, `a trip to «${C1.name}» (${tripC1?.no}) and one to another site (${tripOther?.no}) found`);
const rb = { customerId: C1.id, kind: 'Ibc', qty: 10, description: 'حاويات IBC ألف لتر', dueBack: ksaDay(-5), unitValue: 450, lateFeePerDay: 2, tripId: tripC1.id, at: daysAgo(10), note: 'مع شحنة الزيوت' };
ok((await P(d1, '/api/returnables/batches', rb)).s === 403, 'the driver cannot record returnables');
ok((await P(sup, '/api/returnables/batches', { ...rb, tripId: tripOther.id })).s === 400, 'a trip of another site is refused');
ok((await P(sup, '/api/returnables/batches', { ...rb, dueBack: ksaDay(-20) })).s === 400, 'a due-back date before the delivery is refused');
const nb = await P(sup, '/api/returnables/batches', rb);
const RB = nb.j.batch;
ok(nb.s === 200 && RB.code.startsWith('RT-') && RB.outstanding === 10 && RB.tripNo === tripC1.no && RB.state === 'overdue' && RB.daysLate === 5,
  `batch ${RB?.code}: 10 IBC on trip ${RB?.tripNo}, due 5 days ago → overdue ${RB?.daysLate} days`, nb.j);
const ret = await P(sup, `/api/returnables/batches/${RB.id}/movements`, { type: 'Returned', qty: 4, tripId: tripC1.id, note: 'رجعت مع السائق' });
ok(ret.s === 200 && ret.j.batch.outstanding === 6 && ret.j.batch.returned === 4, 'returned 4 → 6 still at the site');
ok((await P(sup, `/api/returnables/batches/${RB.id}/movements`, { type: 'Lost', qty: 1 })).s === 400, 'a loss needs a reason');
const lost = await P(sup, `/api/returnables/batches/${RB.id}/movements`, { type: 'Lost', qty: 1, note: 'لم يُعثر عليها في الموقع' });
ok(lost.s === 200 && lost.j.batch.lost === 1 && lost.j.batch.outstanding === 5, 'lost 1 → 5 still at the site');
const tooMany = await P(sup, `/api/returnables/batches/${RB.id}/movements`, { type: 'Returned', qty: 6 });
ok(tooMany.s === 400 && /5/.test(tooMany.j.error), `returning more than is at the site refused: «${tooMany.j?.error}»`);
const par = await Promise.all(Array.from({ length: 4 }, () => P(sup, `/api/returnables/batches/${RB.id}/movements`, { type: 'Returned', qty: 2 })));
const det = (await G(sup, `/api/returnables/batches/${RB.id}`)).j;
ok(par.filter(r => r.s === 200).length === 2 && par.filter(r => r.s === 400).length === 2 && det.batch.outstanding === 1, `4 concurrent returns of 2 with 5 out: 2 accepted, 2 refused, 1 left (never below zero)`, par.map(r => [r.s, r.j?.error]));
const site = (await G(sup, `/api/returnables/sites/${C1.id}`)).j;
const ibc = site.balances.find(b => b.kind === 'Ibc');
ok(ibc && ibc.delivered === 10 && ibc.returned === 8 && ibc.lost === 1 && ibc.outstanding === 1 && ibc.overdue === 1, `site balance (IBC): delivered ${ibc?.delivered} · returned ${ibc?.returned} · lost ${ibc?.lost} · at site ${ibc?.outstanding} · overdue ${ibc?.overdue}`);
ok(site.movements.length === 5 && site.movements.some(m => m.tripNo === tripC1.no), 'site movements listed with their trip');
const drums = (await P(sup, '/api/returnables/batches', { customerId: C1.id, kind: 'Drum', qty: 3, dueBack: ksaDay(10) })).j.batch;
ok(drums.state === 'open' && drums.daysLate === 0 && drums.tripId == null, 'a second batch (3 drums, due in 10 days, no trip) is open, not overdue');
const od = (await G(sup, '/api/returnables?overdue=true')).j;
ok(od.rows.some(r => r.id === RB.id) && !od.rows.some(r => r.id === drums.id) && od.summary.overdue >= 1, 'overdue list: the IBC batch, not the drums');
const sc = (await G(sup, `/api/returnables/scan?code=${encodeURIComponent(RB.code.toLowerCase() + '/3')}`)).j;
ok(sc.item === 3 && sc.batch.batch.id === RB.id, `QR lookup «${RB.code}/3» → item 3 of the batch`);
ok((await G(sup, '/api/returnables/scan?code=RT-0000-9999')).s === 404, 'unknown label → 404');
// charges
const sug = det.batch.suggestedCharge;
ok(sug === 450 * 1 + 2 * 1 * 5, `suggested charge = lost 1 × 450 + 1 still out × 2 × 5 days late = ${sug}`);
ok((await P(admin, `/api/returnables/batches/${drums.id}/charge`, {})).s === 400, 'no charge on a batch with no delay, loss or damage');
ok((await P(d1, `/api/returnables/batches/${RB.id}/charge`, {})).s === 403, 'the driver cannot raise a charge');
const ch = await P(sup, `/api/returnables/batches/${RB.id}/charge`, { note: 'حسب العقد' });
ok(ch.s === 200 && ch.j.charge.amount === sug && ch.j.charge.status === 'Pending' && ch.j.charge.tripNo === tripC1.no, `«رسوم إرجاع» ${ch.j?.charge?.amount} pending on trip ${ch.j?.charge?.tripNo}`, ch.j);
const tc = (await G(sup, `/api/charges?tripId=${tripC1.id}`)).j.find(c => c.id === ch.j.charge.id);
ok(tc && tc.kind === 'Return' && tc.kindLabel === 'رسوم إرجاع' && tc.note.includes(RB.code), 'it is a TripCharge of kind Return in the trip charges (with the batch code)');
ok((await P(sup, `/api/returnables/batches/${RB.id}/charge`, {})).s === 400, 'a second charge while one is pending is refused');
const appr = await P(sup, `/api/charges/${ch.j.charge.id}/approve`, { note: 'معتمد' });
ok(appr.s === 200 && appr.j.status === 'Approved', 'the approver approves it like any trip charge');
ok((await G(sup, `/api/returnables/batches/${RB.id}`)).j.charges[0].status === 'Approved', 'the batch shows its charge approved');
// company B
ok((await G(gulf, `/api/returnables/batches/${RB.id}`)).s === 404 && (await P(gulf, `/api/returnables/batches/${RB.id}/movements`, { type: 'Returned', qty: 1 })).s === 404, "company B: company A's batch → 404");
ok(!(await G(gulf, '/api/returnables')).j.rows.some(r => r.id === RB.id), "company B's list has no batch of company A");
// the contractor portal: its sites only, no values
const cu = `contractor.rt.${tag}`;
const mkc = await P(admin, '/api/users', { username: cu, displayName: 'مقاول الإرجاع', password: 'Contractor-Returns-26', role: 'Contractor', siteIds: [C1.id] });
ok(mkc.s === 200, 'contractor account bound to «' + C1.name + '»');
const ctok = (await login(cu, 'Contractor-Returns-26')).token;
const pr = await G(ctok, '/api/portal/returnables');
const prs = pr.j?.[0];
ok(pr.s === 200 && pr.j.length === 1 && prs.site.id === C1.id && prs.batches.some(b => b.id === RB.id && b.outstanding === 1 && b.daysLate === 5), 'contractor portal: its site with the IBC batch (1 still out, 5 days late)');
ok(prs.batches.every(b => b.unitValue == null && b.suggestedCharge == null), 'the portal shows no values or charges');
ok((await G(ctok, '/api/returnables')).s === 403, 'the contractor cannot use the office endpoint');
await PUT(admin, '/api/settings/modules', { modules: { returnables: false } });
ok((await G(ctok, '/api/portal/returnables')).s === 403, 'returnables off → the portal section is refused too');
await PUT(admin, '/api/settings/modules', { modules: { portal: false } });
const pOff = await G(ctok, '/api/portal/me');
ok(pOff.s === 403 && /البوابة/.test(pOff.j.error), 'portal off → the contractor gets 403 «وحدة البوابة غير مفعّلة»');
const pa = await P(admin, '/api/users', { username: `c2.${tag}`, displayName: 'مقاول ثان', password: 'Contractor-Returns-26', role: 'Contractor', siteIds: [C1.id] });
ok(pa.s === 403, 'portal off → no new portal account', pa);
await PUT(admin, '/api/settings/modules', { modules: { portal: true, returnables: true } });

// ════ 4. equipment register ════════════════════════════════════════════════════════════════════════════════════════════
const tank = (await P(sup, `/api/sites/${C1.id}/tanks`, { name: `معدات ${tag}`, product: 'ديزل', capacity: 50000, safetyLevel: 1000, dailyUsage: 500 })).j;
await P(sup, `/api/sites/${C1.id}/tanks/${tank.id}/movements`, { kind: 'Count', qty: 20000, note: 'جرد افتتاحي للاختبار' });
const issue = (body) => P(sup, `/api/sites/${C1.id}/tanks/${tank.id}/movements`, { kind: 'Issue', ...body });
// free-text issues for an excavator before it is registered (the name is the join key)
const exName = `حفار ${tag}`;
await issue({ qty: 100, equipment: exName, equipmentMeter: 1000, at: daysAgo(3) });
await issue({ qty: 500, equipment: exName, equipmentMeter: 1010, at: daysAgo(2) });
const gen = { code: `gen-${tag}`, name: `مولد ${tag}`, type: 'مولد', customerId: C1.id, project: 'الكسارة', meterType: 'Hours', operator: 'سالم' };
ok((await P(d1, '/api/equipment', gen)).s === 403, 'the driver cannot register equipment');
const E1r = await P(sup, '/api/equipment', gen);
const E1 = E1r.j;
ok(E1r.s === 200 && E1.code === `GEN-${tag}`.toUpperCase() && E1.meterType === 'Hours', `equipment ${E1?.code} «${E1?.name}» registered (code upper-cased)`);
ok((await P(sup, '/api/equipment', { ...gen, name: 'آخر' })).s === 400, 'duplicate code refused');
ok((await P(sup, '/api/equipment', { ...gen, code: `X-${tag}` })).s === 400, 'duplicate name refused (the name links issues)');
const EX = (await P(sup, '/api/equipment', { code: `EX-${tag}`, name: exName, type: 'حفار', customerId: C1.id, meterType: 'Hours' })).j;
ok(EX?.id, 'the excavator is registered after its issues');
// issues: by id, by name, by code; the meter going back is refused; a meter that does not move is an anomaly
const i1 = await issue({ qty: 200, equipmentId: E1.id, equipmentMeter: 100, receivedBy: 'سالم', at: daysAgo(2) });
ok(i1.s === 200 && i1.j[0].equipment === E1.name && i1.j[0].equipmentId === E1.id, 'issue picks the equipment by id (its name kept on the issue)');
const i2 = await issue({ qty: 300, equipment: E1.name, equipmentMeter: 110, at: daysAgo(1) });
ok(i2.s === 200 && i2.j[0].equipmentId === E1.id, 'issue typed by name is linked to the register');
const i3 = await issue({ qty: 400, equipment: E1.code.toLowerCase(), equipmentMeter: 115 });
ok(i3.s === 200 && i3.j[0].equipmentId === E1.id && i3.j[0].equipment === E1.name, 'issue typed by code is linked (the name stored)');
const back = await issue({ qty: 10, equipmentId: E1.id, equipmentMeter: 90 });
ok(back.s === 400 && /أقل من آخر قراءة/.test(back.j.error), `meter going back refused: «${back.j?.error}»`);
const i4 = await issue({ qty: 50, equipmentId: E1.id, equipmentMeter: 115 });
ok(i4.s === 200, 'same meter reading again accepted (flagged as an anomaly)');
const free = await issue({ qty: 20, equipment: 'مضخة مياه قديمة' });
ok(free.s === 200 && free.j[0].equipmentId == null && free.j[0].equipment === 'مضخة مياه قديمة', 'free text that matches nothing stays allowed (backward compatible)');
const ED = (await G(sup, `/api/equipment/${E1.id}`)).j;
ok(ED.usage.liters === 950 && ED.usage.times === 4 && ED.usage.meterFrom === 100 && ED.usage.meterTo === 115 && ED.usage.norm === 30, `usage: 950 L in 4 issues, meter 100 → 115, norm ${ED.usage.norm} L/h`);
ok(ED.usage.rate === Math.round((300 + 400) / 15 * 100) / 100, `rate = (300 + 400) ÷ 15 h = ${ED.usage.rate} L/h (the first fill and the no-advance fill are not in the rate)`);
const codes = ED.issues.map(x => x.anomalyCode).filter(Boolean).sort();
ok(ED.usage.anomalies === 2 && codes.join(',') === 'above-norm,meter-still', `anomalies: ${codes.join(', ')} (80 L/h > 30 × 1.15; meter did not move)`);
ok(ED.issues.find(x => x.rate === 30)?.anomaly == null, '300 L over 10 h = 30 L/h is within the norm');
const EXD = (await G(sup, `/api/equipment/${EX.id}`)).j;
ok(EXD.usage.liters === 600 && EXD.usage.rate === 50 && EXD.usage.anomalies === 1 && EXD.issues.every(x => x.linked === false), 'excavator: the 2 free-text issues typed before registering join by name (50 L/h > 25 norm → 1 anomaly)');
const cons = (await G(sup, `/api/sites/${C1.id}/consumption`)).j;
const cg = cons.equipment.find(e => e.equipment === E1.name);
ok(cg?.registered?.code === E1.code && cg.registered.anomalies === 2 && cg.registered.rateUnit === 'لتر/ساعة', 'site consumption per equipment carries the register: code, rate unit, anomalies');
ok(cons.equipment.some(e => e.equipment === 'مضخة مياه قديمة' && e.registered == null), 'unregistered names still listed');
const L = (await G(sup, `/api/equipment?siteId=${C1.id}`)).j;
const l1 = L.rows.find(r => r.id === E1.id);
ok(l1 && l1.liters30 === 950 && l1.anomalies30 === 2 && l1.site === C1.name && L.types.some(t => t.type === 'مولد' && t.hours === 30), 'register list: last 30 days per equipment, and the type norms');
// transfer between sites
ok((await PUT(sup, `/api/equipment/${E1.id}`, { ...gen, customerId: C2.id })).s === 400, 'changing the site by editing is refused (use «نقل المعدة»)');
ok((await P(sup, `/api/equipment/${E1.id}/transfer`, { toCustomerId: C1.id })).s === 400, 'transfer to the site it is at refused');
const tr = await P(sup, `/api/equipment/${E1.id}/transfer`, { toCustomerId: C2.id, toProject: 'توسعة المصنع', returnDue: ksaDay(-1), transportCost: 750, at: daysAgo(3), note: 'سطحة' });
const T = tr.j?.transfers?.[0];
ok(tr.s === 200 && tr.j.equipment.customerId === C2.id && tr.j.equipment.project === 'توسعة المصنع', `moved to «${C2.name}» (project «توسعة المصنع»)`);
ok(T && T.to === C2.name && T.from === C1.name && T.transportCost === 750 && T.overdue === true && T.daysLate === 1, `transfer recorded: ${T?.from} → ${T?.to}, cost ${T?.transportCost}, return due yesterday → overdue ${T?.daysLate} day`);
const ov = (await G(sup, '/api/equipment/transfers?overdue=true')).j;
ok(ov.some(t => t.id === T.id && t.equipment.code === E1.code), 'overdue transfers list shows it');
const wrong = await issue({ qty: 10, equipmentId: E1.id, equipmentMeter: 120 });
ok(wrong.s === 400 && wrong.j.error.includes(C2.name), `an issue at the old site is refused: «${wrong.j?.error}»`);
const rt = await P(sup, `/api/equipment/transfers/${T.id}/return`, { transportCost: 700 });
ok(rt.s === 200 && rt.j.equipment.customerId === C1.id && rt.j.transfers.find(t => t.id === T.id).returnedAt && rt.j.transfers.find(t => t.isReturn)?.transportCost === 700, 'return: back at the first site, the transfer closed, the move back recorded (cost 700)');
ok((await P(sup, `/api/equipment/transfers/${T.id}/return`, {})).s === 400, 'returning twice refused');
ok(!(await G(sup, '/api/equipment/transfers?overdue=true')).j.some(t => t.id === T.id), 'no longer overdue');
ok((await issue({ qty: 10, equipmentId: E1.id, equipmentMeter: 120 })).s === 200, 'issues at its site accepted again');
const qr = (await G(sup, `/api/equipment/scan?code=${encodeURIComponent('FUELUP:EQ:' + E1.code)}`)).j;
ok(qr.id === E1.id, 'QR lookup by the label text');
ok((await G(d1, '/api/equipment')).s === 403, 'the driver cannot read the register');
ok((await G(gulf, `/api/equipment/${E1.id}`)).s === 404 && !(await G(gulf, '/api/equipment')).j.rows.some(r => r.id === E1.id), "company B: company A's equipment → 404 and not listed");
await PUT(admin, '/api/settings/modules', { modules: { equipment: false } });
ok((await G(sup, '/api/equipment')).s === 403, 'equipment register off → 403');
ok((await issue({ qty: 10, equipment: 'مولد قديم' })).s === 200, 'tank issues with free text keep working with the register off');
await PUT(admin, '/api/settings/modules', { modules: { equipment: true } });

console.log(`\n${pass} passed, ${fails} failed`);
