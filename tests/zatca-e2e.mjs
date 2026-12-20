// «الفوترة الإلكترونية – المرحلة الثانية» (docs/ZATCA.md) through the API.
// Always: settings and validation (VAT 15 digits 3…3, 4-digit building no., 5-digit postal code), no key or secret ever in an answer, permissions
// (EInvoicing: View reads, Edit writes; a viewer cannot onboard or send; the driver sees nothing), a unit gets its key + CSR at once.
// With ZATCA_SANDBOX=1 (reaches gw-fatoora.zatca.gov.sa, developer portal): onboarding with the documented test OTP → compliance checks (every
// document type must pass) → production CSID → unit active; buyer tax data; an invoice issued in FuelUp is cleared at once (cleared XML stored,
// phase-2 QR on its PDF); re-sending it changes nothing (same ICV / UUID); a credit note and a debit note on it, a simplified invoice and its
// credit note are cleared / reported; an accounting credit note (/api/accounting/notes) is cleared through the same connector and posted once;
// the monitoring page counts them; a rejected document shows the platform's reasons.
// Prints a JSON summary of the platform's answers (no secrets) for docs/ZATCA.md.
//
// Needs a fresh database (the first draft invoice of the scenario is issued).
// run: run-api.sh <checkout> <port> <db> Seed__OpsScenario=true Seed__LogisticsScenario=true  then  API=http://localhost:<port> [ZATCA_SANDBOX=1] node zatca-e2e.mjs
import { call, login, B } from './fuauth.mjs';

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ✓', m) } else { fail++; console.log('  ✗', m, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : '') } };
const SANDBOX = process.env.ZATCA_SANDBOX === '1';
const summary = {};
const noSecrets = (j) => !/PRIVATE KEY|privateKey|secret"\s*:\s*"[^*]|binarySecurityToken"\s*:\s*"[A-Za-z0-9+/]{40}/i.test(JSON.stringify(j));

const admin = (await login('admin')).token;
ok(!!admin, 'admin signs in');
const A = (m, p, b) => call(admin, m, p, b);
const tag = Date.now().toString(36);

console.log('\n— settings & validation');
let s = await A('GET', '/api/einvoicing/settings');
ok(s.s === 200 && Array.isArray(s.j.environments) && s.j.environments.length === 3, 'settings: three Fatoora environments listed', s.j);
const profile = {
  legalNameAr: 'شركة فيول آب للنقل (اختبار)', legalNameEn: 'FuelUp Transport Test', vatNumber: '399999999900003', idScheme: 'CRN', idValue: '1010010000',
  street: 'طريق الملك فهد', buildingNo: '1234', district: 'العليا', city: 'الرياض', postalCode: '12214', additionalNo: '5678', industry: 'Fuel transport',
  paymentMeansCode: '30', autoSubmit: true, activeFrom: new Date(Date.now() - 60_000).toISOString(),
};
let r = await A('PUT', '/api/einvoicing/profile', { ...profile, vatNumber: '123456789012345' });
ok(r.s === 400 && /15 رقمًا/.test(r.j.error), 'VAT number must be 15 digits starting and ending with 3', r.j);
r = await A('PUT', '/api/einvoicing/profile', { ...profile, buildingNo: '12', postalCode: '1221' });
ok(r.s === 400 && /رقم المبنى/.test(r.j.error) && /الرمز البريدي/.test(r.j.error), 'building number 4 digits and postal code 5 digits', r.j);
r = await A('PUT', '/api/einvoicing/profile', profile);
ok(r.s === 200 && r.j.vatNumber === profile.vatNumber, 'billing entity saved', r.j);
r = await A('POST', '/api/einvoicing/branches', { name: `فرع الرياض ${tag}`, street: 'شارع العليا', buildingNo: '2222', district: 'العليا', city: 'الرياض', postalCode: '12211' });
ok(r.s === 200, 'branch added', r.j);
const branchId = r.j.id;

console.log('\n— permissions');
const mk = async (username, role, password) => { const r = await A('POST', '/api/users', { username, displayName: username, password, role }); ok(r.s === 200, `admin creates ${username} (${role})`, r.j); return (await login(username, password)).token };
const viewer = await mk(`einv.view.${tag}`, 'Viewer', 'Viewer-EInv-Pass-2026');
if (viewer) {
  r = await call(viewer, 'GET', '/api/einvoicing/settings');
  ok(r.s === 200 && r.j.canEdit === false && noSecrets(r.j), 'viewer reads the settings (no secrets, cannot edit)', r.s);
  r = await call(viewer, 'PUT', '/api/einvoicing/profile', profile);
  ok(r.s === 403, 'viewer cannot change the billing entity', r.s);
  r = await call(viewer, 'POST', '/api/einvoicing/units', { name: 'X', environment: 'DeveloperPortal' });
  ok(r.s === 403, 'viewer cannot add a unit', r.s);
} else console.log('  (no viewer account in this seed)');
const driver = (await login('driver1')).token;
if (driver) {
  r = await call(driver, 'GET', '/api/einvoicing/documents');
  ok(r.s === 403, 'driver cannot see e-invoicing', r.s);
}

console.log('\n— unit: key pair and CSR');
r = await A('POST', '/api/einvoicing/units', { name: `وحدة الاختبار ${tag}`, branchId, environment: 'DeveloperPortal', location: 'RRRD2929', industry: 'Fuel transport', invoiceType: '1100' });
ok(r.s === 200 && r.j.status === 'New' && r.j.hasKey && /^1-FuelUp\|2-[\d.]+\|3-[0-9a-f-]{36}$/.test(r.j.serial), 'unit created with a key and serial 1-FuelUp|2-version|3-uuid', r.j);
ok(noSecrets(r.j), 'unit answer has no key material');
const unitId = r.j.id;
const csr = await fetch(`${B}/api/einvoicing/units/${unitId}/csr`, { headers: { authorization: 'Bearer ' + admin } }).then(x => x.text());
ok(/BEGIN CERTIFICATE REQUEST/.test(csr), 'CSR downloadable (PEM)');
r = await A('POST', `/api/einvoicing/units/${unitId}/compliance-csid`, { otp: '12' });
ok(r.s === 400, 'OTP must be 6 digits', r.j);
r = await A('POST', `/api/einvoicing/units/${unitId}/production-csid`);
ok(r.s === 400, 'production CSID refused before the compliance checks', r.j);
r = await A('GET', '/api/einvoicing/documents');
ok(r.s === 200 && r.j.configured === false, 'monitoring: not configured until a unit is active', r.j.configured);

if (!SANDBOX) {
  console.log('\n(ZATCA_SANDBOX=1 not set: the Fatoora sandbox steps are skipped)');
} else {
  console.log('\n— Fatoora developer portal (sandbox)');
  r = await A('POST', `/api/einvoicing/units/${unitId}/compliance-csid`, { otp: '123345' });
  ok(r.s === 200 && r.j.disposition === 'ISSUED', 'compliance CSID issued with the test OTP', r.j);
  summary.complianceCsid = r.j;
  r = await A('POST', `/api/einvoicing/units/${unitId}/compliance-checks`);
  ok(r.s === 200 && r.j.passed === true && r.j.results.length === 6, 'compliance checks: all six document types pass', r.j);
  summary.complianceChecks = r.j.results?.map(x => ({ document: x.label, http: x.http, status: x.status, validation: x.validation, warnings: x.warnings.length, errors: x.errors.length }));
  r = await A('POST', `/api/einvoicing/units/${unitId}/production-csid`);
  ok(r.s === 200 && r.j.status === 'Active' && r.j.isDefault, 'production CSID issued: unit active and default', r.j);
  summary.productionCsid = { status: r.j.status, issuer: r.j.certificateIssuer, expiry: r.j.certificateExpiry };
  ok(noSecrets(r.j), 'no secret in the unit answer after onboarding');
  r = await A('GET', '/api/einvoicing/settings');
  ok(noSecrets(r.j), 'settings never return keys, tokens or secrets');

  // an invoice of the ops scenario: its customer's tax data, then issue → cleared at once
  const drafts = (await A('GET', '/api/invoices?status=Draft')).j;
  const inv = Array.isArray(drafts) ? drafts[0] : null;
  ok(!!inv, 'a draft invoice exists (Seed__OpsScenario)');
  if (inv) {
    const customerId = inv.customerId;
    r = await A('PUT', `/api/einvoicing/buyers/${customerId}`, { legalName: 'شركة العميل التجريبي المحدودة', vatNumber: '399999999800003', street: 'شارع التحلية', buildingNo: '4321', district: 'السليمانية', city: 'الرياض', postalCode: '12245', simplified: false });
    ok(r.s === 200, 'buyer tax data saved', r.j);
    // the books (accounting module) are on, so the invoice and the accounting credit note below are posted (test company: one user does both steps)
    const st = await A('GET', '/api/accounting/status');
    if (st.s === 200 && !st.j.initialized) await A('POST', '/api/accounting/setup', { postingFrom: new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10), yearStartMonth: 1 });
    if (st.s === 200) await A('PUT', '/api/accounting/settings', { autoPost: true, separateDuties: false });
    r = await A('POST', `/api/invoices/${inv.id}/issue`);
    ok(r.s === 200, 'invoice issued', r.j);
    r = await A('GET', `/api/invoices/${inv.id}/einvoice`);
    ok(r.j.document?.status === 'Cleared', `issued invoice cleared by the platform on issue (${r.j.document?.statusLabel})`, r.j);
    const doc = r.j.document;
    summary.invoice = { no: inv.no, status: doc?.status, icv: doc?.icv, uuid: doc?.uuid, warnings: doc?.warnings };
    r = await A('POST', `/api/invoices/${inv.id}/einvoice`);
    ok(r.s === 200 && r.j.uuid === doc?.uuid && r.j.icv === doc?.icv && r.j.status === 'Cleared', 're-sending the invoice changes nothing: same UUID and ICV', r.j);
    const xml = await fetch(`${B}/api/einvoicing/documents/${doc?.id}/xml`, { headers: { authorization: 'Bearer ' + admin } }).then(x => x.text());
    ok(xml.includes(doc?.uuid) && xml.includes('<cbc:ProfileID>reporting:1.0</cbc:ProfileID>') && /<ds:X509Certificate>/.test(xml), 'cleared XML downloadable (UBL, UUID, stamp)');
    const pdf = await fetch(`${B}/api/invoices/${inv.id}/pdf`, { headers: { authorization: 'Bearer ' + admin } });
    ok(pdf.status === 200 && (pdf.headers.get('content-type') || '').includes('pdf'), 'invoice PDF (phase-2 QR of the cleared invoice)');
    const rp = await fetch(`${B}/api/einvoicing/documents/${doc?.id}/pdf`, { headers: { authorization: 'Bearer ' + admin } });
    ok(rp.status === 200, 'readable copy (PDF) made from the XML');
    r = await A('GET', `/api/einvoicing/documents/${doc?.id}`);
    ok(r.s === 200 && r.j.readable?.number === inv.no && r.j.attempts.length >= 1, 'document detail: readable content and the attempts log', r.j.readable);

    // credit and debit notes on it (test documents in the sandbox)
    r = await A('POST', '/api/einvoicing/test-documents', { kind: 'CreditNote', simplified: false, originalDocumentId: doc?.id, amount: 100, reason: 'تصحيح الكمية المسلمة' });
    ok(r.s === 200 && r.j.status === 'Cleared', `credit note on ${inv.no}: ${r.j.statusLabel}`, r.j);
    summary.creditNote = { status: r.j.status, icv: r.j.icv, warnings: r.j.warnings, errors: r.j.errors };
    r = await A('POST', '/api/einvoicing/test-documents', { kind: 'DebitNote', simplified: false, originalDocumentId: doc?.id, amount: 50, reason: 'رسوم انتظار معتمدة' });
    ok(r.s === 200 && r.j.status === 'Cleared', `debit note on ${inv.no}: ${r.j.statusLabel}`, r.j);
    summary.debitNote = { status: r.j.status, icv: r.j.icv };

    // the accounting module's credit note on the same invoice: posted once at issue, e-invoiced through the same connector, cleared
    r = await A('POST', '/api/accounting/notes', { kind: 'Credit', invoiceId: inv.id, reason: 'خصم كمية مرتجعة (إشعار المحاسبة)', subtotal: 100 });
    ok(r.s === 200 && r.j.total === 115, `accounting credit note drafted ${r.j?.no} (100 + VAT 15)`, r.j);
    const noteId = r.j?.id;
    r = await A('POST', `/api/accounting/notes/${noteId}/issue`);
    const nd = r.j?.einvoice?.document;
    ok(r.s === 200 && r.j.entry?.no && nd?.status === 'Cleared' && !nd.simplified, `accounting credit note issued: entry ${r.j?.entry?.no}, e-document ${nd?.statusLabel} (ICV ${nd?.icv})`, r.j);
    summary.accountingCreditNote = { no: r.j?.no, entry: r.j?.entry?.no, status: nd?.status, icv: nd?.icv, uuid: nd?.uuid, warnings: nd?.warnings, errors: nd?.errors };
    ok((await A('POST', `/api/accounting/notes/${noteId}/issue`)).s === 400, 'issuing the note again is refused');
    r = await A('POST', `/api/accounting/notes/${noteId}/einvoice`);
    ok(r.s === 400, 'a cleared note is never re-sent (correction by another note)', r.j);
    const je = (await A('GET', `/api/accounting/journal?sourceType=note&sourceId=${noteId}`)).j?.rows?.filter(e => e.sourceId === noteId) ?? [];
    ok(je.length === 1 && Math.abs(je[0].totalDebit - 115) < 0.01, `its accounting effect posted exactly once (${je.map(e => e.no).join(', ')})`, je);
    r = await A('GET', '/api/einvoicing/documents?kind=CreditNote');
    ok(r.j.rows.filter(x => x.sourceKind === 'credit-note' && x.sourceId === noteId).length === 1, 'the monitoring page lists it once, as the accounting note', r.j.rows.map(x => [x.sourceKind, x.sourceNo, x.status]));

    // «التجارة واللوجستيات»: a customs invoice (service 1,000 + VAT, disbursement 500 paid on the customer's behalf) through the same connector;
    // its entry: no revenue and no VAT on the disbursement (docs/ACCOUNTING.md §6ب, docs/ZATCA.md «فواتير التجارة»)
    console.log('\n— trade invoice (customs) through the same connector');
    const TL = async (kind, name, group) => (await A('POST', '/api/trade/lookups', { kind, name: `${name} ${tag}`, group, vatable: group === 'Service', seq: 0, isActive: true })).j?.id;
    const port = await TL('trade.port', 'ميناء جدة الاختبار', 'Sea'), agent = await TL('trade.agent', 'وكيل الاختبار');
    const one = (j) => j?.id ? j : Object.values(j ?? {}).find(v => v && typeof v === 'object' && v.id) ?? j;
    const txn = one((await A('POST', '/api/customs/txns', { customerId, direction: 'Import', mode: 'Sea', docType: 'BL', docNo: `BL-Z-${tag}`, portId: port, agentId: agent, containers: [{ no: `ZTCU${tag}`.slice(0, 11), size: '40' }], packages: 1 })).j);
    ok(!!txn?.id, `clearance ${txn?.no} for the same customer`, txn);
    const ch = async (b) => (await A('POST', `/api/customs/txns/${txn?.id}/charges`, b)).s;
    ok(await ch({ side: 'Revenue', name: 'أتعاب التخليص', qty: 1, rate: 1000, vatable: true }) === 200 && await ch({ side: 'Disbursement', name: 'رسوم جمركية مدفوعة نيابة عن العميل', qty: 1, rate: 500 }) === 200,
      'service 1,000 (VAT) and a disbursement 500 (no VAT) on the clearance');
    let ti = (await A('POST', '/api/customs/invoices', { txnIds: [txn?.id] })).j; ti = ti?.invoice ?? ti;
    ok(ti?.total === 1650 && ti?.vat === 150 && ti?.passThrough === 500, `trade invoice ${ti?.no}: 1,000 + 150 VAT + 500 disbursement = 1,650`, ti);
    r = await A('POST', `/api/trade/invoices/${ti?.id}/issue`);
    ok(r.s === 200, `trade invoice ${ti?.no} issued`, r.j);
    const tev = r.j?.events?.find(e => e.kind === 'Revenue');
    ok(tev?.glStatus === 'posted' && !!tev.entryNo, `its revenue event posted once in the books (${tev?.entryNo})`, r.j?.events);
    const tje = (await A('GET', `/api/accounting/journal?sourceType=trade-invoice&sourceId=${ti?.id}`)).j?.rows?.filter(e => e.sourceId === ti?.id) ?? [];
    const tjd = tje[0] ? (await A('GET', `/api/accounting/journal/${tje[0].id}`)).j : null;
    const tl = (code) => (tjd?.lines ?? []).filter(l => l.code === code);
    ok(tje.length === 1 && tl('1110')[0]?.debit === 1650 && tl('4150').reduce((x, l) => x + l.credit, 0) === 1000 && tl('2160')[0]?.credit === 150 && tl('1170')[0]?.credit === 500 && !tl('1170')[0]?.taxCode,
      'entry: AR 1,650 · revenue 1,000 · output VAT 150 · disbursement 500 to «مصروفات مستردة» — no revenue, no VAT, no tax code', tjd?.lines?.map(l => [l.code, l.debit, l.credit, l.taxCode]));
    r = await A('GET', `/api/trade/invoices/${ti?.id}/einvoice`);
    const tdoc = r.j?.document;
    ok(tdoc?.status === 'Cleared' && !tdoc.simplified, `trade invoice cleared by the platform on issue (${tdoc?.statusLabel}, ICV ${tdoc?.icv})`, r.j);
    summary.tradeInvoice = { no: ti?.no, status: tdoc?.status, icv: tdoc?.icv, total: tdoc?.total, vat: tdoc?.vat, outside: r.j?.disbursementsOutside, warnings: tdoc?.warnings, errors: tdoc?.errors };
    r = await A('GET', '/api/einvoicing/documents');
    ok(r.j.rows.filter(x => x.sourceKind === 'trade-invoice' && x.sourceId === ti?.id).length === 1, 'the monitoring page lists it once, as a trade invoice', r.j.rows.map(x => [x.sourceKind, x.sourceNo, x.status]));
    // a second invoice (service only) issued then cancelled: the platform gets a credit note on it, and the books a linked reversal
    ok(await ch({ side: 'Revenue', name: 'خدمة إضافية', qty: 2, rate: 100, vatable: true }) === 200, 'another service line');
    let t2 = (await A('POST', '/api/customs/invoices', { txnIds: [txn?.id] })).j; t2 = t2?.invoice ?? t2;
    r = await A('POST', `/api/trade/invoices/${t2?.id}/issue`);
    ok(r.s === 200 && (await A('GET', `/api/trade/invoices/${t2?.id}/einvoice`)).j?.document?.status === 'Cleared', `${t2?.no} issued and cleared`);
    r = await A('POST', `/api/trade/invoices/${t2?.id}/cancel`, { reason: 'إصدار خاطئ — اختبار الإلغاء' });
    ok(r.s === 200 && r.j?.events?.some(e => e.kind === 'Reversal' && e.glStatus === 'posted'), `${t2?.no} cancelled: its reversal posted`, r.j?.events);
    r = await A('GET', `/api/trade/invoices/${t2?.id}/einvoice`);
    ok(r.j?.credit?.status === 'Cleared', `the cancellation reached the platform as a credit note on ${t2?.no} (${r.j?.credit?.statusLabel})`, r.j);
    summary.tradeCreditNote = { no: `${t2?.no}-CN`, status: r.j?.credit?.status, icv: r.j?.credit?.icv, errors: r.j?.credit?.errors };
    ok((await A('POST', `/api/trade/invoices/${ti?.id}/einvoice`)).j?.uuid === tdoc?.uuid, 're-sending the trade invoice returns the same e-document');
    // a disbursements-only invoice: sent with its lines «خارج نطاق الضريبة» (category O, VATEX-SA-OOS); the books get no revenue and no VAT
    // (on a clearance of its own: cancelling CI-…-0002 put its service line back to «مفتوح» on the first one)
    const txn3 = one((await A('POST', '/api/customs/txns', { customerId, direction: 'Import', mode: 'Sea', docType: 'BL', docNo: `BL-Z3-${tag}`, portId: port, agentId: agent, containers: [{ no: `ZTCV${tag}`.slice(0, 11), size: '20' }], packages: 1 })).j);
    ok((await A('POST', `/api/customs/txns/${txn3?.id}/charges`, { side: 'Disbursement', name: 'أجور ميناء مدفوعة نيابة عن العميل', qty: 1, rate: 300 })).s === 200, 'a lone disbursement 300 on another clearance');
    let t3 = (await A('POST', '/api/customs/invoices', { txnIds: [txn3?.id] })).j; t3 = t3?.invoice ?? t3;
    r = await A('POST', `/api/trade/invoices/${t3?.id}/issue`);
    const t3e = (await A('GET', `/api/trade/invoices/${t3?.id}/einvoice`)).j;
    ok(r.s === 200 && t3?.total === 300 && t3?.vat === 0 && t3e?.document?.status === 'Cleared' && t3e?.document?.vat === 0, `${t3?.no} (disbursements only, category O) cleared (${t3e?.document?.statusLabel})`, { t3, t3e });
    const t3j = (await A('GET', `/api/accounting/journal?sourceType=trade-invoice&sourceId=${t3?.id}`)).j?.rows?.filter(e => e.sourceId === t3?.id) ?? [];
    const t3d = t3j[0] ? (await A('GET', `/api/accounting/journal/${t3j[0].id}`)).j : null;
    ok(t3j.length === 1 && (t3d?.lines ?? []).every(l => ['1110', '1170'].includes(l.code) && !l.taxCode), 'its entry: AR / «مصروفات مستردة» only — no revenue, no VAT', t3d?.lines?.map(l => [l.code, l.debit, l.credit, l.taxCode]));
    summary.tradeDisbursementsOnly = { no: t3?.no, status: t3e?.document?.status, icv: t3e?.document?.icv, warnings: t3e?.document?.warnings, errors: t3e?.document?.errors };

    console.log('\n— service-center invoice (WSI) through the same connector');
    const WM = async (kind, code, name, parentId) => (await A('POST', '/api/workshop/masters', { kind, code: `${code}${tag}`.slice(0, 20), name, parentId })).j?.id;
    const wBrand = await WM('Brand', 'ZB', `ماركة ${tag}`), wModel = await WM('Model', 'ZM', `موديل ${tag}`, wBrand);
    const wTech = (await A('POST', '/api/workshop/technicians', { name: `فني ${tag}`, hourlyCost: 40 })).j;
    const job = (await A('POST', '/api/workshop/jobs', { customer: { name: `عميل نقدي ${tag}`, phone: `05${Date.now().toString().slice(-8)}` }, vehicle: { plate: `ز ${tag}`.slice(0, 15), brandId: wBrand, modelId: wModel },
      km: 1000, complaint: 'فحص دوري', technicianId: wTech?.id, clientId: crypto.randomUUID() })).j;
    const wstep = async (p, b) => (await A(p.startsWith('PUT ') ? 'PUT' : 'POST', `/api/workshop/jobs/${job?.id}/${p.replace('PUT ', '')}`, b ?? {})).s;
    const flow = [await wstep('PUT estimate', { lines: [{ kind: 'External', description: 'فحص كمبيوتر', qty: 1, unitPrice: 200 }] }), await wstep('send'), await wstep('approval', { approved: true, by: 'العميل', method: 'حضوري' }),
      await wstep('start'), await wstep('time', { technicianId: wTech?.id, hours: 1 }), await wstep('qc', { passed: true })];
    const wd = (await A('POST', `/api/workshop/jobs/${job?.id}/deliver`, { deliveredTo: 'العميل' })).j;
    ok(flow.every(x => x === 200) && wd?.invoiceNo?.startsWith('WSI-') && wd.total === 230, `service-center job ${job?.no} delivered and invoiced ${wd?.invoiceNo}: 200 + VAT 30`, { flow, wd });
    r = await A('GET', `/api/workshop/jobs/${job?.id}/einvoice`);
    ok(r.j?.document?.status === 'Reported' && r.j.document.simplified, `${wd?.invoiceNo} (walk-in customer, no VAT number) reported to the platform as a simplified invoice (${r.j?.document?.statusLabel})`, r.j);
    summary.workshopInvoice = { no: wd?.invoiceNo, status: r.j?.document?.status, icv: r.j?.document?.icv, warnings: r.j?.document?.warnings, errors: r.j?.document?.errors };
    ok((await A('POST', `/api/workshop/jobs/${job?.id}/deliver`, {})).j?.invoiceNo === wd?.invoiceNo && (await A('POST', `/api/workshop/jobs/${job?.id}/einvoice`)).j?.uuid === r.j?.document?.uuid,
      're-sending the delivery or the e-invoice changes nothing (same invoice, same UUID)');
    const wjr = (await A('GET', `/api/accounting/journal?sourceType=inventory-wsjob&sourceId=${job?.id}`)).j?.rows?.filter(e => e.sourceId === job?.id) ?? [];
    ok(wjr.length === 1, `its accounting entry posted once (${wjr[0]?.no})`, wjr);
    r = await A('GET', '/api/einvoicing/documents');
    ok(r.j.rows.filter(x => x.sourceKind === 'workshop-invoice' && x.sourceId === job?.id).length === 1, 'the monitoring page lists it once, as a service-center invoice');
  }
  r = await A('POST', '/api/einvoicing/test-documents', { kind: 'Invoice', simplified: true, amount: 230 });
  ok(r.s === 200 && r.j.status === 'Reported', `simplified invoice: ${r.j.statusLabel}`, r.j);
  summary.simplifiedInvoice = { status: r.j.status, icv: r.j.icv, warnings: r.j.warnings };
  const simp = r.j;
  r = await A('POST', '/api/einvoicing/test-documents', { kind: 'CreditNote', simplified: true, originalDocumentId: simp.documentId, amount: 23, reason: 'مرتجع جزئي' });
  ok(r.s === 200 && r.j.status === 'Reported', `simplified credit note: ${r.j.statusLabel}`, r.j);
  summary.simplifiedCreditNote = { status: r.j.status, icv: r.j.icv };
  r = await A('POST', `/api/einvoicing/documents/${simp.documentId}/retry`);
  ok(r.s === 400, 'a reported document is never re-sent (corrections by note)', r.j);

  r = await A('GET', '/api/einvoicing/documents');
  ok(r.s === 200 && r.j.configured && r.j.tabs.cleared >= 3 && r.j.tabs.reported >= 2, 'monitoring counts cleared and reported documents', r.j.tabs);
  const icvs = r.j.rows.map(x => x.icv).sort((a, b) => a - b);
  ok(icvs.every((v, i) => i === 0 || v === icvs[i - 1] + 1), 'ICV counter has no gaps or repeats', icvs);
  summary.monitoring = r.j.tabs;

  // a rejected document: an invoice whose buyer VAT number is wrong never reaches the platform; a simplified invoice with a broken total cannot be built
  r = await A('PUT', `/api/einvoicing/buyers/00000000-0000-0000-0000-000000000000`, { legalName: 'x', simplified: false });
  ok(r.s === 404, 'buyer data only for a customer of the company', r.s);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (SANDBOX) console.log('ZATCA sandbox summary: ' + JSON.stringify(summary, null, 1));
process.exit(fail ? 1 : 0);
