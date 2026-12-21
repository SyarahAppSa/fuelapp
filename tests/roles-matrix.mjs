// Roles, sections and company isolation: a server-side permission matrix.
// For every API endpoint (all 360, enumerated from the controllers) it states which accounts may view / edit / export,
// calls it as each role and compares what the server actually allows with what the role's sections allow.
// Then company B («الخليج») tries every list / detail / export / attachment endpoint of company A, including by id.
// Prints both tables and fails on any violation.
//
// Run on a fresh database with the demo seed AND the sample data (Seed__Sample=true Seed__SamplePassword=…; the sample loads in the
// background after /health answers: wait for «Sample loading documentation» in the API log):
//   API=http://127.0.0.1:5104 node tests/roles-matrix.mjs
// Accounts: admin, supervisor (OpsSupervisor), driver1, gulf.admin (demo seed); the test creates a storekeeper, a viewer
// («اطلاع فقط»), a fill-report reviewer (Custom: FillReports=Edit only) and the two portal accounts: a Carrier (bound to a new
// carrier), a Contractor (bound to one site) and a Consultant «استشاري» (bound to one project contract). Portal accounts hold no office
// section: every office endpoint refuses them, and /api/portal/carrier/* (with its bills' «PDF رسمي») is the carrier's only, /api/portal/sites|deliveries|site-costs|
// quotes|invoices/{id}/pdf|certificates the contractor's only, /api/portal/consultant/* the consultant's only.
import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { call as rawCall, login, B } from './fuauth.mjs';
import { writeXlsx } from './xlsx-write.mjs';

async function call(...a) { for (let i = 0; ; i++) { const r = await rawCall(...a); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1 } };
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5);

// ── 0. every endpoint in the code must be in the matrix (a new endpoint without a row fails the test) ───────────────
const ctlDir = new URL('../backend/src/FuelUp.Api/Controllers/', import.meta.url).pathname;
const codeEndpoints = [];
for (const f of readdirSync(ctlDir)) {
  let base = '';
  for (const line of readFileSync(ctlDir + f, 'utf8').split('\n')) {
    const r = line.match(/\[ApiController, Route\("([^"]+)"\)/); if (r) base = r[1];
    for (const m of line.matchAll(/\[Http(Get|Post|Put|Delete)(?:\("([^"]*)"\))?/g)) codeEndpoints.push(`${m[1].toUpperCase()} /${base}${m[2] ? '/' + m[2] : ''}`.replace(/:guid/g, ''));
  }
}

// ── 1. accounts ─────────────────────────────────────────────────────────────────────────────────────────────────
const admin = (await login('admin')).token;
const mk = async (username, role, levels, password, scope) => {
  const r = await call(admin, 'POST', '/api/users', { username, displayName: username, password, role, ...(levels ? { levels } : {}), ...(scope ?? {}) });
  ok(r.s === 200, `admin creates ${username} (${role})`);
  return (await login(username, password)).token;
};
// portal accounts: a carrier user bound to a new approved carrier, a contractor user bound to one site (with tanks) of company A
const carrierA = (await call(admin, 'POST', '/api/carriers', { name: `ناقل المصفوفة ${tag}`, approved: true })).j;
const portalSite = (await G(admin, '/api/sites')).j.find(x => x.tanks.length);
ok(carrierA?.id && portalSite?.id, `carrier «${carrierA?.name}» created and a site for the contractor found («${portalSite?.name}»)`);
const tok = {
  admin,
  ops: (await login('supervisor')).token,
  reviewer: await mk(`rev.${tag}`, 'Custom', { FillReports: 'Edit' }, 'Reviewer-Matrix-Pass-26'),
  driver: (await login('driver1')).token,
  storekeeper: await mk(`store.${tag}`, 'Storekeeper', null, 'Store-Matrix-Pass-2026'),
  viewer: await mk(`view.${tag}`, 'Viewer', null, 'Viewer-Matrix-Pass-2026'),
  carrier: await mk(`carrier.${tag}`, 'Carrier', null, 'Carrier-Matrix-Pass-2026', { carrierId: carrierA.id }),
  contractor: await mk(`contractor.${tag}`, 'Contractor', null, 'Contractor-Matrix-Pass-26', { siteIds: [portalSite.id] }),
};
const ROLES = Object.keys(tok);
const me = {};
for (const r of ROLES) { const m = await G(tok[r], '/api/me'); me[r] = m.j; ok(m.s === 200, `${r} signed in as ${m.j.username} (${m.j.role})`); }
const gulf = (await login('gulf.admin')).token, gulfDrv = (await login('gulf.driver')).token;

// portal accounts (Carrier, Contractor) hold no office section: every office endpoint refuses them; /api/portal/* is theirs only
ok(me.carrier.role === 'Carrier' && me.contractor.role === 'Contractor' && Object.values(me.carrier.permissions).concat(Object.values(me.contractor.permissions)).every(l => l === 'None'),
  'portal accounts (Carrier, Contractor) signed in with two-step verification and hold no office section');
console.log(`INFO portal: ${codeEndpoints.filter(e => e.includes('/api/portal')).length} endpoints under /api/portal (carrier and contractor)`);

// ── 2. data of company A (sample data) ────────────────────────────────────────────────────────────────────────────
const d1 = me.driver.driverId;
const trips = (await G(admin, '/api/trips?size=100')).j.items.map(x => x.trip);
const tripOwn = trips.find(t => t.driverId === d1) ?? trips[0];
const tripOther = trips.find(t => t.driverId !== d1 && t.status === 'Approved') ?? trips.find(t => t.driverId !== d1);
const orders = (await G(admin, '/api/orders?size=50')).j.items;
const order = orders.find(o => o.status === 'Closed' || o.status === 'Cancelled') ?? orders[0];
const frs = (await G(admin, '/api/fill-reports')).j.items;
const frApproved = frs.find(r => r.status === 'Approved') ?? frs[0];
const frOther = frs[0];
const frTrips = new Set((await Promise.all(frs.slice(0, 30).map(r => G(admin, `/api/fill-reports/${r.id}`)))).map(r => r.j.tripId));
const parts = (await G(admin, '/api/custody/parts')).j;
const partScrapped = parts.find(p => p.status === 'Scrapped' || p.status === 'Lost') ?? parts[0];
const wos = (await G(admin, '/api/custody/workorders')).j;
const woClosed = wos.find(w => w.closed) ?? wos[0];
const transfers = (await G(admin, '/api/custody/transfers')).j;
const trDone = transfers.find(t => t.status !== 'Pending') ?? transfers[0];
const docs = (await G(admin, '/api/documents')).j.rows;
const doc = docs[0];
const docDetail = (await G(admin, `/api/documents/${doc.id}`)).j;
const att = (await G(admin, '/api/attendance')).j.records;
const attRec = att[0];
const vehicles = (await G(admin, '/api/master/vehicles')).j, customers = (await G(admin, '/api/master/customers')).j, meters = (await G(admin, '/api/master/meters')).j;
const users = (await G(admin, '/api/users')).j;
const warehouses = (await G(admin, '/api/custody/warehouses')).j, employees = (await G(admin, '/api/custody/employees')).j, catalog = (await G(admin, '/api/custody/catalog')).j;
const docMeta = (await G(admin, '/api/documents/meta')).j;
// one attachment of each owner type
const frDet = (await G(admin, `/api/fill-reports/${frApproved.id}`)).j;
const attFill = frDet.photos.find(p => p.id)?.id;
const woDet = (await G(admin, `/api/custody/workorders/${woClosed.id}`)).j;
const attWo = woDet.attachments?.[0]?.id;
const attDoc = docs.map(() => null) && (await (async () => { for (const d of docs.filter(x => x.hasCopy).slice(0, 5)) { const v = (await G(admin, `/api/documents/${d.id}`)).j.versions.find(v => v.files?.length); if (v) return v.files[0].id; } })());
ok(tripOwn && tripOther && order && frApproved && partScrapped && woClosed && trDone && doc && attRec && attFill, 'sample data of company A found (trips, orders, fill reports, parts, work orders, transfers, documents, attendance, photos)');
const X = randomUUID();   // an id that exists nowhere
const limits = (await G(admin, '/api/readiness/limits')).j;
const orderDocPolicy = (await G(admin, '/api/order-docs/policy')).j;   // PUT back unchanged   // PUT back unchanged: the probe changes nothing
const ownMeter = me.driver.vehicles.find(v => v.meterId)?.meterId;
const otherMeter = meters.find(m => m.id !== ownMeter && m.vehicleId)?.id;
ok(ownMeter && otherMeter, "driver1's truck meter and another truck's meter found");
const sites = (await G(admin, '/api/sites')).j, site = sites.find(x => x.tanks.length), tank = site?.tanks[0];
const company = (await G(admin, '/api/settings/company')).j.settings;   // PUT back unchanged: the probe changes nothing
ok(site && tank && company, `a site tank of company A found («${tank?.name}» at ${site?.name}) and the company settings read`);
// sales, finance and projects rows of company A (one of each kind), created through the API as the logistics and certificates suites do
const day = (n) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10), today = day(0);
const P = (p, b) => call(admin, 'POST', p, b ?? {});
const contract = (await P('/api/contracts', { customerId: site.id, title: `عقد المصفوفة ${tag}`, from: today, to: null, paymentDays: 30, status: 'Active' })).j;
const tariff = (await P('/api/tariffs', { side: 'Sell', contractId: contract.id, customerId: site.id, product: 'ديزل', basis: 'PerTrip', rate: 100, from: today })).j;
const quote = (await P('/api/quotes', { customerId: site.id, type: 'Transport', product: 'ديزل', qty: 1000, estTrips: 1, notes: `عرض المصفوفة ${tag}` })).j;
const bill = (await P('/api/carrier-bills', { carrierId: carrierA.id, supplierInvoiceNo: `MX-${tag}`, date: today, vatRate: 0.15, lines: [{ description: 'بند المصفوفة', amount: 100 }] })).j;
const cost = (await P('/api/costs', { kind: 'Toll', vehicleId: vehicles[0].id, amount: 10, vendor: 'طريق المصفوفة', note: 'اختبار المصفوفة' })).j;
const item = (await P(`/api/contracts/${contract.id}/items`, { code: '1.1', description: 'نقل ديزل (بند المصفوفة)', unit: 'Lump', unitPrice: 1000, qty: 1, siteId: site.id, product: 'ديزل' })).j;
const coR = await P('/api/change-orders', { kind: 'Scope', orderId: order.id, contractItemId: item.id, originalValue: 'النطاق الأصلي', newValue: 'النطاق المعدل', priceImpact: 500, reason: 'اختبار المصفوفة' }); const co = coR.j; if (!co?.id) console.log('INFO change order:', coR.s, JSON.stringify(coR.j), order.no, order.status);
await P(`/api/change-orders/${co.id}/submit`, {}); await P(`/api/change-orders/${co.id}/approve`, { note: 'معتمد' });
const certDetail = (await P('/api/certificates', { contractId: contract.id, periodFrom: day(-1), periodTo: day(1), notes: 'مستخلص المصفوفة' })).j, cert = certDetail.certificate;   // the approved change order becomes its line
let invoice = (await G(admin, '/api/invoices')).j[0];   // none in the sample data: draft one from an order with approved trips not invoiced yet
for (const o of orders) { if (invoice) break; const r = await P(`/api/orders/${o.id}/invoice`, {}); if (r.s === 200) invoice = r.j; }
// «نواقص المواقع»: a returnables batch, an equipment entry and an order-import batch of company A
const rtA = (await P('/api/returnables/batches', { customerId: site.id, kind: 'Ibc', qty: 2, dueBack: day(7) })).j.batch;
const eqA = (await P('/api/equipment', { code: `MX-${tag}`.toUpperCase(), name: `معدة المصفوفة ${tag}`, type: 'مولد', customerId: site.id, meterType: 'Hours' })).j;
const xlsxRows = (rows) => writeXlsx([['الموقع', 'المنتج', 'الكمية', 'التاريخ المطلوب', 'رقم أمر الشراء', 'ملاحظات'], ...rows]);
async function uploadXlsx(t, path, buf) {
  for (let i = 0; ; i++) {
    const f = new FormData(); f.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'orders.xlsx');
    const r = await fetch(B + path, { method: 'POST', headers: { authorization: 'Bearer ' + t }, body: f });
    const txt = await r.text(); let j; try { j = JSON.parse(txt) } catch { j = txt }
    if (r.status !== 429 || i > 30) return { s: r.status, j };
    await new Promise(res => setTimeout(res, 3000));
  }
}
const impA = (await uploadXlsx(admin, '/api/order-imports', xlsxRows([[site.name, 'ديزل', 1000, day(3), `PO-MX-${tag}`, '']]))).j;
ok(rtA?.id && eqA?.id && impA?.id, `company A: returnables batch ${rtA?.code}, equipment ${eqA?.code} and import batch ${impA?.no} ready`);
ok(contract?.id && tariff?.id && quote?.id && bill?.id && cost?.id && item?.id && co?.id && cert?.id && invoice?.id,
  `company A: contract ${contract?.no}, tariff, quote ${quote?.no}, carrier bill ${bill?.no}, cost, contract item, change order ${co?.no}, certificate ${cert?.no} and invoice ${invoice?.no} ready`);
// the consultant portal account, bound to the matrix contract (it needs the contract, so it joins the accounts here)
tok.consultant = await mk(`consultant.${tag}`, 'Consultant', null, 'Consultant-Matrix-Pass-26', { contractIds: [contract.id] });
ROLES.push('consultant');
{ const m = await G(tok.consultant, '/api/me'); me.consultant = m.j; ok(m.s === 200 && m.j.role === 'Consultant' && Object.values(m.j.permissions).every(l => l === 'None'), 'consultant signed in (two-step verification) and holds no office section'); }
const downtime = (await P('/api/downtime', { contractId: contract.id, start: new Date(Date.now() - 3 * 3600e3).toISOString(), end: new Date(Date.now() - 3600e3).toISOString(), subject: 'Team', subjectName: 'فريق المصفوفة', reason: 'Weather', estimatedCost: 10 })).j;
ok(downtime?.id, `downtime ${downtime?.no} recorded for ${contract.no}`);
// «المحاسبة والمالية»: set up by admin (so every read answers), and a finance account from the «محاسب» template joins the roles
{ const r = await P('/api/accounting/setup', { postingFrom: today }); ok(r.s === 200 || r.s === 400, `accounting set up (${r.s})`); }
const acctTpl = (await G(admin, '/api/accounting/status')).j.roleTemplates.find(t => t.key === 'accountant').levels;
tok.accountant = await mk(`acct.${tag}`, 'Custom', acctTpl, 'Accountant-Matrix-Pass-26');
ROLES.push('accountant');
{ const m = await G(tok.accountant, '/api/me'); me.accountant = m.j; ok(m.s === 200 && m.j.permissions.Accounting === 'Edit' && m.j.permissions.AcctPost !== 'Edit', 'accountant (finance template) signed in: Accounting Edit, no posting right'); }
const acctAccounts = (await G(admin, '/api/accounting/accounts')).j;

// «التجارة واللوجستيات» records of company A (CRM, customs, shipping, yards), created through the API as trade-e2e.mjs does
const one = (j) => j?.id ? j : Object.values(j ?? {}).find(v => v && typeof v === 'object' && v.id) ?? j;   // a created record, or the answer's first record
const TL = async (kind, name, group) => (await P('/api/trade/lookups', { kind, name: `${name} ${tag}`, group, vatable: false, seq: 0, isActive: true })).j.id;
const tPort = await TL('trade.port', 'ميناء المصفوفة', 'Sea'), tAgent = await TL('trade.agent', 'وكيل المصفوفة');
const tSvc = (await P('/api/trade/lookups', { kind: 'customs.charge', name: `أتعاب المصفوفة ${tag}`, group: 'Service', rate: 100, vatable: true, seq: 0, isActive: true })).j.id;
const tAg = one((await P('/api/customs/agreements', { kind: 'Quote', customerId: site.id, title: `عرض تخليص المصفوفة ${tag}`, from: today, paymentDays: 30, lines: [{ chargeTypeId: tSvc, basis: 'PerTxn', rate: 100, vatable: true }] })).j);
const tTx = one((await P('/api/customs/txns', { customerId: site.id, direction: 'Import', mode: 'Sea', docType: 'BL', docNo: `BL-MX-${tag}`, portId: tPort, agentId: tAgent, containers: [{ no: `MXCU${tag}1`, size: '40' }], packages: 1 })).j);
await P(`/api/customs/txns/${tTx.id}/charges`, { side: 'Revenue', chargeTypeId: tSvc, qty: 1, rate: 100 });
const tPr = one((await P('/api/customs/payment-requests', { txnId: tTx.id, payee: 'جهة المصفوفة', lines: [{ name: 'رسوم المصفوفة', amount: 10 }] })).j);
const tInvR = (await P('/api/customs/invoices', { txnIds: [tTx.id] })).j, tInv = tInvR.invoice ?? tInvR;
const tSh = one((await P('/api/shipping/shipments', { mode: 'SeaFcl', direction: 'Import', customerId: site.id, bookingNo: `BK-MX-${tag}`, destPortId: tPort, containers: [{ no: `MXCU${tag}2`, size: '20' }] })).j);
const tYard = one((await P('/api/yards/yards', { code: `MX${tag}`.toUpperCase().slice(0, 20), name: `ساحة المصفوفة ${tag}`, isActive: true })).j);
const tZone = one((await P('/api/yards/zones', { yardId: tYard.id, code: 'A', name: 'منطقة المصفوفة', kind: 'Container', capacity: 5, isActive: true })).j);
const tSc = one((await P('/api/yards/contracts', { customerId: site.id, yardId: tYard.id, from: today, paymentDays: 30, rates: [{ unit: 'Container40', perDay: 10, freeDays: 3, handlingIn: 0, handlingOut: 0 }] })).j);
const tYi = one((await P('/api/yards/gate-in', { ref: `MXCU${tag}9`, unit: 'Container40', qty: 1, customerId: site.id, yardId: tYard.id, zoneId: tZone.id, condition: 'Sound', full: true })).j);
const tLead = one((await P('/api/crm/leads', { company: `عميل المصفوفة المحتمل ${tag}` })).j);
const tOpp = one((await P('/api/crm/opportunities', { title: `فرصة المصفوفة ${tag}`, customerId: site.id, value: 1000 })).j);
const tAct = one((await P('/api/crm/activities', { type: 'Call', subject: 'مكالمة المصفوفة', customerId: site.id })).j);
const tTk = one((await P('/api/crm/tickets', { customerId: site.id, subject: `شكوى المصفوفة ${tag}`, priority: 'Normal' })).j);
const tCamp = one((await P('/api/crm/campaigns', { name: `حملة المصفوفة ${tag}`, start: today, status: 'Planned' })).j);
const tContact = one((await P('/api/crm/contacts', { customerId: site.id, name: 'جهة اتصال المصفوفة', isPrimary: false, isActive: true })).j);
const tFile = await (async () => { const f = new FormData(); f.append('file', new Blob([Buffer.from('%PDF-1.4\n%%EOF\n')], { type: 'application/pdf' }), 'bl.pdf'); f.append('ownerType', 'clearance'); f.append('ownerId', tTx.id); f.append('kind', 'bl');
  return (await fetch(B + '/api/trade/files', { method: 'POST', headers: { authorization: 'Bearer ' + admin }, body: f })).json(); })();
ok([tPort, tAgent, tSvc, tAg?.id, tTx?.id, tPr?.id, tInv?.id, tSh?.id, tYard?.id, tZone?.id, tSc?.id, tYi?.id, tLead?.id, tOpp?.id, tAct?.id, tTk?.id, tCamp?.id, tContact?.id, tFile?.id].every(Boolean),
  `company A trade records: agreement ${tAg?.no}, clearance ${tTx?.no}, payment request ${tPr?.no}, invoice ${tInv?.no}, shipment ${tSh?.no}, yard item ${tYi?.no}, lead, opportunity, complaint ${tTk?.no}`);
// «المشتريات والمستودعات» of company A: a supplier, an item category, an item, a warehouse, a requisition and a pending adjustment
const purSup = (await P('/api/purchasing/suppliers', { code: `MX${tag}`.toUpperCase(), name: `مورد المصفوفة ${tag}`, paymentDays: 30 })).j;
const purCat = (await P('/api/inventory/categories', { code: `MX-${tag}`, name: `فئة المصفوفة ${tag}` })).j;
const purItem = (await P('/api/inventory/items', { code: `MX-${tag}`, name: `صنف المصفوفة ${tag}`, type: 'SparePart', tracking: 'Quantity', unit: 'حبة', categoryId: purCat.id })).j;
const purWh = (await P('/api/inventory/warehouses', { name: `مستودع مشتريات المصفوفة ${tag}`, kind: 'General' })).j;
const purPr = (await P('/api/purchasing/requests', { department: 'الصيانة', warehouseId: purWh.id, lines: [{ catalogId: purItem.id, qty: 1 }] })).j;
const purAdj = (await P('/api/inventory/adjustments', { warehouseId: purWh.id, reason: 'رصيد افتتاحي', lines: [{ catalogId: purItem.id, qty: 1, unitCost: 1 }] })).j;
ok(purSup?.id && purItem?.id && purWh?.id && purPr?.id && purAdj?.id, `company A: supplier, item, warehouse, requisition ${purPr?.no} and adjustment ${purAdj?.no} ready`);

// ── 3. the matrix ─────────────────────────────────────────────────────────────────────────────────────────────────
// rule(p, m): may this account do it? p = its section levels from /api/me, m = /api/me. V/E = at least View / Edit.
const V = (p, s) => p[s] === 'View' || p[s] === 'Edit', E = (p, s) => p[s] === 'Edit';
const any = () => true;
const isDriverRole = (m) => m.role === 'Driver';
const office = (p) => Object.entries(p).some(([k, v]) => v !== 'None' && !['Driver', 'VehicleFile', 'Attendance'].includes(k));   // CompanySettings.IsOffice
const officeVehicleFile = (p, m) => V(p, 'Custody') || (V(p, 'VehicleFile') && !isDriverRole(m));   // the truck file is an office tool; drivers see their own custody only
const readinessRead = (p, m) => V(p, 'Ops') || V(p, 'Assign') || (V(p, 'VehicleFile') && !isDriverRole(m));   // ReadinessController.CanRead
const docsView = (p, m) => V(p, 'Documents') || V(p, 'Ops') || V(p, 'Master') || (V(p, 'VehicleFile') && !isDriverRole(m));
const ownDriver = (driverId) => (p, m) => E(p, 'Driver') && m.driverId === driverId;
const projRead = (p) => V(p, 'Sales') || V(p, 'Approve');   // ProjectAccess.Read
const coEdit = (p) => E(p, 'Sales') || E(p, 'Ops');   // ChangeOrdersController.RequireEdit
const isCarrier = (m) => m.role === 'Carrier', isContractor = (m) => m.role === 'Contractor', isConsultant = (m) => m.role === 'Consultant';
const dtRead = (p) => V(p, 'Sales') || V(p, 'Approve') || V(p, 'Ops'), dtEdit = (p) => E(p, 'Sales') || E(p, 'Ops');   // DowntimeAccess
const driverStep = (p, m) => E(p, 'Driver') && (m.driverId === tripOther.driverId || E(p, 'Ops'));
const okBody = {
  attendanceFix: { checkInAt: new Date(Date.now() - 9 * 3600e3).toISOString(), checkOutAt: new Date(Date.now() - 8 * 3600e3).toISOString(), reason: 'اختبار مصفوفة الصلاحيات' },
};

// HR & payroll rows: HrAccess (Hr/HrSupport.cs). Writes use an unknown id or a body refused after the permission check, so nothing changes.
function hrRows() {
  const hv = (p) => V(p, 'Hr'), he = (p) => E(p, 'Hr'), pv = (p) => V(p, 'Payroll'), pe = (p) => E(p, 'Payroll');
  const rv = (p) => pv(p) && V(p, 'PayrollApprove'), ap = (p) => pv(p) && E(p, 'PayrollApprove'), pay = (p) => pv(p) && E(p, 'PayrollPay');
  const emp = { name: 'مسبار المصفوفة', isSaudi: true, hireDate: today, contractType: 'Indefinite', departmentId: X };
  const sal = { effectiveFrom: today, basic: 1, housing: 0, transport: 0 };
  const adj = { employeeId: X, year: 2026, month: 1, kind: 'bonus', amount: 1, reason: 'مسبار المصفوفة' };
  const loan = { employeeId: X, kind: 'advance', amount: 1, instalments: 1, startYear: 2099, startMonth: 1, reason: 'مسبار المصفوفة' };
  const eos = { employeeId: X, reason: 'resignation', lastDay: today, otherAdditions: 0, otherDeductions: 0 };
  const range = { from: today, to: day(-5) };   // reversed: refused after the permission check
  return [
    ['view', 'GET', '/api/hr/meta', hv], ['view', 'GET', '/api/hr/employees', hv],
    ['view', 'GET', `/api/hr/employees/${X}`, hv],
    ['edit', 'POST', '/api/hr/employees', he, emp, 'unknown department → nothing created'], ['edit', 'PUT', `/api/hr/employees/${X}`, he, emp],
    ['edit', 'POST', '/api/hr/employees/from-drivers', he, { hireDate: '2100-01-01' }, 'hire date refused → nothing created'],
    ['view', 'GET', `/api/hr/employees/${X}/salary`, pv], ['edit', 'POST', `/api/hr/employees/${X}/salary`, pe, sal],
    ['view', 'GET', '/api/hr/departments', hv],
    ['edit', 'POST', '/api/hr/departments', he, { name: 'مسبار', parentId: X }, 'unknown parent → nothing created'], ['edit', 'PUT', `/api/hr/departments/${X}`, he, { name: 'مسبار' }],
    ['edit', 'POST', '/api/hr/positions', he, { title: 'مسبار', departmentId: X }, 'unknown department → nothing created'], ['edit', 'PUT', `/api/hr/positions/${X}`, he, { title: 'مسبار' }],
    ['view', 'GET', '/api/hr/documents', hv], ['edit', 'POST', '/api/hr/documents', he, { employeeId: X, kind: 'other' }], ['edit', 'PUT', `/api/hr/documents/${X}`, he, { employeeId: X, kind: 'other' }],
    ['edit', 'POST', `/api/hr/documents/${X}/files`, he, 'HR-FILE'], ['view', 'GET', `/api/hr/documents/${X}/files/${X}`, hv],
    ['edit', 'POST', '/api/hr/alerts/run', (p, m) => m.role === 'Admin', {}, 'administrators only'],
    ['view', 'GET', '/api/hr/leaves/types', hv], ['edit', 'PUT', `/api/hr/leaves/types/${X}`, he, { name: 'مسبار', paid: true, isActive: true }],
    ['view', 'GET', '/api/hr/leaves', hv], ['edit', 'POST', '/api/hr/leaves', he, { employeeId: X, typeId: X, from: today, to: today }],
    ['edit', 'POST', `/api/hr/leaves/${X}/approve`, any, {}, 'HR or the direct manager decides: unknown request → 404 for everyone'],
    ['edit', 'POST', `/api/hr/leaves/${X}/reject`, any, {}, 'HR or the direct manager decides: unknown request → 404 for everyone'],
    ['edit', 'POST', `/api/hr/leaves/${X}/cancel`, he, { note: 'مسبار' }, 'HR only (the employee cancels from «خدماتي»)'],
    ['view', 'GET', '/api/hr/leaves/balances', hv], ['view', 'GET', '/api/hr/leaves/calendar', hv],
    ['edit', 'POST', '/api/hr/leaves/import-driver-leaves', he, {}, 'only fleet leaves of drivers with an HR file (none in the sample)'],
    ['edit', 'POST', '/api/hr/leaves/adjustments', he, { employeeId: X, typeCode: 'annual', days: 1, reason: 'مسبار المصفوفة' }],
    ['self', 'GET', '/api/hr/self', any], ['edit', 'POST', '/api/hr/self/leaves', any, { typeId: X, from: today, to: today }, 'own leave: unlinked account or unknown type → refused by a rule'],
    ['self', 'POST', `/api/hr/self/leaves/${X}/cancel`, any, {}], ['self', 'GET', `/api/hr/self/payslips/${X}/pdf`, any],
    ['view', 'GET', '/api/hr/shifts', hv], ['edit', 'POST', '/api/hr/shifts', he, { name: 'مسبار', start: '17:00', end: '08:00', breakMinutes: 0, graceMinutes: 0, workDays: [0] }, 'end before start → refused'],
    ['edit', 'PUT', `/api/hr/shifts/${X}`, he, { name: 'مسبار', start: '08:00', end: '17:00', breakMinutes: 0, graceMinutes: 0, workDays: [0] }],
    ['view', 'GET', '/api/hr/attendance', hv], ['edit', 'POST', '/api/hr/attendance', he, { employeeId: X, day: today, in: '08:00' }],
    ['edit', 'PUT', `/api/hr/attendance/${X}/overtime`, he, { approved: true }], ['edit', 'POST', '/api/hr/attendance/import', he, { csv: 'رقم,تاريخ' }, 'header only → nothing imported'],
    ['edit', 'POST', '/api/hr/attendance/sync', he, range], ['edit', 'POST', '/api/hr/attendance/mark-absences', he, range],
    ['view', 'GET', '/api/hr/eos', pv], ['view', 'GET', `/api/hr/eos/preview?employeeId=${X}&reason=resignation&lastDay=${today}`, pv],
    ['edit', 'POST', '/api/hr/eos', pe, eos], ['view', 'GET', `/api/hr/eos/${X}`, pv], ['edit', 'POST', `/api/hr/eos/${X}/approve`, ap, {}],
    ['edit', 'POST', `/api/hr/eos/${X}/pay`, pay, { date: today }], ['view', 'GET', `/api/hr/eos/${X}/pdf`, pv],
    ['view', 'GET', `/api/hr/employees/${X}/letters/experience`, hv], ['view', 'GET', `/api/hr/employees/${X}/letters/salary`, (p) => hv(p) && pv(p)],
    ['view', 'GET', '/api/hr/training', hv], ['edit', 'POST', '/api/hr/training', he, { employeeId: X, title: 'مسبار', from: today }], ['edit', 'PUT', `/api/hr/training/${X}`, he, { employeeId: X, title: 'مسبار', from: today }],
    ['view', 'GET', '/api/hr/evaluations', hv], ['edit', 'POST', '/api/hr/evaluations', he, { employeeId: X, period: 'مسبار', date: today, scores: [{ criterion: 'مسبار', score: 3 }] }],
    ['view', 'GET', '/api/payroll/settings', pv], ['edit', 'PUT', '/api/payroll/settings', ap, { gosiEmployeeSaudi: 5 }, 'invalid rate → refused, nothing saved'],
    ['view', 'GET', '/api/payroll/runs', pv], ['edit', 'POST', '/api/payroll/runs', pe, { year: 2100, month: 1 }, 'a far future month → refused'],
    ['view', 'GET', `/api/payroll/runs/${X}`, pv], ['edit', 'POST', `/api/payroll/runs/${X}/calculate`, pe, {}], ['edit', 'POST', `/api/payroll/runs/${X}/review`, rv, {}],
    ['edit', 'POST', `/api/payroll/runs/${X}/approve`, ap, {}], ['edit', 'POST', `/api/payroll/runs/${X}/lock`, ap, {}], ['edit', 'POST', `/api/payroll/runs/${X}/pay`, pay, { date: today }],
    ['edit', 'POST', `/api/payroll/runs/${X}/reopen`, ap, { reason: 'مسبار المصفوفة' }],
    ['view', 'GET', `/api/payroll/runs/${X}/costs`, pv], ['view', 'GET', `/api/payroll/runs/${X}/bank-file`, pay], ['export', 'GET', `/api/payroll/runs/${X}/register`, (p) => pv(p) && E(p, 'Export')],
    ['view', 'GET', `/api/payroll/runs/${X}/payslips/${X}/pdf`, pv],
    ['view', 'GET', '/api/payroll/adjustments', pv], ['edit', 'POST', '/api/payroll/adjustments', pe, adj],
    ['edit', 'POST', `/api/payroll/adjustments/${X}/approve`, ap, {}], ['edit', 'POST', `/api/payroll/adjustments/${X}/reject`, ap, { note: 'مسبار' }],
    ['view', 'GET', '/api/payroll/loans', pv], ['view', 'GET', `/api/payroll/loans/${X}`, pv], ['edit', 'POST', '/api/payroll/loans', pe, loan],
    ['edit', 'POST', `/api/payroll/loans/${X}/approve`, ap, {}], ['edit', 'POST', `/api/payroll/loans/${X}/reject`, ap, { note: 'مسبار' }],
    ['view', 'GET', '/api/payroll/events', pv],
  ];
}
// rules of the purchasing / warehouse / workshop endpoints (Purchasing/Access.cs)
function purRows() {
  const anyV = (...ss) => (p) => ss.some(x => V(p, x));
  const itemR = anyV('Warehouses', 'Purchasing', 'PurchaseRequest', 'Receiving', 'StockApprove', 'Maintenance', 'Custody', 'PurchaseApprove');
  const stockR = anyV('Warehouses', 'StockApprove', 'Receiving', 'Purchasing', 'Custody');
  const cost = (p) => V(p, 'Costs') || V(p, 'Purchasing') || V(p, 'StockApprove') || V(p, 'PurchaseApprove') || E(p, 'Warehouses');
  const editItems = (p) => E(p, 'Warehouses') || E(p, 'Purchasing');
  const whE = (p) => E(p, 'Warehouses'), stkA = (p) => E(p, 'StockApprove'), purE = (p) => E(p, 'Purchasing'), apprE = (p) => E(p, 'PurchaseApprove'), recE = (p) => E(p, 'Receiving');
  const reqR = anyV('PurchaseRequest', 'Purchasing', 'PurchaseApprove'), poR = anyV('Purchasing', 'PurchaseApprove', 'Receiving', 'Costs');
  const grnR = anyV('Purchasing', 'PurchaseApprove', 'Receiving', 'Warehouses', 'Costs'), lcR = anyV('Purchasing', 'PurchaseApprove', 'Costs');
  const mR = anyV('Maintenance', 'Costs'), mE = (p) => E(p, 'Maintenance');
  const docR = anyV('Warehouses', 'StockApprove'), issR = anyV('Warehouses', 'StockApprove', 'Maintenance', 'Costs');
  const L = { lines: [] };
  return [
    // inventory: items, categories, warehouses, stock
    ['view', 'GET', '/api/inventory/meta', itemR], ['view', 'GET', '/api/inventory/categories', itemR], ['view', 'GET', '/api/inventory/items', itemR],
    ['view', 'GET', '/api/inventory/items/lookup?code=NOPE', itemR], ['view', 'GET', `/api/inventory/items/${X}`, itemR], ['view', 'GET', `/api/inventory/items/${X}/card`, stockR],
    ['view', 'GET', '/api/inventory/warehouses', itemR], ['view', 'GET', '/api/inventory/stock', stockR],
    ['edit', 'POST', '/api/inventory/categories', editItems, { code: `MP-${tag}`, name: 'مسبار', parentId: X }], ['edit', 'PUT', `/api/inventory/categories/${X}`, editItems, { code: 'MP', name: 'مسبار' }],
    ['edit', 'POST', '/api/inventory/items', editItems, { code: `MP-${tag}`, name: 'مسبار', type: 'SparePart', tracking: 'Quantity', unit: 'حبة', categoryId: X }, 'unknown category → nothing created'],
    ['edit', 'PUT', `/api/inventory/items/${X}`, editItems, { code: 'MP', name: 'مسبار', type: 'SparePart', tracking: 'Quantity', unit: 'حبة' }],
    ['edit', 'POST', '/api/inventory/warehouses', whE, { name: 'مسبار', kind: 'General', siteId: X }, 'unknown site → nothing created'], ['edit', 'PUT', `/api/inventory/warehouses/${X}`, whE, { name: 'مسبار', kind: 'General' }],
    // warehouse documents
    ['view', 'GET', '/api/inventory/issues', issR], ['view', 'GET', `/api/inventory/issues/${X}`, issR],
    ['edit', 'POST', '/api/inventory/issues', whE, { warehouseId: X, target: 'CostCenter', targetName: 'مسبار', reason: 'مسبار', lines: [] }, 'no lines → 400'],
    ['view', 'GET', '/api/inventory/transfers', docR], ['view', 'GET', `/api/inventory/transfers/${X}`, docR],
    ['edit', 'POST', '/api/inventory/transfers', whE, { fromWarehouseId: X, toWarehouseId: X, lines: [] }],
    ['edit', 'POST', `/api/inventory/transfers/${X}/ship`, whE, {}], ['edit', 'POST', `/api/inventory/transfers/${X}/receive`, whE, {}], ['edit', 'POST', `/api/inventory/transfers/${X}/cancel`, whE, {}],
    ['view', 'GET', '/api/inventory/adjustments', docR], ['view', 'GET', `/api/inventory/adjustments/${X}`, docR],
    ['edit', 'POST', '/api/inventory/adjustments', whE, { warehouseId: X, reason: 'فقد', lines: [] }],
    ['edit', 'POST', `/api/inventory/adjustments/${X}/approve`, stkA, {}], ['edit', 'POST', `/api/inventory/adjustments/${X}/reject`, stkA, { note: 'مسبار' }],
    ['view', 'GET', '/api/inventory/stocktakes', docR], ['view', 'GET', `/api/inventory/stocktakes/${X}`, docR],
    ['edit', 'POST', '/api/inventory/stocktakes', whE, { warehouseId: X, blind: false }], ['edit', 'POST', `/api/inventory/stocktakes/${X}/freeze`, whE, {}],
    ['edit', 'PUT', `/api/inventory/stocktakes/${X}/counts`, whE, L], ['edit', 'POST', `/api/inventory/stocktakes/${X}/submit`, whE, {}],
    ['edit', 'POST', `/api/inventory/stocktakes/${X}/approve`, stkA, {}], ['edit', 'POST', `/api/inventory/stocktakes/${X}/cancel`, (p) => whE(p) || stkA(p), {}],
    ['view', 'GET', '/api/inventory/reports/valuation', (p) => stockR(p) && cost(p)], ['view', 'GET', '/api/inventory/reports/slow-moving', stockR], ['view', 'GET', '/api/inventory/reports/reorder', itemR],
    ['view', 'GET', '/api/inventory/events', anyV('Costs', 'Purchasing', 'StockApprove')],
    // purchasing
    ['view', 'GET', '/api/purchasing/meta', anyV('PurchaseRequest', 'Purchasing', 'PurchaseApprove', 'Receiving', 'Warehouses', 'Costs')],
    ['edit', 'PUT', '/api/purchasing/settings', apprE, { approvalLevels: '10000,100000', pricePct: 0.02, priceAbs: 0.5, qtyPct: 0 }, 'the defaults again: nothing changes'],
    ['view', 'GET', '/api/purchasing/suppliers', anyV('Purchasing', 'PurchaseApprove', 'Receiving', 'Costs', 'Warehouses', 'PurchaseRequest', 'StockApprove', 'Maintenance', 'Custody')],
    ['edit', 'POST', '/api/purchasing/suppliers', purE, { code: `MP${tag}`, name: 'مسبار', vatNo: '1', paymentDays: 0 }, 'malformed VAT number → 400'],
    ['edit', 'PUT', `/api/purchasing/suppliers/${X}`, purE, { code: 'MP', name: 'مسبار', paymentDays: 0 }],
    ['view', 'GET', '/api/purchasing/requests', reqR], ['view', 'GET', `/api/purchasing/requests/${X}`, reqR],
    ['edit', 'POST', '/api/purchasing/requests', (p) => E(p, 'PurchaseRequest'), { department: 'الصيانة', warehouseId: X, lines: [] }],
    ['edit', 'PUT', `/api/purchasing/requests/${X}`, (p) => E(p, 'PurchaseRequest'), { department: 'الصيانة', lines: [] }],
    ['edit', 'POST', `/api/purchasing/requests/${X}/submit`, (p) => E(p, 'PurchaseRequest'), {}],
    ['edit', 'POST', `/api/purchasing/requests/${X}/approve`, apprE, {}], ['edit', 'POST', `/api/purchasing/requests/${X}/reject`, apprE, { note: 'مسبار' }],
    ['edit', 'POST', `/api/purchasing/requests/${X}/cancel`, (p) => E(p, 'PurchaseRequest') || purE(p), {}],
    ['view', 'GET', '/api/purchasing/rfqs', anyV('Purchasing', 'PurchaseApprove', 'Receiving')], ['view', 'GET', `/api/purchasing/rfqs/${X}`, anyV('Purchasing', 'PurchaseApprove', 'Receiving')],
    ['view', 'GET', `/api/purchasing/rfqs/${X}/pdf`, anyV('Purchasing', 'PurchaseApprove', 'Receiving')],
    ['edit', 'POST', '/api/purchasing/rfqs', purE, { title: 'مسبار', supplierIds: [X] }],
    ['edit', 'POST', `/api/purchasing/rfqs/${X}/send`, purE, {}], ['edit', 'POST', `/api/purchasing/rfqs/${X}/quotes`, purE, { supplierId: X, deliveryDays: 1, lines: [] }],
    ['edit', 'POST', `/api/purchasing/rfqs/${X}/award`, purE, { quoteId: X }], ['edit', 'POST', `/api/purchasing/rfqs/${X}/cancel`, purE, {}],
    ['view', 'GET', '/api/purchasing/orders', poR], ['view', 'GET', `/api/purchasing/orders/${X}`, poR], ['view', 'GET', `/api/purchasing/orders/${X}/pdf`, (p) => poR(p) && cost(p)],
    ['view', 'GET', `/api/purchasing/orders/${X}/match-basis`, anyV('Purchasing', 'PurchaseApprove', 'Costs')],
    ['edit', 'POST', '/api/purchasing/orders', purE, { supplierId: X, lines: [] }], ['edit', 'PUT', `/api/purchasing/orders/${X}`, purE, { supplierId: X, lines: [] }],
    ['edit', 'POST', `/api/purchasing/orders/${X}/submit`, purE, {}], ['edit', 'POST', `/api/purchasing/orders/${X}/approve`, apprE, {}], ['edit', 'POST', `/api/purchasing/orders/${X}/reject`, apprE, { note: 'مسبار' }],
    ['edit', 'POST', `/api/purchasing/orders/${X}/close`, purE, { reason: 'مسبار' }], ['edit', 'POST', `/api/purchasing/orders/${X}/cancel`, purE, { reason: 'مسبار' }],
    ['view', 'GET', '/api/purchasing/receipts', grnR], ['view', 'GET', `/api/purchasing/receipts/${X}`, grnR],
    ['edit', 'POST', '/api/purchasing/receipts', recE, { purchaseOrderId: X, lines: [] }], ['edit', 'POST', `/api/purchasing/receipts/${X}/post`, recE, {}], ['edit', 'POST', `/api/purchasing/receipts/${X}/cancel`, recE, {}],
    ['view', 'GET', '/api/purchasing/returns', grnR], ['edit', 'POST', '/api/purchasing/returns', recE, { goodsReceiptId: X, reason: 'مسبار', lines: [] }],
    ['view', 'GET', '/api/purchasing/landed-costs', lcR], ['edit', 'POST', '/api/purchasing/landed-costs', purE, { goodsReceiptIds: [], method: 'Value', charges: [] }, 'nothing selected → 400'],
    ['edit', 'POST', `/api/purchasing/landed-costs/${X}/post`, purE, {}],
    ['edit', 'POST', '/api/purchasing/match/check', (p) => purE(p) || E(p, 'Costs'), { purchaseOrderId: X, supplierInvoiceNo: 'MP', invoiceDate: today, lines: [] }],
    ['edit', 'POST', '/api/purchasing/matches', (p) => purE(p) || E(p, 'Costs'), { purchaseOrderId: X, supplierInvoiceNo: 'MP', invoiceDate: today, lines: [] }],
    ['view', 'GET', '/api/purchasing/matches', lcR], ['view', 'GET', '/api/purchasing/reports/supplier-performance', lcR],
    // workshop
    ['view', 'GET', '/api/maintenance/meta', mR], ['view', 'GET', '/api/maintenance/plans', mR], ['view', 'GET', '/api/maintenance/work-orders', mR],
    ['view', 'GET', `/api/maintenance/work-orders/${X}`, mR], ['view', 'GET', `/api/maintenance/vehicles/${X}/history`, mR],
    ['view', 'GET', '/api/maintenance/reports/costs', (p) => mR(p) && (V(p, 'Costs') || mE(p))],
    ['edit', 'POST', '/api/maintenance/readings', mE, { vehicleId: X, km: 1 }],
    ['edit', 'POST', '/api/maintenance/plans', mE, { name: 'مسبار', vehicleId: X, everyKm: 1000 }], ['edit', 'PUT', `/api/maintenance/plans/${X}`, mE, { name: 'مسبار', vehicleId: X, everyKm: 1000 }],
    ['edit', 'POST', `/api/maintenance/plans/${X}/done`, mE, {}],
    ['edit', 'POST', '/api/maintenance/work-orders', mE, { vehicleId: X, type: 'صيانة', complaint: 'مسبار' }], ['edit', 'PUT', `/api/maintenance/work-orders/${X}`, mE, {}],
    ['edit', 'POST', `/api/maintenance/work-orders/${X}/labour`, mE, { technician: 'مسبار', hours: 1, rate: 1 }],
    ['edit', 'POST', `/api/maintenance/work-orders/${X}/external`, mE, { vendor: 'مسبار', description: 'مسبار', cost: 1 }], ['edit', 'POST', `/api/maintenance/work-orders/${X}/close`, mE, {}],
    // service center (external customers' vehicles) — module «workshop»
    ['view', 'GET', '/api/workshop/meta', mR], ['view', 'GET', '/api/workshop/masters', mR], ['view', 'GET', '/api/workshop/technicians', mR], ['view', 'GET', '/api/workshop/service-types', mR],
    ['view', 'GET', '/api/workshop/customers', mR], ['view', 'GET', `/api/workshop/customers/${X}`, mR], ['view', 'GET', '/api/workshop/vehicles', mR], ['view', 'GET', '/api/workshop/jobs', mR],
    ['view', 'GET', `/api/workshop/jobs/${X}`, mR], ['view', 'GET', `/api/workshop/jobs/${X}/photos/${X}`, mR], ['view', 'GET', '/api/workshop/reports', mR],
    ['edit', 'POST', '/api/workshop/masters', mE, { kind: 'Color', code: 'MP', name: 'مسبار', parentId: X }, 'a colour has no parent → 400'],
    ['edit', 'PUT', `/api/workshop/masters/${X}`, mE, { kind: 'Color', code: 'MP', name: 'مسبار' }],
    ['edit', 'POST', '/api/workshop/technicians', mE, { name: 'مسبار', hourlyCost: 1, locationId: X }, 'unknown location → 400'], ['edit', 'PUT', `/api/workshop/technicians/${X}`, mE, { name: 'مسبار', hourlyCost: 1 }],
    ['edit', 'POST', '/api/workshop/service-types', mE, { code: 'MP', name: 'مسبار', labourRate: 0, stdHours: 1 }, 'no labour rate → 400'],
    ['edit', 'PUT', `/api/workshop/service-types/${X}`, mE, { code: 'MP', name: 'مسبار', labourRate: 1, stdHours: 1 }],
    ['edit', 'POST', '/api/workshop/customers', mE, { name: 'مسبار', vatNo: '123' }, 'bad VAT number → 400'], ['edit', 'PUT', `/api/workshop/customers/${X}`, mE, { name: 'مسبار' }],
    ['edit', 'POST', '/api/workshop/vehicles', mE, { customerId: X, plate: 'MP 1' }], ['edit', 'PUT', `/api/workshop/vehicles/${X}`, mE, { customerId: X, plate: 'MP 1' }],
    ['edit', 'POST', '/api/workshop/jobs', mE, { customerId: X, vehicleId: X, complaint: 'مسبار' }, 'unknown customer → 404'],
    ['edit', 'POST', `/api/workshop/jobs/${X}/photos`, mE, 'FORM'], ['edit', 'PUT', `/api/workshop/jobs/${X}/diagnosis`, mE, {}],
    ['edit', 'PUT', `/api/workshop/jobs/${X}/estimate`, mE, { lines: [] }], ['edit', 'POST', `/api/workshop/jobs/${X}/send`, mE, {}],
    ['edit', 'POST', `/api/workshop/jobs/${X}/approval`, mE, { approved: true, by: 'مسبار' }], ['edit', 'POST', `/api/workshop/jobs/${X}/start`, mE, {}],
    ['edit', 'POST', `/api/workshop/jobs/${X}/time`, mE, { technicianId: X, hours: 1 }],
    ['edit', 'POST', `/api/workshop/jobs/${X}/parts`, (p) => mE(p) && whE(p), { warehouseId: X, lines: [] }],
    ['edit', 'POST', `/api/workshop/jobs/${X}/external`, mE, { vendor: 'مسبار', description: 'مسبار', cost: 1 }], ['edit', 'POST', `/api/workshop/jobs/${X}/qc`, mE, { passed: true }],
    ['view', 'GET', `/api/workshop/jobs/${X}/einvoice`, mR], ['edit', 'POST', `/api/workshop/jobs/${X}/einvoice`, (p) => E(p, 'EInvoicing'), {}],
    ['edit', 'POST', `/api/workshop/jobs/${X}/deliver`, mE, {}], ['edit', 'POST', `/api/workshop/jobs/${X}/cancel`, mE, { reason: 'مسبار' }],
  ];
}
// [kind, method, path, rule, body?, note?]  kind: view | edit | export | self (own account) | auth (sign-in, anonymous)
// write probes use a random id (allowed → 404) or an object in a final state (allowed → 400), so the matrix changes nothing.
const M = [
  // account and own data (every signed-in user)
  ['self', 'GET', '/api/me', any], ['self', 'GET', '/api/me/security', any], ['self', 'GET', '/api/me/sessions', any],
  ['self', 'POST', `/api/me/sessions/${X}/revoke`, any, {}, 'own sessions only (random id → 404)'],
  ['self', 'GET', '/api/notifications', any], ['self', 'GET', '/api/attendance/me', any],
  ['self', 'GET', '/api/custody/my', any],
  // attendance
  ['view', 'GET', '/api/attendance', (p) => V(p, 'Attendance')],
  ['export', 'GET', '/api/attendance?format=xlsx', (p) => V(p, 'Attendance') && E(p, 'Export')],
  ['edit', 'PUT', `/api/attendance/${X}`, (p) => E(p, 'Attendance'), okBody.attendanceFix],
  // master data
  ...['stations', 'vehicles', 'drivers', 'customers', 'meters'].map(x => ['view', 'GET', `/api/master/${x}`, (p) => V(p, 'Master') || V(p, 'Ops')]),
  ['view', 'GET', `/api/master/drivers/${d1}`, (p) => V(p, 'Master') || V(p, 'Ops')], ['view', 'GET', `/api/master/drivers/${X}`, (p) => V(p, 'Master') || V(p, 'Ops')],   // the driver file (blocks inside follow their own sections)
  ['edit', 'POST', '/api/master/stations', (p) => E(p, 'Master'), { name: `محطة المصفوفة ${tag}`, type: 'Station' }],
  ['edit', 'PUT', `/api/master/vehicles/${X}?reason=x`, (p) => E(p, 'Master'), { plate: 'X 1', capacity: 1 }],
  // assignments
  ['view', 'GET', '/api/assignments/vehicles', (p) => V(p, 'Assign')], ['view', 'GET', '/api/assignments/customers', (p) => V(p, 'Assign')],
  ['view', 'GET', `/api/assignments/who-at?at=${encodeURIComponent(new Date().toISOString())}`, (p) => V(p, 'Assign')],
  ['edit', 'POST', `/api/assignments/vehicles/${X}`, (p) => E(p, 'Assign'), { driverId: null }],
  ['edit', 'POST', `/api/assignments/customers/${X}`, (p) => E(p, 'Assign'), { driverId: null }],
  // meters
  // a driver reads / starts the ledger of his own truck's meter only
  ['view', 'GET', `/api/meters/${ownMeter}/ledger`, (p, m) => V(p, 'Meters') || (E(p, 'Driver') && m.driverId === d1)],
  ['view', 'GET', `/api/meters/${otherMeter}/ledger`, (p) => V(p, 'Meters')],
  ['edit', 'POST', `/api/meters/${otherMeter}/baseline`, (p) => E(p, 'Meters'), { reading: 1 }, 'meter already has a baseline → 400 for Meters:Edit'],
  ['edit', 'POST', `/api/meters/${ownMeter}/baseline`, (p, m) => E(p, 'Meters') || (E(p, 'Driver') && m.driverId === d1), { reading: 1 }, 'meter already has a baseline → 400'],
  ['edit', 'POST', `/api/meters/${X}/approve-baseline`, (p) => E(p, 'Meters')],
  ['edit', 'POST', `/api/meters/${X}/reset`, (p) => E(p, 'Meters'), { type: 'تصفير', reason: 'اختبار المصفوفة', newBaseline: 0 }],
  // trips
  ['view', 'GET', '/api/trips', (p, m) => V(p, 'Ops') || !!m.driverId],
  ['view', 'GET', `/api/trips/${tripOther.id}`, (p) => V(p, 'Ops')],
  ['view', 'GET', `/api/trips/${tripOwn.id}`, (p, m) => V(p, 'Ops') || m.driverId === tripOwn.driverId],
  ['edit', 'POST', '/api/trips', (p) => E(p, 'Ops'), { customerId: X, stationId: X, sourceRef: 'x', product: 'ديزل', qtyRequested: 1 }],
  ...['depart', 'unload'].map(s => ['edit', 'POST', `/api/trips/${tripOther.id}/${s}`, driverStep, s === 'unload' ? { sealsOk: true } : undefined]),
  ['edit', 'POST', `/api/trips/${tripOther.id}/load`, driverStep, { vehicleId: X, qty: 1, docNo: 'x', odometer: 1 }],
  ['edit', 'POST', `/api/trips/${tripOther.id}/arrive`, driverStep, { location: 'x' }],
  ['edit', 'POST', `/api/trips/${tripOther.id}/deliver`, driverStep, { received: 1, leftInTank: 0, returned: 0, receiptNo: 'x' }],
  ['edit', 'POST', `/api/trips/${tripOther.id}/approve`, (p) => E(p, 'Approve'), {}],
  ['edit', 'POST', `/api/trips/${tripOther.id}/resolve`, (p) => E(p, 'Approve'), { note: 'x' }],
  ['edit', 'POST', `/api/trips/${tripOther.id}/cancel`, (p) => E(p, 'Ops'), { note: 'x' }],
  ['edit', 'POST', `/api/trips/${tripOther.id}/handover`, (p) => E(p, 'Ops') || E(p, 'Assign'), { toDriverId: X, note: 'x', moveVehicle: false }],
  ['edit', 'POST', `/api/trips/${tripOther.id}/handover/ack`, (p, m) => false, { confirmed: true }, 'only the receiving driver of a pending hand-over (no hand-over on this trip → 400 for everyone)', { refused400: true }],
  ['edit', 'POST', `/api/trips/${tripOther.id}/corrections`, (p, m) => E(p, 'Ops') || (E(p, 'Driver') && m.driverId === tripOther.driverId), { field: 'qty', newValue: '1', reason: 'اختبار المصفوفة' }],
  ['edit', 'POST', `/api/trips/${tripOther.id}/corrections/${X}/decide`, (p) => E(p, 'Approve'), { approve: false }],
  ['edit', 'POST', `/api/trips/${tripOther.id}/close-stale`, (p) => E(p, 'Ops'), { reason: 'اختبار المصفوفة' }, 'not a stale trip → 400 for Ops:Edit'],
  // trip page, gate times, recipient, direct fueling, stages (tripOther is approved: every allowed write stops at a 400, nothing changes)
  ['view', 'GET', `/api/trips/${tripOther.id}/detail`, (p, m) => V(p, 'Ops') || (!!m.driverId && m.driverId === tripOther.driverId)],
  ['edit', 'POST', `/api/trips/${tripOther.id}/station-arrival`, driverStep, {}, 'approved trip → 400 for its driver / Ops'],
  ['edit', 'POST', `/api/trips/${tripOther.id}/site-departure`, driverStep, {}, 'approved trip → 400'],
  ['edit', 'PUT', `/api/trips/${tripOther.id}/times`, (p) => E(p, 'Ops'), { point: 'stationArrival', at: new Date(Date.now() - 3600e3).toISOString(), source: 'Manual', reason: 'اختبار المصفوفة' }, 'approved trip → 400'],
  ['edit', 'POST', `/api/trips/${X}/waiting/propose`, (p) => E(p, 'Ops'), {}, 'random trip → 404'],
  ['edit', 'POST', `/api/trips/${tripOther.id}/recipient/code`, driverStep, {}, 'approved trip → 400'],
  ['edit', 'POST', `/api/trips/${tripOther.id}/recipient`, driverStep, { name: 'مستلم المصفوفة', method: 'Code', code: '123456' }, 'approved trip → 400'],
  ['edit', 'PUT', `/api/trips/${tripOther.id}/stops/1/equipment`, driverStep, { equipment: 'معدة المصفوفة' }, 'approved trip → 400'],
  ['edit', 'POST', `/api/trips/${tripOther.id}/stages`, (p) => E(p, 'Ops'), { from: 'من', to: 'إلى' }, 'approved trip → 400'],
  ['edit', 'PUT', `/api/trips/${tripOther.id}/stages/${X}`, (p) => E(p, 'Ops'), { from: 'من', to: 'إلى' }, 'approved trip → 400'],
  ['edit', 'DELETE', `/api/trips/${tripOther.id}/stages/${X}`, (p) => E(p, 'Ops'), undefined, 'approved trip → 400'],
  ['edit', 'POST', `/api/trips/${tripOther.id}/stages/${X}/handover`, (p, m) => E(p, 'Ops') || driverStep(p, m), { note: 'اختبار المصفوفة' }, 'approved trip → 400 (operations, or the trip\'s own driver from the app)'],
  ['edit', 'POST', `/api/trips/${tripOther.id}/handovers/${X}/ack`, (p) => E(p, 'Ops') || E(p, 'Driver'), { confirmed: true }, 'random hand-over → 404'],
  ['view', 'GET', '/api/reports/waiting', (p) => V(p, 'Ops')], ['export', 'GET', '/api/reports/waiting?format=xlsx', (p) => V(p, 'Ops') && E(p, 'Export')],
  // fleet readiness: read by dispatch, assignment and the office truck file; changes by assignment (statuses, leaves) and master data (limits)
  ['view', 'GET', `/api/readiness/check?vehicleId=${vehicles[0].id}`, (p) => V(p, 'Ops')],
  ['view', 'GET', '/api/readiness/limits', readinessRead],
  ['edit', 'PUT', '/api/readiness/limits', (p) => E(p, 'Master'), limits, 'the current limits sent back unchanged'],
  ['view', 'GET', `/api/readiness/vehicles/${vehicles[0].id}`, readinessRead],
  ['edit', 'POST', `/api/readiness/vehicles/${X}/status`, (p) => E(p, 'Assign'), { status: 'Active', reason: 'اختبار المصفوفة' }],
  ['view', 'GET', '/api/readiness/leaves', readinessRead],
  ['edit', 'POST', '/api/readiness/leaves', (p) => E(p, 'Assign'), { driverId: X, from: '2027-01-01', to: '2027-01-02', kind: 'إجازة' }],
  ['edit', 'POST', `/api/readiness/leaves/${X}/cancel`, (p) => E(p, 'Assign'), { reason: 'اختبار المصفوفة' }],
  // reports and dashboard
  ['view', 'GET', '/api/reports/fill-operations', (p) => V(p, 'Moves')],
  ['export', 'GET', '/api/reports/fill-operations?format=xlsx', (p) => V(p, 'Moves') && E(p, 'Export')],
  ['view', 'GET', '/api/dashboard/summary', (p) => V(p, 'Ops')],
  // customer orders and dispatch
  ['view', 'GET', '/api/orders', (p) => V(p, 'Ops')], ['view', 'GET', `/api/orders/${order.id}`, (p) => V(p, 'Ops')],
  ['view', 'GET', `/api/orders/${order.id}/linkable`, (p) => V(p, 'Ops')], ['view', 'GET', '/api/dispatch', (p) => V(p, 'Ops')],
  ['edit', 'POST', '/api/orders', (p) => E(p, 'Ops'), { customerId: X, type: 'Transport', product: 'ديزل', qtyRequested: 1 }],
  ['edit', 'PUT', `/api/orders/${X}`, (p) => E(p, 'Ops'), { customerId: X, type: 'Transport', product: 'ديزل', qtyRequested: 1, reason: 'اختبار' }],
  ['edit', 'POST', `/api/orders/${X}/trips`, (p) => E(p, 'Ops'), { vehicleId: X, stationId: X, sourceRef: 'x', qty: 1 }],
  ['edit', 'POST', `/api/orders/${X}/close`, (p) => E(p, 'Ops'), { reason: 'اختبار' }],
  ['edit', 'POST', `/api/orders/${X}/cancel`, (p) => E(p, 'Ops'), { reason: 'اختبار' }],
  ['edit', 'POST', `/api/orders/${X}/link-trip`, (p) => E(p, 'Ops'), { tripId: X }],
  // fill reports and loading documentation
  ['view', 'GET', '/api/fill-reports/mine', (p, m) => E(p, 'Driver') && !!m.driverId],
  ['edit', 'POST', '/api/fill-reports/start', (p, m) => (E(p, 'Driver') && m.driverId === tripOther.driverId) || (E(p, 'FillReports') && frTrips.has(tripOther.id)), { tripId: tripOther.id }, 'a report that exists is returned to its reviewers (read only)'],
  ['view', 'GET', '/api/fill-reports', (p) => V(p, 'FillReports')],
  ['view', 'GET', `/api/fill-reports/${frOther.id}`, (p) => V(p, 'FillReports')],
  ['edit', 'POST', `/api/fill-reports/${frApproved.id}/approve`, (p) => E(p, 'FillReports'), {}],
  ['edit', 'POST', `/api/fill-reports/${frApproved.id}/return`, (p) => E(p, 'FillReports'), { note: 'x' }],
  ['edit', 'PUT', `/api/fill-reports/${frApproved.id}/fields`, (p) => E(p, 'FillReports'), { field: 'tankState', value: 'فارغ', reason: 'اختبار' }],
  ['edit', 'POST', `/api/fill-reports/${frApproved.id}/retakes`, (p) => E(p, 'FillReports'), { kind: 'nope', note: 'اختبار' }],
  ['edit', 'POST', `/api/fill-reports/${frApproved.id}/stages/pre-fill`, (p, m) => false, {}, 'only the report\'s own driver'],
  ['edit', 'POST', `/api/fill-reports/${frApproved.id}/submit`, (p, m) => false, {}, 'only the report\'s own driver'],
  ['edit', 'POST', `/api/fill-reports/${frApproved.id}/photos`, (p, m) => false, 'FORM', 'only the report\'s own driver'],
  ['view', 'GET', '/api/fill-reports/loading', (p) => V(p, 'FillReports')],
  ['export', 'GET', '/api/fill-reports/loading?format=xlsx', (p) => V(p, 'FillReports') && E(p, 'Export')],
  ['view', 'GET', `/api/fill-reports/${frApproved.id}/loading`, (p) => V(p, 'FillReports')],
  // attachments (object-level rules per owner)
  ['view', 'GET', `/api/attachments/by-owner/${tripOther.id}?ownerType=trip`, (p) => V(p, 'Ops') || V(p, 'Moves') || V(p, 'Approve')],
  ['view', 'GET', `/api/attachments/${attFill}`, (p) => V(p, 'FillReports')],
  ['view', 'GET', `/api/attachments/by-owner/${frApproved.id}?ownerType=fillreport`, (p) => V(p, 'FillReports')],
  ...(attWo ? [['view', 'GET', `/api/attachments/${attWo}`, officeVehicleFile]] : []),
  ['view', 'GET', `/api/attachments/by-owner/${woClosed.id}?ownerType=workorder`, officeVehicleFile],
  ['view', 'GET', `/api/attachments/by-owner/${partScrapped.id}?ownerType=part`, (p) => V(p, 'Custody')],
  ['view', 'GET', `/api/attachments/by-owner/${docDetail.currentVersionId}?ownerType=docversion`, (p) => V(p, 'Documents')],
  ...(attDoc ? [['view', 'GET', `/api/attachments/${attDoc}`, (p) => V(p, 'Documents')]] : []),
  ['edit', 'POST', '/api/attachments', (p) => E(p, 'Custody'), 'ATTACH-PART', 'upload to a part'],
  // notifications
  ['self', 'POST', '/api/notifications/read-all', any],
  // the shell (docs/UX.md): own favourite screens, the notification centre (items follow the account's sections and modules) and the BI data
  // (widgets follow the sections); every account may call them, and what comes back is its own (portal accounts get empty lists)
  ['self', 'GET', '/api/me/favorites', any], ['self', 'PUT', `/api/me/favorites/${X}`, any, {}, 'own favourites (a random screen id is stored for that account only)'],
  ['self', 'DELETE', `/api/me/favorites/${X}`, any],
  ['self', 'GET', '/api/notices', any], ['self', 'POST', '/api/notices/read', any, { keys: ['matrix-check'] }], ['self', 'POST', '/api/notices/read-all', any, {}],
  ['self', 'GET', '/api/bi?months=6', any, undefined, 'the widgets returned follow the account\'s sections'],
  // custody: lists and details
  ['view', 'GET', '/api/custody/meta', (p, m) => V(p, 'Custody') || V(p, 'VehicleFile') || !!m.driverId],
  ...['warehouses', 'employees', 'holders', 'catalog', 'parts', 'transfers', 'stock', 'counts', 'meters', 'reports', 'reports/custody', 'reports/issues'].map(x => ['view', 'GET', `/api/custody/${x}`, (p) => V(p, 'Custody')]),
  ['view', 'GET', `/api/custody/parts/${partScrapped.id}`, (p) => V(p, 'Custody')],
  ['view', 'GET', '/api/custody/reports/costs', (p) => V(p, 'Custody') && (V(p, 'Costs') || E(p, 'Custody'))],
  ['export', 'GET', '/api/custody/reports/custody?format=xlsx', (p) => V(p, 'Custody') && E(p, 'Export')],
  ['view', 'GET', '/api/custody/workorders', officeVehicleFile], ['view', 'GET', `/api/custody/workorders/${woClosed.id}`, officeVehicleFile],
  ['view', 'GET', '/api/custody/search?q=WO', officeVehicleFile], ['view', 'GET', '/api/custody/vehicles', officeVehicleFile],
  ['view', 'GET', `/api/custody/vehicles/${vehicles[0].id}`, officeVehicleFile],
  // custody: changes (Custody: Edit)
  ...[['POST', '/api/custody/warehouses', { name: `مستودع المصفوفة ${tag}` }], ['PUT', `/api/custody/warehouses/${X}`, { name: 'مستودع' }], ['POST', '/api/custody/employees', { name: `موظف المصفوفة ${tag}` }],
    ['PUT', `/api/custody/employees/${X}`, { name: 'موظف' }], ['POST', '/api/custody/catalog', { code: `MX-${tag}`, name: 'صنف المصفوفة', tracking: 'Individual', category: 'إطار' }],
    ['PUT', `/api/custody/catalog/${X}`, { code: 'X', name: 'صنف', tracking: 'Individual', category: 'إطار' }], ['POST', '/api/custody/parts', { catalogId: X, warehouseId: X }],
    ['PUT', `/api/custody/parts/${X}`, { catalogId: X, reason: 'اختبار' }], ['POST', `/api/custody/parts/${X}/issue`, { holderKind: 'driver', holderId: X, reason: 'اختبار' }],
    ['POST', `/api/custody/parts/${X}/transfer`, { toKind: 'warehouse', toId: X }], ['POST', `/api/custody/parts/${X}/install`, { vehicleId: X, reason: 'اختبار' }],
    ['POST', `/api/custody/parts/${X}/remove`, { reason: 'اختبار', fate: { fate: 'stock' } }], ['POST', '/api/custody/replace', { oldPartId: X, newPartId: X, reason: 'اختبار', fate: { fate: 'stock' } }],
    ['POST', `/api/custody/parts/${X}/repair-send`, { vendor: 'ورشة', reason: 'اختبار' }], ['POST', `/api/custody/parts/${X}/repair-return`, { fixed: true }],
    ['POST', `/api/custody/parts/${X}/damaged`, { reason: 'اختبار' }], ['POST', `/api/custody/parts/${X}/lost`, { reason: 'اختبار' }],
    ['POST', `/api/custody/parts/${X}/review`, { outcome: 'اختبار' }], ['POST', `/api/custody/parts/${X}/scrap`, { reason: 'اختبار', approval: 'مدير' }],
    ['POST', `/api/custody/parts/${X}/claim`, { claimRef: '1', reason: 'اختبار' }], ['POST', `/api/custody/parts/${X}/claim-result`, { accepted: true, result: 'تم' }],
    ['POST', `/api/custody/parts/${X}/return`, { warehouseId: X }], ['POST', `/api/custody/parts/${X}/inspect`, { passed: true }],
    ['POST', `/api/custody/parts/${X}/correct`, { reason: 'اختبار التصحيح', warehouseId: X }], ['POST', '/api/custody/clearance', { holderKind: 'driver', holderId: X, warehouseId: X }],
    ['POST', '/api/custody/stock/receive', { catalogId: X, warehouseId: X, qty: 1 }], ['POST', '/api/custody/stock/issue', { catalogId: X, warehouseId: X, qty: 1, reason: 'اختبار' }],
    ['POST', '/api/custody/stock/return', { catalogId: X, warehouseId: X, qty: 1, holderKind: 'driver', holderId: X }],
    ['POST', '/api/custody/stock/consume', { catalogId: X, qty: 1, holderKind: 'driver', holderId: X, vehicleId: X, reason: 'اختبار' }],
    ['POST', '/api/custody/stock/adjust', { catalogId: X, warehouseId: X, newQty: 1, reason: 'اختبار' }], ['POST', '/api/custody/stock/move', { catalogId: X, fromWarehouseId: X, toWarehouseId: X, qty: 1 }],
    ['POST', '/api/custody/holders/transfer', { catalogId: X, qty: 1, fromKind: 'driver', fromId: X, toKind: 'employee', toId: X }],
    ['POST', '/api/custody/counts', { warehouseId: X, lines: [] }],
  ].map(([m, path, b]) => ['edit', m, path, (p) => E(p, 'Custody'), b]),
  ['edit', 'POST', `/api/custody/transfers/${trDone.id}/accept`, (p) => E(p, 'Custody'), {}, 'decided hand-over → 400 for custody staff'],
  ['edit', 'POST', `/api/custody/transfers/${trDone.id}/reject`, (p) => E(p, 'Custody'), { reason: 'اختبار' }],
  ['edit', 'POST', '/api/custody/workorders', (p) => E(p, 'Custody') || (E(p, 'VehicleFile') && V(p, 'Custody')), { vehicleId: X, type: 'صيانة', description: 'اختبار' }],
  ['edit', 'PUT', `/api/custody/workorders/${woClosed.id}`, (p) => E(p, 'Custody') || (E(p, 'VehicleFile') && V(p, 'Custody')), { description: 'اختبار', reason: 'اختبار' }],
  ['edit', 'POST', `/api/custody/workorders/${woClosed.id}/close`, (p) => E(p, 'Custody') || (E(p, 'VehicleFile') && V(p, 'Custody')), {}],
  // fleet documents
  ['view', 'GET', '/api/documents/meta', docsView], ['view', 'GET', '/api/documents', docsView], ['view', 'GET', '/api/documents/expiring', docsView],
  ['view', 'GET', `/api/documents/${doc.id}`, docsView],
  ['export', 'GET', '/api/documents?format=xlsx', (p, m) => docsView(p, m) && E(p, 'Export')],
  ['edit', 'POST', '/api/documents', (p) => E(p, 'Documents'), { typeId: X, ownerId: X }],
  ['edit', 'POST', `/api/documents/${X}/renew`, (p) => E(p, 'Documents'), {}],
  ['edit', 'PUT', `/api/documents/${X}`, (p) => E(p, 'Documents'), { reason: 'اختبار' }],
  ['edit', 'POST', '/api/documents/types', (p) => E(p, 'Documents'), { name: 'نوع', appliesTo: 'vehicle', fields: [] }],
  ['edit', 'PUT', `/api/documents/types/${X}`, (p) => E(p, 'Documents'), { name: 'نوع', appliesTo: 'vehicle', fields: [] }],
  ['edit', 'PUT', '/api/documents/settings', (p) => E(p, 'Documents'), { offsets: [] }],
  ['edit', 'POST', '/api/documents/run-alerts', (p, m) => m.role === 'Admin', undefined, 'administrators only (runs the daily check)'],
  // operations cycle (docs/OPS-CYCLE.md): company settings, site tanks and their ledger, trip charges, invoices, «مطابقة الشحنة»
  ['view', 'GET', '/api/settings/company', office],
  ['edit', 'PUT', '/api/settings/company', (p) => E(p, 'Users'), company, 'unchanged values: nothing changes'],
  ['view', 'GET', '/api/sites', (p) => V(p, 'Sites')], ['view', 'GET', `/api/sites/${site.id}/tanks`, (p) => V(p, 'Sites')],
  ['view', 'GET', `/api/sites/${site.id}/tanks/${tank.id}/movements`, (p) => V(p, 'Sites')],
  ['view', 'GET', `/api/sites/${site.id}/overview`, (p) => V(p, 'Sites')],
  ['view', 'GET', '/api/disruptions', (p) => V(p, 'Ops') || V(p, 'Assign')], ['view', 'GET', '/api/disruptions/count', (p) => V(p, 'Ops') || V(p, 'Assign')],
  ['edit', 'POST', `/api/disruptions/${X}/resolve`, (p) => E(p, 'Assign'), { action: 'accept-delay', note: 'اختبار المصفوفة' }],
  ['edit', 'POST', `/api/sites/${X}/tanks`, (p) => E(p, 'Sites'), { name: 'خزان', product: 'ديزل', capacity: 100, safetyLevel: 0, dailyUsage: 0 }],
  ['edit', 'PUT', `/api/sites/${X}/tanks/${X}`, (p) => E(p, 'Sites'), { name: 'خزان', product: 'ديزل', capacity: 100, safetyLevel: 0, dailyUsage: 0 }],
  ['edit', 'POST', `/api/sites/${X}/tanks/${X}/movements`, (p) => E(p, 'Sites'), { kind: 'Issue', qty: 1 }],
  ['edit', 'PUT', `/api/orders/${X}/tank`, (p) => E(p, 'Sites'), { tankId: null }], ['edit', 'PUT', `/api/trips/${X}/tank`, (p) => E(p, 'Sites'), { tankId: null }],
  ['view', 'GET', '/api/charges', (p) => V(p, 'Ops')],
  ['edit', 'POST', '/api/charges', (p) => E(p, 'Ops'), { tripId: X, kind: 'Waiting', amount: 1, note: 'اختبار المصفوفة' }],
  ['edit', 'POST', `/api/charges/${X}/approve`, (p) => E(p, 'Approve'), {}], ['edit', 'POST', `/api/charges/${X}/reject`, (p) => E(p, 'Approve'), { note: 'اختبار' }],
  ['view', 'GET', `/api/orders/${order.id}/reconciliation`, (p) => V(p, 'Ops')],
  ['edit', 'POST', `/api/orders/${X}/invoice`, (p) => E(p, 'Costs'), {}],
  ['view', 'GET', '/api/invoices', (p) => V(p, 'Costs')], ['view', 'GET', `/api/invoices/${X}`, (p) => V(p, 'Costs')],
  ['edit', 'POST', `/api/invoices/${X}/issue`, (p) => E(p, 'Costs'), {}],
  // «لوحة عملي»: own inbox (items filtered by permission), readiness list, unified search; order documents and their policy
  ['self', 'GET', '/api/work/inbox', any], ['view', 'GET', '/api/work/readiness', readinessRead],
  ['self', 'GET', `/api/search?q=${encodeURIComponent('عميل')}`, any, undefined, 'every account may search; the groups returned follow its sections'],
  ['view', 'GET', `/api/orders/${order.id}/documents`, (p) => V(p, 'Ops')], ['view', 'GET', `/api/orders/${order.id}/documents/${X}`, (p) => V(p, 'Ops')],
  ['edit', 'POST', `/api/orders/${X}/documents`, (p) => E(p, 'Ops'), 'ORDER-DOC', 'attach to an order (random id → 404 for Ops:Edit)'],
  ['view', 'GET', '/api/order-docs/policy', (p) => V(p, 'Ops')],
  ['edit', 'PUT', '/api/order-docs/policy', (p) => E(p, 'Master'), orderDocPolicy, 'the current policy sent back unchanged'],
  ['view', 'GET', `/api/sites/${site.id}/consumption`, (p) => V(p, 'Sites')],
  // «المبيعات والعقود»: carriers, contracts, tariffs, quotes (Sales); quote approval needs Approve: Edit and Sales: Edit, conversion Ops: Edit
  ['view', 'GET', '/api/carriers', (p) => V(p, 'Sales') || V(p, 'Ops')],
  ['edit', 'POST', '/api/carriers', (p) => E(p, 'Sales'), { name: carrierA.name, approved: true }, 'a carrier of that name exists → 400 for Sales:Edit'],
  ['edit', 'PUT', `/api/carriers/${X}`, (p) => E(p, 'Sales'), { name: `ناقل ${tag} آخر` }],
  ['edit', 'PUT', `/api/carriers/${X}/fleet`, (p) => E(p, 'Master'), { vehicleIds: [], driverIds: [] }],
  ['view', 'GET', '/api/contracts', (p) => V(p, 'Sales')],
  ['edit', 'POST', '/api/contracts', (p) => E(p, 'Sales'), { customerId: X, title: 'عقد', from: today, paymentDays: 30, status: 'Draft' }],
  ['edit', 'PUT', `/api/contracts/${X}`, (p) => E(p, 'Sales'), { customerId: X, title: 'عقد', from: today, paymentDays: 30, status: 'Draft' }],
  // contract detail, versions, approval and signing (docs/LOGISTICS.md «العقد: الإصدارات والاعتماد والتوقيع»): Sales; the flow steps Sales: Edit
  // (the approver must be another user than the author: checked in finance-gaps.mjs); bundle check also for Ops (order conversion)
  ['view', 'GET', `/api/contracts/${contract.id}`, (p) => V(p, 'Sales')], ['view', 'GET', `/api/contracts/${contract.id}/usage`, (p) => V(p, 'Sales')],
  ['view', 'GET', `/api/contracts/${contract.id}/bundle-check?trips=1`, (p) => V(p, 'Sales') || V(p, 'Ops')],
  ['view', 'GET', `/api/contracts/${contract.id}/files/${X}`, (p) => V(p, 'Sales')],
  ...['versions', 'submit', 'approve', 'return', 'send', 'sign'].map(x => ['edit', 'POST', `/api/contracts/${X}/${x}`, (p) => E(p, 'Sales'), { note: 'اختبار المصفوفة' }]),
  ['edit', 'POST', `/api/contracts/${X}/versions/1/files`, (p) => E(p, 'Sales'), 'CO-FILE', 'attach to a contract version (random id → 404)'],
  // invoices register and aging (Costs: View; Excel also Export: Edit)
  ['view', 'GET', '/api/invoices/register', (p) => V(p, 'Costs')],
  ['export', 'GET', '/api/invoices/register?format=xlsx', (p) => V(p, 'Costs') && E(p, 'Export')],
  ['view', 'GET', '/api/reports/receivables-aging', (p) => V(p, 'Costs')],
  ['export', 'GET', '/api/reports/receivables-aging?format=xlsx', (p) => V(p, 'Costs') && E(p, 'Export')],
  ['view', 'GET', '/api/reports/payables-aging', (p) => V(p, 'Costs')],
  ['export', 'GET', '/api/reports/payables-aging?format=xlsx', (p) => V(p, 'Costs') && E(p, 'Export')],
  ['view', 'GET', '/api/tariffs', (p) => V(p, 'Sales')],
  ['view', 'GET', `/api/tariffs/lookup?side=Sell&customerId=${site.id}&product=${encodeURIComponent('ديزل')}`, (p) => V(p, 'Sales') || V(p, 'Costs')],
  ['edit', 'POST', '/api/tariffs', (p) => E(p, 'Sales'), { side: 'Sell', customerId: X, product: 'ديزل', basis: 'PerTrip', rate: 1, from: today }],
  ['edit', 'POST', `/api/tariffs/${X}/end`, (p) => E(p, 'Sales'), { to: today }],
  ['view', 'GET', '/api/quotes', (p) => V(p, 'Sales')], ['view', 'GET', `/api/quotes/${quote.id}`, (p) => V(p, 'Sales')],
  // the official PDFs (QuestPDF): each follows the view rule of its record
  ['view', 'GET', `/api/quotes/${quote.id}/pdf`, (p) => V(p, 'Sales')], ['view', 'GET', `/api/invoices/${invoice.id}/pdf`, (p) => V(p, 'Costs')],
  ['view', 'GET', `/api/carrier-bills/${bill.id}/pdf`, (p) => V(p, 'Costs')], ['view', 'GET', `/api/certificates/${cert.id}/pdf`, projRead],
  ['view', 'GET', `/api/quotes/carrier-options?customerId=${site.id}&qty=1000`, (p) => V(p, 'Sales')],
  // «الفوترة الإلكترونية» (docs/ZATCA.md): EInvoicing View reads, Edit changes / onboards / sends; probes never reach the platform (no profile, random ids)
  ['view', 'GET', '/api/einvoicing/settings', (p) => V(p, 'EInvoicing')], ['view', 'GET', '/api/einvoicing/buyers', (p) => V(p, 'EInvoicing')],
  ['view', 'GET', '/api/einvoicing/documents', (p) => V(p, 'EInvoicing')], ['view', 'GET', `/api/einvoicing/documents/${X}`, (p) => V(p, 'EInvoicing')],
  ['view', 'GET', `/api/einvoicing/units/${X}/csr`, (p) => V(p, 'EInvoicing')],
  ['view', 'GET', `/api/einvoicing/documents/${X}/xml`, (p) => V(p, 'EInvoicing') || V(p, 'Costs'), undefined, 'Costs: View for the e-invoices of customer invoices'],
  ['view', 'GET', `/api/einvoicing/documents/${X}/pdf`, (p) => V(p, 'EInvoicing') || V(p, 'Costs'), undefined, 'Costs: View for the e-invoices of customer invoices'],
  ['view', 'GET', `/api/invoices/${invoice.id}/einvoice`, (p) => V(p, 'Costs')],
  ['edit', 'POST', `/api/invoices/${X}/einvoice`, (p) => E(p, 'EInvoicing')],
  ['edit', 'PUT', '/api/einvoicing/profile', (p) => E(p, 'EInvoicing'), { legalNameAr: 'مصفوفة', vatNumber: '123456789012345', idScheme: 'CRN', idValue: '1', street: 'ش', buildingNo: '1234', district: 'ح', city: 'م', postalCode: '12345', autoSubmit: false }, 'invalid VAT number → 400'],
  ['edit', 'POST', '/api/einvoicing/branches', (p) => E(p, 'EInvoicing'), { name: `فرع المصفوفة ${tag}`, street: 'ناقص' }, 'incomplete address → 400'],
  ['edit', 'PUT', `/api/einvoicing/branches/${X}`, (p) => E(p, 'EInvoicing'), { name: 'x' }],
  ['edit', 'POST', '/api/einvoicing/units', (p) => E(p, 'EInvoicing'), { name: 'وحدة المصفوفة', environment: 'DeveloperPortal' }, 'no billing entity → 400'],
  ['edit', 'POST', `/api/einvoicing/units/${X}/compliance-csid`, (p) => E(p, 'EInvoicing'), { otp: '123345' }],
  ['edit', 'POST', `/api/einvoicing/units/${X}/compliance-checks`, (p) => E(p, 'EInvoicing')], ['edit', 'POST', `/api/einvoicing/units/${X}/production-csid`, (p) => E(p, 'EInvoicing')],
  ['edit', 'POST', `/api/einvoicing/units/${X}/default`, (p) => E(p, 'EInvoicing')], ['edit', 'POST', `/api/einvoicing/units/${X}/retire`, (p) => E(p, 'EInvoicing'), { note: 'مصفوفة' }],
  ['edit', 'PUT', `/api/einvoicing/buyers/${X}`, (p) => E(p, 'EInvoicing'), { legalName: 'مصفوفة', simplified: true }],
  ['edit', 'POST', `/api/einvoicing/documents/${X}/retry`, (p) => E(p, 'EInvoicing')],
  ['edit', 'POST', '/api/einvoicing/test-documents', (p) => E(p, 'EInvoicing'), { kind: 'Invoice', simplified: true }, 'no active unit → 400'],
  ['edit', 'POST', '/api/quotes', (p) => E(p, 'Sales'), { customerId: X, type: 'Transport', product: 'ديزل', qty: 1, estTrips: 1 }],
  ['edit', 'PUT', `/api/quotes/${X}`, (p) => E(p, 'Sales'), { customerId: X, type: 'Transport', product: 'ديزل', qty: 1, estTrips: 1 }],
  ['edit', 'POST', `/api/quotes/${X}/approve`, (p) => E(p, 'Approve') && E(p, 'Sales'), {}],
  ['edit', 'POST', `/api/quotes/${X}/reject`, (p) => E(p, 'Approve') && E(p, 'Sales'), { note: 'اختبار' }],
  ['edit', 'POST', `/api/quotes/${X}/convert`, (p) => E(p, 'Ops'), {}],
  // finance: driver allowances («الرد»), carrier bills, operating costs, invoice collections (Costs; decisions Approve: Edit)
  ['view', 'GET', '/api/allowances', (p) => V(p, 'Costs')],
  ['view', 'GET', `/api/allowances/${X}`, (p) => V(p, 'Costs')],
  ['edit', 'POST', '/api/allowances/generate', (p) => E(p, 'Costs'), { from: '2000-01-01', to: '2000-01-01' }, 'a period without trips: nothing generated'],
  ['edit', 'POST', '/api/allowances', (p) => E(p, 'Costs'), { tripId: X, amount: 1, note: 'اختبار المصفوفة' }],
  ['edit', 'POST', `/api/allowances/${X}/approve`, (p) => E(p, 'Approve'), {}], ['edit', 'POST', `/api/allowances/${X}/reject`, (p) => E(p, 'Approve'), { note: 'اختبار' }],
  ['edit', 'POST', `/api/allowances/${X}/pay`, (p) => E(p, 'Costs'), { amount: 1 }],
  ['view', 'GET', '/api/carrier-bills', (p) => V(p, 'Costs')], ['view', 'GET', `/api/carrier-bills/${bill.id}`, (p) => V(p, 'Costs')],
  ['view', 'GET', `/api/carrier-bills/unbilled?carrierId=${carrierA.id}`, (p) => V(p, 'Costs')],
  ['edit', 'POST', '/api/carrier-bills', (p) => E(p, 'Costs'), { carrierId: X, supplierInvoiceNo: 'X', date: today, lines: [{ description: 'x', amount: 1 }] }],
  ['edit', 'POST', `/api/carrier-bills/${X}/approve`, (p) => E(p, 'Approve') && V(p, 'Costs'), {}],
  ['edit', 'POST', `/api/carrier-bills/${X}/pay`, (p) => E(p, 'Costs'), { amount: 1 }],
  ['view', 'GET', '/api/costs', (p) => V(p, 'Costs')],
  ['edit', 'POST', '/api/costs', (p) => E(p, 'Costs'), { kind: 'Toll', vehicleId: X, amount: 1 }],
  ['edit', 'POST', `/api/invoices/${X}/collect`, (p) => E(p, 'Costs'), { amount: 1 }],
  ['view', 'GET', `/api/invoices/${X}/collections`, (p) => V(p, 'Costs')],
  // profit per trip and per truck (Costs: View; Excel also Export: Edit)
  ['view', 'GET', '/api/reports/trip-profit', (p) => V(p, 'Costs')],
  ['export', 'GET', '/api/reports/trip-profit?format=xlsx', (p) => V(p, 'Costs') && E(p, 'Export')],
  ['view', 'GET', '/api/reports/truck-profit', (p) => V(p, 'Costs')],
  ['export', 'GET', '/api/reports/truck-profit?format=xlsx', (p) => V(p, 'Costs') && E(p, 'Export')],
  // projects (ProjectAccess): read with Sales or Approve view; items, order link and certificates Sales: Edit; change orders Sales or Ops edit;
  // decisions on change orders and certificate lines Approve: Edit
  ['view', 'GET', `/api/contracts/${contract.id}/items`, projRead], ['view', 'GET', `/api/contracts/${contract.id}/items/lookups`, projRead],
  ['edit', 'POST', `/api/contracts/${X}/items`, (p) => E(p, 'Sales'), { code: '9', description: 'بند', unit: 'Trip', unitPrice: 1, qty: 1 }],
  ['edit', 'PUT', `/api/contracts/${contract.id}/items/${X}`, (p) => E(p, 'Sales'), { code: '9.9', description: 'بند', unit: 'Trip', unitPrice: 1, qty: 1 }],
  ['edit', 'DELETE', `/api/contracts/${contract.id}/items/${X}`, (p) => E(p, 'Sales')],
  ['edit', 'PUT', `/api/orders/${X}/contract`, (p) => E(p, 'Sales'), { contractId: null }],
  ['view', 'GET', '/api/change-orders', projRead], ['view', 'GET', `/api/change-orders/${co.id}`, projRead],
  ['edit', 'POST', '/api/change-orders', coEdit, { kind: 'Scope', orderId: X, originalValue: 'أ', newValue: 'ب', priceImpact: 0, reason: 'اختبار' }],
  ['edit', 'PUT', `/api/change-orders/${X}`, coEdit, { kind: 'Scope', orderId: X, originalValue: 'أ', newValue: 'ب', priceImpact: 0, reason: 'اختبار' }],
  ['edit', 'POST', `/api/change-orders/${X}/submit`, coEdit, {}],
  ['edit', 'POST', `/api/change-orders/${X}/approve`, (p) => E(p, 'Approve'), {}], ['edit', 'POST', `/api/change-orders/${X}/reject`, (p) => E(p, 'Approve'), { note: 'اختبار' }],
  ['edit', 'POST', `/api/change-orders/${X}/files`, coEdit, 'CO-FILE', 'attach to a change order (random id → 404)'],
  ['view', 'GET', `/api/change-orders/${co.id}/files/${X}`, projRead],
  ['view', 'GET', `/api/certificates/candidates?contractId=${contract.id}&from=${day(-1)}&to=${day(1)}`, projRead],
  ['view', 'GET', '/api/certificates', projRead], ['view', 'GET', `/api/certificates/${cert.id}`, projRead],
  ['edit', 'POST', '/api/certificates', (p) => E(p, 'Sales'), { contractId: X, periodFrom: today, periodTo: today }],
  ...['collect', 'lines', 'submit'].map(x => ['edit', 'POST', `/api/certificates/${X}/${x}`, (p) => E(p, 'Sales'), {}]),
  ['edit', 'DELETE', `/api/certificates/${X}/lines/${X}`, (p) => E(p, 'Sales')],
  ['edit', 'POST', `/api/certificates/${X}/decide`, (p) => E(p, 'Approve'), { lines: [{ lineId: X, approve: true }] }],
  ['edit', 'POST', `/api/certificates/${X}/progress`, (p) => E(p, 'Sales'), { contractItemId: X, cumulative: 10 }],
  ['export', 'GET', `/api/certificates/${cert.id}/export`, (p) => projRead(p) && E(p, 'Export')],
  ['edit', 'POST', `/api/certificates/${X}/invoice`, (p) => E(p, 'Costs'), {}],
  // «سجل التوقف» (DowntimeAccess) and «مركز تكلفة المشروع» (Costs)
  ['view', 'GET', '/api/downtime', dtRead], ['view', 'GET', `/api/downtime/${downtime.id}`, dtRead],
  ['edit', 'POST', '/api/downtime', dtEdit, { contractId: X, start: new Date().toISOString(), subject: 'Team', subjectName: 'اختبار', reason: 'Weather', estimatedCost: 0 }],
  ['edit', 'PUT', `/api/downtime/${X}`, dtEdit, { contractId: X, start: new Date().toISOString(), subject: 'Team', subjectName: 'اختبار', reason: 'Weather', estimatedCost: 0 }],
  ['edit', 'POST', `/api/downtime/${X}/files`, dtEdit, 'CO-FILE', 'attach to a stop (random id → 404)'],
  ['view', 'GET', `/api/downtime/${downtime.id}/files/${X}`, dtRead],
  ['view', 'GET', '/api/downtime/report', dtRead], ['export', 'GET', '/api/downtime/report?format=xlsx', (p) => dtRead(p) && E(p, 'Export')],
  ['view', 'GET', '/api/projects/cost-centers', (p) => V(p, 'Costs')], ['view', 'GET', `/api/projects/${contract.id}/cost-center`, (p) => V(p, 'Costs')],
  ['export', 'GET', `/api/projects/${contract.id}/cost-center?format=xlsx`, (p) => V(p, 'Costs') && E(p, 'Export')],
  // «البوابة»: /api/portal/carrier/* for the carrier account only, sites / deliveries / site costs / certificates for the contractor only
  ['view', 'GET', '/api/portal/me', (p, m) => isCarrier(m) || isContractor(m) || isConsultant(m)],
  ['view', 'GET', '/api/portal/carrier/orders', (p, m) => isCarrier(m)],
  ['edit', 'POST', `/api/portal/carrier/orders/${X}/respond`, (p, m) => isCarrier(m), { accept: true }, 'only orders given to its carrier (random id → 404)'],
  ['view', 'GET', '/api/portal/carrier/trips', (p, m) => isCarrier(m)], ['export', 'GET', '/api/portal/carrier/trips?format=xlsx', (p, m) => isCarrier(m)],
  ['view', 'GET', '/api/portal/carrier/bills', (p, m) => isCarrier(m)],
  ['view', 'GET', `/api/portal/carrier/bills/${bill.id}/pdf`, (p, m) => isCarrier(m), undefined, '«PDF رسمي» of its own carrier bill (another carrier\'s → 404)'],
  ['view', 'GET', '/api/portal/carrier/handovers', (p, m) => isCarrier(m)],
  ['edit', 'POST', `/api/portal/carrier/handovers/${X}/ack`, (p, m) => isCarrier(m), { confirmed: true }, 'only hand-overs to its own stage (random id → 404)'],
  ['view', 'GET', '/api/portal/deliveries/codes', (p, m) => isContractor(m)],
  ['view', 'GET', `/api/portal/deliveries/${tripOther.id}/signature`, (p, m) => isContractor(m), undefined, 'only deliveries to its sites with a signature (else 404)'],
  ['view', 'GET', '/api/portal/sites', (p, m) => isContractor(m)],
  ['view', 'GET', `/api/portal/sites/${portalSite.id}/consumption`, (p, m) => isContractor(m)],
  ['view', 'GET', '/api/portal/deliveries', (p, m) => isContractor(m)],
  ['view', 'GET', '/api/portal/site-costs', (p, m) => isContractor(m)], ['export', 'GET', '/api/portal/site-costs?format=xlsx', (p, m) => isContractor(m)],
  ['view', 'GET', `/api/portal/invoices/${invoice.id}/pdf`, (p, m) => isContractor(m), undefined, '«PDF رسمي» of an issued invoice of its sites only (a draft or another customer\'s → 404)'],
  ['view', 'GET', '/api/portal/quotes', (p, m) => isContractor(m)],
  ['view', 'GET', `/api/portal/quotes/${quote.id}/pdf`, (p, m) => isContractor(m), undefined, '«PDF رسمي» of a quote offered to its sites only (a draft → 404)'],
  ['view', 'GET', '/api/portal/certificates', (p, m) => isContractor(m)],
  ['view', 'GET', `/api/portal/certificates/${cert.id}/pdf`, (p, m) => isContractor(m), undefined, '«PDF رسمي»: only its own certificates sent for review (404)'],
  ['view', 'GET', `/api/portal/certificates/${cert.id}`, (p, m) => isContractor(m), undefined, 'a certificate not sent for review is not the contractor\'s (404)'],
  ['export', 'GET', `/api/portal/certificates/${cert.id}/export`, (p, m) => isContractor(m), undefined, 'only its own certificates sent for review (404)'],
  // «بوابة الاستشاري»: certificates and change orders of the consultant's contracts only
  ['view', 'GET', '/api/portal/consultant/certificates', (p, m) => isConsultant(m)],
  ['view', 'GET', `/api/portal/consultant/certificates/${cert.id}`, (p, m) => isConsultant(m), undefined, 'a certificate not sent for review is not shown (404)'],
  ['edit', 'POST', `/api/portal/consultant/certificates/${X}/decide`, (p, m) => isConsultant(m), { lines: [{ lineId: X, approve: true }] }],
  ['export', 'GET', `/api/portal/consultant/certificates/${cert.id}/export`, (p, m) => isConsultant(m), undefined, '404 until sent for review'],
  ['view', 'GET', `/api/portal/consultant/certificates/${cert.id}/pdf`, (p, m) => isConsultant(m), undefined, '«PDF رسمي»: certificates of its contracts sent for review (404 until then)'],
  ['view', 'GET', '/api/portal/consultant/change-orders', (p, m) => isConsultant(m)],
  ['view', 'GET', `/api/portal/consultant/change-orders/${co.id}`, (p, m) => isConsultant(m)],
  ['edit', 'POST', `/api/portal/consultant/change-orders/${X}/approve`, (p, m) => isConsultant(m), {}], ['edit', 'POST', `/api/portal/consultant/change-orders/${X}/reject`, (p, m) => isConsultant(m), { note: 'اختبار' }],
  ['view', 'GET', `/api/portal/consultant/change-orders/${co.id}/files/${X}`, (p, m) => isConsultant(m)],
  // «نواقص المواقع» (docs/LOGISTICS.md): module toggles, site codes, order import (Ops), returnables and the equipment register (Sites)
  ['view', 'GET', '/api/settings/modules', office],
  ['edit', 'PUT', '/api/settings/modules', (p) => E(p, 'Users'), { modules: {}, reason: 'اختبار المصفوفة' }, 'no module in the body: nothing changes'],
  ['edit', 'PUT', `/api/master/customers/${X}/code`, (p) => E(p, 'Master'), { code: 'MX' }],
  ['view', 'GET', '/api/order-imports', (p) => V(p, 'Ops')], ['view', 'GET', '/api/order-imports/template', (p) => V(p, 'Ops')],
  ['view', 'GET', `/api/order-imports/${impA.id}`, (p) => V(p, 'Ops')],
  ['edit', 'POST', '/api/order-imports', (p) => E(p, 'Ops'), 'IMPORT-XLSX', 'a file with the header only (allowed → 400, nothing created)'],
  ['edit', 'PUT', `/api/order-imports/${X}/rows`, (p) => E(p, 'Ops'), { rows: [] }], ['edit', 'POST', `/api/order-imports/${X}/confirm`, (p) => E(p, 'Ops'), {}],
  ['view', 'GET', '/api/returnables', (p) => V(p, 'Sites')], ['view', 'GET', `/api/returnables/sites/${site.id}`, (p) => V(p, 'Sites')],
  ['view', 'GET', `/api/returnables/batches/${rtA.id}`, (p) => V(p, 'Sites')], ['view', 'GET', `/api/returnables/scan?code=${rtA.code}`, (p) => V(p, 'Sites')],
  ['edit', 'POST', '/api/returnables/batches', (p) => E(p, 'Sites'), { customerId: X, kind: 'Pallet', qty: 1 }],
  ['edit', 'POST', `/api/returnables/batches/${X}/movements`, (p) => E(p, 'Sites'), { type: 'Returned', qty: 1 }],
  ['edit', 'POST', `/api/returnables/batches/${X}/charge`, (p) => E(p, 'Ops'), {}, 'the return charge is a trip charge (Ops:Edit)'],
  ['view', 'GET', '/api/equipment', (p) => V(p, 'Sites')], ['view', 'GET', `/api/equipment/${eqA.id}`, (p) => V(p, 'Sites')],
  ['view', 'GET', `/api/equipment/scan?code=${eqA.code}`, (p) => V(p, 'Sites')], ['view', 'GET', '/api/equipment/transfers', (p) => V(p, 'Sites')],
  ['edit', 'POST', '/api/equipment', (p) => E(p, 'Sites'), { code: `MP-${tag}`, name: `مسبار ${tag}`, type: 'مولد', customerId: X, meterType: 'Hours' }, 'unknown site → nothing created'],
  ['edit', 'PUT', `/api/equipment/${X}`, (p) => E(p, 'Sites'), { code: 'MP', name: 'مسبار', type: 'مولد', meterType: 'Hours' }],
  ['edit', 'POST', `/api/equipment/${X}/transfer`, (p) => E(p, 'Sites'), { toCustomerId: X }],
  ['edit', 'POST', `/api/equipment/transfers/${X}/return`, (p) => E(p, 'Sites'), {}],
  ['view', 'GET', '/api/portal/returnables', (p, m) => isContractor(m)],
  // «المحاسبة والمالية» (docs/ACCOUNTING.md): read = Accounting:View; create / edit = Accounting:Edit; review / approve / post / pay / close = their own sections.
  // write probes use random ids (allowed → 404) or bodies a rule refuses after the permission check (allowed → 400)
  ['view', 'GET', '/api/accounting/status', (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/setup', (p) => E(p, 'AcctClose'), { postingFrom: today }, 'already set up → 400'],
  ['edit', 'PUT', '/api/accounting/settings', (p) => E(p, 'AcctClose'), { autoPost: true, separateDuties: true, postingFrom: null }, 'the current settings sent back unchanged'],
  ['view', 'GET', '/api/accounting/accounts', (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/accounts', (p) => E(p, 'Accounting'), { code: '1101', name: 'رمز مكرر', type: 'Asset', parentId: null }, 'duplicate code → 400/409'],
  ['edit', 'PUT', `/api/accounting/accounts/${X}`, (p) => E(p, 'Accounting'), { code: '9X', name: 'مسبار', type: 'Asset', parentId: null }],
  ['view', 'GET', '/api/accounting/periods', (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/periods/years', (p) => E(p, 'AcctClose'), { start: today.slice(0, 4) + '-01-01' }, 'overlaps the open year → 400'],
  ['edit', 'POST', `/api/accounting/periods/${X}/status`, (p) => E(p, 'AcctClose'), { status: 'Closed' }],
  ['edit', 'POST', `/api/accounting/periods/years/${X}/close`, (p) => E(p, 'AcctClose'), {}],
  ['view', 'GET', '/api/accounting/journal', (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/journal/${X}`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/journal', (p) => E(p, 'Accounting'), { date: today, memo: 'مسبار المصفوفة', lines: [{ accountId: X, debit: 1, credit: 0 }, { accountId: X, debit: 0, credit: 1 }] }, 'unknown account → 400'],
  ['edit', 'PUT', `/api/accounting/journal/${X}`, (p) => E(p, 'Accounting'), { date: today, memo: 'مسبار المصفوفة', lines: [{ accountId: X, debit: 1, credit: 0 }, { accountId: X, debit: 0, credit: 1 }] }],
  ['edit', 'POST', `/api/accounting/journal/${X}/submit`, (p) => E(p, 'Accounting'), { note: 'x' }],
  ['edit', 'POST', `/api/accounting/journal/${X}/review`, (p) => E(p, 'AcctReview'), { note: 'x' }],
  ['edit', 'POST', `/api/accounting/journal/${X}/approve`, (p) => E(p, 'AcctApprove'), { note: 'x' }],
  ['edit', 'POST', `/api/accounting/journal/${X}/post`, (p) => E(p, 'AcctPost'), { note: 'x' }],
  ['edit', 'POST', `/api/accounting/journal/${X}/return`, (p) => E(p, 'AcctReview') || E(p, 'AcctApprove'), { note: 'x' }],
  ['edit', 'POST', `/api/accounting/journal/${X}/reverse`, (p) => E(p, 'AcctPost'), { reason: 'مسبار المصفوفة' }],
  ['view', 'GET', '/api/accounting/mappings', (p) => V(p, 'Accounting')],
  ['edit', 'PUT', '/api/accounting/mappings', (p) => E(p, 'AcctClose'), { map: {} }, 'nothing in the body: nothing changes'],
  ['view', 'GET', '/api/accounting/posting/pending', (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/posting/preview?type=invoice&id=${X}`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/posting/post', (p) => E(p, 'AcctPost'), { items: [{ type: 'invoice', id: X }] }],
  ['edit', 'POST', `/api/accounting/posting/costs/${X}/approve`, (p) => E(p, 'AcctApprove'), {}],
  ['view', 'GET', '/api/accounting/posting/costs', (p) => V(p, 'Accounting')],
  ['view', 'GET', '/api/accounting/opening/template', (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/opening/preview', (p) => E(p, 'Accounting'), 'OPENING-XLSX', 'a file with the header only: errors listed'],
  ['edit', 'POST', '/api/accounting/opening/post', (p) => E(p, 'AcctPost'), 'OPENING-XLSX', 'a file with the header only → 400'],
  ['view', 'GET', `/api/accounting/reports/ledger?accountId=${acctAccounts.find(a => a.code === '1101').id}`, (p) => V(p, 'Accounting')],
  ['view', 'GET', `/api/accounting/reports/trial-balance?from=${today}&to=${today}`, (p) => V(p, 'Accounting')],
  ['export', 'GET', `/api/accounting/reports/trial-balance?from=${today}&to=${today}&format=xlsx`, (p) => V(p, 'Accounting') && E(p, 'Export')],
  ['view', 'GET', '/api/accounting/reports/income-statement', (p) => V(p, 'Accounting')], ['view', 'GET', '/api/accounting/reports/balance-sheet', (p) => V(p, 'Accounting')],
  ['view', 'GET', '/api/accounting/reports/cash-flow', (p) => V(p, 'Accounting')], ['view', 'GET', '/api/accounting/reports/profitability?by=trip', (p) => V(p, 'Accounting')],
  ['view', 'GET', `/api/accounting/trips/${tripOther.id}/finance`, (p) => V(p, 'Accounting') || V(p, 'Costs')],
  ['view', 'GET', '/api/accounting/notes', (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/notes/${X}`, (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/notes/${X}/pdf`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/notes', (p) => E(p, 'Accounting'), { kind: 'Credit', invoiceId: X, reason: 'مسبار المصفوفة', subtotal: 1 }],
  ['edit', 'PUT', `/api/accounting/notes/${X}`, (p) => E(p, 'Accounting'), { kind: 'Credit', invoiceId: X, reason: 'مسبار المصفوفة', subtotal: 1 }],
  ['edit', 'POST', `/api/accounting/notes/${X}/issue`, (p) => E(p, 'AcctApprove'), {}],
  ['edit', 'POST', `/api/accounting/notes/${X}/einvoice`, (p) => E(p, 'EInvoicing'), {}],
  ['view', 'GET', '/api/accounting/vouchers', (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/vouchers/${X}`, (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/vouchers/${X}/pdf`, (p) => V(p, 'Accounting')],
  ['view', 'GET', `/api/accounting/vouchers/open-docs?partyKind=Customer&partyId=${X}`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/vouchers/receipts', (p) => E(p, 'AcctPay'), { kind: 'Receipt', bankAccountId: X, partyKind: 'Customer', partyId: X, amount: 1 }],
  ['edit', 'POST', '/api/accounting/vouchers/payments', (p) => E(p, 'Accounting') || E(p, 'AcctPay'), { kind: 'Payment', bankAccountId: X, partyKind: 'Carrier', partyId: X, amount: 1 }],
  ['edit', 'POST', '/api/accounting/vouchers/transfers', (p) => E(p, 'AcctPay'), { kind: 'Transfer', bankAccountId: X, toBankAccountId: X, partyKind: 'Other', amount: 1 }],
  ['edit', 'POST', `/api/accounting/vouchers/${X}/approve`, (p) => E(p, 'AcctApprove'), {}], ['edit', 'POST', `/api/accounting/vouchers/${X}/pay`, (p) => E(p, 'AcctPay'), {}],
  ['edit', 'POST', `/api/accounting/vouchers/${X}/cancel`, (p) => E(p, 'AcctApprove') || E(p, 'AcctPay'), { note: 'مسبار' }],
  ['edit', 'POST', `/api/accounting/vouchers/${X}/allocate`, (p) => E(p, 'AcctPay'), { allocations: [{ docType: 'invoice', docId: X, amount: 1 }] }],
  ['view', 'GET', '/api/accounting/parties?kind=Customer', (p) => V(p, 'Accounting')],
  ['view', 'GET', `/api/accounting/parties/statement?kind=Customer&id=${site.id}`, (p) => V(p, 'Accounting')],
  ['export', 'GET', `/api/accounting/parties/statement?kind=Customer&id=${site.id}&format=xlsx`, (p) => V(p, 'Accounting') && E(p, 'Export')],
  ['edit', 'POST', `/api/accounting/parties/statement/send?kind=Customer&id=${site.id}`, (p) => E(p, 'Accounting'), { to: 'finance@example.com' }, 'no mail provider → 400'],
  ['view', 'GET', '/api/accounting/parties/reconcile', (p) => V(p, 'Accounting')],
  ['view', 'GET', '/api/accounting/credit', (p) => V(p, 'Accounting')],
  ['edit', 'PUT', `/api/accounting/credit/${X}`, (p) => E(p, 'AcctApprove'), { creditLimit: 1, block: false }],
  ['view', 'GET', `/api/accounting/credit/${site.id}/check?amount=1`, (p) => V(p, 'Accounting') || V(p, 'Sales') || V(p, 'Costs')],
  ['view', 'GET', '/api/accounting/payroll-events', (p) => V(p, 'Accounting')], ['edit', 'POST', '/api/accounting/payroll-events/post-pending', (p) => E(p, 'AcctPost'), {}],
  ['view', 'GET', '/api/accounting/trade-events', (p) => V(p, 'Accounting')], ['edit', 'POST', '/api/accounting/trade-events/post-pending', (p) => E(p, 'AcctPost'), {}],
  ['view', 'GET', '/api/accounting/inventory-events', (p) => V(p, 'Accounting')], ['edit', 'POST', '/api/accounting/inventory-events/post-pending', (p) => E(p, 'AcctPost'), {}],
  ['view', 'GET', '/api/accounting/banks', (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/banks', (p) => E(p, 'AcctClose'), { name: 'مسبار المصفوفة', kind: 'Bank', accountId: X }, 'unknown account → 400'],
  ['edit', 'PUT', `/api/accounting/banks/${X}`, (p) => E(p, 'AcctClose'), { name: 'مسبار المصفوفة', kind: 'Bank', accountId: X }],
  ['edit', 'POST', `/api/accounting/reconciliation/${X}/preview`, (p) => E(p, 'Accounting'), 'STATEMENT-CSV'], ['edit', 'POST', `/api/accounting/reconciliation/${X}/import`, (p) => E(p, 'Accounting'), 'STATEMENT-CSV'],
  ['edit', 'POST', `/api/accounting/reconciliation/${X}/auto-match`, (p) => E(p, 'Accounting'), {}],
  ['view', 'GET', `/api/accounting/reconciliation/${X}`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', `/api/accounting/reconciliation/lines/${X}/match`, (p) => E(p, 'Accounting'), { journalLineIds: [X] }],
  ['edit', 'POST', `/api/accounting/reconciliation/lines/${X}/unmatch`, (p) => E(p, 'Accounting'), {}],
  ['edit', 'POST', `/api/accounting/reconciliation/lines/${X}/book`, (p) => E(p, 'AcctPost'), { accountId: X, memo: 'مسبار المصفوفة' }],
  ['edit', 'POST', `/api/accounting/reconciliation/${X}/lock`, (p) => E(p, 'AcctPost'), { to: today }],
  ['view', 'GET', `/api/accounting/vat/report?from=${today}&to=${today}`, (p) => V(p, 'Accounting')],
  ['export', 'GET', `/api/accounting/vat/report?from=${today}&to=${today}&format=xlsx`, (p) => V(p, 'Accounting') && E(p, 'Export')],
  ['view', 'GET', `/api/accounting/vat/lines?from=${today}&to=${today}&box=1`, (p) => V(p, 'Accounting')],
  ['view', 'GET', '/api/accounting/vat/returns', (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/vat/returns/${X}`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/vat/returns', (p) => E(p, 'Accounting'), { from: today, to: day(-5) }, 'end before start → 400'],
  ['edit', 'POST', `/api/accounting/vat/returns/${X}/approve`, (p) => E(p, 'AcctApprove'), {}],
  ['edit', 'POST', `/api/accounting/vat/returns/${X}/file`, (p) => E(p, 'AcctApprove'), { filingRef: 'MX-0001' }],
  ['view', 'GET', '/api/accounting/budgets', (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/budgets', (p) => E(p, 'Accounting'), { name: 'مسبار المصفوفة', yearId: X, alertPct: 0.9, lines: [] }, 'unknown year → 404'],
  ['edit', 'PUT', `/api/accounting/budgets/${X}`, (p) => E(p, 'Accounting'), { name: 'مسبار المصفوفة', yearId: X, alertPct: 0.9, lines: [] }],
  ['view', 'GET', `/api/accounting/budgets/${X}/report`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/overhead/preview', (p) => V(p, 'Accounting'), { from: today, to: today, basis: 'revenue' }],
  ['edit', 'POST', '/api/accounting/overhead/post', (p) => E(p, 'AcctPost'), { from: today, to: today, basis: 'revenue' }, 'nothing to distribute → 400'],
  ['view', 'GET', '/api/accounting/currencies', (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/currencies', (p) => E(p, 'AcctClose'), { code: 'SAR', name: 'ريال', rate: 1, from: today }, 'the base currency → 400'],
  ['view', 'GET', `/api/accounting/currencies/revaluation?date=${today}`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/currencies/revaluation', (p) => E(p, 'AcctPost'), { date: today }, 'no foreign-currency balance → 400'],
  ['view', 'GET', '/api/accounting/assets', (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/assets/${X}`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/assets', (p) => E(p, 'Accounting'), { code: `MX-${tag}`, name: 'مسبار المصفوفة', category: 'Truck', cost: 1, salvage: 1, lifeMonths: 12, inService: today }, 'salvage = cost → 400'],
  ['view', 'GET', `/api/accounting/assets/depreciation?month=${today}`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/assets/depreciation', (p) => E(p, 'AcctPost'), { month: '2001-01-01' }, 'nothing due → 400'],
  ['edit', 'POST', `/api/accounting/assets/${X}/maintenance`, (p) => E(p, 'Accounting'), { amount: 1, note: 'مسبار المصفوفة' }],
  ['edit', 'POST', `/api/accounting/assets/${X}/dispose`, (p) => E(p, 'AcctPost'), { proceeds: 0 }],
  ['view', 'GET', '/api/accounting/cheques', (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/cheques/${X}`, (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/cheques/${X}/pdf`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/cheques/received', (p) => E(p, 'AcctPay'), { chequeNo: 'MX1', partyKind: 'Customer', partyId: X, amount: 1, dueDate: today }],
  ['edit', 'POST', '/api/accounting/cheques/issued', (p) => E(p, 'AcctPay'), { chequeNo: 'MX2', partyKind: 'Carrier', partyId: X, amount: 1, dueDate: today, bankAccountId: X }],
  ...['deposit', 'collect', 'bounce', 'clear', 'cancel'].map(x => ['edit', 'POST', `/api/accounting/cheques/${X}/${x}`, (p) => E(p, 'AcctPay'), { reason: 'مسبار المصفوفة' }]),
  ['view', 'GET', '/api/accounting/facilities', (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/facilities', (p) => E(p, 'AcctClose'), { name: 'مسبار المصفوفة', kind: 'Bogus', limit: 1 }, 'unknown kind → 400'],
  ['edit', 'PUT', `/api/accounting/facilities/${X}`, (p) => E(p, 'AcctClose'), { name: 'مسبار المصفوفة', kind: 'Overdraft', limit: 1 }],
  ['view', 'GET', '/api/accounting/cash-custody', (p) => V(p, 'Accounting')], ['view', 'GET', `/api/accounting/cash-custody/${X}`, (p) => V(p, 'Accounting')],
  ['edit', 'POST', '/api/accounting/cash-custody', (p) => E(p, 'AcctPay'), { holderKind: 'Other', holderName: 'مسبار', bankAccountId: X, amount: 1, purpose: 'مسبار المصفوفة' }],
  ['edit', 'POST', `/api/accounting/cash-custody/${X}/settlements`, (p) => E(p, 'Accounting'), { lines: [], returned: 0 }],
  ['edit', 'POST', `/api/accounting/cash-custody/settlements/${X}/approve`, (p) => E(p, 'AcctApprove'), {}],
  // «المشتريات والمستودعات» + «ورشة الصيانة» (docs/PURCHASING.md): sections PurchaseRequest / PurchaseApprove / Purchasing / Receiving / Warehouses / StockApprove / Maintenance
  ...purRows(),
  // users and security log
  ['view', 'GET', '/api/users', (p) => V(p, 'Users')], ['view', 'GET', '/api/security/events', (p) => V(p, 'Users')],
  ['edit', 'POST', '/api/users', (p) => E(p, 'Users'), { username: 'matrix.probe', displayName: 'xx', password: 'short', role: 'Viewer' }],
  ...['disable', 'enable', 'revoke-sessions', 'reset-mfa'].map(x => ['edit', 'POST', `/api/users/${X}/${x}`, (p) => E(p, 'Users'), {}]),
  ['edit', 'POST', `/api/users/${X}/password`, (p) => E(p, 'Users'), { newPassword: 'short' }],
  ['edit', 'PUT', `/api/users/${X}/permissions`, (p) => E(p, 'Users'), { username: 'xxx', displayName: 'xx', role: 'Viewer' }],
  // «الموارد البشرية والرواتب» (docs/HR.md): Hr View/Edit; salaries need Payroll; review / approve / pay are separate sections
  ...hrRows(),
  // «التجارة واللوجستيات» (docs/TRADE.md): each module's section View reads, Edit writes; activating / accepting / approving / issuing also need Approve:Edit
  ...(() => {
    const anyT = (p) => ['Crm', 'Customs', 'Shipping', 'Yards'].some(s => V(p, s)), anyB = (p) => ['Customs', 'Shipping', 'Yards'].some(s => V(p, s)), anyBE = (p) => ['Customs', 'Shipping', 'Yards'].some(s => E(p, s));
    const v = (s) => (p) => V(p, s), e = (s) => (p) => E(p, s), ap = (s) => (p) => E(p, s) && E(p, 'Approve'), x = (s) => (p) => V(p, s) && E(p, 'Export');
    const lk = { kind: 'trade.port', name: `مسبار ${tag}`, vatable: false, seq: 0, isActive: true };   // no «النوع» → 400 for an editor
    return [
      ['view', 'GET', '/api/trade/customers', anyT], ['view', 'GET', '/api/trade/users', anyT], ['view', 'GET', '/api/trade/lookups', anyT],
      ['view', 'GET', '/api/trade/lookups?module=customs', v('Customs')], ['export', 'GET', '/api/trade/lookups?module=shipping&format=xlsx', x('Shipping')],
      ['edit', 'POST', '/api/trade/lookups', (p) => E(p, 'Customs') || E(p, 'Shipping'), lk, 'a port without its type → 400'],
      ['edit', 'PUT', `/api/trade/lookups/${X}`, (p) => E(p, 'Customs') || E(p, 'Shipping'), lk],
      ['view', 'GET', '/api/trade/openings?module=customs', v('Customs')],
      ['edit', 'POST', '/api/trade/openings', e('Yards'), { module: 'yards', partyType: 'customer', partyId: X, amount: 1, asOf: today }],
      ['view', 'GET', '/api/trade/invoices', anyB], ['export', 'GET', '/api/trade/invoices?module=customs&format=xlsx', x('Customs')],
      ['view', 'GET', `/api/trade/invoices/${X}`, anyB], ['view', 'GET', `/api/trade/invoices/${X}/pdf`, anyB],
      ['view', 'GET', `/api/trade/invoices/${X}/einvoice`, anyB], ['edit', 'POST', `/api/trade/invoices/${X}/einvoice`, (p) => E(p, 'EInvoicing')],
      ['edit', 'POST', `/api/trade/invoices/${X}/issue`, anyBE], ['edit', 'POST', `/api/trade/invoices/${X}/cancel`, anyBE, { reason: 'اختبار المصفوفة' }],
      ['edit', 'POST', `/api/trade/invoices/${X}/receipts`, anyBE, { amount: 1, clientId: X }],
      ['view', 'GET', `/api/trade/statement?customerId=${site.id}`, anyB], ['view', 'GET', `/api/trade/statement?customerId=${site.id}&module=yards`, v('Yards')],
      ['view', 'GET', '/api/trade/balances?module=customs', v('Customs')], ['export', 'GET', '/api/trade/balances?module=yards&format=xlsx', x('Yards')],
      ['view', 'GET', '/api/trade/events?module=shipping', v('Shipping')],
      ['edit', 'POST', '/api/trade/files', e('Customs'), 'TRADE-FILE', 'random clearance → 404'], ['view', 'GET', `/api/trade/files/${X}`, anyT],
      // CRM
      ['view', 'GET', '/api/crm/settings', v('Crm')], ['edit', 'PUT', '/api/crm/settings', e('Crm'), { slaHours: null, probabilities: null }, 'nothing sent → nothing changes'],
      ['view', 'GET', '/api/crm/customers', v('Crm')], ['export', 'GET', '/api/crm/customers?format=xlsx', x('Crm')], ['view', 'GET', `/api/crm/customers/${X}`, v('Crm')],
      ['edit', 'PUT', `/api/crm/customers/${X}/profile`, e('Crm'), {}],
      ['edit', 'POST', '/api/crm/contacts', e('Crm'), { customerId: X, name: 'مسبار', isPrimary: false }], ['edit', 'PUT', `/api/crm/contacts/${X}`, e('Crm'), { name: 'مسبار', isPrimary: false }],
      ['view', 'GET', '/api/crm/leads', v('Crm')], ['export', 'GET', '/api/crm/leads?format=xlsx', x('Crm')], ['view', 'GET', `/api/crm/leads/${X}`, v('Crm')],
      ['edit', 'POST', '/api/crm/leads', e('Crm'), { company: 'مسبار المصفوفة', campaignId: X }, 'unknown campaign → 404'], ['edit', 'PUT', `/api/crm/leads/${X}`, e('Crm'), { company: 'مسبار' }],
      ['edit', 'POST', `/api/crm/leads/${X}/qualify`, e('Crm'), {}], ['edit', 'POST', `/api/crm/leads/${X}/disqualify`, e('Crm'), { note: 'اختبار' }],
      ['edit', 'POST', `/api/crm/leads/${X}/convert`, e('Crm'), { opportunityTitle: 'مسبار', value: 1 }],
      ['view', 'GET', '/api/crm/opportunities', v('Crm')], ['view', 'GET', `/api/crm/opportunities/${X}`, v('Crm')],
      ['edit', 'POST', '/api/crm/opportunities', e('Crm'), { title: 'مسبار', customerId: X, value: 1 }, 'unknown customer → 404'],
      ['edit', 'PUT', `/api/crm/opportunities/${X}`, e('Crm'), { title: 'مسبار', value: 1 }], ['edit', 'POST', `/api/crm/opportunities/${X}/stage`, e('Crm'), { stage: 'Proposal' }],
      ['view', 'GET', '/api/crm/activities', v('Crm')], ['edit', 'POST', '/api/crm/activities', e('Crm'), { type: 'Call', subject: 'مسبار', customerId: X }],
      ['edit', 'PUT', `/api/crm/activities/${X}`, e('Crm'), { type: 'Call', subject: 'مسبار' }], ['edit', 'POST', `/api/crm/activities/${X}/done`, e('Crm'), {}],
      ['view', 'GET', '/api/crm/tickets', v('Crm')], ['view', 'GET', `/api/crm/tickets/${X}`, v('Crm')],
      ['edit', 'POST', '/api/crm/tickets', e('Crm'), { customerId: X, subject: 'مسبار', priority: 'Low' }], ['edit', 'PUT', `/api/crm/tickets/${X}`, e('Crm'), { customerId: X, subject: 'مسبار', priority: 'Low' }],
      ['edit', 'POST', `/api/crm/tickets/${X}/status`, e('Crm'), { status: 'InProgress' }],
      ['view', 'GET', '/api/crm/campaigns', v('Crm')], ['edit', 'POST', '/api/crm/campaigns', e('Crm'), { name: 'مسبار المصفوفة', start: today, end: day(-1), status: 'Planned' }, 'ends before it starts → 400'],
      ['edit', 'PUT', `/api/crm/campaigns/${X}`, e('Crm'), { name: 'مسبار', start: today, status: 'Planned' }],
      ['view', 'GET', '/api/crm/reports?name=pipeline', v('Crm')], ['export', 'GET', '/api/crm/reports?name=sla&format=xlsx', x('Crm')],
      // customs clearance
      ['view', 'GET', '/api/customs/agreements', v('Customs')], ['view', 'GET', `/api/customs/agreements/${X}`, v('Customs')],
      ['edit', 'POST', '/api/customs/agreements', e('Customs'), { kind: 'Quote', customerId: X, title: 'مسبار', from: today, paymentDays: 0, lines: [{ name: 'x', basis: 'PerTxn', rate: 1 }] }, 'unknown customer → 404'],
      ['edit', 'PUT', `/api/customs/agreements/${X}`, e('Customs'), { kind: 'Quote', customerId: X, title: 'مسبار', from: today, paymentDays: 0, lines: [{ name: 'x', basis: 'PerTxn', rate: 1 }] }],
      ['edit', 'POST', `/api/customs/agreements/${X}/status`, e('Customs'), { status: 'Sent' }],
      ['view', 'GET', '/api/customs/txns', v('Customs')], ['export', 'GET', '/api/customs/txns?format=xlsx', x('Customs')], ['view', 'GET', `/api/customs/txns/${X}`, v('Customs')],
      ['edit', 'POST', '/api/customs/txns', e('Customs'), { customerId: X, direction: 'Import', mode: 'Sea', docType: 'BL', docNo: 'MX', packages: 0 }, 'unknown customer → 404'],
      ['edit', 'PUT', `/api/customs/txns/${X}`, e('Customs'), { customerId: X, direction: 'Import', mode: 'Sea', docType: 'BL', docNo: 'MX', packages: 0 }],
      ['edit', 'POST', `/api/customs/txns/${X}/stage`, e('Customs'), { stage: 'Inspection' }], ['edit', 'POST', `/api/customs/txns/${X}/documents`, e('Customs'), { type: 'Other', original: false }],
      ['edit', 'POST', `/api/customs/txns/${X}/charges`, e('Customs'), { side: 'Revenue', name: 'مسبار', qty: 1, rate: 1 }], ['edit', 'POST', `/api/customs/txns/${X}/charges/from-agreement`, e('Customs')],
      ['edit', 'POST', `/api/customs/txns/${X}/charges/${X}/void`, e('Customs'), { reason: 'اختبار المصفوفة' }], ['edit', 'POST', `/api/customs/txns/${X}/links`, e('Customs'), { tripIds: [] }],
      ['edit', 'POST', `/api/customs/txns/${X}/fasah`, e('Customs')], ['edit', 'POST', '/api/customs/invoices', e('Customs'), { txnIds: [X] }],
      ['view', 'GET', '/api/customs/payment-requests', v('Customs')],
      ['edit', 'POST', '/api/customs/payment-requests', e('Customs'), { txnId: X, payee: 'مسبار', lines: [{ name: 'x', amount: 1 }] }],
      ['edit', 'POST', `/api/customs/payment-requests/${X}/decide`, ap('Customs'), { approve: false }], ['edit', 'POST', `/api/customs/payment-requests/${X}/pay`, e('Customs'), { ref: 'MX-1' }],
      ['view', 'GET', '/api/customs/reports?name=profit', v('Customs')], ['export', 'GET', '/api/customs/reports?name=outstanding&format=xlsx', x('Customs')],
      // international shipping
      ['view', 'GET', '/api/shipping/shipments', v('Shipping')], ['export', 'GET', '/api/shipping/shipments?format=xlsx', x('Shipping')], ['view', 'GET', `/api/shipping/shipments/${X}`, v('Shipping')],
      ['edit', 'POST', '/api/shipping/shipments', e('Shipping'), { mode: 'Air', direction: 'Import', customerId: X }, 'unknown customer → 404'],
      ['edit', 'PUT', `/api/shipping/shipments/${X}`, e('Shipping'), { mode: 'Air', direction: 'Import', customerId: X }],
      ['edit', 'POST', `/api/shipping/shipments/${X}/milestones`, e('Shipping'), { code: 'Departed' }], ['edit', 'POST', `/api/shipping/shipments/${X}/charges`, e('Shipping'), { side: 'Revenue', name: 'مسبار', qty: 1, rate: 1 }],
      ['edit', 'POST', `/api/shipping/shipments/${X}/charges/${X}/void`, e('Shipping'), { reason: 'اختبار المصفوفة' }], ['edit', 'POST', `/api/shipping/shipments/${X}/links`, e('Shipping'), { tripIds: [] }],
      ['edit', 'POST', `/api/shipping/shipments/${X}/status`, e('Shipping'), { status: 'Closed' }], ['edit', 'POST', `/api/shipping/shipments/${X}/invoice`, e('Shipping'), {}],
      ['view', 'GET', '/api/shipping/reports?name=lane', v('Shipping')],
      // storage yards
      ['view', 'GET', '/api/yards/yards', v('Yards')], ['edit', 'POST', '/api/yards/yards', e('Yards'), { code: tYard.code, name: 'مسبار', isActive: true }, 'duplicate code → 400'],
      ['edit', 'PUT', `/api/yards/yards/${X}`, e('Yards'), { code: 'MX', name: 'مسبار', isActive: true }],
      ['edit', 'POST', '/api/yards/zones', e('Yards'), { yardId: X, code: 'Z', name: 'مسبار', kind: 'Open', capacity: 1, isActive: true }],
      ['edit', 'PUT', `/api/yards/zones/${X}`, e('Yards'), { yardId: X, code: 'Z', name: 'مسبار', kind: 'Open', capacity: 1, isActive: true }],
      ['view', 'GET', '/api/yards/contracts', v('Yards')], ['view', 'GET', `/api/yards/contracts/${X}`, v('Yards')],
      ['edit', 'POST', '/api/yards/contracts', e('Yards'), { customerId: X, from: today, paymentDays: 0, rates: [{ unit: 'Pallet', perDay: 1, freeDays: 0, handlingIn: 0, handlingOut: 0 }] }, 'unknown customer → 404'],
      ['edit', 'PUT', `/api/yards/contracts/${X}`, e('Yards'), { customerId: X, from: today, paymentDays: 0, rates: [{ unit: 'Pallet', perDay: 1, freeDays: 0, handlingIn: 0, handlingOut: 0 }] }],
      ['edit', 'POST', `/api/yards/contracts/${X}/status`, e('Yards'), { status: 'Ended' }],
      ['view', 'GET', '/api/yards/items', v('Yards')], ['export', 'GET', '/api/yards/items?format=xlsx', x('Yards')], ['view', 'GET', `/api/yards/items/${X}`, v('Yards')],
      ['edit', 'POST', '/api/yards/gate-in', e('Yards'), { ref: 'MX', unit: 'Pallet', qty: 1, customerId: X, yardId: X, condition: 'Sound', full: false }],
      ['edit', 'POST', `/api/yards/items/${X}/gate-out`, e('Yards'), { condition: 'Sound' }], ['edit', 'POST', `/api/yards/items/${X}/move`, e('Yards'), { zoneId: X }],
      ['view', 'GET', `/api/yards/billing/preview?to=${today}`, v('Yards')], ['edit', 'POST', '/api/yards/billing/run', e('Yards'), { to: today, customerId: X }, 'nothing to bill → 400'],
      ['view', 'GET', '/api/yards/reports?name=occupancy', v('Yards')], ['export', 'GET', '/api/yards/reports?name=dwell&format=xlsx', x('Yards')],
    ];
  })(),
];
// endpoints exercised elsewhere (sign-in, own account changes that would lock the test out, punches): listed so coverage is complete
const ELSEWHERE = {
  'POST /api/auth/login': 'anonymous sign-in (security.mjs)', 'POST /api/auth/mfa': 'anonymous (security.mjs)', 'POST /api/auth/mfa/enroll': 'anonymous (security.mjs)',
  'POST /api/auth/refresh': 'anonymous (security.mjs)', 'POST /api/auth/logout': 'own session (section 5 below)',
  'POST /api/me/sessions/revoke-others': 'own sessions (section 5 below)', 'POST /api/me/password': 'own account (security.mjs)',
  'POST /api/me/mfa/setup': 'own account (security.mjs)', 'POST /api/me/mfa/confirm': 'own account (security.mjs)', 'POST /api/me/mfa/recovery-codes': 'own account (security.mjs)',
  'POST /api/me/mfa/disable': 'own account (security.mjs)', 'POST /api/attendance/check-in': 'own attendance (section 4 below)', 'POST /api/attendance/check-out': 'own attendance (section 4 below)',
  'POST /api/master/drivers': 'Master:Edit (same rule as stations)', 'POST /api/master/customers': 'Master:Edit (same rule as stations)', 'POST /api/master/meters': 'Master:Edit (same rule as stations)',
  'POST /api/master/vehicles': 'Master:Edit (same rule as stations)',
};
const norm = (method, path) => `${method} ${path.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '{id}')}`;
const pattern = (e) => e.replace(/\{[a-zA-Z]+\}/g, '{id}');
const covered = new Set([...M.map(([, m, p]) => norm(m, p)), ...Object.keys(ELSEWHERE)]);
const keyMap = { '/api/hr/employees/{id}/letters/experience': '/api/hr/employees/{id}/letters/{id}', '/api/hr/employees/{id}/letters/salary': '/api/hr/employees/{id}/letters/{id}', '/api/custody/reports/custody': '/api/custody/reports/{id}', '/api/custody/reports/issues': '/api/custody/reports/{id}', '/api/custody/reports/costs': '/api/custody/reports/{id}', '/api/fill-reports/{id}/stages/pre-fill': '/api/fill-reports/{id}/stages/{id}', '/api/contracts/{id}/versions/1/files': '/api/contracts/{id}/versions/{no:int}/files', '/api/trips/{id}/stops/1/equipment': '/api/trips/{id}/stops/{id}/equipment' };
for (const k of [...covered]) { const [m, p] = k.split(' '); if (keyMap[p]) covered.add(`${m} ${keyMap[p]}`); }
const missing = codeEndpoints.map(pattern).filter(e => !covered.has(e));
ok(codeEndpoints.length >= 160 && missing.length === 0, `all ${codeEndpoints.length} endpoints of the controllers are in the matrix` + (missing.length ? ` — missing: ${missing.join(', ')}` : ''));

const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1]), Buffer.alloc(200, 7), Buffer.from([0xFF, 0xD9])]);
// the API limits requests per user per minute: wait and retry on 429 (as call() does) instead of reading it as a refusal
async function send(t, method, path, body) {
  for (let i = 0; ; i++) { const r = await send1(t, method, path, body); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); }
}
async function send1(t, method, path, body) {
  if (body === 'ORDER-DOC') {
    const f = new FormData(); f.append('file', new Blob([Buffer.from('%PDF-1.4\n%%EOF\n')], { type: 'application/pdf' }), 'po.pdf'); f.append('code', 'customer-po');
    return { s: (await fetch(B + path, { method, headers: { authorization: 'Bearer ' + t }, body: f })).status };
  }
  if (body === 'IMPORT-XLSX') return { s: (await uploadXlsx(t, path, xlsxRows([]))).s };
  if (body === 'HR-FILE') {
    const f = new FormData(); f.append('file', new Blob([Buffer.from('%PDF-1.4\n%%EOF\n')], { type: 'application/pdf' }), 'hr.pdf');
    return { s: (await fetch(B + path, { method, headers: { authorization: 'Bearer ' + t }, body: f })).status };
  }
  if (body === 'OPENING-XLSX') return { s: (await uploadXlsx(t, path, writeXlsx([['رمز الحساب', 'الاسم', 'مدين', 'دائن']], 'الأرصدة'))).s };
  if (body === 'STATEMENT-CSV') {
    const f = new FormData(); f.append('file', new Blob([Buffer.from('Date,Description,Reference,Amount\n')], { type: 'text/csv' }), 'statement.csv');
    return { s: (await fetch(B + path, { method, headers: { authorization: 'Bearer ' + t }, body: f })).status };
  }
  if (body === 'CO-FILE') {
    const f = new FormData(); f.append('file', new Blob([Buffer.from('%PDF-1.4\n%%EOF\n')], { type: 'application/pdf' }), 'approval.pdf'); f.append('kind', 'approval');
    return { s: (await fetch(B + path, { method, headers: { authorization: 'Bearer ' + t }, body: f })).status };
  }
  if (body === 'TRADE-FILE') {
    const f = new FormData(); f.append('file', new Blob([Buffer.from('%PDF-1.4\n%%EOF\n')], { type: 'application/pdf' }), 'bl.pdf'); f.append('ownerType', 'clearance'); f.append('ownerId', X);
    return { s: (await fetch(B + path, { method, headers: { authorization: 'Bearer ' + t }, body: f })).status };
  }
  if (body === 'FORM' || body === 'ATTACH-PART') {
    const f = new FormData(); f.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'm.jpg');
    if (body === 'FORM') { f.append('kind', 'tank-pre-fill'); f.append('clientId', randomUUID()); }
    else { f.append('ownerType', 'part'); f.append('ownerId', partScrapped.id); f.append('kind', 'part-photo'); }
    const r = await fetch(B + path, { method, headers: { authorization: 'Bearer ' + t }, body: f });
    return { s: r.status };
  }
  if (method === 'GET') {   // a 429 (per-account rate limit, now ~190 endpoints) is waited out, as call() does
    for (let i = 0; ; i++) { const r = await fetch(B + path, { headers: { authorization: 'Bearer ' + t } }); await r.arrayBuffer(); if (r.status !== 429 || i > 30) return { s: r.status }; await new Promise(res => setTimeout(res, 3000)); }
  }
  return call(t, method, path, body ?? (method === 'GET' ? undefined : {}));
}
// outcome: A = allowed (2xx; for writes also 400/404/409, i.e. the permission check passed and a rule or a missing record stopped it), D = denied (403)
const outcome = (s, kind) => s === 403 || s === 401 ? 'D' : s < 300 ? 'A' : (kind !== 'view' && kind !== 'export' && kind !== 'self') ? (s === 400 || s === 404 || s === 409 ? 'A' : '?') : s === 404 ? 'A' : '?';
const rows = [], violations = [];
for (const [kind, method, path, rule, body, note, opts] of M) {
  const row = { kind, ep: `${method} ${path.split('?')[0].replace(/[0-9a-f-]{36}/g, '{id}')}${path.includes('format=xlsx') ? ' (xlsx)' : ''}`, cells: {} };
  for (const r of ROLES) {
    const exp = rule(me[r].permissions, me[r]) ? 'A' : 'D';
    const res = await send(tok[r], method, path, body);
    const act = opts?.refused400 && res.s === 400 ? 'D' : outcome(res.s, kind);
    row.cells[r] = { exp, act, s: res.s };
    if (act !== exp) violations.push(`${r} · ${method} ${path} → ${res.s} (expected ${exp === 'A' ? 'allowed' : 'refused'})${note ? ' — ' + note : ''}`);
  }
  rows.push(row);
}
const pad = (s, n) => (s + ' '.repeat(n)).slice(0, n);
console.log('\nPERMISSION MATRIX (expected/actual: ✓ allowed, · refused, ✗ mismatch; status code in brackets when it differs)');
console.log(pad('kind', 7) + pad('endpoint', 64) + ROLES.map(r => pad(r, 13)).join(''));
for (const row of rows) console.log(pad(row.kind, 7) + pad(row.ep, 64) + ROLES.map(r => { const c = row.cells[r]; return pad(c.exp === c.act ? (c.exp === 'A' ? '✓' : '·') : `✗ ${c.act}(${c.s})`, 13); }).join(''));
console.log('');
ok(violations.length === 0, `server permission matrix: ${rows.length} endpoints × ${ROLES.length} roles match the section levels` + (violations.length ? '\n  ' + violations.join('\n  ') : ''));

// meter ledger integrity: no ledger rows for a meter that does not exist
ok((await call(admin, 'POST', `/api/meters/${randomUUID()}/reset`, { type: 'تصفير', reason: 'عداد غير موجود', newBaseline: 0 })).s === 404, 'resetting an unknown meter → 404 (no orphan ledger rows)');
ok((await G(admin, `/api/meters/${randomUUID()}/ledger`)).s === 404, 'ledger of an unknown meter → 404');

// personal data: national ID / phone only for account managers (Users:Edit), Master:Edit and fill-report approvers
const vDrivers = (await G(tok.viewer, '/api/master/drivers')).j;
ok(vDrivers.every(d => d.nationalId == null), 'viewer («اطلاع فقط») does not see drivers\' national IDs in master data');
const vFr = (await G(tok.viewer, `/api/fill-reports/${frApproved.id}`)).j;
ok(vFr.driver?.masked === true, 'viewer sees the driver\'s ID and phone masked in a fill report');
const rFr = (await G(tok.reviewer, `/api/fill-reports/${frApproved.id}`)).j;
ok(rFr.driver?.masked === false, 'fill-report reviewer (FillReports: Edit) sees the full identity to verify it');

// ── 4. workflows per role ────────────────────────────────────────────────────────────────────────────────────────
// attendance: every account punches its own record; only Attendance:Edit corrects, with a reason kept in the log
for (const r of ['driver', 'storekeeper', 'reviewer']) {
  const i = await call(tok[r], 'POST', '/api/attendance/check-in', {});
  const o = await call(tok[r], 'POST', '/api/attendance/check-out', { note: 'نهاية الدوام' });
  ok((i.s === 200 || i.s === 400) && o.s === 200 && o.j.checkOutAt, `${r}: check-in and check-out recorded`);
}
const punched = (await G(admin, '/api/attendance')).j.records.find(x => x.userId === me.storekeeper.id);
ok((await call(tok.ops, 'PUT', `/api/attendance/${punched.id}`, okBody.attendanceFix)).s === 403, 'ops supervisor (Attendance: View) cannot correct attendance');
ok((await call(tok.storekeeper, 'PUT', `/api/attendance/${punched.id}`, okBody.attendanceFix)).s === 403, 'storekeeper cannot correct his own attendance');
const fixed = await call(admin, 'PUT', `/api/attendance/${punched.id}`, okBody.attendanceFix);
ok(fixed.s === 200 && fixed.j.corrected, 'admin (Attendance: Edit) corrects it with a reason');

// meter reading correction: driver requests, Approve:Edit decides; a reviewer/storekeeper/viewer cannot decide
const dTrips = (await G(tok.driver, '/api/trips?size=100')).j.items.map(x => x.trip);
ok(dTrips.every(t => t.driverId === d1), 'a driver lists only his own trips');
const loadedTrip = (await G(admin, '/api/trips?size=100')).j.items.map(x => x.trip).find(t => t.loading && t.status !== 'Cancelled');
if (loadedTrip) {
  const own = me.driver.driverId === loadedTrip.driverId;
  const corr = await call(own ? tok.driver : tok.ops, 'POST', `/api/trips/${loadedTrip.id}/corrections`, { field: 'odometer', newValue: String((loadedTrip.loading.odometer ?? 0) + 1), reason: 'خطأ في إدخال العداد' });
  ok(corr.s === 200 && corr.j.state === 'Pending', 'correction of the odometer reading recorded as pending approval');
  for (const r of ['reviewer', 'storekeeper', 'viewer', 'driver']) ok((await call(tok[r], 'POST', `/api/trips/${loadedTrip.id}/corrections/${corr.j.id}/decide`, { approve: true })).s === 403, `${r} cannot approve the correction`);
  ok((await call(tok.ops, 'POST', `/api/trips/${loadedTrip.id}/corrections/${corr.j.id}/decide`, { approve: false })).s === 204, 'ops supervisor (Approve: Edit) decides the correction');
}

// ── 5. sessions («الأمان والجلسات») ────────────────────────────────────────────────────────────────────────────
const second = (await login('driver1')).token;
const sess = (await G(second, '/api/me/sessions')).j;
ok(sess.length >= 2 && sess.filter(s => s.current).length === 1, 'driver sees his own sessions, one marked current');
const other = sess.find(s => !s.current);
const adminSessions = (await G(admin, '/api/me/sessions')).j;
ok((await call(second, 'POST', `/api/me/sessions/${adminSessions[0].id}/revoke`)).s === 404, "a user cannot end another user's session by id");
ok((await G(admin, '/api/me')).s === 200, "admin's session still open");
ok((await call(second, 'POST', `/api/me/sessions/${other.id}/revoke`)).s === 204, 'driver ends his other session');
ok((await G(tok.driver, '/api/me')).s === 401, 'the ended session is refused at once');
tok.driver = second;
ok((await call(gulf, 'POST', `/api/users/${me.viewer.id}/revoke-sessions`)).s === 404, "company B's admin cannot end company A's sessions");

// ── 5b. «تنزيل Excel»: the export header on the page's own GET (no new endpoint) ─────────────────────────────────
// An export is the list itself as a workbook: it needs the right to see the list AND «التصدير: تعديل»; portal accounts export their portal pages only.
const xh = (title) => ({ 'X-FuelUp-Export': Buffer.from(JSON.stringify({ title, sheets: [{ name: title, columns: [{ path: 'id', label: 'المعرّف' }] }] })).toString('base64url') });
const xGet = async (t, path) => { const r = await fetch(B + path, { headers: { authorization: 'Bearer ' + t, ...xh('مصفوفة') } }); const b = Buffer.from(await r.arrayBuffer()); return { s: r.status, xlsx: b.subarray(0, 2).toString() === 'PK' } };
const officeLists = ['/api/quotes', '/api/orders', '/api/trips', '/api/invoices/register', '/api/carrier-bills', '/api/master/vehicles', '/api/custody/parts', '/api/users', '/api/sites', '/api/documents'];
for (const r of ROLES) for (const path of officeLists) {
  const view = (await G(tok[r], path)).s;
  const exporter = me[r].permissions?.Export === 'Edit' && !['Carrier', 'Contractor', 'Consultant'].includes(me[r].role);
  const x = await xGet(tok[r], path);
  const want = view === 200 && exporter ? 200 : 403;
  ok(x.s === want && (want !== 200 || x.xlsx), `export ${r} GET ${path}: ${x.s} (view ${view}, export ${exporter ? 'Edit' : 'no'}) → expected ${want}`);
}
for (const [r, path, want] of [['carrier', '/api/portal/carrier/orders', 200], ['carrier', '/api/portal/carrier/bills', 200], ['contractor', '/api/portal/sites', 200],
  ['contractor', '/api/portal/returnables', 200], ['contractor', '/api/portal/quotes', 200], ['carrier', '/api/portal/quotes', 403], ['carrier', '/api/portal/sites', 403], ['contractor', '/api/portal/carrier/orders', 403]]) {
  const x = await xGet(tok[r], path);
  ok(x.s === want && (want !== 200 || x.xlsx), `portal export ${r} GET ${path}: ${x.s} → expected ${want}`);
}
const xPost = await fetch(B + '/api/quotes', { method: 'POST', headers: { authorization: 'Bearer ' + admin, 'content-type': 'application/json', ...xh('x') }, body: '{}' });
ok(xPost.status === 400, `the export header on a POST is refused (${xPost.status})`);

// ── 6. company isolation: company B against every endpoint with company A's ids ────────────────────────────────
const A = {
  trip: tripOther.id, order: order.id, fr: frApproved.id, part: partScrapped.id, wo: woClosed.id, tr: trDone.id, doc: doc.id, docVer: docDetail.currentVersionId,
  att: attRec.id, meter: meters[0].id, vehicle: vehicles[0].id, customer: customers[0].id, user: users.find(u => u.username === 'supervisor').id,
  wh: warehouses[0]?.id, emp: employees[0]?.id, cat: catalog[0]?.id, attFill, attWo, attDoc,
  carrier: carrierA.id, contract: contract.id, tariff: tariff.id, quote: quote.id, bill: bill.id, cost: cost.id, item: item.id, co: co.id, cert: cert.id, downtime: downtime.id, certLine: certDetail.groups?.[0]?.lines?.[0]?.id ?? X,
};
const iso = [
  ['GET', `/api/trips/${A.trip}`], ['GET', `/api/attachments/by-owner/${A.trip}?ownerType=trip`], ['GET', `/api/orders/${A.order}`], ['GET', `/api/orders/${A.order}/linkable`],
  ['GET', `/api/fill-reports/${A.fr}`], ['GET', `/api/fill-reports/${A.fr}/loading`], ['GET', `/api/attachments/by-owner/${A.fr}?ownerType=fillreport`], ['GET', `/api/attachments/${A.attFill}`],
  ['GET', `/api/custody/parts/${A.part}`], ['GET', `/api/attachments/by-owner/${A.part}?ownerType=part`], ['GET', `/api/custody/workorders/${A.wo}`], ['GET', `/api/attachments/by-owner/${A.wo}?ownerType=workorder`],
  ...(A.attWo ? [['GET', `/api/attachments/${A.attWo}`]] : []), ['GET', `/api/custody/vehicles/${A.vehicle}`], ['GET', `/api/custody/reports/history?partId=${A.part}`],
  ['GET', `/api/documents/${A.doc}`], ['GET', `/api/attachments/by-owner/${A.docVer}?ownerType=docversion`], ...(A.attDoc ? [['GET', `/api/attachments/${A.attDoc}`]] : []),
  ['GET', `/api/meters/${A.meter}/ledger`], ['GET', `/api/orders/${A.order}/documents`], ['POST', `/api/orders/${A.order}/documents`, 'ORDER-DOC'],
  ['PUT', `/api/attendance/${A.att}`, okBody.attendanceFix], ['PUT', `/api/master/vehicles/${A.vehicle}?reason=x`, { plate: 'غزو 1', capacity: 1 }],
  ['POST', `/api/assignments/vehicles/${A.vehicle}`, { driverId: null }], ['POST', `/api/meters/${A.meter}/reset`, { type: 'تصفير', reason: 'اختبار', newBaseline: 0 }],
  ['POST', `/api/trips/${A.trip}/cancel`, { note: 'غزو' }], ['POST', `/api/trips/${A.trip}/corrections`, { field: 'qty', newValue: '1', reason: 'غزو' }],
  ['POST', `/api/orders/${A.order}/cancel`, { reason: 'غزو بين الشركات' }], ['PUT', `/api/orders/${A.order}`, { customerId: A.customer, type: 'Transport', product: 'ديزل', qtyRequested: 1, reason: 'غزو بين الشركات' }],
  ['POST', `/api/fill-reports/${A.fr}/return`, { note: 'غزو' }], ['POST', `/api/fill-reports/${A.fr}/retakes`, { kind: 'tank-pre-fill', note: 'غزو بين الشركات' }],
  ['POST', `/api/custody/parts/${A.part}/lost`, { reason: 'غزو بين الشركات' }], ['POST', `/api/custody/transfers/${A.tr}/reject`, { reason: 'غزو بين الشركات' }],
  ['PUT', `/api/custody/workorders/${A.wo}`, { description: 'غزو بين الشركات', reason: 'غزو' }], ['PUT', `/api/custody/warehouses/${A.wh}`, { name: 'غزو' }],
  ['PUT', `/api/custody/employees/${A.emp}`, { name: 'غزو' }], ['PUT', `/api/custody/catalog/${A.cat}`, { code: 'X', name: 'غزو', tracking: 'Individual', category: 'إطار' }],
  ['POST', `/api/custody/stock/receive`, { catalogId: A.cat, warehouseId: A.wh, qty: 1 }],
  ['POST', `/api/documents/${A.doc}/renew`, { expiry: '2099-01-01' }], ['PUT', `/api/documents/${A.doc}`, { number: 'غزو', reason: 'غزو' }],
  ['POST', `/api/documents`, { typeId: docMeta.types[0].id, ownerId: A.vehicle, expiry: '2099-01-01' }],
  ['POST', `/api/users/${A.user}/disable`, {}], ['PUT', `/api/users/${A.user}/permissions`, { username: 'supervisor', displayName: 'غزو', role: 'Viewer' }],
  ['POST', '/api/orders', { customerId: A.customer, type: 'Transport', product: 'ديزل', qtyRequested: 10 }],
  ['POST', '/api/trips', { customerId: A.customer, stationId: X, sourceRef: 'x', product: 'ديزل', qtyRequested: 1 }],
  ['POST', '/api/custody/workorders', { vehicleId: A.vehicle, type: 'صيانة', description: 'غزو بين الشركات' }],
  ['POST', '/api/attachments', 'ISO-ATTACH'],
  ['GET', `/api/sites/${site.id}/overview`], ['POST', `/api/disruptions/${A.trip}/resolve`, { action: 'accept-delay', note: 'غزو بين الشركات' }],
  ['GET', `/api/sites/${site.id}/tanks`], ['GET', `/api/sites/${site.id}/tanks/${tank.id}/movements`], ['GET', `/api/orders/${A.order}/reconciliation`],
  ['POST', `/api/sites/${site.id}/tanks/${tank.id}/movements`, { kind: 'Count', qty: 0, note: 'غزو بين الشركات' }],
  ['PUT', `/api/sites/${site.id}/tanks/${tank.id}`, { name: 'غزو', product: 'ديزل', capacity: 100, safetyLevel: 0, dailyUsage: 0 }],
  ['POST', `/api/sites/${site.id}/tanks`, { name: 'غزو', product: 'ديزل', capacity: 100, safetyLevel: 0, dailyUsage: 0 }],
  ['PUT', `/api/trips/${A.trip}/tank`, { tankId: null }], ['PUT', `/api/orders/${A.order}/tank`, { tankId: null }],
  ['POST', '/api/charges', { tripId: A.trip, kind: 'Other', amount: 1, note: 'غزو بين الشركات' }], ['POST', `/api/orders/${A.order}/invoice`, {}],
  // trip page, gate times, stages and waiting of company A by id
  ['GET', `/api/trips/${A.trip}/detail`], ['PUT', `/api/trips/${A.trip}/times`, { point: 'stationArrival', at: new Date(Date.now() - 3600e3).toISOString(), source: 'Manual', reason: 'غزو بين الشركات' }],
  ['POST', `/api/trips/${A.trip}/waiting/propose`, {}], ['POST', `/api/trips/${A.trip}/stages`, { from: 'غزو', to: 'غزو' }],
  // sales, finance, profit and projects of company A by id
  ['GET', `/api/sites/${site.id}/consumption`], ['GET', `/api/quotes/${A.quote}`], ['GET', `/api/carrier-bills/${A.bill}`], ['GET', `/api/change-orders/${A.co}`],
  ['GET', `/api/quotes/${A.quote}/pdf`], ['GET', `/api/carrier-bills/${A.bill}/pdf`], ['GET', `/api/certificates/${A.cert}/pdf`], ['GET', `/api/invoices/${invoice.id}/pdf`],
  ['GET', `/api/master/drivers/${d1}`],
  ['GET', `/api/certificates/${A.cert}`], ['GET', `/api/contracts/${A.contract}/items`], ['GET', `/api/contracts/${A.contract}/items/lookups`],
  ['GET', `/api/certificates/candidates?contractId=${A.contract}&from=${day(-1)}&to=${day(1)}`],
  ['PUT', `/api/carriers/${A.carrier}`, { name: 'غزو', approved: true }], ['PUT', `/api/carriers/${A.carrier}/fleet`, { vehicleIds: [], driverIds: [] }],
  ['PUT', `/api/contracts/${A.contract}`, { customerId: A.customer, title: 'غزو', from: today, paymentDays: 0, status: 'Ended' }],
  ['POST', '/api/contracts', { customerId: A.customer, title: 'غزو بين الشركات', from: today, paymentDays: 30, status: 'Active' }],
  ['GET', `/api/contracts/${A.contract}`], ['GET', `/api/contracts/${A.contract}/usage`], ['GET', `/api/contracts/${A.contract}/bundle-check?trips=1`],
  ['POST', `/api/contracts/${A.contract}/versions`, { note: 'غزو' }], ['POST', `/api/contracts/${A.contract}/submit`, {}], ['POST', `/api/contracts/${A.contract}/approve`, {}],
  ['POST', `/api/contracts/${A.contract}/sign`, { signedBy: 'غزو', signedOn: today }], ['POST', `/api/contracts/${A.contract}/versions/1/files`, 'CO-FILE'],
  ['POST', `/api/tariffs/${A.tariff}/end`, { to: today }],
  ['POST', '/api/tariffs', { side: 'Buy', carrierId: A.carrier, product: 'ديزل', basis: 'PerTrip', rate: 1, from: today }],
  ['POST', '/api/tariffs', { side: 'Sell', contractId: A.contract, product: 'ديزل', basis: 'PerTrip', rate: 1, from: today }],
  ['PUT', `/api/quotes/${A.quote}`, { customerId: A.customer, type: 'Transport', product: 'ديزل', qty: 1, estTrips: 1 }],
  ['POST', '/api/quotes', { customerId: A.customer, type: 'Transport', product: 'ديزل', qty: 1, estTrips: 1 }],
  ['POST', `/api/quotes/${A.quote}/approve`, { note: 'غزو' }], ['POST', `/api/quotes/${A.quote}/reject`, { note: 'غزو' }], ['POST', `/api/quotes/${A.quote}/convert`, {}],
  ['POST', '/api/allowances', { tripId: A.trip, amount: 1, note: 'غزو بين الشركات' }],
  ['POST', '/api/carrier-bills', { carrierId: A.carrier, supplierInvoiceNo: `G-${tag}`, date: today, lines: [{ description: 'غزو', amount: 1 }] }],
  ['POST', `/api/carrier-bills/${A.bill}/approve`, {}], ['POST', `/api/carrier-bills/${A.bill}/pay`, { amount: 1 }],
  ['POST', '/api/costs', { kind: 'Toll', vehicleId: A.vehicle, amount: 1, note: 'غزو' }],
  ['GET', `/api/invoices/${invoice.id}/einvoice`], ['POST', `/api/invoices/${invoice.id}/einvoice`, {}],
  ['GET', `/api/invoices/${invoice.id}`], ['POST', `/api/invoices/${invoice.id}/issue`, {}], ['POST', `/api/invoices/${invoice.id}/collect`, { amount: 1 }],
  ['POST', `/api/contracts/${A.contract}/items`, { code: 'G1', description: 'غزو', unit: 'Trip', unitPrice: 1, qty: 1 }],
  ['PUT', `/api/contracts/${A.contract}/items/${A.item}`, { code: '1.1', description: 'غزو', unit: 'Lump', unitPrice: 1, qty: 1 }],
  ['DELETE', `/api/contracts/${A.contract}/items/${A.item}`], ['PUT', `/api/orders/${A.order}/contract`, { contractId: null }],
  ['POST', '/api/change-orders', { kind: 'Scope', orderId: A.order, originalValue: 'أ', newValue: 'ب', priceImpact: 0, reason: 'غزو' }],
  ['PUT', `/api/change-orders/${A.co}`, { kind: 'Scope', orderId: A.order, originalValue: 'أ', newValue: 'غزو', priceImpact: 0, reason: 'غزو' }],
  ['POST', `/api/change-orders/${A.co}/submit`, {}], ['POST', `/api/change-orders/${A.co}/reject`, { note: 'غزو' }], ['POST', `/api/change-orders/${A.co}/files`, 'CO-FILE'],
  ['POST', '/api/certificates', { contractId: A.contract, periodFrom: day(-1), periodTo: day(1) }],
  ['POST', `/api/certificates/${A.cert}/collect`, {}], ['POST', `/api/certificates/${A.cert}/submit`, {}], ['DELETE', `/api/certificates/${A.cert}/lines/${A.certLine}`],
  ['POST', `/api/certificates/${A.cert}/decide`, { lines: [{ lineId: A.certLine, approve: true }] }],
  ['POST', `/api/certificates/${A.cert}/progress`, { contractItemId: A.item, cumulative: 10 }], ['GET', `/api/certificates/${A.cert}/export`], ['POST', `/api/certificates/${A.cert}/invoice`, {}],
  ['GET', `/api/downtime/${A.downtime}`], ['PUT', `/api/downtime/${A.downtime}`, { contractId: A.contract, start: new Date(Date.now() - 3600e3).toISOString(), subject: 'Team', subjectName: 'غزو', reason: 'Weather', estimatedCost: 0 }],
  ['POST', '/api/downtime', { contractId: A.contract, start: new Date(Date.now() - 3600e3).toISOString(), subject: 'Team', subjectName: 'غزو', reason: 'Weather', estimatedCost: 0 }],
  ['POST', `/api/downtime/${A.downtime}/files`, 'CO-FILE'], ['GET', `/api/projects/${A.contract}/cost-center`],
  // «نواقص المواقع» of company A by id / code
  ['GET', `/api/order-imports/${impA.id}`], ['PUT', `/api/order-imports/${impA.id}/rows`, { rows: [{ row: 2, skip: true }] }], ['POST', `/api/order-imports/${impA.id}/confirm`, {}],
  ['GET', `/api/returnables/batches/${rtA.id}`], ['GET', `/api/returnables/sites/${site.id}`], ['GET', `/api/returnables/scan?code=${rtA.code}`],
  ['POST', `/api/returnables/batches/${rtA.id}/movements`, { type: 'Returned', qty: 1 }], ['POST', `/api/returnables/batches/${rtA.id}/charge`, { amount: 1 }],
  ['POST', '/api/returnables/batches', { customerId: site.id, kind: 'Pallet', qty: 1 }],
  ['GET', `/api/equipment/${eqA.id}`], ['GET', `/api/equipment/scan?code=${eqA.code}`], ['PUT', `/api/equipment/${eqA.id}`, { code: eqA.code, name: 'غزو', type: 'مولد', meterType: 'Hours' }],
  ['POST', `/api/equipment/${eqA.id}/transfer`, { toCustomerId: site.id }], ['POST', '/api/equipment', { code: `GZ-${tag}`, name: `غزو ${tag}`, type: 'مولد', customerId: site.id, meterType: 'Hours' }],
  ['PUT', `/api/master/customers/${A.customer}/code`, { code: 'GZ' }],
  // «التجارة واللوجستيات» of company A by id
  ['GET', `/api/customs/agreements/${tAg.id}`], ['GET', `/api/customs/txns/${tTx.id}`], ['POST', `/api/customs/txns/${tTx.id}/stage`, { stage: 'Cancelled', note: 'غزو بين الشركات' }],
  ['POST', `/api/customs/txns/${tTx.id}/documents`, { type: 'Other', original: false }], ['POST', `/api/customs/payment-requests/${tPr.id}/decide`, { approve: false }],
  ['GET', `/api/trade/invoices/${tInv.id}`], ['GET', `/api/trade/invoices/${tInv.id}/pdf`], ['POST', `/api/trade/invoices/${tInv.id}/cancel`, { reason: 'غزو بين الشركات' }],
  ['POST', `/api/trade/invoices/${tInv.id}/receipts`, { amount: 1, clientId: X }], ['GET', `/api/trade/files/${tFile.id}`],
  ['GET', `/api/shipping/shipments/${tSh.id}`], ['POST', `/api/shipping/shipments/${tSh.id}/status`, { status: 'Cancelled', note: 'غزو' }],
  ['GET', `/api/yards/contracts/${tSc.id}`], ['GET', `/api/yards/items/${tYi.id}`], ['POST', `/api/yards/items/${tYi.id}/gate-out`, { condition: 'Sound' }],
  ['PUT', `/api/yards/yards/${tYard.id}`, { code: 'GZ', name: 'غزو', isActive: true }],
  ['GET', `/api/crm/leads/${tLead.id}`], ['GET', `/api/crm/opportunities/${tOpp.id}`], ['GET', `/api/crm/tickets/${tTk.id}`], ['GET', `/api/crm/customers/${site.id}`],
  ['POST', `/api/crm/tickets/${tTk.id}/status`, { status: 'Closed', resolution: 'غزو' }], ['PUT', `/api/crm/contacts/${tContact.id}`, { name: 'غزو', isPrimary: false }],
  ['POST', `/api/crm/activities/${tAct.id}/done`, {}], ['GET', `/api/trade/statement?customerId=${site.id}`], ['PUT', `/api/crm/campaigns/${tCamp.id}`, { name: 'غزو بين الشركات', start: today, status: 'Done' }],
  // «المشتريات والمستودعات» of company A by id
  ['GET', `/api/inventory/items/${purItem.id}`], ['GET', `/api/inventory/items/${purItem.id}/card`], ['PUT', `/api/inventory/items/${purItem.id}`, { code: 'GZ', name: 'غزو', type: 'SparePart', tracking: 'Quantity', unit: 'حبة' }],
  ['PUT', `/api/inventory/categories/${purCat.id}`, { code: 'GZ', name: 'غزو' }], ['PUT', `/api/inventory/warehouses/${purWh.id}`, { name: 'غزو', kind: 'General' }],
  ['GET', `/api/inventory/items/${purItem.id}/card?warehouseId=${purWh.id}`], ['GET', `/api/inventory/adjustments/${purAdj.id}`], ['POST', `/api/inventory/adjustments/${purAdj.id}/approve`, {}],
  ['POST', '/api/inventory/adjustments', { warehouseId: purWh.id, reason: 'غزو', lines: [{ catalogId: purItem.id, qty: 5, unitCost: 1 }] }],
  ['POST', '/api/inventory/issues', { warehouseId: purWh.id, target: 'CostCenter', targetName: 'غزو', reason: 'غزو', lines: [{ catalogId: purItem.id, qty: 1 }] }],
  ['POST', '/api/inventory/stocktakes', { warehouseId: purWh.id }],
  ['GET', `/api/purchasing/requests/${purPr.id}`], ['PUT', `/api/purchasing/requests/${purPr.id}`, { department: 'غزو', lines: [{ description: 'غزو', qty: 1 }] }],
  ['POST', `/api/purchasing/requests/${purPr.id}/approve`, {}], ['PUT', `/api/purchasing/suppliers/${purSup.id}`, { code: 'GZ', name: 'غزو', paymentDays: 0 }],
  ['POST', '/api/purchasing/orders', { supplierId: purSup.id, lines: [{ catalogId: purItem.id, qty: 1, unitPrice: 1 }] }],
  ['POST', '/api/purchasing/rfqs', { title: 'غزو', supplierIds: [purSup.id], lines: [{ catalogId: purItem.id, qty: 1 }] }],
];
const isoRows = [];
for (const [m, p, b] of iso) {
  let s;
  if (b === 'ISO-ATTACH') {
    const f = new FormData(); f.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'g.jpg'); f.append('ownerType', 'trip'); f.append('ownerId', A.trip); f.append('kind', 'other');
    s = (await fetch(B + p, { method: m, headers: { authorization: 'Bearer ' + gulf }, body: f })).status;
  } else s = (await send(gulf, m, p, b)).s;
  isoRows.push([m, p.replace(/[0-9a-f-]{36}/g, '{A}'), s]);
}
// lists and exports of company B must not contain a single id or name of company A
const aIds = new Set([...trips.map(t => t.id), ...orders.map(o => o.id), ...frs.map(r => r.id), ...parts.map(x => x.id), ...wos.map(w => w.id), ...docs.map(d => d.id),
  ...vehicles.map(v => v.id), ...customers.map(c => c.id), ...users.map(u => u.id), ...transfers.map(t => t.id), ...att.map(a => a.id), ...warehouses.map(w => w.id), ...catalog.map(c => c.id), ...sites.flatMap(x => x.tanks.map(t => t.id)),
  carrierA.id, contract.id, tariff.id, quote.id, bill.id, cost.id, item.id, co.id, cert.id, invoice.id, downtime.id, rtA.id, eqA.id, impA.id, tAg.id, tTx.id, tPr.id, tInv.id, tSh.id, tYard.id, tZone.id, tSc.id, tYi.id, tLead.id, tOpp.id, tAct.id, tTk.id, tCamp.id, tContact.id, tFile.id, tPort, tAgent, tSvc, purSup.id, purCat.id, purItem.id, purWh.id, purPr.id, purAdj.id]);
const lists = ['/api/trips?size=100', '/api/orders?size=100', '/api/dispatch', '/api/fill-reports', '/api/fill-reports/loading', '/api/custody/parts', '/api/custody/workorders', '/api/custody/transfers',
  '/api/custody/warehouses', '/api/custody/catalog', '/api/custody/vehicles', '/api/custody/holders', '/api/documents', '/api/documents/expiring', '/api/attendance', '/api/master/vehicles',
  '/api/master/customers', '/api/master/drivers', '/api/master/meters', '/api/users', '/api/assignments/vehicles', '/api/sites', '/api/charges', '/api/invoices', '/api/reports/fill-operations', '/api/notifications', '/api/security/events', '/api/dashboard/summary',
  '/api/custody/reports/custody', '/api/custody/reports/issues', `/api/documents?ownerId=${A.vehicle}`, `/api/custody/workorders?vehicleId=${A.vehicle}`, `/api/custody/parts?vehicleId=${A.vehicle}`,
  `/api/attendance?userId=${A.user}`, '/api/work/inbox', '/api/work/readiness', `/api/search?q=${encodeURIComponent(customers[0].name.slice(0, 6))}`, `/api/search?q=${encodeURIComponent(vehicles[0].plate)}`, `/api/reports/fill-operations?driverId=${trips[0].driverId}`, `/api/trips?driverId=${trips[0].driverId}`,
  '/api/carriers', '/api/contracts', '/api/tariffs', '/api/quotes', '/api/allowances', '/api/carrier-bills', '/api/costs', '/api/change-orders', '/api/certificates',
  '/api/reports/trip-profit', '/api/reports/truck-profit', '/api/invoices/register', '/api/reports/receivables-aging', '/api/reports/payables-aging', `/api/invoices/register?customerId=${A.customer}`, `/api/costs?vehicleId=${A.vehicle}`, `/api/change-orders?contractId=${A.contract}`, `/api/certificates?contractId=${A.contract}`,
  `/api/tariffs/lookup?side=Sell&customerId=${A.customer}&product=${encodeURIComponent('ديزل')}`, `/api/carrier-bills/unbilled?carrierId=${A.carrier}`,
  `/api/quotes/carrier-options?customerId=${A.customer}&qty=1000`, `/api/reports/trip-profit?customerId=${A.customer}`, `/api/reports/truck-profit?vehicleId=${A.vehicle}`,
  `/api/invoices/${invoice.id}/collections`, '/api/downtime', `/api/downtime?contractId=${A.contract}`, '/api/downtime/report', '/api/projects/cost-centers',
  '/api/order-imports', '/api/returnables', '/api/returnables?overdue=true', '/api/equipment', '/api/equipment/transfers',
  '/api/reports/waiting', `/api/reports/waiting?customerId=${A.customer}`,
  '/api/crm/customers', '/api/crm/leads', '/api/crm/opportunities', '/api/crm/tickets', '/api/crm/activities', '/api/crm/campaigns', '/api/customs/agreements', '/api/customs/txns', '/api/customs/payment-requests',
  '/api/shipping/shipments', '/api/yards/yards', '/api/yards/contracts', '/api/yards/items', `/api/yards/billing/preview?to=${today}`, '/api/trade/invoices', '/api/trade/customers', '/api/trade/lookups',
  '/api/trade/balances?module=customs', '/api/trade/events?module=customs', '/api/customs/reports?name=profit', '/api/shipping/reports?name=status', '/api/yards/reports?name=inventory', '/api/crm/reports?name=pipeline',
  '/api/inventory/items', '/api/inventory/warehouses', '/api/inventory/categories', '/api/inventory/stock', '/api/inventory/adjustments', '/api/inventory/reports/reorder',
  '/api/purchasing/suppliers', '/api/purchasing/requests', '/api/purchasing/meta', `/api/inventory/stock?warehouseId=${purWh.id}`];
for (const p of lists) {
  const r = await call(gulf, 'GET', p);
  const leak = [...JSON.stringify(r.j).matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)].map(x => x[0]).filter(id => aIds.has(id));
  isoRows.push(['GET', p + ' (list)', r.s, leak.length]);
}
for (const p of ['/api/reports/fill-operations?format=xlsx', '/api/documents?format=xlsx', '/api/attendance?format=xlsx', '/api/fill-reports/loading?format=xlsx', '/api/custody/reports/custody?format=xlsx',
  '/api/reports/trip-profit?format=xlsx', '/api/reports/truck-profit?format=xlsx', '/api/invoices/register?format=xlsx', '/api/reports/receivables-aging?format=xlsx', '/api/reports/payables-aging?format=xlsx', '/api/reports/waiting?format=xlsx']) {
  let r; for (let i = 0; i < 30; i++) { r = await fetch(B + p, { headers: { authorization: 'Bearer ' + gulf } }); if (r.status !== 429) break; await r.arrayBuffer(); await new Promise(res => setTimeout(res, 3000)); }
  const buf = Buffer.from(await r.arrayBuffer());
  // the workbook is zipped: company A's distinctive names must not be inside (checked on the uncompressed shared strings via a crude scan of every stored entry)
  const { inflateRawSync } = await import('node:zlib');
  let text = '';
  for (let i = 0; i < buf.length - 30; i++) if (buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8), csize = buf.readUInt32LE(i + 18), nlen = buf.readUInt16LE(i + 26), xlen = buf.readUInt16LE(i + 28);
    const data = buf.subarray(i + 30 + nlen + xlen, i + 30 + nlen + xlen + csize);
    try { text += method === 8 ? inflateRawSync(data).toString() : data.toString(); } catch { }
  }
  const aNames = ['مقاولات الجبيل', 'سالم العتيبي', 'خالد الدوسري', 'مصنع الدمام'];
  isoRows.push(['GET', p + ' (export)', r.status, aNames.filter(n => text.includes(n)).length]);
}
// the other company's driver cannot see A's trips either
const gd = (await G(gulfDrv, '/api/trips?size=100')).j.items ?? [];
isoRows.push(['GET', '/api/trips (gulf.driver)', 200, gd.filter(x => aIds.has(x.trip.id)).length]);

console.log('\nCOMPANY ISOLATION (company B «الخليج» admin against company A)');
const isoBad = [];
for (const [m, p, s, leak] of isoRows) {
  const bad = leak !== undefined ? leak > 0 || !(s === 200 || s === 403) : s < 300 || (s !== 403 && s !== 404 && s !== 400);
  // a 400 on a write means a rule refused it; check below that nothing of A changed
  console.log(`${bad ? 'LEAK' : 'ok  '}  ${pad(m, 5)} ${pad(p, 70)} ${s}${leak !== undefined ? ` · A ids/names in answer: ${leak}` : ''}`);
  if (bad) isoBad.push(`${m} ${p} → ${s}${leak ? ` (${leak} of A)` : ''}`);
}
ok(isoBad.length === 0, `company isolation: ${isoRows.length} requests by company B, none read or changed company A` + (isoBad.length ? '\n  ' + isoBad.join('\n  ') : ''));
// nothing of A changed by those attempts
ok((await G(admin, `/api/orders/${A.order}`)).j.order.status === order.status, "company A's order status unchanged");
{ const t = (await G(admin, `/api/customs/txns/${tTx.id}`)).j, i = (await G(admin, `/api/trade/invoices/${tInv.id}`)).j.invoice, y = (await G(admin, `/api/yards/items/${tYi.id}`)).j, k = (await G(admin, `/api/crm/tickets/${tTk.id}`)).j;
  ok((t.txn ?? t).stage !== 'Cancelled' && i.status === 'Draft' && i.paid === 0 && (y.item ?? y).status === 'InYard' && (k.ticket ?? k).status !== 'Closed' && !JSON.stringify(t).includes('غزو'),
    "company A's clearance, trade invoice, yard item and complaint unchanged"); }
ok((await G(admin, '/api/users')).j.find(u => u.id === A.user).isActive, "company A's supervisor still active");
ok(!(await G(admin, `/api/custody/workorders/${A.wo}`)).j.description.includes('غزو'), "company A's work order unchanged");
ok((await G(admin, `/api/documents/${A.doc}`)).j.document.number !== 'غزو', "company A's document unchanged");
const tankAfter = (await G(admin, `/api/sites/${site.id}/tanks/${tank.id}/movements`)).j.tank;
const quoteAfter = (await G(admin, `/api/quotes/${A.quote}`)).j.quote, billAfter = (await G(admin, `/api/carrier-bills/${A.bill}`)).j.bill;
ok((await G(admin, `/api/invoices/${invoice.id}`)).j.status === invoice.status, "company A's invoice unchanged (still a draft)");
ok(quoteAfter.status === quote.status && billAfter.status === bill.status && billAfter.paid === bill.paid, "company A's quote and carrier bill unchanged");
const coAfter = (await G(admin, `/api/change-orders/${A.co}`)).j.changeOrder, certAfter = (await G(admin, `/api/certificates/${A.cert}`)).j;
const itemsAfter = (await G(admin, `/api/contracts/${A.contract}/items`)).j.items;
ok(coAfter.status === 'Approved' && coAfter.newValue === co.newValue && itemsAfter.some(x => x.id === A.item && x.description === item.description)
  && certAfter.certificate.status === cert.status && JSON.stringify(certAfter.groups) === JSON.stringify(certDetail.groups), "company A's change order, contract item and certificate unchanged");
const dtAfter = (await G(admin, `/api/downtime/${A.downtime}`)).j.entry;
ok(dtAfter.subjectName === downtime.subjectName && dtAfter.estimatedCost === downtime.estimatedCost && !(await G(admin, `/api/downtime?contractId=${A.contract}`)).j.some(x => x.subjectName === 'غزو'), "company A's downtime log unchanged");
const cAfter = (await G(admin, `/api/contracts/${A.contract}`)).j;
ok(cAfter.versions.length === 1 && cAfter.versions[0].status === 'Signed' && !cAfter.openVersion && cAfter.contract.title === contract.title, "company A's contract: no new version, nothing submitted or signed by company B");
ok(tankAfter.name === tank.name && tankAfter.balance === tank.balance && !(await G(admin, `/api/sites/${site.id}/tanks`)).j.some(t => t.name === 'غزو'), "company A's tank, its balance and its site unchanged");

console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
