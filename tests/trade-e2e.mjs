// «التجارة واللوجستيات» acceptance through the API (docs/TRADE.md): CRM, customs clearance, international shipping and storage yards.
//   • customs: lookups → clearance contract (activation needs «الاعتماد») → transaction with two 40' containers through its stages
//     (a stage needing documents is refused without them) → payment request for duties (approve → pay → disbursement) → charges from the
//     contract + an agent cost → combined invoice (services + VAT, disbursements without VAT) → issue (approver only) → partial receipt sent
//     twice with the same clientId (collected once) → statement, balances and aging → accounting events raised once each (unique keys);
//   • shipping: sea FCL shipment, milestones, freight sold and bought, linked to the clearance, invoiced, profit;
//   • yards: yard, zone, storage contract (5 free days), container gated in 10 days ago, billing preview = 5 chargeable days + handling,
//     billing run, a second run bills nothing new (no double count), cancelling the invoice frees the days again, gate-out;
//   • CRM: lead → qualify → convert → opportunity won, activity done, complaint resolved, reports;
//   • roles: viewer reads but cannot write, an account with the module but without «الاعتماد» cannot activate / issue, an operations
//     supervisor without the sections is refused; module switched off → refused; company B sees none of company A's records.
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5940 node tests/trade-e2e.mjs
import { call as rawCall, login, token } from './fuauth.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
let fails = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (!c && extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 400) : '')); if (!c) { fails++; process.exitCode = 1 } };
const G = (t, p) => call(t, 'GET', p);
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const tag = Date.now().toString(36).slice(-5);
const near = (a, b, e = 0.011) => a != null && b != null && Math.abs(Number(a) - Number(b)) < e;
const ksa = (n = 0) => new Date(Date.now() + 3 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const iso = (n = 0) => new Date(Date.now() + n * 86400e3).toISOString();
const uuid = () => crypto.randomUUID();

const admin = await token('admin'), sup = await token('supervisor'), gulf = await token('gulf.admin');
ok(admin && sup && gulf, 'sign in admin, supervisor (no trade sections) and company B admin');
const mk = async (username, role, levels) => {
  const r = await call(admin, 'POST', '/api/users', { username, displayName: username, password: 'Trade-E2E-Pass-2026', role, ...(levels ? { levels } : {}) });
  ok(r.s === 200, `admin creates ${username} (${role})`, r.j);
  return (await login(username, 'Trade-E2E-Pass-2026')).token;
};
const viewer = await mk(`tview.${tag}`, 'Viewer');
const clerk = await mk(`tclerk.${tag}`, 'Custom', { Crm: 'Edit', Customs: 'Edit', Shipping: 'Edit', Yards: 'Edit', Export: 'Edit' });

// ── master data ───────────────────────────────────────────────────────────────────────────────────────────────────
const L = async (kind, name, extra = {}) => {
  const r = await P(admin, '/api/trade/lookups', { kind, name: `${name} ${tag}`, vatable: false, seq: 0, isActive: true, ...extra });
  ok(r.s === 200 && r.j.id, `lookup ${kind}: ${name}`, r.j); return r.j.id;
};
const port = await L('trade.port', 'ميناء جدة', { code: 'JED' + tag, group: 'Sea' }), pol = await L('trade.port', 'ميناء نينغبو', { group: 'Sea' });
const office = await L('customs.office', 'جمرك جدة'), agent = await L('trade.agent', 'وكيل الاختبار'), line = await L('shipping.line', 'خط الاختبار', { group: 'Sea' });
const svc = await L('customs.charge', 'أتعاب التخليص', { group: 'Service', rate: 1200, vatable: true });
const hdl = await L('customs.charge', 'مناولة', { group: 'Service', rate: 300, vatable: true });
const duty = await L('customs.charge', 'رسوم جمركية', { group: 'Disbursement' });
const agc = await L('customs.charge', 'عمولة وكيل', { group: 'Cost' });
const frt = await L('shipping.charge', 'شحن بحري', { group: 'Freight' });
ok((await P(admin, '/api/trade/lookups', { kind: 'trade.port', name: `ميناء جدة ${tag}`, group: 'Sea', vatable: false, seq: 0, isActive: true })).s === 400, 'a duplicate lookup name is refused (400)');
ok((await P(viewer, '/api/trade/lookups', { kind: 'trade.port', name: `x ${tag}`, group: 'Sea', vatable: false, seq: 0, isActive: true })).s === 403, 'viewer cannot add a lookup (403)');

const cR = await P(admin, '/api/master/customers', { name: `مستورد الاختبار ${tag}`, site: 'جدة — المستودع' });
const C = (await G(clerk, '/api/trade/customers')).j.find(c => c.name === `مستورد الاختبار ${tag}`);
ok(cR.s === 200 && C?.id, `a new customer for the flows, in the trade picker of a clerk without master data: ${C?.name}`, cR.j);
ok((await G(sup, '/api/trade/customers')).s === 403, 'operations supervisor (no trade section) cannot read the trade customer picker (403)');

// ── customs ───────────────────────────────────────────────────────────────────────────────────────────────────────
const agR = await P(clerk, '/api/customs/agreements', { kind: 'Contract', customerId: C.id, title: `عقد تخليص ${tag}`, from: ksa(-30), to: ksa(300), paymentDays: 30,
  lines: [{ chargeTypeId: svc, basis: 'PerTxn', rate: 1200, vatable: true }, { chargeTypeId: hdl, basis: 'PerContainer', rate: 300, vatable: true }] });
const ag = agR.j.agreement ?? agR.j;
ok(agR.s === 200 && ag.id, `clerk drafts clearance contract ${ag.no}`, agR.j);
ok((await P(clerk, `/api/customs/agreements/${ag.id}/status`, { status: 'Active' })).s === 403, 'clerk without «الاعتماد» cannot activate the contract (403)');
const agA = await P(admin, `/api/customs/agreements/${ag.id}/status`, { status: 'Active' });
ok(agA.s === 200, 'admin (approver) activates it', agA.j);

const boxes = [{ no: `MSCU${tag}01`, size: '40', type: 'HC' }, { no: `MSCU${tag}02`, size: '40', type: 'HC' }];
const txR = await P(clerk, '/api/customs/txns', { customerId: C.id, direction: 'Import', mode: 'Sea', docType: 'BL', docNo: `BL-${tag}`, portId: port, officeId: office, agentId: agent,
  agreementId: ag.id, containers: boxes, packages: 100, weightKg: 12000, goodsValue: 200000, goods: 'بضائع الاختبار', declarationNo: `DEC-${tag}`, declarationDate: ksa(-1) });
const tx = txR.j.txn ?? txR.j;
ok(txR.s === 200 && tx.id, `clearance transaction ${tx.no} at «${tx.stageLabel ?? tx.stage}»`, txR.j);
const dup = await P(clerk, '/api/customs/txns', { customerId: C.id, direction: 'Import', mode: 'Sea', docType: 'BL', docNo: `BL-${tag}`, containers: [], packages: 0 });
ok(dup.s === 400 || dup.s === 409, `the same B/L for the same customer is refused (${dup.s})`);
const early = await P(clerk, `/api/customs/txns/${tx.id}/stage`, { stage: 'DeclarationFiled' });
ok(early.s === 400, 'declaration refused before any document is received (400)', early.j);
ok((await P(clerk, `/api/customs/txns/${tx.id}/documents`, { type: 'BillOfLading', ref: `BL-${tag}`, original: true })).s === 200, 'original B/L received');
ok((await P(clerk, `/api/customs/txns/${tx.id}/stage`, { stage: 'Released' })).s === 400, 'cannot jump to «released» without filing the declaration (400)');
ok((await P(clerk, `/api/customs/txns/${tx.id}/stage`, { stage: 'DeclarationFiled' })).s === 200, 'declaration filed');
const prR = await P(clerk, '/api/customs/payment-requests', { txnId: tx.id, payee: 'هيئة الزكاة والضريبة والجمارك', lines: [{ chargeTypeId: duty, amount: 4000 }] });
const pr = prR.j.request ?? prR.j;
ok(prR.s === 200 && pr.id, `payment request ${pr.no} for duties 4,000`, prR.j);
ok((await P(clerk, `/api/customs/payment-requests/${pr.id}/decide`, { approve: true })).s === 403, 'clerk cannot approve the payment request (403)');
ok((await P(clerk, `/api/customs/payment-requests/${pr.id}/pay`, { ref: 'SADAD-1' })).s === 400, 'an unapproved request cannot be paid (400)');
ok((await P(admin, `/api/customs/payment-requests/${pr.id}/decide`, { approve: true })).s === 200, 'admin approves it');
ok((await P(clerk, `/api/customs/payment-requests/${pr.id}/pay`, { ref: `SADAD-${tag}` })).s === 200, 'clerk records the payment');
ok((await P(clerk, `/api/customs/payment-requests/${pr.id}/pay`, { ref: `SADAD-${tag}` })).s === 400, 'paying it again is refused (400)');
for (const s of ['DutiesPaid', 'Released']) ok((await P(clerk, `/api/customs/txns/${tx.id}/stage`, { stage: s })).s === 200, `stage → ${s}`);
ok((await P(clerk, `/api/customs/txns/${tx.id}/charges/from-agreement`)).s === 200, 'charges priced from the contract');
ok((await P(clerk, `/api/customs/txns/${tx.id}/charges/from-agreement`)).s === 400, 'pricing from the contract again adds nothing twice (400)');
ok((await P(clerk, `/api/customs/txns/${tx.id}/charges`, { side: 'Cost', chargeTypeId: agc, qty: 1, rate: 700, vendorId: agent, ref: `AG-${tag}` })).s === 200, 'agent cost 700 recorded');
let td = (await G(clerk, `/api/customs/txns/${tx.id}`)).j;
const live = (td.charges ?? []).filter(c => c.status !== 'Void');
const rev = live.filter(c => c.side === 'Revenue'), dis = live.filter(c => c.side === 'Disbursement'), cost = live.filter(c => c.side === 'Cost');
ok(rev.length === 2 && near(rev.reduce((s, c) => s + c.amount, 0), 1800), `revenue lines from the contract: 1,200 + 2 × 300 = 1,800 (got ${rev.map(c => c.amount)})`);
ok(dis.length === 1 && near(dis[0].amount, 4000), 'the paid duties became a disbursement of 4,000', dis);
ok(cost.length === 1 && near(cost[0].amount, 700), 'one agent cost of 700');
const prof = td.txn?.profit ?? td.profit;
ok(prof && near(prof.revenue, 1800) && near(prof.cost, 700) && near(prof.profit, 1100), 'transaction profit = 1,800 − 700 = 1,100 (disbursements are not revenue)', prof);

const invR = await P(clerk, '/api/customs/invoices', { txnIds: [tx.id] });
const inv0 = invR.j.invoice ?? invR.j;
ok(invR.s === 200 && inv0.id, `invoice ${inv0.no} drafted`, invR.j);
ok(near(inv0.net, 1800) && near(inv0.vat, 270) && near(inv0.passThrough, 4000) && near(inv0.total, 6070), 'invoice: services 1,800 + VAT 270 (15%) + disbursements 4,000 without VAT = 6,070', inv0);
ok((await P(clerk, '/api/customs/invoices', { txnIds: [tx.id] })).s === 400, 'the same charges cannot be invoiced twice (400)');
ok((await P(clerk, `/api/trade/invoices/${inv0.id}/issue`)).s === 403, 'clerk without «الاعتماد» cannot issue (403)');
ok((await P(admin, `/api/trade/invoices/${inv0.id}/issue`)).s === 200, 'admin issues the invoice');
ok((await P(admin, `/api/trade/invoices/${inv0.id}/issue`)).s === 400, 'issuing twice is refused (400)');
const rcBefore = (await G(clerk, '/api/trade/events?module=customs&kind=Receipt')).j.length;
const cid = uuid();
const r1 = await P(clerk, `/api/trade/invoices/${inv0.id}/receipts`, { amount: 2500, date: ksa(0), method: 'تحويل', ref: `TRF-${tag}`, clientId: cid });
const r2 = await P(clerk, `/api/trade/invoices/${inv0.id}/receipts`, { amount: 2500, date: ksa(0), method: 'تحويل', ref: `TRF-${tag}`, clientId: cid });
ok(r1.s === 200 && near(r1.j.paid, 2500) && near(r1.j.remaining, 3570), 'partial receipt 2,500 → remaining 3,570', r1.j);
ok(r2.s === 200 && r2.j.repeated === true && near(r2.j.paid, 2500) && r2.j.receipt.id === r1.j.receipt.id, 'the same receipt re-sent (same clientId) is collected once', r2.j);
ok((await P(clerk, `/api/trade/invoices/${inv0.id}/receipts`, { amount: 99999, clientId: uuid() })).s === 400, 'collecting more than the balance is refused (400)');
ok((await P(admin, `/api/trade/invoices/${inv0.id}/cancel`, { reason: 'اختبار الإلغاء' })).s === 400, 'an issued invoice with receipts cannot be cancelled (400)');
const st = (await G(clerk, `/api/trade/statement?customerId=${C.id}&module=customs`)).j;
ok(st && JSON.stringify(st).includes(inv0.no) && near(st.closing ?? st.balance ?? st.totals?.balance, 3570), 'customer statement shows the invoice and a balance of 3,570', st && { closing: st.closing, balance: st.balance, totals: st.totals });
const bal = (await G(clerk, '/api/trade/balances?module=customs')).j;
const myBal = bal.rows.find(r => r.customerId === C.id);
ok(myBal && near(myBal.balance, 3570) && near(myBal.notDue, 3570) && near(myBal.notDue + myBal.d1_30 + myBal.d31_60 + myBal.d61_90 + myBal.d90Plus, 3570), 'balances and aging: 3,570 not yet due', myBal);
const evs = (await G(clerk, '/api/trade/events?module=customs')).j;
const keys = evs.map(e => e.key);
ok(new Set(keys).size === keys.length, 'accounting events: every key once');
ok(keys.includes(`invoice:${inv0.id}:issue`) && evs.some(e => e.kind === 'Disbursement') && evs.some(e => e.kind === 'Cost') && keys.includes(`receipt:${r1.j.receipt.id}`),
  'events raised: revenue on issue, disbursement on payment, agent cost, the receipt', keys);
const revEv = evs.find(e => e.key === `invoice:${inv0.id}:issue`);
const svcNet = revEv?.lines.filter(l => l.serviceType !== 'customs.disbursement').reduce((s, l) => s + l.net, 0);
ok(revEv && near(svcNet, 1800) && near(revEv.vat, 270) && near(revEv.total, 6070) && near(revEv.net - svcNet, 4000), 'the issue event: services 1,800 + VAT 270, disbursement lines 4,000 (no VAT), total 6,070', revEv);
ok(evs.filter(e => e.kind === 'Receipt').length === rcBefore + 1, 'the repeated receipt raised one event only');
// ── the events in the books (docs/ACCOUNTING.md «التجارة»): before accounting is set up they wait «بانتظار الدفاتر»; «ترحيل المعلق» posts
// them once, in order; the disbursement lines go to «مصروفات مستردة من العملاء» — never revenue, never VAT.
{
  const acctOn = (await G(admin, '/api/accounting/status')).j?.initialized;
  const myEv = (await G(admin, '/api/accounting/trade-events?module=customs')).j?.rows?.find(e => e.key === `invoice:${inv0.id}:issue`);
  if (!acctOn) {
    ok(myEv?.status === 'pending-gl', 'accounting not set up yet: the invoice event waits «بانتظار الدفاتر» (backlog)', myEv);
    const su = await P(admin, '/api/accounting/setup', { postingFrom: ksa(-30), yearStartMonth: 1 });
    ok(su.s === 200, 'accounting set up (default chart with the trade accounts and rules)', su.j);
  }
  ok((await P(clerk, '/api/accounting/trade-events/post-pending')).s === 403, 'a trade clerk cannot post to the books (403)');
  const pp = await P(admin, '/api/accounting/trade-events/post-pending');
  ok(pp.s === 200 && pp.j.remaining === 0, `the backlog posted in order (${pp.j?.posted} events, ${pp.j?.remaining} left)`, pp.j);
  const again = await P(admin, '/api/accounting/trade-events/post-pending');
  ok(again.s === 200 && again.j.posted === 0, 'posting the backlog again posts nothing (one entry per event)', again.j);
  const te = (await G(admin, `/api/accounting/journal?sourceType=trade-invoice&sourceId=${inv0.id}`)).j?.rows?.filter(e => e.sourceId === inv0.id) ?? [];
  const jd = te[0] ? (await G(admin, `/api/accounting/journal/${te[0].id}`)).j : null;
  const sum = (code, f) => (jd?.lines ?? []).filter(l => l.code === code).reduce((s, l) => s + l[f], 0);
  ok(te.length === 1 && near(sum('1110', 'debit'), 6070) && near(sum('1170', 'credit'), 4000) && near(sum('2160', 'credit'), 270) && near(sum('4150', 'credit'), 1800)
    && (jd?.lines ?? []).filter(l => l.code === '1170').every(l => !l.taxCode),
    `invoice entry ${te[0]?.no}: AR 6,070 = clearance revenue 1,800 + VAT 270 + disbursements 4,000 to «مصروفات مستردة» (no revenue, no VAT, no tax code)`, jd?.lines?.map(l => [l.code, l.debit, l.credit, l.taxCode]));
  const pr = (await G(admin, '/api/accounting/trade-events?module=customs')).j?.rows ?? [];
  const dsb = pr.find(e => e.kind === 'Disbursement'), dj = dsb?.entryNo ? (await G(admin, `/api/accounting/journal?sourceType=trade-payreq&sourceId=${dsb.sourceId}`)).j?.rows?.[0] : null;
  const dl = dj ? (await G(admin, `/api/accounting/journal/${dj.id}`)).j?.lines ?? [] : [];
  ok(dl.length > 0 && dl.every(l => ['1170', '1102'].includes(l.code) && !l.taxCode), 'the duties paid for the customer: Dr «مصروفات مستردة» / Cr bank — no expense, no input VAT', dl.map(l => [l.code, l.debit, l.credit]));
}
const pdf = await fetch(`${process.env.API || 'http://127.0.0.1:5004'}/api/trade/invoices/${inv0.id}/pdf`, { headers: { authorization: 'Bearer ' + clerk } });
ok(pdf.status === 200 && (pdf.headers.get('content-type') ?? '').includes('pdf'), 'official PDF of the invoice');
await pdf.arrayBuffer();

// ── shipping ──────────────────────────────────────────────────────────────────────────────────────────────────────
const shR = await P(clerk, '/api/shipping/shipments', { mode: 'SeaFcl', direction: 'Import', customerId: C.id, shipper: 'Ningbo Supplier', consignee: C.name, originPortId: pol, destPortId: port,
  lineId: line, agentId: agent, bookingNo: `BK-${tag}`, mblNo: `BL-${tag}`, incoterm: 'FOB', etd: ksa(-20), eta: ksa(-2), containers: boxes, cargo: [{ description: 'بضائع', packages: 100, weightKg: 12000, cbm: 60 }] });
const sh = shR.j.shipment ?? shR.j;
ok(shR.s === 200 && sh.id, `shipment ${sh.no}`, shR.j);
for (const [code, d] of [['BookingConfirmed', -25], ['Departed', -20], ['Arrived', -2]]) ok((await P(clerk, `/api/shipping/shipments/${sh.id}/milestones`, { code, actual: iso(d), location: 'x' })).s === 200, `milestone ${code}`);
ok((await P(clerk, `/api/shipping/shipments/${sh.id}/milestones`, { code: 'Delivered', actual: iso(3) })).s === 400, 'a milestone in the future cannot be «actual» (400)');
ok((await P(clerk, `/api/shipping/shipments/${sh.id}/charges`, { side: 'Revenue', chargeTypeId: frt, qty: 2, rate: 4000, vatable: false })).s === 200, 'freight sold 2 × 4,000');
ok((await P(clerk, `/api/shipping/shipments/${sh.id}/charges`, { side: 'Cost', chargeTypeId: frt, qty: 2, rate: 3300, vendorId: line, ref: `LINE-${tag}` })).s === 200, 'freight bought 2 × 3,300');
ok((await P(clerk, `/api/shipping/shipments/${sh.id}/links`, { clearanceTxnId: tx.id })).s === 200, 'shipment linked to the clearance');
let sd = (await G(clerk, `/api/shipping/shipments/${sh.id}`)).j;
ok(sd.shipment.status === 'Arrived' && near(sd.shipment.profit?.profit, 1400) && near(sd.shipment.profit?.revenue, 8000), 'status derived «Arrived», profit 8,000 − 6,600 = 1,400', { status: sd.shipment.status, profit: sd.shipment.profit });
ok(sd.shipment.teu === 4 || sd.shipment.teu == null, `TEU of two 40' containers = 4 (got ${sd.shipment.teu})`);
const shInv = await P(clerk, `/api/shipping/shipments/${sh.id}/invoice`, {});
ok(shInv.s === 200 && near((shInv.j.invoice ?? shInv.j).total, 8000), 'shipment invoice drafted (freight zero-rated): 8,000', shInv.j);
const td2 = (await G(clerk, `/api/customs/txns/${tx.id}`)).j;
ok(JSON.stringify(td2).includes(sh.no), 'the clearance shows the linked shipment');

// ── yards ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const yR = await P(clerk, '/api/yards/yards', { code: `Y${tag}`.toUpperCase(), name: `ساحة الاختبار ${tag}`, city: 'جدة', isActive: true });
const yard = yR.j.yard ?? yR.j;
ok(yR.s === 200 && yard.id, `yard ${yard.name}`, yR.j);
const zR = await P(clerk, '/api/yards/zones', { yardId: yard.id, code: 'A', name: 'حاويات', kind: 'Container', capacity: 2, isActive: true });
const zone = zR.j.zone ?? zR.j;
ok(zR.s === 200 && zone.id, 'zone A (capacity 2)', zR.j);
const scR = await P(clerk, '/api/yards/contracts', { customerId: C.id, yardId: yard.id, from: ksa(-60), paymentDays: 30, rates: [{ unit: 'Container40', perDay: 40, freeDays: 5, handlingIn: 100, handlingOut: 100 }] });
const sc = scR.j.contract ?? scR.j;
ok(scR.s === 200 && sc.id, `storage contract ${sc.no}`, scR.j);
ok((await P(clerk, `/api/yards/contracts/${sc.id}/status`, { status: 'Active' })).s === 403, 'clerk cannot activate the storage contract (403)');
ok((await P(admin, `/api/yards/contracts/${sc.id}/status`, { status: 'Active' })).s === 200, 'admin activates it');
const gin = (ref, days) => P(clerk, '/api/yards/gate-in', { ref, unit: 'Container40', qty: 1, customerId: C.id, yardId: yard.id, zoneId: zone.id, at: iso(-days), condition: 'Sound', full: true, plate: 'ABC 123', shipmentId: sh.id, clearanceTxnId: tx.id });
const g1 = await gin(boxes[0].no, 10);
const item = g1.j.item ?? g1.j;
ok(g1.s === 200 && item.id, `container ${boxes[0].no} gated in 10 days ago (contract found automatically)`, g1.j);
ok((await gin(boxes[0].no, 1)).s === 400, 'the same container cannot be in the yard twice (400)');
const before = (await G(clerk, `/api/yards/billing/preview?to=${ksa(0)}&customerId=${C.id}`)).j;
const bc = before.customers.find(c => c.customerId === C.id);
const storeLine = bc?.lines.find(l => l.serviceType === 'yards.storage'), inLine = bc?.lines.find(l => l.serviceType === 'yards.handling-in');
ok(storeLine && inLine && near(inLine.net, 100), 'billing preview: handling in 100', bc?.lines);
ok(storeLine && storeLine.qty >= 5 && storeLine.qty <= 6 && near(storeLine.net, storeLine.qty * 40), `storage: ${storeLine?.qty} chargeable days (10–11 in the yard − 5 free) × 40`, storeLine);
const run = await P(clerk, '/api/yards/billing/run', { to: ksa(0), customerId: C.id });
const yInv = (run.j.invoices ?? [])[0];
ok(run.s === 200 && yInv?.id && near(yInv.total, bc.total), `billing run drafted ${yInv?.no} = preview ${bc?.total}`, run.j);
const again = (await G(clerk, `/api/yards/billing/preview?to=${ksa(0)}&customerId=${C.id}`)).j;
ok(!again.customers.some(c => c.customerId === C.id), 'a second preview to the same day has nothing left to bill (no double count)');
const run2 = await P(clerk, '/api/yards/billing/run', { to: ksa(0), customerId: C.id });
ok(run2.s === 400 || (run2.j.invoices ?? []).length === 0, `a second run bills nothing (${run2.s})`);
ok((await P(clerk, `/api/trade/invoices/${yInv.id}/cancel`, { reason: 'إعادة الفوترة' })).s === 200, 'the draft storage invoice is cancelled (module Edit)');
const back = (await G(clerk, `/api/yards/billing/preview?to=${ksa(0)}&customerId=${C.id}`)).j.customers.find(c => c.customerId === C.id);
ok(back && near(back.net, bc.net), 'after cancelling, the same days are billable again');
const out = await P(clerk, `/api/yards/items/${item.id}/gate-out`, { condition: 'Sound', plate: 'ABC 123' });
ok(out.s === 200, 'gate-out', out.j);
ok((await P(clerk, `/api/yards/items/${item.id}/gate-out`, { condition: 'Sound' })).s === 400, 'gating out twice is refused (400)');
const occ = (await G(clerk, '/api/yards/reports?name=occupancy')).j;
ok(JSON.stringify(occ).includes(yard.name), 'occupancy report lists the yard');

// ── CRM ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const ldR = await P(clerk, '/api/crm/leads', { company: `مؤسسة الاختبار ${tag}`, contactName: 'أ. سالم', phone: '0551234567', city: 'جدة', service: 'customs', estValue: 50000 });
const lead = ldR.j.lead ?? ldR.j;
ok(ldR.s === 200 && lead.id, `lead ${lead.no ?? lead.company}`, ldR.j);
ok((await P(clerk, `/api/crm/leads/${lead.id}/qualify`, { note: 'مهتم' })).s === 200, 'lead qualified');
const cv = await P(clerk, `/api/crm/leads/${lead.id}/convert`, { customerId: C.id, opportunityTitle: `فرصة ${tag}`, value: 50000, expectedClose: ksa(20) });
ok(cv.s === 200, 'lead converted into an opportunity', cv.j);
const opps = (await G(clerk, '/api/crm/opportunities')).j;
const opp = (opps.rows ?? opps).find(o => o.title === `فرصة ${tag}`);
ok(opp, 'opportunity listed');
ok((await P(clerk, `/api/crm/opportunities/${opp.id}/stage`, { stage: 'Won' })).s === 200, 'opportunity won');
ok((await P(clerk, `/api/crm/leads/${lead.id}/qualify`, {})).s === 400, 'a converted lead cannot be qualified again (400)');
const acR = await P(clerk, '/api/crm/activities', { type: 'Call', subject: 'مكالمة متابعة', dueAt: iso(1), customerId: C.id, opportunityId: opp.id });
const act = acR.j.activity ?? acR.j;
ok(acR.s === 200 && act.id, 'activity planned', acR.j);
ok((await P(clerk, `/api/crm/activities/${act.id}/done`, { outcome: 'تم' })).s === 200, 'activity done');
const tkR = await P(clerk, '/api/crm/tickets', { customerId: C.id, subject: `شكوى ${tag}`, priority: 'High' });
const tk = tkR.j.ticket ?? tkR.j;
ok(tkR.s === 200 && tk.id, `complaint ${tk.no}`, tkR.j);
ok((await P(clerk, `/api/crm/tickets/${tk.id}/status`, { status: 'Resolved' })).s === 400, 'resolving without a resolution is refused (400)');
ok((await P(clerk, `/api/crm/tickets/${tk.id}/status`, { status: 'Resolved', resolution: 'أعيدت الجدولة' })).s === 200, 'complaint resolved');
for (const n of ['pipeline', 'conversion', 'activities', 'lost', 'segments', 'sla']) ok((await G(viewer, `/api/crm/reports?name=${n}`)).s === 200, `CRM report ${n} (viewer)`);
const c360 = (await G(clerk, `/api/crm/customers/${C.id}`)).j;
ok(JSON.stringify(c360).includes(tk.no) && JSON.stringify(c360).includes(`فرصة ${tag}`), 'customer 360 shows the complaint and the opportunity');

// ── roles, module switch, company isolation ──────────────────────────────────────────────────────────────────────────
for (const p of ['/api/customs/txns', '/api/shipping/shipments', '/api/yards/items', '/api/crm/leads', `/api/customs/txns/${tx.id}`, `/api/trade/invoices/${inv0.id}`])
  ok((await G(viewer, p)).s === 200, `viewer reads ${p.replace(/[0-9a-f-]{36}/, '{id}')}`);
ok((await P(viewer, `/api/customs/txns/${tx.id}/documents`, { type: 'Other', original: false })).s === 403, 'viewer cannot write (403)');
for (const p of ['/api/customs/txns', '/api/shipping/shipments', '/api/yards/items', '/api/crm/leads', `/api/trade/invoices/${inv0.id}`])
  ok((await G(sup, p)).s === 403, `operations supervisor without the section is refused ${p.replace(/[0-9a-f-]{36}/, '{id}')} (403)`);
ok((await PUT(admin, '/api/settings/modules', { modules: { yards: false }, reason: 'اختبار' })).s === 200, 'yards module switched off');
ok((await G(admin, '/api/yards/items')).s === 403, 'yards endpoints refused while the module is off (403)');
ok((await G(admin, `/api/trade/balances?module=yards`)).s === 403, 'yards balances refused while off (403)');
ok((await PUT(admin, '/api/settings/modules', { modules: { yards: true }, reason: 'اختبار' })).s === 200 && (await G(admin, '/api/yards/items')).s === 200, 'switched back on: readable again');
for (const p of [`/api/customs/txns/${tx.id}`, `/api/shipping/shipments/${sh.id}`, `/api/yards/items/${item.id}`, `/api/crm/tickets/${tk.id}`, `/api/trade/invoices/${inv0.id}`, `/api/customs/agreements/${ag.id}`, `/api/yards/contracts/${sc.id}`])
  ok((await G(gulf, p)).s === 404, `company B cannot open company A's ${p.split('/')[3]} (404)`);
ok((await P(gulf, `/api/trade/invoices/${inv0.id}/receipts`, { amount: 1, clientId: uuid() })).s === 404, "company B cannot collect on company A's invoice (404)");
ok((await P(gulf, `/api/customs/txns/${tx.id}/stage`, { stage: 'Delivered' })).s === 404, "company B cannot move company A's transaction (404)");
const gl = JSON.stringify((await G(gulf, '/api/customs/txns')).j) + JSON.stringify((await G(gulf, '/api/trade/invoices')).j) + JSON.stringify((await G(gulf, '/api/yards/items')).j);
ok(!gl.includes(tx.no) && !gl.includes(inv0.no) && !gl.includes(boxes[0].no), "company B's lists hold none of company A's records");
const aAfter = (await G(admin, `/api/trade/invoices/${inv0.id}`)).j.invoice;
ok(near(aAfter.paid, 2500), "company A's invoice unchanged (paid 2,500)");

console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
