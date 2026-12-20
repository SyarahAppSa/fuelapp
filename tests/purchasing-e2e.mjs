// «المشتريات والمستودعات» + «ورشة الصيانة» end to end over the API: separate roles (request, approve, purchase, receive, warehouse keeper,
// stock-adjustment approval), item master (units, barcodes, kits), warehouse documents (issue, transfer in transit, adjustment, stocktake with
// freeze), the purchasing cycle (PR → RFQ → quotations → PO with approval levels → partial GRN → landed cost → three-way match → return),
// weighted average cost, stock never negative, replays posting once, accounting events, workshop job cards, module switch, company isolation.
// Run on a fresh database with the demo seed: API=http://127.0.0.1:5921 node tests/purchasing-e2e.mjs
import { call as rawCall, token, login } from './fuauth.mjs';
async function call(...args) { for (let i = 0; ; i++) { const r = await rawCall(...args); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const P = (t, p, b) => call(t, 'POST', p, b ?? {});
const PUT = (t, p, b) => call(t, 'PUT', p, b ?? {});
const G = (t, p) => call(t, 'GET', p);
const tag = Date.now().toString(36).slice(-5).toUpperCase(), low = tag.toLowerCase();
const near = (a, b, e = 0.005) => Math.abs(Number(a) - Number(b)) <= e;
const uuid = () => crypto.randomUUID();

const admin = await token('admin'), gulf = await token('gulf.admin');
const vehicles = (await G(admin, '/api/master/vehicles')).j;
const V1 = vehicles.find(v => v.plate === 'ر ط أ 4821') ?? vehicles[0];

// ── accounts: one per duty ──────────────────────────────────────────────────────────────────────────────────────
const mk = async (u, name, role, levels) => (await P(admin, '/api/users', { username: `${u}.${low}`, displayName: name, password: `Pur-${u}-Pass-2026x`, role, levels })).s === 200;
ok(await mk('req', 'طالب شراء', 'Custom', { PurchaseRequest: 'Edit' })
  && await mk('buyer', 'مسؤول مشتريات', 'Custom', { Purchasing: 'Edit', Receiving: 'View' })
  && await mk('appr1', 'معتمد 1', 'Custom', { PurchaseApprove: 'Edit', StockApprove: 'Edit', Purchasing: 'View' })
  && await mk('appr2', 'معتمد 2', 'Custom', { PurchaseApprove: 'Edit' })
  && await mk('keeper', 'أمين مستودع', 'Storekeeper')
  && await mk('wview', 'مطلع المستودعات', 'Custom', { Warehouses: 'View' })
  && await mk('tech', 'مشرف الورشة', 'Custom', { Maintenance: 'Edit' }), 'admin creates requester, buyer, two approvers, warehouse keeper, viewer and workshop accounts');
const T = async (u) => (await login(`${u}.${low}`, `Pur-${u}-Pass-2026x`)).token;
const req = await T('req'), buyer = await T('buyer'), ap1 = await T('appr1'), ap2 = await T('appr2'), keeper = await T('keeper'), wview = await T('wview'), tech = await T('tech');
ok(req && buyer && ap1 && ap2 && keeper && wview && tech, 'every duty signs in');

// ── item master ─────────────────────────────────────────────────────────────────────────────────────────────────
const catP = (await P(keeper, '/api/inventory/categories', { code: `SP-${tag}`, name: `قطع ${tag}` })).j;
const catC = (await P(keeper, '/api/inventory/categories', { code: `FL-${tag}`, name: `فلاتر ${tag}`, parentId: catP.id })).j;
ok(catP.id && catC.id, 'category tree: parent and child');
ok((await PUT(keeper, `/api/inventory/categories/${catP.id}`, { code: `SP-${tag}`, name: 'دوري', parentId: catC.id })).s === 400, 'a category cannot become its own descendant');
const cats = (await G(keeper, '/api/inventory/categories')).j;
ok(cats.find(c => c.id === catC.id)?.path === `قطع ${tag} › فلاتر ${tag}`, 'category path shown');

const sup = async (code, name) => (await P(buyer, '/api/purchasing/suppliers', { code: `${code}${tag}`, name: `${name} ${tag}`, paymentDays: 30, categories: ['قطع'] })).j;
const S1 = await sup('A', 'مورد أ'), S2 = await sup('B', 'مورد ب');
ok(S1.id && S2.id, 'buyer adds two suppliers');
ok((await P(buyer, '/api/purchasing/suppliers', { code: `X${tag}`, name: 'رقم ضريبي خطأ', vatNo: '12345', paymentDays: 0 })).s === 400, 'a malformed VAT number is refused');
ok((await P(keeper, '/api/purchasing/suppliers', { code: `K${tag}`, name: 'ليس من صلاحيته', paymentDays: 0 })).s === 403, 'the warehouse keeper cannot add suppliers');

const item = async (b) => P(keeper, '/api/inventory/items', { type: 'SparePart', tracking: 'Quantity', unit: 'حبة', preferredSupplierIds: [S1.id], ...b });
const filt = (await item({ code: `FLT-${tag}`, name: `فلتر زيت ${tag}`, categoryId: catC.id, minQty: 10, reorderQty: 24, barcode: `B${tag}1`, units: [{ unit: 'كرتون', factor: 12, barcode: `B${tag}12` }], weightKg: 0.5 })).j;
const oil = (await item({ code: `OIL-${tag}`, name: `زيت ${tag}`, type: 'Consumable', unit: 'لتر', units: [{ unit: 'برميل', factor: 208 }], minQty: 50, weightKg: 0.9 })).j;
const batt = (await item({ code: `BAT-${tag}`, name: `بطارية ${tag}`, tracking: 'Individual', brand: `BR${tag}`, minQty: 1 })).j;
const kit = (await item({ code: `KIT-${tag}`, name: `طقم ${tag}`, unit: 'طقم', components: [{ catalogId: filt.id, qty: 1 }, { catalogId: oil.id, qty: 20 }] })).j;
const srv = (await item({ code: `SRV-${tag}`, name: `خدمة فحص ${tag}`, type: 'Service', unit: 'خدمة' })).j;
ok(filt.id && oil.id && batt.id && kit.id && srv.id, 'keeper adds items: quantity with units, individual, kit and service');
ok((await item({ code: `fLt-${tag}`.toUpperCase(), name: 'مكرر' })).s === 400, 'duplicate item code refused');
ok((await item({ code: `DUP-${tag}`, name: 'باركود مكرر', barcode: `B${tag}1` })).s === 400, 'duplicate barcode refused');
ok((await item({ code: `U-${tag}`, name: 'وحدة مكررة', units: [{ unit: 'حبة', factor: 2 }] })).s === 400, 'an extra unit equal to the base unit refused');
ok((await item({ code: `K2-${tag}`, name: 'طقم داخل طقم', components: [{ catalogId: kit.id, qty: 1 }] })).s === 400, 'a kit inside a kit refused');
ok((await item({ code: `K3-${tag}`, name: 'طقم بقطعة فردية', components: [{ catalogId: batt.id, qty: 1 }] })).s === 400, 'a kit with an individual part refused');
const look = (await G(keeper, `/api/inventory/items/lookup?code=B${tag}12`)).j;
ok(look.id === filt.id && look.unit === 'كرتون' && look.factor === 12, 'scanning the carton barcode opens the item in cartons of 12');
ok((await G(wview, '/api/inventory/items')).s === 200 && (await P(wview, '/api/inventory/items', { code: `W-${tag}`, name: 'xx', type: 'SparePart', tracking: 'Quantity', unit: 'حبة' })).s === 403, 'viewer reads items, cannot add');
ok((await G(wview, '/api/inventory/items')).j.rows.find(r => r.id === filt.id).avgCost === null, 'viewer without cost rights does not see costs');

// ── warehouses ──────────────────────────────────────────────────────────────────────────────────────────────────
const W1 = (await P(keeper, '/api/inventory/warehouses', { name: `الرئيسي ${tag}`, code: `M${tag}`, kind: 'General', bins: ['A-1', 'A-2'] })).j;
const W2 = (await P(keeper, '/api/inventory/warehouses', { name: `الموقع ${tag}`, code: `S${tag}`, kind: 'General' })).j;
ok(W1.id && W2.id, 'keeper adds two warehouses (one with bins)');
ok((await P(keeper, '/api/inventory/warehouses', { name: `وقود ${tag}`, kind: 'Fuel' })).s === 400, 'a fuel warehouse needs its tank');
ok((await P(keeper, '/api/inventory/warehouses', { name: `مكرر ${tag}`, code: `m${tag}`, kind: 'General' })).s === 400, 'duplicate warehouse code refused');

// ── opening stock: adjustment approved by another person ───────────────────────────────────────────────────────
const adj = (await P(keeper, '/api/inventory/adjustments', { warehouseId: W1.id, reason: 'رصيد افتتاحي', lines: [{ catalogId: filt.id, qty: 10, unitCost: 30 }, { catalogId: oil.id, qty: 1, unit: 'برميل', unitCost: 3120 }] })).j;
ok(adj.statusLabel === 'بانتظار الاعتماد' && adj.lines[1].qty === 208, 'adjustment waits for approval (1 drum = 208 L)');
ok((await P(keeper, `/api/inventory/adjustments/${adj.id}/approve`, {})).s === 403, 'the keeper cannot approve adjustments');
ok((await P(ap1, `/api/inventory/adjustments/${adj.id}/approve`, { note: 'ok' })).s === 200, 'approver posts the adjustment');
ok((await P(ap1, `/api/inventory/adjustments/${adj.id}/approve`, {})).s === 400, 'an adjustment is posted once');
let I = (await G(keeper, `/api/inventory/items/${filt.id}`)).j.item;
ok(I.onHand === 10 && near(I.avgCost, 30), 'opening stock 10 @ 30');
ok((await P(keeper, '/api/inventory/adjustments', { warehouseId: W1.id, reason: 'فقد', lines: [{ catalogId: filt.id, qty: -11 }] })).s === 400, 'a loss larger than the stock is refused');

// ── issue: never negative, reason or work order, replay ─────────────────────────────────────────────────────────
const iss = (b) => P(keeper, '/api/inventory/issues', { warehouseId: W1.id, ...b });
ok((await iss({ target: 'Vehicle', targetId: V1.id, lines: [{ catalogId: filt.id, qty: 1 }] })).s === 400, 'issue to a truck without a work order or approved reason refused');
ok((await iss({ target: 'CostCenter', targetName: 'الإدارة', reason: 'استهلاك', lines: [{ catalogId: filt.id, qty: 11 }] })).s === 400, 'issue beyond the stock refused');
ok((await G(keeper, `/api/inventory/items/${filt.id}`)).j.item.onHand === 10, 'nothing moved after the refused issue');
const cid = uuid();
const i1 = (await iss({ target: 'CostCenter', targetName: 'مركز الصيانة', reason: 'استهلاك ورشة', clientId: cid, lines: [{ catalogId: filt.id, qty: 2 }] })).j;
const i1b = (await iss({ target: 'CostCenter', targetName: 'مركز الصيانة', reason: 'استهلاك ورشة', clientId: cid, lines: [{ catalogId: filt.id, qty: 2 }] })).j;
ok(i1.no && i1b.no === i1.no && i1.value === 60, `issue ${i1.no} at the average 2 × 30; the same client key posts once`);
ok((await G(keeper, `/api/inventory/items/${filt.id}`)).j.item.onHand === 8, 'stock after the issue 8');
ok((await iss({ target: 'CostCenter', targetName: 'x', reason: 'y', lines: [{ catalogId: srv.id, qty: 1 }] })).s === 400, 'a service has no stock to issue');

// ── requisition → approval ─────────────────────────────────────────────────────────────────────────────────────
const pr = (await P(req, '/api/purchasing/requests', { department: 'الصيانة', purpose: 'مخزون الصيانة', warehouseId: W1.id, lines: [{ catalogId: filt.id, unit: 'كرتون', qty: 3 }, { catalogId: oil.id, unit: 'برميل', qty: 2 }, { catalogId: batt.id, qty: 2 }, { description: 'خدمة معايرة', qty: 1 }] })).j;
ok(pr.no?.startsWith('PR-') && pr.lines.length === 4 && pr.statusLabel === 'مسودة', `requester drafts ${pr.no}`);
ok((await P(req, `/api/purchasing/requests/${pr.id}/approve`, {})).s === 403, 'the requester cannot approve');
ok((await P(req, `/api/purchasing/requests/${pr.id}/submit`)).s === 200, 'requester submits');
ok((await P(ap1, `/api/purchasing/requests/${pr.id}/reject`, {})).s === 400, 'rejecting needs a reason');
ok((await P(ap1, `/api/purchasing/requests/${pr.id}/approve`, { note: 'ok' })).s === 200, 'approver approves the requisition');
ok((await G(req, '/api/purchasing/orders')).s === 403, 'the requester does not see purchase orders');
ok((await G(req, '/api/purchasing/requests')).j.every(r => r.createdById === (pr.createdById)), 'the requester sees his own requisitions only');

// ── RFQ → quotations → comparison → award ──────────────────────────────────────────────────────────────────────
const rfq = (await P(buyer, '/api/purchasing/rfqs', { title: `قطع ${tag}`, requestIds: [pr.id], supplierIds: [S1.id, S2.id] })).j;
ok(rfq.no?.startsWith('RFQ-') && rfq.lines.length === 4, `RFQ ${rfq.no} from the requisition lines`);
const pdf = await fetch(`${process.env.API || 'http://127.0.0.1:5004'}/api/purchasing/rfqs/${rfq.id}/pdf?supplierId=${S1.id}`, { headers: { authorization: 'Bearer ' + buyer } });
ok(pdf.status === 200 && (pdf.headers.get('content-type') || '').includes('pdf'), 'RFQ printable as PDF per supplier');
const sent = (await P(buyer, `/api/purchasing/rfqs/${rfq.id}/send`)).j;
ok(sent.manual?.length === 2, 'RFQ marked sent (no mail provider: both suppliers to be sent manually)');
const q = (s, prices) => P(buyer, `/api/purchasing/rfqs/${rfq.id}/quotes`, { supplierId: s, deliveryDays: 5, lines: prices.map((p, i) => ({ lineNo: i + 1, qty: [3, 2, 2, 1][i], unitPrice: p })) });
ok((await q(S1.id, [432, 3200, 700, 300])).s === 200 && (await q(S2.id, [480, 3300, 650, 350])).s === 200, 'quotations of both suppliers recorded');
ok((await P(buyer, `/api/purchasing/rfqs/${rfq.id}/quotes`, { supplierId: uuid(), deliveryDays: 1, lines: [{ lineNo: 1, qty: 1, unitPrice: 1 }] })).s === 400, 'a supplier not invited cannot quote');
const cmp = (await G(buyer, `/api/purchasing/rfqs/${rfq.id}`)).j;
const s1q = cmp.quotes.find(x => x.supplierId === S1.id);
ok(cmp.lowestQuoteId === s1q.id && s1q.subtotal === 9396 && cmp.comparison[2].offers.find(o => o.lowest).quoteId !== s1q.id, 'comparison sheet: lowest total marked, and the lowest price per line');
const award = (await P(buyer, `/api/purchasing/rfqs/${rfq.id}/award`, { quoteId: s1q.id })).j;
ok(award.no?.startsWith('PO-'), `award → draft ${award.no}`);
ok((await P(buyer, `/api/purchasing/rfqs/${rfq.id}/award`, { quoteId: s1q.id })).s === 400, 'an RFQ is awarded once');

// ── PO approval levels ─────────────────────────────────────────────────────────────────────────────────────────
const sub = (await P(buyer, `/api/purchasing/orders/${award.id}/submit`)).j;
ok(sub.requiredApprovals === 2, 'total above 10,000 needs two approvals');
ok((await P(buyer, `/api/purchasing/orders/${award.id}/approve`, {})).s === 403, 'the buyer cannot approve');
ok((await P(ap1, `/api/purchasing/orders/${award.id}/approve`, {})).j.status === 'PendingApproval', 'first approval: still pending');
ok((await P(ap1, `/api/purchasing/orders/${award.id}/approve`, {})).s === 400, 'the same approver cannot give the second level');
ok((await P(ap2, `/api/purchasing/orders/${award.id}/approve`, {})).j.status === 'Approved', 'second approver: approved');
ok((await G(ap1, `/api/purchasing/requests/${pr.id}`)).j.request.status === 'Ordered', 'requisition marked ordered');
const PO = (await G(buyer, `/api/purchasing/orders/${award.id}`)).j.order;
const ln = (cat) => PO.lines.find(l => l.catalogId === cat)?.lineNo;
ok(PO.total === 10805.4 && PO.vat === 1409.4, `PO total 9,396 + VAT 15 % = ${PO.total}`);

// ── goods receipt: partial, over-receipt refused, serials, replay ──────────────────────────────────────────────
ok((await P(keeper, '/api/purchasing/receipts', { purchaseOrderId: PO.id, lines: [{ poLineNo: ln(filt.id), qty: 4, rejectedQty: 0 }] })).s === 400, 'receiving more than ordered refused');
ok((await P(keeper, '/api/purchasing/receipts', { purchaseOrderId: PO.id, lines: [{ poLineNo: ln(filt.id), qty: 1, rejectedQty: 1 }] })).s === 400, 'a rejected quantity needs its reason');
const gcid = uuid();
const grnBody = { purchaseOrderId: PO.id, deliveryNote: 'DN-1', clientId: gcid, lines: [
  { poLineNo: ln(filt.id), qty: 2, rejectedQty: 1, rejectReason: 'كرتون تالف', bin: 'A-1', lotNo: 'L1' },
  { poLineNo: ln(oil.id), qty: 1, rejectedQty: 0, bin: 'A-2' },
  { poLineNo: ln(batt.id), qty: 2, rejectedQty: 0, serials: [`S${tag}1`, `S${tag}2`] },
  { poLineNo: PO.lines.find(l => !l.catalogId).lineNo, qty: 1, rejectedQty: 0 }] };
const grn = (await P(keeper, '/api/purchasing/receipts', grnBody)).j;
ok(grn.no?.startsWith('GRN-') && (await P(keeper, '/api/purchasing/receipts', grnBody)).j.id === grn.id, `draft ${grn.no}; the same client key returns it`);
ok((await P(buyer, `/api/purchasing/receipts/${grn.id}/post`)).s === 403, 'the buyer cannot post a receipt (receiving is the keeper)');
const posted = (await P(keeper, `/api/purchasing/receipts/${grn.id}/post`)).j;
ok(posted.status === 'Posted' && (await P(keeper, `/api/purchasing/receipts/${grn.id}/post`)).j.status === 'Posted', 'receipt posted; posting again changes nothing');
I = (await G(keeper, `/api/inventory/items/${filt.id}`)).j.item;
ok(I.onHand === 32 && near(I.avgCost, 34.5), `24 filters in at 36 (432 / 12): average (8 × 30 + 24 × 36) / 32 = ${I.avgCost}`);
const parts = (await G(keeper, `/api/inventory/items/${batt.id}`)).j.item;
ok(parts.onHand === 2, 'two batteries in stock as individual parts');
const PO2 = (await G(buyer, `/api/purchasing/orders/${PO.id}`)).j.order;
ok(PO2.status === 'PartiallyReceived' && PO2.lines.find(l => l.catalogId === filt.id).openQty === 1, 'PO partially received: one carton still open');
const evG = (await G(admin, `/api/inventory/events?sourceId=${grn.id}`)).j[0];
ok(evG?.event === 'goods_receipt' && near(evG.amount, 864 + 3200 + 1400 + 300) && evG.lines.some(l => l.role === 'grni' && l.credit === evG.amount) && evG.lines.some(l => l.role === 'inventory_expense' && l.debit === 300), 'goods_receipt event: inventory + service expense Dr = GRNI Cr');

// ── landed cost by weight ──────────────────────────────────────────────────────────────────────────────────────
const lc = (await P(buyer, '/api/purchasing/landed-costs', { goodsReceiptIds: [grn.id], method: 'Weight', charges: [{ kind: 'شحن', amount: 200 }] })).j;
ok(lc.no && lc.allocations.length === 3 && lc.allocations.reduce((s, a) => s + a.amount, 0) === 200 && lc.allocations.find(a => a.catalogId === batt.id).amount === 0, 'freight spread by weight on the stock lines (batteries have no weight → 0)');
const lcp = (await P(buyer, `/api/purchasing/landed-costs/${lc.id}/post`)).j;
const toOil = lcp.allocations.find(a => a.catalogId === oil.id);
ok(lcp.status === 'Posted' && toOil.toStock + toOil.toExpense === toOil.amount, 'landed cost posted (stock / expense split)');
I = (await G(keeper, `/api/inventory/items/${filt.id}`)).j.item;
ok(I.avgCost > 34.5, `filter average rises with its share of freight → ${I.avgCost}`);

// ── three-way match ────────────────────────────────────────────────────────────────────────────────────────────
const m = (lines, extra = {}) => ({ purchaseOrderId: PO.id, supplierInvoiceNo: `INV-${tag}`, invoiceDate: new Date().toISOString().slice(0, 10), lines, ...extra });
const chk = (await P(buyer, '/api/purchasing/match/check', m([{ poLineNo: ln(filt.id), qty: 3, unitPrice: 432 }]))).j;
ok(chk.matched === false && chk.lines[0].state === 'QtyOverInvoiced', 'invoicing 3 cartons with 2 received: not matched');
ok((await P(buyer, '/api/purchasing/matches', m([{ poLineNo: ln(filt.id), qty: 3, unitPrice: 432 }], { overrideReason: 'x' }))).s === 400, 'an invoice for goods not received is refused even with a reason');
ok((await P(buyer, '/api/purchasing/match/check', m([{ poLineNo: ln(filt.id), qty: 2, unitPrice: 445 }]))).j.lines[0].state === 'PriceVariance', 'price 3 % above the PO: price variance');
const mt = (await P(buyer, '/api/purchasing/matches', m([{ poLineNo: ln(filt.id), qty: 2, unitPrice: 432 }, { poLineNo: ln(oil.id), qty: 1, unitPrice: 3200 }]))).j;
ok(mt.matched === true && mt.total === 4673.6, `supplier invoice matched (4,064 + VAT) = ${mt.total}`);
ok((await P(buyer, '/api/purchasing/matches', m([{ poLineNo: ln(filt.id), qty: 2, unitPrice: 432 }, { poLineNo: ln(oil.id), qty: 1, unitPrice: 3200 }]))).j.id === mt.id, 'sending the same match again returns the first (recorded once)');
ok((await P(buyer, '/api/purchasing/matches', m([{ poLineNo: ln(batt.id), qty: 1, unitPrice: 700 }]))).s === 400, 'the same supplier invoice number is recorded once');
const basis = (await G(ap1, `/api/purchasing/orders/${PO.id}/match-basis`)).j;
ok(basis.lines.find(l => l.lineNo === ln(filt.id)).openToInvoice === 0 && basis.lines.find(l => l.lineNo === ln(batt.id)).openToInvoice === 2, 'match basis for accounting: what is still open to invoice');
ok((await G(admin, `/api/inventory/events?ev=supplier_invoice_matched`)).j.some(e => e.sourceId === mt.id && e.lines.some(l => l.role === 'accounts_payable' && l.credit === 4673.6)), 'supplier_invoice_matched event: GRNI + VAT Dr = AP Cr');

// ── purchase return ────────────────────────────────────────────────────────────────────────────────────────────
const gl = posted.lines.find(l => l.catalogId === filt.id);
ok((await P(keeper, '/api/purchasing/returns', { goodsReceiptId: grn.id, reason: 'عيب', lines: [{ grnLineNo: gl.lineNo, qty: 3 }] })).s === 400, 'returning more than received refused');
const bl = posted.lines.find(l => l.catalogId === batt.id);
ok((await P(keeper, '/api/purchasing/returns', { goodsReceiptId: grn.id, reason: 'عيب', lines: [{ grnLineNo: bl.lineNo, qty: 1, partIds: [uuid()] }] })).s === 400, 'a serial part not from this receipt cannot be returned');
const ret = (await P(keeper, '/api/purchasing/returns', { goodsReceiptId: grn.id, reason: 'عيب تصنيع', lines: [{ grnLineNo: bl.lineNo, qty: 1, partIds: [bl.partIds[0]] }] })).j;
ok(ret.no?.startsWith('PRT-') && ret.value === 700, `purchase return ${ret.no} at the purchase price 700`);
ok((await G(keeper, `/api/inventory/items/${batt.id}`)).j.item.onHand === 1 && (await G(buyer, `/api/purchasing/orders/${PO.id}`)).j.order.lines.find(l => l.catalogId === batt.id).openQty === 1, 'battery stock 1; the PO line is open again for the returned one');

const dupG = (await P(keeper, '/api/purchasing/receipts', { purchaseOrderId: PO.id, lines: [{ poLineNo: ln(batt.id), qty: 1, rejectedQty: 0, serials: [`S${tag}2`] }] })).j;
ok(dupG.id && (await P(keeper, `/api/purchasing/receipts/${dupG.id}/post`)).s === 400 && (await P(keeper, `/api/purchasing/receipts/${dupG.id}/cancel`)).s === 200, 'a serial already in stock cannot be received again (the draft is cancelled)');

// ── transfer in transit, shortage → adjustment ─────────────────────────────────────────────────────────────────
const tr = (await P(keeper, '/api/inventory/transfers', { fromWarehouseId: W1.id, toWarehouseId: W2.id, lines: [{ catalogId: filt.id, qty: 1, unit: 'كرتون' }, { catalogId: oil.id, qty: 40 }] })).j;
ok(tr.no?.startsWith('TRF-') && tr.lines[0].qty === 12, `transfer ${tr.no} drafted in base units (1 carton = 12)`);
ok((await P(keeper, `/api/inventory/transfers/${tr.id}/receive`, {})).s === 400, 'a draft cannot be received');
const sh = (await P(keeper, `/api/inventory/transfers/${tr.id}/ship`)).j;
ok(sh.status === 'InTransit', 'shipped: in transit');
const stockOf = async (w, c) => (await G(keeper, `/api/inventory/stock?warehouseId=${w}`)).j.rows.find(r => r.catalogId === c)?.qty ?? 0;
ok(await stockOf(W1.id, filt.id) === 20 && (await G(keeper, `/api/inventory/items/${filt.id}`)).j.item.onHand === 32, 'source down by 12, company stock unchanged (in transit)');
const rc = (await P(keeper, `/api/inventory/transfers/${tr.id}/receive`, { lines: [{ lineNo: 1, receivedQty: 11, note: 'حبة ناقصة' }, { lineNo: 2, receivedQty: 40 }] })).j;
ok(rc.status === 'Received' && rc.shortageAdjustmentId && await stockOf(W2.id, filt.id) === 11, 'received 11 of 12: the shortage becomes an adjustment');
ok((await P(ap1, `/api/inventory/adjustments/${rc.shortageAdjustmentId}/reject`, { note: 'x' })).s === 400, 'a transit shortage cannot be rejected');
ok((await P(ap1, `/api/inventory/adjustments/${rc.shortageAdjustmentId}/approve`, {})).s === 200 && (await G(keeper, `/api/inventory/items/${filt.id}`)).j.item.onHand === 31, 'shortage approved: the missing filter leaves the books');

// ── stocktake with freeze ──────────────────────────────────────────────────────────────────────────────────────
const st = (await P(keeper, '/api/inventory/stocktakes', { warehouseId: W1.id, blind: true })).j;
ok(st.no?.startsWith('STK-') && st.lines.every(l => l.bookQty === null), `stocktake ${st.no}: blind sheet hides the book quantity from the counter`);
ok((await P(keeper, '/api/inventory/stocktakes', { warehouseId: W1.id })).s === 400, 'one open stocktake per warehouse');
ok((await P(keeper, `/api/inventory/stocktakes/${st.id}/freeze`)).j.status === 'Frozen', 'warehouse frozen');
ok((await iss({ target: 'CostCenter', targetName: 'x', reason: 'y', lines: [{ catalogId: filt.id, qty: 1 }] })).s === 400, 'no issue from a frozen warehouse');
ok((await P(keeper, '/api/inventory/adjustments', { warehouseId: W1.id, reason: 'فقد', lines: [{ catalogId: oil.id, qty: -1 }] })).s === 400, 'no adjustment into a frozen warehouse');
const sheet = (await G(ap1, `/api/inventory/stocktakes/${st.id}`)).j.stocktake;
const counts = sheet.lines.map(l => ({ catalogId: l.catalogId, countedQty: l.catalogId === oil.id ? l.bookQty - 5 : l.bookQty }));
ok((await P(keeper, `/api/inventory/stocktakes/${st.id}/submit`)).s === 400, 'cannot submit before every item is counted');
ok((await PUT(keeper, `/api/inventory/stocktakes/${st.id}/counts`, { lines: counts })).s === 200 && (await P(keeper, `/api/inventory/stocktakes/${st.id}/submit`)).j.differences === 1, 'counts entered; submitted with one difference');
ok((await P(keeper, `/api/inventory/stocktakes/${st.id}/approve`, {})).s === 403, 'the keeper cannot approve the count');
const sta = (await P(ap1, `/api/inventory/stocktakes/${st.id}/approve`, { note: 'ok' })).j;
ok(sta.status === 'Approved' && sta.adjustmentId, 'count approved: one posted adjustment for the variance');
ok(await stockOf(W1.id, oil.id) === sheet.lines.find(l => l.catalogId === oil.id).bookQty - 5, 'oil balance corrected by −5');
ok((await G(keeper, '/api/inventory/warehouses')).j.find(w => w.id === W1.id).frozenBy === null, 'warehouse released');
const card = (await G(keeper, `/api/inventory/items/${oil.id}/card?warehouseId=${W1.id}`)).j;
ok(card.rows.length >= 4 && card.closing === card.current, `stock card of oil in ${W1.name}: ${card.rows.length} rows, closing = current balance`);

// ── workshop ───────────────────────────────────────────────────────────────────────────────────────────────────
const plan = (await P(tech, '/api/maintenance/plans', { name: `10,000 كم ${tag}`, vehicleId: V1.id, everyKm: 10000, everyDays: 180, lastKm: 0, lastDate: '2026-01-01', parts: [{ catalogId: kit.id, qty: 1 }] })).j;
ok(plan.id && (await G(tech, '/api/maintenance/plans?due=true')).j.some(p => p.id === plan.id), 'preventive plan overdue by days shows in the due list');
const job = (await P(tech, '/api/maintenance/work-orders', { vehicleId: V1.id, type: 'صيانة دورية', complaint: 'صيانة دورية وصوت فرامل', planId: plan.id })).j;
ok(/^WO-\d{5}$/.test(job.no), `job card ${job.no} opened`);
ok((await P(tech, '/api/inventory/issues', { warehouseId: W2.id, target: 'WorkOrder', targetId: job.id, lines: [{ catalogId: kit.id, qty: 1 }] })).s === 403, 'the workshop cannot issue from the warehouse itself');
const ki = (await P(keeper, '/api/inventory/issues', { warehouseId: W2.id, target: 'WorkOrder', targetId: job.id, lines: [{ catalogId: kit.id, qty: 1 }] })).j;
ok(ki.lines?.length === 2 && ki.lines.every(l => l.kitId === kit.id), 'the kit issues its components (filter + 20 L oil) to the work order');
ok((await P(tech, `/api/maintenance/work-orders/${job.id}/labour`, { technician: 'سعيد', hours: 2, rate: 80 })).s === 200 && (await P(tech, `/api/maintenance/work-orders/${job.id}/external`, { vendor: 'ورشة الفرامل', description: 'خرط', cost: 150 })).s === 200, 'technician time and external work recorded');
ok((await P(tech, `/api/maintenance/work-orders/${job.id}/close`, {})).s === 400, 'closing needs the diagnosis');
await PUT(tech, `/api/maintenance/work-orders/${job.id}`, { diagnosis: 'تآكل فحمات', stage: 'QualityCheck' });
ok((await P(tech, `/api/maintenance/work-orders/${job.id}/close`, { note: 'تم' })).s === 200, 'job card closed');
const jd = (await G(tech, `/api/maintenance/work-orders/${job.id}`)).j.job;
ok(jd.labourCost === 160 && jd.externalCost === 150 && jd.partsCost > 0 && near(jd.total, jd.partsCost + 310), `job cost parts ${jd.partsCost} + labour 160 + external 150`);
ok((await G(tech, `/api/maintenance/plans?vehicleId=${V1.id}`)).j.find(p => p.id === plan.id).due === 'Ok', 'closing the job restarts the plan');
const hist = (await G(tech, `/api/maintenance/vehicles/${V1.id}/history`)).j;
ok(hist.jobs.some(j => j.id === job.id) && hist.totals.labour >= 160, 'vehicle maintenance history and cost');
const truck = (await G(admin, `/api/custody/workorders/${job.id}`)).j;
ok(truck.laborCost === 310 && truck.partsCost === jd.partsCost, 'the custody truck file reads the same job cost (labour + external, parts issued)');

// ── reports ────────────────────────────────────────────────────────────────────────────────────────────────────
const val = (await G(ap1, '/api/inventory/reports/valuation')).j;
ok(val.method === 'WeightedAverage' && val.data.rows.some(r => r.catalogId === filt.id), 'valuation report at the weighted average');
ok((await G(wview, '/api/inventory/reports/valuation')).s === 403, 'valuation needs cost rights');
ok((await G(keeper, '/api/inventory/reports/reorder')).j.rows.some(r => r.catalogId === batt.id && r.onOrder === 1), 'reorder report: battery below its level, 1 on order');
ok((await G(keeper, '/api/inventory/reports/slow-moving?days=30')).s === 200, 'slow-moving report');
const perf = (await G(ap1, '/api/purchasing/reports/supplier-performance')).j.find(x => x.supplierId === S1.id);
ok(perf?.kpi.orders === 1 && perf.kpi.rejectPct > 0 && perf.kpi.returnsValue === 700, 'supplier performance: orders, rejected share, returns');
ok((await G(tech, '/api/maintenance/reports/costs')).j.rows.some(r => r.vehicleId === V1.id), 'maintenance cost report per vehicle');

// ── module switch, isolation ───────────────────────────────────────────────────────────────────────────────────
ok((await PUT(admin, '/api/settings/modules', { modules: { purchasing: false }, reason: 'اختبار' })).s === 200 && (await G(buyer, '/api/purchasing/orders')).s === 403, 'purchasing module off: its endpoints refuse');
ok((await G(keeper, '/api/inventory/items')).s === 200, 'warehouses stay on while purchasing is off');
ok((await PUT(admin, '/api/settings/modules', { modules: { purchasing: true }, reason: 'اختبار' })).s === 200 && (await G(buyer, '/api/purchasing/orders')).s === 200, 'module back on');
ok(!(await G(gulf, '/api/inventory/items')).j.rows.some(r => r.id === filt.id), 'another company does not see our items');
ok((await G(gulf, `/api/purchasing/orders/${PO.id}`)).s === 404 && (await G(gulf, `/api/inventory/stocktakes/${st.id}`)).s === 404 && (await P(gulf, `/api/purchasing/receipts/${grn.id}/post`)).s === 404, 'another company cannot open or post our documents');
ok((await P(gulf, '/api/inventory/issues', { warehouseId: W1.id, target: 'CostCenter', targetName: 'x', reason: 'y', lines: [{ catalogId: filt.id, qty: 1 }] })).s === 404, 'another company cannot issue from our warehouse');

// ── «مركز الخدمة»: an external customer's vehicle from check-in to invoice ───────────────────────────────────────
const M = async (kind, code, name, parentId) => (await P(tech, '/api/workshop/masters', { kind, code: `${code}${tag}`, name, parentId })).j.id;
const brand = await M('Brand', 'B', `ماركة ${tag}`), model = await M('Model', 'M', `موديل ${tag}`, brand), fault = await M('FaultCode', 'F', `تسريب ${tag}`);
ok(brand && model && fault, 'service-center master data: brand, model under it, fault code');
ok((await P(tech, '/api/workshop/masters', { kind: 'Model', code: `X${tag}`, name: 'بلا ماركة' })).s === 400, 'a model needs its brand');
const wt = (await P(tech, '/api/workshop/technicians', { name: `فني ${tag}`, hourlyCost: 40 })).j;
const svc = (await P(tech, '/api/workshop/service-types', { code: `S${tag}`, name: 'إصلاح', labourRate: 200, stdHours: 1 })).j;
ok(wt.id && svc.id, 'technician (cost 40/h) and service type (200/h)');
const ci = uuid();
const checkIn = { customer: { name: `عميل ${tag}`, phone: `05${Date.now().toString().slice(-8)}`, vatNo: '300000000000003' }, vehicle: { plate: `ط ${tag}`, brandId: brand, modelId: model }, km: 50000, complaint: 'تسريب زيت', faultCodeIds: [fault], technicianId: wt.id, clientId: ci };
const wj = (await P(tech, '/api/workshop/jobs', checkIn)).j;
ok(wj.no?.startsWith('SJ-') && wj.stage === 'CheckedIn' && wj.customer === `عميل ${tag}`, `check-in with a new customer and vehicle: ${wj.no}`);
ok((await P(tech, '/api/workshop/jobs', checkIn)).j.id === wj.id, 'the same check-in re-sent opens no second job');
ok((await P(tech, '/api/workshop/jobs', { ...checkIn, customer: null, customerId: wj.customerId, vehicle: null, vehicleId: wj.vehicleId, clientId: uuid() })).s === 400, 'one open job per vehicle');
ok((await P(tech, `/api/workshop/jobs/${wj.id}/start`)).s === 400, 'no work before the customer approves');
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1]), Buffer.alloc(200, 7), Buffer.from([0xFF, 0xD9])]);
const up = async (buf, type, name) => { const f = new FormData(); f.append('file', new Blob([buf], { type }), name); f.append('kind', 'checkin'); const r = await fetch((process.env.API || 'http://127.0.0.1:5004') + `/api/workshop/jobs/${wj.id}/photos`, { method: 'POST', headers: { authorization: 'Bearer ' + tech }, body: f }); return { s: r.status, j: await r.json().catch(() => ({})) } };
const ph = await up(jpeg, 'image/jpeg', 'car.jpg');
ok(ph.s === 200 && (await up(Buffer.from('%PDF-1.4\n%%EOF\n'), 'image/jpeg', 'x.jpg')).s === 400, 'check-in photo stored; a non-image refused whatever its name');
const phr = await fetch((process.env.API || 'http://127.0.0.1:5004') + `/api/workshop/jobs/${wj.id}/photos/${ph.j.id}`, { headers: { authorization: 'Bearer ' + tech } });
ok(phr.status === 200 && phr.headers.get('content-type') === 'image/jpeg', 'the photo downloads');
const est = (await PUT(tech, `/api/workshop/jobs/${wj.id}/estimate`, { lines: [{ kind: 'Labour', serviceTypeId: svc.id, qty: 2 }, { kind: 'Part', catalogId: filt.id, qty: 2, unitPrice: 60 }, { kind: 'External', description: 'خرط', qty: 1, unitPrice: 100 }] })).j;
ok(est.stage === 'Estimated' && est.subtotal === 620 && near(est.vat, 93) && near(est.total, 713), `estimate: 2 h × 200 + 2 × 60 + 100 = 620 + VAT 93`);
ok((await P(tech, `/api/workshop/jobs/${wj.id}/approval`, { approved: true, by: 'العميل' })).s === 400, 'the estimate is sent before the customer answers');
await P(tech, `/api/workshop/jobs/${wj.id}/send`);
ok((await P(tech, `/api/workshop/jobs/${wj.id}/approval`, { approved: true, by: 'العميل', method: 'هاتفي' })).j.stage === 'Approved', 'customer approves by phone');
ok((await P(tech, `/api/workshop/jobs/${wj.id}/start`)).j.stage === 'InProgress', 'work starts');
const before = (await G(keeper, `/api/inventory/items/${filt.id}`)).j.item.onHand;
const pc = uuid();
ok((await P(tech, `/api/workshop/jobs/${wj.id}/parts`, { warehouseId: W1.id, lines: [{ catalogId: filt.id, qty: 2 }], clientId: pc })).s === 403, 'issuing parts also needs warehouse rights');
ok((await P(admin, `/api/workshop/jobs/${wj.id}/parts`, { warehouseId: W1.id, lines: [{ catalogId: filt.id, qty: 2 }], clientId: pc })).s === 200
  && (await P(admin, `/api/workshop/jobs/${wj.id}/parts`, { warehouseId: W1.id, lines: [{ catalogId: filt.id, qty: 2 }], clientId: pc })).s === 200, 'parts issued (re-sent once more)');
ok((await G(keeper, `/api/inventory/items/${filt.id}`)).j.item.onHand === before - 2, `stock down by 2 once (${before} → ${before - 2})`);
// a zero-cost part (no accounting event): re-sending the same issue still issues it once (idempotency on the job, not on the event)
const washer = (await item({ code: `WS0-${tag}`, name: `حلقة بلا تكلفة ${tag}`, categoryId: catC.id })).j;
const zAdj = (await P(keeper, '/api/inventory/adjustments', { warehouseId: W1.id, reason: 'عينات مجانية', lines: [{ catalogId: washer.id, qty: 5, unitCost: 0 }] })).j;
await P(ap1, `/api/inventory/adjustments/${zAdj.id}/approve`, { note: 'ok' });
const zc = uuid(), zBody = { warehouseId: W1.id, lines: [{ catalogId: washer.id, qty: 1 }], clientId: zc };
const z1 = await P(admin, `/api/workshop/jobs/${wj.id}/parts`, zBody), z2 = await P(admin, `/api/workshop/jobs/${wj.id}/parts`, zBody);
ok(z1.s === 200 && z2.s === 200 && (await G(keeper, `/api/inventory/items/${washer.id}`)).j.item.onHand === 4 && z2.j.parts.filter(x => x.catalogId === washer.id).length === 1,
  'zero-cost part issued and re-sent with the same clientId: issued once (stock 5 → 4, one part line)');
await P(tech, `/api/workshop/jobs/${wj.id}/time`, { technicianId: wt.id, hours: 2.5 });
await P(tech, `/api/workshop/jobs/${wj.id}/external`, { vendor: 'مخرطة', description: 'خرط', cost: 60 });
ok((await P(tech, `/api/workshop/jobs/${wj.id}/qc`, { passed: false })).s === 400, 'failing QC needs a note');
ok((await P(tech, `/api/workshop/jobs/${wj.id}/qc`, { passed: false, note: 'تسريب بسيط' })).j.stage === 'InProgress', 'QC failed: back to work');
ok((await P(tech, `/api/workshop/jobs/${wj.id}/deliver`, {})).s === 400, 'no delivery before QC passes');
ok((await P(tech, `/api/workshop/jobs/${wj.id}/qc`, { passed: true })).j.stage === 'Ready', 'QC passed: ready');
const dl = (await P(tech, `/api/workshop/jobs/${wj.id}/deliver`, { deliveredTo: 'العميل', km: 50010 })).j;
const dl2 = (await P(tech, `/api/workshop/jobs/${wj.id}/deliver`, {})).j;
ok(dl.stage === 'Delivered' && dl.invoiceNo?.startsWith('WSI-') && dl2.invoiceNo === dl.invoiceNo, `delivered with invoice ${dl.invoiceNo}; re-sent: same invoice`);
const wev = (await G(admin, `/api/inventory/events?sourceId=${wj.id}`)).j;
const inv = wev.filter(e => e.event === 'workshop_invoice');
const role = (r) => inv[0]?.lines.find(l => l.role === r);
ok(inv.length === 1 && near(inv[0].amount, 713) && near(role('accounts_receivable')?.debit, 713) && near(role('service_revenue')?.credit, 500) && near(role('parts_revenue')?.credit, 120) && near(role('output_vat')?.credit, 93),
  'one workshop_invoice event: receivable 713 Dr = service 500 + parts 120 + VAT 93 Cr');
const wIss = wev.filter(e => e.event === 'stock_issue');
ok(wIss.length === 1 && wIss[0].lines.some(l => l.role === 'cost_of_service' && l.debit > 0), 'one stock_issue event for the parts (cost of service Dr, inventory Cr)');
ok(near(inv[0].lines.find(l => l.role === 'accounts_receivable')?.debit, 713) && inv[0].lines.every(l => l.customerId && l.wsCustomerId === wj.customerId),
  'the invoice lines carry the books\' customer (CustomerId, as on a ledger line) and the service-center customer (WsCustomerId)');

// ── the events in the books (docs/ACCOUNTING.md §6ج): waiting before accounting is set up; «ترحيل المعلق» posts each once ─────────────
{
  const acctOn = (await G(admin, '/api/accounting/status')).j?.initialized;
  if (!acctOn) {
    const evs0 = (await G(admin, '/api/accounting/inventory-events')).j;
    ok(evs0.rows.length > 0 && evs0.rows.every(r => r.status === 'pending-gl'), `accounting not set up: ${evs0.rows.length} inventory events wait «بانتظار الدفاتر» (backlog)`);
    ok((await P(admin, '/api/accounting/setup', { postingFrom: new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10), yearStartMonth: 1 })).s === 200, 'accounting set up (default chart with inventory, GRNI and service-center accounts)');
  }
  ok((await P(keeper, '/api/accounting/inventory-events/post-pending')).s === 403, 'the warehouse keeper cannot post to the books (403)');
  const pp = await P(admin, '/api/accounting/inventory-events/post-pending');
  ok(pp.s === 200 && pp.j.remaining === 0, `the backlog posted in order (${pp.j?.posted} events, ${pp.j?.remaining} left)`, pp.j);
  ok((await P(admin, '/api/accounting/inventory-events/post-pending')).j.posted === 0, 'posting the backlog again posts nothing (one entry per event)');
  const entry = async (ev, sid) => {
    const e = (await G(admin, `/api/inventory/events?sourceId=${sid}`)).j.find(x => x.event === ev);
    const rows = (await G(admin, `/api/accounting/journal?q=${encodeURIComponent(e?.postedRef ?? '-')}`)).j?.rows?.filter(r => r.no === e?.postedRef) ?? [];
    return { e, rows, lines: rows[0] ? (await G(admin, `/api/accounting/journal/${rows[0].id}`)).j.lines : [] };
  };
  const sum = (ls, code, f) => ls.filter(l => l.code === code).reduce((x, l) => x + l[f], 0);
  const g = await entry('goods_receipt', grn.id);
  ok(g.e?.glStatus === 'posted' && g.rows.length === 1 && near(sum(g.lines, '2125', 'credit'), evG.amount) && near(sum(g.lines, '1145', 'debit') + sum(g.lines, '5150', 'debit'), evG.amount) && sum(g.lines, '2120', 'credit') === 0,
    `goods receipt ${grn.no} → ${g.e?.postedRef}: Dr inventory / expense · Cr GRNI ${evG.amount} — no payable`, g.lines.map(l => [l.code, l.debit, l.credit]));
  const mm = await entry('supplier_invoice_matched', mt.id);
  ok(mm.rows.length === 1 && near(sum(mm.lines, '2120', 'credit'), 4673.6) && near(sum(mm.lines, '1150', 'debit'), 609.6) && mm.lines.filter(l => l.code === '2120').every(l => l.party),
    `supplier invoice ${mt.supplierInvoiceNo ?? ''} → ${mm.e?.postedRef}: Dr GRNI + variance + input VAT 609.60 · Cr AP 4,673.60 on the supplier`, mm.lines.map(l => [l.code, l.debit, l.credit, l.party]));
  // exactly ONE path creates the payable: across every inventory entry, AP credits = the matched supplier invoices only
  const allEv = (await G(admin, '/api/accounting/inventory-events')).j.rows;
  const apEv = allEv.filter(r => r.event !== 'supplier_invoice_matched');
  let apElsewhere = 0;
  for (const r of apEv.filter(r => r.entryNo).slice(0, 40)) { const x = (await G(admin, `/api/accounting/journal?q=${encodeURIComponent(r.entryNo)}`)).j?.rows?.find(j => j.no === r.entryNo); if (x) apElsewhere += sum((await G(admin, `/api/accounting/journal/${x.id}`)).j.lines, '2120', 'credit') }
  ok(apElsewhere === 0, 'one payable path: GRN, landed cost, issues and adjustments credit no supplier payable (only the matched invoice does)');
  const wsE = await entry('workshop_invoice', wj.id);
  ok(wsE.rows.length === 1 && near(sum(wsE.lines, '1110', 'debit'), 713) && wsE.lines.find(l => l.code === '1110')?.customerId && near(sum(wsE.lines, '4180', 'credit'), 500) && near(sum(wsE.lines, '4185', 'credit'), 120) && near(sum(wsE.lines, '2160', 'credit'), 93),
    `workshop invoice ${dl.invoiceNo} posted once (${wsE.e?.postedRef}): AR 713 on the linked customer = service 500 + parts 120 + VAT 93`, wsE.lines.map(l => [l.code, l.debit, l.credit]));
  const tb = (await G(admin, '/api/accounting/reports/trial-balance')).j;
  ok(tb?.balanced === true, `trial balance balanced after the purchasing, warehouse and service-center scenarios (${tb?.totals?.closeDebit} = ${tb?.totals?.closeCredit})`);
  const ei = await G(tech, `/api/workshop/jobs/${wj.id}/einvoice`);
  ok(ei.s === 200 && ei.j.issued === true, 'the service-center job has its e-invoicing card (sent to «فاتورة» when the company e-invoices; docs/ZATCA.md)', ei.j);
}
const wd = (await G(tech, `/api/workshop/jobs/${wj.id}`)).j.job;
ok(near(wd.costTotal, wd.parts[0].cost + 100 + 60) && near(wd.margin, 620 - wd.costTotal), `job margin: 620 − (parts ${wd.parts[0].cost} + labour 100 + external 60) = ${wd.margin}`);
const back = (await P(tech, '/api/workshop/jobs', { customerId: wj.customerId, vehicleId: wj.vehicleId, km: 50500, complaint: 'رجع التسريب', faultCodeIds: [fault], clientId: uuid() })).j;
ok(back.no && (await P(tech, '/api/workshop/jobs', { customerId: wj.customerId, vehicleId: wj.vehicleId, km: 100, complaint: 'عداد أقل', clientId: uuid() })).s === 400, 'the vehicle comes back (an odometer below the last reading is refused)');
const wr = (await G(tech, '/api/workshop/reports')).j;
ok(wr.jobs.some(j => j.id === wj.id && near(j.revenue, 620)) && wr.byTechnician.some(t => t.technicianId === wt.id && t.hours === 2.5 && near(t.billedHours, 2) && near(t.productivityPct, 80)), 'reports: revenue per job, technician productivity 2 billed ÷ 2.5 worked = 80%');
ok(wr.repeatFaults.some(r => r.vehicleId === wj.vehicleId && r.repeatedFaults.some(f => f.times === 2) && r.comebacks30 === 1), 'repeat-fault report: same fault code twice, came back within 30 days');
ok((await P(tech, `/api/workshop/jobs/${back.id}/cancel`, { reason: 'العميل سحب المركبة' })).j.stage === 'Cancelled', 'a job without parts can be cancelled');
ok((await G(wview, '/api/workshop/jobs')).s === 403 && (await G(gulf, `/api/workshop/jobs/${wj.id}`)).s === 404 && !(await G(gulf, '/api/workshop/customers')).j.some(c => c.id === wj.customerId), 'no workshop rights → 403; another company sees neither the job nor the customer');
ok((await PUT(admin, '/api/settings/modules', { modules: { workshop: false }, reason: 'اختبار' })).s === 200 && (await G(tech, '/api/workshop/jobs')).s === 403, 'workshop module off: its endpoints refuse');
ok((await G(tech, '/api/maintenance/work-orders')).s === 200, 'the fleet workshop stays on');
await PUT(admin, '/api/settings/modules', { modules: { workshop: true }, reason: 'اختبار' });
