using System.Globalization;

namespace FuelUp.Domain;

// «المشتريات والمستودعات» + «ورشة الصيانة» (docs/PURCHASING.md).
// The item master is the existing «كتالوج القطع» (PartCatalog, extended); quantity stock stays in StockBalance and its ledger stays the
// append-only PartMovement; serial items stay Part rows; fuel stock stays in the site tank ledger (a «مستودع وقود» points at a tank).
// New here: suppliers, the purchasing documents (requisition → RFQ → quotations → PO → GRN → match → return / landed cost),
// the warehouse documents (issue, transfer in transit, adjustment with approval, stocktake with freeze) and preventive maintenance.

public enum ItemType { SparePart, Consumable, Fuel, Service, Asset }

/// <summary>Kind of a warehouse. Fuel = a site tank seen as a warehouse (balance from the tank ledger); Transit = the company's
/// «بضاعة في الطريق» (created on the first shipped transfer).</summary>
public enum WarehouseKind { General, Fuel, Transit }

public enum PurchaseRequestStatus { Draft, Submitted, Approved, Rejected, Ordered, Cancelled }
public enum RfqStatus { Draft, Sent, Awarded, Cancelled }
public enum SupplierQuoteStatus { Received, Awarded, NotAwarded }
public enum PurchaseOrderStatus { Draft, PendingApproval, Approved, PartiallyReceived, Received, Closed, Cancelled, Rejected }
/// <summary>Posted documents never change: corrections are new documents (a return, an adjustment) linked to the original.</summary>
public enum StockDocStatus { Draft, PendingApproval, Posted, Rejected, Cancelled }
public enum TransferStatus { Draft, InTransit, Received, Cancelled }
public enum StocktakeStatus { Draft, Frozen, Submitted, Approved, Cancelled }
public enum LandedCostMethod { Value, Qty, Weight }
public enum MatchLineState { Matched, PriceVariance, QtyOverInvoiced, NotReceived, OverReceived }
public enum IssueTarget { Vehicle, Equipment, Project, CostCenter, WorkOrder, Department }

// ───────────── item master (extends PartCatalog) ─────────────

/// <summary>«شجرة الأصناف»: a category with an optional parent.</summary>
public class ItemCategory : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public Guid? ParentId { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>An alternative unit of an item: <see cref="Factor"/> base units in one of it (a carton of 12 = 12). The base unit is PartCatalog.Unit.</summary>
public class UnitConversion
{
    public string Unit { get; set; } = "";
    public decimal Factor { get; set; } = 1;
    public string? Barcode { get; set; }
}

/// <summary>«صنف مجمّع»: issuing one kit issues its components.</summary>
public class KitComponent
{
    public Guid CatalogId { get; set; }
    public decimal Qty { get; set; }
}

// ───────────── suppliers ─────────────

/// <summary>«المورد»: who we buy parts, consumables, fuel and services from. (Carriers stay in «الناقلون»; accounting's AP uses this id.)</summary>
public class Supplier : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string? VatNo { get; set; }
    public string? CrNo { get; set; }
    public string? ContactName { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? Address { get; set; }
    public int PaymentDays { get; set; } = 30;
    public string? PaymentTerms { get; set; }
    public List<string> Categories { get; set; } = new();
    public bool Approved { get; set; } = true;
    public bool IsActive { get; set; } = true;
    public string? Notes { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

// ───────────── purchasing documents ─────────────

public class DocLine
{
    public int LineNo { get; set; }
    /// <summary>Catalogue item; null for a free-text line (a service or an item not catalogued yet).</summary>
    public Guid? CatalogId { get; set; }
    public string Description { get; set; } = "";
    public string Unit { get; set; } = "";
    /// <summary>Base units in one <see cref="Unit"/> (1 for the base unit).</summary>
    public decimal Factor { get; set; } = 1;
    public decimal Qty { get; set; }
    public decimal UnitPrice { get; set; }
    public string? Note { get; set; }
    public Guid? RequestId { get; set; }
    public int? RequestLineNo { get; set; }
}

public class Approval
{
    public int Level { get; set; }
    public Guid By { get; set; }
    public string ByName { get; set; } = "";
    public DateTimeOffset At { get; set; }
    public string? Note { get; set; }
}

/// <summary>«طلب شراء» from a department: Draft → Submitted → Approved / Rejected → Ordered (when a PO covers it).</summary>
public class PurchaseRequest : Entity
{
    public string No { get; set; } = "";
    public string Department { get; set; } = "";
    public string? Purpose { get; set; }
    public DateOnly? NeededBy { get; set; }
    public Guid? WarehouseId { get; set; }
    public Guid? ContractId { get; set; }
    public string? CostCenter { get; set; }
    public Guid? VehicleId { get; set; }
    public Guid? WorkOrderId { get; set; }
    public string Priority { get; set; } = "عادي";
    public PurchaseRequestStatus Status { get; set; }
    public List<DocLine> Lines { get; set; } = new();
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }
    public Guid? DecidedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }
}

/// <summary>«طلب عرض سعر» to several suppliers (printable; sending by e-mail goes through <c>IRfqSender</c>).</summary>
public class Rfq : Entity
{
    public string No { get; set; } = "";
    public string Title { get; set; } = "";
    public List<Guid> RequestIds { get; set; } = new();
    public List<Guid> SupplierIds { get; set; } = new();
    public List<DocLine> Lines { get; set; } = new();
    public DateOnly? DueDate { get; set; }
    public string? Terms { get; set; }
    public RfqStatus Status { get; set; }
    public DateTimeOffset? SentAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

public class QuoteLine
{
    public int LineNo { get; set; }
    public decimal Qty { get; set; }
    public decimal UnitPrice { get; set; }
    public string? Note { get; set; }
}

/// <summary>«عرض المورد» recorded against an RFQ.</summary>
public class SupplierQuote : Entity
{
    public Guid RfqId { get; set; }
    public Guid SupplierId { get; set; }
    public string? SupplierRef { get; set; }
    public DateOnly Date { get; set; }
    public DateOnly? ValidUntil { get; set; }
    public int DeliveryDays { get; set; }
    public int PaymentDays { get; set; }
    public string? PaymentTerms { get; set; }
    public decimal VatRate { get; set; }
    public List<QuoteLine> Lines { get; set; } = new();
    public decimal Subtotal { get; set; }
    public SupplierQuoteStatus Status { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

public class PoLine : DocLine
{
    /// <summary>Received / returned / invoiced quantities in the line's unit, kept with the PO under a row lock by the receipt, return and match.</summary>
    public decimal ReceivedQty { get; set; }
    public decimal ReturnedQty { get; set; }
    public decimal InvoicedQty { get; set; }
}

/// <summary>«أمر شراء»: approval levels by amount (distinct approvers, never the author), then partial receipts until received or closed.</summary>
public class PurchaseOrder : Entity
{
    public string No { get; set; } = "";
    public Guid SupplierId { get; set; }
    public string SupplierName { get; set; } = "";
    public Guid? RfqId { get; set; }
    public Guid? QuoteId { get; set; }
    public List<Guid> RequestIds { get; set; } = new();
    public DateOnly Date { get; set; }
    public DateOnly? ExpectedDate { get; set; }
    public Guid? WarehouseId { get; set; }
    public Guid? ContractId { get; set; }
    public string? CostCenter { get; set; }
    public int PaymentDays { get; set; }
    public string? PaymentTerms { get; set; }
    public decimal VatRate { get; set; }
    public List<PoLine> Lines { get; set; } = new();
    public decimal Subtotal { get; set; }
    public decimal Vat { get; set; }
    public decimal Total { get; set; }
    public int RequiredApprovals { get; set; } = 1;
    public List<Approval> Approvals { get; set; } = new();
    public PurchaseOrderStatus Status { get; set; }
    public string? Note { get; set; }
    public string? CloseReason { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
}

public class GrnLine
{
    public int LineNo { get; set; }
    public int? PoLineNo { get; set; }
    public Guid? CatalogId { get; set; }
    public string Description { get; set; } = "";
    public string Unit { get; set; } = "";
    public decimal Factor { get; set; } = 1;
    /// <summary>Accepted quantity in <see cref="Unit"/>.</summary>
    public decimal Qty { get; set; }
    public decimal RejectedQty { get; set; }
    public string? RejectReason { get; set; }
    /// <summary>Purchase price per <see cref="Unit"/> (from the PO line).</summary>
    public decimal UnitPrice { get; set; }
    /// <summary>Freight, customs… allocated to this line by landed-cost documents (total for the line).</summary>
    public decimal LandedCost { get; set; }
    public string? Bin { get; set; }
    public string? LotNo { get; set; }
    public DateOnly? ExpiryDate { get; set; }
    public List<string> Serials { get; set; } = new();
    /// <summary>Individual parts created by the posting (serial items).</summary>
    public List<Guid> PartIds { get; set; } = new();
    public decimal ReturnedQty { get; set; }
}

/// <summary>«سند استلام بضاعة» (GRN): Draft → Posted. Posting adds stock at cost and moves the item's weighted average.</summary>
public class GoodsReceipt : Entity
{
    public string No { get; set; } = "";
    public Guid? PurchaseOrderId { get; set; }
    public string? PurchaseOrderNo { get; set; }
    public Guid SupplierId { get; set; }
    public string SupplierName { get; set; } = "";
    public Guid WarehouseId { get; set; }
    public DateOnly Date { get; set; }
    public string? DeliveryNote { get; set; }
    public List<GrnLine> Lines { get; set; } = new();
    public decimal Value { get; set; }
    public decimal LandedTotal { get; set; }
    public StockDocStatus Status { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? PostedAt { get; set; }
    public Guid? PostedBy { get; set; }
    /// <summary>Client key: posting the same receipt twice (double click, retry) posts once.</summary>
    public Guid? ClientId { get; set; }
}

public class ReturnLine
{
    public int GrnLineNo { get; set; }
    public Guid? CatalogId { get; set; }
    public string Description { get; set; } = "";
    public decimal Qty { get; set; }
    public decimal UnitCost { get; set; }
    public List<Guid> PartIds { get; set; } = new();
    public string? Reason { get; set; }
}

/// <summary>«مرتجع مشتريات» against a posted GRN: takes the stock out at the receipt cost; reduces the PO's received quantity.</summary>
public class PurchaseReturn : Entity
{
    public string No { get; set; } = "";
    public Guid GoodsReceiptId { get; set; }
    public string GoodsReceiptNo { get; set; } = "";
    public Guid? PurchaseOrderId { get; set; }
    public Guid SupplierId { get; set; }
    public string SupplierName { get; set; } = "";
    public Guid WarehouseId { get; set; }
    public DateOnly Date { get; set; }
    public string Reason { get; set; } = "";
    public List<ReturnLine> Lines { get; set; } = new();
    public decimal Value { get; set; }
    public StockDocStatus Status { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? PostedAt { get; set; }
}

public class LandedCharge
{
    public string Kind { get; set; } = "";
    public string? Vendor { get; set; }
    public string? Ref { get; set; }
    public decimal Amount { get; set; }
}

public class LandedAllocation
{
    public Guid GoodsReceiptId { get; set; }
    public string GoodsReceiptNo { get; set; } = "";
    public int LineNo { get; set; }
    public Guid? CatalogId { get; set; }
    public string Description { get; set; } = "";
    public decimal Basis { get; set; }
    public decimal Amount { get; set; }
    /// <summary>Part of <see cref="Amount"/> added to stock value (the rest went to cost: the goods were already issued).</summary>
    public decimal ToStock { get; set; }
    public decimal ToExpense { get; set; }
}

/// <summary>«تكاليف إضافية على الاستلام»: freight, customs, insurance… spread over GRN lines by value, quantity or weight.</summary>
public class LandedCost : Entity
{
    public string No { get; set; } = "";
    public List<Guid> GoodsReceiptIds { get; set; } = new();
    public LandedCostMethod Method { get; set; }
    public List<LandedCharge> Charges { get; set; } = new();
    public List<LandedAllocation> Allocations { get; set; } = new();
    public decimal Total { get; set; }
    public DateOnly Date { get; set; }
    public StockDocStatus Status { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? PostedAt { get; set; }
}

public class MatchLine
{
    public int PoLineNo { get; set; }
    public string Description { get; set; } = "";
    public decimal OrderedQty { get; set; }
    public decimal ReceivedQty { get; set; }
    public decimal PreviouslyInvoicedQty { get; set; }
    public decimal InvoiceQty { get; set; }
    public decimal PoPrice { get; set; }
    public decimal InvoicePrice { get; set; }
    public decimal QtyVariance { get; set; }
    public decimal PriceVariance { get; set; }
    public decimal Amount { get; set; }
    public MatchLineState State { get; set; }
    public string Message { get; set; } = "";
}

/// <summary>
/// «المطابقة الثلاثية» recorded for a supplier invoice (PO / GRN / invoice). The supplier bill itself (AP, payment, VAT return) lives in accounting:
/// it calls the match, and when the match is accepted the invoiced quantities are booked on the PO so the same goods are not invoiced twice.
/// </summary>
public class InvoiceMatch : Entity
{
    public Guid PurchaseOrderId { get; set; }
    public string PurchaseOrderNo { get; set; } = "";
    public Guid SupplierId { get; set; }
    public string SupplierInvoiceNo { get; set; } = "";
    public DateOnly InvoiceDate { get; set; }
    public List<MatchLine> Lines { get; set; } = new();
    public decimal Subtotal { get; set; }
    public decimal Vat { get; set; }
    public decimal Total { get; set; }
    public bool Matched { get; set; }
    /// <summary>Accepted with variances by a person (reason required).</summary>
    public string? OverrideReason { get; set; }
    /// <summary>The bill in accounting this match belongs to, when accounting sends it.</summary>
    public string? ExternalRef { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public Guid ByUserId { get; set; }
}

// ───────────── warehouse documents ─────────────

public class StockLine
{
    public int LineNo { get; set; }
    public Guid CatalogId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Unit { get; set; } = "";
    public decimal Factor { get; set; } = 1;
    /// <summary>Quantity in <see cref="Unit"/> (signed for adjustments).</summary>
    public decimal Qty { get; set; }
    public decimal ReceivedQty { get; set; }
    /// <summary>Cost per base unit when posted (the weighted average, or the adjustment's cost for a gain).</summary>
    public decimal UnitCost { get; set; }
    public decimal Value { get; set; }
    public List<Guid> PartIds { get; set; } = new();
    public string? LotNo { get; set; }
    public string? Note { get; set; }
    /// <summary>Issue of a kit: the kit this component line came from.</summary>
    public Guid? KitId { get; set; }
}

/// <summary>«إذن صرف» to a vehicle, equipment, project, cost center, work order or department. Posted at once (stock never below zero).</summary>
public class StockIssue : Entity
{
    public string No { get; set; } = "";
    public Guid WarehouseId { get; set; }
    public IssueTarget Target { get; set; }
    public Guid? TargetId { get; set; }
    public string TargetName { get; set; } = "";
    public Guid? VehicleId { get; set; }
    public Guid? WorkOrderId { get; set; }
    public Guid? ContractId { get; set; }
    public string? CostCenter { get; set; }
    public string? Reason { get; set; }
    public string? ReceivedBy { get; set; }
    public decimal? Km { get; set; }
    public List<StockLine> Lines { get; set; } = new();
    public decimal Value { get; set; }
    public StockDocStatus Status { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public Guid ByUserId { get; set; }
    public Guid? ClientId { get; set; }
}

/// <summary>«تحويل مخزني»: shipped from one warehouse into «بضاعة في الطريق», received at the other (a shortage becomes an adjustment for approval).</summary>
public class StockTransfer : Entity
{
    public string No { get; set; } = "";
    public Guid FromWarehouseId { get; set; }
    public Guid ToWarehouseId { get; set; }
    public List<StockLine> Lines { get; set; } = new();
    public TransferStatus Status { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? ShippedAt { get; set; }
    public Guid? ShippedBy { get; set; }
    public DateTimeOffset? ReceivedAt { get; set; }
    public Guid? ReceivedBy { get; set; }
    public Guid? ShortageAdjustmentId { get; set; }
}

/// <summary>«تسوية مخزون» with a reason, approved by another person (StockApprove) before it moves stock.</summary>
public class StockAdjustment : Entity
{
    public string No { get; set; } = "";
    public Guid WarehouseId { get; set; }
    public string Reason { get; set; } = "";
    public string? Note { get; set; }
    public List<StockLine> Lines { get; set; } = new();
    public decimal Value { get; set; }
    public StockDocStatus Status { get; set; }
    public string? SourceType { get; set; }
    public Guid? SourceId { get; set; }
    public string? SourceNo { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public Guid? DecidedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }
}

public class StocktakeLine
{
    public Guid CatalogId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Unit { get; set; } = "";
    public string? Bin { get; set; }
    public decimal BookQty { get; set; }
    public decimal? CountedQty { get; set; }
    public decimal UnitCost { get; set; }
    public string? Note { get; set; }
}

/// <summary>«الجرد»: count sheet of a warehouse; freezing it stops its movements until the count is approved (variances → one adjustment) or cancelled.</summary>
public class Stocktake : Entity
{
    public string No { get; set; } = "";
    public Guid WarehouseId { get; set; }
    public bool Blind { get; set; }
    public string? Note { get; set; }
    public List<StocktakeLine> Lines { get; set; } = new();
    public StocktakeStatus Status { get; set; }
    public Guid? AdjustmentId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? FrozenAt { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }
    public Guid? SubmittedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public Guid? DecidedBy { get; set; }
}

/// <summary>
/// Outbox of the accounting events of the module (docs/PURCHASING.md «واجهة الأحداث المحاسبية»). Every posting writes one row (unique key,
/// so a retried posting writes it once) and hands it to <c>IInventoryAccounting</c>; the default implementation records only.
/// </summary>
public class InventoryEvent : Entity
{
    public string Key { get; set; } = "";
    public string Event { get; set; } = "";
    public string SourceType { get; set; } = "";
    public Guid SourceId { get; set; }
    public string SourceNo { get; set; } = "";
    public DateOnly Date { get; set; }
    public decimal Amount { get; set; }
    public List<InventoryPostingLine> Lines { get; set; } = new();
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    /// <summary>Set by the accounting implementation once it has posted the entry.</summary>
    public string? PostedRef { get; set; }
    public DateTimeOffset? PostedAt { get; set; }
    /// <summary>In the books (docs/ACCOUNTING.md §6ج): «posted» (PostedRef = entry no.), «pending-gl» (with the reason) or «history» (before «بداية الترحيل»).</summary>
    public string GlStatus { get; set; } = "pending-gl";
    public string? GlProblem { get; set; }
}

/// <summary>One side of an accounting event: an account ROLE (accounting maps roles to its chart) with dimensions.</summary>
public class InventoryPostingLine
{
    public string Role { get; set; } = "";
    public decimal Debit { get; set; }
    public decimal Credit { get; set; }
    public Guid? CatalogId { get; set; }
    public Guid? WarehouseId { get; set; }
    public Guid? SupplierId { get; set; }
    public Guid? VehicleId { get; set; }
    public Guid? ContractId { get; set; }
    public string? CostCenter { get; set; }
    /// <summary>The customer of the books (customers table, the same id as a ledger line's CustomerId): receivable and revenue of a service-center invoice.</summary>
    public Guid? CustomerId { get; set; }
    /// <summary>«مركز الخدمة»: the service-center customer (ws_customers) the books' customer is linked to.</summary>
    public Guid? WsCustomerId { get; set; }
    public string? Memo { get; set; }
}

// ───────────── maintenance workshop ─────────────

/// <summary>«خطة صيانة وقائية» of a vehicle or an equipment: every N km / hours / days, whichever comes first.</summary>
public class MaintenancePlan : Entity
{
    public string Name { get; set; } = "";
    public Guid? VehicleId { get; set; }
    public Guid? EquipmentId { get; set; }
    public decimal? EveryKm { get; set; }
    public decimal? EveryHours { get; set; }
    public int? EveryDays { get; set; }
    public decimal? AlertKm { get; set; }
    public decimal? AlertHours { get; set; }
    public int? AlertDays { get; set; }
    public DateOnly? LastDate { get; set; }
    public decimal? LastKm { get; set; }
    public decimal? LastHours { get; set; }
    public List<KitComponent> Parts { get; set; } = new();
    public string? Tasks { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>A km / hour meter reading of a vehicle or equipment entered in the workshop (besides trip loadings and tank issues).</summary>
public class AssetReading : Entity
{
    public Guid? VehicleId { get; set; }
    public Guid? EquipmentId { get; set; }
    public decimal? Km { get; set; }
    public decimal? Hours { get; set; }
    public DateTimeOffset At { get; set; }
    public Guid ByUserId { get; set; }
    public string? Note { get; set; }
}

public class WoLabour
{
    public string Technician { get; set; } = "";
    public decimal Hours { get; set; }
    public decimal Rate { get; set; }
    public string? Note { get; set; }
    public DateOnly? Date { get; set; }
}

public class WoExternal
{
    public string Vendor { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal Cost { get; set; }
    public string? InvoiceNo { get; set; }
}

// ───────────── rules (pure, unit-tested) ─────────────

public static class InventoryMath
{
    public static decimal R2(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);
    public static decimal R4(decimal v) => Math.Round(v, 4, MidpointRounding.AwayFromZero);
    public static string N(decimal v) => v.ToString("#,0.##", CultureInfo.InvariantCulture);

    /// <summary>
    /// Perpetual weighted average after a receipt: (on hand × average + in qty × in cost) / (on hand + in qty). Stock never goes below zero, so
    /// an empty stock takes the receipt cost. A negative in-quantity (a return at its receipt cost) leaves the average unchanged when the
    /// stock empties or when the result would be negative.
    /// </summary>
    public static decimal WeightedAverage(decimal onHand, decimal avg, decimal inQty, decimal inUnitCost)
    {
        if (onHand < 0) throw new DomainException("رصيد المخزون لا يكون سالبًا.");
        var qty = onHand + inQty;
        if (qty <= 0) return inQty > 0 ? R4(inUnitCost) : avg;
        if (onHand == 0) return R4(inUnitCost);
        var value = onHand * avg + inQty * inUnitCost;
        if (value < 0) return avg;
        return R4(value / qty);
    }

    /// <summary>Adds a value (landed cost) to the stock on hand: the average rises by value / on hand.</summary>
    public static decimal AddValue(decimal onHand, decimal avg, decimal value) => onHand <= 0 ? avg : R4((onHand * avg + value) / onHand);

    /// <summary>Base units in <paramref name="unit"/> of the item: 1 for its base unit, the conversion's factor for another unit.</summary>
    public static decimal Factor(string baseUnit, IEnumerable<UnitConversion> units, string? unit)
    {
        if (string.IsNullOrWhiteSpace(unit) || string.Equals(unit.Trim(), baseUnit?.Trim() ?? "", StringComparison.OrdinalIgnoreCase)) return 1;
        var u = units.FirstOrDefault(x => string.Equals(x.Unit.Trim(), unit.Trim(), StringComparison.OrdinalIgnoreCase))
                ?? throw new DomainException($"الوحدة «{unit}» غير معرّفة لهذا الصنف (الوحدة الأساسية «{baseUnit}»).");
        if (u.Factor <= 0) throw new DomainException($"معامل الوحدة «{unit}» يجب أن يكون أكبر من صفر.");
        return u.Factor;
    }

    /// <summary>Converts a quantity between two units of the same item through the base unit.</summary>
    public static decimal Convert(decimal qty, string baseUnit, IEnumerable<UnitConversion> units, string? from, string? to)
    {
        var list = units.ToList();
        return qty * Factor(baseUnit, list, from) / Factor(baseUnit, list, to);
    }

    /// <summary>The checks a unit list must pass: names unique and different from the base unit, factors &gt; 0.</summary>
    public static void ValidateUnits(string baseUnit, IReadOnlyList<UnitConversion> units)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { baseUnit?.Trim() ?? "" };
        foreach (var u in units)
        {
            if (string.IsNullOrWhiteSpace(u.Unit)) throw new DomainException("اسم الوحدة مطلوب.");
            if (!seen.Add(u.Unit.Trim())) throw new DomainException($"الوحدة «{u.Unit}» مكررة أو هي الوحدة الأساسية.");
            if (u.Factor <= 0) throw new DomainException($"معامل الوحدة «{u.Unit}» يجب أن يكون أكبر من صفر.");
        }
    }

    /// <summary>Stock never goes below zero: the quantity taken must be available.</summary>
    public static decimal Take(decimal onHand, decimal qty, string item = "الصنف", string? unit = null)
    {
        if (qty <= 0) throw new DomainException("الكمية يجب أن تكون أكبر من صفر.");
        if (qty > onHand) throw new DomainException($"الكمية غير متوفرة: المتاح من «{item}» {N(onHand)}{(unit is null ? "" : " " + unit)} فقط.");
        return onHand - qty;
    }

    /// <summary>Explodes a kit line into its components (qty × component qty); a plain item is returned as is.</summary>
    public static List<(Guid CatalogId, decimal Qty, Guid? KitId)> Explode(Guid catalogId, decimal qty, IReadOnlyList<KitComponent>? components)
    {
        if (components is not { Count: > 0 }) return [(catalogId, qty, null)];
        return components.Select(c => (c.CatalogId, qty * c.Qty, (Guid?)catalogId)).ToList();
    }

    /// <summary>
    /// «توزيع التكاليف الإضافية»: spreads <paramref name="total"/> over the lines in proportion to their value, quantity or weight, rounded to
    /// halalas; the rounding remainder goes to the line with the largest basis so the allocations add up to the total exactly.
    /// </summary>
    public static List<decimal> Distribute(decimal total, IReadOnlyList<decimal> basis)
    {
        if (total < 0) throw new DomainException("التكاليف الإضافية لا تكون سالبة.");
        if (basis.Count == 0) throw new DomainException("لا توجد بنود للتوزيع عليها.");
        if (basis.Any(b => b < 0)) throw new DomainException("أساس التوزيع لا يكون سالبًا.");
        var sum = basis.Sum();
        if (sum <= 0) throw new DomainException("أساس التوزيع صفر: لا يمكن التوزيع بهذه الطريقة (أدخل الأوزان أو اختر القيمة).");
        var r = basis.Select(b => R2(total * b / sum)).ToList();
        var diff = total - r.Sum();
        if (diff != 0)
        {
            var i = basis.Select((b, ix) => (b, ix)).OrderByDescending(x => x.b).First().ix;
            r[i] += diff;
        }
        return r;
    }

    /// <summary>The part of a landed cost that stays in stock: in proportion of the line's quantity still on hand.</summary>
    public static (decimal ToStock, decimal ToExpense) SplitLanded(decimal amount, decimal lineQty, decimal onHand)
    {
        if (lineQty <= 0) return (0, amount);
        var share = Math.Min(1m, Math.Max(0m, onHand) / lineQty);
        var stock = R2(amount * share);
        return (stock, amount - stock);
    }

    /// <summary>FIFO option (documented, not the default): cost of taking <paramref name="qty"/> from receipt layers, oldest first.</summary>
    public static (decimal Cost, List<(decimal Qty, decimal UnitCost)> Left) Fifo(IReadOnlyList<(decimal Qty, decimal UnitCost)> layers, decimal qty)
    {
        if (qty > layers.Sum(l => l.Qty)) throw new DomainException("الكمية غير متوفرة في طبقات المخزون.");
        var left = new List<(decimal, decimal)>(); decimal cost = 0, need = qty;
        foreach (var (q, c) in layers)
        {
            var take = Math.Min(q, need); cost += take * c; need -= take;
            if (q - take > 0) left.Add((q - take, c));
        }
        return (R2(cost), left);
    }

    /// <summary>Count variance (counted − book) and its value at the unit cost.</summary>
    public static (decimal Qty, decimal Value) Variance(decimal book, decimal counted, decimal unitCost) => (counted - book, R2((counted - book) * unitCost));

    public static (decimal Subtotal, decimal Vat, decimal Total) Totals(IEnumerable<(decimal Qty, decimal Price)> lines, decimal vatRate)
    {
        var sub = R2(lines.Sum(l => R2(l.Qty * l.Price)));
        var vat = R2(sub * vatRate);
        return (sub, vat, sub + vat);
    }
}

/// <summary>Purchase-order approval levels: one approver up to the first threshold, one more beyond each threshold.</summary>
public static class PurchaseApprovalRules
{
    public static readonly decimal[] DefaultThresholds = [10_000m, 100_000m];

    public static int Required(decimal total, IEnumerable<decimal> thresholds) => 1 + thresholds.Count(t => total > t);

    public static decimal[] Parse(string? setting)
    {
        if (string.IsNullOrWhiteSpace(setting)) return DefaultThresholds;
        var list = setting.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(s => decimal.TryParse(s, NumberStyles.Number, CultureInfo.InvariantCulture, out var v) ? v : -1).ToList();
        if (list.Any(v => v <= 0)) throw new DomainException("حدود الاعتماد أرقام موجبة مفصولة بفواصل.");
        return list.Order().ToArray();
    }
}

public record MatchTolerance(decimal QtyPct = 0, decimal PricePct = 0.02m, decimal PriceAbs = 0.5m);

/// <summary>
/// «المطابقة الثلاثية»: for each PO line the invoice quantity must not exceed what was received (net of returns) and not yet invoiced, within the
/// quantity tolerance; the invoice price must stay within the price tolerance (percent of the PO price or an absolute amount, whichever is larger).
/// </summary>
public static class ThreeWayMatch
{
    public record Input(int PoLineNo, string Description, decimal OrderedQty, decimal PoPrice, decimal ReceivedQty, decimal ReturnedQty, decimal InvoicedQty, decimal InvoiceQty, decimal InvoicePrice);

    public static MatchLine Line(Input i, MatchTolerance t)
    {
        var netReceived = i.ReceivedQty - i.ReturnedQty;
        var open = netReceived - i.InvoicedQty;
        var qtyVar = i.InvoiceQty - open;
        var priceVar = i.InvoicePrice - i.PoPrice;
        var priceTol = Math.Max(t.PriceAbs, Math.Abs(i.PoPrice) * t.PricePct);
        var qtyTol = Math.Max(0, open) * t.QtyPct;
        MatchLineState state; string msg;
        if (netReceived > i.OrderedQty * (1 + t.QtyPct)) { state = MatchLineState.OverReceived; msg = $"المستلم {InventoryMath.N(netReceived)} أكثر من المطلوب {InventoryMath.N(i.OrderedQty)}"; }
        else if (i.InvoiceQty > 0 && open <= 0) { state = MatchLineState.NotReceived; msg = netReceived == 0 ? "لم يُستلم شيء من هذا البند" : "كل المستلم فوتر من قبل"; }
        else if (qtyVar > qtyTol) { state = MatchLineState.QtyOverInvoiced; msg = $"المفوتر {InventoryMath.N(i.InvoiceQty)} أكثر من المستلم غير المفوتر {InventoryMath.N(open)}"; }
        else if (Math.Abs(priceVar) > priceTol) { state = MatchLineState.PriceVariance; msg = $"سعر الفاتورة {InventoryMath.N(i.InvoicePrice)} يختلف عن أمر الشراء {InventoryMath.N(i.PoPrice)} بأكثر من الحد"; }
        else { state = MatchLineState.Matched; msg = "مطابق"; }
        return new MatchLine
        {
            PoLineNo = i.PoLineNo, Description = i.Description, OrderedQty = i.OrderedQty, ReceivedQty = netReceived, PreviouslyInvoicedQty = i.InvoicedQty,
            InvoiceQty = i.InvoiceQty, PoPrice = i.PoPrice, InvoicePrice = i.InvoicePrice, QtyVariance = qtyVar > 0 ? qtyVar : 0, PriceVariance = priceVar,
            Amount = InventoryMath.R2(i.InvoiceQty * i.InvoicePrice), State = state, Message = msg,
        };
    }

    public static (List<MatchLine> Lines, bool Matched) Evaluate(IEnumerable<Input> lines, MatchTolerance t)
    {
        var r = lines.Select(l => Line(l, t)).ToList();
        return (r, r.Count > 0 && r.All(l => l.State == MatchLineState.Matched));
    }
}

/// <summary>Preventive maintenance due state: by km, hours or days, whichever is reached first.</summary>
public static class MaintenanceRules
{
    public enum Due { Ok, Soon, Due }
    public record State(Due Status, string Label, decimal? NextKm, decimal? NextHours, DateOnly? NextDate, decimal? KmLeft, decimal? HoursLeft, int? DaysLeft);

    public static State Evaluate(MaintenancePlan p, decimal? km, decimal? hours, DateOnly today)
    {
        var nextKm = p.EveryKm is { } ek ? (p.LastKm ?? 0) + ek : (decimal?)null;
        var nextH = p.EveryHours is { } eh ? (p.LastHours ?? 0) + eh : (decimal?)null;
        var nextD = p.EveryDays is { } ed ? (p.LastDate ?? DateOnly.FromDateTime(p.CreatedAt.UtcDateTime)).AddDays(ed) : (DateOnly?)null;
        decimal? kmLeft = nextKm is { } nk && km is { } k ? nk - k : null;
        decimal? hLeft = nextH is { } nh && hours is { } h ? nh - h : null;
        int? dLeft = nextD is { } nd ? nd.DayNumber - today.DayNumber : null;
        var due = kmLeft <= 0 || hLeft <= 0 || dLeft <= 0;
        var soon = kmLeft <= (p.AlertKm ?? 500) || hLeft <= (p.AlertHours ?? 25) || dLeft <= (p.AlertDays ?? 7);
        var status = due ? Due.Due : soon ? Due.Soon : Due.Ok;
        var parts = new List<string>();
        if (kmLeft is { } a) parts.Add(a <= 0 ? $"تجاوز {InventoryMath.N(-a)} كم" : $"باقي {InventoryMath.N(a)} كم");
        if (hLeft is { } b) parts.Add(b <= 0 ? $"تجاوز {InventoryMath.N(-b)} ساعة" : $"باقي {InventoryMath.N(b)} ساعة");
        if (dLeft is { } c) parts.Add(c <= 0 ? $"متأخرة {-c} يوم" : $"باقي {c} يوم");
        var label = (status switch { Due.Due => "مستحقة", Due.Soon => "قريبة", _ => "في موعدها" }) + (parts.Count > 0 ? " — " + string.Join("، ", parts) : "");
        return new State(status, label, nextKm, nextH, nextD, kmLeft, hLeft, dLeft);
    }
}

public static class PurchasingText
{
    public static string Pr(PurchaseRequestStatus s) => s switch
    {
        PurchaseRequestStatus.Draft => "مسودة", PurchaseRequestStatus.Submitted => "بانتظار الاعتماد", PurchaseRequestStatus.Approved => "معتمد",
        PurchaseRequestStatus.Rejected => "مرفوض", PurchaseRequestStatus.Ordered => "صدر له أمر شراء", _ => "ملغى",
    };
    public static string Rfq(RfqStatus s) => s switch { RfqStatus.Draft => "مسودة", RfqStatus.Sent => "أُرسل للموردين", RfqStatus.Awarded => "تمت الترسية", _ => "ملغى" };
    public static string Po(PurchaseOrderStatus s) => s switch
    {
        PurchaseOrderStatus.Draft => "مسودة", PurchaseOrderStatus.PendingApproval => "بانتظار الاعتماد", PurchaseOrderStatus.Approved => "معتمد",
        PurchaseOrderStatus.PartiallyReceived => "مستلم جزئيًا", PurchaseOrderStatus.Received => "مستلم بالكامل", PurchaseOrderStatus.Closed => "مغلق",
        PurchaseOrderStatus.Rejected => "مرفوض", _ => "ملغى",
    };
    public static string Doc(StockDocStatus s) => s switch
    {
        StockDocStatus.Draft => "مسودة", StockDocStatus.PendingApproval => "بانتظار الاعتماد", StockDocStatus.Posted => "مرحّل",
        StockDocStatus.Rejected => "مرفوض", _ => "ملغى",
    };
    public static string Transfer(TransferStatus s) => s switch { TransferStatus.Draft => "مسودة", TransferStatus.InTransit => "في الطريق", TransferStatus.Received => "مستلم", _ => "ملغى" };
    public static string Stocktake(StocktakeStatus s) => s switch
    {
        StocktakeStatus.Draft => "مسودة", StocktakeStatus.Frozen => "مجمّد للعد", StocktakeStatus.Submitted => "بانتظار الاعتماد", StocktakeStatus.Approved => "معتمد", _ => "ملغى",
    };
    public static string Type(ItemType t) => t switch
    {
        ItemType.Fuel => "وقود", ItemType.SparePart => "قطعة غيار", ItemType.Consumable => "مستهلكات", ItemType.Service => "خدمة", _ => "أصل",
    };
    public static string Target(IssueTarget t) => t switch
    {
        IssueTarget.Vehicle => "مركبة", IssueTarget.Equipment => "معدة", IssueTarget.Project => "مشروع", IssueTarget.CostCenter => "مركز تكلفة",
        IssueTarget.WorkOrder => "أمر صيانة", _ => "إدارة",
    };
    public static string Match(MatchLineState s) => s switch
    {
        MatchLineState.Matched => "مطابق", MatchLineState.PriceVariance => "فرق سعر", MatchLineState.QtyOverInvoiced => "كمية مفوترة أكثر من المستلم",
        MatchLineState.NotReceived => "غير مستلم", _ => "استلام أكثر من المطلوب",
    };

    public static readonly string[] AdjustReasons = ["تالف", "منتهي الصلاحية", "فقد", "فرق جرد", "زيادة موجودة", "تصحيح إدخال", "رصيد افتتاحي", "عجز تحويل"];
    public static readonly string[] Departments = ["الصيانة", "التشغيل", "المستودعات", "المشاريع", "الإدارة", "السلامة"];
    public static readonly string[] LandedKinds = ["شحن", "جمارك", "تأمين", "تخليص", "مناولة", "أخرى"];
}
