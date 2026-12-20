using System.Globalization;

namespace FuelUp.Domain;

// «النقليات والخدمات اللوجستية» — batch 1 (docs/LOGISTICS.md): carriers, customer contracts, tariffs, quotes, external-carrier trips,
// driver allowances («ردود السائقين»), carrier bills, operating costs (diesel, tolls…), payments and trip / truck profitability.

public enum RateBasis { PerLiter, PerTrip }
/// <summary>Sell: what the customer pays. Buy: what we pay a carrier. Allowance: what a driver gets per trip («الرد»).</summary>
public enum TariffSide { Sell, Buy, Allowance }
public enum ContractStatus { Draft, Active, Suspended, Ended }
public enum QuoteStatus { Draft, Approved, Rejected, Converted, Expired }
public enum BillStatus { Draft, Approved }
/// <summary>Kind of an operating cost of a truck. Fuel = the truck's own diesel.</summary>
public enum CostKind { Fuel, Toll, Waiting, Maintenance, Other }

/// <summary>«الناقل»: an external transport company. Its trucks and drivers are ordinary fleet rows with <c>CarrierId</c> set.</summary>
public class Carrier : Entity
{
    public string Name { get; set; } = "";
    public string? CrNo { get; set; }
    public string? VatNo { get; set; }
    public string? ContactName { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    /// <summary>Services it is approved for (e.g. «نقل ديزل»، «حاويات»).</summary>
    public List<string> Services { get; set; } = new();
    /// <summary>«ناقل معتمد»: only approved carriers are offered on quotes and assignment.</summary>
    public bool Approved { get; set; }
    public int PaymentDays { get; set; } = 30;
    public string? Notes { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>«عقد العميل»: validity, payment terms; its sell tariffs price the customer's quotes and orders.</summary>
public class Contract : Entity
{
    public string No { get; set; } = "";
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public string Title { get; set; } = "";
    public DateOnly From { get; set; }
    public DateOnly? To { get; set; }
    public int PaymentDays { get; set; } = 30;
    public ContractStatus Status { get; set; } = ContractStatus.Draft;
    /// <summary>Support terms for this customer («ساعات التغطية وزمن الاستجابة»), free text for now.</summary>
    public string? SupportTerms { get; set; }
    public string? Notes { get; set; }
    /// <summary>«تعرفة الانتظار»: free minutes at each gate, then a rate per hour to the customer and (optionally) to the carrier.
    /// Waiting charges are proposed from the trip's times with these and still need the usual approval.</summary>
    public int? WaitFreeMinutes { get; set; }
    public decimal? WaitRatePerHour { get; set; }
    public decimal? WaitCarrierRatePerHour { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    /// <summary>Number of the signed version in force (0 = never signed yet). See <see cref="ContractVersion"/>.</summary>
    public int CurrentVersion { get; set; }
    /// <summary>«باقة»: N trips or N litres for a period, at a price (null = no bundle).</summary>
    public BundleUnit? BundleUnit { get; set; }
    public decimal? BundleQty { get; set; }
    public DateOnly? BundleFrom { get; set; }
    public DateOnly? BundleTo { get; set; }
    public decimal? BundlePrice { get; set; }
    /// <summary>«حجز سعة أسبوعية»: trips per week reserved for the customer, split between its sites / projects.</summary>
    public int? WeeklyTrips { get; set; }
    public List<CapacityAllocation> Allocations { get; set; } = [];
}

/// <summary>
/// «تعرفة»: one priced lane. Null dimension = any. The most specific active line valid on the date wins (see <see cref="TariffMatch"/>).
/// Lines are never edited in place once used: a price change is a new line with a new validity (the old one gets an end date).
/// </summary>
public class Tariff : Entity
{
    public TariffSide Side { get; set; }
    public Guid? ContractId { get; set; }
    /// <summary>Sell: the customer (a delivery site). Buy / Allowance: optional destination site.</summary>
    public Guid? CustomerId { get; set; }
    public Guid? CarrierId { get; set; }
    /// <summary>Loading point (station); null = any.</summary>
    public Guid? StationId { get; set; }
    public string? Product { get; set; }
    /// <summary>Vehicle kind (e.g. «صهريج 32 ألف»); null = any.</summary>
    public string? VehicleKind { get; set; }
    public RateBasis Basis { get; set; } = RateBasis.PerLiter;
    public decimal Rate { get; set; }
    public decimal? MinCharge { get; set; }
    public DateOnly From { get; set; }
    public DateOnly? To { get; set; }
    public bool IsActive { get; set; } = true;
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>«عرض السعر»: priced from a tariff (or by hand with a reason), approved, then converted once into a customer order.</summary>
public class Quote : Entity
{
    public string No { get; set; } = "";
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public string Site { get; set; } = "";
    public Guid? ContractId { get; set; }
    public Guid? StationId { get; set; }
    public string? StationName { get; set; }
    public OrderType Type { get; set; } = OrderType.Transport;
    public string Product { get; set; } = "ديزل";
    public decimal Qty { get; set; }
    public RateBasis Basis { get; set; } = RateBasis.PerLiter;
    public decimal Rate { get; set; }
    public decimal? FuelPricePerLiter { get; set; }
    public int EstTrips { get; set; } = 1;
    public decimal Amount { get; set; }
    public Guid? TariffId { get; set; }
    /// <summary>"tariff" | "manual".</summary>
    public string RateSource { get; set; } = "manual";
    public string? ManualReason { get; set; }
    public DateTimeOffset? RequestedFrom { get; set; }
    public DateTimeOffset? RequestedTo { get; set; }
    public DateOnly ValidUntil { get; set; }
    /// <summary>The carrier chosen for the job (null = own fleet) and its buy price per the basis.</summary>
    public Guid? CarrierId { get; set; }
    public string? CarrierName { get; set; }
    public decimal? CarrierRate { get; set; }
    public QuoteStatus Status { get; set; } = QuoteStatus.Draft;
    public string? Notes { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public Guid? DecidedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }
    public Guid? OrderId { get; set; }
    public DateTimeOffset? ConvertedAt { get; set; }
    /// <summary>«توزيع على المواقع»: the quantity split between delivery sites of the same customer (each a <see cref="Customer"/> row).
    /// Empty = one site (the quote's customer). On conversion each line becomes its own order, at the quote's price.</summary>
    public List<QuoteSite> Sites { get; set; } = [];
}

/// <summary>«رد السائق»: what a driver earns for one trip. Created from the allowance tariff (or by hand), approved, then paid (once or in parts).</summary>
public class DriverAllowance : Entity
{
    public Guid TripId { get; set; }
    public string TripNo { get; set; } = "";
    public Guid DriverId { get; set; }
    public string DriverName { get; set; } = "";
    public decimal Amount { get; set; }
    public Guid? TariffId { get; set; }
    public string Source { get; set; } = "tariff";
    public ApprovalState Status { get; set; } = ApprovalState.Pending;
    public decimal Paid { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public Guid? DecidedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
}

/// <summary>«فاتورة الناقل / المورد»: one or several trips of a carrier (or a direct supplier bill with no trip), approved then paid.</summary>
public class CarrierBill : Entity
{
    public string No { get; set; } = "";
    public Guid? CarrierId { get; set; }
    public string PartyName { get; set; } = "";
    /// <summary>The carrier's / supplier's own invoice number (unique per party: a bill cannot be entered twice).</summary>
    public string SupplierInvoiceNo { get; set; } = "";
    public DateOnly Date { get; set; }
    public DateOnly? DueDate { get; set; }
    public BillStatus Status { get; set; } = BillStatus.Draft;
    public decimal VatRate { get; set; }
    public decimal Subtotal { get; set; }
    public decimal Vat { get; set; }
    public decimal Total { get; set; }
    public decimal Paid { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public Guid? ApprovedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public List<CarrierBillLine> Lines { get; set; } = new();
}

public class CarrierBillLine : Entity
{
    public Guid BillId { get; set; }
    public int LineNo { get; set; }
    public Guid? TripId { get; set; }
    public string? TripNo { get; set; }
    /// <summary>The stage of a staged trip this line pays (a carrier bills only its own stage).</summary>
    public Guid? StageId { get; set; }
    public Guid? VehicleId { get; set; }
    public string Description { get; set; } = "";
    public decimal Amount { get; set; }
}

/// <summary>
/// «تكلفة تشغيل»: diesel of the truck, a road toll, waiting, maintenance… on a truck, optionally on a trip. <c>ExternalRef</c> makes
/// imports idempotent (e.g. a PetroApp transaction id is recorded once).
/// </summary>
public class OperatingCost : Entity
{
    public CostKind Kind { get; set; }
    public Guid VehicleId { get; set; }
    public string Plate { get; set; } = "";
    public Guid? TripId { get; set; }
    public string? TripNo { get; set; }
    public DateTimeOffset At { get; set; }
    public decimal? Liters { get; set; }
    public decimal Amount { get; set; }
    public string? Vendor { get; set; }
    /// <summary>"manual" | "petroapp" | "import".</summary>
    public string Source { get; set; } = "manual";
    public string? ExternalRef { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>A payment or collection against a document: Kind = "allowance" (to a driver), "bill" (to a carrier) or "invoice" (from a customer).</summary>
public class Payment : Entity
{
    public string Kind { get; set; } = "";
    public Guid DocId { get; set; }
    public string DocNo { get; set; } = "";
    public decimal Amount { get; set; }
    public DateOnly Date { get; set; }
    public string? Method { get; set; }
    public string? Ref { get; set; }
    public string? Note { get; set; }
    /// <summary>Client-generated key: re-sending the same payment (double click, retry after a timeout) records it once.</summary>
    public Guid? ClientId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

public class QuoteSite
{
    public Guid SiteId { get; set; }
    public string SiteName { get; set; } = "";
    public string? Address { get; set; }
    public decimal Qty { get; set; }
    public Guid? OrderId { get; set; }
}

/// <summary>Per-company, per-month, per-prefix document counter (QT-, CT-, CB-).</summary>
public class DocCounter : ITenantOwned { public Guid CompanyId { get; set; } public string Prefix { get; set; } = ""; public string Period { get; set; } = ""; public int Last { get; set; } }

/// <summary>What a trip lane looks like when a tariff is looked up.</summary>
public record Lane(TariffSide Side, DateOnly On, Guid? CustomerId, Guid? CarrierId, Guid? StationId, string? Product, string? VehicleKind, Guid? ContractId = null);

/// <summary>Tariff lookup (pure, unit-tested): the line valid on the date whose every set dimension matches; the most specific wins, then the newest.</summary>
public static class TariffMatch
{
    public static bool Valid(Tariff t, DateOnly on) => t.IsActive && t.From <= on && (t.To is null || t.To >= on);

    public static int Score(Tariff t, Lane l)
    {
        if (t.Side != l.Side) return -1;
        var s = 0;
        bool Dim<T>(T? want, T? have, int w) where T : struct
        {
            if (want is null) return true;
            if (have is null || !want.Equals(have)) return false;
            s += w; return true;
        }
        bool Text(string? want, string? have, int w)
        {
            if (string.IsNullOrWhiteSpace(want)) return true;
            if (string.IsNullOrWhiteSpace(have) || !string.Equals(want.Trim(), have.Trim(), StringComparison.OrdinalIgnoreCase)) return false;
            s += w; return true;
        }
        if (!Dim(t.ContractId, l.ContractId, 16) || !Dim(t.CustomerId, l.CustomerId, 8) || !Dim(t.CarrierId, l.CarrierId, 8) || !Dim(t.StationId, l.StationId, 4)
            || !Text(t.Product, l.Product, 2) || !Text(t.VehicleKind, l.VehicleKind, 1)) return -1;
        return s;
    }

    public static Tariff? Find(IEnumerable<Tariff> lines, Lane l) =>
        lines.Where(t => Valid(t, l.On)).Select(t => (t, s: Score(t, l))).Where(x => x.s >= 0)
             .OrderByDescending(x => x.s).ThenByDescending(x => x.t.From).ThenByDescending(x => x.t.CreatedAt).Select(x => x.t).FirstOrDefault();

    /// <summary>Money for a quantity on a basis: per liter × liters, or per trip × trips; never below the minimum charge per trip.</summary>
    public static decimal Price(RateBasis basis, decimal rate, decimal qty, int trips, decimal? minCharge = null)
    {
        var v = basis == RateBasis.PerLiter ? qty * rate : Math.Max(1, trips) * rate;
        if (minCharge is { } m && v < m * Math.Max(1, trips)) v = m * Math.Max(1, trips);
        return Math.Round(v, 2, MidpointRounding.AwayFromZero);
    }

    public static string BasisLabel(RateBasis b) => b == RateBasis.PerLiter ? "للتر" : "للرحلة";
    public static string SideLabel(TariffSide s) => s switch { TariffSide.Sell => "بيع للعميل", TariffSide.Buy => "شراء من ناقل", _ => "رد السائق" };
    public static string Describe(Tariff t) => $"{t.Rate.ToString("0.####", CultureInfo.InvariantCulture)} ر.س {BasisLabel(t.Basis)} · من {t.From:yyyy-MM-dd}" + (t.To is { } to ? $" إلى {to:yyyy-MM-dd}" : "");
}

public static class LogisticsLabels
{
    public static string Quote(QuoteStatus s) => s switch
    {
        QuoteStatus.Draft => "مسودة", QuoteStatus.Approved => "معتمد", QuoteStatus.Rejected => "مرفوض", QuoteStatus.Converted => "حُوِّل إلى طلب", QuoteStatus.Expired => "منتهي", _ => s.ToString(),
    };
    public static string Contract(ContractStatus s) => s switch
    {
        ContractStatus.Draft => "مسودة", ContractStatus.Active => "ساري", ContractStatus.Suspended => "موقوف", ContractStatus.Ended => "منتهٍ", _ => s.ToString(),
    };
    public static string Cost(CostKind k) => k switch
    {
        CostKind.Fuel => "ديزل", CostKind.Toll => "رسوم طريق", CostKind.Waiting => "انتظار", CostKind.Maintenance => "صيانة", _ => "أخرى",
    };
}
