using System.ComponentModel.DataAnnotations;
using System.Globalization;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

// «دورة التشغيل الموحّدة» part 2 (docs/OPS-CYCLE.md): «تشغيل الموقع» and «مركز معالجة التعثر».

/// <summary>Resolve a disruption: reassign (vehicle + its driver), reschedule (new ETA), or accept the delay. A written note is always required.</summary>
public record ResolveInput([Required, RegularExpression("^(reassign|reschedule|accept-delay)$")] string Action, Guid? VehicleId, Guid? DriverId, DateTimeOffset? Eta,
    [Required, StringLength(1000, MinimumLength = 3)] string Note, [StringLength(500)] string? OverrideReason = null);

/// <summary>Times and quantities in the company's time zone, with Arabic day names (Gregorian, Latin digits).</summary>
public sealed class OpsClock(TimeZoneInfo tz)
{
    private static readonly string[] Days = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
    public DateTime Local(DateTimeOffset t) => TimeZoneInfo.ConvertTime(t, tz).DateTime;
    /// <summary>«الخميس 2026-12-17 18:30».</summary>
    public string When(DateTimeOffset? t) => t is { } x ? $"{Days[(int)Local(x).DayOfWeek]} {Local(x).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)}" : "—";
    public string Hm(DateTimeOffset t) => Local(t).ToString("HH:mm", CultureInfo.InvariantCulture);
    public static string Qty(decimal v) => v.ToString("#,0", CultureInfo.InvariantCulture);
    public static string Dur(double hours)
    {
        var m = (int)Math.Round(Math.Abs(hours) * 60);
        if (m < 60) return Min(m);
        var (h, r) = (m / 60, m % 60);
        var hs = TripPhases.Count(h, "ساعة", "ساعتين", "ساعات", "ساعة");
        return r == 0 ? hs : $"{hs} و{Min(r)}";
        static string Min(int n) => TripPhases.Count(n, "دقيقة", "دقيقتين", "دقائق", "دقيقة");
    }
}

/// <summary>A reason a trip is in the disruption center: late, its truck out of service / in the workshop, or a readiness block.</summary>
public record DisruptionReason(string Type, string Code, string Text);

public sealed class Disruption
{
    public required Trip Trip { get; init; }
    public CustomerOrder? Order { get; init; }
    public Customer? Site { get; init; }
    public Station? Station { get; init; }
    public List<DisruptionReason> Reasons { get; } = [];
    public bool Blocked => Reasons.Any(r => r.Type != "late");
    public DateTimeOffset? RevisedEta { get; set; }
    public string EtaBasis { get; set; } = "";
    public double RouteHours { get; set; }
    public string RouteBasis { get; set; } = "";
    public SiteTank? Tank { get; set; }
    public string? TankNote { get; set; }
    public UsageRate? Rate { get; set; }
    public TankImpact? Impact { get; set; }
    public string Severity { get; set; } = "medium";
    public string Key { get; set; } = "";
    public AuditEntry? Accepted { get; set; }
    public List<object>? Alternatives { get; set; }
    public List<object>? Excluded { get; set; }
    public string? AlternativesNote { get; set; }
}

/// <summary>
/// «مركز معالجة التعثر»: detects, among the open trips (old «رحلة قديمة تحتاج إغلاقًا» bookings excluded — they have their own close-out):
///  (a) late trips: not loaded although the time to load and drive to the site has passed (ETA − route time + grace), or past the ETA + grace;
///      loaded / en route and past the ETA + grace;
///  (b) the truck «موقوفة» / «خارج الخدمة» or with an open work order;
///  (c) readiness blocks on a scheduled trip: driver on leave, expired mandatory document (unless that very block was overridden at dispatch).
/// For each: the order and the site, the revised arrival, what it does to the site tank, and eligible alternatives (truck + its driver that pass
/// <see cref="ReadinessService"/> for the new window with no block at all), with arrival difference, capacity fit and price basis.
/// Nothing is decided automatically: the decision is POST /api/disruptions/{tripId}/resolve (Assign: Edit).
/// </summary>
public class DisruptionService(FuelUpDb db, ReadinessService readiness, TankLedger tanks)
{
    public static readonly TimeSpan Grace = TimeSpan.FromMinutes(30);
    public const string AcceptAction = "قبول تأخير الرحلة";
    private static readonly TripStatus[] Watched = [TripStatus.WaitingLoad, TripStatus.Loaded, TripStatus.EnRoute];
    private readonly Dictionary<Guid, (UsageRate Rate, DateTimeOffset? First)> rates = new();
    private readonly Dictionary<Guid, (double Lat, double Lng, DateTimeOffset At)?> positions = new();

    public static string SeverityLabel(string s) => s switch { "critical" => "حرج", "high" => "مرتفع", _ => "متوسط" };
    public static string TypeLabel(string t) => t switch { "late" => "تأخر", "vehicle" => "الشاحنة خارج الخدمة أو في الصيانة", _ => "مانع جاهزية" };

    /// <summary>Usage rate of a tank: planned vs the actual average of its «صرف» movements over the last 14 days.</summary>
    public async Task<UsageRate> RateAsync(SiteTank t, DateTimeOffset now, CancellationToken ct = default)
    {
        if (rates.TryGetValue(t.Id, out var c)) return c.Rate;
        var from = now.AddDays(-TankProjection.HistoryDays);
        var issues = await db.TankMovements.Where(m => m.TankId == t.Id && m.Kind == TankMovementKind.Issue && m.At >= from).Select(m => new { m.At, m.Qty }).ToListAsync(ct);
        var first = await db.TankMovements.Where(m => m.TankId == t.Id).OrderBy(m => m.At).Select(m => (DateTimeOffset?)m.At).FirstOrDefaultAsync(ct);
        var (actual, days) = TankProjection.ActualDaily(issues.Select(i => (i.At, i.Qty)), first, now);
        var r = TankProjection.Rate(t.DailyUsage, actual, days);
        rates[t.Id] = (r, first);
        return r;
    }

    /// <summary>Last GPS position of a truck in the last 12 hours (null: unknown).</summary>
    public async Task<(double Lat, double Lng, DateTimeOffset At)?> PositionAsync(Guid? vehicleId, DateTimeOffset now, CancellationToken ct = default)
    {
        if (vehicleId is not { } v) return null;
        if (positions.TryGetValue(v, out var p)) return p;
        var since = now.AddHours(-12);
        var g = await db.GpsPoints.Where(x => x.VehicleId == v && x.At >= since && x.At <= now.AddMinutes(5)).OrderByDescending(x => x.At).Select(x => new { x.Lat, x.Lng, x.At }).FirstOrDefaultAsync(ct);
        var res = g is null ? ((double, double, DateTimeOffset)?)null : (g.Lat, g.Lng, g.At);
        positions[v] = res;
        return res;
    }

    /// <summary>Loading plus the drive from the filling station to the site; the booking slot when a coordinate is missing.</summary>
    public static (double Hours, string Basis) Route(Station? s, Customer? c, StaleLimits l)
    {
        if (s?.Lat is { } sl && s.Lng is { } sg && c?.Lat is { } cl && c.Lng is { } cg)
        {
            var km = Travel.Km(sl, sg, cl, cg);
            var drive = Travel.DriveHours(km);
            return (Travel.LoadHours + drive, $"تحميل {OpsClock.Dur(Travel.LoadHours)} + طريق {Math.Round(km * Travel.RoadFactor):0} كم ({OpsClock.Dur(drive)}) من {s.Name}");
        }
        return (l.SlotHours, $"مدة الحجز الافتراضية {l.SlotHours} ساعات (لا توجد إحداثيات لموقع التعبئة أو الموقع)");
    }

    /// <summary>Drive from the truck's last position to the filling station (0 and flagged when the position is unknown).</summary>
    public async Task<(double Hours, bool Known, string Note)> PositioningAsync(Guid vehicleId, Station? s, DateTimeOffset now, OpsClock clock, CancellationToken ct = default)
    {
        var p = await PositionAsync(vehicleId, now, ct);
        if (p is not { } pos || s?.Lat is not { } sl || s.Lng is not { } sg)
            return (0, false, "لا يوجد موقع حديث للشاحنة؛ يُفترض أنها عند موقع التعبئة");
        var km = Travel.Km(pos.Lat, pos.Lng, sl, sg);
        var h = km < 2 ? 0 : Travel.DriveHours(km);
        return (h, true, h == 0 ? $"عند موقع التعبئة (آخر موقع {clock.Hm(pos.At)})" : $"على بعد {Math.Round(km * Travel.RoadFactor):0} كم من موقع التعبئة ({OpsClock.Dur(h)}، آخر موقع {clock.Hm(pos.At)})");
    }

    private static string KeyOf(Trip t, IEnumerable<DisruptionReason> reasons) =>
        $"{string.Join(",", reasons.Select(r => r.Code).Distinct().Order())}|{t.Eta?.ToUnixTimeSeconds()}|{t.VehicleId}|{t.DriverId}";

    /// <summary>The disruptions now, optionally for one site or one trip; with <paramref name="alternatives"/> the eligible replacements too.</summary>
    public async Task<List<Disruption>> DetectAsync(Actor a, OpsClock clock, Guid? siteId = null, Guid? tripId = null, bool alternatives = false, CancellationToken ct = default)
    {
        var now = DateTimeOffset.UtcNow;
        var l = await readiness.LimitsAsync(ct);
        var q = db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers).Where(t => Watched.Contains(t.Status));
        if (siteId is { } sid) q = q.Where(t => t.CustomerId == sid);
        if (tripId is { } tid) q = q.Where(t => t.Id == tid);
        var trips = (await q.OrderBy(t => t.Eta).ThenBy(t => t.CreatedAt).ToListAsync(ct)).Where(t => TripPhases.Of(t, now, l).Phase != TripPhases.Stale).ToList();
        if (trips.Count == 0) return [];
        var ids = trips.Select(t => t.Id).ToList();
        var customers = await db.Customers.Where(c => trips.Select(t => t.CustomerId).Contains(c.Id)).ToDictionaryAsync(c => c.Id, ct);
        var stations = await db.Stations.Where(s => trips.Select(t => t.StationId).Contains(s.Id)).ToDictionaryAsync(s => s.Id, ct);
        var oids = trips.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).ToList();
        var orders = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, ct);
        var overrides = (await db.Audit.Where(x => x.Entity == "trip" && ids.Contains(x.EntityId) && (x.Action == "تجاوز جاهزية الوثائق" || x.Action == "تجاوز موانع الإسناد"))
            .Select(x => new { x.EntityId, x.Detail }).ToListAsync(ct)).ToLookup(x => x.EntityId, x => x.Detail ?? "");
        var accepts = (await db.Audit.Where(x => x.Entity == "trip" && ids.Contains(x.EntityId) && x.Action == AcceptAction).OrderByDescending(x => x.At).ToListAsync(ct)).ToLookup(x => x.EntityId);

        var res = new List<Disruption>();
        foreach (var t in trips)
        {
            var d = new Disruption { Trip = t, Order = t.OrderId is { } o ? orders.GetValueOrDefault(o) : null, Site = customers.GetValueOrDefault(t.CustomerId), Station = stations.GetValueOrDefault(t.StationId) };
            (d.RouteHours, d.RouteBasis) = Route(d.Station, d.Site, l);
            var label = TripWorkflow.Label(t.Status);
            if (t.Status == TripStatus.WaitingLoad && t.Eta is { } eta)
            {
                var loadBy = eta - TimeSpan.FromHours(d.RouteHours);
                if (now > eta + Grace)
                    d.Reasons.Add(new("late", "late-eta", $"مضى موعد الوصول {clock.When(eta)} منذ {OpsClock.Dur((now - eta).TotalHours)} ولم تُحمَّل الشاحنة بعد"));
                else if (now > loadBy + Grace)
                    d.Reasons.Add(new("late", "late-load", $"لم تُحمَّل بعد؛ كان يجب أن يبدأ التحميل قبل {clock.Hm(loadBy)} لتصل في موعدها {clock.Hm(eta)} (مدة الرحلة المقدّرة {OpsClock.Dur(d.RouteHours)})"));
            }
            else if (t.Status is TripStatus.Loaded or TripStatus.EnRoute && t.Eta is { } e2 && now > e2 + Grace)
                d.Reasons.Add(new("late", "late-running", $"«{label}» وتجاوزت موعد الوصول {clock.When(e2)} بـ {OpsClock.Dur((now - e2).TotalHours)}"));

            if (t.VehicleId != null || t.Status == TripStatus.WaitingLoad)
            {
                var p = TripPhases.Of(t, now, l);
                var window = p.WindowStart is { } ws && p.WindowEnd is { } we ? (ws, we) : ((DateTimeOffset, DateTimeOffset)?)null;
                var check = await readiness.CheckAsync(t.VehicleId, t.Status == TripStatus.WaitingLoad ? t.DriverId : null, window, t.Id, ct: ct);
                foreach (var b in check.Blocks)
                {
                    if (overrides[t.Id].Any(o => o.Contains(b.Text))) continue;   // overridden at dispatch with a written reason: not new
                    if (b.Code is ReadinessRules.VehicleStatusCode or ReadinessRules.Maintenance) d.Reasons.Add(new("vehicle", b.Code, b.Text));
                    else if (t.Status == TripStatus.WaitingLoad && b.Code is ReadinessRules.DriverLeave or ReadinessRules.DocExpired) d.Reasons.Add(new("readiness", b.Code, b.Text));
                }
            }
            if (d.Reasons.Count == 0) continue;

            // the revised arrival of the current plan
            if (d.Blocked)
            {
                d.RevisedEta = null;
                d.EtaBasis = "لا يُتوقع وصول بالشاحنة والسائق الحاليين قبل معالجة المانع";
            }
            else if (t.Status == TripStatus.WaitingLoad)
            {
                var (ph, known, note) = t.VehicleId is { } vid ? await PositioningAsync(vid, d.Station, now, clock, ct) : (0, false, "لا توجد شاحنة على الرحلة");
                var est = now.AddHours(ph + d.RouteHours);
                d.RevisedEta = t.Eta is { } e && e > est ? e : est;
                d.EtaBasis = $"إن بدأت الآن: {note}؛ ثم {d.RouteBasis}" + (known ? "" : " — تقدير متفائل");
            }
            else
            {
                var pos = await PositionAsync(t.VehicleId, now, ct);
                if (pos is { } g && d.Site?.Lat is { } cl && d.Site.Lng is { } cg)
                {
                    var km = Travel.Km(g.Lat, g.Lng, cl, cg);
                    d.RevisedEta = now.AddHours(Travel.DriveHours(km));
                    d.EtaBasis = $"من آخر موقع للشاحنة ({clock.Hm(g.At)}) على بعد {Math.Round(km * Travel.RoadFactor):0} كم من الموقع";
                }
                else { d.RevisedEta = now.AddHours(1); d.EtaBasis = "لا يوجد موقع حديث للشاحنة؛ يُفترض الوصول خلال ساعة"; }
            }

            // the site tank
            var (tankId, why) = await tanks.ResolveAsync(t, ct);
            d.Tank = tankId is { } tk ? await db.SiteTanks.FirstOrDefaultAsync(x => x.Id == tk, ct) : null;
            d.TankNote = why;
            if (d.Tank is { } tank && a.Can(Section.Sites))
            {
                d.Rate = await RateAsync(tank, now, ct);
                d.Impact = TankProjection.Impact(tank.Balance, tank.SafetyLevel, d.Rate.PerDay, now, d.RevisedEta);
            }
            var soon = d.Impact is { BelowSafetyAt: { } bs } && bs < now.AddHours(72);
            d.Severity = d.Impact is { BelowSafetyBeforeArrival: true } && (d.RevisedEta != null || soon) ? "critical" : d.Blocked ? "high" : "medium";
            d.Key = KeyOf(t, d.Reasons);
            d.Accepted = accepts[t.Id].FirstOrDefault(x => x.NewValue == d.Key);
            if (alternatives) await AlternativesAsync(a, d, now, l, clock, ct);
            res.Add(d);
        }
        return res.OrderBy(d => d.Accepted != null).ThenBy(d => d.Severity switch { "critical" => 0, "high" => 1, _ => 2 }).ThenBy(d => d.RevisedEta ?? DateTimeOffset.MaxValue).ToList();
    }

    /// <summary>The arrival a replacement truck (with its assigned driver) would make if it started now: positioning + loading + road.</summary>
    public async Task<(DateTimeOffset Arrival, double Positioning, bool Known, string Note)> EstimateAsync(Guid vehicleId, Disruption d, DateTimeOffset now, OpsClock clock, CancellationToken ct = default)
    {
        var (ph, known, note) = await PositioningAsync(vehicleId, d.Station, now, clock, ct);
        return (now.AddHours(ph + d.RouteHours), ph, known, note);
    }

    private async Task AlternativesAsync(Actor a, Disruption d, DateTimeOffset now, StaleLimits l, OpsClock clock, CancellationToken ct)
    {
        var t = d.Trip;
        if (t.Status != TripStatus.WaitingLoad)
        {
            d.Alternatives = []; d.Excluded = [];
            d.AlternativesNote = "الحمولة على الشاحنة: يتم النقل لسائق أو شاحنة أخرى من «نقل الطلب» في صفحة الرحلة بقراءة العداد والمتبقي.";
            return;
        }
        var pairs = await (from asg in db.VehicleAssignments
                           join v in db.Vehicles on asg.VehicleId equals v.Id
                           join dr in db.Drivers on asg.DriverId equals dr.Id
                           where asg.To == null && asg.DriverId != null && v.Id != t.VehicleId
                           orderby v.Plate
                           select new { v.Id, v.Plate, v.Capacity, v.Status, DriverId = dr.Id, DriverName = dr.Name }).ToListAsync(ct);
        var qty = OrderRules.Planned(t);
        var rate = t.Rate ?? d.Order?.TransportRatePerLiter;
        var money = a.Can(Section.Costs);
        var priceBasis = rate is null ? "لا يوجد سعر نقل على الرحلة أو الطلب" : $"نفس سعر نقل {(t.Rate != null ? "الرحلة" : "الطلب")}؛ لا يوجد سعر مختلف مسجّل لهذه الشاحنة أو الناقل";
        List<(object View, bool Fits, bool Known, DateTimeOffset At)> ok = [];
        List<object> blocked = [];
        foreach (var p in pairs)
        {
            var (arrival, ph, known, note) = await EstimateAsync(p.Id, d, now, clock, ct);
            var check = await readiness.CheckAsync(p.Id, p.DriverId, TripPhases.NewWindow(arrival, l), t.Id, ct: ct);
            if (check.Blocked)
            {
                blocked.Add(new { vehicleId = p.Id, p.Plate, driverId = p.DriverId, driverName = p.DriverName, blocks = check.Blocks });
                continue;
            }
            var fits = p.Capacity >= qty;
            decimal? balanceAt = d.Tank is { } tk && d.Rate is { } r ? TankProjection.BalanceAt(tk.Balance, r.PerDay, now, arrival) : null;
            ok.Add((new
            {
                vehicleId = p.Id, p.Plate, driverId = p.DriverId, driverName = p.DriverName, capacity = p.Capacity, fits,
                capacityNote = fits ? $"السعة {OpsClock.Qty(p.Capacity)} تكفي {OpsClock.Qty(qty)}" : $"السعة {OpsClock.Qty(p.Capacity)} أقل من {OpsClock.Qty(qty)}: يلزم رحلة إضافية بـ {OpsClock.Qty(qty - p.Capacity)}",
                positionKnown = known, positionNote = note, positioningHours = ph, routeHours = d.RouteHours,
                arrival, arrivalText = clock.When(arrival),
                diffMinutes = d.RevisedEta is { } re ? (int?)Math.Round((arrival - re).TotalMinutes) : null,
                diffText = d.RevisedEta is { } re2 ? (arrival < re2 ? $"أبكر بـ {OpsClock.Dur((re2 - arrival).TotalHours)}" : arrival > re2 ? $"أبطأ بـ {OpsClock.Dur((arrival - re2).TotalHours)}" : "في الموعد نفسه") : "الخطة الحالية بلا وصول متوقع",
                tankAtArrival = balanceAt, belowSafetyAtArrival = balanceAt is { } bb && d.Tank is { } tk2 && bb < tk2.SafetyLevel,
                price = new { rate = money ? rate : null, diff = money ? (decimal?)0 : null, basis = priceBasis },
                warnings = check.Warnings,
            }, fits, known, arrival));
        }
        d.Alternatives = ok.OrderByDescending(x => x.Fits).ThenByDescending(x => x.Known).ThenBy(x => x.At).Take(8).Select(x => x.View).ToList();
        d.Excluded = blocked.Take(10).ToList();
        d.AlternativesNote = ok.Count == 0 ? "لا توجد شاحنة وسائق يجتازان فحوص الجاهزية للموعد المطلوب." : $"{ok.Count} بديل مؤهل، {blocked.Count} مستبعد لموانع الجاهزية";
    }

    public object View(Disruption d, Actor a, OpsClock clock)
    {
        var t = d.Trip; var s = t.Snapshot;
        var acceptedBy = d.Accepted?.UserId is { } u ? db.Users.Where(x => x.Id == u).Select(x => x.DisplayName).FirstOrDefault() : null;
        return new
        {
            tripId = t.Id, tripNo = t.No, status = t.Status, statusLabel = TripWorkflow.Label(t.Status), severity = d.Severity, severityLabel = SeverityLabel(d.Severity),
            reasons = d.Reasons.Select(r => new { r.Type, typeLabel = TypeLabel(r.Type), r.Code, r.Text }),
            plannedEta = t.Eta, plannedEtaText = clock.When(t.Eta), revisedEta = d.RevisedEta, revisedEtaText = clock.When(d.RevisedEta), etaBasis = d.EtaBasis,
            routeHours = d.RouteHours, routeBasis = d.RouteBasis, blocked = d.Blocked,
            vehicleId = t.VehicleId, plate = s?.Plate, driverId = t.DriverId, driverName = s?.DriverName, qty = OrderRules.Planned(t), t.Product,
            station = d.Station?.Name,
            order = d.Order is { } o ? new { o.Id, o.No, o.QtyRequested, status = o.Status, statusLabel = OrderRules.StatusLabel(o.Status), o.CustomerRef, priority = OrderRules.PriorityLabel(o.Priority) } : null,
            site = d.Site is { } c ? new { c.Id, c.Name, c.Project, c.Site } : null,
            tank = d.Tank is { } tk && a.Can(Section.Sites) ? new
            {
                tk.Id, tk.Name, tk.Balance, tk.SafetyLevel, tk.Capacity, rate = d.Rate,
                impact = d.Impact is { } im ? new
                {
                    im.BelowSafetyAt, belowSafetyText = clock.When(im.BelowSafetyAt), im.EmptyAt, emptyText = clock.When(im.EmptyAt), im.Arrival, im.BalanceAtArrival,
                    im.BelowSafetyBeforeArrival, im.ShortBelowSafety, im.HoursBelowSafety, im.EmptyBeforeArrival, text = ImpactText(tk, im, t.No, clock),
                } : null,
            } : null,
            tankNote = d.Tank is null ? d.TankNote : a.Can(Section.Sites) ? null : "أثر الخزان يظهر لمن لديه صلاحية «المواقع والخزانات»",
            key = d.Key,
            accepted = d.Accepted is { } ac ? new { ac.At, by = acceptedBy, note = ac.Detail } : null,
            alternatives = d.Alternatives, excluded = d.Excluded, alternativesNote = d.AlternativesNote,
            canResolve = a.Can(Section.Assign, PermissionLevel.Edit),
        };
    }

    public static string ImpactText(SiteTank tk, TankImpact im, string tripNo, OpsClock clock)
    {
        if (tk.Balance <= tk.SafetyLevel) return $"«{tk.Name}» تحت حد الأمان الآن ({OpsClock.Qty(tk.Balance)} من {OpsClock.Qty(tk.SafetyLevel)}).";
        if (im.Arrival is null)
            return im.BelowSafetyAt is { } b ? $"سينخفض «{tk.Name}» تحت حد الأمان {clock.When(b)} وينفد {clock.When(im.EmptyAt)}، ولا وصول متوقع للرحلة {tripNo}." : $"لا استهلاك مسجّل لـ«{tk.Name}».";
        if (im.BelowSafetyBeforeArrival)
            return $"سينخفض «{tk.Name}» تحت حد الأمان {clock.When(im.BelowSafetyAt)} قبل وصول {tripNo} المتوقع {clock.When(im.Arrival)}"
                   + $" بـ {OpsClock.Dur(im.HoursBelowSafety ?? 0)}؛ الرصيد عند الوصول {OpsClock.Qty(im.BalanceAtArrival ?? 0)} (أقل من الحد بـ {OpsClock.Qty(im.ShortBelowSafety ?? 0)})"
                   + (im.EmptyBeforeArrival ? $" وينفد الخزان {clock.When(im.EmptyAt)}." : ".");
        return $"يصل {tripNo} المتوقع {clock.When(im.Arrival)} و«{tk.Name}» فوق حد الأمان (الرصيد عند الوصول {OpsClock.Qty(im.BalanceAtArrival ?? 0)}).";
    }
}

/// <summary>
/// «تشغيل الموقع»: one customer site — its tanks (book vs sensor, usage, days of cover, projection against the next arrival), incoming shipments,
/// recipients, open approvals, the tank ledger with counts linked to the last receipt, and the cost per unit (Costs: View).
/// Every alert names its reason and the action available.
/// </summary>
public class SiteOverviewBuilder(FuelUpDb db, DisruptionService disruptions, TankLedger tanks, ReadinessService readiness)
{
    private static readonly TimeSpan SensorStale = TimeSpan.FromHours(6);

    private static string NextActor(Trip t, string? driver) => t.Status switch
    {
        TripStatus.WaitingLoad => $"السائق {driver}: التحميل من موقع التعبئة",
        TripStatus.Loaded => $"السائق {driver}: الانطلاق",
        TripStatus.EnRoute => $"السائق {driver}: الوصول إلى الموقع",
        TripStatus.Arrived or TripStatus.Unloading => $"السائق {driver} والمستلم: التفريغ وسند الاستلام",
        TripStatus.AwaitingApproval => "المعتمد: اعتماد الرحلة",
        TripStatus.UnderReview => "المعتمد: قرار المراجعة",
        _ => "—",
    };

    public async Task<object> BuildAsync(Actor a, Customer c, CancellationToken ct = default, int ledgerTake = 200)
    {
        var now = DateTimeOffset.UtcNow;
        var company = await CompanySettings.GetAsync(db, ct);
        var clock = new OpsClock(CompanySettings.Zone(company));
        var unit = CompanySettings.UnitLabel(company.VolumeUnit);
        var canEdit = a.Can(Section.Sites, PermissionLevel.Edit);
        var seeTrips = a.Can(Section.Ops);
        var siteTanks = await db.SiteTanks.Where(t => t.CustomerId == c.Id).OrderByDescending(t => t.IsActive).ThenBy(t => t.Name).ToListAsync(ct);
        var open = await db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers)
            .Where(t => t.CustomerId == c.Id && t.Status != TripStatus.Approved && t.Status != TripStatus.Cancelled).OrderBy(t => t.Eta).ThenBy(t => t.CreatedAt).ToListAsync(ct);
        var dis = (await disruptions.DetectAsync(a, clock, siteId: c.Id, ct: ct)).ToDictionary(d => d.Trip.Id);
        var limits = await readiness.LimitsAsync(ct);

        // expected arrival of each open trip and its tank
        var arrivals = await ArrivalsAsync(open, dis, now, limits, ct);

        // tanks
        var tankViews = new List<object>(); var alerts = new List<object>();
        foreach (var tk in siteTanks)
        {
            var rate = await disruptions.RateAsync(tk, now, ct);
            var cover = TankProjection.DaysOfCover(tk.Balance, tk.SafetyLevel, rate.PerDay);
            var below = TankProjection.WhenReaches(tk.Balance, tk.SafetyLevel, rate.PerDay, now);
            var empty = TankProjection.WhenReaches(tk.Balance, 0, rate.PerDay, now);
            var (incoming, next, nextFirst) = Incoming(arrivals, dis, tk.Id);
            decimal? sensorDiff = tk.SensorReading is { } sr ? sr - tk.Balance : null;
            var sensorStale = tk.SensorAt is { } sa && now - sa > SensorStale;
            tankViews.Add(new
            {
                tk.Id, tk.Name, tk.Product, tk.Capacity, tk.SafetyLevel, tk.Balance, tk.IsActive, pct = tk.Capacity > 0 ? Math.Round(tk.Balance / tk.Capacity * 100, 1) : 0,
                sensor = tk.SensorId is null ? null : new { id = tk.SensorId, reading = tk.SensorReading, at = tk.SensorAt, atText = clock.When(tk.SensorAt), diff = sensorDiff, stale = sensorStale },
                plannedDaily = tk.DailyUsage, actualDaily = rate.Actual, actualDays = rate.ActualDays, rate = rate.PerDay, rateBasis = rate.BasisLabel,
                daysOfCover = cover, belowSafetyAt = below, belowSafetyText = clock.When(below), emptyAt = empty, emptyText = clock.When(empty),
                nextArrival = next.Trip is { } nt ? new { tripId = nt.Id, tripNo = nt.No, at = next.At, atText = clock.When(next.At), basis = next.Basis, qty = OrderRules.Planned(nt), late = next.Late } : null,
                incomingQty = incoming.Sum(x => OrderRules.Planned(x.Trip)),
            });
            if (!tk.IsActive) continue;

            var orderPrefill = new
            {
                customerId = c.Id, tankId = tk.Id, priority = below is { } bb && bb < now.AddHours(24) ? "Urgent" : "Scheduled",
                qty = Math.Max(1000, Math.Floor((tk.Capacity * 0.9m - tk.Balance) / 1000) * 1000), requestedTo = below,
                notes = $"شحنة إضافية لـ«{tk.Name}» — {c.Site}: الرصيد {OpsClock.Qty(tk.Balance)} {unit}، حد الأمان {OpsClock.Qty(tk.SafetyLevel)}",
            };
            object OrderAction() => new { kind = "order", label = "طلب شحنة إضافية", prefill = orderPrefill, allowed = a.Can(Section.Ops, PermissionLevel.Edit) };
            var risk = Classify(tk, below, next.Trip, next.At, now);
            if (risk?.Code == BelowSafety)
                alerts.Add(new
                {
                    level = "critical", code = "below-safety", tankId = tk.Id,
                    title = $"«{tk.Name}» تحت حد الأمان الآن",
                    reason = $"الرصيد الدفتري {OpsClock.Qty(tk.Balance)} {unit} وحد الأمان {OpsClock.Qty(tk.SafetyLevel)}" + (nextFirst.Trip is { } n0 ? $"؛ أقرب وصول {n0.No} {clock.When(nextFirst.At)}" : "؛ لا توجد شحنة قادمة"),
                    actions = new List<object> { OrderAction() },
                });
            else if (risk is not null && below is { } b)
            {
                if (risk.Value.Code == BelowBeforeArrival && next.Trip is { } n && next.At is { } at)
                {
                    var acts = new List<object>();
                    if (dis.ContainsKey(n.Id)) acts.Add(new { kind = "disruption", label = $"فتح {n.No} في مركز معالجة التعثر", tripId = n.Id, allowed = a.Can(Section.Ops) || a.Can(Section.Assign) });
                    acts.Add(OrderAction());
                    alerts.Add(new
                    {
                        level = "critical", code = "below-before-arrival", tankId = tk.Id, tripId = n.Id,
                        title = $"سينخفض «{tk.Name}» تحت حد الأمان {clock.When(b)} قبل وصول {n.No} المتوقع {clock.When(at)}",
                        reason = $"الرصيد {OpsClock.Qty(tk.Balance)} {unit} − حد الأمان {OpsClock.Qty(tk.SafetyLevel)} = {OpsClock.Qty(tk.Balance - tk.SafetyLevel)} تكفي {OpsClock.Dur((b - now).TotalHours)} بمعدل {OpsClock.Qty(rate.PerDay)}/يوم ({rate.BasisLabel})؛ "
                                 + $"وصول {n.No} {next.Basis}" + (dis.TryGetValue(n.Id, out var dd) ? $" — {dd.Reasons[0].Text}" : ""),
                        actions = acts,
                    });
                }
                else if (risk.Value.Code == NoArrival)
                {
                    var acts = new List<object>();
                    if (nextFirst.Trip is { } nb && dis.ContainsKey(nb.Id)) acts.Add(new { kind = "disruption", label = $"فتح {nb.No} في مركز معالجة التعثر", tripId = nb.Id, allowed = a.Can(Section.Ops) || a.Can(Section.Assign) });
                    acts.Add(OrderAction());
                    alerts.Add(new
                    {
                        level = risk.Value.Level, code = NoArrival, tankId = tk.Id,
                        title = $"سينخفض «{tk.Name}» تحت حد الأمان {clock.When(b)} ولا يوجد وصول مؤكد قبله",
                        reason = nextFirst.Trip is { } nf ? $"الرحلة {nf.No} بلا وصول متوقع: {nextFirst.Basis}" : "لا توجد رحلة مفتوحة إلى هذا الخزان",
                        actions = acts,
                    });
                }
            }
            if (sensorDiff is { } sd && Math.Abs(sd) > Math.Max(100, tk.Capacity * 0.01m))
                alerts.Add(new
                {
                    level = "warning", code = "sensor-diff", tankId = tk.Id,
                    title = $"فرق بين قراءة الحساس والرصيد الدفتري في «{tk.Name}»: {(sd > 0 ? "+" : "−")}{OpsClock.Qty(Math.Abs(sd))} {unit}",
                    reason = $"الحساس {OpsClock.Qty(tk.SensorReading!.Value)} ({clock.When(tk.SensorAt)}) والدفتر {OpsClock.Qty(tk.Balance)}؛ الحد المسموح {OpsClock.Qty(Math.Max(100, tk.Capacity * 0.01m))}",
                    actions = new List<object> { new { kind = "count", label = "تسجيل جرد", tankId = tk.Id, allowed = canEdit } },
                });
            if (sensorStale)
                alerts.Add(new
                {
                    level = "info", code = "sensor-stale", tankId = tk.Id,
                    title = $"قراءة حساس «{tk.Name}» قديمة",
                    reason = $"آخر قراءة {clock.When(tk.SensorAt)} (أكثر من {SensorStale.TotalHours:0} ساعات)",
                    actions = new List<object> { new { kind = "count", label = "تسجيل جرد يدوي", tankId = tk.Id, allowed = canEdit } },
                });
        }

        // incoming shipments
        var oids = open.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).ToList();
        var openOrders = await db.Orders.Where(o => o.CustomerId == c.Id && (o.Status == OrderStatus.New || o.Status == OrderStatus.Planned || o.Status == OrderStatus.InProgress)).OrderBy(o => o.RequestedTo).ToListAsync(ct);
        var orderNos = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No, ct);
        var tankNames = siteTanks.ToDictionary(t => t.Id, t => t.Name);
        var shipments = arrivals.Where(x => x.Trip.Status is not (TripStatus.AwaitingApproval or TripStatus.UnderReview)).Select(x => new
        {
            tripId = x.Trip.Id, tripNo = x.Trip.No, status = x.Trip.Status, statusLabel = TripWorkflow.Label(x.Trip.Status), orderId = x.Trip.OrderId,
            orderNo = x.Trip.OrderId is { } o ? orderNos.GetValueOrDefault(o) : null, qty = OrderRules.Planned(x.Trip), plannedEta = x.Trip.Eta, plannedEtaText = clock.When(x.Trip.Eta),
            expected = x.At, expectedText = clock.When(x.At), basis = x.Basis, disrupted = dis.ContainsKey(x.Trip.Id),
            disruption = dis.TryGetValue(x.Trip.Id, out var d) ? string.Join("، ", d.Reasons.Select(r => r.Text)) : null,
            driver = x.Trip.Snapshot?.DriverName, plate = x.Trip.Snapshot?.Plate, tank = x.TankId is { } ti ? tankNames.GetValueOrDefault(ti) : null,
            nextActor = NextActor(x.Trip, x.Trip.Snapshot?.DriverName),
        }).ToList();
        var orderTrips = await db.Trips.Include(t => t.Loading).Where(t => t.OrderId != null && openOrders.Select(o => o.Id).Contains(t.OrderId!.Value) && t.Status != TripStatus.Cancelled)
            .Select(t => new { t.OrderId, t.QtyRequested, Loaded = (decimal?)t.Loading!.Qty }).ToListAsync(ct);
        var orderRows = openOrders.Select(o =>
        {
            var planned = orderTrips.Where(t => t.OrderId == o.Id).Sum(t => t.Loaded ?? t.QtyRequested);
            var unplanned = Math.Max(0, o.QtyRequested - planned);
            return new
            {
                o.Id, o.No, o.QtyRequested, planned, unplanned, status = o.Status, statusLabel = OrderRules.StatusLabel(o.Status), o.RequestedTo, requestedToText = clock.When(o.RequestedTo),
                priority = OrderRules.PriorityLabel(o.Priority), nextActor = unplanned > 0 ? "مسؤول التشغيل: توزيع الكمية المتبقية على رحلات" : "تنفيذ الرحلات",
            };
        }).ToList();

        // open approvals and reviews for this site
        var awaiting = open.Where(t => t.Status is TripStatus.AwaitingApproval or TripStatus.UnderReview).Select(t => new
        {
            kind = t.Status == TripStatus.UnderReview ? "trip-review" : "trip-approval", id = t.Id, no = t.No,
            title = t.Status == TripStatus.UnderReview ? $"الرحلة {t.No} تحت المراجعة" : $"الرحلة {t.No} بانتظار الاعتماد",
            reason = t.Status == TripStatus.UnderReview ? t.ReviewReason ?? "تحتاج قرارًا مكتوبًا" : $"سُلّمت {clock.When(TripPhases.UnloadedAt(t))}",
            actor = "المعتمد", link = $"/trips/{t.Id}", allowed = a.Can(Section.Approve, PermissionLevel.Edit),
        }).Cast<object>().ToList();
        var reports = await db.FillReports.Where(r => (r.Status == FillReportStatus.Submitted || r.Status == FillReportStatus.NeedsReview) && db.Trips.Any(t => t.Id == r.TripId && t.CustomerId == c.Id))
            .OrderBy(r => r.StartedAt).Take(50).Select(r => new { r.Id, r.No, r.Status, r.TripNo, r.DriverName }).ToListAsync(ct);
        awaiting.AddRange(reports.Select(r => (object)new
        {
            kind = "fill-report", id = r.Id, no = r.No,
            title = r.Status == FillReportStatus.NeedsReview ? $"تقرير التعبئة {r.No} بحاجة إلى مراجعة" : $"تقرير التعبئة {r.No} بانتظار الاعتماد",
            reason = $"الرحلة {r.TripNo} · السائق {r.DriverName}", actor = "مراجع تقارير التعبئة", link = $"/fill-reports/{r.Id}", allowed = a.Can(Section.FillReports, PermissionLevel.Edit),
        }));
        var charges = await db.TripCharges.Where(x => x.Status == ApprovalState.Pending && db.Trips.Any(t => t.Id == x.TripId && t.CustomerId == c.Id)).OrderBy(x => x.CreatedAt).Take(50).ToListAsync(ct);
        var chargeTrips = await db.Trips.Where(t => charges.Select(x => x.TripId).Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => new { t.No, t.OrderId }, ct);
        awaiting.AddRange(charges.Select(x => (object)new
        {
            kind = "charge", id = x.Id, no = chargeTrips.GetValueOrDefault(x.TripId)?.No,
            title = $"{CompanySettings.ChargeLabel(x.Kind)} على الرحلة {chargeTrips.GetValueOrDefault(x.TripId)?.No} بانتظار الاعتماد",
            reason = x.Note + (a.Can(Section.Costs) ? $" · {x.Amount:0.00} {company.Currency}" : ""), actor = "المعتمد",
            link = chargeTrips.GetValueOrDefault(x.TripId)?.OrderId is { } coid ? $"/orders/{coid}/reconciliation" : $"/trips/{x.TripId}", allowed = a.Can(Section.Approve, PermissionLevel.Edit),
        }));

        // tank ledgers: the last movements, counts linked to the last receipt and the issues since
        var ledgers = new List<object>();
        foreach (var tk in siteTanks)
        {
            var rows = await db.TankMovements.Where(m => m.TankId == tk.Id).OrderByDescending(m => m.Seq).Take(ledgerTake).ToListAsync(ct);
            var tripIds = rows.Where(m => m.TripId != null).Select(m => m.TripId!.Value).Distinct().ToList();
            var nos = await db.Trips.Where(t => tripIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.No, ct);
            var asc = rows.OrderBy(m => m.Seq).ToList();
            object? Link(TankMovement m)
            {
                if (m.Kind != TankMovementKind.Count) return null;
                var receipt = asc.LastOrDefault(x => x.Seq < m.Seq && x.Kind == TankMovementKind.Receipt);
                var from = receipt?.Seq ?? asc.LastOrDefault(x => x.Seq < m.Seq && x.Kind == TankMovementKind.Count)?.Seq ?? 0;
                var issued = -asc.Where(x => x.Seq > from && x.Seq < m.Seq && x.Kind is TankMovementKind.Issue or TankMovementKind.TransferOut).Sum(x => x.Qty);
                var inn = asc.Where(x => x.Seq > from && x.Seq < m.Seq && x.Kind is TankMovementKind.TransferIn).Sum(x => x.Qty);
                return new
                {
                    receipt = receipt is null ? null : new { receipt.Seq, receipt.Qty, receipt.At, atText = clock.When(receipt.At), tripId = receipt.TripId, tripNo = receipt.TripId is { } rt ? nos.GetValueOrDefault(rt) : null, receipt.Ref },
                    issuedSince = issued, transferredInSince = inn, difference = m.Qty,
                    text = (receipt is null ? "منذ الجرد السابق" : $"منذ الاستلام {(receipt.TripId is { } rt2 ? nos.GetValueOrDefault(rt2) : receipt.Ref)} ({OpsClock.Qty(receipt.Qty)})")
                           + $": صُرف {OpsClock.Qty(issued)}" + (inn > 0 ? $"، حُوّل إليه {OpsClock.Qty(inn)}" : "") + $"؛ الفرق {(m.Qty > 0 ? "+" : m.Qty < 0 ? "−" : "")}{OpsClock.Qty(Math.Abs(m.Qty))}",
                };
            }
            ledgers.Add(new
            {
                tankId = tk.Id, tankName = tk.Name,
                movements = rows.Take(30).Select(m => new
                {
                    m.Id, m.Seq, kind = m.Kind, kindLabel = TankMath.Label(m.Kind), m.Qty, m.BalanceAfter, m.BookBefore, m.Actual, m.At, atText = clock.When(m.At), m.Ref, m.Note,
                    m.TripId, tripNo = m.TripId is { } x ? nos.GetValueOrDefault(x) : null, m.OrderId, countLink = Link(m), m.Equipment, m.EquipmentMeter, m.ReceivedBy,
                }),
            });
        }

        // cost per unit over the site's approved trips (Costs: View)
        object? cost = null;
        if (a.Can(Section.Costs))
        {
            var approved = await db.Trips.Include(t => t.Deliveries).Where(t => t.CustomerId == c.Id && t.Status == TripStatus.Approved).ToListAsync(ct);
            var aoids = approved.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).Distinct().ToList();
            var aorders = await db.Orders.Where(o => aoids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, ct);
            var tids = approved.Select(t => t.Id).ToList();
            var chargeSum = await db.TripCharges.Where(x => tids.Contains(x.TripId) && x.Status == ApprovalState.Approved).SumAsync(x => (decimal?)x.Amount, ct) ?? 0;
            decimal qty = 0, transport = 0, fuel = 0; var noRate = 0;
            foreach (var t in approved)
            {
                if (OrderRules.Receipt(t) is not { } q || q <= 0) continue;
                var o = t.OrderId is { } oid ? aorders.GetValueOrDefault(oid) : null;
                var r = t.Rate ?? o?.TransportRatePerLiter;
                if (r is null) noRate++;
                qty += q; transport += q * (r ?? 0);
                if (o is { Type: OrderType.TransportAndSupply, FuelPricePerLiter: { } fp }) fuel += q * fp;
            }
            var total = transport + fuel + chargeSum;
            cost = new
            {
                trips = approved.Count, qty, transport = InvoiceMath.Round(transport), fuel = InvoiceMath.Round(fuel), charges = InvoiceMath.Round(chargeSum), total = InvoiceMath.Round(total),
                perUnit = qty > 0 ? Math.Round(total / qty, 4) : (decimal?)null, transportPerUnit = qty > 0 ? Math.Round(transport / qty, 4) : (decimal?)null,
                fuelPerUnit = qty > 0 ? Math.Round(fuel / qty, 4) : (decimal?)null, chargesPerUnit = qty > 0 ? Math.Round(chargeSum / qty, 4) : (decimal?)null,
                tripsWithoutRate = noRate,
                basis = "الكمية المؤكدة بسند الاستلام للرحلات المعتمدة × (أجرة النقل + سعر الوقود لطلبات «نقل وتوريد») + الرسوم المعتمدة",
            };
        }

        var fullContact = a.Can(Section.Sites, PermissionLevel.Edit) || a.Can(Section.Master, PermissionLevel.Edit) || a.Can(Section.Ops, PermissionLevel.Edit);
        return new
        {
            site = new { c.Id, c.Name, c.Project, c.Site, c.Lat, c.Lng },
            now, nowText = clock.When(now), settings = CompanySettings.View(company),
            recipients = string.IsNullOrWhiteSpace(c.Recipient) && string.IsNullOrWhiteSpace(c.RecipientPhone) ? [] : new[]
            {
                new { name = c.Recipient, phone = c.RecipientPhone is { } ph ? fullContact ? ph : Mask(ph) : null, masked = !fullContact && c.RecipientPhone != null },
            },
            tanks = tankViews, alerts,
            shipments = seeTrips ? shipments : null, orders = seeTrips ? orderRows : null,
            approvals = awaiting,
            ledgers, cost,
            disruptions = dis.Count,
            can = new { editTanks = canEdit, createOrder = a.Can(Section.Ops, PermissionLevel.Edit), costs = a.Can(Section.Costs), disruptions = a.Can(Section.Ops) || a.Can(Section.Assign) },
        };
    }

    public const string BelowSafety = "below-safety", BelowBeforeArrival = "below-before-arrival", NoArrival = "no-arrival";

    /// <summary>
    /// The safety alert of a tank (same rule on «تشغيل الموقع» and on «لوحة عملي»): under the safety level now; projected under it before the
    /// next expected arrival; or projected under it within 72 hours with no arrival expected (critical within 24 hours). Null: no alert.
    /// </summary>
    public static (string Code, string Level)? Classify(SiteTank tk, DateTimeOffset? below, Trip? next, DateTimeOffset? nextAt, DateTimeOffset now)
    {
        if (tk.Balance <= tk.SafetyLevel) return (BelowSafety, "critical");
        if (below is not { } b) return null;
        if (next is not null && nextAt is { } at && b < at) return (BelowBeforeArrival, "critical");
        if (next is null && b < now.AddHours(72)) return (NoArrival, b < now.AddHours(24) ? "critical" : "warning");
        return null;
    }

    private record struct Arrival(Trip Trip, Guid? TankId, DateTimeOffset? At, string Basis, bool Late);

    /// <summary>Expected arrival of each open trip and its tank: the revised arrival of a disrupted trip, now for one on site, else its ETA.</summary>
    private async Task<List<Arrival>> ArrivalsAsync(List<Trip> open, Dictionary<Guid, Disruption> dis, DateTimeOffset now, StaleLimits limits, CancellationToken ct)
    {
        var arrivals = new List<Arrival>();
        foreach (var t in open)
        {
            var (tankId, _) = await tanks.ResolveAsync(t, ct);
            if (dis.TryGetValue(t.Id, out var d)) { arrivals.Add(new(t, tankId, d.RevisedEta, d.EtaBasis, true)); continue; }
            var stale = TripPhases.Of(t, now, limits).Phase == TripPhases.Stale;
            if (t.Status is TripStatus.Arrived or TripStatus.Unloading) arrivals.Add(new(t, tankId, now, "في الموقع الآن", false));
            else if (t.Status is TripStatus.WaitingLoad or TripStatus.Loaded or TripStatus.EnRoute && !stale)
                arrivals.Add(new(t, tankId, t.Eta, t.Eta is null ? "بلا موعد وصول" : "الموعد المجدول", false));
            else arrivals.Add(new(t, tankId, null, stale ? "رحلة قديمة تحتاج إغلاقًا" : "سُلّمت", false));
        }
        return arrivals;
    }

    /// <summary>The shipments coming to a tank, the earliest expected one, and the first one (expected or not, e.g. a blocked trip).</summary>
    private static (List<Arrival> Incoming, Arrival Next, Arrival NextFirst) Incoming(List<Arrival> arrivals, Dictionary<Guid, Disruption> dis, Guid tankId)
    {
        var incoming = arrivals.Where(x => x.TankId == tankId && x.Trip.Status is not (TripStatus.AwaitingApproval or TripStatus.UnderReview) && (x.At != null || dis.ContainsKey(x.Trip.Id))).ToList();
        var next = incoming.Where(x => x.At != null).OrderBy(x => x.At).FirstOrDefault();
        return (incoming, next, next.Trip is null ? incoming.FirstOrDefault() : next);
    }

    /// <summary>A tank at risk (for «لوحة عملي»): the alert code and level, when it goes under the safety level, and the arrival it is compared with.</summary>
    public record TankRisk(SiteTank Tank, Customer Site, string Code, string Level, DateTimeOffset? BelowAt, string? NextTripNo, Guid? NextTripId, DateTimeOffset? NextAt,
        string? NextBasis, bool NextDisrupted, decimal RatePerDay, string RateBasis, string Unit, OpsClock Clock);

    /// <summary>Every active tank of the company with a safety alert (the same rule as the site page), computed in one pass over the open trips.</summary>
    public async Task<List<TankRisk>> RisksAsync(Actor a, CancellationToken ct = default)
    {
        var now = DateTimeOffset.UtcNow;
        var all = await db.SiteTanks.Where(t => t.IsActive).ToListAsync(ct);
        if (all.Count == 0) return [];
        var company = await CompanySettings.GetAsync(db, ct);
        var clock = new OpsClock(CompanySettings.Zone(company));
        var unit = CompanySettings.UnitLabel(company.VolumeUnit);
        var siteIds = all.Select(t => t.CustomerId).Distinct().ToList();
        var sites = await db.Customers.Where(c => siteIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id, ct);
        var open = await db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers)
            .Where(t => siteIds.Contains(t.CustomerId) && t.Status != TripStatus.Approved && t.Status != TripStatus.Cancelled).OrderBy(t => t.Eta).ThenBy(t => t.CreatedAt).ToListAsync(ct);
        var dis = open.Count == 0 ? [] : (await disruptions.DetectAsync(a, clock, ct: ct)).Where(d => siteIds.Contains(d.Trip.CustomerId)).ToDictionary(d => d.Trip.Id);
        var arrivals = await ArrivalsAsync(open, dis, now, await readiness.LimitsAsync(ct), ct);
        var res = new List<TankRisk>();
        foreach (var tk in all)
        {
            if (sites.GetValueOrDefault(tk.CustomerId) is not { } site) continue;
            var rate = await disruptions.RateAsync(tk, now, ct);
            var below = TankProjection.WhenReaches(tk.Balance, tk.SafetyLevel, rate.PerDay, now);
            var (_, next, nextFirst) = Incoming(arrivals, dis, tk.Id);
            if (Classify(tk, below, next.Trip, next.At, now) is not { } risk) continue;
            var shown = next.Trip is null ? nextFirst : next;
            res.Add(new(tk, site, risk.Code, risk.Level, below, shown.Trip?.No, shown.Trip?.Id, shown.At, shown.Trip is null ? null : shown.Basis,
                shown.Trip is { } st && dis.ContainsKey(st.Id), rate.PerDay, rate.BasisLabel, unit, clock));
        }
        return res;
    }

    private static string Mask(string phone) => phone.Length <= 4 ? "••••" : new string('•', phone.Length - 3) + phone[^3..];
}
