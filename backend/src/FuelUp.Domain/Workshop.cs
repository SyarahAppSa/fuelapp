namespace FuelUp.Domain;

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// «مركز الخدمة» (workshop for EXTERNAL customers' vehicles; module «workshop», docs/PURCHASING.md §مركز الخدمة).
// Master data: car brands / models / colours / fault codes / service-centre locations (one table by kind), technicians, service types
// with labour rates, customers and their vehicles. Daily: check-in (customer, plate, km, photos, complaint) → diagnosis → estimate →
// customer approval → work (technician time, parts from the warehouse, external work) → quality check → delivery with the customer invoice,
// raised as an accounting event (receivable / revenue / output VAT) through the inventory accounting seam; parts leave the warehouse
// at the weighted average (cost of service).
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

public enum WsMasterKind { Brand, Model, Color, FaultCode, Location }

/// <summary>Stages of a service job. Declined = the customer refused the estimate (the car is returned without work, nothing billed).</summary>
public enum WsStage { CheckedIn, Estimated, AwaitingApproval, Approved, Declined, InProgress, QualityCheck, Ready, Delivered, Cancelled }

public enum WsLineKind { Labour, Part, External }

/// <summary>One master-data value: a brand, a model (ParentId = brand), a colour, a fault / complaint code, or a service-centre location.</summary>
public class WsMaster : Entity
{
    public WsMasterKind Kind { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public Guid? ParentId { get; set; }
    public string? Note { get; set; }
    public bool IsActive { get; set; } = true;
}

public class WsTechnician : Entity
{
    public string Name { get; set; } = "";
    public string? Phone { get; set; }
    public string? Specialty { get; set; }
    /// <summary>What an hour of this technician costs the company (wage + overhead): the cost side of labour.</summary>
    public decimal HourlyCost { get; set; }
    public Guid? LocationId { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>«نوع خدمة»: a sold service with its standard hours and the labour rate charged to the customer per hour.</summary>
public class WsServiceType : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public decimal LabourRate { get; set; }
    public decimal StdHours { get; set; }
    public bool IsActive { get; set; } = true;
}

public class WsCustomer : Entity
{
    public string Name { get; set; } = "";
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? VatNo { get; set; }
    public string? Address { get; set; }
    public bool IsActive { get; set; } = true;
    /// <summary>The customer of the books this service-center customer is invoiced as (linked or created on its first invoice; docs/ACCOUNTING.md §6ج).</summary>
    public Guid? AccountingCustomerId { get; set; }
}

public class WsVehicle : Entity
{
    public Guid CustomerId { get; set; }
    public string Plate { get; set; } = "";
    public string? Vin { get; set; }
    public Guid? BrandId { get; set; }
    public Guid? ModelId { get; set; }
    public int? Year { get; set; }
    public Guid? ColorId { get; set; }
    public decimal? LastKm { get; set; }
}

/// <summary>A line of the estimate / invoice: labour (service type × hours × rate), a part (item × qty × sale price) or external work.</summary>
public class WsLine
{
    public int LineNo { get; set; }
    public WsLineKind Kind { get; set; }
    public Guid? ServiceTypeId { get; set; }
    public Guid? CatalogId { get; set; }
    public string Description { get; set; } = "";
    public decimal Qty { get; set; }
    public decimal UnitPrice { get; set; }
    public decimal Amount { get; set; }
}

/// <summary>Technician time actually spent (the cost side; billed labour is on the estimate lines).</summary>
public class WsTime
{
    public Guid TechnicianId { get; set; }
    public string Technician { get; set; } = "";
    public decimal Hours { get; set; }
    public decimal Cost { get; set; }
    public DateOnly Date { get; set; }
    public string? Note { get; set; }
}

public class WsExternal
{
    public string Vendor { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal Cost { get; set; }
    public string? InvoiceNo { get; set; }
}

/// <summary>A part issued from the warehouse to the job (cost at the weighted average when issued).</summary>
public class WsPartUse
{
    public Guid CatalogId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public Guid WarehouseId { get; set; }
    public decimal Qty { get; set; }
    public decimal UnitCost { get; set; }
    public decimal Cost { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    /// <summary>The request's clientId: a re-sent issue (even of zero-cost parts, which raise no accounting event) is recognised by it.</summary>
    public Guid? ClientId { get; set; }
}

public class WsPhoto
{
    public Guid AttachmentId { get; set; }
    public string Kind { get; set; } = "checkin";
    public string? Note { get; set; }
}

/// <summary>«أمر خدمة»: one visit of a customer's vehicle to a service centre.</summary>
public class WsJob : Entity
{
    public string No { get; set; } = "";
    public Guid? LocationId { get; set; }
    public Guid CustomerId { get; set; }
    public Guid VehicleId { get; set; }
    public DateTimeOffset CheckInAt { get; set; } = DateTimeOffset.UtcNow;
    public decimal? Km { get; set; }
    public string? FuelLevel { get; set; }
    public string Complaint { get; set; } = "";
    public List<Guid> FaultCodeIds { get; set; } = new();
    public string? Diagnosis { get; set; }
    public Guid? TechnicianId { get; set; }
    public WsStage Stage { get; set; } = WsStage.CheckedIn;
    public DateOnly? PromisedDate { get; set; }
    public List<WsLine> Lines { get; set; } = new();
    public decimal VatRate { get; set; } = 0.15m;
    public decimal Subtotal { get; set; }
    public decimal Vat { get; set; }
    public decimal Total { get; set; }
    /// <summary>Customer decision on the estimate: who, how (هاتف / حضوري / توقيع / رسالة), when, and the estimate total approved.</summary>
    public string? ApprovedBy { get; set; }
    public string? ApprovalMethod { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public decimal? ApprovedTotal { get; set; }
    public string? DeclineReason { get; set; }
    public List<WsTime> Time { get; set; } = new();
    public List<WsPartUse> Parts { get; set; } = new();
    public List<WsExternal> External { get; set; } = new();
    public List<WsPhoto> Photos { get; set; } = new();
    public Guid? QcByUserId { get; set; }
    public DateTimeOffset? QcAt { get; set; }
    public string? QcNote { get; set; }
    public int QcFailures { get; set; }
    public DateTimeOffset? DeliveredAt { get; set; }
    public string? DeliveredTo { get; set; }
    public decimal? DeliveryKm { get; set; }
    public string? InvoiceNo { get; set; }
    public DateOnly? InvoiceDate { get; set; }
    public Guid CreatedBy { get; set; }
    public string? CancelReason { get; set; }
}

public static class WorkshopRules
{
    public static string Stage(WsStage s) => s switch
    {
        WsStage.CheckedIn => "استلام المركبة", WsStage.Estimated => "مسودة التقدير", WsStage.AwaitingApproval => "بانتظار موافقة العميل",
        WsStage.Approved => "موافَق عليه", WsStage.Declined => "رفض العميل", WsStage.InProgress => "قيد العمل", WsStage.QualityCheck => "فحص الجودة",
        WsStage.Ready => "جاهزة للتسليم", WsStage.Delivered => "سُلّمت وفُوترت", WsStage.Cancelled => "ملغى", _ => s.ToString(),
    };
    public static string Kind(WsMasterKind k) => k switch
    {
        WsMasterKind.Brand => "الماركة", WsMasterKind.Model => "الموديل", WsMasterKind.Color => "اللون", WsMasterKind.FaultCode => "رمز العطل", WsMasterKind.Location => "موقع مركز الخدمة", _ => k.ToString(),
    };
    public static string Line(WsLineKind k) => k switch { WsLineKind.Labour => "عمالة", WsLineKind.Part => "قطع", WsLineKind.External => "عمل خارجي", _ => k.ToString() };

    /// <summary>Which stage may follow which (anything else is refused).</summary>
    public static bool CanMove(WsStage from, WsStage to) => (from, to) switch
    {
        (WsStage.CheckedIn or WsStage.Estimated or WsStage.AwaitingApproval or WsStage.Declined, WsStage.Estimated) => true,
        (WsStage.Estimated, WsStage.AwaitingApproval) => true,
        (WsStage.AwaitingApproval, WsStage.Approved or WsStage.Declined) => true,
        (WsStage.Approved, WsStage.InProgress) => true,
        (WsStage.InProgress, WsStage.QualityCheck) => true,
        (WsStage.QualityCheck, WsStage.Ready or WsStage.InProgress) => true,
        (WsStage.Ready, WsStage.Delivered) => true,
        (WsStage.Declined, WsStage.Delivered) => true,   // the car leaves without work: nothing billed
        (not (WsStage.Delivered or WsStage.Cancelled), WsStage.Cancelled) => true,
        _ => false,
    };

    /// <summary>Line amounts, subtotal, VAT (rounded per document) and total.</summary>
    public static (decimal Sub, decimal Vat, decimal Total) Totals(List<WsLine> lines, decimal vatRate)
    {
        foreach (var l in lines) l.Amount = Math.Round(l.Qty * l.UnitPrice, 2, MidpointRounding.AwayFromZero);
        var sub = lines.Sum(l => l.Amount);
        var vat = Math.Round(sub * vatRate, 2, MidpointRounding.AwayFromZero);
        return (sub, vat, sub + vat);
    }

    /// <summary>Job margin: billed revenue (before VAT) minus actual cost (parts at average + technician hours × cost + external).</summary>
    public static (decimal Revenue, decimal Cost, decimal Margin, decimal? MarginPct) Margin(WsJob j)
    {
        var revenue = j.Stage == WsStage.Delivered && j.InvoiceNo is not null ? j.Subtotal : 0;
        var cost = j.Parts.Sum(p => p.Cost) + j.Time.Sum(t => t.Cost) + j.External.Sum(e => e.Cost);
        return (revenue, cost, revenue - cost, revenue > 0 ? Math.Round((revenue - cost) / revenue * 100, 1) : null);
    }
}
