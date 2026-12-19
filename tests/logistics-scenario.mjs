// «عرض الدورة اللوجستية» (Seed__LogisticsScenario): checks the demo data the API loads at start-up (backend/src/FuelUp.Api/LogisticsSeed.cs).
//   run-api.sh <checkout> <port> <db> Seed__LogisticsScenario=true App__Environment=trial
//   API=http://127.0.0.1:<port> MFA_STORE=/tmp/x.json node tests/logistics-scenario.mjs                  → asserts the scenario
//   … SNAPSHOT_OUT=/tmp/snap.json   writes a fingerprint of the scenario's data;
//   restart the API on the same database, then SNAPSHOT_IN=/tmp/snap.json API_LOG=<api log>               → nothing changed, the log says «already present»
//   with App__Environment=production on a fresh database: EXPECT=refused API_LOG=<api log>                → no scenario data, the log says it was refused
import { readFileSync, writeFileSync } from 'node:fs';
import { call as rawCall, token } from './fuauth.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 600)); } };
const G = (t, p) => call(t, 'GET', p);
const near = (a, b, e = 0.01) => a != null && b != null && Math.abs(Number(a) - Number(b)) < e;
const NAME = 'شركة الخليج للمقاولات (العرض)', CARRIER = 'ناقل الشرقية للنقل (العرض)';
const ksa = (d = 0) => new Date(Date.now() + 3 * 3600e3 - d * 86400e3).toISOString().slice(0, 10);
const from = ksa(12), to = ksa(0);
const log = process.env.API_LOG ? readFileSync(process.env.API_LOG, 'utf8') : null;

const admin = await token('admin');
ok(!!admin, 'admin signs in (two-step verification)');
const customers = (await G(admin, '/api/master/customers')).j;
const mine = customers.filter(c => c.name.startsWith(NAME));

if (process.env.EXPECT === 'refused') {
  const carriers = (await G(admin, '/api/carriers')).j;
  ok(mine.length === 0 && !carriers.some(c => c.name === CARRIER), 'App__Environment=production: no scenario customer or carrier was created');
  if (log) ok(/Seed__LogisticsScenario is ignored: the demo scenario is never loaded in production/.test(log), 'the API log says the scenario was refused in production');
  console.log(process.exitCode ? '\nlogistics-scenario (refused): FAILURES' : '\nlogistics-scenario (refused): all passed');
  process.exit();
}

const siteA = mine.find(c => c.name === NAME), siteB = mine.find(c => c.name !== NAME);
ok(mine.length === 2 && siteA && siteB && siteA.site !== siteB.site, `one contractor, two delivery sites: «${siteA?.site}» and «${siteB?.site}»`);

// ── quotes ──
const quotes = (await G(admin, '/api/quotes')).j.filter(q => q.customerName.startsWith(NAME));
const qa = quotes.find(q => q.sites?.length === 2);
ok(qa && qa.status === 'Converted' && qa.sites.every(s => s.orderNo) && near(qa.amount, 2400) && near(qa.margin, 1000) && qa.carrierName === CARRIER,
  `${qa?.no}: 20,000 L split ${qa?.sites.map(s => `${s.qty} → ${s.orderNo}`).join(' / ')}, carrier «${qa?.carrierName}», margin ${qa?.margin}`, qa);
const qb = quotes.find(q => q.status === 'Draft'), qc = quotes.find(q => q.status === 'Rejected');
ok(qb && !qb.carrierId && qb.estimate.lines.some(l => l.label === 'مستحق السائق' && near(l.amount, 500)) && qb.estimate.lines.some(l => l.label === 'الديزل' && l.amount != null),
  `${qb?.no} draft, own fleet: ${qb?.estimate.lines.map(l => `${l.label} ${l.amount}`).join('، ')}`, qb);
ok(qc && qc.decisionNote?.length > 10, `${qc?.no} rejected: «${qc?.decisionNote}»`);
const hubB = (await G(admin, `/api/orders/${qa.sites.find(s => s.siteId === siteB.id).orderId}`)).j;
const acc = hubB.history?.find(h => h.action === 'قبول الناقل للطلب');
ok(acc && acc.detail.includes(CARRIER), `order ${hubB.order?.no} (site B) accepted by the carrier: «${acc?.detail}»`, hubB.history);

// ── trip profit and truck profit ──
const tp = (await G(admin, `/api/reports/trip-profit?from=${from}&to=${to}`)).j;
const rows = tp.rows.filter(r => r.customer?.startsWith(NAME));
const pA = rows.find(r => r.orderNo === qa.sites.find(s => s.siteId === siteA.id).orderNo), pB = rows.find(r => r.orderNo === qa.sites.find(s => s.siteId === siteB.id).orderNo);
ok(rows.length === 12, `trip profit: ${rows.length} scenario trips (10 project + 2 of ${qa.no})`, rows.map(r => r.tripNo));
ok(pA && pA.revenue.basis === 'recorded' && near(pA.revenue.amount, 1439.4) && pA.fuel.basis === 'recorded' && near(pA.fuel.amount, 297) && pA.allowance.basis === 'recorded' && near(pA.allowance.amount, 250) && !pA.estimated,
  `own trip ${pA?.tripNo}: revenue ${pA?.revenue.amount} (invoice), diesel ${pA?.fuel.amount}, allowance ${pA?.allowance.amount} — all recorded → profit ${pA?.profit}`, pA);
ok(pB && pB.revenue.basis === 'recorded' && near(pB.revenue.amount, 959.76) && pB.carrierCost.basis === 'recorded' && near(pB.carrierCost.amount, 560) && near(pB.profit, 399.76),
  `carrier trip ${pB?.tripNo}: revenue ${pB?.revenue.amount} − carrier bill ${pB?.carrierCost.amount} = ${pB?.profit}`, pB);
const days = new Set(rows.map(r => r.date.slice(0, 10)));
ok(days.size >= 6, `trips spread over ${days.size} days (${[...days].sort().join(', ')})`);
const tk = (await G(admin, `/api/reports/truck-profit?from=${from}&to=${to}`)).j;
const sum = (xs, f) => xs.reduce((a, x) => a + Number(f(x)), 0);
ok(sum(tk.trucks, t => t.trips) === tk.summary.trips && tk.summary.trips === tp.rows.length && near(sum(tk.trucks, t => t.revenue), tk.summary.revenue) && near(sum(tk.trucks, t => t.profit), tk.summary.profit),
  `truck profit rows add up: ${tk.trucks.length} trucks, ${tk.summary.trips} trips, revenue ${tk.summary.revenue}, profit ${tk.summary.profit}`, tk.summary);
ok(near(tk.summary.tripProfit, sum(tp.rows, r => r.profit)), `truck report trip profit ${tk.summary.tripProfit} = trip report ${sum(tp.rows, r => r.profit).toFixed(2)}`);

// ── site consumption ──
const cons = (await G(admin, `/api/sites/${siteA.id}/consumption?from=${from}&to=${to}`)).j;
const tank = cons.tanks?.[0], gen3 = cons.equipment?.find(e => e.equipment === 'مولد 3'), dig = cons.equipment?.find(e => e.equipment === 'حفار 12');
ok(tank && near(tank.received, 11995) && near(tank.issued, 1950) && near(tank.closing, tank.balanceNow) && tank.receipts[0]?.receiptNo, `«${tank?.name}»: received ${tank?.received} (${tank?.receipts[0]?.tripNo}), issued ${tank?.issued}, closing ${tank?.closing} = book`, tank);
ok(gen3 && near(gen3.liters, 1050) && gen3.times === 2 && near(gen3.meterSpan, 15) && near(gen3.litersPerUnit, 30) && dig && near(dig.liters, 900),
  `«مولد 3» ${gen3?.liters} L, hour meter ${gen3?.meterFrom} → ${gen3?.meterTo} = ${gen3?.litersPerUnit} L/hour; «حفار 12» ${dig?.liters} L`, cons.equipment);

// ── finance ──
const carrier = (await G(admin, '/api/carriers')).j.find(c => c.name === CARRIER);
const bills = (await G(admin, `/api/carrier-bills?carrierId=${carrier?.id}`)).j;
ok(carrier?.approved && carrier.trucks === 1 && carrier.drivers === 1 && bills.length === 1 && bills[0].status === 'Approved' && near(bills[0].total, 644) && near(bills[0].paid, 300) && near(bills[0].remaining, 344),
  `carrier bill ${bills[0]?.no}: total ${bills[0]?.total}, paid ${bills[0]?.paid}, remaining ${bills[0]?.remaining}`, bills);
const al = (await G(admin, '/api/allowances')).j.rows.find(r => r.tripNo === pA?.tripNo);
ok(al && al.status === 'Approved' && near(al.amount, 250) && near(al.paid, 150) && near(al.remaining, 100), `allowance ${al?.tripNo}: 250 approved, paid ${al?.paid}`);
const invs = (await G(admin, '/api/invoices')).j.filter(i => i.customerName?.startsWith(NAME));
const collected = await Promise.all(invs.map(async i => sum((await G(admin, `/api/invoices/${i.id}/collections`)).j, p => p.amount)));
ok(invs.length === 2 && invs.every(i => i.status === 'Issued') && collected.includes(1000), `invoices ${invs.map((i, k) => `${i.no} ${i.total} (collected ${collected[k]})`).join(' · ')}`, invs);

// ── projects: certificates ──
const certs = (await G(admin, '/api/certificates')).j.filter(c => c.customer?.startsWith(NAME));
const c1 = certs.find(c => c.status === 'Approved'), c2 = certs.find(c => c.status === 'Submitted');
ok(c1 && near(c1.totals.approved, 12350) && near(c1.totals.beforeChanges, 12000) && near(c1.totals.pending, 0) && c1.lines === 9,
  `${c1?.no} ${c1?.statusLabel}: ${c1?.lines} lines, approved ${c1?.totals.approved} (before changes ${c1?.totals.beforeChanges})`, c1);
ok(c2 && c2.statusLabel === 'قيد المراجعة' && c2.reviewLines === 2 && near(c2.totals.underReview, 3000), `${c2?.no} ${c2?.statusLabel}: ${c2?.reviewLines} lines, ${c2?.totals.underReview}`, c2);
const d1 = (await G(admin, `/api/certificates/${c1?.id}`)).j;
const coLine = d1.groups?.flatMap(g => g.lines).find(l => l.kind === 'ChangeOrder');
const co = (await G(admin, '/api/change-orders')).j.find(x => x.no === coLine?.ref);
ok(co && co.status === 'Approved' && near(co.priceImpact, 350) && co.files === 1 && d1.certificate.reviewerName === 'م. سارة' && d1.trail?.some(e => e.onBehalfOf === 'م. سارة — المكتب الاستشاري'),
  `${co?.no} +${co?.priceImpact} with ${co?.files} file, decided on behalf of «م. سارة — المكتب الاستشاري»`, { co, trail: d1.trail?.slice(0, 3) });

// ── idempotency: fingerprint of everything above ──
const snap = {
  sites: mine.map(c => c.id).sort(), quotes: quotes.map(q => `${q.no}:${q.status}`).sort(), trips: rows.map(r => `${r.tripNo}:${r.status}:${r.profit}`).sort(),
  certs: certs.map(c => `${c.no}:${c.status}:${c.totals.approved}`).sort(), bills: bills.map(b => `${b.no}:${b.paid}`), invoices: invs.map(i => i.no).sort(),
  tank: [tank?.received, tank?.issued, tank?.balanceNow], vehicles: (await G(admin, '/api/master/vehicles')).j.length, carriers: (await G(admin, '/api/carriers')).j.length,
};
if (process.env.SNAPSHOT_OUT) writeFileSync(process.env.SNAPSHOT_OUT, JSON.stringify(snap, null, 1));
if (process.env.SNAPSHOT_IN) {
  const before = JSON.parse(readFileSync(process.env.SNAPSHOT_IN, 'utf8'));
  ok(JSON.stringify(before) === JSON.stringify(snap), 'after a restart on the same database nothing changed (same sites, quotes, trips, certificates, bills, invoices, tank, fleet)', { before, now: snap });
  if (log) ok(/Logistics scenario already present/.test(log) && /Nothing changed/.test(log), 'the API log says the scenario was already present');
}
console.log(process.exitCode ? '\nlogistics-scenario: FAILURES' : '\nlogistics-scenario: all passed');
