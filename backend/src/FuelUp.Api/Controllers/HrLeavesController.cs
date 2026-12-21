using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Hr;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static FuelUp.Api.OfficialPdf;

namespace FuelUp.Api.Controllers;

// «الإجازات» (docs/HR.md): leave types, requests → decision by HR (Hr: Edit) or the employee's direct manager, balances with day-by-day accrual,
// the monthly calendar, and the fleet's existing driver leaves mapped in. «خدماتي» (api/hr/self): the signed-in employee's own file, balances,
// leave requests and payslips.

public record HrLeaveTypeInput([Required, StringLength(60, MinimumLength = 2)] string Name, bool Paid, [Range(1, 365)] int? Days, bool PerOccurrence, bool OncePerService, bool NeedsDocument, bool IsActive, [StringLength(300)] string? Note);
public record HrLeaveInput(Guid EmployeeId, Guid TypeId, DateOnly From, DateOnly To, [StringLength(500)] string? Reason, bool Approve = false);
public record HrSelfLeaveInput(Guid TypeId, DateOnly From, DateOnly To, [StringLength(500)] string? Reason);
public record HrLeaveDecision([StringLength(500)] string? Note);
public record HrLeaveAdjustmentInput(Guid EmployeeId, [Required, StringLength(20)] string TypeCode, [Range(-365, 365)] decimal Days, [Required, StringLength(300, MinimumLength = 3)] string Reason);

[ApiController, Route("api/hr/leaves"), Module(Modules.Hr)]
public class HrLeavesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, HrService hr) : ControllerBase
{
    [HttpGet("types")]
    public async Task<IActionResult> Types()
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        return Ok(await db.LeaveTypes.OrderBy(t => t.SortOrder).ToListAsync());
    }

    [HttpPut("types/{id:guid}")]
    public async Task<IActionResult> EditType(Guid id, HrLeaveTypeInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var t = await db.LeaveTypes.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("نوع الإجازة");
        if (t.Code == "annual" && (!i.Paid || !i.IsActive)) throw new DomainException("الإجازة السنوية مدفوعة ولا تُوقف (المادة 109).");
        if (t.Code == "sick" && !i.IsActive) throw new DomainException("الإجازة المرضية لا تُوقف (المادة 117).");
        var before = $"{t.Name} · {(t.Paid ? "مدفوعة" : "بدون راتب")} · {t.Days}";
        t.Name = i.Name.Trim(); t.Paid = i.Paid; t.Days = i.Days; t.PerOccurrence = i.PerOccurrence; t.OncePerService = i.OncePerService; t.NeedsDocument = i.NeedsDocument; t.IsActive = i.IsActive; t.Note = i.Note?.Trim();
        audit.Write(a, "hrLeaveType", t.Id, "تعديل نوع إجازة", t.Code, before, $"{t.Name} · {(t.Paid ? "مدفوعة" : "بدون راتب")} · {t.Days}");
        await db.SaveChangesAsync();
        return Ok(t);
    }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] LeaveStatus? status, [FromQuery] Guid? employeeId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var q = db.LeaveRequests.AsQueryable();
        if (status is { } s) q = q.Where(r => r.Status == s);
        if (employeeId is { } e) q = q.Where(r => r.EmployeeId == e);
        if (from is { } f) q = q.Where(r => r.To >= f);
        if (to is { } t) q = q.Where(r => r.From <= t);
        var rows = await q.OrderByDescending(r => r.RequestedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var unlinkedDriverLeaves = await UnlinkedDriverLeavesAsync();
        return Ok(new
        {
            rows = await ViewsAsync(rows),
            counts = new
            {
                pending = await db.LeaveRequests.CountAsync(r => r.Status == LeaveStatus.Pending),
                onLeaveToday = await db.LeaveRequests.CountAsync(r => r.Status == LeaveStatus.Approved && r.From <= HrService.Today() && r.To >= HrService.Today()),
            },
            unlinkedDriverLeaves = unlinkedDriverLeaves.Count,
        });
    }

    private async Task<List<DriverLeave>> UnlinkedDriverLeavesAsync()
    {
        var drivers = await db.HrEmployees.Where(e => e.DriverId != null).Select(e => e.DriverId!.Value).ToListAsync();
        var linked = db.LeaveRequests.Where(r => r.DriverLeaveId != null).Select(r => r.DriverLeaveId!.Value);
        return await db.DriverLeaves.Where(x => x.CancelledAt == null && drivers.Contains(x.DriverId) && !linked.Contains(x.Id)).ToListAsync();
    }

    private async Task<List<object>> ViewsAsync(List<LeaveRequest> rows)
    {
        var ids = rows.Select(r => r.EmployeeId).Distinct().ToList();
        var emps = await db.HrEmployees.Where(e => ids.Contains(e.Id)).ToDictionaryAsync(e => e.Id);
        var depts = await db.Departments.ToDictionaryAsync(d => d.Id, d => d.Name);
        var types = await db.LeaveTypes.ToDictionaryAsync(t => t.Code, t => t.Name);
        var users = await db.Users.Select(u => new { u.Id, u.DisplayName }).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        return rows.Select(r =>
        {
            var e = emps.GetValueOrDefault(r.EmployeeId);
            return (object)new
            {
                r.Id, r.No, r.EmployeeId, employee = e?.Name, empNo = e?.EmpNo, department = e?.DepartmentId is { } d ? depts.GetValueOrDefault(d) : null, isDriver = e?.DriverId != null,
                r.TypeCode, type = types.GetValueOrDefault(r.TypeCode, r.TypeCode), r.From, r.To, r.Days, r.Reason, r.Status, statusLabel = HrRules.LeaveLabel(r.Status), r.Source,
                r.RequestedAt, requestedBy = users.GetValueOrDefault(r.RequestedBy), r.DecidedAt, decidedBy = r.DecidedBy is { } u ? users.GetValueOrDefault(u) : null, r.DecisionNote,
                drivingBlocked = r.DriverLeaveId != null,
            };
        }).ToList();
    }

    /// <summary>A leave entered by HR (optionally approved at once).</summary>
    [HttpPost]
    public async Task<IActionResult> Create(HrLeaveInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == i.EmployeeId) ?? throw new NotFoundException("الموظف");
        var t = await db.LeaveTypes.FirstOrDefaultAsync(x => x.Id == i.TypeId) ?? throw new NotFoundException("نوع الإجازة");
        var r = await hr.NewLeaveAsync(a, e, t, i.From, i.To, i.Reason, "hr");
        if (i.Approve) await DecideAsync(a, r, e, t, true, null);
        else hr.NotifyUsers(await hr.DeciderUsersAsync(e), $"طلب إجازة {r.No}: {e.Name} — {t.Name} من {r.From:yyyy-MM-dd} إلى {r.To:yyyy-MM-dd}", $"/hr/leaves?id={r.Id}");
        await db.SaveChangesAsync();
        return Ok((await ViewsAsync([r]))[0]);
    }

    private async Task<bool> IsManagerAsync(Actor a, HrEmployee e) =>
        e.ManagerId is { } m && await db.HrEmployees.AnyAsync(x => x.Id == m && x.UserId == a.UserId);

    [HttpPost("{id:guid}/approve")] public Task<IActionResult> Approve(Guid id, HrLeaveDecision i) => Decide(id, true, i.Note);
    [HttpPost("{id:guid}/reject")] public Task<IActionResult> Reject(Guid id, HrLeaveDecision i) => Decide(id, false, i.Note);

    private async Task<IActionResult> Decide(Guid id, bool approve, string? note)
    {
        var a = await actor.GetAsync();
        var r = await db.LeaveRequests.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب الإجازة");
        var e = await db.HrEmployees.FirstAsync(x => x.Id == r.EmployeeId);
        if (!a.Can(Section.Hr, PermissionLevel.Edit) && !await IsManagerAsync(a, e)) throw new ForbiddenException();
        if (e.UserId == a.UserId) throw new DomainException("لا يعتمد الموظف إجازته بنفسه.");
        if (r.Status != LeaveStatus.Pending) throw new DomainException($"الطلب {r.No} {HrRules.LeaveLabel(r.Status)}.");
        if (!approve && string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب سبب الرفض.");
        var t = await db.LeaveTypes.FirstAsync(x => x.Id == r.TypeId);
        if (approve) await hr.ValidateLeaveAsync(e, t, r.From, r.To, r.Id, await HrPolicyStore.GetAsync(db));   // the balance may have changed since the request
        await DecideAsync(a, r, e, t, approve, note);
        await db.SaveChangesAsync();
        return Ok((await ViewsAsync([r]))[0]);
    }

    private async Task DecideAsync(Actor a, LeaveRequest r, HrEmployee e, LeaveType t, bool approve, string? note)
    {
        r.Status = approve ? LeaveStatus.Approved : LeaveStatus.Rejected; r.DecidedBy = a.UserId; r.DecidedAt = DateTimeOffset.UtcNow; r.DecisionNote = note?.Trim();
        if (approve) await hr.SyncDriverLeaveAsync(a, e, r, t.Name);
        audit.Write(a, "hrLeave", r.Id, approve ? "اعتماد إجازة" : "رفض إجازة", $"{r.No} · {e.Name}" + (note is { Length: > 0 } ? $" — {note}" : ""));
        hr.NotifyEmployee(e, approve ? $"اعتُمدت إجازتك {r.No} ({t.Name}) من {r.From:yyyy-MM-dd} إلى {r.To:yyyy-MM-dd}" : $"رُفض طلب إجازتك {r.No}: {note}", "/my-hr");
    }

    /// <summary>Cancels a pending or approved leave (an approved one only before it ends); the linked driver leave is cancelled too.</summary>
    [HttpPost("{id:guid}/cancel")]
    public async Task<IActionResult> Cancel(Guid id, HrLeaveDecision i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var r = await db.LeaveRequests.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب الإجازة");
        if (r.Status is LeaveStatus.Rejected or LeaveStatus.Cancelled) throw new DomainException($"الطلب {r.No} {HrRules.LeaveLabel(r.Status)}.");
        if (string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب الإلغاء.");
        if (r.Status == LeaveStatus.Approved && await db.PayrollLines.AnyAsync(l => l.EmployeeId == r.EmployeeId && db.PayrollRuns.Any(p => p.Id == l.RunId && p.Status != PayrollStatus.Draft && p.From <= r.To && p.To >= r.From)))
            throw new DomainException("دخلت الإجازة في مسير رواتب معتمد؛ لا تُلغى.");
        var e = await db.HrEmployees.FirstAsync(x => x.Id == r.EmployeeId);
        r.Status = LeaveStatus.Cancelled; r.DecisionNote = i.Note.Trim(); r.DecidedBy = a.UserId; r.DecidedAt = DateTimeOffset.UtcNow;
        await hr.SyncDriverLeaveAsync(a, e, r, "");
        audit.Write(a, "hrLeave", r.Id, "إلغاء إجازة", $"{r.No} · {e.Name} — {i.Note}");
        await db.SaveChangesAsync();
        return Ok((await ViewsAsync([r]))[0]);
    }

    [HttpGet("balances")]
    public async Task<IActionResult> Balances([FromQuery] DateOnly? asOf)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var at = asOf ?? HrService.Today();
        var p = await HrPolicyStore.GetAsync(db);
        var emps = await db.HrEmployees.Where(e => e.Status != EmploymentStatus.Terminated).OrderBy(e => e.EmpNo).ToListAsync();
        var depts = await db.Departments.ToDictionaryAsync(d => d.Id, d => d.Name);
        var rows = new List<object>();
        foreach (var e in emps)
        {
            var b = await hr.BalancesAsync(e, at, p);
            var an = b.FirstOrDefault(x => x.Code == "annual"); var sick = b.FirstOrDefault(x => x.Code == "sick");
            rows.Add(new
            {
                employeeId = e.Id, e.EmpNo, e.Name, department = e.DepartmentId is { } d ? depts.GetValueOrDefault(d) : null, e.HireDate,
                serviceYears = Math.Round(HrRules.ServiceYears(e.HireDate, at), 1), entitlement = an?.Entitlement, opening = an?.Opening, accrued = an?.Accrued, adjusted = an?.Adjusted,
                taken = an?.Taken, pending = an?.Pending, balance = an?.Balance, sickUsed = sick?.Taken,
            });
        }
        return Ok(new { asOf = at, rows });
    }

    /// <summary>Approved and pending leaves overlapping a month, per day (the leave calendar).</summary>
    [HttpGet("calendar")]
    public async Task<IActionResult> Calendar([FromQuery] int? year, [FromQuery] int? month)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var today = HrService.Today();
        var (f, t) = HrRules.Bounds(year ?? today.Year, month is >= 1 and <= 12 ? month.Value : today.Month);
        var rows = await db.LeaveRequests.Where(r => (r.Status == LeaveStatus.Approved || r.Status == LeaveStatus.Pending) && r.From <= t && r.To >= f).OrderBy(r => r.From).ToListAsync();
        var p = await HrPolicyStore.GetAsync(db);
        return Ok(new { from = f, to = t, rows = await ViewsAsync(rows), holidays = p.Holidays.Where(h => h.Date >= f && h.Date <= t) });
    }

    /// <summary>
    /// «إجازات السائقين»: every active driver leave of the fleet («الإسناد») for a driver with an employee file and no HR request yet becomes an approved
    /// HR leave (type from its kind: مرضية → sick, بدون → unpaid, otherwise annual), linked to it, so balances and payroll count it once.
    /// </summary>
    [HttpPost("import-driver-leaves")]
    public async Task<IActionResult> ImportDriverLeaves()
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var list = await UnlinkedDriverLeavesAsync();
        var emps = await db.HrEmployees.Where(e => e.DriverId != null).ToDictionaryAsync(e => e.DriverId!.Value);
        var types = await db.LeaveTypes.ToDictionaryAsync(t => t.Code);
        var p = await HrPolicyStore.GetAsync(db);
        var made = new List<object>();
        foreach (var dl in list.OrderBy(x => x.From))
        {
            var e = emps[dl.DriverId];
            var t = types.GetValueOrDefault(HrService.MapDriverLeaveKind(dl.Kind)) ?? types["annual"];
            var r = new LeaveRequest
            {
                No = await DocNumbers.NextAsync(db, "LV"), EmployeeId = e.Id, TypeId = t.Id, TypeCode = t.Code, From = dl.From, To = dl.To, Days = HrRules.LeaveDays(dl.From, dl.To, p, await hr.WorkDaysAsync(e)),
                Reason = $"{dl.Kind}" + (dl.Note is { Length: > 0 } n ? $" — {n}" : ""), Status = LeaveStatus.Approved, Source = "driver-leave", RequestedBy = dl.CreatedBy, RequestedAt = dl.CreatedAt,
                DecidedBy = a.UserId, DecidedAt = DateTimeOffset.UtcNow, DecisionNote = "مستوردة من إجازات السائقين (الإسناد)", DriverLeaveId = dl.Id,
            };
            db.LeaveRequests.Add(r);
            made.Add(new { r.No, employee = e.Name, type = t.Name, r.From, r.To, r.Days });
        }
        if (made.Count > 0) audit.Write(a, "hrLeave", Guid.Empty, "استيراد إجازات السائقين", $"{made.Count} إجازة");
        await db.SaveChangesAsync();
        return Ok(new { imported = made.Count, rows = made });
    }

    /// <summary>A manual correction of a leave balance (opening balance, encashment, carried days) with a reason.</summary>
    [HttpPost("adjustments")]
    public async Task<IActionResult> Adjust(HrLeaveAdjustmentInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == i.EmployeeId) ?? throw new NotFoundException("الموظف");
        if (!await db.LeaveTypes.AnyAsync(t => t.Code == i.TypeCode)) throw new NotFoundException("نوع الإجازة");
        if (i.Days == 0) throw new DomainException("عدد الأيام مطلوب.");
        var x = new LeaveAdjustment { EmployeeId = e.Id, TypeCode = i.TypeCode, Days = i.Days, Reason = i.Reason.Trim(), By = a.UserId };
        db.LeaveAdjustments.Add(x);
        audit.Write(a, "hrEmployee", e.Id, "تسوية رصيد إجازة", $"{i.TypeCode} {i.Days:+0.##;-0.##} يوم — {i.Reason}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.Days, balances = await hr.BalancesAsync(e, HrService.Today(), await HrPolicyStore.GetAsync(db)) });
    }
}

/// <summary>«خدماتي»: what an employee sees of himself (any signed-in account linked to an employee file, or a driver account through its driver).</summary>
[ApiController, Route("api/hr/self"), Module(Modules.Hr)]
public class HrSelfController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, HrService hr) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var a = await actor.GetAsync();
        var e = await hr.SelfAsync(a);
        if (e is null) return Ok(new { linked = false });
        var today = HrService.Today();
        var types = await db.LeaveTypes.Where(t => t.IsActive).OrderBy(t => t.SortOrder).ToListAsync();
        var leaves = await db.LeaveRequests.Where(r => r.EmployeeId == e.Id).OrderByDescending(r => r.From).Take(30).ToListAsync();
        // payslips are published once the run is locked
        var slips = await db.PayrollLines.Where(l => l.EmployeeId == e.Id && !l.Excluded).Join(db.PayrollRuns.Where(r => r.Status == PayrollStatus.Locked || r.Status == PayrollStatus.Paid), l => l.RunId, r => r.Id,
            (l, r) => new { l.Id, r.No, r.Year, r.Month, status = r.Status, l.Gross, l.TotalDeductions, l.Net }).OrderByDescending(x => x.Year).ThenByDescending(x => x.Month).Take(24).ToListAsync();
        var team = await db.HrEmployees.Where(x => x.ManagerId == e.Id).Select(x => x.Id).ToListAsync();
        var teamPending = await db.LeaveRequests.Where(r => team.Contains(r.EmployeeId) && r.Status == LeaveStatus.Pending).ToListAsync();
        var names = await db.HrEmployees.Where(x => team.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.Name);
        var dept = e.DepartmentId is { } d ? await db.Departments.Where(x => x.Id == d).Select(x => x.Name).FirstOrDefaultAsync() : null;
        var loans = await db.LoanInstalments.Where(i => i.EmployeeId == e.Id && i.Status == InstalmentStatus.Due).SumAsync(i => i.Amount - i.Deducted);
        return Ok(new
        {
            linked = true,
            employee = new { e.Id, e.EmpNo, e.Name, e.JobTitle, department = dept, e.Branch, e.HireDate, e.IdNumber, e.IdExpiry, e.Phone, e.Email, serviceYears = Math.Round(HrRules.ServiceYears(e.HireDate, today), 1) },
            balances = await hr.BalancesAsync(e, today, await HrPolicyStore.GetAsync(db)),
            types = types.Where(t => t.Gender is null || e.Gender is null || t.Gender == e.Gender).Select(t => new { t.Id, t.Code, t.Name, t.Paid, t.Days, t.PerOccurrence, t.NeedsDocument }),
            leaves = leaves.Select(r => new { r.Id, r.No, r.TypeCode, type = types.FirstOrDefault(t => t.Code == r.TypeCode)?.Name ?? r.TypeCode, r.From, r.To, r.Days, r.Status, statusLabel = HrRules.LeaveLabel(r.Status), r.DecisionNote }),
            payslips = slips.Select(s => new { s.Id, s.No, period = HrRules.MonthName(s.Year, s.Month), s.status, statusLabel = HrRules.StatusLabel(s.status), s.Gross, s.TotalDeductions, s.Net }),
            loanBalance = loans,
            team = teamPending.Select(r => new { r.Id, r.No, employee = names.GetValueOrDefault(r.EmployeeId), type = types.FirstOrDefault(t => t.Code == r.TypeCode)?.Name ?? r.TypeCode, r.From, r.To, r.Days, r.Reason }),
        });
    }

    [HttpPost("leaves")]
    public async Task<IActionResult> Request(HrSelfLeaveInput i)
    {
        var a = await actor.GetAsync();
        var e = await hr.SelfAsync(a) ?? throw new DomainException("حسابك غير مرتبط بملف موظف. راجع الموارد البشرية.");
        var t = await db.LeaveTypes.FirstOrDefaultAsync(x => x.Id == i.TypeId) ?? throw new NotFoundException("نوع الإجازة");
        if (i.From < HrService.Today().AddDays(-30) && t.Code != "sick") throw new DomainException("لا يُطلب إجازة لتاريخ مضى عليه أكثر من 30 يومًا؛ راجع الموارد البشرية.");
        var r = await hr.NewLeaveAsync(a, e, t, i.From, i.To, i.Reason, "self");
        hr.NotifyUsers(await hr.DeciderUsersAsync(e), $"طلب إجازة {r.No}: {e.Name} — {t.Name} من {r.From:yyyy-MM-dd} إلى {r.To:yyyy-MM-dd}", $"/hr/leaves?id={r.Id}");
        await db.SaveChangesAsync();
        return Ok(new { r.Id, r.No, r.Days, r.Status });
    }

    [HttpPost("leaves/{id:guid}/cancel")]
    public async Task<IActionResult> CancelOwn(Guid id)
    {
        var a = await actor.GetAsync();
        var e = await hr.SelfAsync(a) ?? throw new NotFoundException("طلب الإجازة");
        var r = await db.LeaveRequests.FirstOrDefaultAsync(x => x.Id == id && x.EmployeeId == e.Id) ?? throw new NotFoundException("طلب الإجازة");
        if (r.Status != LeaveStatus.Pending) throw new DomainException("يُلغى الطلب بنفسك قبل البت فيه فقط؛ بعد الاعتماد راجع الموارد البشرية.");
        r.Status = LeaveStatus.Cancelled; r.DecisionNote = "ألغاه الموظف"; r.DecidedBy = a.UserId; r.DecidedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "hrLeave", r.Id, "إلغاء طلب إجازة (الموظف)", r.No);
        await db.SaveChangesAsync();
        return Ok(new { r.Id, r.Status });
    }

    /// <summary>The employee's own payslip of a locked or paid run (PDF).</summary>
    [HttpGet("payslips/{lineId:guid}/pdf")]
    public async Task<IActionResult> Payslip(Guid lineId)
    {
        var a = await actor.GetAsync();
        var e = await hr.SelfAsync(a) ?? throw new NotFoundException("القسيمة");
        var l = await db.PayrollLines.FirstOrDefaultAsync(x => x.Id == lineId && x.EmployeeId == e.Id && !x.Excluded) ?? throw new NotFoundException("القسيمة");
        var run = await db.PayrollRuns.FirstAsync(r => r.Id == l.RunId);
        if (run.Status is not (PayrollStatus.Locked or PayrollStatus.Paid)) throw new NotFoundException("القسيمة");
        var co = await CompanyProfile.LoadAsync(db);
        var bytes = Render(HrPdf.Payslip(run, l, co.Currency), co);
        audit.Write(a, "payroll", run.Id, "تنزيل قسيمة راتب (الموظف)", $"{run.No} · {l.EmpNo}");
        await db.SaveChangesAsync();
        Response.Headers.CacheControl = "no-store";
        return File(bytes, "application/pdf", $"قسيمة راتب {run.Year}-{run.Month:00} {l.EmpNo}.pdf");
    }
}
