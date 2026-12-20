using System.ComponentModel.DataAnnotations;
using System.Text;
using ClosedXML.Excel;
using FuelUp.Api.Hr;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static FuelUp.Api.OfficialPdf;

namespace FuelUp.Api.Controllers;

// «الرواتب» (docs/HR.md): payroll policy, monthly runs (prepare → review → approve → lock → pay, maker-checker: the account that last
// calculated a run can neither review nor approve it), payslips, bank transfer file, payroll register (Excel), payroll cost by
// department / branch / project / vehicle, bonuses / deductions / fines with approval, advances and loans with instalments, and the
// accounting events raised for the general ledger (approval accrual, payment, loan disbursement) — once each, by key.

public record PayrollRunInput([Range(2020, 2100)] int Year, [Range(1, 12)] int Month, [StringLength(300)] string? Note);
public record PayrollNote([StringLength(500)] string? Note);
public record PayrollReopen([Required, StringLength(500, MinimumLength = 3)] string Reason);
public record PayrollPayInput(DateOnly Date, [StringLength(80)] string? Reference);
public record PayrollAdjustmentInput(Guid EmployeeId, [Range(2020, 2100)] int Year, [Range(1, 12)] int Month, [Required, StringLength(20)] string Kind,
    [Range(0.01, 1_000_000)] decimal Amount, [Required, StringLength(300, MinimumLength = 3)] string Reason);
public record PayrollLoanInput(Guid EmployeeId, [Required, StringLength(20)] string Kind, [Range(1, 2_000_000)] decimal Amount, [Range(1, 60)] int Instalments,
    [Range(2020, 2100)] int StartYear, [Range(1, 12)] int StartMonth, [Required, StringLength(300, MinimumLength = 3)] string Reason);

[ApiController, Route("api/payroll"), Module(Modules.Hr)]
public class PayrollController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PayrollEngine engine, HrService hr, IPayrollPosting posting) : ControllerBase
{
    // ───────────── settings ─────────────

    [HttpGet("settings")]
    public async Task<IActionResult> Settings()
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        return Ok(new { policy = await HrPolicyStore.GetAsync(db), bankFormats = BankFiles.Formats });
    }

    /// <summary>Rates and rules that change every salary: approvers only (PayrollApprove: Edit), audited with the full before / after.</summary>
    [HttpPut("settings")]
    public async Task<IActionResult> SaveSettings(HrPolicy p)
    {
        var a = await actor.GetAsync(); HrAccess.Approve(a);
        HrPolicyStore.Validate(p);
        var before = await HrPolicyStore.GetAsync(db);
        await HrPolicyStore.SaveAsync(db, p);
        audit.Write(a, "payroll", Guid.Empty, "تعديل سياسة الرواتب", Diff(before, p));
        await db.SaveChangesAsync();
        return Ok(await HrPolicyStore.GetAsync(db));
    }

    private static string Diff(HrPolicy a, HrPolicy b)
    {
        var ch = typeof(HrPolicy).GetProperties().Where(pr => pr.Name != "Holidays" && !Equals(pr.GetValue(a), pr.GetValue(b))).Select(pr => $"{pr.Name}: {pr.GetValue(a)} → {pr.GetValue(b)}").ToList();
        if (a.Holidays.Count != b.Holidays.Count) ch.Add($"Holidays: {a.Holidays.Count} → {b.Holidays.Count}");
        return ch.Count == 0 ? "بدون تغيير" : string.Join(" · ", ch);
    }

    // ───────────── runs ─────────────

    [HttpGet("runs")]
    public async Task<IActionResult> Runs(int? year)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var q = db.PayrollRuns.AsNoTracking();
        if (year is { } y) q = q.Where(r => r.Year == y);
        var list = await q.OrderByDescending(r => r.Year).ThenByDescending(r => r.Month).Take(240).ToListAsync();
        return Ok(list.Select(r => RunView(r)));
    }

    private static object RunView(PayrollRun r) => new
    {
        r.Id, r.No, r.Year, r.Month, period = HrRules.MonthName(r.Year, r.Month), r.From, r.To, status = r.Status.ToString().ToLowerInvariant(), statusLabel = HrRules.StatusLabel(r.Status),
        r.Employees, r.Gross, r.Deductions, r.Net, r.EmployerCost, r.Version, r.PreparedBy, r.CalculatedAt, r.ReviewedBy, r.ReviewedAt, r.ApprovedBy, r.ApprovedAt,
        r.LockedBy, r.LockedAt, r.PaidBy, r.PaidAt, r.PaidDate, r.PaymentRef, r.Note,
    };

    [HttpPost("runs")]
    public async Task<IActionResult> Create(PayrollRunInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Prepare(a);
        var (from, to) = HrRules.Bounds(i.Year, i.Month);
        if (from > HrService.Today().AddDays(31)) throw new DomainException("لا يُنشأ مسير لشهر بعد الشهر القادم.");
        if (await db.PayrollRuns.AnyAsync(r => r.Year == i.Year && r.Month == i.Month)) throw new DomainException($"يوجد مسير لشهر {HrRules.MonthName(i.Year, i.Month)}.");
        var run = new PayrollRun { No = $"PR-{i.Year:0000}{i.Month:00}", Year = i.Year, Month = i.Month, From = from, To = to, PreparedBy = a.UserId, Note = i.Note?.Trim() };
        db.PayrollRuns.Add(run);
        audit.Write(a, "payroll", run.Id, "إنشاء مسير رواتب", $"{run.No} · {HrRules.MonthName(i.Year, i.Month)}");
        await engine.CalculateAsync(a, run);
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (e.InnerException is Npgsql.PostgresException { SqlState: "23505" }) { throw new DomainException($"يوجد مسير لشهر {HrRules.MonthName(i.Year, i.Month)}."); }
        return Ok(new { run.Id, run.No });
    }

    [HttpGet("runs/{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var run = await db.PayrollRuns.AsNoTracking().FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("المسير");
        var lines = await db.PayrollLines.AsNoTracking().Where(l => l.RunId == id).OrderBy(l => l.Excluded).ThenBy(l => l.EmpNo).ToListAsync();
        var people = await NamesAsync([run.PreparedBy, run.ReviewedBy, run.ApprovedBy, run.LockedBy, run.PaidBy]);
        var events = await db.HrAccountingEvents.AsNoTracking().Where(e => e.SourceId == id).OrderBy(e => e.CreatedAt).Select(e => new { e.Key, e.Event, e.Date, e.Memo, e.Total, e.Status, e.ExternalRef, e.CreatedAt }).ToListAsync();
        var me = a.UserId;
        return Ok(new
        {
            run = RunView(run), people,
            can = new
            {
                calculate = run.Status == PayrollStatus.Draft && a.Can(Section.Payroll, PermissionLevel.Edit),
                review = run.Status == PayrollStatus.Draft && run.CalculatedAt != null && a.Can(Section.PayrollApprove) && run.PreparedBy != me,
                approve = run.Status == PayrollStatus.Reviewed && a.Can(Section.PayrollApprove, PermissionLevel.Edit) && run.PreparedBy != me,
                @lock = run.Status == PayrollStatus.Approved && a.Can(Section.PayrollApprove, PermissionLevel.Edit),
                pay = run.Status == PayrollStatus.Locked && a.Can(Section.PayrollPay, PermissionLevel.Edit),
                reopen = run.Status is PayrollStatus.Reviewed or PayrollStatus.Approved && a.Can(Section.PayrollApprove, PermissionLevel.Edit),
                bankFile = run.Status is PayrollStatus.Locked or PayrollStatus.Paid && a.Can(Section.PayrollPay, PermissionLevel.Edit),
            },
            lines = lines.Select(LineView), events,
            warnings = lines.Where(l => !l.Excluded && l.PayMethod == "bank" && string.IsNullOrWhiteSpace(l.Iban)).Select(l => $"{l.EmpNo} {l.Name}: الدفع بنكي بدون آيبان — سيُصرف نقدًا.")
                .Concat(lines.Where(l => l.Excluded && l.Note != null).Select(l => $"{l.EmpNo} {l.Name}: {l.Note}")),
        });
    }

    private static object LineView(PayrollLine l) => new
    {
        l.Id, l.EmployeeId, l.EmpNo, l.Name, l.IsSaudi, l.Department, l.Branch, l.Project, l.Vehicle, l.JobTitle, l.PayMethod, iban = HrPdf.MaskIban(l.Iban), l.Excluded,
        l.PaidDays, l.AbsentDays, l.UnpaidLeaveDays, l.SickDays, l.LateMinutes, l.OvertimeMinutes, l.Basic, l.Housing, l.Transport, l.OtherAllowances, l.Overtime, l.TripAllowances, l.Bonuses,
        l.Gross, l.AttendanceDeductions, l.GosiEmployee, l.FixedDeductions, l.Penalties, l.LoanDeductions, l.TotalDeductions, l.Net, l.GosiBase, l.GosiEmployer, l.Items, l.Note,
    };

    private async Task<Dictionary<Guid, string>> NamesAsync(IEnumerable<Guid?> ids)
    {
        var list = ids.Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        return await db.Users.Where(u => list.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
    }

    private async Task<PayrollRun> LoadForChangeAsync(Guid id)
    {
        await engine.LockRowAsync(id);
        var run = await db.PayrollRuns.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("المسير");
        await db.Entry(run).ReloadAsync();
        return run;
    }

    [HttpPost("runs/{id:guid}/calculate")]
    public async Task<IActionResult> Calculate(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.Prepare(a);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        var run = await LoadForChangeAsync(id);
        run.PreparedBy = a.UserId; run.PreparedAt = DateTimeOffset.UtcNow;
        await engine.CalculateAsync(a, run);
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(RunView(run));
    }

    [HttpPost("runs/{id:guid}/review")]
    public async Task<IActionResult> Review(Guid id, PayrollNote i)
    {
        var a = await actor.GetAsync(); HrAccess.Review(a);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        var run = await LoadForChangeAsync(id);
        if (run.Status != PayrollStatus.Draft) throw new DomainException($"المسير {HrRules.StatusLabel(run.Status)}؛ المراجعة على مسير قيد الإعداد فقط.");
        if (run.CalculatedAt is null || run.Employees == 0) throw new DomainException("احسب المسير أولًا: لا يوجد موظفون محسوبون.");
        if (run.PreparedBy == a.UserId) throw new DomainException("الفصل بين المهام: من أعدّ المسير لا يراجعه.");
        run.Status = PayrollStatus.Reviewed; run.ReviewedBy = a.UserId; run.ReviewedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "payroll", run.Id, "مراجعة المسير", $"{run.No}{(i.Note is { Length: > 0 } n ? " · " + n : "")}");
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        hr.NotifyUsers(await UsersWithAsync(Section.PayrollApprove, PermissionLevel.Edit), $"مسير الرواتب {run.No} روجع وينتظر الاعتماد", $"/hr/payroll/{run.Id}");
        await db.SaveChangesAsync();
        return Ok(RunView(run));
    }

    [HttpPost("runs/{id:guid}/approve")]
    public async Task<IActionResult> Approve(Guid id, PayrollNote i)
    {
        var a = await actor.GetAsync(); HrAccess.Approve(a);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        var run = await LoadForChangeAsync(id);
        if (run.Status == PayrollStatus.Approved && run.ApprovedBy == a.UserId) return Ok(RunView(run));   // repeated request
        if (run.Status != PayrollStatus.Reviewed) throw new DomainException($"المسير {HrRules.StatusLabel(run.Status)}؛ يُعتمد بعد المراجعة.");
        if (run.PreparedBy == a.UserId) throw new DomainException("الفصل بين المهام: من أعدّ المسير لا يعتمده.");
        run.Status = PayrollStatus.Approved; run.ApprovedBy = a.UserId; run.ApprovedAt = DateTimeOffset.UtcNow;
        await engine.ApprovedAsync(a, run);
        audit.Write(a, "payroll", run.Id, "اعتماد المسير", $"{run.No} · الصافي {run.Net:#,0.00} · الإصدار {run.Version}{(i.Note is { Length: > 0 } n ? " · " + n : "")}");
        await SaveOnceAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(RunView(run));
    }

    [HttpPost("runs/{id:guid}/lock")]
    public async Task<IActionResult> Lock(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.Approve(a);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        var run = await LoadForChangeAsync(id);
        if (run.Status == PayrollStatus.Locked) return Ok(RunView(run));
        if (run.Status != PayrollStatus.Approved) throw new DomainException($"المسير {HrRules.StatusLabel(run.Status)}؛ يُقفل بعد الاعتماد.");
        run.Status = PayrollStatus.Locked; run.LockedBy = a.UserId; run.LockedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "payroll", run.Id, "إقفال المسير ونشر القسائم", run.No);
        // payslips become visible in «خدماتي»
        var emps = await db.PayrollLines.Where(l => l.RunId == run.Id && !l.Excluded).Select(l => l.EmployeeId).ToListAsync();
        foreach (var e in await db.HrEmployees.Where(e => emps.Contains(e.Id)).ToListAsync())
            hr.NotifyEmployee(e, $"قسيمة راتب {HrRules.MonthName(run.Year, run.Month)} متاحة في «خدماتي»", "/my-hr");
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(RunView(run));
    }

    [HttpPost("runs/{id:guid}/pay")]
    public async Task<IActionResult> Pay(Guid id, PayrollPayInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Pay(a);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        var run = await LoadForChangeAsync(id);
        if (run.Status == PayrollStatus.Paid) return Ok(RunView(run));   // repeated request: nothing is paid twice
        if (run.Status != PayrollStatus.Locked) throw new DomainException($"المسير {HrRules.StatusLabel(run.Status)}؛ يُسجّل الصرف بعد الإقفال.");
        if (i.Date < run.From || i.Date > HrService.Today().AddDays(7)) throw new DomainException("تاريخ الصرف غير منطقي لهذا المسير.");
        run.Status = PayrollStatus.Paid; run.PaidBy = a.UserId; run.PaidAt = DateTimeOffset.UtcNow; run.PaidDate = i.Date; run.PaymentRef = i.Reference?.Trim();
        await engine.PaidAsync(a, run, i.Date, run.PaymentRef);
        audit.Write(a, "payroll", run.Id, "تسجيل صرف الرواتب", $"{run.No} · {run.Net:#,0.00} · {i.Date:yyyy-MM-dd}{(run.PaymentRef is { } r ? " · " + r : "")}");
        await SaveOnceAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(RunView(run));
    }

    [HttpPost("runs/{id:guid}/reopen")]
    public async Task<IActionResult> Reopen(Guid id, PayrollReopen i)
    {
        var a = await actor.GetAsync(); HrAccess.Approve(a);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        var run = await LoadForChangeAsync(id);
        if (run.Status is not (PayrollStatus.Reviewed or PayrollStatus.Approved))
            throw new DomainException(run.Status is PayrollStatus.Locked or PayrollStatus.Paid ? "المسير مقفل: صحّح الفروقات في مسير الشهر التالي (إضافة أو خصم) بدل إعادة فتحه." : "المسير قيد الإعداد أصلًا.");
        if (run.Status == PayrollStatus.Approved) { await engine.ReopenedAsync(a, run); run.Version++; }
        run.Status = PayrollStatus.Draft; run.ReviewedBy = null; run.ReviewedAt = null; run.ApprovedBy = null; run.ApprovedAt = null;
        audit.Write(a, "payroll", run.Id, "إرجاع المسير للإعداد", $"{run.No} · {i.Reason.Trim()}");
        await SaveOnceAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(RunView(run));
    }

    private async Task SaveOnceAsync()
    {
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (HrEventOutbox.IsDuplicate(e)) { throw new DomainException("تم تسجيل هذه العملية للتو من طلب آخر؛ حدّث الصفحة."); }
    }

    private async Task<List<Guid>> UsersWithAsync(Section s, PermissionLevel min)
    {
        var ids = await db.UserPermissions.Where(p => p.Section == s && p.Level >= min).Select(p => p.UserId).ToListAsync();
        return await db.Users.Where(u => u.IsActive && (u.Role == Role.Admin || ids.Contains(u.Id))).Select(u => u.Id).ToListAsync();
    }

    [HttpGet("runs/{id:guid}/costs")]
    public async Task<IActionResult> Costs(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var lines = await db.PayrollLines.AsNoTracking().Where(l => l.RunId == id).ToListAsync();
        return Ok(PayrollEngine.Costs(lines));
    }

    [HttpGet("runs/{id:guid}/bank-file")]
    public async Task<IActionResult> BankFile(Guid id, DateOnly? valueDate)
    {
        var a = await actor.GetAsync(); HrAccess.Pay(a);
        var run = await db.PayrollRuns.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("المسير");
        if (run.Status is not (PayrollStatus.Locked or PayrollStatus.Paid)) throw new DomainException("ملف البنك بعد إقفال المسير فقط.");
        var p = await HrPolicyStore.GetAsync(db);
        var lines = await db.PayrollLines.Where(l => l.RunId == id).ToListAsync();
        var (text, count, total, cash) = BankFiles.Build(run, lines, p, valueDate ?? run.PaidDate ?? HrService.Today());
        audit.Write(a, "payroll", run.Id, "تنزيل ملف تحويل الرواتب", $"{run.No} · {p.BankFormat} · {count} موظف · {total:#,0.00} · نقدًا {cash.Count}");
        await db.SaveChangesAsync();
        Response.Headers.CacheControl = "no-store";
        Response.Headers["X-FuelUp-Count"] = count.ToString();
        Response.Headers["X-FuelUp-Cash"] = cash.Count.ToString();
        return File(Encoding.UTF8.GetBytes(text), "text/csv; charset=utf-8", $"salaries-{run.Year}{run.Month:00}-{p.BankFormat}.csv");
    }

    /// <summary>«كشف الرواتب» (Excel): one row per employee with every earning and deduction, totals, and a cost sheet per department / branch / project / vehicle.</summary>
    [HttpGet("runs/{id:guid}/register")]
    public async Task<IActionResult> Register(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a); a.Require(Section.Export, PermissionLevel.Edit);
        var run = await db.PayrollRuns.AsNoTracking().FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("المسير");
        var lines = await db.PayrollLines.AsNoTracking().Where(l => l.RunId == id && !l.Excluded).OrderBy(l => l.EmpNo).ToListAsync();
        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("كشف الرواتب"); ws.RightToLeft = true;
        string[] head = ["الرقم الوظيفي", "الاسم", "سعودي", "القسم", "الفرع", "المشروع", "المركبة", "أيام مدفوعة", "غياب", "إجازة بدون راتب", "مرضية", "تأخير (دقيقة)", "إضافي (دقيقة)",
            "الأساسي", "السكن", "النقل", "بدلات أخرى", "العمل الإضافي", "بدلات الرحلات", "مكافآت", "الإجمالي", "خصم الحضور", "التأمينات (الموظف)", "خصومات ثابتة", "جزاءات",
            "أقساط السلف", "إجمالي الخصومات", "الصافي", "أجر الاشتراك", "التأمينات (المنشأة)", "طريقة الدفع", "ملاحظات"];
        for (var c = 0; c < head.Length; c++) { ws.Cell(1, c + 1).Value = head[c]; }
        ws.Row(1).Style.Font.Bold = true; ws.Row(1).Style.Fill.BackgroundColor = XLColor.FromHtml("#E8EEF7");
        var r = 2;
        foreach (var l in lines)
        {
            object?[] v = [l.EmpNo, l.Name, l.IsSaudi ? "نعم" : "لا", l.Department, l.Branch, l.Project, l.Vehicle, l.PaidDays, l.AbsentDays, l.UnpaidLeaveDays, l.SickDays, l.LateMinutes, l.OvertimeMinutes,
                l.Basic, l.Housing, l.Transport, l.OtherAllowances, l.Overtime, l.TripAllowances, l.Bonuses, l.Gross, l.AttendanceDeductions, l.GosiEmployee, l.FixedDeductions, l.Penalties,
                l.LoanDeductions, l.TotalDeductions, l.Net, l.GosiBase, l.GosiEmployer, l.PayMethod == "cash" ? "نقدًا" : "تحويل بنكي", l.Note];
            Put(ws, r++, v);
        }
        Put(ws, r, ["الإجمالي", $"{lines.Count} موظف", null, null, null, null, null, null, lines.Sum(l => l.AbsentDays), lines.Sum(l => l.UnpaidLeaveDays), lines.Sum(l => l.SickDays),
            lines.Sum(l => l.LateMinutes), lines.Sum(l => l.OvertimeMinutes), lines.Sum(l => l.Basic), lines.Sum(l => l.Housing), lines.Sum(l => l.Transport), lines.Sum(l => l.OtherAllowances),
            lines.Sum(l => l.Overtime), lines.Sum(l => l.TripAllowances), lines.Sum(l => l.Bonuses), lines.Sum(l => l.Gross), lines.Sum(l => l.AttendanceDeductions), lines.Sum(l => l.GosiEmployee),
            lines.Sum(l => l.FixedDeductions), lines.Sum(l => l.Penalties), lines.Sum(l => l.LoanDeductions), lines.Sum(l => l.TotalDeductions), lines.Sum(l => l.Net), lines.Sum(l => l.GosiBase),
            lines.Sum(l => l.GosiEmployer), null, null]);
        ws.Row(r).Style.Font.Bold = true;
        for (var c = 14; c <= 30; c++) ws.Column(c).Style.NumberFormat.Format = "#,##0.00";
        ws.Columns().AdjustToContents(8, 40); ws.SheetView.FreezeRows(1);
        var cs = wb.AddWorksheet("تكلفة الرواتب"); cs.RightToLeft = true;
        var row = 1;
        foreach (var (title, key) in new (string, Func<PayrollLine, string?>)[] { ("القسم", l => l.Department), ("الفرع", l => l.Branch), ("المشروع", l => l.Project), ("المركبة", l => l.Vehicle) })
        {
            Put(cs, row, [title, "الموظفون", "الإجمالي", "التأمينات (المنشأة)", "التكلفة", "الصافي"]); cs.Row(row).Style.Font.Bold = true; row++;
            foreach (var g in lines.GroupBy(l => key(l) ?? "—").OrderByDescending(g => g.Sum(l => l.Gross + l.GosiEmployer)))
                Put(cs, row++, [g.Key, g.Count(), g.Sum(l => l.Gross), g.Sum(l => l.GosiEmployer), g.Sum(l => l.Gross + l.GosiEmployer), g.Sum(l => l.Net)]);
            row++;
        }
        cs.Columns(3, 6).Style.NumberFormat.Format = "#,##0.00"; cs.Columns().AdjustToContents(8, 50);
        var info = wb.AddWorksheet("بيانات المسير"); info.RightToLeft = true;
        Put(info, 1, ["المسير", run.No]); Put(info, 2, ["الشهر", HrRules.MonthName(run.Year, run.Month)]); Put(info, 3, ["الحالة", HrRules.StatusLabel(run.Status)]);
        Put(info, 4, ["الإصدار", run.Version]); Put(info, 5, ["تاريخ الاستخراج", Ksa.Text(DateTimeOffset.UtcNow)]);
        Put(info, 6, ["ملاحظة", run.Status is PayrollStatus.Draft or PayrollStatus.Reviewed ? "مسودة غير معتمدة: الأرقام قابلة للتغيير." : "أرقام معتمدة."]);
        info.Columns().AdjustToContents();
        audit.Write(a, "payroll", run.Id, "تصدير كشف الرواتب", run.No);
        await db.SaveChangesAsync();
        using var ms = new MemoryStream(); wb.SaveAs(ms);
        Response.Headers.CacheControl = "no-store";
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"payroll-register-{run.Year}{run.Month:00}.xlsx");
    }

    private static void Put(IXLWorksheet ws, int r, object?[] v)
    {
        for (var c = 0; c < v.Length; c++)
        {
            var cell = ws.Cell(r, c + 1);
            switch (v[c])
            {
                case null: break;
                case decimal d: cell.Value = d; break;
                case int n: cell.Value = n; break;
                case string s: cell.Value = s; break;
                default: cell.Value = v[c]!.ToString(); break;
            }
        }
    }

    [HttpGet("runs/{id:guid}/payslips/{employeeId:guid}/pdf")]
    public async Task<IActionResult> Payslip(Guid id, Guid employeeId)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var run = await db.PayrollRuns.AsNoTracking().FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("المسير");
        var l = await db.PayrollLines.AsNoTracking().FirstOrDefaultAsync(x => x.RunId == id && x.EmployeeId == employeeId && !x.Excluded) ?? throw new NotFoundException("قسيمة الموظف في المسير");
        var co = await CompanyProfile.LoadAsync(db);
        var bytes = Render(HrPdf.Payslip(run, l, co.Currency), co);
        audit.Write(a, "payroll", run.Id, "طباعة قسيمة راتب", $"{run.No} · {l.EmpNo}");
        await db.SaveChangesAsync();
        Response.Headers.CacheControl = "no-store";
        return File(bytes, "application/pdf", $"payslip-{run.Year}{run.Month:00}-{l.EmpNo}.pdf");
    }

    // ───────────── bonuses, deductions, fines ─────────────

    private static readonly Dictionary<string, AdjustmentKind> Kinds = new() { ["bonus"] = AdjustmentKind.Bonus, ["incentive"] = AdjustmentKind.Incentive, ["deduction"] = AdjustmentKind.Deduction, ["fine"] = AdjustmentKind.Fine };
    public static string KindLabel(AdjustmentKind k) => k switch { AdjustmentKind.Bonus => "مكافأة", AdjustmentKind.Incentive => "حافز", AdjustmentKind.Deduction => "خصم", _ => "جزاء" };
    private static string StateLabel(ApprovalState s) => s switch { ApprovalState.Approved => "معتمد", ApprovalState.Rejected => "مرفوض", _ => "بانتظار الاعتماد" };

    [HttpGet("adjustments")]
    public async Task<IActionResult> Adjustments(int? year, int? month, string? status, Guid? employeeId)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var q = db.PayrollAdjustments.AsNoTracking();
        if (year is { } y) q = q.Where(x => x.Year == y);
        if (month is { } m) q = q.Where(x => x.Month == m);
        if (employeeId is { } e) q = q.Where(x => x.EmployeeId == e);
        if (Enum.TryParse<ApprovalState>(status, true, out var st)) q = q.Where(x => x.Status == st);
        var list = await q.OrderByDescending(x => x.CreatedAt).Take(1000).ToListAsync();
        var emps = await EmpNamesAsync(list.Select(x => x.EmployeeId));
        var runs = await db.PayrollRuns.AsNoTracking().ToDictionaryAsync(r => r.Id, r => r.No);
        return Ok(list.Select(x => new
        {
            x.Id, x.EmployeeId, employee = emps.GetValueOrDefault(x.EmployeeId), x.Year, x.Month, period = HrRules.Period(x.Year, x.Month), kind = x.Kind.ToString().ToLowerInvariant(), kindLabel = KindLabel(x.Kind),
            x.Amount, x.Reason, status = x.Status.ToString().ToLowerInvariant(), statusLabel = StateLabel(x.Status), x.CreatedAt, x.CreatedBy, x.DecidedAt, x.DecisionNote, run = x.RunId is { } r ? runs.GetValueOrDefault(r) : null,
            canDecide = x.Status == ApprovalState.Pending && a.Can(Section.PayrollApprove, PermissionLevel.Edit) && x.CreatedBy != a.UserId,
        }));
    }

    private async Task<Dictionary<Guid, string>> EmpNamesAsync(IEnumerable<Guid> ids)
    {
        var l = ids.Distinct().ToList();
        return await db.HrEmployees.Where(e => l.Contains(e.Id)).ToDictionaryAsync(e => e.Id, e => $"{e.EmpNo} — {e.Name}");
    }

    [HttpPost("adjustments")]
    public async Task<IActionResult> AddAdjustment(PayrollAdjustmentInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Prepare(a);
        if (!Kinds.TryGetValue(i.Kind, out var kind)) throw new DomainException("النوع: مكافأة أو حافز أو خصم أو جزاء.");
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == i.EmployeeId) ?? throw new NotFoundException("الموظف");
        await EnsureMonthOpenAsync(i.Year, i.Month);
        var x = new PayrollAdjustment { EmployeeId = e.Id, Year = i.Year, Month = i.Month, Kind = kind, Amount = HrRules.R(i.Amount), Reason = i.Reason.Trim(), CreatedBy = a.UserId };
        db.PayrollAdjustments.Add(x);
        audit.Write(a, "payrollAdjustment", x.Id, $"تسجيل {KindLabel(kind)}", $"{e.Name} · {x.Amount:#,0.00} · {HrRules.Period(i.Year, i.Month)} · {x.Reason}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id });
    }

    [HttpPost("adjustments/{id:guid}/approve")] public Task<IActionResult> ApproveAdjustment(Guid id, PayrollNote i) => DecideAdjustment(id, true, i.Note);
    [HttpPost("adjustments/{id:guid}/reject")] public Task<IActionResult> RejectAdjustment(Guid id, PayrollNote i) => DecideAdjustment(id, false, i.Note);

    private async Task<IActionResult> DecideAdjustment(Guid id, bool ok, string? note)
    {
        var a = await actor.GetAsync(); HrAccess.Approve(a);
        var x = await db.PayrollAdjustments.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("السجل");
        if (x.Status != ApprovalState.Pending) throw new DomainException($"السجل {StateLabel(x.Status)} مسبقًا.");
        if (x.CreatedBy == a.UserId) throw new DomainException("الفصل بين المهام: من سجّل الإضافة أو الخصم لا يعتمده.");
        if (!ok && string.IsNullOrWhiteSpace(note)) throw new DomainException("اذكر سبب الرفض.");
        await EnsureMonthOpenAsync(x.Year, x.Month);
        x.Status = ok ? ApprovalState.Approved : ApprovalState.Rejected; x.DecidedBy = a.UserId; x.DecidedAt = DateTimeOffset.UtcNow; x.DecisionNote = note?.Trim();
        audit.Write(a, "payrollAdjustment", x.Id, ok ? $"اعتماد {KindLabel(x.Kind)}" : $"رفض {KindLabel(x.Kind)}", $"{x.Amount:#,0.00} · {HrRules.Period(x.Year, x.Month)}{(note is { Length: > 0 } ? " · " + note : "")}");
        if (x.Kind is AdjustmentKind.Deduction or AdjustmentKind.Fine && ok && await db.HrEmployees.FirstOrDefaultAsync(e => e.Id == x.EmployeeId) is { } emp)
            hr.NotifyEmployee(emp, $"{KindLabel(x.Kind)} معتمد على راتب {HrRules.MonthName(x.Year, x.Month)}: {x.Amount:#,0.00} — {x.Reason}", "/my-hr");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, status = x.Status.ToString().ToLowerInvariant() });
    }

    private async Task EnsureMonthOpenAsync(int year, int month)
    {
        var run = await db.PayrollRuns.FirstOrDefaultAsync(r => r.Year == year && r.Month == month);
        if (run is { Status: not PayrollStatus.Draft }) throw new DomainException($"مسير {HrRules.MonthName(year, month)} {HrRules.StatusLabel(run.Status)}: سجّلها على الشهر التالي.");
    }

    // ───────────── advances and loans ─────────────

    private static string LoanStatusLabel(LoanStatus s) => s switch { LoanStatus.Active => "سارية", LoanStatus.Rejected => "مرفوضة", LoanStatus.Settled => "مسددة", _ => "بانتظار الاعتماد" };

    [HttpGet("loans")]
    public async Task<IActionResult> Loans(string? status, Guid? employeeId)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var q = db.EmployeeLoans.AsNoTracking();
        if (employeeId is { } e) q = q.Where(x => x.EmployeeId == e);
        if (Enum.TryParse<LoanStatus>(status, true, out var st)) q = q.Where(x => x.Status == st);
        var list = await q.OrderByDescending(x => x.CreatedAt).Take(1000).ToListAsync();
        var ids = list.Select(x => x.Id).ToList();
        var paid = await db.LoanInstalments.Where(x => ids.Contains(x.LoanId)).GroupBy(x => x.LoanId).Select(g => new { g.Key, Paid = g.Sum(x => x.Deducted) }).ToDictionaryAsync(x => x.Key, x => x.Paid);
        var emps = await EmpNamesAsync(list.Select(x => x.EmployeeId));
        return Ok(list.Select(x => new
        {
            x.Id, x.No, x.EmployeeId, employee = emps.GetValueOrDefault(x.EmployeeId), kind = x.Kind.ToString().ToLowerInvariant(), kindLabel = x.Kind == LoanKind.Advance ? "سلفة" : "قرض",
            x.Amount, x.Instalments, start = HrRules.Period(x.StartYear, x.StartMonth), status = x.Status.ToString().ToLowerInvariant(), statusLabel = LoanStatusLabel(x.Status),
            paid = paid.GetValueOrDefault(x.Id), balance = x.Status is LoanStatus.Active or LoanStatus.Settled ? x.Amount - paid.GetValueOrDefault(x.Id) : 0, x.Reason, x.CreatedAt, x.DecidedAt, x.DecisionNote,
            canDecide = x.Status == LoanStatus.Pending && a.Can(Section.PayrollApprove, PermissionLevel.Edit) && x.CreatedBy != a.UserId,
        }));
    }

    [HttpGet("loans/{id:guid}")]
    public async Task<IActionResult> Loan(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var x = await db.EmployeeLoans.AsNoTracking().FirstOrDefaultAsync(l => l.Id == id) ?? throw new NotFoundException("السلفة");
        var inst = await db.LoanInstalments.AsNoTracking().Where(i => i.LoanId == id).OrderBy(i => i.Seq).ToListAsync();
        var runs = await db.PayrollRuns.AsNoTracking().ToDictionaryAsync(r => r.Id, r => r.No);
        var emp = await db.HrEmployees.AsNoTracking().Where(e => e.Id == x.EmployeeId).Select(e => new { e.Id, e.EmpNo, e.Name }).FirstOrDefaultAsync();
        return Ok(new
        {
            loan = new { x.Id, x.No, kind = x.Kind.ToString().ToLowerInvariant(), x.Amount, x.Instalments, x.StartYear, x.StartMonth, status = x.Status.ToString().ToLowerInvariant(), statusLabel = LoanStatusLabel(x.Status), x.Reason, x.CreatedAt, x.DecidedAt, x.DecisionNote },
            employee = emp,
            instalments = inst.Select(i => new { i.Id, i.Seq, period = HrRules.Period(i.Year, i.Month), i.Amount, i.Deducted, status = i.Status.ToString().ToLowerInvariant(), run = i.RunId is { } r ? runs.GetValueOrDefault(r) : null }),
        });
    }

    [HttpPost("loans")]
    public async Task<IActionResult> AddLoan(PayrollLoanInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Prepare(a);
        var kind = i.Kind switch { "advance" => LoanKind.Advance, "loan" => LoanKind.Loan, _ => throw new DomainException("النوع: سلفة أو قرض.") };
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == i.EmployeeId) ?? throw new NotFoundException("الموظف");
        if (e.Status == EmploymentStatus.Terminated) throw new DomainException("انتهت خدمة الموظف.");
        if (kind == LoanKind.Advance && i.Instalments > 12) throw new DomainException("السلفة تُسدد خلال 12 شهرًا كحد أقصى؛ استخدم «قرض» للأطول.");
        var start = new DateOnly(i.StartYear, i.StartMonth, 1);
        if (start < new DateOnly(HrService.Today().Year, HrService.Today().Month, 1)) throw new DomainException("بداية الأقساط لا تكون في شهر مضى.");
        await EnsureMonthOpenAsync(i.StartYear, i.StartMonth);
        var x = new EmployeeLoan { No = await DocNumbers.NextAsync(db, "LN"), EmployeeId = e.Id, Kind = kind, Amount = HrRules.R(i.Amount), Instalments = i.Instalments, StartYear = i.StartYear, StartMonth = i.StartMonth, Reason = i.Reason.Trim(), CreatedBy = a.UserId };
        db.EmployeeLoans.Add(x);
        audit.Write(a, "loan", x.Id, kind == LoanKind.Advance ? "طلب سلفة" : "طلب قرض", $"{x.No} · {e.Name} · {x.Amount:#,0.00} على {x.Instalments} قسط من {HrRules.Period(i.StartYear, i.StartMonth)}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.No });
    }

    [HttpPost("loans/{id:guid}/approve")]
    public async Task<IActionResult> ApproveLoan(Guid id, PayrollNote i)
    {
        var a = await actor.GetAsync(); HrAccess.Approve(a);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM hr_loans WHERE id = {id} FOR UPDATE");
        var x = await db.EmployeeLoans.FirstOrDefaultAsync(l => l.Id == id) ?? throw new NotFoundException("السلفة");
        await db.Entry(x).ReloadAsync();
        if (x.Status == LoanStatus.Active && x.DecidedBy == a.UserId) return Ok(new { x.Id, status = "active" });
        if (x.Status != LoanStatus.Pending) throw new DomainException($"السلفة {LoanStatusLabel(x.Status)} مسبقًا.");
        if (x.CreatedBy == a.UserId) throw new DomainException("الفصل بين المهام: من سجّل السلفة لا يعتمدها.");
        var e = await db.HrEmployees.FirstAsync(r => r.Id == x.EmployeeId);
        x.Status = LoanStatus.Active; x.DecidedBy = a.UserId; x.DecidedAt = DateTimeOffset.UtcNow; x.DecisionNote = i.Note?.Trim();
        foreach (var (seq, y, m, amount) in HrRules.Schedule(x.Amount, x.Instalments, x.StartYear, x.StartMonth))
            db.LoanInstalments.Add(new LoanInstalment { LoanId = x.Id, EmployeeId = x.EmployeeId, Seq = seq, Year = y, Month = m, Amount = amount });
        await posting.PostAsync(a, HrEvents.LoanDisbursed(x, e.Name, HrService.Today()));
        audit.Write(a, "loan", x.Id, "اعتماد سلفة", $"{x.No} · {e.Name} · {x.Amount:#,0.00}");
        hr.NotifyEmployee(e, $"اعتُمدت {(x.Kind == LoanKind.Advance ? "السلفة" : "القرض")} {x.No} بمبلغ {x.Amount:#,0.00} على {x.Instalments} قسط", "/my-hr");
        await SaveOnceAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(new { x.Id, status = "active" });
    }

    [HttpPost("loans/{id:guid}/reject")]
    public async Task<IActionResult> RejectLoan(Guid id, PayrollNote i)
    {
        var a = await actor.GetAsync(); HrAccess.Approve(a);
        var x = await db.EmployeeLoans.FirstOrDefaultAsync(l => l.Id == id) ?? throw new NotFoundException("السلفة");
        if (x.Status != LoanStatus.Pending) throw new DomainException($"السلفة {LoanStatusLabel(x.Status)} مسبقًا.");
        if (string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اذكر سبب الرفض.");
        x.Status = LoanStatus.Rejected; x.DecidedBy = a.UserId; x.DecidedAt = DateTimeOffset.UtcNow; x.DecisionNote = i.Note.Trim();
        audit.Write(a, "loan", x.Id, "رفض سلفة", $"{x.No} · {i.Note}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, status = "rejected" });
    }

    // ───────────── accounting events ─────────────

    [HttpGet("events")]
    public async Task<IActionResult> Events(string? status, string? sourceType)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var q = db.HrAccountingEvents.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(status)) q = q.Where(e => e.Status == status);
        if (!string.IsNullOrWhiteSpace(sourceType)) q = q.Where(e => e.SourceType == sourceType);
        return Ok(await q.OrderByDescending(e => e.CreatedAt).Take(500).ToListAsync());
    }
}
