using System.Globalization;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>One reason a dispatch / trip / handover / assignment is refused: a stable code, the Arabic text naming the cause and the
/// conflicting trip no. or document, whether policy lets an operations editor override it with a written reason, and the reference.</summary>
public record ReadinessIssue(string Code, string Text, bool Overridable, string? Ref = null, Guid? RefId = null);
public record ReadinessResult(List<ReadinessIssue> Blocks, List<string> Warnings)
{
    public bool Blocked => Blocks.Count > 0;
}

/// <summary>Refusal with the list of causes, so the web form can show each one (the error text alone is enough for other clients).</summary>
public sealed class ReadinessBlockedException(string message, IReadOnlyList<ReadinessIssue> blocks) : Exception(message)
{
    public IReadOnlyList<ReadinessIssue> Blocks { get; } = blocks;
    public bool Overridable => Blocks.All(b => b.Overridable);
}

/// <summary>
/// «جاهزية الأسطول»: the server-side checks applied before a truck and a driver are committed to a trip
/// (order dispatch, POST /api/trips, handover) or a driver to a truck (assignment):
///  • the truck is not «موقوفة» / «خارج الخدمة» (no override);
///  • the driver is not on leave that day (no override);
///  • the truck and the driver are not in another trip at an overlapping time: a running trip (no override) or a scheduled booking (override);
///  • the truck has no open work order (override);
///  • no mandatory document of the truck or the driver has expired (override).
/// An override needs Ops:Edit and a written reason; it is written to the audit log of the trip (and the order) with every overridden cause.
/// A trip with no ETA is a booking in the truck's queue, not a time slot: it gets warnings about the truck's open trips but no time conflict.
/// </summary>
public class ReadinessService(FuelUpDb db, DocumentService docs, AuditWriter audit)
{
    public const string WaitingKey = "staleWaitingHours", RunningKey = "staleRunningHours", ApprovalKey = "staleApprovalDays", SlotKey = "tripSlotHours";

    public async Task<StaleLimits> LimitsAsync(CancellationToken ct = default)
    {
        var s = await db.Settings.Where(x => x.Key == WaitingKey || x.Key == RunningKey || x.Key == ApprovalKey || x.Key == SlotKey).ToDictionaryAsync(x => x.Key, x => x.Value, ct);
        int P(string k, int d) => s.TryGetValue(k, out var v) && int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) && n is > 0 and <= 10000 ? n : d;
        var def = StaleLimits.Default;
        return new StaleLimits(P(WaitingKey, def.WaitingHours), P(RunningKey, def.RunningHours), P(ApprovalKey, def.ApprovalDays), P(SlotKey, def.SlotHours));
    }

    public static string When(DateTimeOffset t) => Ksa.Text(t);

    /// <summary>Row locks on the truck and the driver for the rest of the caller's transaction (PostgreSQL), so concurrent bookings are checked one after the other.</summary>
    public async Task LockAsync(Guid? vehicleId, Guid? driverId, CancellationToken ct = default)
    {
        if (!db.IsPostgres || db.Database.CurrentTransaction is null) return;
        if (vehicleId is { } v) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM vehicles WHERE id = {v} FOR UPDATE", ct);
        if (driverId is { } d) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM drivers WHERE id = {d} FOR UPDATE", ct);
    }

    /// <summary>Open (not unloaded) trips of a truck or a driver with their phase, oldest first.</summary>
    public async Task<List<(Trip Trip, TripPhaseInfo Phase)>> OpenTripsAsync(Guid? vehicleId, Guid? driverId, Guid? excludeTripId, StaleLimits l, CancellationToken ct = default)
    {
        if (vehicleId is null && driverId is null) return [];
        var now = DateTimeOffset.UtcNow;
        var q = db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers)
            .Where(t => t.Status != TripStatus.Approved && t.Status != TripStatus.Cancelled && t.Status != TripStatus.AwaitingApproval && t.Status != TripStatus.UnderReview)
            .Where(t => (vehicleId != null && t.VehicleId == vehicleId) || (driverId != null && t.DriverId == driverId));
        if (excludeTripId is { } ex) q = q.Where(t => t.Id != ex);
        return (await q.OrderBy(t => t.CreatedAt).ToListAsync(ct)).Select(t => (t, TripPhases.Of(t, now, l))).ToList();
    }

    /// <summary>
    /// The checks for one truck and/or driver over a time window (the trip's slot; null = not scheduled) on a Saudi day.
    /// <paramref name="vehicleChecks"/> false skips the truck's status / workshop (a handover that keeps the same truck).
    /// </summary>
    public async Task<ReadinessResult> CheckAsync(Guid? vehicleId, Guid? driverId, (DateTimeOffset Start, DateTimeOffset End)? window, Guid? excludeTripId,
        bool vehicleChecks = true, CancellationToken ct = default)
    {
        var blocks = new List<ReadinessIssue>(); var warnings = new List<string>();
        var l = await LimitsAsync(ct);
        var vehicle = vehicleId is { } vid ? await db.Vehicles.AsNoTracking().FirstOrDefaultAsync(v => v.Id == vid, ct) : null;
        var driver = driverId is { } did ? await db.Drivers.AsNoTracking().FirstOrDefaultAsync(d => d.Id == did, ct) : null;

        if (vehicle != null && vehicleChecks)
        {
            if (vehicle.Status != VehicleStatus.Active)
                blocks.Add(new(ReadinessRules.VehicleStatusCode,
                    $"المركبة {vehicle.Plate} «{ReadinessRules.StatusLabel(vehicle.Status)}»" + (vehicle.StatusSince is { } since ? $" منذ {ReadinessRules.Day(Ksa.Day(since))}" : "") + (string.IsNullOrWhiteSpace(vehicle.StatusReason) ? "" : $" ({vehicle.StatusReason})"),
                    false, ReadinessRules.StatusLabel(vehicle.Status), vehicle.Id));
            var wos = await db.WorkOrders.AsNoTracking().Where(w => w.VehicleId == vehicle.Id && !w.Closed).OrderBy(w => w.OpenedAt).ToListAsync(ct);
            foreach (var w in wos)
                blocks.Add(new(ReadinessRules.Maintenance, $"المركبة {vehicle.Plate} في الصيانة: أمر الصيانة {w.No} ({w.Type}) مفتوح منذ {ReadinessRules.Day(Ksa.Day(w.OpenedAt))}", true, w.No, w.Id));
        }

        if (driver != null)
        {
            var days = window is { } wnd ? new[] { Ksa.Day(wnd.Start), Ksa.Day(wnd.End) } : [Ksa.Day(DateTimeOffset.UtcNow)];
            var (d0, d1) = (days.Min(), days.Max());
            var leaves = await db.DriverLeaves.AsNoTracking().Where(x => x.DriverId == driver.Id && x.CancelledAt == null && x.From <= d1 && x.To >= d0).OrderBy(x => x.From).ToListAsync(ct);
            foreach (var x in leaves)
                blocks.Add(new(ReadinessRules.DriverLeave, $"السائق {driver.Name} في {x.Kind} من {ReadinessRules.Day(x.From)} إلى {ReadinessRules.Day(x.To)}", false, x.Kind, x.Id));
        }

        // time conflicts with the other open trips of the same truck or driver
        foreach (var (t, p) in await OpenTripsAsync(vehicle?.Id, driver?.Id, excludeTripId, l, ct))
        {
            var sameVehicle = vehicle != null && t.VehicleId == vehicle.Id;
            var sameDriver = driver != null && t.DriverId == driver.Id;
            var who = sameVehicle && sameDriver ? $"المركبة {vehicle!.Plate} والسائق {driver!.Name}" : sameVehicle ? $"المركبة {vehicle!.Plate}" : $"السائق {driver!.Name}";
            var stale = p.Phase == TripPhases.Stale ? " — رحلة قديمة تحتاج إغلاقًا" : "";
            if (TripPhases.IsRunningStatus(t.Status))
            {
                var text = $"{who} في رحلة جارية {t.No} («{TripWorkflow.Label(t.Status)}»" + (sameVehicle ? "" : $" على المركبة {t.Snapshot?.Plate}") + $") حتى {When(p.WindowEnd!.Value)} تقريبًا{stale}";
                if (window is { } w && TripPhases.Overlaps(w.Start, w.End, p.WindowStart!.Value, p.WindowEnd!.Value)) blocks.Add(new(ReadinessRules.RunningConflict, text, false, t.No, t.Id));
                else warnings.Add($"{who} في رحلة جارية {t.No}{stale}؛ الرحلة الجديدة بعدها.");
            }
            else if (p.WindowStart is { } ws && p.WindowEnd is { } we && window is { } w2 && TripPhases.Overlaps(w2.Start, w2.End, ws, we))
                blocks.Add(new(ReadinessRules.BookingConflict, $"تعارض في الموعد مع الحجز {t.No} ({who}، الوصول المتوقع {When(we)})", true, t.No, t.Id));
            else if (sameVehicle)
                warnings.Add(p.Phase == TripPhases.Stale ? $"المركبة {vehicle!.Plate} لديها رحلة قديمة تحتاج إغلاقًا {t.No}." : $"المركبة {vehicle!.Plate} لديها رحلة مفتوحة {t.No}.");
        }

        if (vehicle != null || driver != null)
        {
            var ready = await docs.ReadinessAsync(vehicle?.Id ?? Guid.Empty, driver?.Id ?? Guid.Empty, ct);
            blocks.AddRange(ready.Expired.Select(x => new ReadinessIssue(ReadinessRules.DocExpired, x.Text, true, x.DocType)));
            warnings.AddRange(ready.Soon.Select(x => x.Text));
        }
        return new(blocks, warnings);
    }

    /// <summary>Checks before a truck is given to a driver (assignment): status, leave today, and a running trip of another driver on it.</summary>
    public async Task<ReadinessResult> CheckAssignmentAsync(Guid vehicleId, Guid driverId, CancellationToken ct = default)
    {
        var blocks = new List<ReadinessIssue>(); var warnings = new List<string>();
        var vehicle = await db.Vehicles.AsNoTracking().FirstOrDefaultAsync(v => v.Id == vehicleId, ct);
        var driver = await db.Drivers.AsNoTracking().FirstOrDefaultAsync(d => d.Id == driverId, ct);
        if (vehicle is null || driver is null) return new(blocks, warnings);
        if (vehicle.Status != VehicleStatus.Active)
            blocks.Add(new(ReadinessRules.VehicleStatusCode, $"المركبة {vehicle.Plate} «{ReadinessRules.StatusLabel(vehicle.Status)}»" + (string.IsNullOrWhiteSpace(vehicle.StatusReason) ? "" : $" ({vehicle.StatusReason})"), false, ReadinessRules.StatusLabel(vehicle.Status), vehicle.Id));
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        foreach (var x in await db.DriverLeaves.AsNoTracking().Where(x => x.DriverId == driverId && x.CancelledAt == null && x.From <= today && x.To >= today).ToListAsync(ct))
            blocks.Add(new(ReadinessRules.DriverLeave, $"السائق {driver.Name} في {x.Kind} من {ReadinessRules.Day(x.From)} إلى {ReadinessRules.Day(x.To)}", false, x.Kind, x.Id));
        var l = await LimitsAsync(ct);
        foreach (var (t, p) in await OpenTripsAsync(vehicleId, null, null, l, ct))
        {
            if (t.DriverId == driverId) continue;
            var name = await db.Drivers.Where(d => d.Id == t.DriverId).Select(d => d.Name).FirstOrDefaultAsync(ct);
            if (TripPhases.IsRunningStatus(t.Status))
                blocks.Add(new(ReadinessRules.RunningConflict, $"المركبة {vehicle.Plate} في رحلة جارية {t.No} («{TripWorkflow.Label(t.Status)}») مع السائق {name}؛ انقل الرحلة من «نقل الطلب» بدل تغيير الإسناد", false, t.No, t.Id));
            else warnings.Add($"المركبة {vehicle.Plate} لديها حجز {t.No} باسم السائق {name}.");
        }
        return new(blocks, warnings);
    }

    public static string Message(string prefix, IReadOnlyList<ReadinessIssue> blocks) =>
        $"{prefix}: {string.Join("، ", blocks.Select(b => b.Text))}." + (blocks.All(b => b.Overridable)
            ? " للإسناد رغم ذلك اكتب سبب التجاوز."
            : " لا يقبل هذا المانع التجاوز؛ عالج السبب أولًا.");

    /// <summary>
    /// Refuses when blocked, unless every cause is overridable by policy, a reason is written and the user may override (Ops:Edit).
    /// Returns the overridden causes (empty when nothing was blocked), to be audited with <see cref="AuditOverride"/>.
    /// </summary>
    public static List<ReadinessIssue> Enforce(Actor a, ReadinessResult r, string? overrideReason, string prefix)
    {
        if (!r.Blocked) return [];
        var reason = string.IsNullOrWhiteSpace(overrideReason) ? null : overrideReason.Trim();
        if (reason is null || r.Blocks.Any(b => !b.Overridable)) throw new ReadinessBlockedException(Message(prefix, r.Blocks), r.Blocks);
        if (!a.Can(Section.Ops, PermissionLevel.Edit)) throw new ForbiddenException();
        if (reason.Length < 3) throw new DomainException("اكتب سبب التجاوز بوضوح (3 أحرف على الأقل).");
        return r.Blocks;
    }

    /// <summary>Audit action for an override: document-only overrides keep their historical name.</summary>
    public static string OverrideAction(IReadOnlyList<ReadinessIssue> issues) =>
        issues.All(i => i.Code == ReadinessRules.DocExpired) ? "تجاوز جاهزية الوثائق" : "تجاوز موانع الإسناد";

    public void AuditOverride(Actor a, string entity, Guid id, string reason, IReadOnlyList<ReadinessIssue> issues)
    {
        if (issues.Count == 0) return;
        audit.Write(a, entity, id, OverrideAction(issues), $"{reason.Trim()} — {string.Join("، ", issues.Select(i => i.Text))}");
    }
}
