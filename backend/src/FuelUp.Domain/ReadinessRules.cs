using System.Globalization;

namespace FuelUp.Domain;

/// <summary>
/// Thresholds of the trip classification (settings, with these defaults):
/// a booking still «بانتظار التحميل» <see cref="WaitingHours"/> after its scheduled time (ETA, or creation when none) is stale;
/// a running trip with no activity for <see cref="RunningHours"/> is stale; a trip unloaded but not approved for <see cref="ApprovalDays"/> is stale.
/// <see cref="SlotHours"/> is how long a scheduled trip occupies the truck and the driver before its ETA (loading → arrival).
/// </summary>
public record StaleLimits(int WaitingHours = 48, int RunningHours = 72, int ApprovalDays = 3, int SlotHours = 8)
{
    public static readonly StaleLimits Default = new();
}

/// <summary>One trip as seen by the readiness rules: its phase, why it is stale, and the time it occupies the truck and the driver.</summary>
public record TripPhaseInfo(string Phase, string Label, string? StaleReason, DateTimeOffset? WindowStart, DateTimeOffset? WindowEnd);

/// <summary>
/// «تصنيف الرحلات»: every trip is in exactly one phase.
///  • running  — رحلة جارية: loaded, en route, arrived, unloading;
///  • upcoming — حجز قادم: assigned and waiting to load, scheduled time not long past;
///  • awaiting — بانتظار الاعتماد: unloading finished, waiting for approval or a review decision;
///  • stale    — رحلة قديمة تحتاج إغلاقًا: still open long after it should have moved (see <see cref="StaleLimits"/>);
///  • closed   — مغلقة: approved or cancelled.
/// </summary>
public static class TripPhases
{
    public const string Running = "running", Upcoming = "upcoming", Awaiting = "awaiting", Stale = "stale", Closed = "closed";
    public static readonly string[] All = [Running, Upcoming, Awaiting, Stale, Closed];

    public static string Label(string phase) => phase switch
    {
        Running => "رحلة جارية",
        Upcoming => "حجز قادم",
        Awaiting => "بانتظار الاعتماد",
        Stale => "رحلة قديمة تحتاج إغلاقًا",
        Closed => "مغلقة",
        _ => phase,
    };

    public static bool IsRunningStatus(TripStatus s) => s is TripStatus.Loaded or TripStatus.EnRoute or TripStatus.Arrived or TripStatus.Unloading;

    /// <summary>Last thing that happened on the trip (loading, departure, arrival, unloading, delivery), or its creation.</summary>
    public static DateTimeOffset LastActivity(Trip t)
    {
        var times = new List<DateTimeOffset> { t.CreatedAt };
        if (t.Loading is { } l) times.Add(l.At);
        if (t.DepartedAt is { } d) times.Add(d);
        foreach (var x in t.Deliveries)
        {
            times.Add(x.ArrivedAt);
            if (x.UnloadStartAt is { } u) times.Add(u);
            if (x.SubmittedAt is { } s) times.Add(s);
        }
        foreach (var h in t.Handovers) times.Add(h.At);
        return times.Max();
    }

    /// <summary>When the trip finished unloading (last submitted delivery), for the approval age.</summary>
    public static DateTimeOffset? UnloadedAt(Trip t) => t.Deliveries.Where(d => d.SubmittedAt != null).Select(d => d.SubmittedAt).Max();

    public static TripPhaseInfo Of(Trip t, DateTimeOffset now, StaleLimits l)
    {
        static string H(double hours) => hours >= 48 ? Count((int)Math.Floor(hours / 24), "يوم واحد", "يومين", "أيام", "يومًا") : Count((int)Math.Floor(hours), "ساعة واحدة", "ساعتين", "ساعات", "ساعة");
        var slot = TimeSpan.FromHours(l.SlotHours);
        switch (t.Status)
        {
            case TripStatus.Approved or TripStatus.Cancelled:
                return new(Closed, Label(Closed), null, null, null);
            case TripStatus.WaitingLoad:
            {
                var at = t.Eta ?? t.CreatedAt;
                var (ws, we) = t.Eta is { } eta ? (eta - slot, eta) : ((DateTimeOffset?)null, (DateTimeOffset?)null);
                var late = (now - at).TotalHours;
                if (late > l.WaitingHours)
                    return new(Stale, Label(Stale), t.Eta != null
                        ? $"بانتظار التحميل منذ {H(late)} بعد موعدها المجدول"
                        : $"بانتظار التحميل منذ {H(late)} دون تحميل", ws, we);
                return new(Upcoming, Label(Upcoming), null, ws, we);
            }
            case TripStatus.AwaitingApproval or TripStatus.UnderReview:
            {
                var done = UnloadedAt(t) ?? LastActivity(t);
                var age = (now - done).TotalHours;
                if (age > l.ApprovalDays * 24)
                    return new(Stale, Label(Stale), $"{(t.Status == TripStatus.UnderReview ? "تحت المراجعة" : "سُلّمت ولم تُعتمد")} منذ {H(age)}", null, null);
                return new(Awaiting, Label(Awaiting), null, null, null);
            }
            default:   // running
            {
                var last = LastActivity(t);
                var start = t.Loading?.At ?? t.CreatedAt;
                var end = t.Eta is { } e && e > start ? e : start + slot;
                if (end < now) end = now;   // a running trip keeps the truck and the driver until it is unloaded
                var idle = (now - last).TotalHours;
                if (idle > l.RunningHours)
                    return new(Stale, Label(Stale), $"«{TripWorkflow.Label(t.Status)}» دون أي حركة منذ {H(idle)}", start, end);
                return new(Running, Label(Running), null, start, end);
            }
        }
    }

    /// <summary>Arabic count: 1 → «يوم واحد», 2 → «يومين», 3–10 → «3 أيام», more → «11 يومًا».</summary>
    public static string Count(int n, string one, string two, string few, string many) => n switch
    {
        1 => one, 2 => two, >= 3 and <= 10 => $"{n.ToString(CultureInfo.InvariantCulture)} {few}", _ => $"{n.ToString(CultureInfo.InvariantCulture)} {many}",
    };

    /// <summary>The time a new trip would occupy: the <see cref="StaleLimits.SlotHours"/> before its ETA. No ETA → not scheduled (no window).</summary>
    public static (DateTimeOffset Start, DateTimeOffset End)? NewWindow(DateTimeOffset? eta, StaleLimits l) =>
        eta is { } e ? (e - TimeSpan.FromHours(l.SlotHours), e) : null;

    public static bool Overlaps(DateTimeOffset aStart, DateTimeOffset aEnd, DateTimeOffset bStart, DateTimeOffset bEnd) => aStart < bEnd && bStart < aEnd;
}

/// <summary>Labels and rules of the fleet readiness checks applied to dispatch, trip creation, handover and truck assignment.</summary>
public static class ReadinessRules
{
    // issue codes (stable, used by the web forms and the tests)
    public const string VehicleStatusCode = "vehicle-status", Maintenance = "maintenance", DriverLeave = "driver-leave", DocExpired = "doc-expired",
        RunningConflict = "running-conflict", BookingConflict = "booking-conflict";

    /// <summary>Policy: which blocks an operations editor may override with a written reason (audited). The others must be fixed first.</summary>
    public static bool Overridable(string code) => code is Maintenance or DocExpired or BookingConflict;

    public static string StatusLabel(VehicleStatus s) => s switch
    {
        VehicleStatus.Active => "في الخدمة",
        VehicleStatus.Suspended => "موقوفة",
        VehicleStatus.OutOfService => "خارج الخدمة",
        _ => s.ToString(),
    };

    public static string Day(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
}
