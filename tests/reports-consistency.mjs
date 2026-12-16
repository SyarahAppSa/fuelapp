// Reports, Excel and dashboard drill-down: for one period (default November 2026) and identical filters,
//  • the Excel file holds ALL the rows the screen shows (no paging truncation), the same operation numbers and the same totals,
//    the filters are applied to the export, cancelled rows are not counted, and every row lies inside the KSA days of the period;
//  • every Excel export carries the definitions «المحمّل مقابل المسلّم» and «قراءة العداد مقابل السند» and the filters used (sheet «تعريفات»);
//  • every dashboard number equals the records its drill-down link opens (same filters, same period);
//  • the orders list accepts a date period (it failed with 500 before).
// Run on a fresh database WITH the sample data (Seed__Sample=true …):
//   API=http://127.0.0.1:5103 PERIOD=2026-11 node tests/reports-consistency.mjs
import { call, token, B } from './fuauth.mjs';
import { readXlsx, table } from './xlsx-read.mjs';

const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const PERIOD = process.env.PERIOD || '2026-11';
const [Y, M] = PERIOD.split('-').map(Number);
const from = `${PERIOD}-01`, to = `${PERIOD}-${String(new Date(Date.UTC(Y, M, 0)).getUTCDate()).padStart(2, '0')}`;
const sum = (a, f) => Math.round(a.reduce((s, x) => s + (Number(f(x)) || 0), 0) * 1000) / 1000;
const ksaDay = (iso) => new Date(new Date(iso).getTime() + 3 * 3600e3).toISOString().slice(0, 10);
const DEF_LOADED = 'المحمّل مقابل المسلّم', DEF_METER = 'قراءة العداد مقابل السند';

const admin = await token('admin');
async function xlsx(path) {
  const r = await fetch(B + path, { headers: { authorization: 'Bearer ' + admin } });
  return { s: r.status, wb: r.ok ? readXlsx(Buffer.from(await r.arrayBuffer())) : null };
}
const part = async (name, fn) => { try { await fn() } catch (e) { ok(false, `${name}: ${e.message}`) } };
const notesText = (wb) => (wb.rows('تعريفات') ?? []).flat().join(' ');

// ── 1. fill operations: screen vs Excel ─────────────────────────────────────────────────────────────────────────
const qs = `from=${from}&to=${to}`;
const screen = (await call(admin, 'GET', `/api/reports/fill-operations?${qs}`)).j;
const S = screen.summary, rows = screen.rows;
await part('fill operations', async () => {
  ok(rows.length > 0, `fill operations ${PERIOD}: ${rows.length} rows on screen (sample data present)`);
  ok(rows.every(r => r.at.slice(0, 10) >= from && r.at.slice(0, 10) <= to), `every row's KSA date lies in ${from} … ${to}`);
  ok(!rows.some(r => r.status === 'ملغاة'), 'no cancelled operation is listed or counted');
  ok(S.loaded != null && S.loaded === sum(rows, r => r.loaded) && S.computed === sum(rows, r => r.computed) && S.receipt === sum(rows, r => r.receipt),
    `summary = sum of rows: loaded ${S.loaded}, delivered (meter) ${S.computed}, receipt ${S.receipt}`);
  ok(S.loadDifference != null && S.loadDifference === sum(rows, r => r.loadDifference) && S.difference === sum(rows, r => r.difference),
    `differences = sum of rows: delivered − loaded ${S.loadDifference}, meter − receipt ${S.difference}`);
  ok(rows.every(r => r.loadDifference == null || (r.loaded != null && r.computed != null && Math.abs(r.loadDifference - (r.computed - r.loaded)) < 0.001)),
    'every row: «فرق المسلّم عن المحمّل» = المسلّم − المحمّل (one sign)');
  const inTransit = sum(rows.filter(r => r.computed == null), r => r.loaded);
  ok(S.loadedNotDelivered === inTransit && Math.abs((S.loaded - S.computed - S.loadedNotDelivered) + S.loadDifference) < 0.001,
    `«محمّل لم يُفرَّغ بعد» ${S.loadedNotDelivered} = loaded of rows with nothing delivered (${inTransit}); loaded ${S.loaded} − delivered ${S.computed} − not unloaded ${S.loadedNotDelivered} = −(${S.loadDifference})`);

  const X = await xlsx(`/api/reports/fill-operations?${qs}&format=xlsx`);
  const T = X.wb && table(X.wb, 'العمليات');
  ok(X.s === 200 && T, `Excel downloaded (${X.s}), sheets: ${X.wb?.sheets.join('، ')}`);
  const col = (re) => T.head.find(h => re.test(h));
  const cLoaded = col(/^المحمّل/), cDelivered = col(/^المسلّم/), cReceipt = col(/^السند|المعتمدة من العميل/), cNo = col(/رقم العملية/);
  ok(T.rows.length === rows.length, `Excel rows ${T.rows.length} = screen rows ${rows.length} (no paging truncation)`);
  ok(JSON.stringify(T.rows.map(r => r[cNo]).sort()) === JSON.stringify(rows.map(r => r.no).sort()), 'same operation numbers in the screen and in Excel');
  ok(cLoaded && sum(T.rows, r => r[cLoaded]) === S.loaded, `Excel column «${cLoaded}» total ${cLoaded && sum(T.rows, r => r[cLoaded])} = screen ${S.loaded}`);
  ok(cDelivered && sum(T.rows, r => r[cDelivered]) === S.computed && cReceipt && sum(T.rows, r => r[cReceipt]) === S.receipt,
    `Excel delivered ${cDelivered && sum(T.rows, r => r[cDelivered])} / receipt ${cReceipt && sum(T.rows, r => r[cReceipt])} = screen ${S.computed} / ${S.receipt}`);
  const cDiff = col(/^فرق المسلّم عن المحمّل/);
  ok(cDiff && !T.head.some(h => /^فرق المحمّل عن المسلّم/.test(h)) && Math.abs(sum(T.rows, r => r[cDiff]) - S.loadDifference) < 0.001,
    `Excel «${cDiff}» total ${cDiff && sum(T.rows, r => r[cDiff])} = screen ${S.loadDifference} (one difference, delivered − loaded)`);
  const notes = X.wb && notesText(X.wb);
  ok(notes && notes.includes(DEF_LOADED) && notes.includes(DEF_METER), 'Excel sheet «تعريفات» defines «المحمّل مقابل المسلّم» and «قراءة العداد مقابل السند»');
  ok(notes && notes.includes(from) && notes.includes(to) && notes.includes(String(rows.length)), 'Excel notes state the period filter and the row count');
  const nrow = (X.wb.rows('تعريفات') ?? []).find(r => String(r[0] ?? '').startsWith('محمّل لم يُفرَّغ بعد'));
  ok(nrow && Math.abs(Number(nrow[1]) - S.loadedNotDelivered) < 0.001 && notes.includes('يشمل العمليات التي فُرّغت فقط'),
    `Excel «تعريفات»: «محمّل لم يُفرَّغ بعد» ${nrow?.[1]} = screen ${S.loadedNotDelivered}, and the definition says the difference covers unloaded operations only`);

  // same filter (one driver) on screen and in Excel
  const drv = rows[0]?.driverId;
  const sd = (await call(admin, 'GET', `/api/reports/fill-operations?${qs}&driverId=${drv}`)).j;
  const xd = await xlsx(`/api/reports/fill-operations?${qs}&driverId=${drv}&format=xlsx`);
  ok(drv && sd.rows.length > 0 && sd.rows.length < rows.length && table(xd.wb, 'العمليات').rows.length === sd.rows.length,
    `driver filter applied to the export too: screen ${sd.rows.length}, Excel ${xd.wb && table(xd.wb, 'العمليات').rows.length}`);
});

// ── 2. dashboard: every number = the records behind its link ────────────────────────────────────────────────────
await part('dashboard', async () => {
  const D = (await call(admin, 'GET', `/api/dashboard/summary?${qs}`)).j;
  ok(D.operations === S.count && D.loaded === S.loaded && D.delivered === S.computed && D.netDifference === S.loadDifference && D.loadedNotDelivered === S.loadedNotDelivered,
    `dashboard period cards = fill-operations report: ops ${D.operations}/${S.count}, loaded ${D.loaded}/${S.loaded}, delivered ${D.delivered}/${S.computed}, net (delivered − loaded) ${D.netDifference}/${S.loadDifference}, not unloaded ${D.loadedNotDelivered}/${S.loadedNotDelivered}`);
  const trips = async (q) => (await call(admin, 'GET', `/api/trips?size=1&${q}`)).j.total;
  ok(await trips(qs) === D.operations, `trips list for the period (loading date) = ${D.operations} operations`);
  ok(await trips('scope=open') === D.open, `«مفتوحة الآن» ${D.open} = trips?scope=open`);
  ok(await trips('status=AwaitingApproval') === D.awaitingApproval && await trips('status=UnderReview') === D.underReview,
    `«بانتظار الاعتماد» ${D.awaitingApproval} and «تحت المراجعة» ${D.underReview} = trips lists`);
  const ops = async (q) => (await call(admin, 'GET', `/api/reports/fill-operations?${qs}&${q}`)).j;
  let bad = [];
  for (const p of D.byCustomer) { const r = await ops('customerId=' + p.id); if (!p.id || r.summary.computed !== p.value) bad.push(`customer ${p.label}`) }
  for (const p of D.byStation) { const r = await ops('stationId=' + p.id); if (!p.id || r.summary.loaded !== p.value) bad.push(`station ${p.label}`) }
  for (const p of D.byDriver) { const r = await ops('driverId=' + p.id); if (!p.id || r.summary.loaded !== p.value) bad.push(`driver ${p.label}`) }
  ok(D.byCustomer.length > 0 && bad.length === 0, `top lists and station bars open the same liters in the report (${D.byCustomer.length + D.byStation.length + D.byDriver.length} links) ${bad.join(', ')}`);
  bad = [];
  for (const p of D.byStatus) if (await trips(`${qs}&dateBy=created&status=${p.status}`) !== p.value) bad.push(p.label);
  ok(D.byStatus.length > 0 && bad.length === 0, `status donut (trips created in the period) = trips lists by status ${bad.join(', ')}`);
  const m = D.monthly.find(x => x.month === PERIOD);
  ok(m && m.liters === S.loaded, `12-month chart ${PERIOD}: ${m?.liters} L = report loaded ${S.loaded}`);
  ok(D.scopes && D.scopes.open === 'now' && D.scopes.loaded === 'period', 'summary states which numbers are «الآن» and which are «للفترة»');
});

// ── 3. orders: a date period is accepted and applied on KSA days ────────────────────────────────────────────────
await part('orders', async () => {
  const o = await call(admin, 'GET', `/api/orders?${qs}&size=100`);
  let all = [], page = 1;
  for (;;) { const r = (await call(admin, 'GET', `/api/orders?size=100&page=${page}`)).j; all.push(...r.items); if (all.length >= r.total) break; page++ }
  const expected = all.filter(x => ksaDay(x.createdAt) >= from && ksaDay(x.createdAt) <= to).length;
  ok(o.s === 200 && o.j.total === expected, `orders ${PERIOD}: status ${o.s}, ${o.j?.total} orders = ${expected} created in the KSA period`);
});

// ── 4. loading documentation: all pages vs Excel (the sample's documented month, and the requested period) ─────
await part('loading docs', async () => {
  async function loadingDocs(q) {
    const items = []; let p = 1, first;
    for (;;) { const r = (await call(admin, 'GET', `/api/fill-reports/loading?${q}&page=${p}`)).j; first ??= r; items.push(...r.items); if (items.length >= r.total || r.items.length === 0) break; p++ }
    return { totals: first.totals, total: first.total, items };
  }
  const latest = (await call(admin, 'GET', '/api/fill-reports/loading')).j.items[0];
  const periods = [[from, to]];
  if (latest) { const d = ksaDay(latest.firstPhotoAt); const [y, mo] = d.split('-').map(Number); periods.push([`${d.slice(0, 7)}-01`, `${d.slice(0, 7)}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`]) }
  for (const [f, t] of periods) {
    const q = `from=${f}&to=${t}`;
    const L = await loadingDocs(q);
    const LX = await xlsx(`/api/fill-reports/loading?${q}&format=xlsx`);
    const LT = table(LX.wb, 'توثيق التعبئة');
    const qcol = LT.head.find(h => /الكمية المحمّلة/.test(h));
    ok(LT.rows.length === L.total && L.items.length === L.total && sum(LT.rows, r => r[qcol]) === sum(L.items, r => r.loadedQty),
      `loading docs ${f}…${t}: screen ${L.items.length} rows over ${Math.ceil(L.total / 25) || 0} pages, Excel ${LT.rows.length}, loaded ${sum(L.items, r => r.loadedQty)} = ${sum(LT.rows, r => r[qcol])}`);
    ok(L.items.every(r => ksaDay(r.firstPhotoAt) >= f && ksaDay(r.firstPhotoAt) <= t), 'every loading record lies in the KSA period');
    const n = notesText(LX.wb);
    ok(n.includes(DEF_LOADED) && n.includes(DEF_METER) && n.includes(f), 'loading-docs Excel carries the definitions and the period');
  }
});
