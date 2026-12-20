using System.Text.Json;
using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Hr;

/// <summary>
/// Who may do what in «الموارد البشرية والرواتب» (docs/HR.md «الصلاحيات»):
///   Hr: View = read employee files, documents, leaves, attendance, training; Edit = change them and decide leaves.
///   Payroll: View = see salary amounts, runs and payslips; Edit = prepare (salary structures, runs, adjustments, loans, settlements).
///   PayrollApprove: View = mark a run reviewed; Edit = approve / lock / reopen runs, approve adjustments, loans and settlements.
///   PayrollPay: Edit = record payments (run, settlement) and download the bank file.
/// Salary amounts never leave the server for an account without Payroll: View.
/// </summary>
public static class HrAccess
{
    public static void View(Actor a) => a.Require(Section.Hr, PermissionLevel.View);
    public static void Edit(Actor a) => a.Require(Section.Hr, PermissionLevel.Edit);
    public static bool SeesPay(Actor a) => a.Can(Section.Payroll);
    public static void PayView(Actor a) => a.Require(Section.Payroll, PermissionLevel.View);
    public static void Prepare(Actor a) => a.Require(Section.Payroll, PermissionLevel.Edit);
    public static void Review(Actor a) { PayView(a); a.Require(Section.PayrollApprove, PermissionLevel.View); }
    public static void Approve(Actor a) { PayView(a); a.Require(Section.PayrollApprove, PermissionLevel.Edit); }
    public static void Pay(Actor a) { PayView(a); a.Require(Section.PayrollPay, PermissionLevel.Edit); }
}

public static class HrPolicyStore
{
    public const string Key = "hr.policy";
    private static readonly JsonSerializerOptions Opts = new(JsonSerializerDefaults.Web);

    public static async Task<HrPolicy> GetAsync(FuelUpDb db, CancellationToken ct = default)
    {
        var v = await db.Settings.Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync(ct);
        if (string.IsNullOrWhiteSpace(v)) return new HrPolicy();
        try { return JsonSerializer.Deserialize<HrPolicy>(v, Opts) ?? new HrPolicy(); } catch (JsonException) { return new HrPolicy(); }
    }

    public static async Task SaveAsync(FuelUpDb db, HrPolicy p, CancellationToken ct = default)
    {
        var s = await db.Settings.FirstOrDefaultAsync(x => x.Key == Key, ct);
        var json = JsonSerializer.Serialize(p, Opts);
        if (s is null) db.Settings.Add(new Setting { Key = Key, Value = json }); else s.Value = json;
    }

    public static void Validate(HrPolicy p)
    {
        foreach (var r in new[] { p.GosiEmployeeSaudi, p.GosiEmployerSaudi, p.GosiEmployeeNonSaudi, p.GosiEmployerNonSaudi, p.MaxDeductionShare })
            if (r < 0 || r > 1) throw new DomainException("النسب بين 0 و 1 (0.0975 = 9.75٪).");
        if (p.GosiMaxBase <= 0 || p.GosiMinBase < 0 || p.GosiMinBase > p.GosiMaxBase) throw new DomainException("حدود أجر الاشتراك في التأمينات غير صحيحة.");
        if (p.DaysPerMonth is < 28 or > 31 || p.HoursPerDay is < 1 or > 12) throw new DomainException("أيام الشهر بين 28 و31 وساعات اليوم بين 1 و12.");
        if (p.OvertimeMethod is not ("law" or "basic150")) throw new DomainException("طريقة العمل الإضافي: law أو basic150.");
        if (p.GratuityWage is not ("total" or "basicHousing")) throw new DomainException("أجر المكافأة: total أو basicHousing.");
        if (p.AnnualLeaveDays is < 21 or > 60 || p.AnnualLeaveSeniorDays < p.AnnualLeaveDays || p.SeniorAfterYears is < 1 or > 40)
            throw new DomainException("الإجازة السنوية لا تقل عن 21 يومًا، و30 يومًا بعد خمس سنوات (المادة 109).");
        if (!BankFiles.Formats.ContainsKey(p.BankFormat)) throw new DomainException($"صيغة ملف البنك: {string.Join(" أو ", BankFiles.Formats.Keys)}.");
        if (p.Holidays.Count > 60) throw new DomainException("العطل الرسمية 60 يومًا كحد أقصى.");
    }
}

/// <summary>Default leave types and shift for every company, once (marker), so a type an HR admin later disables stays disabled.</summary>
public static class HrSetup
{
    public const string Marker = "hr_setup_seeded";

    public static List<LeaveType> DefaultLeaveTypes() =>
    [
        new() { Code = "annual", Name = "إجازة سنوية", Paid = true, SortOrder = 1, Note = "21 يومًا في السنة، و30 يومًا بعد خمس سنوات خدمة (المادة 109)؛ تُستحق يومًا بيوم." },
        new() { Code = "sick", Name = "إجازة مرضية", Paid = true, Days = 120, NeedsDocument = true, SortOrder = 2, Note = "خلال السنة: 30 يومًا بأجر كامل، 60 بثلاثة أرباع الأجر، 30 بدون أجر (المادة 117)." },
        new() { Code = "unpaid", Name = "إجازة بدون راتب", Paid = false, SortOrder = 3, Note = "باتفاق الطرفين (المادة 116)؛ تُخصم من الراتب." },
        new() { Code = "hajj", Name = "إجازة حج", Paid = true, Days = 15, OncePerService = true, SortOrder = 4, Note = "مرة واحدة طوال الخدمة بعد سنتين متصلتين، من 10 إلى 15 يومًا (المادة 114)." },
        new() { Code = "marriage", Name = "إجازة زواج", Paid = true, Days = 5, PerOccurrence = true, SortOrder = 5, Note = "خمسة أيام بأجر كامل (المادة 113)." },
        new() { Code = "bereavement", Name = "إجازة وفاة", Paid = true, Days = 5, PerOccurrence = true, SortOrder = 6, Note = "خمسة أيام لوفاة الزوج أو أحد الأصول أو الفروع (المادة 113)." },
        new() { Code = "newborn", Name = "إجازة مولود", Paid = true, Days = 3, PerOccurrence = true, SortOrder = 7, Note = "ثلاثة أيام للأب (المادة 113)." },
        new() { Code = "exam", Name = "إجازة امتحان", Paid = true, NeedsDocument = true, SortOrder = 8, Note = "أيام الامتحان الفعلية لمرة واحدة عن كل سنة دراسية (المادة 115)." },
        new() { Code = "maternity", Name = "إجازة وضع", Paid = true, Days = 84, PerOccurrence = true, Gender = "F", SortOrder = 9, Note = "اثنا عشر أسبوعًا (المادة 151 بعد التعديل) — للمراجعة." },
    ];

    public static async Task SeedAsync(FuelUpDb db, TenantContext tenant)
    {
        foreach (var company in await db.Companies.IgnoreQueryFilters().Select(c => c.Id).ToListAsync())
        {
            tenant.Set(company);
            if (await db.Settings.AnyAsync(s => s.Key == Marker)) continue;
            var have = await db.LeaveTypes.Select(t => t.Code).ToListAsync();
            db.LeaveTypes.AddRange(DefaultLeaveTypes().Where(t => !have.Contains(t.Code)));
            if (!await db.WorkShifts.AnyAsync())
                db.WorkShifts.Add(new WorkShift { Name = "الدوام الإداري", Start = new(8, 0), End = new(17, 0), BreakMinutes = 60, GraceMinutes = 15, WorkDays = [0, 1, 2, 3, 4], IsDefault = true });
            db.Settings.Add(new Setting { Key = Marker, Value = DateTimeOffset.UtcNow.ToString("o") });
            await db.SaveChangesAsync();
        }
        tenant.Clear();
    }
}

public sealed record LeaveBalance(string Code, string Name, decimal? Entitlement, decimal Opening, decimal Accrued, decimal Adjusted, decimal Taken, decimal Pending, decimal? Balance, string? Note);

public class HrService(FuelUpDb db, AuditWriter audit)
{
    public static DateOnly Today() => Ksa.Day(DateTimeOffset.UtcNow);

    /// <summary>The signed-in user's own employee file: by account, or (driver accounts) by the linked driver.</summary>
    public async Task<HrEmployee?> SelfAsync(Actor a, CancellationToken ct = default) =>
        await db.HrEmployees.FirstOrDefaultAsync(e => e.UserId == a.UserId, ct)
        ?? (a.DriverId is { } d ? await db.HrEmployees.FirstOrDefaultAsync(e => e.DriverId == d, ct) : null);

    /// <summary>Who decides leaves: active administrators and accounts with Hr: Edit.</summary>
    public async Task<List<Guid>> HrEditorsAsync(CancellationToken ct = default)
    {
        var editors = await db.UserPermissions.Where(p => p.Section == Section.Hr && p.Level == PermissionLevel.Edit).Select(p => p.UserId).ToListAsync(ct);
        return await db.Users.Where(u => u.IsActive && (u.Role == Role.Admin || editors.Contains(u.Id))).Select(u => u.Id).ToListAsync(ct);
    }

    public void NotifyUsers(IEnumerable<Guid> users, string text, string link)
    {
        foreach (var u in users.Distinct()) db.Notifications.Add(new Notification { UserId = u, Text = text, Ref = link, At = DateTimeOffset.UtcNow });
    }

    /// <summary>The employee's own account (in-app notification), or the driver app's notifications for a driver without an account link.</summary>
    public void NotifyEmployee(HrEmployee e, string text, string link)
    {
        if (e.UserId is { } u) db.Notifications.Add(new Notification { UserId = u, Text = text, Ref = link, At = DateTimeOffset.UtcNow });
        else audit.Notify(e.DriverId, text, link);
    }

    public async Task<SalaryStructure?> SalaryAtAsync(Guid employeeId, DateOnly at, CancellationToken ct = default) =>
        await db.SalaryStructures.Where(s => s.EmployeeId == employeeId && s.EffectiveFrom <= at).OrderByDescending(s => s.EffectiveFrom).FirstOrDefaultAsync(ct);

    public async Task<IReadOnlyCollection<int>?> WorkDaysAsync(HrEmployee e, CancellationToken ct = default)
    {
        var s = e.ShiftId is { } sid ? await db.WorkShifts.FirstOrDefaultAsync(x => x.Id == sid, ct) : await db.WorkShifts.FirstOrDefaultAsync(x => x.IsDefault && x.IsActive, ct);
        return s?.WorkDays;
    }

    /// <summary>
    /// Balances of one employee at <paramref name="asOf"/>: annual leave (opening + accrued day by day − taken ± adjustments), sick leave used in the last
    /// 12 months against the 120-day tiers, and per-year / per-occurrence types with their limit.
    /// </summary>
    public async Task<List<LeaveBalance>> BalancesAsync(HrEmployee e, DateOnly asOf, HrPolicy p, CancellationToken ct = default)
    {
        var types = await db.LeaveTypes.Where(t => t.IsActive).OrderBy(t => t.SortOrder).ToListAsync(ct);
        var reqs = await db.LeaveRequests.Where(r => r.EmployeeId == e.Id && (r.Status == LeaveStatus.Approved || r.Status == LeaveStatus.Pending)).ToListAsync(ct);
        var adj = await db.LeaveAdjustments.Where(x => x.EmployeeId == e.Id).ToListAsync(ct);
        var list = new List<LeaveBalance>();
        foreach (var t in types)
        {
            var mine = reqs.Where(r => r.TypeCode == t.Code).ToList();
            if (t.Code == "annual")
            {
                var from = e.LeaveOpeningDate ?? e.HireDate;
                var accrued = HrRules.AccruedAnnual(e.HireDate, from, asOf, p);
                var taken = mine.Where(r => r.Status == LeaveStatus.Approved && r.From >= from).Sum(r => r.Days);
                var pending = mine.Where(r => r.Status == LeaveStatus.Pending).Sum(r => r.Days);
                var adjusted = adj.Where(x => x.TypeCode == "annual").Sum(x => x.Days);
                list.Add(new(t.Code, t.Name, HrRules.AnnualEntitlement(e.HireDate, asOf, p), e.LeaveOpening, accrued, adjusted, taken, pending,
                    HrRules.R(e.LeaveOpening + accrued + adjusted - taken), $"يُستحق {HrRules.AnnualEntitlement(e.HireDate, asOf, p)} يومًا في السنة"));
            }
            else if (t.Code == "sick")
            {
                var since = asOf.AddDays(-364);
                var used = mine.Where(r => r.Status == LeaveStatus.Approved).Sum(r => OverlapDays(r.From, r.To, since, asOf));
                var split = HrRules.SickSplit(0, (int)used);
                list.Add(new(t.Code, t.Name, t.Days, 0, 0, 0, used, mine.Where(r => r.Status == LeaveStatus.Pending).Sum(r => r.Days), t.Days is { } d ? d - used : null,
                    $"آخر 12 شهرًا: {split.Full} بأجر كامل، {split.ThreeQuarter} بثلاثة أرباع، {split.Unpaid} بدون أجر"));
            }
            else
            {
                var yearStart = new DateOnly(asOf.Year, 1, 1);
                var approved = mine.Where(r => r.Status == LeaveStatus.Approved).ToList();
                var taken = t.OncePerService ? approved.Sum(r => r.Days) : approved.Where(r => r.To >= yearStart).Sum(r => r.Days);
                var limit = t.PerOccurrence ? t.Days : t.Days;
                list.Add(new(t.Code, t.Name, limit, 0, 0, adj.Where(x => x.TypeCode == t.Code).Sum(x => x.Days), taken, mine.Where(r => r.Status == LeaveStatus.Pending).Sum(r => r.Days),
                    t.PerOccurrence || limit is null ? null : limit - taken,
                    t.OncePerService ? "مرة واحدة طوال الخدمة" : t.PerOccurrence ? $"حتى {t.Days} أيام لكل مناسبة" : t.Paid ? null : "بدون راتب"));
            }
        }
        return list;
    }

    public static decimal OverlapDays(DateOnly a0, DateOnly a1, DateOnly b0, DateOnly b1) => HrRules.Days(a0 > b0 ? a0 : b0, a1 < b1 ? a1 : b1);

    /// <summary>Rules of a new leave request (dates, overlap, gender, limits, annual balance). Returns the number of days.</summary>
    public async Task<decimal> ValidateLeaveAsync(HrEmployee e, LeaveType t, DateOnly from, DateOnly to, Guid? ignoreId, HrPolicy p, CancellationToken ct = default)
    {
        if (to < from) throw new DomainException("تاريخ نهاية الإجازة قبل بدايتها.");
        if (to.DayNumber - from.DayNumber > 365) throw new DomainException("الإجازة أطول من سنة.");
        if (e.Status == EmploymentStatus.Terminated) throw new DomainException("انتهت خدمة الموظف.");
        if (from < e.HireDate) throw new DomainException("الإجازة قبل تاريخ المباشرة.");
        if (!t.IsActive) throw new DomainException($"نوع الإجازة «{t.Name}» موقوف.");
        if (t.Gender is { } g && e.Gender is { } eg && g != eg) throw new DomainException($"«{t.Name}» لا تنطبق على هذا الموظف.");
        var overlap = await db.LeaveRequests.Where(r => r.EmployeeId == e.Id && r.Id != ignoreId && (r.Status == LeaveStatus.Pending || r.Status == LeaveStatus.Approved) && r.From <= to && r.To >= from)
            .Select(r => r.No).FirstOrDefaultAsync(ct);
        if (overlap != null) throw new DomainException($"تتداخل مع الإجازة {overlap}.");
        var days = HrRules.LeaveDays(from, to, p, await WorkDaysAsync(e, ct));
        if (days <= 0) throw new DomainException("لا أيام عمل في هذه الفترة.");
        if (t.PerOccurrence && t.Days is { } max && days > max) throw new DomainException($"«{t.Name}» حتى {max} أيام لكل مناسبة.");
        if (t.OncePerService && await db.LeaveRequests.AnyAsync(r => r.EmployeeId == e.Id && r.TypeCode == t.Code && r.Status == LeaveStatus.Approved && r.Id != ignoreId, ct))
            throw new DomainException($"«{t.Name}» مرة واحدة طوال الخدمة وقد استُخدمت.");
        if (t.OncePerService && t.Days is { } h && days > h) throw new DomainException($"«{t.Name}» حتى {h} يومًا.");
        if (t.Code == "annual")
        {
            var bal = (await BalancesAsync(e, to, p, ct)).First(b => b.Code == "annual");
            var pendingOthers = await db.LeaveRequests.Where(r => r.EmployeeId == e.Id && r.TypeCode == "annual" && r.Status == LeaveStatus.Pending && r.Id != ignoreId).SumAsync(r => r.Days, ct);
            if (days > (bal.Balance ?? 0) - pendingOthers)
                throw new DomainException($"الرصيد المتاح من الإجازة السنوية حتى {to:yyyy-MM-dd} هو {HrRules.R((bal.Balance ?? 0) - pendingOthers):0.##} يومًا والمطلوب {days:0.##}.");
        }
        return days;
    }

    /// <summary>Keeps the fleet's «إجازة سائق» in step with an approved leave of a driver (readiness refuses trips on those days).</summary>
    public async Task SyncDriverLeaveAsync(Actor a, HrEmployee e, LeaveRequest r, string typeName, CancellationToken ct = default)
    {
        if (e.DriverId is not { } d) return;
        if (r.Status == LeaveStatus.Approved && r.DriverLeaveId is null)
        {
            var same = await db.DriverLeaves.FirstOrDefaultAsync(x => x.DriverId == d && x.CancelledAt == null && x.From == r.From && x.To == r.To, ct);
            if (same != null && !await db.LeaveRequests.AnyAsync(x => x.DriverLeaveId == same.Id, ct)) { r.DriverLeaveId = same.Id; return; }
            var dl = new DriverLeave { DriverId = d, From = r.From, To = r.To, Kind = typeName, Note = $"من الموارد البشرية {r.No}", CreatedBy = a.UserId };
            db.DriverLeaves.Add(dl);
            r.DriverLeaveId = dl.Id;
        }
        else if (r.Status == LeaveStatus.Cancelled && r.DriverLeaveId is { } id && await db.DriverLeaves.FirstOrDefaultAsync(x => x.Id == id && x.CancelledAt == null, ct) is { } dl)
        {
            dl.CancelledAt = DateTimeOffset.UtcNow; dl.CancelledBy = a.UserId; dl.CancelReason = $"أُلغيت الإجازة {r.No} في الموارد البشرية";
        }
    }

    /// <summary>The leave type a fleet driver leave maps to (by its kind text).</summary>
    public static string MapDriverLeaveKind(string kind) =>
        kind.Contains("مرض") ? "sick" : kind.Contains("بدون") ? "unpaid" : kind.Contains("حج") ? "hajj" : kind.Contains("زواج") ? "marriage" : kind.Contains("وفاة") ? "bereavement" : "annual";

    /// <summary>Recomputes status, late, worked and overtime minutes of a day from its times and the employee's shift (company time zone).</summary>
    public async Task ApplyDayAsync(HrAttendance x, HrEmployee e, CancellationToken ct = default)
    {
        if (x.Source == "absence" && x.InAt is null) { x.Status = HrDayStatus.Absent; x.WorkedMinutes = x.LateMinutes = x.OvertimeMinutes = 0; return; }
        var shift = e.ShiftId is { } sid ? await db.WorkShifts.FirstOrDefaultAsync(s => s.Id == sid, ct) : await db.WorkShifts.FirstOrDefaultAsync(s => s.IsDefault && s.IsActive, ct);
        var p = await HrPolicyStore.GetAsync(db, ct);
        var work = shift is null || shift.WorkDays.Contains((int)x.Day.DayOfWeek);
        if (p.Holidays.Any(h => h.Date == x.Day)) work = false;
        var (st, worked, late, ot) = HrRules.Day(x.InAt is { } i ? Ksa.Of(i) : null, x.OutAt is { } o ? Ksa.Of(o) : null, shift, work);
        x.Status = st; x.WorkedMinutes = worked; x.LateMinutes = late; x.OvertimeMinutes = ot;
        if (ot == 0) x.OvertimeApproved = false;
    }

    public async Task<LeaveRequest> NewLeaveAsync(Actor a, HrEmployee e, LeaveType t, DateOnly from, DateOnly to, string? reason, string source)
    {
        var p = await HrPolicyStore.GetAsync(db);
        var days = await ValidateLeaveAsync(e, t, from, to, null, p);
        var r = new LeaveRequest { No = await DocNumbers.NextAsync(db, "LV"), EmployeeId = e.Id, TypeId = t.Id, TypeCode = t.Code, From = from, To = to, Days = days, Reason = reason?.Trim(), Source = source, RequestedBy = a.UserId };
        db.LeaveRequests.Add(r);
        audit.Write(a, "hrLeave", r.Id, "طلب إجازة", $"{r.No} · {e.Name} · {t.Name} · {from:yyyy-MM-dd} → {to:yyyy-MM-dd} ({days:0.#} يوم)");
        return r;
    }

    /// <summary>Who is told about a new request: the direct manager's account, and HR editors.</summary>
    public async Task<List<Guid>> DeciderUsersAsync(HrEmployee e)
    {
        var list = await HrEditorsAsync();
        if (e.ManagerId is { } m && await db.HrEmployees.Where(x => x.Id == m).Select(x => x.UserId).FirstOrDefaultAsync() is { } mu) list.Add(mu);
        return list;
    }

}
