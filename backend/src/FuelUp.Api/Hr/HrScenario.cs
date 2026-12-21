using FuelUp.Api.Controllers;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Hr;

/// <summary>
/// HR / payroll demo scenario (Seed__HrScenario=true), for trial environments only (refused when App__Environment is «production», like the
/// operations scenario). Loaded once into the first company (marker «hr_scenario_seeded»), safe at every start.
///
/// Accounts, created ONLY when a password is configured: Seed__HrPassword for all four, or per account Seed__HrPasswords__hr / __payroll /
/// __payroll_review / __payroll_approve (overrides). There is no fallback to the public demo password: a missing or weak password (Passwords.Problem,
/// or equal to the published demo password) skips that account with a warning, and the scenario data is then authored by the administrator.
/// Separated so every maker-checker step can be tried:
///   hr               موظف الموارد البشرية — Hr: Edit (files, leaves, attendance), no salaries
///   payroll          معدّ الرواتب — Hr: View, Payroll: Edit (prepare runs, adjustments, loans, settlements)
///   payroll.review   مراجع الرواتب — Payroll: View, PayrollApprove: View
///   payroll.approve  معتمد الرواتب — Payroll: View, PayrollApprove: Edit, PayrollPay: Edit (needs two-step verification)
/// Data: 4 departments with positions, 7 office employees and every own-company demo driver as an employee (linked; the demo driver account
/// gets «خدماتي»), salary structures, documents (one iqama expiring in 20 days), leaves (approved last month, one pending), attendance for the
/// last two months (lateness, one absence, approved overtime), a bonus and a fine, an active advance; last month's payroll processed to «paid»
/// through the real workflow (prepared, reviewed, approved, locked, paid by different accounts), and this month's run open (draft, calculated).
/// </summary>
public static class HrScenario
{
    public const string Marker = "hr_scenario_seeded";

    public static async Task RunAsync(FuelUpDb db, TenantContext tenant, IConfiguration cfg, IHostEnvironment env, ILogger log)
    {
        if (!OpsScenario.Allowed(cfg, env)) { log.LogError("Seed__HrScenario is ignored: the demo scenario is never loaded in production (App__Environment)."); return; }
        var company = await db.Companies.IgnoreQueryFilters().OrderBy(c => c.CreatedAt).FirstOrDefaultAsync();
        if (company is null) return;
        tenant.Set(company.Id);
        try
        {
            if (await db.Settings.AnyAsync(s => s.Key == Marker))
            {
                // already loaded: a password configured since the first run still creates the demo accounts that are missing (never a fallback password)
                await EnsureAccountsAsync(db, cfg, log);
                return;
            }
            var admin = await db.Users.Where(u => u.Role == Role.Admin && u.IsActive).OrderBy(u => u.CreatedAt).FirstOrDefaultAsync();
            if (admin is null) { log.LogWarning("HR scenario: no administrator yet, skipped"); return; }
            var all = Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit);
            var boss = new Actor(admin.Id, null, all, company.Id, Role.Admin);
            var hrUser = await AccountAsync(db, cfg, Accounts[0], log);
            var prep = await AccountAsync(db, cfg, Accounts[1], log);
            var rev = await AccountAsync(db, cfg, Accounts[2], log);
            var appr = await AccountAsync(db, cfg, Accounts[3], log);
            Actor As(User u) => new(u.Id, null, u.Permissions.ToDictionary(p => p.Section, p => p.Level), company.Id, u.Role);

            var today = HrService.Today();
            var thisMonth = new DateOnly(today.Year, today.Month, 1);
            var lastMonth = thisMonth.AddMonths(-1);

            // organisation
            Department Dep(string code, string name, string cc) { var d = new Department { Code = code, Name = name, CostCenter = cc }; db.Departments.Add(d); return d; }
            var dAdmin = Dep("ADM", "الإدارة العامة", "CC-100"); var dOps = Dep("OPS", "العمليات والنقل", "CC-200"); var dFin = Dep("FIN", "المالية", "CC-300"); var dWs = Dep("WS", "الورشة والصيانة", "CC-400");
            dFin.ParentId = dAdmin.Id; dOps.ParentId = dAdmin.Id; dWs.ParentId = dOps.Id;
            JobPosition Pos(string t, Department d, string g) { var p = new JobPosition { Title = t, DepartmentId = d.Id, Grade = g }; db.JobPositions.Add(p); return p; }
            var pGm = Pos("مدير عام", dAdmin, "A1"); var pHr = Pos("أخصائي موارد بشرية", dAdmin, "B2"); var pAcc = Pos("محاسب", dFin, "B2");
            var pOpsM = Pos("مشرف عمليات", dOps, "B1"); var pDrv = Pos("سائق صهريج", dOps, "C1"); var pMech = Pos("فني صيانة", dWs, "C1");
            var shift = await db.WorkShifts.FirstOrDefaultAsync(s => s.IsDefault) ?? new WorkShift { Name = "الدوام الإداري", IsDefault = true };
            var drvShift = new WorkShift { Name = "دوام السائقين", Start = new(6, 0), End = new(16, 0), BreakMinutes = 60, GraceMinutes = 30, WorkDays = [0, 1, 2, 3, 4, 6] };
            db.WorkShifts.Add(drvShift);
            await db.SaveChangesAsync();

            var yearStart = new DateOnly(today.Year, 1, 1);
            var emps = new List<(HrEmployee E, decimal Basic, decimal Housing, decimal Transport)>();
            HrEmployee Emp(string no, string name, bool saudi, string nat, string g, DateOnly hire, Department d, JobPosition p, string branch, decimal basic, decimal housing, decimal transport, string? iban, string? idNo)
            {
                var e = new HrEmployee
                {
                    EmpNo = no, Name = name, IsSaudi = saudi, Nationality = nat, Gender = g, BirthDate = hire.AddYears(-30), HireDate = hire, DepartmentId = d.Id, PositionId = p.Id, JobTitle = p.Title,
                    Branch = branch, ContractType = saudi ? HrContractType.Indefinite : HrContractType.Fixed, ContractEnd = saudi ? null : new DateOnly(today.Year + 1, hire.Month, Math.Min(hire.Day, 28)),
                    BankName = iban is null ? null : "مصرف الراجحي", Iban = iban, IdNumber = idNo, IdExpiry = saudi ? null : today.AddDays(200), ShiftId = shift.Id, CreatedBy = admin.Id,
                    Phone = "05" + no[^4..].PadLeft(8, '0'),
                    // a file opened on 1 January with the balance carried over from the previous system (hired before), so long service does not pile up years of leave
                    LeaveOpeningDate = hire < yearStart ? yearStart : hire, LeaveOpening = hire < yearStart ? 4 + hire.DayNumber % 12 : 0,
                };
                db.HrEmployees.Add(e); emps.Add((e, basic, housing, transport));
                return e;
            }
            var gm = Emp("E-1001", "عبدالله محمد القحطاني", true, "سعودي", "M", today.AddYears(-12).AddDays(-40), dAdmin, pGm, "الرياض", 18000, 4500, 1500, "SA0380000000608010167519", "1012345678");
            var hrE = Emp("E-1002", "نورة سعد العتيبي", true, "سعودية", "F", today.AddYears(-3).AddDays(-100), dAdmin, pHr, "الرياض", 8000, 2000, 800, "SA4420000001234567891234", "1023456789");
            var acc = Emp("E-1003", "محمد أحمد عبدالرحمن", false, "مصري", "M", today.AddYears(-6).AddDays(-15), dFin, pAcc, "الرياض", 7000, 1750, 700, "SA0380000000608010167519", "2345678901");
            var ops = Emp("E-1004", "خالد فهد الدوسري", true, "سعودي", "M", today.AddYears(-1).AddDays(-200), dOps, pOpsM, "الدمام", 9000, 2250, 900, "SA4420000001234567891234", "1034567890");
            var mech = Emp("E-1005", "راجيش كومار", false, "هندي", "M", today.AddYears(-4).AddDays(-60), dWs, pMech, "الدمام", 3500, 875, 350, "SA0380000000608010167519", "2456789012");
            var mech2 = Emp("E-1006", "أنور حسين", false, "باكستاني", "M", today.AddMonths(-2).AddDays(-10), dWs, pMech, "الدمام", 3000, 750, 300, null, "2567890123");
            var acc2 = Emp("E-1007", "سارة علي الشهري", true, "سعودية", "F", today.AddYears(-2).AddDays(-30), dFin, pAcc, "الرياض", 6500, 1625, 650, "SA4420000001234567891234", "1045678901");
            hrE.UserId = hrUser?.Id; acc.UserId = prep?.Id; acc2.UserId = rev?.Id; gm.UserId = appr?.Id;
            foreach (var (e, _, _, _) in emps) if (e.Id != gm.Id) e.ManagerId = e.DepartmentId == dOps.Id || e.DepartmentId == dWs.Id ? ops.Id : gm.Id;
            ops.ManagerId = gm.Id; dAdmin.ManagerEmployeeId = gm.Id; dOps.ManagerEmployeeId = ops.Id; dFin.ManagerEmployeeId = acc.Id;
            mech2.ProbationDays = 90;

            // own drivers become employees (the fleet keeps its driver record; the link carries leaves, trips and allowances)
            var drivers = await db.Drivers.Where(d => d.CarrierId == null).OrderBy(d => d.Name).Take(6).ToListAsync();
            var n = 2000;
            foreach (var d in drivers)
            {
                if (await db.HrEmployees.AnyAsync(e => e.DriverId == d.Id)) continue;
                var e = Emp($"E-{++n}", d.Name, n % 2 == 0, n % 2 == 0 ? "سعودي" : "سوداني", "M", today.AddYears(-1 - n % 4).AddDays(-n % 90), dOps, pDrv, "الدمام", 4000, 1000, 400,
                    n % 3 == 0 ? null : "SA0380000000608010167519", d.NationalId ?? $"2{n:000000000}");
                e.DriverId = d.Id; e.ShiftId = drvShift.Id; e.ManagerId = ops.Id; e.Phone = d.Phone ?? e.Phone;
                if (await db.Users.Where(u => u.DriverId == d.Id && u.IsActive).Select(u => (Guid?)u.Id).FirstOrDefaultAsync() is { } du && !await db.HrEmployees.AnyAsync(x => x.UserId == du)) e.UserId = du;
            }
            await db.SaveChangesAsync();

            foreach (var (e, b, h, t) in emps)
            {
                var s = new SalaryStructure { EmployeeId = e.Id, EffectiveFrom = e.HireDate, Basic = b, Housing = h, Transport = t, PayMethod = e.Iban is null ? "cash" : "bank", CreatedBy = admin.Id };
                if (e.DriverId != null) s.Allowances.Add(new SalaryItem("بدل طعام", 300));
                if (e.Id == gm.Id) s.Allowances.Add(new SalaryItem("بدل اتصال", 500));
                db.SalaryStructures.Add(s);
            }
            // documents
            db.HrDocuments.Add(new HrDocument { EmployeeId = mech.Id, Kind = "iqama", Number = mech.IdNumber, IssueDate = today.AddYears(-1).AddDays(20), Expiry = today.AddDays(20), CreatedBy = admin.Id });
            db.HrDocuments.Add(new HrDocument { EmployeeId = acc.Id, Kind = "passport", Number = "A12345678", IssueDate = today.AddYears(-4), Expiry = today.AddYears(1), CreatedBy = admin.Id });
            db.HrDocuments.Add(new HrDocument { EmployeeId = ops.Id, Kind = "contract", Title = "عقد العمل", IssueDate = ops.HireDate, CreatedBy = admin.Id });
            db.HrDocuments.Add(new HrDocument { EmployeeId = mech.Id, Kind = "medical", Title = "التأمين الطبي — الفئة C", Number = "MED-77812", Expiry = today.AddDays(75), CreatedBy = admin.Id });
            await db.SaveChangesAsync();

            // leaves: one approved in last month, one pending
            var types = await db.LeaveTypes.ToDictionaryAsync(t => t.Code);
            var audit = new AuditWriter(db);
            var hrs = new HrService(db, audit);
            var hrActor = hrUser is null ? boss : As(hrUser);
            if (types.TryGetValue("annual", out var annual))
            {
                var r = await hrs.NewLeaveAsync(hrActor, acc2, annual, lastMonth.AddDays(9), lastMonth.AddDays(13), "إجازة سنوية", "hr");
                r.Status = LeaveStatus.Approved; r.DecidedBy = admin.Id; r.DecidedAt = DateTimeOffset.UtcNow; r.DecisionNote = "معتمدة";
                var p2 = await hrs.NewLeaveAsync(hrActor, mech, annual, today.AddDays(10), today.AddDays(16), "زيارة الأهل", "self");
                _ = p2;
            }
            if (types.TryGetValue("sick", out var sick))
            {
                var r = await hrs.NewLeaveAsync(hrActor, ops, sick, lastMonth.AddDays(3), lastMonth.AddDays(4), "تقرير طبي", "hr");
                r.Status = LeaveStatus.Approved; r.DecidedBy = admin.Id; r.DecidedAt = DateTimeOffset.UtcNow;
            }
            await db.SaveChangesAsync();

            // attendance for last month and this month to date
            var p = await HrPolicyStore.GetAsync(db);
            var leaveDays = await db.LeaveRequests.Where(r => r.Status == LeaveStatus.Approved).Select(r => new { r.EmployeeId, r.From, r.To }).ToListAsync();
            var rnd = new Random(42);
            foreach (var (e, _, _, _) in emps)
            {
                var sh = e.ShiftId == drvShift.Id ? drvShift : shift;
                for (var d = lastMonth > e.HireDate ? lastMonth : e.HireDate; d < today; d = d.AddDays(1))
                {
                    if (!sh.WorkDays.Contains((int)d.DayOfWeek) || p.Holidays.Any(h => h.Date == d)) continue;
                    if (leaveDays.Any(l => l.EmployeeId == e.Id && l.From <= d && l.To >= d)) continue;
                    var x = new HrAttendance { EmployeeId = e.Id, Day = d, Source = e.DriverId != null ? "trip" : "device", UpdatedBy = admin.Id };
                    var roll = rnd.Next(100);
                    if (e.Id == mech.Id && d.Day == 12) { x.Source = "absence"; x.Status = HrDayStatus.Absent; x.Note = "غياب بدون عذر"; db.HrAttendance.Add(x); continue; }
                    var lateMin = roll < 8 ? 25 + rnd.Next(40) : rnd.Next(10);
                    var inAt = d.ToDateTime(sh.Start).AddMinutes(lateMin - 5);
                    var outAt = d.ToDateTime(sh.End).AddMinutes(roll > 90 ? 90 + rnd.Next(60) : rnd.Next(10));
                    x.InAt = new DateTimeOffset(inAt, TimeSpan.FromHours(3)).ToUniversalTime(); x.OutAt = new DateTimeOffset(outAt, TimeSpan.FromHours(3)).ToUniversalTime();
                    await hrs.ApplyDayAsync(x, e);
                    x.OvertimeApproved = x.OvertimeMinutes > 0 && d < thisMonth;
                    db.HrAttendance.Add(x);
                }
            }
            await db.SaveChangesAsync();

            // adjustments and an advance
            var prepActor = prep is null ? boss : As(prep);
            var apprActor = appr is null ? boss : As(appr);
            db.PayrollAdjustments.Add(new PayrollAdjustment { EmployeeId = ops.Id, Year = lastMonth.Year, Month = lastMonth.Month, Kind = AdjustmentKind.Bonus, Amount = 1500, Reason = "مكافأة إنجاز خطة التوريد", CreatedBy = prepActor.UserId, Status = ApprovalState.Approved, DecidedBy = apprActor.UserId, DecidedAt = DateTimeOffset.UtcNow });
            db.PayrollAdjustments.Add(new PayrollAdjustment { EmployeeId = mech.Id, Year = lastMonth.Year, Month = lastMonth.Month, Kind = AdjustmentKind.Fine, Amount = 200, Reason = "مخالفة تعليمات السلامة في الورشة", CreatedBy = prepActor.UserId, Status = ApprovalState.Approved, DecidedBy = apprActor.UserId, DecidedAt = DateTimeOffset.UtcNow });
            db.PayrollAdjustments.Add(new PayrollAdjustment { EmployeeId = acc.Id, Year = thisMonth.Year, Month = thisMonth.Month, Kind = AdjustmentKind.Incentive, Amount = 750, Reason = "حافز إقفال الحسابات", CreatedBy = prepActor.UserId });
            var loan = new EmployeeLoan { No = await DocNumbers.NextAsync(db, "LN"), EmployeeId = mech.Id, Kind = LoanKind.Advance, Amount = 3000, Instalments = 3, StartYear = lastMonth.Year, StartMonth = lastMonth.Month, Reason = "سلفة ظروف عائلية", CreatedBy = prepActor.UserId, Status = LoanStatus.Active, DecidedBy = apprActor.UserId, DecidedAt = DateTimeOffset.UtcNow };
            db.EmployeeLoans.Add(loan);
            foreach (var (seq, y, m, amount) in HrRules.Schedule(loan.Amount, loan.Instalments, loan.StartYear, loan.StartMonth))
                db.LoanInstalments.Add(new LoanInstalment { LoanId = loan.Id, EmployeeId = loan.EmployeeId, Seq = seq, Year = y, Month = m, Amount = amount });
            var posting = new HrEventOutbox(db);
            await posting.PostAsync(apprActor, HrEvents.LoanDisbursed(loan, mech.Name, lastMonth));
            await db.SaveChangesAsync();

            // last month: the full workflow by separate accounts; this month: open draft
            var engine = new PayrollEngine(db, audit, posting);
            var (f1, t1) = HrRules.Bounds(lastMonth.Year, lastMonth.Month);
            var done = new PayrollRun { No = $"PR-{lastMonth.Year:0000}{lastMonth.Month:00}", Year = lastMonth.Year, Month = lastMonth.Month, From = f1, To = t1, PreparedBy = prepActor.UserId };
            db.PayrollRuns.Add(done);
            await engine.CalculateAsync(prepActor, done);
            await db.SaveChangesAsync();
            var revActor = rev is null ? boss : As(rev);
            done.Status = PayrollStatus.Reviewed; done.ReviewedBy = revActor.UserId; done.ReviewedAt = DateTimeOffset.UtcNow;
            done.Status = PayrollStatus.Approved; done.ApprovedBy = apprActor.UserId; done.ApprovedAt = DateTimeOffset.UtcNow;
            await engine.ApprovedAsync(apprActor, done);
            done.Status = PayrollStatus.Locked; done.LockedBy = apprActor.UserId; done.LockedAt = DateTimeOffset.UtcNow;
            done.Status = PayrollStatus.Paid; done.PaidBy = apprActor.UserId; done.PaidAt = DateTimeOffset.UtcNow; done.PaidDate = t1; done.PaymentRef = "TRX-DEMO-" + lastMonth.ToString("yyyyMM");
            await db.SaveChangesAsync();
            await engine.PaidAsync(apprActor, done, t1, done.PaymentRef);
            audit.Write(apprActor, "payroll", done.Id, "سيناريو تجريبي: مسير مصروف", done.No);
            await db.SaveChangesAsync();
            var (f2, t2) = HrRules.Bounds(thisMonth.Year, thisMonth.Month);
            var open = new PayrollRun { No = $"PR-{thisMonth.Year:0000}{thisMonth.Month:00}", Year = thisMonth.Year, Month = thisMonth.Month, From = f2, To = t2, PreparedBy = prepActor.UserId, Note = "مسير الشهر الحالي (قيد الإعداد)" };
            db.PayrollRuns.Add(open);
            await engine.CalculateAsync(prepActor, open);
            db.Settings.Add(new Setting { Key = Marker, Value = DateTimeOffset.UtcNow.ToString("o") });
            await db.SaveChangesAsync();
            log.LogWarning("HR scenario loaded: {Employees} employees, runs {Done} (paid) and {Open} (draft); accounts hr / payroll / payroll.review / payroll.approve", emps.Count, done.No, open.No);
        }
        finally { tenant.Clear(); }
    }

    /// <summary>The configured password of a demo account: Seed:HrPasswords:{user with '.' as '_'}, else Seed:HrPassword; null when neither is set.</summary>
    public static string? PasswordFor(IConfiguration cfg, string username) =>
        cfg[$"Seed:HrPasswords:{username.Replace('.', '_')}"] is { Length: > 0 } own ? own : cfg["Seed:HrPassword"] is { Length: > 0 } all ? all : null;

    /// <summary>The four demo accounts, their sections and the employee file each one is linked to.</summary>
    public record DemoAccount(string Username, string Name, string EmpNo, Dictionary<Section, PermissionLevel> Perms);
    public static readonly DemoAccount[] Accounts =
    [
        new("hr", "موظف الموارد البشرية", "E-1002", new() { [Section.Hr] = PermissionLevel.Edit }),
        new("payroll", "معدّ الرواتب", "E-1003", new() { [Section.Hr] = PermissionLevel.View, [Section.Payroll] = PermissionLevel.Edit, [Section.Export] = PermissionLevel.Edit }),
        new("payroll.review", "مراجع الرواتب", "E-1007", new() { [Section.Hr] = PermissionLevel.View, [Section.Payroll] = PermissionLevel.View, [Section.PayrollApprove] = PermissionLevel.View, [Section.Export] = PermissionLevel.Edit }),
        new("payroll.approve", "معتمد الرواتب", "E-1001", new() { [Section.Hr] = PermissionLevel.View, [Section.Payroll] = PermissionLevel.View, [Section.PayrollApprove] = PermissionLevel.Edit, [Section.PayrollPay] = PermissionLevel.Edit, [Section.Export] = PermissionLevel.Edit }),
    ];

    /// <summary>
    /// Scenario already loaded (a later start): creates the demo accounts that are still missing — only those with a configured, strong password
    /// (same rules as the first run, no fallback) — and links each to its employee file when that file has no account yet. Existing accounts are untouched.
    /// </summary>
    public static async Task EnsureAccountsAsync(FuelUpDb db, IConfiguration cfg, ILogger log)
    {
        var made = new List<string>();
        foreach (var d in Accounts)
        {
            var exists = await db.Users.IgnoreQueryFilters().AnyAsync(x => x.Username == d.Username);
            if (exists || PasswordFor(cfg, d.Username) is null) continue;
            var u = await AccountAsync(db, cfg, d, log);
            if (u is null) continue;
            made.Add(d.Username);
            var emp = await db.HrEmployees.FirstOrDefaultAsync(e => e.EmpNo == d.EmpNo && e.UserId == null);
            if (emp is not null && !await db.HrEmployees.AnyAsync(e => e.UserId == u.Id)) { emp.UserId = u.Id; await db.SaveChangesAsync(); }
        }
        if (made.Count > 0) log.LogWarning("HR scenario: demo accounts created on a later start: {Accounts}", string.Join(", ", made));
    }

    private static Task<User?> AccountAsync(FuelUpDb db, IConfiguration cfg, DemoAccount d, ILogger log) => AccountAsync(db, cfg, d.Username, d.Name, d.Perms, log);

    private static async Task<User?> AccountAsync(FuelUpDb db, IConfiguration cfg, string username, string name, Dictionary<Section, PermissionLevel> perms, ILogger log)
    {
        var u = await db.Users.IgnoreQueryFilters().Include(x => x.Permissions).FirstOrDefaultAsync(x => x.Username == username);
        if (u is not null) return u.CompanyId == db.CurrentCompanyId ? u : null;
        var password = PasswordFor(cfg, username);
        if (password is null) { log.LogWarning("HR scenario: account {User} not created (set Seed__HrPassword or Seed__HrPasswords__{Key}); the demo data is authored by the administrator", username, username.Replace('.', '_')); return null; }
        if (password == DemoSeeder.DemoPassword) { log.LogWarning("HR scenario: account {User} not created (the published demo password is not accepted)", username); return null; }
        if (Passwords.Problem(password, username) is { } problem) { log.LogWarning("HR scenario: account {User} not created ({Problem})", username, problem); return null; }
        u = new User { Username = username, DisplayName = name + " (تجريبي)", Role = Role.Custom, PasswordHash = Passwords.Hash(password) };
        u.Permissions = perms.Select(kv => new UserPermission { UserId = u.Id, Section = kv.Key, Level = kv.Value }).ToList();
        db.Users.Add(u);
        await db.SaveChangesAsync();
        return u;
    }
}
