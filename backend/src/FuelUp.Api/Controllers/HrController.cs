using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Hr;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «الموارد البشرية» (docs/HR.md): employee files, departments and positions, HR documents. Hr: View to read, Hr: Edit to change;
// salary amounts only with Payroll: View (see HrAccess). Module «hr».

public record HrEmployeeInput(
    [StringLength(20)] string? EmpNo, [Required, StringLength(120, MinimumLength = 2)] string Name, [StringLength(120)] string? NameEn, bool IsSaudi,
    [StringLength(60)] string? Nationality, [RegularExpression("^(M|F)$")] string? Gender, DateOnly? BirthDate, [StringLength(30)] string? MaritalStatus,
    [StringLength(20)] string? IdNumber, DateOnly? IdExpiry, [StringLength(20)] string? PassportNo, DateOnly? PassportExpiry,
    [StringLength(20)] string? Phone, [EmailAddress, StringLength(120)] string? Email, [StringLength(300)] string? Address,
    Guid? DepartmentId, Guid? PositionId, [StringLength(100)] string? JobTitle, [StringLength(80)] string? Branch, [StringLength(120)] string? Sponsor,
    DateOnly HireDate, HrContractType ContractType, DateOnly? ContractEnd, [Range(0, 180)] int? ProbationDays,
    [StringLength(80)] string? BankName, [StringLength(34)] string? Iban, [StringLength(20)] string? GosiNo,
    [StringLength(200)] string? Qualification, [Range(0, 60)] decimal? ExperienceYears, [StringLength(1000)] string? Experience,
    Guid? ManagerId, Guid? ShiftId, Guid? ProjectId, Guid? DriverId, Guid? UserId, Guid? CustodyEmployeeId,
    [Range(-60, 200)] decimal? LeaveOpening, DateOnly? LeaveOpeningDate, [StringLength(1000)] string? Note, EmploymentStatus? Status = null);
public record FromDriversInput(DateOnly? HireDate);
public record SalaryInput(DateOnly EffectiveFrom, [Range(typeof(decimal), "0", "1000000")] decimal Basic, [Range(typeof(decimal), "0", "1000000")] decimal Housing,
    [Range(typeof(decimal), "0", "1000000")] decimal Transport, [MaxLength(20)] List<SalaryItemInput>? Allowances, [MaxLength(20)] List<SalaryItemInput>? Deductions,
    [RegularExpression("^(bank|cash)$")] string? PayMethod, [StringLength(300)] string? Note);
public record SalaryItemInput([Required, StringLength(60, MinimumLength = 2)] string Name, [Range(typeof(decimal), "0", "1000000")] decimal Amount);
public record DepartmentInput([Required, StringLength(100, MinimumLength = 2)] string Name, [StringLength(20)] string? Code, Guid? ParentId, Guid? ManagerEmployeeId, [StringLength(40)] string? CostCenter, bool IsActive = true);
public record PositionInput([Required, StringLength(100, MinimumLength = 2)] string Title, Guid? DepartmentId, Guid? ParentId, [StringLength(20)] string? Grade, bool IsActive = true);
public record HrDocInput(Guid EmployeeId, [Required, RegularExpression("^(iqama|nationalId|passport|contract|workPermit|medical|license|certificate|other)$")] string Kind,
    [StringLength(100)] string? Title, [StringLength(40)] string? Number, DateOnly? IssueDate, DateOnly? Expiry, [StringLength(500)] string? Note);

[ApiController, Route("api/hr"), Module(Modules.Hr)]
public class HrController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, HrService hr, FileStore store, SecurityEvents events) : ControllerBase
{
    public static readonly Dictionary<string, string> DocKinds = new()
    {
        ["iqama"] = "الإقامة", ["nationalId"] = "الهوية الوطنية", ["passport"] = "جواز السفر", ["contract"] = "عقد العمل", ["workPermit"] = "رخصة العمل",
        ["medical"] = "التأمين الطبي", ["license"] = "رخصة القيادة", ["certificate"] = "شهادة / مؤهل", ["other"] = "أخرى",
    };
    public const string DocFileOwner = "hrdoc";

    /// <summary>Lists for the forms and filters, and what the signed-in user may do.</summary>
    [HttpGet("meta")]
    public async Task<IActionResult> Meta()
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var linkedDrivers = await db.HrEmployees.Where(e => e.DriverId != null).Select(e => e.DriverId!.Value).ToListAsync();
        var linkedUsers = await db.HrEmployees.Where(e => e.UserId != null).Select(e => e.UserId!.Value).ToListAsync();
        return Ok(new
        {
            departments = await db.Departments.OrderBy(d => d.Name).Select(d => new { d.Id, d.Name, d.Code, d.ParentId, d.IsActive }).ToListAsync(),
            positions = await db.JobPositions.OrderBy(p => p.Title).Select(p => new { p.Id, p.Title, p.DepartmentId, p.IsActive }).ToListAsync(),
            shifts = await db.WorkShifts.Where(s => s.IsActive).OrderBy(s => s.Name).Select(s => new { s.Id, s.Name, s.IsDefault }).ToListAsync(),
            leaveTypes = await db.LeaveTypes.Where(t => t.IsActive).OrderBy(t => t.SortOrder).Select(t => new { t.Id, t.Code, t.Name, t.Paid, t.Days, t.PerOccurrence, t.NeedsDocument }).ToListAsync(),
            employees = await db.HrEmployees.OrderBy(e => e.Name).Select(e => new { e.Id, e.Name, e.EmpNo, e.Status, e.DriverId, e.UserId }).ToListAsync(),
            drivers = (await db.Drivers.Where(d => d.CarrierId == null).OrderBy(d => d.Name).Select(d => new { d.Id, d.Name, d.EmpNo }).ToListAsync())
                .Select(d => new { d.Id, d.Name, d.EmpNo, linked = linkedDrivers.Contains(d.Id) }),
            users = (await db.Users.Where(u => u.IsActive && u.Role != Role.Carrier && u.Role != Role.Contractor && u.Role != Role.Consultant).OrderBy(u => u.DisplayName)
                .Select(u => new { u.Id, u.DisplayName, u.Username, u.DriverId }).ToListAsync()).Select(u => new { u.Id, u.DisplayName, u.Username, u.DriverId, linked = linkedUsers.Contains(u.Id) }),
            projects = await db.Contracts.OrderByDescending(c => c.From).Select(c => new { c.Id, c.No, c.Title }).Take(300).ToListAsync(),
            custodyEmployees = await db.Employees.Where(x => x.IsActive).OrderBy(x => x.Name).Select(x => new { x.Id, x.Name, x.EmpNo }).ToListAsync(),
            branches = await db.HrEmployees.Where(e => e.Branch != null).Select(e => e.Branch!).Distinct().OrderBy(x => x).ToListAsync(),
            docKinds = DocKinds,
            can = new
            {
                edit = a.Can(Section.Hr, PermissionLevel.Edit), pay = HrAccess.SeesPay(a), prepare = a.Can(Section.Payroll, PermissionLevel.Edit),
                review = a.Can(Section.Payroll) && a.Can(Section.PayrollApprove), approve = a.Can(Section.Payroll) && a.Can(Section.PayrollApprove, PermissionLevel.Edit),
                payOut = a.Can(Section.Payroll) && a.Can(Section.PayrollPay, PermissionLevel.Edit), export = a.Can(Section.Export, PermissionLevel.Edit),
            },
        });
    }

    // ───────────── employees ─────────────

    [HttpGet("employees")]
    public async Task<IActionResult> List([FromQuery] EmploymentStatus? status, [FromQuery] Guid? departmentId, [FromQuery] string? q)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var query = db.HrEmployees.AsQueryable();
        if (status is { } s) query = query.Where(e => e.Status == s);
        if (departmentId is { } d) query = query.Where(e => e.DepartmentId == d);
        if (!string.IsNullOrWhiteSpace(q)) { var t = q.Trim(); query = query.Where(e => e.Name.Contains(t) || e.EmpNo.Contains(t) || (e.IdNumber != null && e.IdNumber.Contains(t)) || (e.Phone != null && e.Phone.Contains(t))); }
        var rows = await query.OrderBy(e => e.EmpNo).Take(ExportMode.Cap(HttpContext, 2000)).ToListAsync();
        var depts = await db.Departments.ToDictionaryAsync(x => x.Id, x => x.Name);
        var positions = await db.JobPositions.ToDictionaryAsync(x => x.Id, x => x.Title);
        var today = HrService.Today();
        var warn = await new DocumentService(db).WarnDaysAsync();
        var ids = rows.Select(r => r.Id).ToList();
        var docs = await db.HrDocuments.Where(x => ids.Contains(x.EmployeeId) && x.Expiry != null).Select(x => new { x.EmployeeId, x.Expiry }).ToListAsync();
        var pay = HrAccess.SeesPay(a);
        var salaries = pay ? (await db.SalaryStructures.Where(x => ids.Contains(x.EmployeeId) && x.EffectiveFrom <= today).ToListAsync())
            .GroupBy(x => x.EmployeeId).ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.EffectiveFrom).First()) : [];
        return Ok(new
        {
            rows = rows.Select(e =>
            {
                var dates = docs.Where(x => x.EmployeeId == e.Id).Select(x => x.Expiry).Append(e.IdExpiry).Append(e.PassportExpiry).Where(x => x != null).ToList();
                var st = dates.Select(x => DocRules.Status(x, today, warn)).ToList();
                var sal = salaries.GetValueOrDefault(e.Id);
                return new
                {
                    e.Id, e.EmpNo, e.Name, e.NameEn, e.IsSaudi, e.Nationality, e.IdNumber, e.IdExpiry, e.Phone, e.JobTitle, e.Branch, e.HireDate, e.Status, statusLabel = StatusLabel(e.Status),
                    e.DepartmentId, department = e.DepartmentId is { } dd ? depts.GetValueOrDefault(dd) : null, position = e.PositionId is { } pp ? positions.GetValueOrDefault(pp) : null,
                    e.DriverId, e.UserId, isDriver = e.DriverId != null, serviceYears = Math.Round(HrRules.ServiceYears(e.HireDate, e.LastDay ?? today), 1),
                    docsExpired = st.Count(x => x == DocRules.Expired), docsSoon = st.Count(x => x == DocRules.Soon),
                    salary = pay && sal != null ? new { sal.Basic, sal.Housing, sal.Transport, total = sal.Fixed } : null,
                };
            }),
            totals = new
            {
                all = rows.Count, active = rows.Count(r => r.Status == EmploymentStatus.Active), saudi = rows.Count(r => r.IsSaudi && r.Status == EmploymentStatus.Active),
                drivers = rows.Count(r => r.DriverId != null && r.Status == EmploymentStatus.Active), terminated = rows.Count(r => r.Status == EmploymentStatus.Terminated),
            },
            seesPay = pay,
        });
    }

    public static string StatusLabel(EmploymentStatus s) => s switch { EmploymentStatus.Active => "على رأس العمل", EmploymentStatus.Suspended => "موقوف", _ => "انتهت خدمته" };

    [HttpGet("employees/{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الموظف");
        var today = HrService.Today();
        var p = await HrPolicyStore.GetAsync(db);
        var warn = await new DocumentService(db).WarnDaysAsync();
        var pay = HrAccess.SeesPay(a);
        var docs = await db.HrDocuments.Where(x => x.EmployeeId == id).OrderBy(x => x.Expiry).ToListAsync();
        var docIds = docs.Select(d => d.Id).ToList();
        var files = await db.Attachments.Where(f => f.OwnerType == DocFileOwner && docIds.Contains(f.OwnerId)).Select(f => new { f.Id, f.OwnerId, f.FileName, f.ContentType, f.Size }).ToListAsync();
        // a driver's fleet documents (licence…) stay in «وثائق المركبات والسائقين»: shown here read-only
        var fleetDocs = e.DriverId is { } did ? await db.Documents.Where(d => d.OwnerKind == "driver" && d.OwnerId == did)
            .Join(db.DocumentTypes, d => d.TypeId, t => t.Id, (d, t) => new { d.Id, type = t.Name, d.Number, d.Expiry }).ToListAsync() : [];
        var users = await db.Users.Select(u => new { u.Id, u.DisplayName }).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var leaves = await db.LeaveRequests.Where(r => r.EmployeeId == id).OrderByDescending(r => r.From).Take(50).ToListAsync();
        var types = await db.LeaveTypes.ToDictionaryAsync(t => t.Code, t => t.Name);
        var since = today.AddDays(-45);
        var att = await db.HrAttendance.Where(x => x.EmployeeId == id && x.Day >= since).OrderByDescending(x => x.Day).ToListAsync();
        var payslips = pay ? await db.PayrollLines.Where(l => l.EmployeeId == id && !l.Excluded).Join(db.PayrollRuns, l => l.RunId, r => r.Id, (l, r) => new { l.Id, runId = r.Id, r.No, r.Year, r.Month, status = r.Status, l.Gross, l.TotalDeductions, l.Net })
            .OrderByDescending(x => x.Year).ThenByDescending(x => x.Month).Take(24).ToListAsync() : null;
        var loans = pay ? await db.EmployeeLoans.Where(l => l.EmployeeId == id).OrderByDescending(l => l.CreatedAt).ToListAsync() : null;
        var loanLeft = pay ? (await db.LoanInstalments.Where(i => i.EmployeeId == id && i.Status == InstalmentStatus.Due).ToListAsync()).GroupBy(i => i.LoanId).ToDictionary(g => g.Key, g => g.Sum(i => i.Amount - i.Deducted)) : [];
        var salaries = pay ? await db.SalaryStructures.Where(s => s.EmployeeId == id).OrderByDescending(s => s.EffectiveFrom).ToListAsync() : null;
        var current = salaries?.FirstOrDefault(s => s.EffectiveFrom <= today);
        var driver = e.DriverId is { } dr ? await db.Drivers.Where(d => d.Id == dr).Select(d => new { d.Id, d.Name, d.EmpNo, d.Phone }).FirstOrDefaultAsync() : null;
        var user = e.UserId is { } uid ? await db.Users.Where(u => u.Id == uid).Select(u => new { u.Id, u.Username, u.DisplayName, u.Role, u.IsActive }).FirstOrDefaultAsync() : null;
        return Ok(new
        {
            employee = await ViewAsync(e), statusLabel = StatusLabel(e.Status), driver, user,
            serviceYears = Math.Round(HrRules.ServiceYears(e.HireDate, e.LastDay ?? today), 2),
            probationEnds = e.HireDate.AddDays(e.ProbationDays - 1), inProbation = today <= e.HireDate.AddDays(e.ProbationDays - 1),
            documents = docs.Select(d => new { d.Id, d.Kind, kindLabel = DocKinds.GetValueOrDefault(d.Kind, d.Kind), d.Title, d.Number, d.IssueDate, d.Expiry, d.Note,
                status = DocRules.Status(d.Expiry, today, warn), statusLabel = DocRules.Label(DocRules.Status(d.Expiry, today, warn)), files = files.Where(f => f.OwnerId == d.Id) }),
            fleetDocuments = fleetDocs.Select(d => new { d.Id, d.type, d.Number, d.Expiry, status = DocRules.Status(d.Expiry, today, warn), statusLabel = DocRules.Label(DocRules.Status(d.Expiry, today, warn)) }),
            balances = await hr.BalancesAsync(e, today, p),
            leaves = leaves.Select(r => new { r.Id, r.No, r.TypeCode, type = types.GetValueOrDefault(r.TypeCode, r.TypeCode), r.From, r.To, r.Days, r.Status, statusLabel = HrRules.LeaveLabel(r.Status), r.Reason, r.Source }),
            attendance = att.Select(x => new { x.Id, x.Day, x.InAt, x.OutAt, x.Status, x.WorkedMinutes, x.LateMinutes, x.OvertimeMinutes, x.OvertimeApproved, x.Source }),
            salary = current is null ? null : SalaryView(current), salaryHistory = salaries?.Select(SalaryView),
            payslips, loans = loans?.Select(l => new { l.Id, l.No, l.Kind, l.Amount, l.Instalments, l.Status, remaining = loanLeft.GetValueOrDefault(l.Id), l.Reason, l.CreatedAt }),
            training = (await db.TrainingRecords.Where(t => t.EmployeeId == id).OrderByDescending(t => t.From).ToListAsync())
                .Select(t => new { t.Id, t.Title, t.Provider, t.From, t.To, t.Hours, cost = pay ? t.Cost : null, t.Result, t.CertificateNo, t.Expiry, t.Note }),
            evaluations = (await db.Evaluations.Where(x => x.EmployeeId == id).OrderByDescending(x => x.Date).ToListAsync())
                .Select(x => new { x.Id, x.Period, x.Date, x.Overall, x.Scores, x.Comment, reviewer = users.GetValueOrDefault(x.ReviewerId) }),
            settlements = await db.EosSettlements.Where(s => s.EmployeeId == id).OrderByDescending(s => s.CreatedAt).Select(s => new { s.Id, s.No, s.Reason, s.LastDay, s.Status, net = pay ? s.Net : (decimal?)null }).ToListAsync(),
            seesPay = pay,
        });
    }

    public static object SalaryView(SalaryStructure s) => new { s.Id, s.EffectiveFrom, s.Basic, s.Housing, s.Transport, s.Allowances, s.Deductions, s.PayMethod, s.Note, total = s.Fixed, s.CreatedAt };

    private async Task<object> ViewAsync(HrEmployee e)
    {
        var dept = e.DepartmentId is { } d ? await db.Departments.Where(x => x.Id == d).Select(x => x.Name).FirstOrDefaultAsync() : null;
        var pos = e.PositionId is { } p ? await db.JobPositions.Where(x => x.Id == p).Select(x => x.Title).FirstOrDefaultAsync() : null;
        var mgr = e.ManagerId is { } m ? await db.HrEmployees.Where(x => x.Id == m).Select(x => x.Name).FirstOrDefaultAsync() : null;
        var shift = e.ShiftId is { } s ? await db.WorkShifts.Where(x => x.Id == s).Select(x => x.Name).FirstOrDefaultAsync() : null;
        var project = e.ProjectId is { } pr ? await db.Contracts.Where(x => x.Id == pr).Select(x => x.No + " — " + x.Title).FirstOrDefaultAsync() : null;
        return new
        {
            e.Id, e.EmpNo, e.Name, e.NameEn, e.IsSaudi, e.Nationality, e.Gender, e.BirthDate, e.MaritalStatus, e.IdNumber, e.IdExpiry, e.PassportNo, e.PassportExpiry,
            e.Phone, e.Email, e.Address, e.DepartmentId, department = dept, e.PositionId, position = pos, e.JobTitle, e.Branch, e.Sponsor, e.HireDate, e.ContractType, e.ContractEnd,
            e.ProbationDays, e.BankName, e.Iban, e.GosiNo, e.Qualification, e.ExperienceYears, e.Experience, e.ManagerId, manager = mgr, e.ShiftId, shift, e.ProjectId, project,
            e.DriverId, e.UserId, e.CustodyEmployeeId, e.Status, e.LastDay, e.LeaveOpening, e.LeaveOpeningDate, e.Note, e.CreatedAt,
        };
    }

    [HttpPost("employees")]
    public async Task<IActionResult> Create(HrEmployeeInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var e = new HrEmployee { CreatedBy = a.UserId };
        await ApplyAsync(e, i, true);
        db.HrEmployees.Add(e);
        audit.Write(a, "hrEmployee", e.Id, "فتح ملف موظف", $"{e.EmpNo} · {e.Name}" + (e.DriverId != null ? " · مربوط بسائق" : ""));
        await db.SaveChangesAsync();
        return Ok(await ViewAsync(e));
    }

    [HttpPut("employees/{id:guid}")]
    public async Task<IActionResult> Update(Guid id, HrEmployeeInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الموظف");
        var before = $"{e.Name} · {e.JobTitle} · {e.DepartmentId} · {e.Branch} · {e.IdNumber} · {e.Iban} · {e.Status}";
        await ApplyAsync(e, i, false);
        audit.Write(a, "hrEmployee", e.Id, "تعديل ملف موظف", $"{e.EmpNo} · {e.Name}", before, $"{e.Name} · {e.JobTitle} · {e.DepartmentId} · {e.Branch} · {e.IdNumber} · {e.Iban} · {e.Status}");
        await db.SaveChangesAsync();
        return Ok(await ViewAsync(e));
    }

    private async Task ApplyAsync(HrEmployee e, HrEmployeeInput i, bool isNew)
    {
        await Refs.EnsureAsync<Department>(db, i.DepartmentId, "الإدارة");
        await Refs.EnsureAsync<JobPosition>(db, i.PositionId, "الوظيفة");
        await Refs.EnsureAsync<WorkShift>(db, i.ShiftId, "الوردية");
        await Refs.EnsureAsync<Contract>(db, i.ProjectId, "المشروع");
        await Refs.EnsureAsync<Employee>(db, i.CustodyEmployeeId, "موظف العهد");
        if (i.ManagerId is { } m) { if (m == e.Id) throw new DomainException("لا يكون الموظف مديرًا لنفسه."); await Refs.EnsureAsync<HrEmployee>(db, m, "المدير المباشر"); }
        Driver? driver = null;
        if (i.DriverId is { } did)
        {
            driver = await db.Drivers.FirstOrDefaultAsync(d => d.Id == did) ?? throw new NotFoundException("السائق");
            if (driver.CarrierId != null) throw new DomainException("سائق الناقل ليس موظفًا لدى الشركة.");
            if (await db.HrEmployees.AnyAsync(x => x.DriverId == did && x.Id != e.Id)) throw new DomainException($"للسائق {driver.Name} ملف موظف مسبقًا.");
        }
        var userId = i.UserId;
        if (userId is null && driver != null && e.UserId is null)   // link the driver's sign-in account automatically
            userId = await db.Users.Where(u => u.DriverId == driver.Id && u.IsActive).Select(u => (Guid?)u.Id).FirstOrDefaultAsync();
        if (userId is { } uid)
        {
            var u = await db.Users.FirstOrDefaultAsync(x => x.Id == uid) ?? throw new NotFoundException("المستخدم");
            if (u.Role is Role.Carrier or Role.Contractor or Role.Consultant) throw new DomainException("حسابات البوابة لا تُربط بملف موظف.");
            if (await db.HrEmployees.AnyAsync(x => x.UserId == uid && x.Id != e.Id)) throw new DomainException($"الحساب {u.Username} مربوط بملف موظف آخر.");
        }
        if (i.ContractType == HrContractType.Fixed && i.ContractEnd is null) throw new DomainException("العقد محدد المدة يحتاج تاريخ انتهاء.");
        if (i.ContractEnd is { } ce && ce < i.HireDate) throw new DomainException("تاريخ انتهاء العقد قبل المباشرة.");
        if (i.HireDate > HrService.Today().AddYears(1)) throw new DomainException("تاريخ المباشرة بعيد جدًا.");
        var iban = string.IsNullOrWhiteSpace(i.Iban) ? null : i.Iban.Replace(" ", "").ToUpperInvariant();
        if (iban != null && !HrRules.ValidIban(iban)) throw new DomainException("رقم الآيبان غير صحيح (SA ثم 22 رقمًا).");
        if (!string.IsNullOrWhiteSpace(i.IdNumber) && !System.Text.RegularExpressions.Regex.IsMatch(i.IdNumber.Trim(), "^[12][0-9]{9}$"))
            throw new DomainException("رقم الهوية / الإقامة 10 أرقام يبدأ بـ1 (مواطن) أو 2 (مقيم).");
        var empNo = string.IsNullOrWhiteSpace(i.EmpNo) ? (isNew ? driver?.EmpNo ?? await NextEmpNoAsync() : e.EmpNo) : i.EmpNo.Trim();
        if (await db.HrEmployees.AnyAsync(x => x.EmpNo == empNo && x.Id != e.Id)) throw new DomainException($"الرقم الوظيفي {empNo} مستخدم.");
        static string? T(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();
        e.EmpNo = empNo; e.Name = i.Name.Trim(); e.NameEn = T(i.NameEn); e.IsSaudi = i.IsSaudi; e.Nationality = T(i.Nationality) ?? (i.IsSaudi ? "سعودي" : "");
        e.Gender = i.Gender; e.BirthDate = i.BirthDate; e.MaritalStatus = T(i.MaritalStatus); e.IdNumber = T(i.IdNumber) ?? driver?.NationalId; e.IdExpiry = i.IdExpiry;
        e.PassportNo = T(i.PassportNo); e.PassportExpiry = i.PassportExpiry; e.Phone = T(i.Phone) ?? driver?.Phone; e.Email = T(i.Email); e.Address = T(i.Address);
        e.DepartmentId = i.DepartmentId; e.PositionId = i.PositionId; e.JobTitle = T(i.JobTitle) ?? (driver != null ? "سائق" : null); e.Branch = T(i.Branch); e.Sponsor = T(i.Sponsor);
        e.HireDate = i.HireDate; e.ContractType = i.ContractType; e.ContractEnd = i.ContractType == HrContractType.Fixed ? i.ContractEnd : null; e.ProbationDays = i.ProbationDays ?? e.ProbationDays;
        e.BankName = T(i.BankName); e.Iban = iban; e.GosiNo = T(i.GosiNo); e.Qualification = T(i.Qualification); e.ExperienceYears = i.ExperienceYears; e.Experience = T(i.Experience);
        e.ManagerId = i.ManagerId; e.ShiftId = i.ShiftId; e.ProjectId = i.ProjectId; e.DriverId = i.DriverId; e.UserId = userId; e.CustodyEmployeeId = i.CustodyEmployeeId;
        e.LeaveOpening = i.LeaveOpening ?? e.LeaveOpening; e.LeaveOpeningDate = i.LeaveOpeningDate ?? e.LeaveOpeningDate; e.Note = T(i.Note);
        if (i.Status is { } st && st != EmploymentStatus.Terminated) e.Status = st;   // termination goes through the end-of-service settlement
        if (isNew && string.IsNullOrWhiteSpace(e.Name) && driver != null) e.Name = driver.Name;
    }

    private async Task<string> NextEmpNoAsync()
    {
        var nos = await db.HrEmployees.Where(e => e.EmpNo.StartsWith("E-")).Select(e => e.EmpNo).ToListAsync();
        var max = nos.Select(n => int.TryParse(n[2..], out var v) ? v : 0).DefaultIfEmpty(0).Max();
        return $"E-{max + 1:0000}";
    }

    /// <summary>«ملفات للسائقين»: one employee file for each company driver without one (name, number, ID and phone from the driver; the rest completed later).</summary>
    [HttpPost("employees/from-drivers")]
    public async Task<IActionResult> FromDrivers(FromDriversInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        if (i.HireDate is { } hd && (hd > HrService.Today().AddDays(60) || hd.Year < 1970)) throw new DomainException("تاريخ المباشرة غير منطقي.");
        var linked = await db.HrEmployees.Where(e => e.DriverId != null).Select(e => e.DriverId!.Value).ToListAsync();
        var drivers = await db.Drivers.Where(d => d.CarrierId == null && !linked.Contains(d.Id)).OrderBy(d => d.Name).ToListAsync();
        var users = await db.Users.Where(u => u.DriverId != null && u.IsActive).ToListAsync();
        var linkedUsers = await db.HrEmployees.Where(e => e.UserId != null).Select(e => e.UserId!.Value).ToListAsync();
        var dept = await db.Departments.FirstOrDefaultAsync(d => d.Name == "النقل والتشغيل");
        if (dept is null) { dept = new Department { Name = "النقل والتشغيل", Code = "OPS" }; db.Departments.Add(dept); }
        var made = new List<object>();
        var next = int.Parse((await NextEmpNoAsync())[2..]);
        var taken = (await db.HrEmployees.Select(e => e.EmpNo).ToListAsync()).ToHashSet();
        foreach (var d in drivers)
        {
            var no = !string.IsNullOrWhiteSpace(d.EmpNo) && !taken.Contains(d.EmpNo) ? d.EmpNo : $"E-{next++:0000}";
            taken.Add(no);
            var u = users.FirstOrDefault(x => x.DriverId == d.Id && !linkedUsers.Contains(x.Id));
            var e = new HrEmployee
            {
                EmpNo = no, Name = d.Name, Phone = d.Phone, IdNumber = d.NationalId, IsSaudi = d.NationalId?.StartsWith('1') == true, Nationality = d.NationalId?.StartsWith('1') == true ? "سعودي" : "",
                JobTitle = "سائق", DepartmentId = dept.Id, HireDate = i.HireDate ?? HrService.Today(), DriverId = d.Id, UserId = u?.Id, CreatedBy = a.UserId,
                Note = "أُنشئ من بيانات السائق؛ استكمل الجنسية والعقد والبنك.",
            };
            db.HrEmployees.Add(e);
            made.Add(new { e.Id, e.EmpNo, e.Name });
        }
        if (made.Count > 0) audit.Write(a, "hrEmployee", Guid.Empty, "ملفات موظفين للسائقين", $"{made.Count} ملف");
        await db.SaveChangesAsync();
        return Ok(new { created = made.Count, rows = made });
    }

    // ───────────── salary structure ─────────────

    [HttpGet("employees/{id:guid}/salary")]
    public async Task<IActionResult> Salary(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.View(a); HrAccess.PayView(a);
        _ = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الموظف");
        return Ok((await db.SalaryStructures.Where(s => s.EmployeeId == id).OrderByDescending(s => s.EffectiveFrom).ToListAsync()).Select(SalaryView));
    }

    /// <summary>A salary from a date (a raise adds a row; the same date replaces it while no locked payroll used it).</summary>
    [HttpPost("employees/{id:guid}/salary")]
    public async Task<IActionResult> SetSalary(Guid id, SalaryInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Prepare(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الموظف");
        if (i.Basic <= 0) throw new DomainException("الراتب الأساسي مطلوب.");
        if (i.EffectiveFrom < e.HireDate.AddDays(-31)) throw new DomainException("تاريخ السريان قبل المباشرة.");
        var used = await db.PayrollRuns.AnyAsync(r => r.Status != PayrollStatus.Draft && r.To >= i.EffectiveFrom && db.PayrollLines.Any(l => l.RunId == r.Id && l.EmployeeId == id && !l.Excluded));
        if (used) throw new DomainException("يوجد مسير معتمد بعد هذا التاريخ؛ اجعل السريان بعد آخر مسير معتمد.");
        var s = await db.SalaryStructures.FirstOrDefaultAsync(x => x.EmployeeId == id && x.EffectiveFrom == i.EffectiveFrom);
        var before = s is null ? null : $"{s.Basic:0.##} + {s.Housing:0.##} + {s.Transport:0.##} = {s.Fixed:0.##}";
        if (s is null) { s = new SalaryStructure { EmployeeId = id, EffectiveFrom = i.EffectiveFrom, CreatedBy = a.UserId }; db.SalaryStructures.Add(s); }
        s.Basic = HrRules.R(i.Basic); s.Housing = HrRules.R(i.Housing); s.Transport = HrRules.R(i.Transport);
        s.Allowances = (i.Allowances ?? []).Where(x => x.Amount > 0).Select(x => new SalaryItem(x.Name.Trim(), HrRules.R(x.Amount))).ToList();
        s.Deductions = (i.Deductions ?? []).Where(x => x.Amount > 0).Select(x => new SalaryItem(x.Name.Trim(), HrRules.R(x.Amount))).ToList();
        s.PayMethod = i.PayMethod ?? "bank"; s.Note = i.Note?.Trim();
        if (s.PayMethod == "bank" && string.IsNullOrWhiteSpace(e.Iban)) throw new DomainException("الصرف البنكي يحتاج رقم الآيبان في ملف الموظف (أو اختر «نقدًا»).");
        audit.Write(a, "hrEmployee", id, "هيكل الراتب", $"{e.Name} · من {i.EffectiveFrom:yyyy-MM-dd}", before, $"{s.Basic:0.##} + {s.Housing:0.##} + {s.Transport:0.##} = {s.Fixed:0.##}");
        await db.SaveChangesAsync();
        return Ok(SalaryView(s));
    }

    // ───────────── departments and positions ─────────────

    [HttpGet("departments")]
    public async Task<IActionResult> Departments()
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var counts = await db.HrEmployees.Where(e => e.Status != EmploymentStatus.Terminated && e.DepartmentId != null).GroupBy(e => e.DepartmentId!.Value).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var names = await db.HrEmployees.Select(e => new { e.Id, e.Name }).ToDictionaryAsync(e => e.Id, e => e.Name);
        var rows = await db.Departments.OrderBy(d => d.Name).ToListAsync();
        var positions = await db.JobPositions.OrderBy(p => p.Title).ToListAsync();
        var pcount = await db.HrEmployees.Where(e => e.Status != EmploymentStatus.Terminated && e.PositionId != null).GroupBy(e => e.PositionId!.Value).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        return Ok(new
        {
            departments = rows.Select(d => new { d.Id, d.Code, d.Name, d.ParentId, parent = rows.FirstOrDefault(x => x.Id == d.ParentId)?.Name, d.ManagerEmployeeId, manager = d.ManagerEmployeeId is { } m ? names.GetValueOrDefault(m) : null,
                d.CostCenter, d.IsActive, employees = counts.GetValueOrDefault(d.Id) }),
            positions = positions.Select(p => new { p.Id, p.Title, p.DepartmentId, department = rows.FirstOrDefault(x => x.Id == p.DepartmentId)?.Name, p.ParentId,
                reportsTo = positions.FirstOrDefault(x => x.Id == p.ParentId)?.Title, p.Grade, p.IsActive, employees = pcount.GetValueOrDefault(p.Id) }),
        });
    }

    [HttpPost("departments")] public Task<IActionResult> AddDepartment(DepartmentInput i) => SaveDepartment(null, i);
    [HttpPut("departments/{id:guid}")] public Task<IActionResult> EditDepartment(Guid id, DepartmentInput i) => SaveDepartment(id, i);

    private async Task<IActionResult> SaveDepartment(Guid? id, DepartmentInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var d = id is { } x ? await db.Departments.FirstOrDefaultAsync(r => r.Id == x) ?? throw new NotFoundException("الإدارة") : new Department();
        if (i.ParentId is { } pid)
        {
            await Refs.EnsureAsync<Department>(db, pid, "الإدارة الأعلى");
            var all = await db.Departments.ToDictionaryAsync(r => r.Id, r => r.ParentId);
            for (Guid? c = pid; c is { } cc; c = all.GetValueOrDefault(cc)) if (cc == d.Id) throw new DomainException("لا تكون الإدارة تابعة لنفسها أو لإحدى إداراتها الفرعية.");
        }
        await Refs.EnsureAsync<HrEmployee>(db, i.ManagerEmployeeId, "مدير الإدارة");
        if (await db.Departments.AnyAsync(r => r.Name == i.Name.Trim() && r.Id != d.Id)) throw new DomainException("اسم الإدارة مستخدم.");
        d.Name = i.Name.Trim(); d.Code = i.Code?.Trim(); d.ParentId = i.ParentId; d.ManagerEmployeeId = i.ManagerEmployeeId; d.CostCenter = i.CostCenter?.Trim(); d.IsActive = i.IsActive;
        if (id is null) db.Departments.Add(d);
        audit.Write(a, "hrDepartment", d.Id, id is null ? "إضافة إدارة" : "تعديل إدارة", d.Name);
        await db.SaveChangesAsync();
        return Ok(new { d.Id, d.Name, d.Code, d.ParentId, d.ManagerEmployeeId, d.CostCenter, d.IsActive });
    }

    [HttpPost("positions")] public Task<IActionResult> AddPosition(PositionInput i) => SavePosition(null, i);
    [HttpPut("positions/{id:guid}")] public Task<IActionResult> EditPosition(Guid id, PositionInput i) => SavePosition(id, i);

    private async Task<IActionResult> SavePosition(Guid? id, PositionInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var p = id is { } x ? await db.JobPositions.FirstOrDefaultAsync(r => r.Id == x) ?? throw new NotFoundException("الوظيفة") : new JobPosition();
        await Refs.EnsureAsync<Department>(db, i.DepartmentId, "الإدارة");
        if (i.ParentId is { } pid)
        {
            await Refs.EnsureAsync<JobPosition>(db, pid, "الوظيفة الأعلى");
            var all = await db.JobPositions.ToDictionaryAsync(r => r.Id, r => r.ParentId);
            for (Guid? c = pid; c is { } cc; c = all.GetValueOrDefault(cc)) if (cc == p.Id) throw new DomainException("لا ترتبط الوظيفة بنفسها أو بوظيفة تابعة لها.");
        }
        p.Title = i.Title.Trim(); p.DepartmentId = i.DepartmentId; p.ParentId = i.ParentId; p.Grade = i.Grade?.Trim(); p.IsActive = i.IsActive;
        if (id is null) db.JobPositions.Add(p);
        audit.Write(a, "hrPosition", p.Id, id is null ? "إضافة وظيفة" : "تعديل وظيفة", p.Title);
        await db.SaveChangesAsync();
        return Ok(new { p.Id, p.Title, p.DepartmentId, p.ParentId, p.Grade, p.IsActive });
    }

    // ───────────── HR documents ─────────────

    /// <summary>Every HR document and the ID / passport dates of the employee files, with their status (expired, soon, valid) — the expiry follow-up list.</summary>
    [HttpGet("documents")]
    public async Task<IActionResult> Documents([FromQuery] string? status, [FromQuery] Guid? employeeId)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var today = HrService.Today();
        var warn = await new DocumentService(db).WarnDaysAsync();
        var emps = await db.HrEmployees.Where(e => e.Status != EmploymentStatus.Terminated && (employeeId == null || e.Id == employeeId)).ToDictionaryAsync(e => e.Id);
        var docs = await db.HrDocuments.Where(d => employeeId == null || d.EmployeeId == employeeId).ToListAsync();
        var docIds = docs.Select(d => d.Id).ToList();
        var withFile = await db.Attachments.Where(f => f.OwnerType == DocFileOwner && docIds.Contains(f.OwnerId)).Select(f => f.OwnerId).Distinct().ToListAsync();
        var rows = docs.Where(d => emps.ContainsKey(d.EmployeeId)).Select(d => (id: (Guid?)d.Id, emp: emps[d.EmployeeId], kind: d.Kind, title: d.Title, number: d.Number, expiry: d.Expiry, source: "document", hasFile: withFile.Contains(d.Id)))
            .Concat(emps.Values.Where(e => e.IdExpiry != null).Select(e => (id: (Guid?)null, emp: e, kind: e.IsSaudi ? "nationalId" : "iqama", title: (string?)"من ملف الموظف", number: e.IdNumber, expiry: e.IdExpiry, source: "file", hasFile: false)))
            .Concat(emps.Values.Where(e => e.PassportExpiry != null).Select(e => (id: (Guid?)null, emp: e, kind: "passport", title: (string?)"من ملف الموظف", number: e.PassportNo, expiry: e.PassportExpiry, source: "file", hasFile: false)))
            .Concat(emps.Values.Where(e => e.ContractEnd != null).Select(e => (id: (Guid?)null, emp: e, kind: "contract", title: (string?)"نهاية العقد", number: (string?)null, expiry: e.ContractEnd, source: "file", hasFile: false)))
            .Select(x =>
            {
                var st = DocRules.Status(x.expiry, today, warn);
                return new
                {
                    x.id, employeeId = x.emp.Id, employee = x.emp.Name, x.emp.EmpNo, x.kind, kindLabel = DocKinds.GetValueOrDefault(x.kind, x.kind), x.title, x.number, x.expiry,
                    daysLeft = x.expiry is { } ex ? ex.DayNumber - today.DayNumber : (int?)null, status = st, statusLabel = DocRules.Label(st), x.source, x.hasFile,
                };
            })
            .Where(x => status is null or "" || x.status == status).OrderBy(x => x.expiry ?? DateOnly.MaxValue).ToList();
        return Ok(new { rows, warnDays = warn, counts = new { expired = rows.Count(r => r.status == DocRules.Expired), soon = rows.Count(r => r.status == DocRules.Soon) } });
    }

    [HttpPost("documents")]
    public async Task<IActionResult> AddDocument(HrDocInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == i.EmployeeId) ?? throw new NotFoundException("الموظف");
        if (i.IssueDate is { } iss && i.Expiry is { } ex && ex < iss) throw new DomainException("تاريخ الانتهاء قبل الإصدار.");
        var d = new HrDocument { EmployeeId = e.Id, Kind = i.Kind, Title = i.Title?.Trim(), Number = i.Number?.Trim(), IssueDate = i.IssueDate, Expiry = i.Expiry, Note = i.Note?.Trim(), CreatedBy = a.UserId };
        db.HrDocuments.Add(d);
        audit.Write(a, "hrEmployee", e.Id, "إضافة وثيقة", $"{DocKinds[i.Kind]} {d.Number} · ينتهي {d.Expiry:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(new { d.Id, d.Kind, d.Number, d.Expiry });
    }

    /// <summary>Renewal or correction: the previous values stay in the audit log.</summary>
    [HttpPut("documents/{id:guid}")]
    public async Task<IActionResult> EditDocument(Guid id, HrDocInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var d = await db.HrDocuments.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الوثيقة");
        if (i.EmployeeId != d.EmployeeId) throw new DomainException("لا تنقل الوثيقة إلى موظف آخر.");
        if (i.IssueDate is { } iss && i.Expiry is { } ex && ex < iss) throw new DomainException("تاريخ الانتهاء قبل الإصدار.");
        var before = $"{d.Number} · {d.IssueDate:yyyy-MM-dd} → {d.Expiry:yyyy-MM-dd}";
        d.Kind = i.Kind; d.Title = i.Title?.Trim(); d.Number = i.Number?.Trim(); d.IssueDate = i.IssueDate; d.Expiry = i.Expiry; d.Note = i.Note?.Trim(); d.UpdatedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "hrEmployee", d.EmployeeId, "تجديد / تعديل وثيقة", DocKinds.GetValueOrDefault(d.Kind, d.Kind), before, $"{d.Number} · {d.IssueDate:yyyy-MM-dd} → {d.Expiry:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(new { d.Id, d.Kind, d.Number, d.Expiry });
    }

    [HttpPost("documents/{id:guid}/files"), RequestSizeLimit(AttachmentsController.MaxBytes + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = AttachmentsController.MaxBytes + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Upload(Guid id, [FromForm] IFormFile file)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var d = await db.HrDocuments.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الوثيقة");
        if (file is null || file.Length == 0 || file.Length > AttachmentsController.MaxBytes) throw new DomainException("حجم الملف يجب ألا يتجاوز 10 ميجابايت.");
        await using var ms = new MemoryStream();
        await file.CopyToAsync(ms, HttpContext.RequestAborted);
        var bytes = ms.ToArray();
        if (FileSignatures.Detect(bytes) is not var (contentType, ext))
        {
            await events.RecordAsync("upload.rejected", Severity.Medium, "رُفض ملف مرفوع لأن محتواه ليس صورة أو PDF.", a.CompanyId, a.UserId);
            throw new DomainException("نوع الملف غير مدعوم. المسموح: صور JPEG/PNG/WebP/HEIC أو PDF.");
        }
        var (path, sha) = await store.SaveAsync(bytes, ext, HttpContext.RequestAborted);
        var safeName = new string(Path.GetFileName(file.FileName ?? "").Where(ch => !char.IsControl(ch) && ch is not ('<' or '>' or '"' or '\\' or '/')).Take(100).ToArray());
        var att = new Attachment { OwnerType = DocFileOwner, OwnerId = d.Id, Kind = d.Kind, FileName = safeName, ContentType = contentType, Size = bytes.Length, Sha256 = sha, StoragePath = path, UploadedAt = DateTimeOffset.UtcNow, FromGallery = true, ByUserId = a.UserId };
        db.Attachments.Add(att);
        audit.Write(a, "hrEmployee", d.EmployeeId, "إرفاق نسخة وثيقة", $"{DocKinds.GetValueOrDefault(d.Kind, d.Kind)} · {safeName}");
        await db.SaveChangesAsync();
        return Ok(new { att.Id, att.FileName, att.ContentType, att.Size });
    }

    [HttpGet("documents/{id:guid}/files/{fileId:guid}")]
    public async Task<IActionResult> Download(Guid id, Guid fileId)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var att = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == fileId && x.OwnerType == DocFileOwner && x.OwnerId == id) ?? throw new NotFoundException("الملف");
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType, att.ContentType.StartsWith("image/") ? null : $"{att.Id:N}{Path.GetExtension(att.StoragePath)}");
    }

    /// <summary>Runs today's HR expiry check now (administrators): the same check the daily job runs.</summary>
    [HttpPost("alerts/run")]
    public async Task<IActionResult> RunAlerts()
    {
        var a = await actor.GetAsync();
        if (a.Role != Role.Admin) throw new ForbiddenException();
        var made = await new HrAlerts(db).RunAsync(HrService.Today());
        return Ok(new { sent = made.Count, alerts = made });
    }
}
