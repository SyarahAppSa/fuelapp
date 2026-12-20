using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Hr;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static FuelUp.Api.OfficialPdf;

namespace FuelUp.Api.Controllers;

// «نهاية الخدمة» (docs/HR.md): gratuity by reason (resignation vs. termination, Saudi Labour Law arts. 77, 80–81, 84–85, 87), the final
// settlement (gratuity + leave encashment + other additions − open advances / loans − other deductions), approval (maker-checker) that ends
// the service and raises the accounting event, payment, and the settlement PDF. Also: salary and experience certificates, training records
// and performance evaluations.

public record HrEosInput(Guid EmployeeId, [Required, StringLength(30)] string Reason, DateOnly LastDay, [Range(0, 1_000_000)] decimal OtherAdditions,
    [Range(0, 1_000_000)] decimal OtherDeductions, [StringLength(500)] string? Note);
public record HrEosPay(DateOnly Date, [StringLength(80)] string? Reference);
public record HrTrainingInput(Guid EmployeeId, [Required, StringLength(150, MinimumLength = 2)] string Title, [StringLength(120)] string? Provider, DateOnly From, DateOnly? To,
    [Range(0, 10_000)] decimal? Hours, [Range(0, 1_000_000)] decimal? Cost, [StringLength(120)] string? Result, [StringLength(60)] string? CertificateNo, DateOnly? Expiry, [StringLength(500)] string? Note);
public record HrEvalScoreInput([Required, StringLength(80)] string Criterion, [Range(1, 5)] int Score);
public record HrEvaluationInput(Guid EmployeeId, [Required, StringLength(40)] string Period, DateOnly Date, List<HrEvalScoreInput> Scores, [StringLength(1000)] string? Comment);

[ApiController, Route("api/hr"), Module(Modules.Hr)]
public class HrEosController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, HrService hr, IPayrollPosting posting) : ControllerBase
{
    public static readonly Dictionary<string, EosReason> Reasons = Enum.GetValues<EosReason>().ToDictionary(r => char.ToLowerInvariant(r.ToString()[0]) + r.ToString()[1..]);

    private static string Key(EosReason r) => char.ToLowerInvariant(r.ToString()[0]) + r.ToString()[1..];
    private static string StatusLabel(EosStatus s) => s switch { EosStatus.Draft => "مسودة", EosStatus.Approved => "معتمدة", _ => "مصروفة" };

    [HttpGet("eos")]
    public async Task<IActionResult> List(string? status)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var q = db.EosSettlements.AsNoTracking();
        if (Enum.TryParse<EosStatus>(status, true, out var st)) q = q.Where(x => x.Status == st);
        var list = await q.OrderByDescending(x => x.CreatedAt).Take(500).ToListAsync();
        var ids = list.Select(x => x.EmployeeId).ToList();
        var emps = await db.HrEmployees.Where(e => ids.Contains(e.Id)).ToDictionaryAsync(e => e.Id, e => new { e.EmpNo, e.Name });
        return Ok(new
        {
            reasons = Enum.GetValues<EosReason>().Select(r => new { key = Key(r), label = HrRules.ReasonLabel(r) }),
            rows = list.Select(x => new
            {
                x.Id, x.No, x.EmployeeId, empNo = emps.GetValueOrDefault(x.EmployeeId)?.EmpNo, employee = emps.GetValueOrDefault(x.EmployeeId)?.Name, reason = Key(x.Reason), reasonLabel = HrRules.ReasonLabel(x.Reason),
                x.LastDay, x.ServiceYears, x.Gratuity, x.LeaveAmount, x.LoanBalance, x.Net, status = x.Status.ToString().ToLowerInvariant(), statusLabel = StatusLabel(x.Status), x.CreatedAt, x.ApprovedAt, x.PaidAt,
            }),
        });
    }

    /// <summary>The settlement as it would be on that last day for that reason, without saving anything.</summary>
    [HttpGet("eos/preview")]
    public async Task<IActionResult> Preview(Guid employeeId, string reason, DateOnly lastDay)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == employeeId) ?? throw new NotFoundException("الموظف");
        var s = new EosSettlement();
        await ComputeAsync(s, e, ParseReason(reason), lastDay, 0, 0);
        return Ok(View(s, e));
    }

    private static EosReason ParseReason(string r) => Reasons.TryGetValue(r, out var v) ? v : throw new DomainException("سبب انتهاء الخدمة غير معروف.");

    private async Task ComputeAsync(EosSettlement s, HrEmployee e, EosReason reason, DateOnly lastDay, decimal add, decimal ded)
    {
        if (lastDay < e.HireDate) throw new DomainException("آخر يوم عمل قبل تاريخ المباشرة.");
        if (lastDay > HrService.Today().AddDays(90)) throw new DomainException("آخر يوم عمل بعيد جدًا؛ أدخله عند اقتراب موعده.");
        var p = await HrPolicyStore.GetAsync(db);
        var sal = await hr.SalaryAtAsync(e.Id, lastDay) ?? throw new DomainException("لا يوجد هيكل راتب ساري للموظف في آخر يوم عمل.");
        var wage = p.GratuityWage == "basicHousing" ? sal.Basic + sal.Housing : sal.Fixed;
        var g = HrRules.Gratuity(e.HireDate, lastDay, wage, reason);
        var annual = (await hr.BalancesAsync(e, lastDay, p)).FirstOrDefault(b => b.Code == "annual");
        var leaveDays = Math.Max(0, annual?.Balance ?? 0);
        var loanIds = await db.EmployeeLoans.Where(l => l.EmployeeId == e.Id && l.Status == LoanStatus.Active).Select(l => l.Id).ToListAsync();
        var loanBalance = await db.LoanInstalments.Where(i => loanIds.Contains(i.LoanId) && i.Status == InstalmentStatus.Due).SumAsync(i => i.Amount - i.Deducted);
        s.EmployeeId = e.Id; s.Reason = reason; s.HireDate = e.HireDate; s.LastDay = lastDay; s.ServiceDays = HrRules.Days(e.HireDate, lastDay);
        s.ServiceYears = Math.Round(g.Years, 4); s.MonthlyWage = wage; s.GratuityFull = g.Full; s.Factor = g.Factor; s.Gratuity = g.Amount;
        s.LeaveDays = leaveDays; s.LeaveAmount = HrRules.R(leaveDays * wage / p.DaysPerMonth); s.LoanBalance = HrRules.R(loanBalance);
        s.OtherAdditions = HrRules.R(add); s.OtherDeductions = HrRules.R(ded);
        s.Net = HrRules.R(s.Gratuity + s.LeaveAmount + s.OtherAdditions - s.LoanBalance - s.OtherDeductions);
    }

    private static object View(EosSettlement s, HrEmployee e) => new
    {
        s.Id, s.No, employee = new { e.Id, e.EmpNo, e.Name, e.HireDate, status = e.Status.ToString().ToLowerInvariant() }, reason = Key(s.Reason), reasonLabel = HrRules.ReasonLabel(s.Reason),
        s.HireDate, s.LastDay, s.ServiceDays, s.ServiceYears, s.MonthlyWage, s.GratuityFull, s.Factor, s.Gratuity, s.LeaveDays, s.LeaveAmount, s.LoanBalance, s.OtherAdditions, s.OtherDeductions, s.Net,
        status = s.Status.ToString().ToLowerInvariant(), statusLabel = StatusLabel(s.Status), s.Note, s.CreatedAt, s.CreatedBy, s.ApprovedAt, s.ApprovedBy, s.PaidAt, s.PaymentRef,
        explanation = s.Reason == EosReason.Article80 ? "فصل وفق المادة 80: لا مكافأة."
            : s.Reason == EosReason.Resignation ? "استقالة (المادة 85): لا شيء قبل سنتين، ثلث المكافأة من 2 إلى 5 سنوات، ثلثاها من 5 إلى 10، كاملة بعد 10."
            : "انتهاء العقد أو إنهاء صاحب العمل أو ما في حكمه (المادتان 84 و87): المكافأة كاملة.",
    };

    [HttpPost("eos")]
    public async Task<IActionResult> Create(HrEosInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Prepare(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == i.EmployeeId) ?? throw new NotFoundException("الموظف");
        if (e.Status == EmploymentStatus.Terminated) throw new DomainException("خدمة الموظف منتهية ولها مخالصة معتمدة.");
        if (await db.EosSettlements.AnyAsync(x => x.EmployeeId == e.Id && x.Status != EosStatus.Draft)) throw new DomainException("للموظف مخالصة معتمدة.");
        var s = await db.EosSettlements.FirstOrDefaultAsync(x => x.EmployeeId == e.Id && x.Status == EosStatus.Draft);
        var isNew = s is null;
        s ??= new EosSettlement { No = await DocNumbers.NextAsync(db, "EOS"), CreatedBy = a.UserId };
        await ComputeAsync(s, e, ParseReason(i.Reason), i.LastDay, i.OtherAdditions, i.OtherDeductions);
        s.Note = i.Note?.Trim(); s.CreatedBy = a.UserId;
        if (isNew) db.EosSettlements.Add(s);
        audit.Write(a, "eos", s.Id, isNew ? "إعداد مخالصة نهاية خدمة" : "تحديث مخالصة نهاية خدمة", $"{s.No} · {e.Name} · {HrRules.ReasonLabel(s.Reason)} · الصافي {s.Net:#,0.00}");
        await db.SaveChangesAsync();
        return Ok(View(s, e));
    }

    [HttpGet("eos/{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var s = await db.EosSettlements.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المخالصة");
        var e = await db.HrEmployees.AsNoTracking().FirstAsync(x => x.Id == s.EmployeeId);
        return Ok(View(s, e));
    }

    [HttpPost("eos/{id:guid}/approve")]
    public async Task<IActionResult> Approve(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.Approve(a);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM hr_eos WHERE id = {id} FOR UPDATE");
        var s = await db.EosSettlements.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المخالصة");
        await db.Entry(s).ReloadAsync();
        var e = await db.HrEmployees.FirstAsync(x => x.Id == s.EmployeeId);
        if (s.Status == EosStatus.Approved && s.ApprovedBy == a.UserId) return Ok(View(s, e));
        if (s.Status != EosStatus.Draft) throw new DomainException($"المخالصة {StatusLabel(s.Status)}.");
        if (s.CreatedBy == a.UserId) throw new DomainException("الفصل بين المهام: من أعدّ المخالصة لا يعتمدها.");
        // figures are re-taken at approval so a stale draft is never approved
        await ComputeAsync(s, e, s.Reason, s.LastDay, s.OtherAdditions, s.OtherDeductions);
        if (s.Net < 0) throw new DomainException($"الصافي سالب ({s.Net:#,0.00}): على الموظف مبالغ تفوق مستحقاته؛ عالجها قبل الاعتماد.");
        s.Status = EosStatus.Approved; s.ApprovedBy = a.UserId; s.ApprovedAt = DateTimeOffset.UtcNow;
        e.Status = EmploymentStatus.Terminated; e.LastDay = s.LastDay;
        // the open advances are recovered through the settlement: close their instalments
        var loans = await db.EmployeeLoans.Where(l => l.EmployeeId == e.Id && l.Status == LoanStatus.Active).ToListAsync();
        var loanIds = loans.Select(l => l.Id).ToList();
        foreach (var x in await db.LoanInstalments.Where(x => loanIds.Contains(x.LoanId) && x.Status == InstalmentStatus.Due).ToListAsync()) { x.Deducted = x.Amount; x.Status = InstalmentStatus.Deducted; }
        foreach (var l in loans) l.Status = LoanStatus.Settled;
        foreach (var r in await db.LeaveRequests.Where(r => r.EmployeeId == e.Id && r.Status == LeaveStatus.Pending && r.From > s.LastDay).ToListAsync())
        { r.Status = LeaveStatus.Cancelled; r.DecidedAt = DateTimeOffset.UtcNow; r.DecidedBy = a.UserId; r.DecisionNote = "انتهاء الخدمة"; }
        await posting.PostAsync(a, HrEvents.EosApproved(s, e.Name, s.LastDay));
        audit.Write(a, "eos", s.Id, "اعتماد مخالصة نهاية خدمة", $"{s.No} · {e.Name} · الصافي {s.Net:#,0.00}");
        audit.Write(a, "hrEmployee", e.Id, "انتهاء الخدمة", $"{HrRules.ReasonLabel(s.Reason)} · آخر يوم {s.LastDay:yyyy-MM-dd}");
        await SaveOnceAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(View(s, e));
    }

    [HttpPost("eos/{id:guid}/pay")]
    public async Task<IActionResult> Pay(Guid id, HrEosPay i)
    {
        var a = await actor.GetAsync(); HrAccess.Pay(a);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM hr_eos WHERE id = {id} FOR UPDATE");
        var s = await db.EosSettlements.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المخالصة");
        await db.Entry(s).ReloadAsync();
        var e = await db.HrEmployees.FirstAsync(x => x.Id == s.EmployeeId);
        if (s.Status == EosStatus.Paid) return Ok(View(s, e));
        if (s.Status != EosStatus.Approved) throw new DomainException("تُصرف المخالصة بعد اعتمادها.");
        s.Status = EosStatus.Paid; s.PaidBy = a.UserId; s.PaidAt = DateTimeOffset.UtcNow; s.PaymentRef = i.Reference?.Trim();
        if (s.Net > 0) await posting.PostAsync(a, HrEvents.EosPaid(s, e.Name, i.Date));
        audit.Write(a, "eos", s.Id, "صرف مخالصة نهاية خدمة", $"{s.No} · {s.Net:#,0.00} · {i.Date:yyyy-MM-dd}{(s.PaymentRef is { } r ? " · " + r : "")}");
        await SaveOnceAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(View(s, e));
    }

    private async Task SaveOnceAsync()
    {
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (HrEventOutbox.IsDuplicate(e)) { throw new DomainException("تم تسجيل هذه العملية للتو من طلب آخر؛ حدّث الصفحة."); }
    }

    [HttpGet("eos/{id:guid}/pdf")]
    public async Task<IActionResult> Pdf(Guid id)
    {
        var a = await actor.GetAsync(); HrAccess.PayView(a);
        var s = await db.EosSettlements.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المخالصة");
        var e = await db.HrEmployees.AsNoTracking().FirstAsync(x => x.Id == s.EmployeeId);
        var co = await CompanyProfile.LoadAsync(db);
        var bytes = Render(HrPdf.Settlement(s, e, co.Currency), co);
        audit.Write(a, "eos", s.Id, "طباعة مخالصة", s.No);
        await db.SaveChangesAsync();
        Response.Headers.CacheControl = "no-store";
        return File(bytes, "application/pdf", $"eos-{s.No}.pdf");
    }

    // ───────────── certificates ─────────────

    /// <summary>
    /// «شهادة راتب» (needs Payroll: View — it states the salary) or «شهادة خبرة» (Hr: View; for a former employee it states the service period).
    /// Numbered HRL-yyMM-nnnn and audited.
    /// </summary>
    [HttpGet("employees/{id:guid}/letters/{kind}")]
    public async Task<IActionResult> Letter(Guid id, string kind, string? to)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        if (kind == "salary") HrAccess.PayView(a); else if (kind != "experience") throw new DomainException("نوع الشهادة: salary أو experience.");
        var e = await db.HrEmployees.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الموظف");
        var co = await CompanyProfile.LoadAsync(db);
        var title = e.JobTitle ?? (e.PositionId is { } pid ? await db.JobPositions.Where(p => p.Id == pid).Select(p => p.Title).FirstOrDefaultAsync() : null) ?? "موظف";
        var idText = e.IdNumber is { } n ? $"، {(e.IsSaudi ? "هوية وطنية" : "إقامة")} رقم {n}" : "";
        var paras = new List<string>();
        string docTitle;
        if (kind == "salary")
        {
            if (e.Status == EmploymentStatus.Terminated) throw new DomainException("شهادة الراتب للموظف على رأس العمل فقط؛ استخدم شهادة الخبرة.");
            var sal = await hr.SalaryAtAsync(e.Id, HrService.Today()) ?? throw new DomainException("لا يوجد هيكل راتب ساري للموظف.");
            docTitle = "شهادة راتب";
            paras.Add($"تشهد {co.Name} بأن السيد/السيدة {e.Name}{idText}، {(e.IsSaudi ? "سعودي الجنسية" : $"الجنسية: {e.Nationality ?? "—"}")}، يعمل لديها بوظيفة «{title}» منذ {e.HireDate:yyyy-MM-dd}، ولا يزال على رأس العمل حتى تاريخه.");
            var allowances = sal.Fixed - sal.Basic;
            paras.Add($"ويتقاضى راتبًا شهريًا إجماليًا قدره {sal.Fixed:#,0.00} {co.Currency}، منها راتب أساسي {sal.Basic:#,0.00}، وبدل سكن {sal.Housing:#,0.00}، وبدل نقل {sal.Transport:#,0.00}{(allowances - sal.Housing - sal.Transport > 0 ? $"، وبدلات أخرى {allowances - sal.Housing - sal.Transport:#,0.00}" : "")}.");
        }
        else
        {
            docTitle = "شهادة خبرة";
            var end = e.Status == EmploymentStatus.Terminated && e.LastDay is { } ld ? ld : (DateOnly?)null;
            paras.Add(end is { } d
                ? $"تشهد {co.Name} بأن السيد/السيدة {e.Name}{idText} عمل لديها بوظيفة «{title}» خلال الفترة من {e.HireDate:yyyy-MM-dd} إلى {d:yyyy-MM-dd}."
                : $"تشهد {co.Name} بأن السيد/السيدة {e.Name}{idText} يعمل لديها بوظيفة «{title}» منذ {e.HireDate:yyyy-MM-dd} ولا يزال على رأس العمل حتى تاريخه.");
            paras.Add("وقد كان خلال فترة عمله حسن السيرة والسلوك، ولم يُعرف عنه ما يخل بالأمانة.");
        }
        paras.Add($"وقد أُعطيت له هذه الشهادة بناءً على طلبه{(string.IsNullOrWhiteSpace(to) ? "" : $" لتقديمها إلى {to.Trim()}")} دون أدنى مسؤولية على الشركة تجاه الغير.");
        var no = await DocNumbers.NextAsync(db, "HRL");
        var bytes = HrPdf.Letter(co, docTitle, no, paras, "إدارة الموارد البشرية");
        audit.Write(a, "hrEmployee", e.Id, $"إصدار {docTitle}", $"{no} · {e.Name}");
        await db.SaveChangesAsync();
        Response.Headers.CacheControl = "no-store";
        return File(bytes, "application/pdf", $"{(kind == "salary" ? "salary-certificate" : "experience-certificate")}-{e.EmpNo}.pdf");
    }

    // ───────────── training ─────────────

    [HttpGet("training")]
    public async Task<IActionResult> Training(Guid? employeeId)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var q = db.TrainingRecords.AsNoTracking();
        if (employeeId is { } e) q = q.Where(x => x.EmployeeId == e);
        var list = await q.OrderByDescending(x => x.From).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var ids = list.Select(x => x.EmployeeId).Distinct().ToList();
        var emps = await db.HrEmployees.Where(e => ids.Contains(e.Id)).ToDictionaryAsync(e => e.Id, e => $"{e.EmpNo} — {e.Name}");
        var today = HrService.Today();
        var pay = HrAccess.SeesPay(a);
        return Ok(list.Select(x => new
        {
            x.Id, x.EmployeeId, employee = emps.GetValueOrDefault(x.EmployeeId), x.Title, x.Provider, x.From, x.To, x.Hours, cost = pay ? x.Cost : null, x.Result, x.CertificateNo, x.Expiry,
            expired = x.Expiry is { } ex && ex < today, x.Note,
        }));
    }

    [HttpPost("training")] public Task<IActionResult> AddTraining(HrTrainingInput i) => SaveTraining(null, i);
    [HttpPut("training/{id:guid}")] public Task<IActionResult> EditTraining(Guid id, HrTrainingInput i) => SaveTraining(id, i);

    private async Task<IActionResult> SaveTraining(Guid? id, HrTrainingInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == i.EmployeeId) ?? throw new NotFoundException("الموظف");
        if (i.To is { } t && t < i.From) throw new DomainException("نهاية الدورة قبل بدايتها.");
        var x = id is { } k ? await db.TrainingRecords.FirstOrDefaultAsync(r => r.Id == k) ?? throw new NotFoundException("السجل") : new TrainingRecord { CreatedBy = a.UserId };
        var keepCost = id != null && !HrAccess.SeesPay(a);
        x.EmployeeId = e.Id; x.Title = i.Title.Trim(); x.Provider = i.Provider?.Trim(); x.From = i.From; x.To = i.To; x.Hours = i.Hours;
        if (!keepCost) x.Cost = HrAccess.SeesPay(a) ? i.Cost : null;
        x.Result = i.Result?.Trim(); x.CertificateNo = i.CertificateNo?.Trim(); x.Expiry = i.Expiry; x.Note = i.Note?.Trim();
        if (id is null) db.TrainingRecords.Add(x);
        audit.Write(a, "hrEmployee", e.Id, id is null ? "إضافة دورة تدريبية" : "تعديل دورة تدريبية", $"{x.Title} · {x.From:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id });
    }

    // ───────────── evaluations ─────────────

    public static readonly string[] DefaultCriteria = ["جودة العمل", "الالتزام بالمواعيد", "السلامة والأنظمة", "التعاون والعمل الجماعي", "المبادرة"];

    [HttpGet("evaluations")]
    public async Task<IActionResult> Evaluations(Guid? employeeId)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var q = db.Evaluations.AsNoTracking();
        if (employeeId is { } e) q = q.Where(x => x.EmployeeId == e);
        var list = await q.OrderByDescending(x => x.Date).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var ids = list.Select(x => x.EmployeeId).Distinct().ToList();
        var emps = await db.HrEmployees.Where(e => ids.Contains(e.Id)).ToDictionaryAsync(e => e.Id, e => $"{e.EmpNo} — {e.Name}");
        var reviewers = list.Select(x => x.ReviewerId).Distinct().ToList();
        var names = await db.Users.Where(u => reviewers.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        return Ok(new
        {
            criteria = DefaultCriteria,
            rows = list.Select(x => new { x.Id, x.EmployeeId, employee = emps.GetValueOrDefault(x.EmployeeId), x.Period, x.Date, x.Scores, x.Overall, rating = Rating(x.Overall), x.Comment, reviewer = names.GetValueOrDefault(x.ReviewerId) }),
        });
    }

    public static string Rating(decimal v) => v >= 4.5m ? "ممتاز" : v >= 3.5m ? "جيد جدًا" : v >= 2.5m ? "جيد" : v >= 1.5m ? "مقبول" : "ضعيف";

    [HttpPost("evaluations")]
    public async Task<IActionResult> AddEvaluation(HrEvaluationInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == i.EmployeeId) ?? throw new NotFoundException("الموظف");
        if (e.UserId == a.UserId) throw new DomainException("لا يقيّم الموظف نفسه.");
        if (i.Scores is not { Count: > 0 and <= 15 }) throw new DomainException("أدخل درجات معايير التقييم (1 إلى 5).");
        if (i.Scores.Any(s => s.Score is < 1 or > 5 || string.IsNullOrWhiteSpace(s.Criterion))) throw new DomainException("كل درجة بين 1 و5.");
        if (await db.Evaluations.AnyAsync(x => x.EmployeeId == e.Id && x.Period == i.Period.Trim())) throw new DomainException($"للموظف تقييم للفترة «{i.Period.Trim()}».");
        var x = new Evaluation
        {
            EmployeeId = e.Id, Period = i.Period.Trim(), Date = i.Date, Scores = i.Scores.Select(s => new EvalScore(s.Criterion.Trim(), s.Score)).ToList(),
            Overall = Math.Round((decimal)i.Scores.Average(s => s.Score), 2), Comment = i.Comment?.Trim(), ReviewerId = a.UserId,
        };
        db.Evaluations.Add(x);
        audit.Write(a, "hrEmployee", e.Id, "تقييم أداء", $"{x.Period} · {x.Overall:0.##} ({Rating(x.Overall)})");
        hr.NotifyEmployee(e, $"تم تسجيل تقييم أدائك للفترة {x.Period}: {Rating(x.Overall)}", "/my-hr");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.Overall, rating = Rating(x.Overall) });
    }
}
