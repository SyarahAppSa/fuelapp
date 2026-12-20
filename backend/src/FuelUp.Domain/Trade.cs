namespace FuelUp.Domain;

// ════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
//  «التجارة والخدمات اللوجستية» (docs/TRADE.md): four optional modules on the same customers, carriers, trucks, drivers and trips:
//    • «علاقات العملاء» (crm)        leads → opportunities, activities, complaints with SLA, campaigns, customer 360
//    • «التخليص الجمركي» (customs)   clearance transactions by stage, documents, disbursements, payment requests, clearance invoices
//    • «الشحن الدولي» (shipping)     shipments (sea FCL/LCL, air, land), milestones, buy/sell charges, link to clearance and trucking trips
//    • «ساحات التخزين» (yards)       yards and zones, storage contracts with free days, gate-in / gate-out, storage billing
//  Billing and cost are handed to accounting as events (TradeAccountingEvent) — this module keeps no ledger.
// ════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

// ───────────── shared ─────────────

/// <summary>
/// «البيانات الأساسية» of the trade modules as one table of typed lookups (categories, grades, sectors, ports, agents, charge items, HS codes…).
/// <see cref="Kind"/> is one of <see cref="TradeLookups.Kinds"/>; the optional columns carry what a kind needs (a port's mode in Group, a charge
/// item's nature in Group and default amount in Rate, an HS code's duty % in Rate, an agent's phone and e-mail).
/// </summary>
public class TradeLookup : Entity
{
    public string Kind { get; set; } = "";
    public string? Code { get; set; }
    public string Name { get; set; } = "";
    public string? NameEn { get; set; }
    public string? Group { get; set; }
    public decimal? Rate { get; set; }
    public bool Vatable { get; set; }
    public int Seq { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? Note { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public static class TradeLookups
{
    /// <summary>A kind of lookup: its module(s) (first = owner), Arabic labels and the groups it accepts (null = free text / none).</summary>
    public sealed record KindInfo(string Key, string[] Modules, string Label, string Single, string[]? Groups = null, string? GroupLabel = null, string? RateLabel = null,
        bool HasVat = false, bool HasContact = false, bool HasCode = false);

    public static readonly string[] ChargeNatures = ["Service", "Disbursement", "Cost"];
    public static readonly string[] PortModes = ["Sea", "Air", "Land"];
    public static readonly string[] FreightGroups = ["Freight", "Origin", "Destination", "Other"];

    public static readonly KindInfo[] Kinds =
    [
        new("crm.category", [Domain.Modules.Crm], "تصنيفات العملاء", "تصنيف"),
        new("crm.grade", [Domain.Modules.Crm], "درجات العملاء", "درجة", RateLabel: "الترتيب"),
        new("crm.sector", [Domain.Modules.Crm], "القطاعات", "قطاع"),
        new("crm.group", [Domain.Modules.Crm], "مجموعات العملاء", "مجموعة"),
        new("crm.region", [Domain.Modules.Crm], "المناطق", "منطقة", HasCode: true),
        new("crm.source", [Domain.Modules.Crm], "مصادر العملاء", "مصدر"),
        new("crm.lostReason", [Domain.Modules.Crm], "أسباب الخسارة", "سبب"),
        new("crm.ticketCategory", [Domain.Modules.Crm], "أنواع الشكاوى", "نوع"),
        new("customs.charge", [Domain.Modules.Customs], "بنود المعاملات", "بند", ChargeNatures, "طبيعة البند", "المبلغ الافتراضي", HasVat: true, HasCode: true),
        new("customs.office", [Domain.Modules.Customs], "المكاتب الجمركية", "مكتب", HasCode: true),
        new("customs.hs", [Domain.Modules.Customs], "رموز النظام المنسق", "رمز", RateLabel: "نسبة الرسوم %", HasCode: true),
        new("trade.port", [Domain.Modules.Customs, Domain.Modules.Shipping], "الموانئ والمنافذ", "ميناء أو منفذ", PortModes, "النوع", HasCode: true),
        new("trade.agent", [Domain.Modules.Customs, Domain.Modules.Shipping], "وكلاء الملاحة", "وكيل", HasContact: true, HasCode: true),
        new("shipping.line", [Domain.Modules.Shipping], "الخطوط الملاحية وشركات الطيران", "ناقل", PortModes, "النوع", HasContact: true, HasCode: true),
        new("shipping.charge", [Domain.Modules.Shipping], "بنود الشحن", "بند", FreightGroups, "المجموعة", "السعر الافتراضي", HasVat: true, HasCode: true),
        new("yards.service", [Domain.Modules.Yards], "خدمات الساحات", "خدمة", RateLabel: "السعر الافتراضي", HasVat: true, HasCode: true),
    ];

    public static KindInfo? Find(string? key) => Kinds.FirstOrDefault(k => k.Key == key);
    public static string GroupLabel(string? g) => g switch
    {
        "Service" => "إيراد خدمة", "Disbursement" => "مصروف نيابة عن العميل", "Cost" => "تكلفة علينا",
        "Sea" => "بحري", "Air" => "جوي", "Land" => "بري",
        "Freight" => "أجور الشحن", "Origin" => "رسوم المنشأ", "Destination" => "رسوم الوصول", "Other" => "أخرى",
        _ => g ?? "",
    };
}

/// <summary>«الأرصدة الافتتاحية» of a customer (owes us) or an agent (we owe him) in one module, set once before go-live.</summary>
public class TradeOpening : Entity
{
    public string Module { get; set; } = "";
    /// <summary>customer | agent</summary>
    public string PartyType { get; set; } = "customer";
    public Guid PartyId { get; set; }
    public string PartyName { get; set; } = "";
    public decimal Amount { get; set; }
    public DateOnly AsOf { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

public enum TradeInvoiceStatus { Draft, Issued, Cancelled }

/// <summary>A line of a trade invoice: a service (with VAT), a disbursement recovered at cost (no VAT, «مصروفات نيابة عن العميل») or a storage period.</summary>
public class TradeInvoiceLine
{
    public int No { get; set; }
    /// <summary>Service type for accounting: customs.clearance, customs.disbursement, shipping.freight, yards.storage, yards.handling…</summary>
    public string ServiceType { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal Qty { get; set; } = 1;
    public decimal Rate { get; set; }
    public decimal Net { get; set; }
    public decimal VatRate { get; set; }
    public decimal Vat { get; set; }
    public bool PassThrough { get; set; }
    /// <summary>What the line bills: charge | yarditem.</summary>
    public string? RefType { get; set; }
    public Guid? RefId { get; set; }
    public string? RefNo { get; set; }
    /// <summary>Storage lines: the days billed (inclusive) and the chargeable days.</summary>
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    public int? Days { get; set; }
    /// <summary>Storage lines: the item's «billed through» before this invoice (restored when the invoice is cancelled).</summary>
    public DateOnly? PrevBilledThrough { get; set; }
}

/// <summary>
/// The invoice of a trade module («فاتورة تخليص» CI-, «فاتورة شحن» SI-, «فاتورة تخزين» YI-): drafted from a transaction's open charges, a shipment's
/// selling charges or a storage billing run; issued once (Approve), then collected. It is the module's document: the tax invoice itself (ZATCA)
/// and the ledger belong to accounting, which receives the issue as a <see cref="TradeAccountingEvent"/>.
/// </summary>
public class TradeInvoice : Entity
{
    public string No { get; set; } = "";
    public string Module { get; set; } = "";
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public DateOnly Date { get; set; }
    public DateOnly? DueDate { get; set; }
    public TradeInvoiceStatus Status { get; set; } = TradeInvoiceStatus.Draft;
    public List<TradeInvoiceLine> Lines { get; set; } = [];
    public string Currency { get; set; } = "SAR";
    public decimal VatRate { get; set; }
    /// <summary>Services (taxable) net, VAT on them, disbursements recovered at cost, and the total.</summary>
    public decimal Net { get; set; }
    public decimal Vat { get; set; }
    public decimal PassThrough { get; set; }
    public decimal Total { get; set; }
    public decimal Paid { get; set; }
    /// <summary>clearance | shipment | yard-billing</summary>
    public string SourceType { get; set; } = "";
    public List<Guid> SourceIds { get; set; } = [];
    public string? SourceNos { get; set; }
    public DateOnly? PeriodFrom { get; set; }
    public DateOnly? PeriodTo { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? IssuedAt { get; set; }
    public Guid? IssuedBy { get; set; }
    public DateTimeOffset? CancelledAt { get; set; }
    public Guid? CancelledBy { get; set; }
    public string? CancelReason { get; set; }
}

/// <summary>A collection on a trade invoice («تحصيل»), recorded once per client key (a re-sent request does not collect twice).</summary>
public class TradeReceipt : Entity
{
    public Guid InvoiceId { get; set; }
    public Guid CustomerId { get; set; }
    public decimal Amount { get; set; }
    public DateOnly Date { get; set; }
    public string? Method { get; set; }
    public string? Ref { get; set; }
    public Guid? ClientId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>
/// Outbox of the accounting events the trade modules raise (contract in docs/TRADE.md): one row per business fact, unique by <see cref="Key"/>,
/// so a repeated action never raises it twice. <c>ITradeAccounting</c> (API) receives each event as it is raised; the default does nothing and
/// the accounting module can replay the outbox when it is wired.
/// </summary>
public class TradeAccountingEvent : Entity
{
    public string Key { get; set; } = "";
    public string Module { get; set; } = "";
    /// <summary>Revenue | Disbursement | Cost | Receipt | Reversal</summary>
    public string Kind { get; set; } = "";
    public string SourceType { get; set; } = "";
    public Guid SourceId { get; set; }
    public string SourceNo { get; set; } = "";
    public DateOnly Date { get; set; }
    public Guid? CustomerId { get; set; }
    public string? Party { get; set; }
    public string Currency { get; set; } = "SAR";
    public List<TradeAccountingLine> Lines { get; set; } = [];
    public decimal Net { get; set; }
    public decimal Vat { get; set; }
    public decimal Total { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    /// <summary>
    /// «في الدفاتر» (docs/ACCOUNTING.md §6ب): pending-gl until the posting engine journalises the event under its key (posted, with the entry number),
    /// or history when it is dated before «بداية الترحيل» (covered by the opening balances, never posted). GlProblem: why it waits.
    /// </summary>
    public string GlStatus { get; set; } = "pending-gl";
    public string? EntryNo { get; set; }
    public DateTimeOffset? PostedAt { get; set; }
    public string? GlProblem { get; set; }
}

public class TradeAccountingLine
{
    public string ServiceType { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal Net { get; set; }
    public decimal VatRate { get; set; }
    public decimal Vat { get; set; }
    public bool PassThrough { get; set; }
    public string? RefType { get; set; }
    public Guid? RefId { get; set; }
    /// <summary>Costs: the agent / supplier lookup id and name.</summary>
    public Guid? VendorId { get; set; }
    public string? Vendor { get; set; }
}

/// <summary>Side of a transaction / shipment charge: «إيراد» (our service, VAT), «مصروف نيابة عن العميل» (recovered at cost), «تكلفة» (agent / supplier).</summary>
public enum ChargeSide { Revenue, Disbursement, Cost }
public enum ChargeStatus { Open, Invoiced, Void }

/// <summary>A financial line of a clearance transaction or a shipment («مالية المعاملة» / «التكاليف وأسعار البيع»).</summary>
public class TradeCharge : Entity
{
    public string Module { get; set; } = "";
    /// <summary>clearance | shipment</summary>
    public string OwnerType { get; set; } = "";
    public Guid OwnerId { get; set; }
    public Guid? ChargeTypeId { get; set; }
    public string Name { get; set; } = "";
    public ChargeSide Side { get; set; }
    public decimal Qty { get; set; } = 1;
    public decimal Rate { get; set; }
    public string Currency { get; set; } = "SAR";
    public decimal FxRate { get; set; } = 1;
    /// <summary>Amount in the company currency = Qty × Rate × FxRate (rounded).</summary>
    public decimal Amount { get; set; }
    public bool Vatable { get; set; }
    public Guid? VendorId { get; set; }
    public string? VendorName { get; set; }
    public string? Ref { get; set; }
    public Guid? PaymentRequestId { get; set; }
    public Guid? InvoiceId { get; set; }
    public ChargeStatus Status { get; set; } = ChargeStatus.Open;
    public string? VoidReason { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

public static class TradeMath
{
    public static decimal Round(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

    /// <summary>Totals of invoice lines: taxable net, VAT, disbursements, total.</summary>
    public static (decimal Net, decimal Vat, decimal Pass, decimal Total) Totals(IEnumerable<TradeInvoiceLine> lines)
    {
        var l = lines.ToList();
        var net = Round(l.Where(x => !x.PassThrough).Sum(x => x.Net));
        var vat = Round(l.Sum(x => x.Vat));
        var pass = Round(l.Where(x => x.PassThrough).Sum(x => x.Net));
        return (net, vat, pass, Round(net + vat + pass));
    }

    /// <summary>A line with its VAT: disbursements and non-taxable services carry none.</summary>
    public static TradeInvoiceLine Line(int no, string service, string text, decimal qty, decimal rate, bool vatable, bool pass, decimal vatRate)
    {
        var net = Round(qty * rate);
        var vr = vatable && !pass ? vatRate : 0m;
        return new TradeInvoiceLine { No = no, ServiceType = service, Description = text, Qty = qty, Rate = rate, Net = net, VatRate = vr, Vat = Round(net * vr), PassThrough = pass };
    }

    /// <summary>
    /// «ربحية المعاملة»: our services (revenue) − agent and supplier costs = profit; disbursements are recovered at cost and never profit,
    /// but those paid and not yet recovered (not invoiced) are money out of pocket.
    /// </summary>
    public static TxnProfit Profit(IEnumerable<TradeCharge> charges)
    {
        var live = charges.Where(c => c.Status != ChargeStatus.Void).ToList();
        decimal S(ChargeSide s, Func<TradeCharge, bool>? f = null) => Round(live.Where(c => c.Side == s && (f == null || f(c))).Sum(c => c.Amount));
        var rev = S(ChargeSide.Revenue); var cost = S(ChargeSide.Cost); var disb = S(ChargeSide.Disbursement);
        var recovered = S(ChargeSide.Disbursement, c => c.Status == ChargeStatus.Invoiced);
        var invoiced = S(ChargeSide.Revenue, c => c.Status == ChargeStatus.Invoiced);
        var profit = Round(rev - cost);
        return new TxnProfit(rev, cost, disb, recovered, Round(disb - recovered), profit, rev == 0 ? null : Math.Round(profit / rev * 100, 1), invoiced, Round(rev - invoiced));
    }
}

public sealed record TxnProfit(decimal Revenue, decimal Cost, decimal Disbursements, decimal Recovered, decimal Unrecovered, decimal Profit, decimal? MarginPct,
    decimal Invoiced, decimal Uninvoiced);

// ───────────── علاقات العملاء ─────────────

/// <summary>The CRM view of an existing customer: its category, grade, sector, group, region, source and owner (the customer row itself is unchanged).</summary>
public class CrmProfile : Entity
{
    public Guid CustomerId { get; set; }
    public Guid? CategoryId { get; set; }
    public Guid? GradeId { get; set; }
    public Guid? SectorId { get; set; }
    public Guid? GroupId { get; set; }
    public Guid? RegionId { get; set; }
    public Guid? SourceId { get; set; }
    public Guid? OwnerUserId { get; set; }
    public decimal? CreditLimit { get; set; }
    public string? Website { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class CrmContact : Entity
{
    public Guid? CustomerId { get; set; }
    public Guid? LeadId { get; set; }
    public string Name { get; set; } = "";
    public string? Title { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public bool IsPrimary { get; set; }
    public string? Note { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public enum LeadStatus { New, Contacted, Qualified, Disqualified, Converted }

/// <summary>«عميل محتمل» (LD-): a company we may sell to; qualified, disqualified with a reason, or converted to a customer and an opportunity.</summary>
public class CrmLead : Entity
{
    public string No { get; set; } = "";
    public string Company { get; set; } = "";
    public string? ContactName { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? City { get; set; }
    public Guid? SourceId { get; set; }
    public Guid? SectorId { get; set; }
    public Guid? RegionId { get; set; }
    public Guid? CampaignId { get; set; }
    public Guid? OwnerUserId { get; set; }
    /// <summary>Service of interest: fuel | transport | customs | shipping | storage | other.</summary>
    public string? Service { get; set; }
    public decimal? EstValue { get; set; }
    public LeadStatus Status { get; set; } = LeadStatus.New;
    public string? QualifyNote { get; set; }
    public Guid? LostReasonId { get; set; }
    public string? DisqualifyNote { get; set; }
    public Guid? CustomerId { get; set; }
    public Guid? OpportunityId { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? QualifiedAt { get; set; }
    public DateTimeOffset? ConvertedAt { get; set; }
}

public enum OppStage { Prospecting, Qualification, Proposal, Negotiation, Won, Lost }

public class CrmStageStep
{
    public OppStage Stage { get; set; }
    public DateTimeOffset At { get; set; }
    public Guid By { get; set; }
    public int Probability { get; set; }
    public string? Note { get; set; }
}

/// <summary>«فرصة بيع» (OP-) in the pipeline: stage, expected value and probability (weighted = value × probability), linked to quotes / contracts / orders.</summary>
public class CrmOpportunity : Entity
{
    public string No { get; set; } = "";
    public string Title { get; set; } = "";
    public Guid? CustomerId { get; set; }
    public Guid? LeadId { get; set; }
    public string? Service { get; set; }
    public OppStage Stage { get; set; } = OppStage.Prospecting;
    public int Probability { get; set; } = 10;
    public decimal Value { get; set; }
    public DateOnly? ExpectedClose { get; set; }
    public Guid? OwnerUserId { get; set; }
    public Guid? CampaignId { get; set; }
    public Guid? QuoteId { get; set; }
    public Guid? ContractId { get; set; }
    public Guid? OrderId { get; set; }
    public Guid? LostReasonId { get; set; }
    public string? LostNote { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset StageAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? ClosedAt { get; set; }
    public List<CrmStageStep> History { get; set; } = [];
}

public enum ActivityType { Call, Visit, Meeting, Task, Email, FollowUp }

/// <summary>«نشاط»: a call, visit, meeting, task or follow-up, with a due time and a reminder, linked to whatever it is about.</summary>
public class CrmActivity : Entity
{
    public ActivityType Type { get; set; }
    public string Subject { get; set; } = "";
    public string? Note { get; set; }
    public DateTimeOffset? DueAt { get; set; }
    public DateTimeOffset? ReminderAt { get; set; }
    public Guid OwnerUserId { get; set; }
    public bool Done { get; set; }
    public DateTimeOffset? DoneAt { get; set; }
    public string? Outcome { get; set; }
    public Guid? CustomerId { get; set; }
    public Guid? LeadId { get; set; }
    public Guid? OpportunityId { get; set; }
    public Guid? TicketId { get; set; }
    public Guid? QuoteId { get; set; }
    public Guid? OrderId { get; set; }
    public Guid? ContractId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

public enum TicketPriority { Low, Normal, High, Urgent }
public enum TicketStatus { Open, InProgress, Waiting, Resolved, Closed }

/// <summary>«شكوى / تذكرة» (TK-): a customer complaint with an SLA due time by priority; resolved by the team, closed by an approver.</summary>
public class CrmTicket : Entity
{
    public string No { get; set; } = "";
    public Guid CustomerId { get; set; }
    public string Subject { get; set; } = "";
    public string? Description { get; set; }
    public Guid? CategoryId { get; set; }
    public TicketPriority Priority { get; set; } = TicketPriority.Normal;
    public TicketStatus Status { get; set; } = TicketStatus.Open;
    public string? Channel { get; set; }
    public Guid? AssignedUserId { get; set; }
    public Guid? TripId { get; set; }
    public Guid? OrderId { get; set; }
    public DateTimeOffset OpenedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset DueAt { get; set; }
    public DateTimeOffset? FirstResponseAt { get; set; }
    public DateTimeOffset? ResolvedAt { get; set; }
    public DateTimeOffset? ClosedAt { get; set; }
    public string? Resolution { get; set; }
    public Guid CreatedBy { get; set; }
}

public enum CampaignStatus { Planned, Active, Done }

public class CrmCampaign : Entity
{
    public string Name { get; set; } = "";
    public string? Channel { get; set; }
    public DateOnly Start { get; set; }
    public DateOnly? End { get; set; }
    public decimal? Budget { get; set; }
    public CampaignStatus Status { get; set; } = CampaignStatus.Planned;
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public static class CrmRules
{
    /// <summary>Default probability of each stage (%), used when a stage is set without an explicit probability. Configurable in «إعدادات العلاقات».</summary>
    public static readonly IReadOnlyDictionary<OppStage, int> DefaultProbability = new Dictionary<OppStage, int>
    {
        [OppStage.Prospecting] = 10, [OppStage.Qualification] = 25, [OppStage.Proposal] = 50, [OppStage.Negotiation] = 75, [OppStage.Won] = 100, [OppStage.Lost] = 0,
    };
    /// <summary>Default SLA (hours to resolve) per priority.</summary>
    public static readonly IReadOnlyDictionary<TicketPriority, int> DefaultSla = new Dictionary<TicketPriority, int>
    {
        [TicketPriority.Low] = 72, [TicketPriority.Normal] = 24, [TicketPriority.High] = 8, [TicketPriority.Urgent] = 4,
    };

    public static bool IsClosed(OppStage s) => s is OppStage.Won or OppStage.Lost;

    /// <summary>Expected value × probability (Won counts fully, Lost nothing).</summary>
    public static decimal Weighted(decimal value, int probability, OppStage stage) => stage switch
    {
        OppStage.Won => TradeMath.Round(value),
        OppStage.Lost => 0m,
        _ => TradeMath.Round(value * Math.Clamp(probability, 0, 100) / 100m),
    };

    /// <summary>Conversion rate (%) of a funnel step; null when nothing entered it.</summary>
    public static decimal? Rate(int converted, int total) => total == 0 ? null : Math.Round(converted * 100m / total, 1);

    /// <summary>Win rate of closed opportunities: won ÷ (won + lost).</summary>
    public static decimal? WinRate(int won, int lost) => Rate(won, won + lost);

    public static DateTimeOffset SlaDue(DateTimeOffset opened, int hours) => opened.AddHours(Math.Max(1, hours));

    /// <summary>An SLA is breached when the ticket was resolved after its due time, or is still open past it.</summary>
    public static bool Breached(DateTimeOffset due, DateTimeOffset? resolvedAt, DateTimeOffset now) => (resolvedAt ?? now) > due;

    public static string StageLabel(OppStage s) => s switch
    {
        OppStage.Prospecting => "استكشاف", OppStage.Qualification => "تأهيل", OppStage.Proposal => "عرض سعر", OppStage.Negotiation => "تفاوض", OppStage.Won => "مكسوبة", _ => "خاسرة",
    };
    public static string LeadLabel(LeadStatus s) => s switch
    {
        LeadStatus.New => "جديد", LeadStatus.Contacted => "تم التواصل", LeadStatus.Qualified => "مؤهل", LeadStatus.Disqualified => "غير مؤهل", _ => "محوّل لعميل",
    };
    public static string ActivityLabel(ActivityType t) => t switch
    {
        ActivityType.Call => "مكالمة", ActivityType.Visit => "زيارة", ActivityType.Meeting => "اجتماع", ActivityType.Task => "مهمة", ActivityType.Email => "بريد", _ => "متابعة",
    };
    public static string TicketLabel(TicketStatus s) => s switch
    {
        TicketStatus.Open => "مفتوحة", TicketStatus.InProgress => "قيد المعالجة", TicketStatus.Waiting => "بانتظار العميل", TicketStatus.Resolved => "تم الحل", _ => "مغلقة",
    };
    public static string PriorityLabel(TicketPriority p) => p switch { TicketPriority.Low => "منخفضة", TicketPriority.Normal => "عادية", TicketPriority.High => "عالية", _ => "عاجلة" };
    public static string ServiceLabel(string? s) => s switch
    {
        "fuel" => "توريد وقود", "transport" => "نقل", "customs" => "تخليص جمركي", "shipping" => "شحن دولي", "storage" => "تخزين", "other" => "أخرى", _ => s ?? "",
    };
}

// ───────────── التخليص الجمركي ─────────────

public enum AgreementKind { Quote, Contract }
public enum AgreementStatus { Draft, Sent, Accepted, Rejected, Active, Expired }
/// <summary>How an agreement line is priced: per transaction, per container, per package / bill.</summary>
public enum AgreementBasis { PerTxn, PerContainer, PerPackage }

public class AgreementLine
{
    public Guid? ChargeTypeId { get; set; }
    public string Name { get; set; } = "";
    public AgreementBasis Basis { get; set; } = AgreementBasis.PerTxn;
    public decimal Rate { get; set; }
    public bool Vatable { get; set; } = true;
}

/// <summary>«عرض سعر تخليص» (CQ-) or «عقد تخليص» (CC-) of a customer: service prices per transaction / container.</summary>
public class ClearanceAgreement : Entity
{
    public string No { get; set; } = "";
    public AgreementKind Kind { get; set; }
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public string Title { get; set; } = "";
    public DateOnly From { get; set; }
    public DateOnly? To { get; set; }
    public int PaymentDays { get; set; } = 30;
    public AgreementStatus Status { get; set; } = AgreementStatus.Draft;
    public List<AgreementLine> Lines { get; set; } = [];
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public Guid? DecidedBy { get; set; }
}

public enum ClearanceMode { Sea, Air, Land }
public enum ClearanceDirection { Import, Export }
/// <summary>B/L (sea), AWB (air) or the truck manifest (land).</summary>
public enum TransportDocType { BL, AWB, Manifest }
/// <summary>Stages of a clearance, in order: documents received → declaration filed → inspection → duties paid → released → delivered.</summary>
public enum ClearanceStage { DocsReceived, DeclarationFiled, Inspection, DutiesPaid, Released, Delivered, Cancelled }

public class CargoUnit
{
    public string No { get; set; } = "";
    /// <summary>20 | 40 | 45 | LCL</summary>
    public string Size { get; set; } = "20";
    public string? Type { get; set; }
    public string? Seal { get; set; }
    public decimal? WeightKg { get; set; }
}

/// <summary>«معاملة تخليص» (CL-): one consignment of a customer through one port, from the documents to the delivery.</summary>
public class ClearanceTxn : Entity
{
    public string No { get; set; } = "";
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public string? Importer { get; set; }
    public ClearanceDirection Direction { get; set; } = ClearanceDirection.Import;
    public ClearanceMode Mode { get; set; } = ClearanceMode.Sea;
    public TransportDocType DocType { get; set; } = TransportDocType.BL;
    public string DocNo { get; set; } = "";
    public Guid? PortId { get; set; }
    public Guid? OfficeId { get; set; }
    public Guid? AgentId { get; set; }
    public Guid? AgreementId { get; set; }
    public Guid? ShipmentId { get; set; }
    public Guid? HsCodeId { get; set; }
    public DateOnly? ArrivalDate { get; set; }
    public List<CargoUnit> Containers { get; set; } = [];
    public int Packages { get; set; }
    public decimal? WeightKg { get; set; }
    public decimal? GoodsValue { get; set; }
    public string? Goods { get; set; }
    public string? DeclarationNo { get; set; }
    public DateOnly? DeclarationDate { get; set; }
    public ClearanceStage Stage { get; set; } = ClearanceStage.DocsReceived;
    public DateTimeOffset StageAt { get; set; } = DateTimeOffset.UtcNow;
    public List<Guid> TripIds { get; set; } = [];
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>Stage history of a transaction (one row per move, never edited).</summary>
public class ClearanceEvent : Entity
{
    public Guid TxnId { get; set; }
    public ClearanceStage Stage { get; set; }
    public DateTimeOffset At { get; set; }
    public string? Note { get; set; }
    public Guid ByUserId { get; set; }
}

public enum ClearanceDocType { BillOfLading, AirWaybill, Manifest, CommercialInvoice, PackingList, CertificateOfOrigin, DeliveryOrder, ImportLicense, Other }

/// <summary>«استلام المستندات من العميل»: which document came in, original or copy, when.</summary>
public class ClearanceDoc : Entity
{
    public Guid TxnId { get; set; }
    public ClearanceDocType Type { get; set; }
    public string? Ref { get; set; }
    public bool Original { get; set; }
    public DateTimeOffset ReceivedAt { get; set; }
    public string? Note { get; set; }
    public Guid ByUserId { get; set; }
}

public enum PaymentRequestStatus { Requested, Approved, Rejected, Paid }

public class PaymentLine
{
    public Guid? ChargeTypeId { get; set; }
    public string Name { get; set; } = "";
    public decimal Amount { get; set; }
}

/// <summary>«طلب صرف» (PR-): money to pay duties or fees on behalf of the customer; approved, then paid. Its lines are disbursement charges of the transaction.</summary>
public class ClearancePaymentRequest : Entity
{
    public string No { get; set; } = "";
    public Guid TxnId { get; set; }
    public Guid CustomerId { get; set; }
    public string Payee { get; set; } = "";
    public List<PaymentLine> Lines { get; set; } = [];
    public decimal Amount { get; set; }
    public PaymentRequestStatus Status { get; set; } = PaymentRequestStatus.Requested;
    public string? Note { get; set; }
    public DateTimeOffset RequestedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid RequestedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public Guid? DecidedBy { get; set; }
    public string? DecisionNote { get; set; }
    public DateTimeOffset? PaidAt { get; set; }
    public Guid? PaidBy { get; set; }
    public string? PaidRef { get; set; }
}

public static class ClearanceRules
{
    public static readonly ClearanceStage[] Flow = [ClearanceStage.DocsReceived, ClearanceStage.DeclarationFiled, ClearanceStage.Inspection, ClearanceStage.DutiesPaid, ClearanceStage.Released, ClearanceStage.Delivered];

    /// <summary>A stage can move forward (skipping is allowed, e.g. no inspection) but never back; cancelled and delivered are final.</summary>
    public static string? CanMove(ClearanceStage from, ClearanceStage to)
    {
        if (from is ClearanceStage.Cancelled) return "المعاملة ملغاة.";
        if (from is ClearanceStage.Delivered) return "المعاملة سُلّمت ولا تتغير مرحلتها.";
        if (to == ClearanceStage.Cancelled) return null;
        if (Array.IndexOf(Flow, to) <= Array.IndexOf(Flow, from)) return $"لا يمكن الرجوع من «{Label(from)}» إلى «{Label(to)}».";
        // inspection and duties may be skipped (not inspected, duty-exempt); the declaration and the release may not
        if (to > ClearanceStage.DeclarationFiled && from < ClearanceStage.DeclarationFiled) return "قدّم البيان الجمركي أولًا («تقديم البيان»).";
        if (to == ClearanceStage.Delivered && from < ClearanceStage.Released) return "لا تسليم قبل «الإفراج».";
        return null;
    }

    /// <summary>What each stage needs before it is set: the declaration number before filing is confirmed, the duties paid before release.</summary>
    public static string? Requires(ClearanceStage to, ClearanceTxn t, bool hasDocs)
    {
        if (to == ClearanceStage.DeclarationFiled && string.IsNullOrWhiteSpace(t.DeclarationNo)) return "اكتب رقم البيان الجمركي قبل «تقديم البيان».";
        if (to >= ClearanceStage.DeclarationFiled && to != ClearanceStage.Cancelled && !hasDocs) return "سجّل استلام مستند واحد على الأقل من العميل.";
        return null;
    }

    public static string Label(ClearanceStage s) => s switch
    {
        ClearanceStage.DocsReceived => "استلام المستندات", ClearanceStage.DeclarationFiled => "تقديم البيان", ClearanceStage.Inspection => "المعاينة",
        ClearanceStage.DutiesPaid => "سداد الرسوم", ClearanceStage.Released => "الإفراج", ClearanceStage.Delivered => "التسليم", _ => "ملغاة",
    };
    public static string DocLabel(ClearanceDocType t) => t switch
    {
        ClearanceDocType.BillOfLading => "بوليصة الشحن", ClearanceDocType.AirWaybill => "بوليصة الشحن الجوي", ClearanceDocType.Manifest => "المانيفست",
        ClearanceDocType.CommercialInvoice => "الفاتورة التجارية", ClearanceDocType.PackingList => "قائمة التعبئة", ClearanceDocType.CertificateOfOrigin => "شهادة المنشأ",
        ClearanceDocType.DeliveryOrder => "إذن التسليم", ClearanceDocType.ImportLicense => "رخصة الاستيراد", _ => "أخرى",
    };

    /// <summary>The price of an agreement line for a transaction (per container: its containers; per package: its packages, at least one).</summary>
    public static decimal QtyFor(AgreementBasis b, ClearanceTxn t) => b switch
    {
        AgreementBasis.PerContainer => Math.Max(1, t.Containers.Count),
        AgreementBasis.PerPackage => Math.Max(1, t.Packages),
        _ => 1,
    };
}

// ───────────── الشحن الدولي ─────────────

public enum ShipmentMode { SeaFcl, SeaLcl, Air, Land }
public enum ShipmentDirection { Import, Export, CrossTrade }
public enum ShipmentStatus { Draft, Booked, InTransit, Arrived, Delivered, Closed, Cancelled }
public enum MilestoneCode { BookingConfirmed, CargoReceived, Loaded, Departed, Transshipment, Arrived, Discharged, CustomsCleared, OutForDelivery, Delivered }

public class CargoLine
{
    public string Description { get; set; } = "";
    public int Packages { get; set; }
    public string? PackageType { get; set; }
    public decimal? WeightKg { get; set; }
    public decimal? Cbm { get; set; }
    public string? HsCode { get; set; }
}

public enum ShipDocType { BillOfLading, AirWaybill, CommercialInvoice, PackingList, CertificateOfOrigin, Insurance, Other }

public class ShipDoc
{
    public ShipDocType Type { get; set; }
    public string No { get; set; } = "";
    public DateOnly? Date { get; set; }
    public string? Note { get; set; }
}

/// <summary>«شحنة» (SH-): sea FCL/LCL, air or land; booking with a line through an agent, the route, containers, cargo, documents, milestones and charges.</summary>
public class Shipment : Entity
{
    public string No { get; set; } = "";
    public ShipmentMode Mode { get; set; }
    public ShipmentDirection Direction { get; set; } = ShipmentDirection.Import;
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public string? Shipper { get; set; }
    public string? Consignee { get; set; }
    public Guid? OriginPortId { get; set; }
    public Guid? DestPortId { get; set; }
    public Guid? LineId { get; set; }
    public Guid? AgentId { get; set; }
    public string? BookingNo { get; set; }
    public DateOnly? BookingDate { get; set; }
    public string? MblNo { get; set; }
    public string? HblNo { get; set; }
    public string? Vessel { get; set; }
    public string? Voyage { get; set; }
    public string? Incoterm { get; set; }
    public DateOnly? Etd { get; set; }
    public DateOnly? Eta { get; set; }
    public DateTimeOffset? Atd { get; set; }
    public DateTimeOffset? Ata { get; set; }
    public ShipmentStatus Status { get; set; } = ShipmentStatus.Draft;
    public List<CargoUnit> Containers { get; set; } = [];
    public List<CargoLine> Cargo { get; set; } = [];
    public List<ShipDoc> Documents { get; set; } = [];
    public Guid? ClearanceTxnId { get; set; }
    public List<Guid> TripIds { get; set; } = [];
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

public class ShipmentMilestone : Entity
{
    public Guid ShipmentId { get; set; }
    public MilestoneCode Code { get; set; }
    public DateTimeOffset? Planned { get; set; }
    public DateTimeOffset? Actual { get; set; }
    public string? Location { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public Guid ByUserId { get; set; }
}

public static class ShippingRules
{
    /// <summary>The status a shipment reaches from its actual milestones (the furthest wins); a manual Closed / Cancelled stays.</summary>
    public static ShipmentStatus Derive(ShipmentStatus current, IEnumerable<MilestoneCode> actual)
    {
        if (current is ShipmentStatus.Closed or ShipmentStatus.Cancelled) return current;
        var set = actual.ToHashSet();
        if (set.Contains(MilestoneCode.Delivered)) return ShipmentStatus.Delivered;
        if (set.Overlaps([MilestoneCode.Arrived, MilestoneCode.Discharged, MilestoneCode.CustomsCleared, MilestoneCode.OutForDelivery])) return ShipmentStatus.Arrived;
        if (set.Overlaps([MilestoneCode.Departed, MilestoneCode.Transshipment])) return ShipmentStatus.InTransit;
        if (set.Overlaps([MilestoneCode.BookingConfirmed, MilestoneCode.CargoReceived, MilestoneCode.Loaded])) return ShipmentStatus.Booked;
        return current == ShipmentStatus.Draft ? ShipmentStatus.Draft : ShipmentStatus.Booked;
    }

    /// <summary>TEU of the containers (20 = 1, 40 / 45 = 2, LCL = 0).</summary>
    public static decimal Teu(IEnumerable<CargoUnit> units) => units.Sum(u => u.Size switch { "20" => 1m, "40" or "45" => 2m, _ => 0m });

    public static string ModeLabel(ShipmentMode m) => m switch { ShipmentMode.SeaFcl => "بحري FCL", ShipmentMode.SeaLcl => "بحري LCL", ShipmentMode.Air => "جوي", _ => "بري" };
    public static string StatusLabel(ShipmentStatus s) => s switch
    {
        ShipmentStatus.Draft => "مسودة", ShipmentStatus.Booked => "محجوزة", ShipmentStatus.InTransit => "في الطريق", ShipmentStatus.Arrived => "وصلت",
        ShipmentStatus.Delivered => "سُلّمت", ShipmentStatus.Closed => "مغلقة", _ => "ملغاة",
    };
    public static string MilestoneLabel(MilestoneCode c) => c switch
    {
        MilestoneCode.BookingConfirmed => "تأكيد الحجز", MilestoneCode.CargoReceived => "استلام البضاعة", MilestoneCode.Loaded => "التحميل", MilestoneCode.Departed => "المغادرة",
        MilestoneCode.Transshipment => "المسافنة", MilestoneCode.Arrived => "الوصول", MilestoneCode.Discharged => "التفريغ", MilestoneCode.CustomsCleared => "التخليص",
        MilestoneCode.OutForDelivery => "خرجت للتسليم", _ => "التسليم",
    };
    public static string DocLabel(ShipDocType t) => t switch
    {
        ShipDocType.BillOfLading => "بوليصة الشحن", ShipDocType.AirWaybill => "بوليصة الشحن الجوي", ShipDocType.CommercialInvoice => "الفاتورة التجارية",
        ShipDocType.PackingList => "قائمة التعبئة", ShipDocType.CertificateOfOrigin => "شهادة المنشأ", ShipDocType.Insurance => "التأمين", _ => "أخرى",
    };
}

// ───────────── ساحات التخزين ─────────────

public class Yard : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string? City { get; set; }
    public string? Address { get; set; }
    public string? Note { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public enum ZoneKind { Container, General, Reefer, Hazmat, Open }

/// <summary>A zone of a yard with its capacity in storage units (container slots, pallet positions or tons for bulk / general cargo).</summary>
public class YardZone : Entity
{
    public Guid YardId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public ZoneKind Kind { get; set; }
    public int Capacity { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>What a storage rate is counted on: a 20' or 40' container, a pallet, a ton, or a unit (package).</summary>
public enum StorageUnit { Container20, Container40, Pallet, Ton, Unit }

public class StorageRate
{
    public StorageUnit Unit { get; set; }
    public decimal PerDay { get; set; }
    public int FreeDays { get; set; }
    public decimal HandlingIn { get; set; }
    public decimal HandlingOut { get; set; }
}

public enum StorageContractStatus { Draft, Active, Ended }

/// <summary>«عقد تخزين» (SC-) of a customer: a daily rate per unit after the free days, and handling in / out per unit.</summary>
public class StorageContract : Entity
{
    public string No { get; set; } = "";
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public Guid? YardId { get; set; }
    public DateOnly From { get; set; }
    public DateOnly? To { get; set; }
    public int PaymentDays { get; set; } = 30;
    public StorageContractStatus Status { get; set; } = StorageContractStatus.Draft;
    public List<StorageRate> Rates { get; set; } = [];
    public decimal VatRate { get; set; } = 0.15m;
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? ActivatedAt { get; set; }
    public Guid? ActivatedBy { get; set; }
}

public enum YardItemStatus { InYard, Out }
public enum ItemCondition { Sound, Damaged }

/// <summary>A container or a lot of goods in a yard («المخزون»), from its gate-in to its gate-out.</summary>
public class YardItem : Entity
{
    public string No { get; set; } = "";
    /// <summary>Container number or the lot / packages reference.</summary>
    public string Ref { get; set; } = "";
    public StorageUnit Unit { get; set; }
    /// <summary>1 for a container; pallets, tons or units for goods.</summary>
    public decimal Qty { get; set; } = 1;
    public string? Description { get; set; }
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public Guid? ContractId { get; set; }
    public Guid YardId { get; set; }
    public Guid? ZoneId { get; set; }
    public string? Slot { get; set; }
    public YardItemStatus Status { get; set; } = YardItemStatus.InYard;
    public DateTimeOffset GateInAt { get; set; }
    public DateTimeOffset? GateOutAt { get; set; }
    public ItemCondition InCondition { get; set; }
    public ItemCondition? OutCondition { get; set; }
    public bool Full { get; set; } = true;
    public string? Seal { get; set; }
    public Guid? ShipmentId { get; set; }
    public Guid? ClearanceTxnId { get; set; }
    /// <summary>Storage billed up to this day (inclusive); handling in / out billed once.</summary>
    public DateOnly? BilledThrough { get; set; }
    public bool InHandlingBilled { get; set; }
    public bool OutHandlingBilled { get; set; }
    public string? Note { get; set; }
    public Guid CreatedBy { get; set; }
}

public enum YardMoveType { GateIn, Transfer, GateOut }

/// <summary>A movement of a yard item (gate-in, transfer between zones, gate-out) with the truck and driver at the gate and the condition seen.</summary>
public class YardMove : Entity
{
    public Guid ItemId { get; set; }
    public YardMoveType Type { get; set; }
    public DateTimeOffset At { get; set; }
    public Guid? FromZoneId { get; set; }
    public Guid? ToZoneId { get; set; }
    public string? Slot { get; set; }
    public ItemCondition? Condition { get; set; }
    public Guid? VehicleId { get; set; }
    public string? Plate { get; set; }
    public Guid? DriverId { get; set; }
    public string? DriverName { get; set; }
    public Guid? TripId { get; set; }
    public string? Note { get; set; }
    public Guid ByUserId { get; set; }
}

public static class StorageRules
{
    /// <summary>Days in the yard, counting the gate-in and the gate-out day (in and out the same day = 1 day).</summary>
    public static int DaysStored(DateOnly inDay, DateOnly outDay) => Math.Max(1, outDay.DayNumber - inDay.DayNumber + 1);

    /// <summary>
    /// Chargeable days of an item inside [from, to]: the free days run from the gate-in day (gate-in 1st with 5 free days → charged from the 6th),
    /// and nothing after the gate-out day.
    /// </summary>
    public static int ChargeableDays(DateOnly inDay, DateOnly? outDay, int freeDays, DateOnly from, DateOnly to)
    {
        var start = inDay.AddDays(Math.Max(0, freeDays));
        if (from > start) start = from;
        var end = outDay is { } o && o < to ? o : to;
        return Math.Max(0, end.DayNumber - start.DayNumber + 1);
    }

    /// <summary>Storage fee of a stay: rate per unit per day × quantity × chargeable days.</summary>
    public static decimal Fee(decimal perDay, decimal qty, int days) => TradeMath.Round(perDay * qty * days);

    /// <summary>Total fee of a whole stay (gate-in to gate-out or to the given day).</summary>
    public static decimal StayFee(StorageRate r, decimal qty, DateOnly inDay, DateOnly outDay) =>
        Fee(r.PerDay, qty, ChargeableDays(inDay, outDay, r.FreeDays, inDay, outDay));

    /// <summary>The rate of the contract for this unit (null when the contract has none).</summary>
    public static StorageRate? RateFor(StorageContract? c, StorageUnit u) => c?.Rates.FirstOrDefault(r => r.Unit == u);

    /// <summary>Units of capacity an item takes in a zone: a 40' container takes 2 slots, everything else its count (tons and pallets by quantity).</summary>
    public static decimal Slots(StorageUnit u, decimal qty) => u switch { StorageUnit.Container20 => 1, StorageUnit.Container40 => 2, _ => qty };

    public static string UnitLabel(StorageUnit u) => u switch
    {
        StorageUnit.Container20 => "حاوية 20 قدم", StorageUnit.Container40 => "حاوية 40 قدم", StorageUnit.Pallet => "طبلية", StorageUnit.Ton => "طن", _ => "طرد",
    };
}
