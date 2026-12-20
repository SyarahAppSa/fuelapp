using System.Globalization;
using System.Text.RegularExpressions;

namespace FuelUp.Domain;

// «دورة التشغيل الموحّدة» (docs/OPS-CYCLE.md): the order, the transport, the customer site's tank and finance in one chain.

/// <summary>Kind of a tank movement. Receipt comes from an approved delivered trip; the others are entered at the site.</summary>
public enum TankMovementKind { Receipt, Issue, TransferIn, TransferOut, Count }

public enum InvoiceStatus { Draft, Issued }

/// <summary>«الخزان»: a tank at a customer site (a <see cref="Customer"/> is a delivery site). The book balance is the sum of its ledger.</summary>
public class SiteTank : Entity
{
    public Guid CustomerId { get; set; }
    public string Name { get; set; } = "";
    public string Product { get; set; } = "ديزل";
    public decimal Capacity { get; set; }
    /// <summary>«حد الأمان»: below this book balance the site is at risk of running dry.</summary>
    public decimal SafetyLevel { get; set; }
    /// <summary>«الاستهلاك اليومي المخطط».</summary>
    public decimal DailyUsage { get; set; }
    public string? SensorId { get; set; }
    public decimal? SensorReading { get; set; }
    public DateTimeOffset? SensorAt { get; set; }
    /// <summary>Book balance after the last movement (kept with the ledger under a row lock).</summary>
    public decimal Balance { get; set; }
    /// <summary>Sequence of the last movement of this tank.</summary>
    public long LastSeq { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>
/// One line of a tank's ledger. Append-only (no update, no delete; enforced by a database trigger): a correction is a new movement
/// (e.g. a count). Qty is signed (+ in, − out; for a count: actual − book). <see cref="BalanceAfter"/> is the book balance after it.
/// </summary>
public class TankMovement : Entity
{
    public Guid TankId { get; set; }
    public long Seq { get; set; }
    public TankMovementKind Kind { get; set; }
    public decimal Qty { get; set; }
    public decimal BalanceAfter { get; set; }
    /// <summary>Count only: the book balance before the count and the quantity measured.</summary>
    public decimal? BookBefore { get; set; }
    public decimal? Actual { get; set; }
    public Guid? TripId { get; set; }
    public Guid? OrderId { get; set; }
    /// <summary>Transfers: the other tank.</summary>
    public Guid? OtherTankId { get; set; }
    /// <summary>Receipt number, issue voucher, transfer reference…</summary>
    public string? Ref { get; set; }
    public string? Note { get; set; }
    /// <summary>Issue only: the equipment that took the fuel (generator, excavator, plate…), its hour/km meter at the time and who received it,
    /// so a site's consumption is traceable per equipment.</summary>
    public string? Equipment { get; set; }
    /// <summary>The registered equipment (<see cref="FuelUp.Domain.Equipment"/>) when the issue picked or matched one; <see cref="Equipment"/> keeps its name.</summary>
    public Guid? EquipmentId { get; set; }
    public decimal? EquipmentMeter { get; set; }
    public string? ReceivedBy { get; set; }
    /// <summary>When it happened (business time); <see cref="RecordedAt"/> is when it was written.</summary>
    public DateTimeOffset At { get; set; }
    public DateTimeOffset RecordedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid ByUserId { get; set; }
}

/// <summary>«رسوم الرحلة»: waiting or other charges on a trip. They enter cost and invoices only once approved.</summary>
public class TripCharge : Entity
{
    public Guid TripId { get; set; }
    public Guid? OrderId { get; set; }
    /// <summary>Return charges: the returnable batch (late return, loss or damage) it was raised for.</summary>
    public Guid? ReturnableBatchId { get; set; }
    /// <summary>Waiting (انتظار) | Other (أخرى) | Toll (رسوم طريق) | Return (إرجاع).</summary>
    public string Kind { get; set; } = "Waiting";
    public decimal Amount { get; set; }
    public string Note { get; set; } = "";
    /// <summary>"manual" (entered by operations) or "auto" (proposed from the trip's gate times and the contract's waiting tariff).</summary>
    public string Source { get; set; } = "manual";
    /// <summary>Auto waiting charges: the gate («loading» or «unloading:{seq}»), the waiting and free minutes, and the carrier's share (buy side).</summary>
    public string? Gate { get; set; }
    public int? Minutes { get; set; }
    public int? FreeMinutes { get; set; }
    public decimal? CarrierAmount { get; set; }
    public ApprovalState Status { get; set; } = ApprovalState.Pending;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public Guid? DecidedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }
}

/// <summary>
/// «الفاتورة»: drafted from the approved trips of an order, or from an approved progress certificate (its approved lines); each trip is in one
/// invoice only, and a certificate is invoiced once. Once issued it never changes.
/// </summary>
public class Invoice : Entity
{
    public string No { get; set; } = "";
    /// <summary>The order an order invoice was drafted from; null for a certificate invoice (its trips come from several orders).</summary>
    public Guid? OrderId { get; set; }
    /// <summary>The progress certificate («مستخلص») a certificate invoice was drafted from (unique: one invoice per certificate).</summary>
    public Guid? CertificateId { get; set; }
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public InvoiceStatus Status { get; set; } = InvoiceStatus.Draft;
    public string Currency { get; set; } = "SAR";
    public decimal VatRate { get; set; }
    public decimal Subtotal { get; set; }
    public decimal Vat { get; set; }
    public decimal Total { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? IssuedAt { get; set; }
    public Guid? IssuedBy { get; set; }
    /// <summary>Contract of the order when drafted: its payment days set the due date on issue.</summary>
    public Guid? ContractId { get; set; }
    /// <summary>Set on issue: the issue day (KSA), the payment days of the contract (0 = due on issue) and the due date.</summary>
    public DateOnly? IssueDate { get; set; }
    public int PaymentDays { get; set; }
    public DateOnly? DueDate { get; set; }
    public List<InvoiceLine> Lines { get; set; } = new();
}

/// <summary>
/// A line of an invoice: a trip (receipt quantity × rate, or the certificate's approved amount), an approved charge, or — certificate invoices —
/// an approved change order or progress claim (no trip). Append-only.
/// </summary>
public class InvoiceLine : Entity
{
    public Guid InvoiceId { get; set; }
    public int LineNo { get; set; }
    /// <summary>Trip | Charge | ChangeOrder | Progress.</summary>
    public string Kind { get; set; } = "Trip";
    public Guid? TripId { get; set; }
    /// <summary>Certificate invoices: the approved certificate line this invoice line bills.</summary>
    public Guid? CertificateLineId { get; set; }
    public Guid? ChargeId { get; set; }
    public string Description { get; set; } = "";
    public decimal Qty { get; set; }
    public decimal UnitPrice { get; set; }
    public decimal Amount { get; set; }
}

/// <summary>Per-company, per-month counter for invoice numbers INV-yyMM-0001.</summary>
public class InvoiceCounter : ITenantOwned { public Guid CompanyId { get; set; } public string Period { get; set; } = ""; public int Last { get; set; } }

/// <summary>Book balance arithmetic of a tank (pure, unit-tested).</summary>
public static class TankMath
{
    public static string Label(TankMovementKind k) => k switch
    {
        TankMovementKind.Receipt => "استلام",
        TankMovementKind.Issue => "صرف",
        TankMovementKind.TransferIn => "تحويل وارد",
        TankMovementKind.TransferOut => "تحويل صادر",
        TankMovementKind.Count => "جرد",
        _ => k.ToString(),
    };

    /// <summary>
    /// Signed quantity and balance after a movement. <paramref name="qty"/> is the positive quantity for receipt / issue / transfers,
    /// and the measured quantity for a count. An issue or a transfer out cannot take the book balance below zero.
    /// </summary>
    public static (decimal Signed, decimal After) Apply(decimal balance, TankMovementKind kind, decimal qty)
    {
        if (qty < 0) throw new DomainException("الكمية لا يمكن أن تكون سالبة.");
        switch (kind)
        {
            case TankMovementKind.Receipt or TankMovementKind.TransferIn:
                if (qty == 0) throw new DomainException("أدخل الكمية.");
                return (qty, balance + qty);
            case TankMovementKind.Issue or TankMovementKind.TransferOut:
                if (qty == 0) throw new DomainException("أدخل الكمية.");
                if (qty > balance) throw new DomainException($"الرصيد الدفتري للخزان ({balance.ToString("#,0.##", CultureInfo.InvariantCulture)}) لا يكفي لـ«{Label(kind)}» {qty.ToString("#,0.##", CultureInfo.InvariantCulture)}.");
                return (-qty, balance - qty);
            case TankMovementKind.Count:
                return (qty - balance, qty);
            default:
                throw new DomainException("نوع حركة غير معروف.");
        }
    }

    /// <summary>Replays a ledger from zero: the balance after each signed movement (counts reset to their measured quantity).</summary>
    public static decimal Replay(IEnumerable<(TankMovementKind Kind, decimal Signed, decimal? Actual)> movements)
    {
        var b = 0m;
        foreach (var (kind, signed, actual) in movements) b = kind == TankMovementKind.Count && actual is { } a ? a : b + signed;
        return b;
    }

    /// <summary>Days the book balance lasts above the safety level at the planned daily usage (null when no usage is planned).</summary>
    public static decimal? DaysOfCover(decimal balance, decimal safety, decimal dailyUsage) =>
        dailyUsage <= 0 ? null : Math.Max(0, Math.Round((balance - safety) / dailyUsage, 2));
}

/// <summary>Invoice arithmetic (pure, unit-tested): amounts rounded to 2 decimals, half away from zero.</summary>
public static class InvoiceMath
{
    public static decimal Round(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

    /// <summary>Unit price of a trip line: the transport rate, plus the fuel price for «نقل وتوريد».</summary>
    public static decimal UnitPrice(OrderType type, decimal? transportRate, decimal? fuelPrice) =>
        (transportRate ?? 0) + (type == OrderType.TransportAndSupply ? fuelPrice ?? 0 : 0);

    public static decimal LineAmount(decimal qty, decimal unitPrice) => Round(qty * unitPrice);

    public static (decimal Subtotal, decimal Vat, decimal Total) Totals(IEnumerable<decimal> lineAmounts, decimal vatRate)
    {
        var sub = Round(lineAmounts.Sum());
        var vat = Round(sub * vatRate);
        return (sub, vat, sub + vat);
    }
}

/// <summary>Validation of «إعدادات الشركة».</summary>
public static class CompanySettingsRules
{
    public static readonly string[] Units = ["L", "gal", "m3"];
    private static readonly Regex CurrencyRx = new("^[A-Z]{3}$"), LocaleRx = new("^[a-z]{2,3}(-[A-Za-z]{2,4})?(-[A-Z]{2})?$");

    public static void Validate(string timeZone, string currency, string locale, string unit, decimal vat)
    {
        try { _ = TimeZoneInfo.FindSystemTimeZoneById(timeZone); }
        catch (Exception e) when (e is TimeZoneNotFoundException or InvalidTimeZoneException) { throw new DomainException("المنطقة الزمنية غير معروفة (مثل Asia/Riyadh)."); }
        if (!CurrencyRx.IsMatch(currency)) throw new DomainException("رمز العملة ثلاثة أحرف لاتينية كبيرة (مثل SAR).");
        if (!LocaleRx.IsMatch(locale)) throw new DomainException("رمز اللغة والمنطقة غير صالح (مثل ar-SA).");
        if (!Units.Contains(unit)) throw new DomainException("وحدة الحجم: L أو gal أو m3.");
        if (vat < 0 || vat > 1) throw new DomainException("نسبة ضريبة القيمة المضافة بين 0 و 1 (0.15 = 15٪).");
    }
}

/// <summary>«مطابقة الشحنة»: the stage chain of a trip, from requested to invoiced (pure, unit-tested).</summary>
public static class ShipmentChain
{
    public static readonly (string Key, string Label)[] Stages =
    [
        ("requested", "المطلوب"), ("loaded", "المحمّل (سند التحميل)"), ("delivered", "المسلّم (العداد)"),
        ("receipt", "المؤكَّد بسند الاستلام"), ("tank", "المضاف لرصيد الخزان"), ("invoiced", "المفوتر"),
    ];

    /// <summary>Difference from the previous stage that has a quantity, and whether it is within the tolerance.</summary>
    public static List<(decimal? Diff, bool Within)> Diffs(IReadOnlyList<decimal?> qty, decimal tolerance)
    {
        var res = new List<(decimal?, bool)>();
        decimal? prev = null;
        foreach (var q in qty)
        {
            decimal? d = q is { } x && prev is { } p ? x - p : null;
            res.Add((d, d is not { } v || Math.Abs(v) <= tolerance));
            if (q is not null) prev = q;
        }
        return res;
    }

    /// <summary>The first stage whose quantity differs from the previous stage (index), or null when the chain agrees.</summary>
    public static int? FirstDiff(IReadOnlyList<(decimal? Diff, bool Within)> diffs)
    {
        for (var i = 0; i < diffs.Count; i++) if (diffs[i].Diff is { } d && d != 0) return i;
        return null;
    }
}

/// <summary>The usage rate a tank projection runs on, and why (planned, actual 14-day average, or the higher of the two).</summary>
public record UsageRate(decimal PerDay, string Basis, string BasisLabel, decimal Planned, decimal? Actual, decimal ActualDays);

/// <summary>What a late or missing arrival does to a site tank: when it falls below its safety level and runs dry, and where it stands at the arrival.</summary>
public record TankImpact(DateTimeOffset? BelowSafetyAt, DateTimeOffset? EmptyAt, DateTimeOffset? Arrival, decimal? BalanceAtArrival,
    bool BelowSafetyBeforeArrival, decimal? ShortBelowSafety, double? HoursBelowSafety, bool EmptyBeforeArrival);

/// <summary>
/// «توقع رصيد الخزان» (pure, unit-tested): linear consumption at a daily rate from the current book balance.
///  • actual usage: the sum of «صرف» movements of the last <see cref="HistoryDays"/> days divided by the days covered (the tank's first movement
///    when it is younger), counted only with at least <see cref="MinActualDays"/> days of history;
///  • the projection uses the higher of the planned and the actual rate (the conservative one), and says which;
///  • a level is reached at now + (balance − level) / rate; a balance already at or under the level is reached now.
/// </summary>
public static class TankProjection
{
    public const int HistoryDays = 14;
    public const decimal MinActualDays = 3;

    /// <summary>Average daily issue over the last <paramref name="windowDays"/> days (or since <paramref name="since"/>, the tank's first movement).</summary>
    public static (decimal? PerDay, decimal Days) ActualDaily(IEnumerable<(DateTimeOffset At, decimal Qty)> issues, DateTimeOffset? since, DateTimeOffset now, int windowDays = HistoryDays)
    {
        var from = now.AddDays(-windowDays);
        if (since is { } s && s > from) from = s;
        var days = (decimal)Math.Max(0, (now - from).TotalDays);
        if (days <= 0) return (null, 0);
        var sum = issues.Where(i => i.At >= from && i.At <= now).Sum(i => Math.Abs(i.Qty));
        return (Math.Round(sum / Math.Max(1, days), 0), Math.Round(days, 1));
    }

    public static UsageRate Rate(decimal planned, decimal? actual, decimal actualDays)
    {
        var useActual = actual is { } x && actualDays >= MinActualDays;
        if (!useActual) return new(planned, "planned", "الاستهلاك اليومي المخطط", planned, actual, actualDays);
        if (actual!.Value > planned) return new(actual.Value, "actual", $"متوسط الصرف الفعلي لآخر {Math.Round(actualDays, 0)} يومًا (أعلى من المخطط)", planned, actual, actualDays);
        return new(planned, "planned", "الاستهلاك اليومي المخطط (أعلى من متوسط الصرف الفعلي)", planned, actual, actualDays);
    }

    /// <summary>When the balance reaches <paramref name="level"/> at <paramref name="perDay"/> (null when nothing is consumed and it is above the level).</summary>
    public static DateTimeOffset? WhenReaches(decimal balance, decimal level, decimal perDay, DateTimeOffset now)
    {
        if (balance <= level) return now;
        if (perDay <= 0) return null;
        return now.AddHours((double)((balance - level) / perDay * 24));
    }

    public static decimal BalanceAt(decimal balance, decimal perDay, DateTimeOffset now, DateTimeOffset at) =>
        at <= now ? balance : Math.Max(0, Math.Round(balance - perDay * (decimal)(at - now).TotalHours / 24, 0));

    /// <summary>Days the balance lasts above the safety level at the rate (null when nothing is consumed).</summary>
    public static decimal? DaysOfCover(decimal balance, decimal safety, decimal perDay) => TankMath.DaysOfCover(balance, safety, perDay);

    /// <summary>The tank until an arrival (null arrival: none expected — the tank keeps falling).</summary>
    public static TankImpact Impact(decimal balance, decimal safety, decimal perDay, DateTimeOffset now, DateTimeOffset? arrival)
    {
        var below = WhenReaches(balance, safety, perDay, now);
        var empty = WhenReaches(balance, 0, perDay, now);
        if (arrival is not { } at)
            return new(below, empty, null, null, below != null, null, null, empty != null);
        var atArrival = BalanceAt(balance, perDay, now, at);
        var beforeArrival = below is { } b && b < at;
        return new(below, empty, at, atArrival, beforeArrival, beforeArrival ? Math.Max(0, safety - atArrival) : null,
            beforeArrival ? Math.Round((at - below!.Value).TotalHours, 2) : null, empty is { } e && e < at);
    }
}

/// <summary>
/// Road time estimates (pure, unit-tested): great-circle distance × <see cref="RoadFactor"/> at <see cref="AvgKmh"/>, plus
/// <see cref="LoadHours"/> at the filling station. Used to judge whether a trip can still arrive on time and to compare alternatives.
/// </summary>
public static class Travel
{
    public const double RoadFactor = 1.3, AvgKmh = 60, LoadHours = 1;

    public static double Km(double lat1, double lng1, double lat2, double lng2)
    {
        const double R = 6371;
        double Rad(double d) => d * Math.PI / 180;
        var dLat = Rad(lat2 - lat1); var dLng = Rad(lng2 - lng1);
        var h = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) + Math.Cos(Rad(lat1)) * Math.Cos(Rad(lat2)) * Math.Sin(dLng / 2) * Math.Sin(dLng / 2);
        return 2 * R * Math.Asin(Math.Min(1, Math.Sqrt(h)));
    }

    public static double DriveHours(double km) => Math.Round(km * RoadFactor / AvgKmh, 2);
}
