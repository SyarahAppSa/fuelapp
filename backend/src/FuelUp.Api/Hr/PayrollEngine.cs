using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Hr;

/// <summary>
/// The monthly payroll: gathers each employee's month (salary structure, leaves, attendance, approved trip allowances, adjustments, loan instalments),
/// runs <see cref="HrRules.Calculate"/> and keeps one line per employee; then the workflow review → approve (accrual event) → lock → pay (payment
/// event, allowances and instalments settled). See docs/HR.md.
/// </summary>
public class PayrollEngine(FuelUpDb db, AuditWriter audit, IPayrollPosting posting)
{
    public async Task LockRowAsync(Guid runId, CancellationToken ct = default)
    {
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM hr_payroll_runs WHERE id = {runId} FOR UPDATE", ct);
    }

    /// <summary>(Re)calculates a draft run in place (no rows deleted): lines are upserted per employee, links to allowances, adjustments and instalments re-pointed.</summary>
    public async Task CalculateAsync(Actor a, PayrollRun run, CancellationToken ct = default)
    {
        if (run.Status != PayrollStatus.Draft) throw new DomainException("لا يُعاد احتساب مسير بعد مراجعته؛ أرجعه للإعداد أولًا.");
        var p = await HrPolicyStore.GetAsync(db, ct);
        var (from, to) = (run.From, run.To);
        var emps = await db.HrEmployees.Where(e => e.HireDate <= to && (e.Status != EmploymentStatus.Terminated || (e.LastDay != null && e.LastDay >= from))).OrderBy(e => e.EmpNo).ToListAsync(ct);
        var ids = emps.Select(e => e.Id).ToList();
        var salaries = (await db.SalaryStructures.Where(s => ids.Contains(s.EmployeeId) && s.EffectiveFrom <= to).ToListAsync(ct))
            .GroupBy(s => s.EmployeeId).ToDictionary(g => g.Key, g => g.OrderByDescending(s => s.EffectiveFrom).First());
        var depts = await db.Departments.ToDictionaryAsync(d => d.Id, d => d.Name, ct);
        var positions = await db.JobPositions.ToDictionaryAsync(d => d.Id, d => d.Title, ct);
        var projects = await db.Contracts.Select(c => new { c.Id, c.No, c.Title }).ToDictionaryAsync(c => c.Id, c => $"{c.No} — {c.Title}", ct);
        var types = await db.LeaveTypes.ToDictionaryAsync(t => t.Code, ct);
        var leaves = await db.LeaveRequests.Where(r => ids.Contains(r.EmployeeId) && r.Status == LeaveStatus.Approved && r.From <= to && r.To >= from.AddDays(-365)).ToListAsync(ct);
        var att = await db.HrAttendance.Where(x => ids.Contains(x.EmployeeId) && x.Day >= from && x.Day <= to).ToListAsync(ct);
        var drivers = emps.Where(e => e.DriverId != null).ToDictionary(e => e.DriverId!.Value, e => e.Id);
        var driverIds = drivers.Keys.ToList();
        var toEx = KsaPeriod.Start(to.AddDays(1));
        var allowances = await db.DriverAllowances.Where(x => driverIds.Contains(x.DriverId) && x.Status == ApprovalState.Approved && x.Paid < x.Amount && x.CreatedAt < toEx).ToListAsync(ct);
        var alIds = allowances.Select(x => x.Id).ToList();
        var links = await db.PayrollAllowanceLinks.Where(l => alIds.Contains(l.AllowanceId) || l.RunId == run.Id).ToListAsync(ct);
        var adjustments = await db.PayrollAdjustments.Where(x => ids.Contains(x.EmployeeId) && ((x.Year == run.Year && x.Month == run.Month && x.Status == ApprovalState.Approved) || x.RunId == run.Id)).ToListAsync(ct);
        var period = run.Year * 100 + run.Month;
        var loans = await db.EmployeeLoans.Where(l => ids.Contains(l.EmployeeId) && l.Status == LoanStatus.Active).ToDictionaryAsync(l => l.Id, l => l.No, ct);
        var loanIds = loans.Keys.ToList();
        var instalments = await db.LoanInstalments.Where(x => (loanIds.Contains(x.LoanId) && x.Status == InstalmentStatus.Due && x.Year * 100 + x.Month <= period) || x.RunId == run.Id).ToListAsync(ct);
        var vehicles = await db.VehicleAssignments.Where(x => x.To == null && x.DriverId != null && driverIds.Contains(x.DriverId.Value))
            .Join(db.Vehicles, x => x.VehicleId, v => v.Id, (x, v) => new { x.DriverId, v.Plate }).ToListAsync(ct);
        var lines = await db.PayrollLines.Where(l => l.RunId == run.Id).ToDictionaryAsync(l => l.EmployeeId, ct);

        foreach (var x in adjustments) x.RunId = null;
        foreach (var x in instalments.Where(i => i.RunId == run.Id)) x.RunId = null;
        foreach (var l in links.Where(l => l.RunId == run.Id)) l.Active = false;
        foreach (var l in lines.Values) l.Excluded = true;

        foreach (var e in emps)
        {
            if (!lines.TryGetValue(e.Id, out var line)) { line = new PayrollLine { RunId = run.Id, EmployeeId = e.Id }; db.PayrollLines.Add(line); lines[e.Id] = line; }
            line.EmpNo = e.EmpNo; line.Name = e.Name; line.IsSaudi = e.IsSaudi; line.IdNumber = e.IdNumber; line.Iban = e.Iban; line.BankName = e.BankName;
            line.Department = e.DepartmentId is { } dep ? depts.GetValueOrDefault(dep) : null; line.Branch = e.Branch;
            line.Project = e.ProjectId is { } prj ? projects.GetValueOrDefault(prj) : null;
            line.JobTitle = e.JobTitle ?? (e.PositionId is { } pos ? positions.GetValueOrDefault(pos) : null);
            line.Vehicle = e.DriverId is { } drv ? vehicles.FirstOrDefault(v => v.DriverId == drv)?.Plate : null;
            if (!salaries.TryGetValue(e.Id, out var sal))
            {
                Zero(line); line.Excluded = true; line.Note = "لا يوجد هيكل راتب ساري في الفترة؛ أضفه من ملف الموظف ثم أعد الاحتساب."; line.Items = [];
                continue;
            }
            line.PayMethod = sal.PayMethod;
            var mine = leaves.Where(r => r.EmployeeId == e.Id).ToList();
            decimal unpaid = 0; int sf = 0, s3 = 0, su = 0;
            foreach (var r in mine.Where(r => r.To >= from && r.From <= to))
            {
                var t = types.GetValueOrDefault(r.TypeCode);
                if (r.TypeCode == "sick")
                {
                    for (var d = r.From > from ? r.From : from; d <= (r.To < to ? r.To : to); d = d.AddDays(1))
                    {
                        var prior = mine.Where(x => x.TypeCode == "sick").Sum(x => (int)HrService.OverlapDays(x.From, x.To, d.AddDays(-365), d.AddDays(-1)));
                        var share = HrRules.SickPayShare(prior);
                        if (share == 1m) sf++; else if (share > 0) s3++; else su++;
                    }
                }
                else if (t is { Paid: false }) unpaid += HrService.OverlapDays(r.From, r.To, from, to);
            }
            var days = att.Where(x => x.EmployeeId == e.Id).ToList();
            var leaveDays = mine.Where(r => r.To >= from && r.From <= to).SelectMany(r => Enumerable.Range(0, HrRules.Days(r.From, r.To)).Select(i => r.From.AddDays(i))).ToHashSet();
            var trips = e.DriverId is { } dd
                ? allowances.Where(x => x.DriverId == dd && !links.Any(l => l.AllowanceId == x.Id && l.Active && l.RunId != run.Id)).Select(x => (x.Id, x.TripNo, x.Amount - x.Paid)).ToList()
                : [];
            var adj = adjustments.Where(x => x.EmployeeId == e.Id && x.Status == ApprovalState.Approved && x.Year == run.Year && x.Month == run.Month).ToList();
            var inst = instalments.Where(x => x.EmployeeId == e.Id && loans.ContainsKey(x.LoanId) && x.Status == InstalmentStatus.Due && x.Year * 100 + x.Month <= period).OrderBy(x => x.Year * 100 + x.Month).ToList();
            var r0 = HrRules.Calculate(new HrRules.PayInput
            {
                PeriodFrom = from, PeriodTo = to, Hire = e.HireDate, LastDay = e.LastDay, IsSaudi = e.IsSaudi, Salary = sal,
                AbsentDays = days.Count(x => x.Status == HrDayStatus.Absent && !leaveDays.Contains(x.Day)), UnpaidLeaveDays = unpaid,
                SickFullDays = sf, SickThreeQuarterDays = s3, SickUnpaidDays = su,
                LateMinutes = days.Where(x => x.Status == HrDayStatus.Late).Sum(x => x.LateMinutes), OvertimeMinutes = days.Where(x => x.OvertimeApproved).Sum(x => x.OvertimeMinutes),
                TripAllowances = trips, Adjustments = adj.Select(x => (x.Id, x.Kind, x.Amount, x.Reason)).ToList(),
                Instalments = inst.Select(x => (x.Id, $"{loans[x.LoanId]}/{x.Seq}", x.Amount - x.Deducted)).ToList(),
            }, p);
            line.Excluded = false;
            line.PaidDays = r0.PaidDays; line.AbsentDays = days.Count(x => x.Status == HrDayStatus.Absent && !leaveDays.Contains(x.Day)); line.UnpaidLeaveDays = unpaid; line.SickDays = sf + s3 + su;
            line.LateMinutes = days.Where(x => x.Status == HrDayStatus.Late).Sum(x => x.LateMinutes); line.OvertimeMinutes = days.Where(x => x.OvertimeApproved).Sum(x => x.OvertimeMinutes);
            line.Basic = r0.Basic; line.Housing = r0.Housing; line.Transport = r0.Transport; line.OtherAllowances = r0.OtherAllowances; line.Overtime = r0.Overtime;
            line.TripAllowances = r0.TripAllowances; line.Bonuses = r0.Bonuses; line.Gross = r0.Gross; line.AttendanceDeductions = r0.AttendanceDeductions; line.GosiEmployee = r0.GosiEmployee;
            line.FixedDeductions = r0.FixedDeductions; line.Penalties = r0.Penalties; line.LoanDeductions = r0.LoanDeductions; line.TotalDeductions = r0.TotalDeductions; line.Net = r0.Net;
            line.GosiBase = r0.GosiBase; line.GosiEmployer = r0.GosiEmployer; line.Items = r0.Items; line.Note = r0.Notes.Count > 0 ? string.Join(" ", r0.Notes) : null;
            foreach (var (id, _, amount) in trips)
            {
                var l = links.FirstOrDefault(x => x.AllowanceId == id);
                if (l is null) { l = new PayrollAllowanceLink { AllowanceId = id }; db.PayrollAllowanceLinks.Add(l); links.Add(l); }
                l.RunId = run.Id; l.EmployeeId = e.Id; l.Amount = HrRules.R(amount); l.Active = true;
            }
            foreach (var x in adj) x.RunId = run.Id;
            foreach (var x in inst.Where(i => r0.InstalmentTaken.ContainsKey(i.Id))) x.RunId = run.Id;
        }
        var live = lines.Values.Where(l => !l.Excluded).ToList();
        run.Employees = live.Count; run.Gross = live.Sum(l => l.Gross); run.Deductions = live.Sum(l => l.TotalDeductions); run.Net = live.Sum(l => l.Net);
        run.EmployerCost = live.Sum(l => l.Gross + l.GosiEmployer); run.CalculatedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "payroll", run.Id, "احتساب المسير", $"{run.No} · {run.Employees} موظف · الإجمالي {run.Gross:#,0.00} · الصافي {run.Net:#,0.00}");
    }

    private static void Zero(PayrollLine l)
    {
        l.PaidDays = 0; l.AbsentDays = l.UnpaidLeaveDays = l.SickDays = 0; l.LateMinutes = l.OvertimeMinutes = 0;
        l.Basic = l.Housing = l.Transport = l.OtherAllowances = l.Overtime = l.TripAllowances = l.Bonuses = l.Gross = 0;
        l.AttendanceDeductions = l.GosiEmployee = l.FixedDeductions = l.Penalties = l.LoanDeductions = l.TotalDeductions = l.Net = l.GosiBase = l.GosiEmployer = 0;
    }

    public async Task ApprovedAsync(Actor a, PayrollRun run, CancellationToken ct = default)
    {
        var lines = await db.PayrollLines.Where(l => l.RunId == run.Id && !l.Excluded).ToListAsync(ct);
        await posting.PostAsync(a, HrEvents.PayrollApproved(run, lines, run.To), ct);
    }

    /// <summary>Reopening an approved run raises the reversal of its accrual (same version), then the version moves on.</summary>
    public async Task ReopenedAsync(Actor a, PayrollRun run, CancellationToken ct = default)
    {
        var lines = await db.PayrollLines.Where(l => l.RunId == run.Id && !l.Excluded).ToListAsync(ct);
        var e = HrEvents.PayrollApproved(run, lines, run.To);
        await posting.PostAsync(a, e with { Event = "approval-reversed", Memo = "عكس " + e.Memo, Lines = e.Lines.Select(l => l with { Debit = l.Credit, Credit = l.Debit }).ToList() }, ct);
    }

    /// <summary>Payment: allowances paid through the run are recorded as their payments, instalments settled (a shortfall moves to next month), event raised.</summary>
    public async Task PaidAsync(Actor a, PayrollRun run, DateOnly date, string? reference, CancellationToken ct = default)
    {
        var lines = await db.PayrollLines.Where(l => l.RunId == run.Id && !l.Excluded).ToListAsync(ct);
        foreach (var link in await db.PayrollAllowanceLinks.Where(l => l.RunId == run.Id && l.Active).ToListAsync(ct))
        {
            var al = await db.DriverAllowances.FirstOrDefaultAsync(x => x.Id == link.AllowanceId, ct);
            if (al is null) continue;
            var amount = Math.Min(link.Amount, al.Amount - al.Paid);
            if (amount <= 0) continue;
            var cid = DeterministicId($"payroll:{run.Id}:allowance:{al.Id}");
            if (await db.Payments.AnyAsync(x => x.ClientId == cid, ct)) continue;
            db.Payments.Add(new Payment { Kind = "allowance", DocId = al.Id, DocNo = al.TripNo, Amount = amount, Date = date, Method = "مسير الرواتب", Ref = run.No, Note = $"صُرف ضمن مسير {run.No}", ClientId = cid, CreatedBy = a.UserId });
            al.Paid += amount;
            audit.Write(a, "trip", al.TripId, "سداد رد السائق عبر الرواتب", $"{al.DriverName} · {amount:#,0.00} · {run.No}");
        }
        var taken = lines.SelectMany(l => l.Items.Where(i => i.Code == "loan" && i.RefId != null)).GroupBy(i => i.RefId!.Value).ToDictionary(g => g.Key, g => g.Sum(i => i.Amount));
        var insts = await db.LoanInstalments.Where(x => x.RunId == run.Id).ToListAsync(ct);
        foreach (var x in insts)
        {
            var v = taken.GetValueOrDefault(x.Id);
            x.Deducted += v;
            if (x.Deducted >= x.Amount) x.Status = InstalmentStatus.Deducted;
            else
            {
                x.Status = InstalmentStatus.Deferred;
                var rest = HrRules.R(x.Amount - x.Deducted);
                var next = new DateOnly(run.Year, run.Month, 1).AddMonths(1);
                var seq = await db.LoanInstalments.Where(i => i.LoanId == x.LoanId).MaxAsync(i => i.Seq, ct);
                db.LoanInstalments.Add(new LoanInstalment { LoanId = x.LoanId, EmployeeId = x.EmployeeId, Seq = seq + 1, Year = next.Year, Month = next.Month, Amount = rest });
            }
        }
        await db.SaveChangesAsync(ct);
        foreach (var loanId in insts.Select(i => i.LoanId).Distinct())
            if (!await db.LoanInstalments.AnyAsync(i => i.LoanId == loanId && i.Status == InstalmentStatus.Due, ct) && await db.EmployeeLoans.FirstOrDefaultAsync(l => l.Id == loanId, ct) is { } loan)
                loan.Status = LoanStatus.Settled;
        await posting.PostAsync(a, HrEvents.PayrollPaid(run, lines.Sum(l => l.Net), date, reference), ct);
    }

    public static Guid DeterministicId(string s) => new(MD5.HashData(Encoding.UTF8.GetBytes(s)));

    /// <summary>Payroll cost of a run grouped by department, branch, project or vehicle.</summary>
    public static object Costs(IEnumerable<PayrollLine> lines)
    {
        object By(Func<PayrollLine, string?> key) => lines.Where(l => !l.Excluded).GroupBy(l => key(l) ?? "—").Select(g => new
        {
            key = g.Key, employees = g.Count(), gross = g.Sum(l => l.Gross), net = g.Sum(l => l.Net), gosiEmployer = g.Sum(l => l.GosiEmployer),
            cost = g.Sum(l => l.Gross + l.GosiEmployer), tripAllowances = g.Sum(l => l.TripAllowances), overtime = g.Sum(l => l.Overtime),
        }).OrderByDescending(x => x.cost).ToList();
        return new { department = By(l => l.Department), branch = By(l => l.Branch), project = By(l => l.Project), vehicle = By(l => l.Vehicle) };
    }
}

/// <summary>
/// Salary transfer files (docs/HR.md «ملف تحويل الرواتب»). Two layouts, chosen in the payroll settings («BankFormat»):
///   wps — a WPS-style CSV (one header record «H» with the employer and totals, one «D» record per employee: national ID / iqama, name, IBAN,
///         bank code taken from the IBAN, basic, housing, other earnings, deductions, net, period);
///   sif — a SIF-style CSV (one «EDR» employee detail record per employee, then one «SCR» salary control record with the count and total).
/// Only employees paid by bank with an IBAN are included; the others are listed as cash. Each bank's exact template must be confirmed with the bank.
/// </summary>
public static class BankFiles
{
    public static readonly Dictionary<string, string> Formats = new() { ["wps"] = "WPS (سجل رأس + سجل لكل موظف)", ["sif"] = "SIF (EDR لكل موظف + SCR للتحكم)" };

    private static string M(decimal v) => v.ToString("0.00", CultureInfo.InvariantCulture);
    private static string C(string? v) => (v ?? "").Replace(",", " ").Replace("\"", "").Replace("\n", " ").Replace("\r", " ").Trim();

    public static (string Text, int Count, decimal Total, List<PayrollLine> Cash) Build(PayrollRun run, List<PayrollLine> lines, HrPolicy p, DateOnly valueDate)
    {
        var bank = lines.Where(l => !l.Excluded && l.Net > 0 && l.PayMethod == "bank" && !string.IsNullOrWhiteSpace(l.Iban)).OrderBy(l => l.EmpNo).ToList();
        var cash = lines.Where(l => !l.Excluded && l.Net > 0 && !bank.Contains(l)).ToList();
        var total = bank.Sum(l => l.Net);
        var period = $"{run.Year:0000}{run.Month:00}";
        var sb = new StringBuilder();
        string BankOf(string iban) => iban.Length >= 6 ? iban.Replace(" ", "")[4..6] : "";
        if (p.BankFormat == "sif")
        {
            foreach (var l in bank)
                sb.Append(string.Join(",", "EDR", C(l.IdNumber), C(p.BankCode), C(l.Iban?.Replace(" ", "")), $"{run.From:yyyy-MM-dd}", $"{run.To:yyyy-MM-dd}", l.PaidDays.ToString(CultureInfo.InvariantCulture),
                    M(l.Basic + l.Housing + l.Transport + l.OtherAllowances), M(l.Overtime + l.TripAllowances + l.Bonuses), M(l.TotalDeductions), M(l.Net), C(l.Name))).Append("\r\n");
            sb.Append(string.Join(",", "SCR", C(p.EstablishmentId), C(p.BankCode), $"{valueDate:yyyy-MM-dd}", DateTime.UtcNow.ToString("HHmm", CultureInfo.InvariantCulture), period,
                bank.Count.ToString(CultureInfo.InvariantCulture), M(total), "SAR", C(p.EmployerName))).Append("\r\n");
        }
        else
        {
            sb.Append(string.Join(",", "H", C(p.EmployerId), C(p.EstablishmentId), C(p.BankCode), C(p.EmployerIban?.Replace(" ", "")), $"{valueDate:yyyyMMdd}", period,
                bank.Count.ToString(CultureInfo.InvariantCulture), M(total), "SAR", C(p.EmployerName))).Append("\r\n");
            var i = 0;
            foreach (var l in bank)
                sb.Append(string.Join(",", "D", (++i).ToString(CultureInfo.InvariantCulture), C(l.IdNumber), C(l.Name), C(l.Iban?.Replace(" ", "")), BankOf(l.Iban ?? ""), M(l.Basic), M(l.Housing),
                    M(l.Transport + l.OtherAllowances + l.Overtime + l.TripAllowances + l.Bonuses), M(l.TotalDeductions), M(l.Net), period, C(l.EmpNo))).Append("\r\n");
        }
        return (sb.ToString(), bank.Count, total, cash);
    }
}
