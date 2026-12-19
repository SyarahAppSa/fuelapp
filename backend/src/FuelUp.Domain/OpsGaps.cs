using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace FuelUp.Domain;

// «استكمال التشغيل» (docs/LOGISTICS.md «صفحة الرحلة، الانتظار، تأكيد المستلم، التزويد المباشر، الرحلة متعددة المراحل»):
// gate waiting from recorded times and the contract's waiting tariff, the recipient's confirmation of a delivery, direct fueling of
// equipment from the tanker, and trips carried in stages by several carriers with documented hand-overs between them.

/// <summary>Where a recorded time came from: the driver's app (on the spot), a GPS provider, or typed by the office afterwards.</summary>
public enum TimeSource { App, Gps, Manual }

/// <summary>How the recipient confirmed a delivery: a signature image or a one-time code sent to the site.</summary>
public enum ConfirmMethod { Signature, Code }

/// <summary>A hand-over between two drivers of the same trip (the original use) or between two stages / carriers of a staged trip.</summary>
public enum HandoverKind { Driver, Stage }

public enum StageStatus { Planned, Active, Done }

/// <summary>
/// «مرحلة الرحلة»: one leg of a trip carried by a carrier (or our own fleet, CarrierId null), with its own truck, driver, from / to and
/// cost. Legs are joined by <see cref="TripHandover"/> rows of kind <see cref="HandoverKind.Stage"/>. Once a trip has stages, its transport
/// cost is the sum of the stage costs and each carrier bills only its own stage.
/// </summary>
public class TripStage : Entity
{
    public Guid TripId { get; set; }
    public int Seq { get; set; }
    public Guid? CarrierId { get; set; }
    /// <summary>Carrier name when the stage was set (or «أسطول الشركة»).</summary>
    public string CarrierName { get; set; } = "";
    public Guid? VehicleId { get; set; }
    public string? Plate { get; set; }
    public Guid? DriverId { get; set; }
    public string? DriverName { get; set; }
    public string From { get; set; } = "";
    public string To { get; set; } = "";
    /// <summary>Agreed cost of the leg (estimate until the carrier's bill line for it).</summary>
    public decimal? Cost { get; set; }
    /// <summary>"manual" | "tariff" | "trip" (stage 1 taken over from the trip's own carrier price).</summary>
    public string? CostSource { get; set; }
    public StageStatus Status { get; set; } = StageStatus.Planned;
    public DateTimeOffset? StartedAt { get; set; }
    public DateTimeOffset? EndedAt { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>Contract waiting tariff and the gate waiting of a trip (pure, unit-tested).</summary>
public static class WaitingRules
{
    public const string Loading = "loading";
    public static string Unloading(int seq) => $"unloading:{seq}";

    /// <summary>One gate visit: arrival at the gate, start of the service (loading / unloading), departure, and where each time came from.</summary>
    public record Gate(string Key, string Point, int? Seq, DateTimeOffset? Arrived, TimeSource? ArrivedSource, DateTimeOffset? Start, TimeSource? StartSource,
        DateTimeOffset? Departed, TimeSource? DepartedSource)
    {
        /// <summary>Waiting = arrival → start of loading / unloading, in whole minutes (null without both times, or if the start is before the arrival).</summary>
        public int? Minutes => WaitingRules.Minutes(Arrived, Start);
        /// <summary>Time on site = arrival → departure.</summary>
        public int? OnSiteMinutes => WaitingRules.Minutes(Arrived, Departed);
        public bool IsLoading => Key == Loading;
    }

    public static int? Minutes(DateTimeOffset? from, DateTimeOffset? to) =>
        from is { } f && to is { } t && t >= f ? (int)Math.Floor((t - f).TotalMinutes) : null;

    /// <summary>Billable minutes after the free minutes, and the amount at a rate per hour (rounded to 2 decimals, half away from zero).</summary>
    public static (int Billable, decimal Amount) Charge(int minutes, int freeMinutes, decimal ratePerHour)
    {
        if (minutes < 0 || freeMinutes < 0 || ratePerHour < 0) throw new DomainException("قيم الانتظار لا تكون سالبة.");
        var billable = Math.Max(0, minutes - freeMinutes);
        return (billable, Math.Round(billable * ratePerHour / 60m, 2, MidpointRounding.AwayFromZero));
    }

    /// <summary>The loading gate and every unloading stop of a trip.</summary>
    public static List<Gate> Gates(Trip t)
    {
        var list = new List<Gate>
        {
            new(Loading, "loading", null, t.StationArrivedAt, t.StationArrivedSource, t.LoadStartAt ?? t.Loading?.At, t.LoadStartAt != null ? t.LoadStartSource : t.Loading is null ? null : TimeSource.App,
                t.DepartedAt, t.DepartedAt is null ? null : t.DepartedSource ?? TimeSource.App),
        };
        foreach (var d in t.Deliveries.OrderBy(d => d.Seq))
            list.Add(new(Unloading(d.Seq), "unloading", d.Seq, d.ArrivedAt, d.ArrivedSource ?? TimeSource.App, d.UnloadStartAt, d.UnloadStartAt is null ? null : d.UnloadStartSource ?? TimeSource.App,
                d.DepartedAt, d.DepartedAt is null ? null : d.DepartedSource ?? TimeSource.App));
        return list;
    }

    public static string GateLabel(string key) => key == Loading ? "الانتظار عند التحميل" : key.StartsWith("unloading:") ? $"الانتظار عند التفريغ (المحطة {key[10..]})" : key;
    public static string SourceLabel(TimeSource? s) => s switch { TimeSource.App => "التطبيق", TimeSource.Gps => "GPS", TimeSource.Manual => "يدوي", _ => "—" };

    public static void ValidateTariff(int? free, decimal? sell, decimal? buy)
    {
        if (free is < 0 or > 1440) throw new DomainException("الدقائق المجانية بين 0 و1440.");
        if (sell is < 0 || buy is < 0) throw new DomainException("سعر ساعة الانتظار لا يكون سالبًا.");
        if (buy is not null && sell is null) throw new DomainException("حدّد سعر ساعة الانتظار للعميل قبل سعر الناقل.");
        if (sell is not null && free is null) throw new DomainException("حدّد الدقائق المجانية لتعرفة الانتظار.");
    }

    public static string Describe(int minutes, int free, decimal rate) =>
        $"{minutes} دقيقة انتظار ({free} مجانية) × {rate.ToString("0.##", CultureInfo.InvariantCulture)} ر.س/ساعة";
}

/// <summary>«التزويد المباشر»: a delivery stop that fuels a piece of equipment from the tanker, not a site tank (pure, unit-tested).</summary>
public static class DirectFuel
{
    public static bool IsEquipment(TripDelivery d) => !string.IsNullOrWhiteSpace(d.Equipment);
    /// <summary>Litres of one stop as recorded on the customer's receipt (the meter when no receipt quantity).</summary>
    public static decimal Qty(TripDelivery d) => d.Received ?? d.MeterQty ?? 0;
    /// <summary>The receipt quantity that goes into the site tank: submitted stops that are not direct equipment fueling.</summary>
    public static decimal? TankReceipt(Trip t)
    {
        var done = t.Deliveries.Where(d => d.SubmittedAt != null && !IsEquipment(d)).ToList();
        return done.Count == 0 ? null : done.Sum(d => d.Received ?? 0);
    }
    /// <summary>Litres given directly to equipment on submitted stops.</summary>
    public static decimal Direct(Trip t) => t.Deliveries.Where(d => d.SubmittedAt != null && IsEquipment(d)).Sum(Qty);
}

/// <summary>One-time delivery codes: 6 digits, stored only as a salted hash, valid for <see cref="Valid"/>, at most <see cref="MaxAttempts"/> tries.</summary>
public static class DeliveryCode
{
    public static readonly TimeSpan Valid = TimeSpan.FromHours(12);
    public const int MaxAttempts = 5;
    public static string New() => RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("000000", CultureInfo.InvariantCulture);
    public static string Hash(Guid deliveryId, string code) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{deliveryId:N}:{code.Trim()}")));
    public static bool Matches(Guid deliveryId, string? hash, string code) =>
        hash is not null && CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(hash), Encoding.ASCII.GetBytes(Hash(deliveryId, code)));
}

/// <summary>Cost of a staged trip (pure, unit-tested): per stage the billed amount when the carrier billed it, else the agreed stage cost.</summary>
public static class StageCost
{
    public record Part(int Seq, Guid? CarrierId, decimal Amount, bool Recorded, string Source);

    public static List<Part> Parts(IEnumerable<TripStage> stages, IReadOnlyDictionary<Guid, (decimal Amount, bool Approved, string BillNo)> billed) =>
        stages.OrderBy(s => s.Seq).Select(s => billed.TryGetValue(s.Id, out var b)
            ? new Part(s.Seq, s.CarrierId, b.Amount, b.Approved, $"فاتورة {b.BillNo}")
            : new Part(s.Seq, s.CarrierId, s.Cost ?? 0, false, s.CostSource == "tariff" ? "تعرفة الناقل" : s.CostSource == "trip" ? "سعر الرحلة" : "تكلفة المرحلة")).ToList();

    /// <summary>The last stage is running until the trip is delivered; from then on it reads as done (no hand-over closes it).</summary>
    public static StageStatus Effective(TripStage s, TripStatus trip) =>
        s.Status == StageStatus.Active && trip is TripStatus.AwaitingApproval or TripStatus.Approved or TripStatus.UnderReview ? StageStatus.Done : s.Status;

    public static string Label(StageStatus s) => s switch { StageStatus.Active => "جارية", StageStatus.Done => "منتهية", _ => "مخططة" };
}
