using System.ComponentModel.DataAnnotations;
using System.Globalization;
using FuelUp.Api.Hr;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «الحضور والانصراف» (docs/HR.md): work shifts, one row per employee-day entered by hand, imported from a CSV of a time clock, built from the
// driver's trip activity (first and last trip timestamp of the day) or from the app check-in (AttendanceRecord), and the absences of a period.
// Each row is recomputed against the employee's shift: lateness beyond the grace, overtime beyond the planned day (15 minutes minimum),
// overtime counts in payroll only once approved. Rows entered by hand are never overwritten by an import or a sync.

public record HrShiftInput([Required, StringLength(60, MinimumLength = 2)] string Name, [Required, StringLength(8)] string Start, [Required, StringLength(8)] string End, [Range(0, 240)] int BreakMinutes,
    [Range(0, 120)] int GraceMinutes, List<int>? WorkDays, bool IsDefault, bool IsActive = true);
public record HrAttendanceInput(Guid EmployeeId, DateOnly Day, [StringLength(8)] string? In, [StringLength(8)] string? Out, bool Absent, [StringLength(300)] string? Note);
public record HrOvertimeDecision(bool Approved, [StringLength(300)] string? Note);
public record HrAttendanceImport([Required, StringLength(500_000)] string Csv);
public record HrAttendanceRange(DateOnly From, DateOnly To, Guid? EmployeeId);

[ApiController, Route("api/hr"), Module(Modules.Hr)]
public class HrAttendanceController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, HrService hr) : ControllerBase
{
    private const int MaxRangeDays = 62;

    [HttpGet("shifts")]
    public async Task<IActionResult> Shifts()
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var counts = await db.HrEmployees.Where(e => e.ShiftId != null).GroupBy(e => e.ShiftId).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key!.Value, x => x.N);
        var list = await db.WorkShifts.OrderByDescending(s => s.IsDefault).ThenBy(s => s.Name).ToListAsync();
        return Ok(list.Select(s => new { s.Id, s.Name, start = s.Start.ToString("HH:mm"), end = s.End.ToString("HH:mm"), s.BreakMinutes, s.GraceMinutes, s.WorkDays, s.IsDefault, s.IsActive, s.PlannedMinutes, employees = counts.GetValueOrDefault(s.Id) }));
    }

    [HttpPost("shifts")]
    public async Task<IActionResult> AddShift(HrShiftInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var s = new WorkShift();
        await ApplyShiftAsync(s, i);
        db.WorkShifts.Add(s);
        audit.Write(a, "hrShift", s.Id, "إضافة دوام", $"{s.Name} {s.Start:HH\\:mm}–{s.End:HH\\:mm}");
        await db.SaveChangesAsync();
        return Ok(new { s.Id });
    }

    [HttpPut("shifts/{id:guid}")]
    public async Task<IActionResult> EditShift(Guid id, HrShiftInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var s = await db.WorkShifts.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الدوام");
        if (s.IsDefault && !i.IsDefault) throw new DomainException("يجب أن يبقى دوام افتراضي واحد: اجعل دوامًا آخر افتراضيًا بدلًا منه.");
        await ApplyShiftAsync(s, i);
        audit.Write(a, "hrShift", s.Id, "تعديل دوام", $"{s.Name} {s.Start:HH\\:mm}–{s.End:HH\\:mm}");
        await db.SaveChangesAsync();
        return Ok(new { s.Id });
    }

    private async Task ApplyShiftAsync(WorkShift s, HrShiftInput i)
    {
        var days = (i.WorkDays ?? []).Distinct().OrderBy(d => d).ToList();
        var start = Time(i.Start) ?? throw new DomainException("بداية الدوام غير صالحة (HH:mm).");
        var end = Time(i.End) ?? throw new DomainException("نهاية الدوام غير صالحة (HH:mm).");
        if (days.Count == 0 || days.Any(d => d is < 0 or > 6)) throw new DomainException("اختر أيام العمل (الأحد إلى السبت).");
        if (end <= start) throw new DomainException("نهاية الدوام يجب أن تكون بعد بدايته (الدوام الليلي العابر لمنتصف الليل غير مدعوم بعد).");
        if ((int)(end - start).TotalMinutes <= i.BreakMinutes) throw new DomainException("الاستراحة أطول من الدوام.");
        if (!i.IsActive && i.IsDefault) throw new DomainException("الدوام الافتراضي لا يُوقف.");
        s.Name = i.Name.Trim(); s.Start = start; s.End = end; s.BreakMinutes = i.BreakMinutes; s.GraceMinutes = i.GraceMinutes; s.WorkDays = days; s.IsActive = i.IsActive;
        if (i.IsDefault && !s.IsDefault)
        {
            foreach (var o in await db.WorkShifts.Where(x => x.IsDefault && x.Id != s.Id).ToListAsync()) o.IsDefault = false;
            s.IsDefault = true;
        }
    }

    [HttpGet("attendance")]
    public async Task<IActionResult> List(DateOnly? from, DateOnly? to, Guid? employeeId, Guid? departmentId, string? status)
    {
        var a = await actor.GetAsync(); HrAccess.View(a);
        var t = to ?? HrService.Today(); var f = from ?? t.AddDays(-6);
        CheckRange(f, t);
        var emps = await db.HrEmployees.AsNoTracking().Where(e => (employeeId == null || e.Id == employeeId) && (departmentId == null || e.DepartmentId == departmentId))
            .Select(e => new { e.Id, e.EmpNo, e.Name, e.DepartmentId, e.DriverId }).ToDictionaryAsync(e => e.Id);
        var ids = emps.Keys.ToList();
        var q = db.HrAttendance.AsNoTracking().Where(x => ids.Contains(x.EmployeeId) && x.Day >= f && x.Day <= t);
        if (Enum.TryParse<HrDayStatus>(status, true, out var st)) q = q.Where(x => x.Status == st);
        var rows = await q.OrderByDescending(x => x.Day).ThenBy(x => x.EmployeeId).Take(5000).ToListAsync();
        var summary = rows.GroupBy(x => x.Status).ToDictionary(g => g.Key.ToString().ToLowerInvariant(), g => g.Count());
        return Ok(new
        {
            from = f, to = t, summary,
            pendingOvertime = rows.Count(x => x.OvertimeMinutes > 0 && !x.OvertimeApproved),
            rows = rows.Select(x => new
            {
                x.Id, x.EmployeeId, empNo = emps[x.EmployeeId].EmpNo, employee = emps[x.EmployeeId].Name, isDriver = emps[x.EmployeeId].DriverId != null,
                x.Day, inAt = x.InAt is { } i ? Ksa.Of(i).ToString("HH:mm") : null, outAt = x.OutAt is { } o ? Ksa.Of(o).ToString("HH:mm") : null,
                status = x.Status.ToString().ToLowerInvariant(), statusLabel = DayLabel(x.Status), x.WorkedMinutes, x.LateMinutes, x.OvertimeMinutes, x.OvertimeApproved, x.Source, x.Note,
            }),
        });
    }

    public static string DayLabel(HrDayStatus s) => s switch
    {
        HrDayStatus.Present => "حاضر", HrDayStatus.Late => "متأخر", HrDayStatus.Absent => "غائب", HrDayStatus.Leave => "إجازة", _ => "راحة",
    };

    [HttpPost("attendance")]
    public async Task<IActionResult> Save(HrAttendanceInput i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var e = await db.HrEmployees.FirstOrDefaultAsync(x => x.Id == i.EmployeeId) ?? throw new NotFoundException("الموظف");
        if (i.Day > HrService.Today()) throw new DomainException("لا يُسجّل حضور ليوم لم يأتِ بعد.");
        if (i.Day < e.HireDate || (e.LastDay is { } ld && i.Day > ld)) throw new DomainException("اليوم خارج فترة خدمة الموظف.");
        await EnsureOpenAsync(i.Day);
        var tIn = Time(i.In); var tOut = Time(i.Out);
        if (!i.Absent && tIn is null) throw new DomainException("أدخل وقت الحضور أو اختر «غائب».");
        if (tIn is { } ti && tOut is { } to && to <= ti) throw new DomainException("وقت الانصراف يجب أن يكون بعد الحضور.");
        var x = await db.HrAttendance.FirstOrDefaultAsync(r => r.EmployeeId == e.Id && r.Day == i.Day);
        if (x is null) { x = new HrAttendance { EmployeeId = e.Id, Day = i.Day }; db.HrAttendance.Add(x); }
        x.InAt = i.Absent ? null : At(i.Day, tIn!.Value);
        x.OutAt = i.Absent || tOut is null ? null : At(i.Day, tOut.Value);
        x.Source = i.Absent ? "absence" : "manual"; x.Note = i.Note?.Trim(); x.UpdatedAt = DateTimeOffset.UtcNow; x.UpdatedBy = a.UserId;
        await hr.ApplyDayAsync(x, e);
        if (x.Source == "absence" && x.Status != HrDayStatus.Absent) x.Status = HrDayStatus.Absent;
        audit.Write(a, "hrAttendance", x.Id, "تسجيل حضور", $"{e.Name} · {i.Day:yyyy-MM-dd} · {DayLabel(x.Status)}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, status = x.Status.ToString().ToLowerInvariant(), x.LateMinutes, x.OvertimeMinutes, x.WorkedMinutes });
    }

    [HttpPut("attendance/{id:guid}/overtime")]
    public async Task<IActionResult> Overtime(Guid id, HrOvertimeDecision i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var x = await db.HrAttendance.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("السجل");
        if (x.OvertimeMinutes == 0) throw new DomainException("لا يوجد عمل إضافي في هذا اليوم.");
        await EnsureOpenAsync(x.Day);
        x.OvertimeApproved = i.Approved; x.UpdatedAt = DateTimeOffset.UtcNow; x.UpdatedBy = a.UserId;
        if (i.Note is { Length: > 0 } n) x.Note = n.Trim();
        audit.Write(a, "hrAttendance", x.Id, i.Approved ? "اعتماد عمل إضافي" : "رفض عمل إضافي", $"{x.Day:yyyy-MM-dd} · {x.OvertimeMinutes} دقيقة");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.OvertimeApproved });
    }

    /// <summary>
    /// CSV of a time clock: one line per employee-day «رقم الموظف,التاريخ,الحضور,الانصراف» (yyyy-MM-dd, HH:mm), header line optional,
    /// comma or semicolon. Lines entered by hand are kept; the result lists every line that was not taken and why.
    /// </summary>
    [HttpPost("attendance/import")]
    public async Task<IActionResult> Import(HrAttendanceImport i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        var emps = await db.HrEmployees.ToDictionaryAsync(e => e.EmpNo.Trim().ToUpperInvariant());
        var today = HrService.Today();
        int added = 0, updated = 0, kept = 0;
        var errors = new List<object>();
        var seen = new HashSet<(Guid, DateOnly)>();
        var lines = i.Csv.Replace("\r", "").Split('\n');
        if (lines.Length > 20_001) throw new DomainException("الملف أكبر من 20,000 سطر: قسّمه.");
        var locked = new Dictionary<(int, int), bool>();
        for (var n = 0; n < lines.Length; n++)
        {
            var line = lines[n].Trim().TrimStart('\uFEFF');
            if (line.Length == 0) continue;
            var c = line.Split(line.Contains(';') ? ';' : ',').Select(v => v.Trim().Trim('"')).ToArray();
            if (n == 0 && !DateOnly.TryParse(c.ElementAtOrDefault(1), CultureInfo.InvariantCulture, out _)) continue;   // header
            string? Bad(string why) { errors.Add(new { line = n + 1, text = line.Length > 80 ? line[..80] : line, error = why }); return null; }
            if (c.Length < 3) { Bad("أعمدة ناقصة: رقم الموظف، التاريخ، الحضور، الانصراف"); continue; }
            if (!emps.TryGetValue(c[0].ToUpperInvariant(), out var e)) { Bad("رقم موظف غير معروف"); continue; }
            if (!DateOnly.TryParseExact(c[1], ["yyyy-MM-dd", "yyyy/MM/dd", "dd/MM/yyyy"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)) { Bad("تاريخ غير صالح"); continue; }
            if (day > today || day < e.HireDate || (e.LastDay is { } ld && day > ld)) { Bad("اليوم خارج فترة الخدمة أو في المستقبل"); continue; }
            if (!TimeOnly.TryParse(c[2], CultureInfo.InvariantCulture, out var tin)) { Bad("وقت حضور غير صالح"); continue; }
            TimeOnly? tout = null;
            if (c.Length > 3 && c[3].Length > 0) { if (TimeOnly.TryParse(c[3], CultureInfo.InvariantCulture, out var v) && v > tin) tout = v; else { Bad("وقت انصراف غير صالح"); continue; } }
            if (!seen.Add((e.Id, day))) { Bad("السطر مكرر لنفس الموظف واليوم"); continue; }
            if (!locked.TryGetValue((day.Year, day.Month), out var lk)) locked[(day.Year, day.Month)] = lk = await LockedAsync(day);
            if (lk) { Bad("مسير رواتب هذا الشهر معتمد: لا تُعدّل أيامه"); continue; }
            var x = await db.HrAttendance.FirstOrDefaultAsync(r => r.EmployeeId == e.Id && r.Day == day);
            if (x is { Source: "manual" or "absence" }) { kept++; continue; }
            if (x is null) { x = new HrAttendance { EmployeeId = e.Id, Day = day }; db.HrAttendance.Add(x); added++; } else updated++;
            x.InAt = At(day, tin); x.OutAt = tout is { } t2 ? At(day, t2) : null; x.Source = "device"; x.UpdatedAt = DateTimeOffset.UtcNow; x.UpdatedBy = a.UserId;
            await hr.ApplyDayAsync(x, e);
        }
        audit.Write(a, "hrAttendance", Guid.Empty, "استيراد حضور", $"جديد {added} · محدّث {updated} · محفوظ يدويًا {kept} · مرفوض {errors.Count}");
        await db.SaveChangesAsync();
        return Ok(new { added, updated, kept, rejected = errors.Count, errors = errors.Take(200) });
    }

    /// <summary>
    /// Builds attendance from activity already in the system: for an employee linked to a fleet driver, the first and last timestamp of the
    /// driver's trips that day (departure, station arrival, loading, delivery arrival / departure, closing); for one linked to a user account, the
    /// app check-in / check-out. Days entered by hand or imported from a device are kept.
    /// </summary>
    [HttpPost("attendance/sync")]
    public async Task<IActionResult> Sync(HrAttendanceRange i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        CheckRange(i.From, i.To);
        var to = i.To > HrService.Today() ? HrService.Today() : i.To;
        var emps = await db.HrEmployees.Where(e => e.Status != EmploymentStatus.Terminated && (e.DriverId != null || e.UserId != null) && (i.EmployeeId == null || e.Id == i.EmployeeId)).ToListAsync();
        var lo = new DateTimeOffset(i.From.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)).AddDays(-1);
        var hi = new DateTimeOffset(to.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)).AddDays(2);
        var stamps = new Dictionary<(Guid Emp, DateOnly Day), List<DateTimeOffset>>();
        var source = new Dictionary<(Guid, DateOnly), string>();
        void Add(Guid emp, DateTimeOffset? at, string src)
        {
            if (at is not { } v || v < lo || v > hi) return;
            var day = Ksa.Day(v);
            if (day < i.From || day > to) return;
            var k = (emp, day);
            if (!stamps.TryGetValue(k, out var l)) stamps[k] = l = [];
            l.Add(v); source[k] = src;
        }
        var byDriver = emps.Where(e => e.DriverId != null).ToDictionary(e => e.DriverId!.Value, e => e.Id);
        if (byDriver.Count > 0)
        {
            var drivers = byDriver.Keys.ToList();
            var trips = await db.Trips.AsNoTracking().Where(t => drivers.Contains(t.DriverId) && t.CreatedAt < hi && (t.ClosedAt == null || t.ClosedAt > lo))
                .Select(t => new { t.Id, t.DriverId, t.DepartedAt, t.StationArrivedAt, t.LoadStartAt, t.ClosedAt }).ToListAsync();
            var tripIds = trips.Select(t => t.Id).ToList();
            var loads = await db.TripLoadings.AsNoTracking().Where(l => tripIds.Contains(l.TripId)).Select(l => new { l.TripId, l.At }).ToListAsync();
            var dels = await db.TripDeliveries.AsNoTracking().Where(d => tripIds.Contains(d.TripId)).Select(d => new { d.TripId, d.ArrivedAt, d.DepartedAt }).ToListAsync();
            var driverOf = trips.ToDictionary(t => t.Id, t => byDriver[t.DriverId]);
            foreach (var t in trips) { var e = driverOf[t.Id]; Add(e, t.DepartedAt, "trip"); Add(e, t.StationArrivedAt, "trip"); Add(e, t.LoadStartAt, "trip"); Add(e, t.ClosedAt, "trip"); }
            foreach (var l in loads) Add(driverOf[l.TripId], l.At, "trip");
            foreach (var d in dels) { Add(driverOf[d.TripId], d.ArrivedAt, "trip"); Add(driverOf[d.TripId], d.DepartedAt, "trip"); }
        }
        var byUser = emps.Where(e => e.UserId != null).ToDictionary(e => e.UserId!.Value, e => e.Id);
        if (byUser.Count > 0)
        {
            var users = byUser.Keys.ToList();
            foreach (var r in await db.Attendance.AsNoTracking().Where(r => users.Contains(r.UserId) && r.Day >= i.From && r.Day <= to).ToListAsync())
            { Add(byUser[r.UserId], r.CheckInAt, "app"); Add(byUser[r.UserId], r.CheckOutAt, "app"); }
        }
        var empById = emps.ToDictionary(e => e.Id);
        int added = 0, updated = 0, kept = 0, lockedDays = 0;
        var locked = new Dictionary<(int, int), bool>();
        foreach (var ((emp, day), l) in stamps)
        {
            var e = empById[emp];
            if (day < e.HireDate || (e.LastDay is { } ld && day > ld)) continue;
            if (!locked.TryGetValue((day.Year, day.Month), out var lk)) locked[(day.Year, day.Month)] = lk = await LockedAsync(day);
            if (lk) { lockedDays++; continue; }
            var x = await db.HrAttendance.FirstOrDefaultAsync(r => r.EmployeeId == emp && r.Day == day);
            if (x is { Source: "manual" or "absence" or "device" }) { kept++; continue; }
            if (x is null) { x = new HrAttendance { EmployeeId = emp, Day = day }; db.HrAttendance.Add(x); added++; } else updated++;
            var min = l.Min(); var max = l.Max();
            x.InAt = min; x.OutAt = max > min ? max : null; x.Source = source[(emp, day)]; x.UpdatedAt = DateTimeOffset.UtcNow; x.UpdatedBy = a.UserId;
            await hr.ApplyDayAsync(x, e);
        }
        audit.Write(a, "hrAttendance", Guid.Empty, "بناء الحضور من الرحلات والتطبيق", $"{i.From:yyyy-MM-dd} → {to:yyyy-MM-dd}: جديد {added} · محدّث {updated} · محفوظ {kept}");
        await db.SaveChangesAsync();
        return Ok(new { added, updated, kept, lockedDays });
    }

    /// <summary>
    /// Marks as absent every working day of the range (per shift and holidays) with no attendance row and no approved leave, for active
    /// employees inside their service. Idempotent: days that already have a row are left alone.
    /// </summary>
    [HttpPost("attendance/mark-absences")]
    public async Task<IActionResult> MarkAbsences(HrAttendanceRange i)
    {
        var a = await actor.GetAsync(); HrAccess.Edit(a);
        CheckRange(i.From, i.To);
        var to = i.To >= HrService.Today() ? HrService.Today().AddDays(-1) : i.To;
        var p = await HrPolicyStore.GetAsync(db);
        var emps = await db.HrEmployees.Where(e => e.Status == EmploymentStatus.Active && (i.EmployeeId == null || e.Id == i.EmployeeId)).ToListAsync();
        var ids = emps.Select(e => e.Id).ToList();
        var have = (await db.HrAttendance.Where(x => ids.Contains(x.EmployeeId) && x.Day >= i.From && x.Day <= to).Select(x => new { x.EmployeeId, x.Day }).ToListAsync())
            .Select(x => (x.EmployeeId, x.Day)).ToHashSet();
        var leaves = await db.LeaveRequests.Where(r => ids.Contains(r.EmployeeId) && r.Status == LeaveStatus.Approved && r.From <= to && r.To >= i.From).Select(r => new { r.EmployeeId, r.From, r.To }).ToListAsync();
        var holidays = p.Holidays.Select(h => h.Date).ToHashSet();
        var added = 0; var locked = new Dictionary<(int, int), bool>();
        foreach (var e in emps)
        {
            var work = await hr.WorkDaysAsync(e);
            for (var d = i.From < e.HireDate ? e.HireDate : i.From; d <= to; d = d.AddDays(1))
            {
                if (have.Contains((e.Id, d)) || holidays.Contains(d) || (work is not null && !work.Contains((int)d.DayOfWeek))) continue;
                if (leaves.Any(l => l.EmployeeId == e.Id && l.From <= d && l.To >= d)) continue;
                if (!locked.TryGetValue((d.Year, d.Month), out var lk)) locked[(d.Year, d.Month)] = lk = await LockedAsync(d);
                if (lk) continue;
                db.HrAttendance.Add(new HrAttendance { EmployeeId = e.Id, Day = d, Status = HrDayStatus.Absent, Source = "absence", Note = "لا يوجد حضور ولا إجازة معتمدة", UpdatedBy = a.UserId });
                added++;
            }
        }
        audit.Write(a, "hrAttendance", Guid.Empty, "احتساب الغياب", $"{i.From:yyyy-MM-dd} → {to:yyyy-MM-dd}: {added} يوم غياب");
        await db.SaveChangesAsync();
        return Ok(new { added });
    }

    private static void CheckRange(DateOnly f, DateOnly t)
    {
        if (t < f) throw new DomainException("نهاية الفترة قبل بدايتها.");
        if (t.DayNumber - f.DayNumber >= MaxRangeDays) throw new DomainException($"الفترة أطول من {MaxRangeDays} يومًا.");
    }

    /// <summary>«HH:mm» or «HH:mm:ss»; null for empty, an error for anything else.</summary>
    private static TimeOnly? Time(string? v) =>
        string.IsNullOrWhiteSpace(v) ? null
        : TimeOnly.TryParseExact(v.Trim(), ["HH:mm", "H:mm", "HH:mm:ss"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var t) ? t
        : throw new DomainException($"وقت غير صالح «{v}» (HH:mm).");

    private static DateTimeOffset At(DateOnly day, TimeOnly t) => new DateTimeOffset(day.ToDateTime(t), TimeSpan.FromHours(3)).ToUniversalTime();

    private Task<bool> LockedAsync(DateOnly day) =>
        db.PayrollRuns.AnyAsync(r => r.Year == day.Year && r.Month == day.Month && r.Status != PayrollStatus.Draft && r.Status != PayrollStatus.Reviewed);

    private async Task EnsureOpenAsync(DateOnly day)
    {
        if (await LockedAsync(day)) throw new DomainException("مسير رواتب هذا الشهر معتمد: أعد فتحه قبل تعديل الحضور.");
    }
}
