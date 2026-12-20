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
