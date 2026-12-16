using System.ComponentModel.DataAnnotations;
using System.Globalization;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record VehicleStatusInput(VehicleStatus Status, [Required, StringLength(500, MinimumLength = 3)] string Reason);
public record LeaveInput(Guid DriverId, DateOnly From, DateOnly To, [Required, StringLength(40)] string Kind, [StringLength(500)] string? Note);
public record LimitsInput([Range(1, 2000)] int WaitingHours, [Range(1, 2000)] int RunningHours, [Range(1, 90)] int ApprovalDays, [Range(1, 72)] int SlotHours);

/// <summary>
/// «جاهزية الأسطول»: pre-check of a dispatch for the web forms, the readiness file of a truck (status, workshop, classified trips),
/// truck operating status (موقوفة / خارج الخدمة) and driver leaves. Changes need Assign:Edit and are audited.
/// </summary>
[ApiController, Route("api/readiness"), Authorize]
public class ReadinessController(FuelUpDb db, ActorAccessor actor, ReadinessService readiness, AuditWriter audit) : ControllerBase
{
    private static bool CanRead(Actor a) => a.Can(Section.Ops) || a.Can(Section.Assign) || (a.Can(Section.VehicleFile) && a.Role != Role.Driver);

    private async Task<Actor> Reader() { var a = await actor.GetAsync(); if (!CanRead(a)) throw new ForbiddenException(); return a; }

    /// <summary>What a dispatch of this truck / driver at this ETA would meet: blocks (with overridable flag) and warnings. Nothing is saved.</summary>
    [HttpGet("check")]
    public async Task<IActionResult> Check([FromQuery] Guid? vehicleId, [FromQuery] Guid? driverId, [FromQuery] DateTimeOffset? eta, [FromQuery] Guid? excludeTripId)
    {
        (await actor.GetAsync()).Require(Section.Ops, PermissionLevel.View);
        if (driverId is null && vehicleId is { } v)
            driverId = await db.VehicleAssignments.Where(x => x.VehicleId == v && x.To == null).Select(x => x.DriverId).FirstOrDefaultAsync();
        var r = await readiness.CheckAsync(vehicleId, driverId, TripPhases.NewWindow(eta, await readiness.LimitsAsync()), excludeTripId);
        return Ok(new { blocked = r.Blocked, overridable = r.Blocks.All(b => b.Overridable), blocks = r.Blocks, warnings = r.Warnings,
            message = r.Blocked ? ReadinessService.Message("لا يمكن إسناد الرحلة", r.Blocks) : null, driverId });
    }

    [HttpGet("limits")]
    public async Task<IActionResult> Limits() { await Reader(); return Ok(await readiness.LimitsAsync()); }

    [HttpPut("limits")]
    public async Task<IActionResult> SetLimits(LimitsInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Master, PermissionLevel.Edit);
        var old = await readiness.LimitsAsync();
        foreach (var (k, v) in new[] { (ReadinessService.WaitingKey, i.WaitingHours), (ReadinessService.RunningKey, i.RunningHours), (ReadinessService.ApprovalKey, i.ApprovalDays), (ReadinessService.SlotKey, i.SlotHours) })
        {
            var s = await db.Settings.FirstOrDefaultAsync(x => x.Key == k);
            var val = v.ToString(CultureInfo.InvariantCulture);
            if (s is null) db.Settings.Add(new Setting { Key = k, Value = val }); else s.Value = val;
        }
        audit.Write(a, "settings", Guid.Empty, "حدود تصنيف الرحلات القديمة", null, old.ToString(), i.ToString());
        await db.SaveChangesAsync();
        return Ok(await readiness.LimitsAsync());
    }

    private static object TripRow(Trip t, TripPhaseInfo p) => new
    {
        t.Id, t.No, status = t.Status, statusLabel = TripWorkflow.Label(t.Status), phase = p.Phase, phaseLabel = p.Label, staleReason = p.StaleReason,
        t.Eta, t.CreatedAt, loadedAt = t.Loading?.At, lastActivity = TripPhases.LastActivity(t), windowStart = p.WindowStart, windowEnd = p.WindowEnd,
        driver = t.Snapshot?.DriverName, plate = t.Snapshot?.Plate, customer = t.Snapshot?.CustomerName, t.QtyRequested, t.OrderId,
    };

    /// <summary>Readiness file of one truck: operating status, open work orders, assigned driver and his leaves, and its trips by phase (open ones, and the last closed).</summary>
    [HttpGet("vehicles/{id:guid}")]
    public async Task<IActionResult> Vehicle(Guid id)
    {
        await Reader();
        var v = await db.Vehicles.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المركبة");
        var limits = await readiness.LimitsAsync();
        var now = DateTimeOffset.UtcNow;
        var open = await db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers)
            .Where(t => t.VehicleId == id && t.Status != TripStatus.Approved && t.Status != TripStatus.Cancelled).OrderBy(t => t.CreatedAt).ToListAsync();
        var closed = await db.Trips.Where(t => t.VehicleId == id && (t.Status == TripStatus.Approved || t.Status == TripStatus.Cancelled)).OrderByDescending(t => t.CreatedAt).Take(10).ToListAsync();
        var rows = open.Select(t => (t, p: TripPhases.Of(t, now, limits))).ToList();
        var driverId = await db.VehicleAssignments.Where(x => x.VehicleId == id && x.To == null).Select(x => x.DriverId).FirstOrDefaultAsync();
        var driver = driverId is { } d ? await db.Drivers.Where(x => x.Id == d).Select(x => new { x.Id, x.Name }).FirstOrDefaultAsync() : null;
        var today = Ksa.Day(now);
        var leaves = driverId is { } dd ? await db.DriverLeaves.Where(x => x.DriverId == dd && x.CancelledAt == null && x.To >= today).OrderBy(x => x.From).ToListAsync() : [];
        var wos = await db.WorkOrders.Where(w => w.VehicleId == id && !w.Closed).OrderBy(w => w.OpenedAt).Select(w => new { w.Id, w.No, w.Type, w.Description, w.OpenedAt }).ToListAsync();
        return Ok(new
        {
            vehicle = new { v.Id, v.Plate, status = v.Status, statusLabel = ReadinessRules.StatusLabel(v.Status), v.StatusReason, v.StatusSince },
            driver, leaves, workOrders = wos, limits,
            counts = TripPhases.All.Where(x => x != TripPhases.Closed).ToDictionary(x => x, x => rows.Count(r => r.p.Phase == x)),
            trips = rows.OrderBy(r => Array.IndexOf(TripPhases.All, r.p.Phase)).ThenBy(r => r.t.Eta ?? r.t.CreatedAt).Select(r => TripRow(r.t, r.p)),
            closed = closed.Select(t => TripRow(t, TripPhases.Of(t, now, limits))),
            history = await db.Audit.Where(x => x.Entity == "vehicle" && x.EntityId == id && x.Action == "تغيير حالة تشغيل المركبة").OrderByDescending(x => x.At).Take(20).ToListAsync(),
        });
    }

    /// <summary>Set a truck «في الخدمة / موقوفة / خارج الخدمة» with a reason. A truck in a running trip cannot be taken out of service until the trip is unloaded or moved.</summary>
    [HttpPost("vehicles/{id:guid}/status")]
    public async Task<IActionResult> SetStatus(Guid id, VehicleStatusInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Assign, PermissionLevel.Edit);
        var v = await db.Vehicles.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المركبة");
        if (!Enum.IsDefined(i.Status)) throw new DomainException("حالة المركبة غير معروفة.");
        if (v.Status == i.Status) throw new DomainException($"المركبة {v.Plate} «{ReadinessRules.StatusLabel(v.Status)}» بالفعل.");
        var warnings = new List<string>();
        if (i.Status != VehicleStatus.Active)
        {
            var trips = await readiness.OpenTripsAsync(id, null, null, await readiness.LimitsAsync());
            var running = trips.Where(x => TripPhases.IsRunningStatus(x.Trip.Status)).Select(x => x.Trip.No).ToList();
            if (running.Count > 0) throw new DomainException($"لا يمكن جعل المركبة {v.Plate} «{ReadinessRules.StatusLabel(i.Status)}» وهي في رحلة جارية {string.Join("، ", running)}. أكمل الرحلة أو انقلها أولًا.");
            var booked = trips.Where(x => x.Trip.Status == TripStatus.WaitingLoad).Select(x => x.Trip.No).ToList();
            if (booked.Count > 0) warnings.Add($"للمركبة حجوزات قادمة تحتاج إعادة إسناد أو إلغاء: {string.Join("، ", booked)}.");
        }
        var old = v.Status;
        (v.Status, v.StatusReason, v.StatusSince) = (i.Status, i.Status == VehicleStatus.Active ? null : i.Reason.Trim(), i.Status == VehicleStatus.Active ? null : DateTimeOffset.UtcNow);
        audit.Write(a, "vehicle", v.Id, "تغيير حالة تشغيل المركبة", $"{v.Plate}: {ReadinessRules.StatusLabel(old)} ← {ReadinessRules.StatusLabel(i.Status)} · {i.Reason.Trim()}", old.ToString(), i.Status.ToString());
        await db.SaveChangesAsync();
        return Ok(new { v.Id, v.Plate, status = v.Status, statusLabel = ReadinessRules.StatusLabel(v.Status), v.StatusReason, v.StatusSince, warnings });
    }

    [HttpGet("leaves")]
    public async Task<IActionResult> Leaves([FromQuery] Guid? driverId, [FromQuery] bool all = false)
    {
        await Reader();
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        var q = db.DriverLeaves.AsQueryable();
        if (driverId is { } d) q = q.Where(x => x.DriverId == d);
        if (!all) q = q.Where(x => x.CancelledAt == null && x.To >= today);
        var names = await db.Drivers.Select(x => new { x.Id, x.Name }).ToDictionaryAsync(x => x.Id, x => x.Name);
        return Ok((await q.OrderBy(x => x.From).Take(500).ToListAsync()).Select(x => new
        {
            x.Id, x.DriverId, driver = names.GetValueOrDefault(x.DriverId), x.From, x.To, x.Kind, x.Note, x.CreatedAt, x.CancelledAt, x.CancelReason,
            current = x.CancelledAt == null && x.From <= today && x.To >= today,
        }));
    }

    /// <summary>Record a driver's leave. Overlapping leaves are refused; his bookings and trips in the period are returned as warnings to re-dispatch.</summary>
    [HttpPost("leaves")]
    public async Task<IActionResult> AddLeave(LeaveInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Assign, PermissionLevel.Edit);
        var driver = await db.Drivers.FirstOrDefaultAsync(x => x.Id == i.DriverId) ?? throw new NotFoundException("السائق");
        if (i.To < i.From) throw new DomainException("نهاية الإجازة يجب أن تكون في يوم البداية أو بعده.");
        if (i.To.DayNumber - i.From.DayNumber > 366) throw new DomainException("مدة الإجازة أطول من سنة؛ راجع التاريخين.");
        var overlap = await db.DriverLeaves.FirstOrDefaultAsync(x => x.DriverId == i.DriverId && x.CancelledAt == null && x.From <= i.To && x.To >= i.From);
        if (overlap != null) throw new DomainException($"للسائق {driver.Name} {overlap.Kind} مسجلة من {ReadinessRules.Day(overlap.From)} إلى {ReadinessRules.Day(overlap.To)} تتداخل مع هذه الفترة.");
        var leave = new DriverLeave { DriverId = i.DriverId, From = i.From, To = i.To, Kind = i.Kind.Trim(), Note = string.IsNullOrWhiteSpace(i.Note) ? null : i.Note.Trim(), CreatedBy = a.UserId };
        db.DriverLeaves.Add(leave);
        var limits = await readiness.LimitsAsync();
        var trips = await readiness.OpenTripsAsync(null, i.DriverId, null, limits);
        var hit = trips.Where(x => TripPhases.IsRunningStatus(x.Trip.Status) ? Ksa.Day(DateTimeOffset.UtcNow) >= i.From && Ksa.Day(DateTimeOffset.UtcNow) <= i.To
            : x.Trip.Eta is { } e ? Ksa.Day(e) >= i.From && Ksa.Day(e) <= i.To : x.Phase.Phase == TripPhases.Upcoming).Select(x => x.Trip.No).ToList();
        var warnings = hit.Count > 0 ? new List<string> { $"للسائق رحلات مفتوحة في فترة الإجازة تحتاج نقلًا لسائق آخر: {string.Join("، ", hit)}." } : [];
        audit.Write(a, "driver", driver.Id, "تسجيل إجازة سائق", $"{driver.Name}: {leave.Kind} من {ReadinessRules.Day(i.From)} إلى {ReadinessRules.Day(i.To)}" + (leave.Note is null ? "" : $" · {leave.Note}"));
        await db.SaveChangesAsync();
        return Ok(new { leave, warnings });
    }

    [HttpPost("leaves/{id:guid}/cancel")]
    public async Task<IActionResult> CancelLeave(Guid id, OrderReason r)
    {
        var a = await actor.GetAsync(); a.Require(Section.Assign, PermissionLevel.Edit);
        var leave = await db.DriverLeaves.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الإجازة");
        if (leave.CancelledAt != null) throw new DomainException("الإجازة ملغاة بالفعل.");
        (leave.CancelledAt, leave.CancelledBy, leave.CancelReason) = (DateTimeOffset.UtcNow, a.UserId, r.Reason.Trim());
        var name = await db.Drivers.Where(x => x.Id == leave.DriverId).Select(x => x.Name).FirstOrDefaultAsync();
        audit.Write(a, "driver", leave.DriverId, "إلغاء إجازة سائق", $"{name}: {leave.Kind} من {ReadinessRules.Day(leave.From)} إلى {ReadinessRules.Day(leave.To)} · {r.Reason.Trim()}");
        await db.SaveChangesAsync();
        return Ok(leave);
    }
}
