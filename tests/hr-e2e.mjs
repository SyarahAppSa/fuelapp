// «الموارد البشرية والرواتب» end to end (API). Needs an API with Seed__HrScenario=true (and App__Environment set, not production).
// Employees file and salary visibility, documents and expiry alerts, leaves (request → manager / HR decision, balances, driver leave sync),
// attendance (manual, CSV import, overtime approval, absences), payroll (calculate → review → approve → lock → pay with maker-checker,
// idempotent accounting events, payslip PDF, bank file, register Excel), bonuses / fines and loans with approval, end of service, certificates,
// training / evaluations, self-service, module switch.
import { call, login, token, B, PASS } from './fuauth.mjs';
const HR_PASS = process.env.HR_PASS;
if (!HR_PASS) { console.log('HR_PASS is required: the password given to the API as Seed__HrPassword'); process.exit(2); }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 };
const raw = (tok, path) => fetch(B + path, { headers: { authorization: 'Bearer ' + tok } });
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

const admin = await token('admin');
const hrTok = async (u) => (await login(u, HR_PASS)).token;
const hr = await hrTok('hr'), prep = await hrTok('payroll'), rev = await hrTok('payroll.review'), appr = await hrTok('payroll.approve');
ok(hr && prep && rev && appr, 'HR demo accounts sign in with the configured password (Seed__HrPassword)');
if (HR_PASS !== PASS) ok((await login('payroll.approve', PASS)).token === null, 'HR demo accounts refuse the public demo password');
ok(hr && prep && rev && appr, 'scenario accounts sign in (hr, payroll, payroll.review, payroll.approve with two-step verification)');

// ── employees ──
const meta = (await call(hr, 'GET', '/api/hr/meta')).j;
ok(meta.departments?.length >= 4 && meta.leaveTypes?.length >= 8 && meta.shifts?.length >= 2, `meta: ${meta.departments?.length} departments, ${meta.leaveTypes?.length} leave types, ${meta.shifts?.length} shifts`);
const list = (await call(hr, 'GET', '/api/hr/employees')).j;
const rows = list.rows ?? list;
ok(rows.length >= 9 && rows.some(e => e.driverId), `employee list (${rows.length}) includes linked drivers`);
ok(rows.every(e => e.salary === undefined || e.salary === null), 'HR without payroll permission sees no salary in the list');
const listPay = (await call(prep, 'GET', '/api/hr/employees')).j;
ok((listPay.rows ?? listPay).some(e => e.salary?.total > 0), 'payroll preparer sees the monthly salary');
const someone = rows.find(e => e.empNo === 'E-1005');
const file = (await call(hr, 'GET', `/api/hr/employees/${someone.id}`)).j;
ok(file.employee?.name && !file.salary && file.documents?.length >= 1, 'employee file for HR: documents, no salary block');
ok((await call(hr, 'GET', `/api/hr/employees/${someone.id}/salary`)).s === 403, 'salary structure endpoint refused without Payroll');
const fileP = (await call(prep, 'GET', `/api/hr/employees/${someone.id}`)).j;
ok(fileP.salary?.basic === 3500, 'payroll preparer sees the salary structure in the file');

const dep = meta.departments.find(d => d.code === 'OPS') ?? meta.departments[0];
const hire = addDays(today, -400);
const ne = await call(hr, 'POST', '/api/hr/employees', { name: 'موظف اختبار الموارد', isSaudi: true, nationality: 'سعودي', gender: 'M', hireDate: hire, contractType: 'Indefinite', departmentId: dep.id, iban: 'SA0380000000608010167519', idNumber: '1099887766', idExpiry: addDays(today, 10) });
ok(ne.s === 200 && ne.j.id, 'HR adds an employee (number given automatically)');
const empId = ne.j.id;
ok((await call(hr, 'POST', '/api/hr/employees', { name: 'آيبان خاطئ', isSaudi: true, hireDate: hire, contractType: 'Indefinite', iban: 'SA0000000000000000000000' })).s === 400, 'invalid IBAN refused (check digits)');
ok((await call(hr, 'POST', `/api/hr/employees/${empId}/salary`, { effectiveFrom: hire, basic: 6000, housing: 1500, transport: 500 })).s === 403, 'HR cannot set a salary');
const sal = await call(prep, 'POST', `/api/hr/employees/${empId}/salary`, { effectiveFrom: hire, basic: 6000, housing: 1500, transport: 500, allowances: [{ name: 'بدل اتصال', amount: 200 }], payMethod: 'bank' });
ok(sal.s === 200, 'payroll preparer sets the salary structure');
const doc = await call(hr, 'POST', '/api/hr/documents', { employeeId: empId, kind: 'medical', number: 'MED-1', expiry: addDays(today, 5) });
ok(doc.s === 200, 'HR document with an expiry date');
const alerts = await call(admin, 'POST', '/api/hr/alerts/run');
ok(alerts.s === 200 && (alerts.j.sent ?? alerts.j.length ?? 0) >= 1, `expiry alerts sent (${JSON.stringify(alerts.j).slice(0, 80)})`);
const again = await call(admin, 'POST', '/api/hr/alerts/run');
ok(again.s === 200 && (again.j.sent ?? again.j.length ?? 0) === 0, 'alerts are sent once per document and offset');

// ── leaves ──
const types = (await call(hr, 'GET', '/api/hr/leaves/types')).j;
const annual = types.find(t => t.code === 'annual'), unpaid = types.find(t => t.code === 'unpaid');
const bal = (await call(hr, 'GET', '/api/hr/leaves/balances')).j;
const ab = bal.rows.find(b => b.employeeId === empId);
ok(ab && ab.accrued > 20 && ab.accrued < 25, `annual leave accrues day by day (${ab?.accrued} days after ~13 months)`);
const lr = await call(hr, 'POST', '/api/hr/leaves', { employeeId: empId, typeId: annual.id, from: addDays(today, 20), to: addDays(today, 24), reason: 'اختبار' });
ok(lr.s === 200 && String(lr.j.status).toLowerCase() === 'pending', 'leave request recorded as pending');
ok((await call(hr, 'POST', '/api/hr/leaves', { employeeId: empId, typeId: annual.id, from: addDays(today, 22), to: addDays(today, 26) })).s === 400, 'overlapping leave refused');
ok((await call(hr, 'POST', '/api/hr/leaves', { employeeId: empId, typeId: annual.id, from: addDays(today, 40), to: addDays(today, 100) })).s === 400, 'leave beyond the balance refused');
const dec = await call(hr, 'POST', `/api/hr/leaves/${lr.j.id}/approve`, { note: 'موافق' });
ok(dec.s === 200, 'HR approves the leave');
const leaves = (await call(hr, 'GET', '/api/hr/leaves')).j;
ok((leaves.rows ?? leaves).some(r => r.id === lr.j.id && String(r.status).toLowerCase() === 'approved'), 'leave shows approved in the list');
const cal = await call(hr, 'GET', `/api/hr/leaves/calendar?year=${addDays(today, 20).slice(0, 4)}&month=${+addDays(today, 20).slice(5, 7)}`);
ok(cal.s === 200, 'leave calendar of the month');
// driver leave mapping
const drvEmp = rows.find(e => e.driverId);
const dl = await call(hr, 'POST', '/api/hr/leaves', { employeeId: drvEmp.id, typeId: unpaid.id, from: addDays(today, 30), to: addDays(today, 31), reason: 'ظرف خاص', approve: true });
ok(dl.s === 200, 'leave of a driver-employee approved directly by HR');
const drvLeaves = await call(admin, 'GET', `/api/readiness/leaves?driverId=${drvEmp.driverId}&all=true`);
ok(drvLeaves.s === 200 && JSON.stringify(drvLeaves.j).includes(addDays(today, 30)), 'the approved leave appears in the fleet driver leaves (availability)');

// ── attendance ──
let yday = addDays(today, -1); while (new Date(yday).getUTCDay() > 4) yday = addDays(yday, -1);   // last working day (Sun–Thu shift)
const at = await call(hr, 'POST', '/api/hr/attendance', { employeeId: empId, day: yday, in: '08:40', out: '19:30' });
ok(at.s === 200 && at.j.lateMinutes >= 40 && at.j.overtimeMinutes > 0, `manual day: late ${at.j.lateMinutes} min, overtime ${at.j.overtimeMinutes} min`);
const fut = await call(hr, 'POST', '/api/hr/attendance', { employeeId: empId, day: addDays(today, 2), in: '08:00' });
ok(fut.s === 400, `future day refused (${fut.s} ${JSON.stringify(fut.j).slice(0, 120)})`);
ok((await call(hr, 'PUT', `/api/hr/attendance/${at.j.id}/overtime`, { approved: true })).s === 200, 'overtime approved');
const emp = (await call(hr, 'GET', `/api/hr/employees/${empId}`)).j.employee;
const csv = `رقم الموظف,التاريخ,الحضور,الانصراف\n${emp.empNo},${addDays(yday, -1)},07:58,17:02\n${emp.empNo},${yday},09:00,17:00\nXX-1,${yday},08:00,17:00\n${emp.empNo},2020-13-01,08:00,17:00`;
const imp = await call(hr, 'POST', '/api/hr/attendance/import', { csv });
ok(imp.s === 200 && imp.j.added === 1 && imp.j.kept === 1 && imp.j.rejected === 2, `CSV import: ${JSON.stringify({ a: imp.j.added, k: imp.j.kept, r: imp.j.rejected })} (manual day kept, bad lines listed)`);
const sync = await call(hr, 'POST', '/api/hr/attendance/sync', { from: addDays(today, -10), to: today });
ok(sync.s === 200, `attendance built from trips / app check-ins (${JSON.stringify(sync.j)})`);
const abs = await call(hr, 'POST', '/api/hr/attendance/mark-absences', { from: addDays(today, -6), to: yday, employeeId: empId });
ok(abs.s === 200 && abs.j.added >= 1, `absences marked for working days without attendance (${abs.j.added})`);
const abs2 = await call(hr, 'POST', '/api/hr/attendance/mark-absences', { from: addDays(today, -6), to: yday, employeeId: empId });
ok(abs2.j.added === 0, 'marking absences again adds nothing (idempotent)');

// ── the general ledger takes the HR events (accounting module): set the books up first when they are not ──
const acctOn = (await call(admin, 'GET', '/api/accounting/status'));
if (acctOn.s === 200 && !acctOn.j.initialized) ok((await call(admin, 'POST', '/api/accounting/setup', { postingFrom: addDays(today, -400), yearStartMonth: 1 })).s === 200, 'accounting set up for this company (payroll → ledger)');
const ledger = acctOn.s === 200;

// ── adjustments and loans ──
const [y, m] = today.split('-').map(Number);
const fine = await call(prep, 'POST', '/api/payroll/adjustments', { employeeId: empId, year: y, month: m, kind: 'fine', amount: 100, reason: 'تأخر متكرر' });
const bonus = await call(prep, 'POST', '/api/payroll/adjustments', { employeeId: empId, year: y, month: m, kind: 'bonus', amount: 500, reason: 'أداء متميز' });
ok(fine.s === 200 && bonus.s === 200, 'preparer records a fine and a bonus');
ok((await call(prep, 'POST', `/api/payroll/adjustments/${fine.j.id}/approve`, {})).s === 403, 'preparer cannot approve them');
ok((await call(appr, 'POST', `/api/payroll/adjustments/${fine.j.id}/approve`, {})).s === 200 && (await call(appr, 'POST', `/api/payroll/adjustments/${bonus.j.id}/approve`, {})).s === 200, 'approver approves fine and bonus');
const loan = await call(prep, 'POST', '/api/payroll/loans', { employeeId: empId, kind: 'advance', amount: 1000, instalments: 2, startYear: y, startMonth: m, reason: 'سلفة اختبار' });
ok(loan.s === 200, 'advance requested');
const la = await call(appr, 'POST', `/api/payroll/loans/${loan.j.id}/approve`, {});
const la2 = await call(appr, 'POST', `/api/payroll/loans/${loan.j.id}/approve`, {});
const ld = (await call(prep, 'GET', `/api/payroll/loans/${loan.j.id}`)).j;
ok(la.s === 200 && la2.s === 200 && ld.instalments.length === 2 && ld.instalments[0].amount === 500, 'advance approved (repeat harmless) with 2 instalments of 500');

// ── payroll ──
const runs = (await call(prep, 'GET', '/api/payroll/runs')).j;
ok(runs.some(r => r.status === 'paid') && runs.some(r => r.status === 'draft'), 'scenario: last month paid, this month open');
ok((await call(hr, 'GET', '/api/payroll/runs')).s === 403, 'HR without payroll cannot see runs');
const open = runs.find(r => r.status === 'draft');
const calc = await call(prep, 'POST', `/api/payroll/runs/${open.id}/calculate`);
ok(calc.s === 200, 'preparer recalculates the open run');
const run = (await call(prep, 'GET', `/api/payroll/runs/${open.id}`)).j;
const line = run.lines.find(l => l.employeeId === empId);
ok(line && !line.excluded, 'new employee included in the run');
ok(line.bonuses === 500 && line.penalties === 100 && line.loanDeductions === 500, `bonus 500, fine 100, instalment 500 on the line (${line.bonuses}/${line.penalties}/${line.loanDeductions})`);
ok(line.overtime > 0 && line.attendanceDeductions > 0, `approved overtime paid (${line.overtime}) and absence / lateness deducted (${line.attendanceDeductions})`);
ok(line.gosiEmployee === Math.round(Math.min(7500, 45000) * 0.0975 * 100) / 100, `GOSI employee 9.75% of basic + housing (${line.gosiEmployee})`);
const sum = Math.round((line.gross - line.totalDeductions) * 100) / 100;
ok(Math.abs(sum - line.net) < 0.01, 'net = gross − deductions');
ok((await call(prep, 'POST', `/api/payroll/runs/${open.id}/review`, {})).s === 403, 'preparer has no review permission');
const adminCalc = await call(admin, 'POST', `/api/payroll/runs/${open.id}/calculate`);
ok(adminCalc.s === 200 && (await call(admin, 'POST', `/api/payroll/runs/${open.id}/review`, {})).s === 400, 'maker-checker: whoever calculated cannot review');
await call(prep, 'POST', `/api/payroll/runs/${open.id}/calculate`);
ok((await call(appr, 'POST', `/api/payroll/runs/${open.id}/approve`, {})).s === 400, 'approval before review refused');
ok((await call(rev, 'POST', `/api/payroll/runs/${open.id}/review`, { note: 'مطابق' })).s === 200, 'reviewer marks the run reviewed');
ok((await call(prep, 'POST', `/api/payroll/runs/${open.id}/calculate`)).s === 400, 'no recalculation after review');
const [a1, a2] = await Promise.all([call(appr, 'POST', `/api/payroll/runs/${open.id}/approve`, {}), call(appr, 'POST', `/api/payroll/runs/${open.id}/approve`, {})]);
ok([a1.s, a2.s].includes(200) && [a1.s, a2.s].every(s => s === 200 || s === 400), `approve twice at once: ${a1.s}/${a2.s}`);
let ev = (await call(prep, 'GET', `/api/payroll/runs/${open.id}`)).j.events;
ok(ev.filter(e => e.event === 'approved').length === 1, 'exactly one accrual event on approval');
const reo = await call(appr, 'POST', `/api/payroll/runs/${open.id}/reopen`, { reason: 'تصحيح خطأ في الحضور' });
ok(reo.s === 200 && reo.j.version === 2, 'approver reopens: version 2');
ev = (await call(prep, 'GET', `/api/payroll/runs/${open.id}`)).j.events;
ok(ev.some(e => e.event === 'approval-reversed'), 'reopening an approved run raises the reversal event');
await call(prep, 'POST', `/api/payroll/runs/${open.id}/calculate`);
await call(rev, 'POST', `/api/payroll/runs/${open.id}/review`, {});
ok((await call(appr, 'POST', `/api/payroll/runs/${open.id}/approve`, {})).s === 200, 're-approved (version 2)');
ok((await call(appr, 'POST', `/api/payroll/runs/${open.id}/pay`, { date: today })).s === 400, 'payment before lock refused');
ok((await call(appr, 'POST', `/api/payroll/runs/${open.id}/lock`)).s === 200, 'run locked (payslips published)');
const slip = await raw(prep, `/api/payroll/runs/${open.id}/payslips/${empId}/pdf`);
ok(slip.status === 200 && (await slip.arrayBuffer()).byteLength > 5000, 'payslip PDF');
const bank = await raw(appr, `/api/payroll/runs/${open.id}/bank-file`);
const bankText = await bank.text();
ok(bank.status === 200 && bankText.startsWith('H,') && bankText.includes('SA0380000000608010167519'), `bank file (${bank.headers.get('x-fuelup-count')} transfers, ${bank.headers.get('x-fuelup-cash')} cash)`);
ok((await raw(prep, `/api/payroll/runs/${open.id}/bank-file`)).status === 403, 'bank file needs the payment permission');
const reg = await raw(prep, `/api/payroll/runs/${open.id}/register`);
ok(reg.status === 200 && /spreadsheetml/.test(reg.headers.get('content-type') || ''), 'payroll register Excel');
const costs = (await call(prep, 'GET', `/api/payroll/runs/${open.id}/costs`)).j;
ok(costs.department?.length >= 2 && costs.vehicle?.length >= 1, 'payroll cost by department / branch / project / vehicle');
const [p1, p2] = await Promise.all([call(appr, 'POST', `/api/payroll/runs/${open.id}/pay`, { date: today, reference: 'TRX-1' }), call(appr, 'POST', `/api/payroll/runs/${open.id}/pay`, { date: today, reference: 'TRX-1' })]);
ok([p1.s, p2.s].includes(200), `payment recorded (${p1.s}/${p2.s})`);
const evAll = (await call(prep, 'GET', `/api/payroll/runs/${open.id}`)).j.events;
ok(evAll.filter(e => e.event === 'paid').length === 1, 'exactly one payment event');
ok((await call(appr, 'POST', `/api/payroll/runs/${open.id}/reopen`, { reason: 'محاولة' })).s === 400, 'a paid run cannot be reopened');
const ld2 = (await call(prep, 'GET', `/api/payroll/loans/${loan.j.id}`)).j;
ok(ld2.instalments[0].status === 'deducted', 'first instalment marked deducted after payment');
const events = (await call(prep, 'GET', '/api/payroll/events')).j;
ok(events.every(e => Math.abs(e.lines.reduce((s, l) => s + l.debit - l.credit, 0)) < 0.01), `${events.length} accounting events, all balanced`);

// ── payroll → general ledger: each event posted once through the posting engine with the HR key; repeats are no-ops ──
if (ledger) {
  const runEv = (await call(prep, 'GET', `/api/payroll/runs/${open.id}`)).j.events;
  ok(['approved', 'approval-reversed', 'paid'].every(k => runEv.some(e => e.event === k)) && runEv.every(e => e.status === 'posted' && e.externalRef),
    `run events in the ledger: ${runEv.map(e => `${e.event}→${e.externalRef}`).join(', ')}`);
  const je = (await call(admin, 'GET', `/api/accounting/journal?sourceType=payroll&sourceId=${open.id}`)).j.rows.filter(e => e.sourceId === open.id);
  ok(je.length === runEv.length && je.every(e => Math.abs(e.totalDebit - e.totalCredit) < 0.005 && e.status === 'Posted'), `${je.length} balanced posted entries for ${runEv.length} events (one each)`);
  const appr2 = runEv.filter(e => e.event === 'approved').pop();
  const accr = je.find(e => e.no === appr2.externalRef);
  const det = (await call(admin, 'GET', `/api/accounting/journal/${accr.id}`)).j;
  const code = c => det.lines.filter(l => l.code === c);
  ok(code('6100').length > 0 && code('2170').some(l => l.credit > 0) && code('2172').some(l => l.credit > 0) && code('6120').some(l => l.debit > 0),
    'accrual: salaries 6100 · GOSI expense 6120 / GOSI payable 2172 · net salaries payable 2170');
  ok(code('1136').some(l => l.credit > 0) && code('2174').some(l => l.credit > 0), 'accrual: advance instalment recovered (1136) and fines withheld (2174)');
  ok(det.lines.some(l => l.department) && det.lines.some(l => l.plate || l.branch || l.project), 'expense lines carry cost-centre dimensions (department, branch / project / vehicle)');
  const rev1 = je.find(e => e.no === runEv.find(e => e.event === 'approval-reversed').externalRef);
  ok(rev1?.reversalOfId, 'reopening posted a linked reversal of the first accrual (no edit)');
  const paidJe = je.find(e => e.no === runEv.find(e => e.event === 'paid').externalRef);
  ok(paidJe && paidJe.totalDebit > 0, `payment entry ${paidJe?.no}: Dr salaries payable · Cr bank ${paidJe?.totalDebit}`);
  const again = await call(appr, 'POST', `/api/payroll/runs/${open.id}/pay`, { date: today, reference: 'TRX-1' });
  const pp = await call(admin, 'POST', '/api/accounting/payroll-events/post-pending', {});
  const je2 = (await call(admin, 'GET', `/api/accounting/journal?sourceType=payroll&sourceId=${open.id}`)).j.rows.filter(e => e.sourceId === open.id);
  ok([200, 400].includes(again.s) && pp.s === 200 && je2.length === je.length, `re-running payment (${again.s}) and the backlog (${pp.j?.posted} posted) add no entry (${je2.length})`);
  const loanJe = (await call(admin, 'GET', `/api/accounting/journal?sourceType=loan&sourceId=${loan.j.id}`)).j.rows.filter(e => e.sourceId === loan.j.id);
  ok(loanJe.length === 1, `advance disbursement posted once (${loanJe[0]?.no})`);
  const tb = (await call(admin, 'GET', `/api/accounting/reports/trial-balance?from=${addDays(today, -400)}&to=${addDays(today, 40)}`));
  ok(tb.s === 200 && tb.j.balanced === true, 'the trial balance still balances');
}

// ── self-service ──
const self = await call(hr, 'GET', '/api/hr/self');
ok(self.s === 200 && self.j.linked && self.j.employee?.name, 'HR officer sees own file in «خدماتي»');
const selfReq = await call(hr, 'POST', '/api/hr/self/leaves', { typeId: annual.id, from: addDays(today, 50), to: addDays(today, 51), reason: 'خاصة' });
ok(selfReq.s === 200, 'employee requests own leave');
ok((await call(hr, 'POST', `/api/hr/leaves/${selfReq.j.id}/approve`, {})).s === 400, 'nobody approves their own leave');
const prepSelf = (await call(prep, 'GET', '/api/hr/self')).j;
ok(prepSelf.payslips?.length >= 1, `employee sees locked / paid payslips (${prepSelf.payslips?.length})`);
const own = prepSelf.payslips?.[0];
ok(own && (await raw(prep, `/api/hr/self/payslips/${own.lineId ?? own.id}/pdf`)).status === 200, 'employee downloads own payslip PDF');

// ── end of service, certificates, training, evaluation ──
const pv = await call(prep, 'GET', `/api/hr/eos/preview?employeeId=${empId}&reason=resignation&lastDay=${today}`);
ok(pv.s === 200 && pv.j.gratuity === 0 && pv.j.leaveAmount > 0, `resignation under 2 years: no gratuity, leave encashment ${pv.j.leaveAmount}`);
const pv2 = await call(prep, 'GET', `/api/hr/eos/preview?employeeId=${empId}&reason=employerTermination&lastDay=${today}`);
ok(pv2.j.gratuity > 0 && pv2.j.factor === 1, `termination: full gratuity ${pv2.j.gratuity}`);
const eos = await call(prep, 'POST', '/api/hr/eos', { employeeId: empId, reason: 'employerTermination', lastDay: today, otherAdditions: 0, otherDeductions: 0, note: 'اختبار' });
ok(eos.s === 200 && eos.j.loanBalance === 500, `settlement drafted; open advance balance 500 recovered (${eos.j.loanBalance})`);
ok((await call(prep, 'POST', `/api/hr/eos/${eos.j.id}/approve`)).s === 403, 'preparer cannot approve the settlement');
const ea = await call(appr, 'POST', `/api/hr/eos/${eos.j.id}/approve`);
ok(ea.s === 200 && ea.j.status === 'approved' && ea.j.employee.status === 'terminated', 'settlement approved; service ended');
ok((await raw(prep, `/api/hr/eos/${eos.j.id}/pdf`)).status === 200, 'settlement PDF');
ok((await call(appr, 'POST', `/api/hr/eos/${eos.j.id}/pay`, { date: today, reference: 'EOS-TRX' })).s === 200, 'settlement paid');
ok((await raw(hr, `/api/hr/employees/${empId}/letters/salary`)).status === 403, 'salary certificate needs Payroll');
ok((await raw(hr, `/api/hr/employees/${empId}/letters/experience?to=جهة%20حكومية`)).status === 200, 'experience certificate PDF');
ok((await raw(prep, `/api/hr/employees/${someone.id}/letters/salary`)).status === 200, 'salary certificate PDF');
const tr = await call(hr, 'POST', '/api/hr/training', { employeeId: someone.id, title: 'السلامة في نقل المواد الخطرة', from: addDays(today, -30), to: addDays(today, -28), hours: 16, cost: 1200, expiry: addDays(today, 700) });
ok(tr.s === 200 && (await call(hr, 'GET', `/api/hr/training?employeeId=${someone.id}`)).j.some(x => x.id === tr.j.id && x.cost === null), 'training recorded; cost hidden without Payroll');
const evl = await call(hr, 'POST', '/api/hr/evaluations', { employeeId: someone.id, period: '2026', date: today, scores: [{ criterion: 'جودة العمل', score: 4 }, { criterion: 'السلامة', score: 5 }], comment: 'جيد' });
ok(evl.s === 200 && evl.j.overall === 4.5 && evl.j.rating === 'ممتاز', 'evaluation recorded (4.5 ممتاز)');

// ── company isolation ──
const gulf = await token('gulf.admin');
const gl = await call(gulf, 'GET', '/api/hr/employees');
ok(gl.s === 200 && !(gl.j.rows ?? []).some(e => e.id === empId || e.id === someone.id), "another company's admin sees none of these employees");
ok((await call(gulf, 'GET', `/api/hr/employees/${someone.id}`)).s === 404 && (await call(gulf, 'GET', `/api/payroll/runs/${open.id}`)).s === 404, "another company cannot open them or the payroll run by id (404)");
ok((await call(gulf, 'POST', `/api/payroll/runs/${open.id}/reopen`, { reason: 'محاولة من شركة أخرى' })).s === 404, 'nor act on them');

// ── module switch ──
const off = await call(admin, 'PUT', '/api/settings/modules', { modules: { hr: false }, reason: 'اختبار' });
const blocked = await call(hr, 'GET', '/api/hr/employees');
await call(admin, 'PUT', '/api/settings/modules', { modules: { hr: true }, reason: 'اختبار' });
ok(off.s === 200 && blocked.s >= 400, `module off → HR endpoints refused (${blocked.s})`);
console.log(process.exitCode ? 'HR E2E: FAILURES' : 'HR E2E: ALL PASS');
