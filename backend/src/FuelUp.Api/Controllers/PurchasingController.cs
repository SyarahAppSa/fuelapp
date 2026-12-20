using System.ComponentModel.DataAnnotations;
using System.Globalization;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record SupplierInput([Required, StringLength(20, MinimumLength = 1)] string Code, [Required, StringLength(150, MinimumLength = 2)] string Name, [StringLength(20)] string? VatNo,
    [StringLength(20)] string? CrNo, [StringLength(100)] string? ContactName, [StringLength(30)] string? Phone, [EmailAddress, StringLength(150)] string? Email,
    [StringLength(300)] string? Address, [Range(0, 365)] int PaymentDays, [StringLength(200)] string? PaymentTerms, [MaxLength(10)] List<string>? Categories,
    bool Approved = true, bool IsActive = true, [StringLength(500)] string? Notes = null);
public record PurchaseSettingsInput([Required, StringLength(100)] string ApprovalLevels, [Range(typeof(decimal), "0", "0.5")] decimal PricePct,
    [Range(typeof(decimal), "0", "100000")] decimal PriceAbs, [Range(typeof(decimal), "0", "0.5")] decimal QtyPct);
public record DocLineInput(Guid? CatalogId, [StringLength(200)] string? Description, [StringLength(20)] string? Unit, [Range(typeof(decimal), "0.0001", "10000000")] decimal Qty,
    [Range(typeof(decimal), "0", "100000000")] decimal? UnitPrice, [StringLength(300)] string? Note, Guid? RequestId = null, int? RequestLineNo = null);
public record RequestInput([Required, StringLength(60, MinimumLength = 2)] string Department, [StringLength(500)] string? Purpose, DateOnly? NeededBy, Guid? WarehouseId,
    Guid? ContractId, [StringLength(100)] string? CostCenter, Guid? VehicleId, Guid? WorkOrderId, [StringLength(20)] string? Priority, [MaxLength(100)] List<DocLineInput> Lines);
public record RfqInput([Required, StringLength(150, MinimumLength = 2)] string Title, [MaxLength(20)] List<Guid>? RequestIds, [MaxLength(20)] List<Guid> SupplierIds,
    [MaxLength(100)] List<DocLineInput>? Lines, DateOnly? DueDate, [StringLength(1000)] string? Terms);
public record SupplierQuoteLineInput(int LineNo, [Range(typeof(decimal), "0", "10000000")] decimal Qty, [Range(typeof(decimal), "0", "100000000")] decimal UnitPrice, [StringLength(300)] string? Note);
public record SupplierQuoteInput(Guid SupplierId, [StringLength(60)] string? SupplierRef, DateOnly? Date, DateOnly? ValidUntil, [Range(0, 365)] int DeliveryDays, [Range(0, 365)] int? PaymentDays,
    [StringLength(200)] string? PaymentTerms, [Range(typeof(decimal), "0", "1")] decimal? VatRate, [MaxLength(100)] List<SupplierQuoteLineInput> Lines, [StringLength(500)] string? Note);
public record AwardInput(Guid QuoteId, Guid? WarehouseId, DateOnly? ExpectedDate, [StringLength(500)] string? Note);
public record PoInput(Guid SupplierId, [MaxLength(20)] List<Guid>? RequestIds, DateOnly? Date, DateOnly? ExpectedDate, Guid? WarehouseId, Guid? ContractId, [StringLength(100)] string? CostCenter,
    [Range(0, 365)] int? PaymentDays, [StringLength(200)] string? PaymentTerms, [Range(typeof(decimal), "0", "1")] decimal? VatRate, [MaxLength(100)] List<DocLineInput> Lines, [StringLength(500)] string? Note);
public record PoCloseInput([Required, StringLength(300, MinimumLength = 3)] string Reason);
public record GrnLineInput(int PoLineNo, [Range(typeof(decimal), "0", "10000000")] decimal Qty, [Range(typeof(decimal), "0", "10000000")] decimal RejectedQty, [StringLength(200)] string? RejectReason,
    [StringLength(40)] string? Bin, [StringLength(40)] string? LotNo, DateOnly? ExpiryDate, [MaxLength(500)] List<string>? Serials);
public record GrnInput(Guid PurchaseOrderId, Guid? WarehouseId, DateOnly? Date, [StringLength(60)] string? DeliveryNote, [MaxLength(100)] List<GrnLineInput> Lines, [StringLength(500)] string? Note, Guid? ClientId);
public record ReturnLineInput(int GrnLineNo, [Range(typeof(decimal), "0.0001", "10000000")] decimal Qty, [MaxLength(500)] List<Guid>? PartIds, [StringLength(200)] string? Reason);
public record PurReturnInput(Guid GoodsReceiptId, [Required, StringLength(300, MinimumLength = 3)] string Reason, [MaxLength(100)] List<ReturnLineInput> Lines);
public record LandedChargeInput([Required, StringLength(40, MinimumLength = 2)] string Kind, [StringLength(150)] string? Vendor, [StringLength(60)] string? Ref, [Range(typeof(decimal), "0.01", "100000000")] decimal Amount);
public record LandedInput([MaxLength(20)] List<Guid> GoodsReceiptIds, LandedCostMethod Method, [MaxLength(20)] List<LandedChargeInput> Charges, DateOnly? Date, [StringLength(500)] string? Note);
public record MatchLineInput(int PoLineNo, [Range(typeof(decimal), "0", "10000000")] decimal Qty, [Range(typeof(decimal), "0", "100000000")] decimal UnitPrice);
public record SupplierMatchInput(Guid PurchaseOrderId, [Required, StringLength(60, MinimumLength = 1)] string SupplierInvoiceNo, DateOnly InvoiceDate, [Range(typeof(decimal), "0", "100000000")] decimal? Vat,
    [MaxLength(100)] List<MatchLineInput> Lines, [StringLength(300)] string? OverrideReason, [StringLength(100)] string? ExternalRef);

/// <summary>Sends an RFQ to a supplier (e-mail, portal…). The default sends nothing: the RFQ is printed / downloaded as PDF and marked sent.</summary>
public interface IRfqSender
{
    /// <returns>true when it was delivered by the provider.</returns>
    Task<bool> SendAsync(Rfq rfq, Supplier supplier, byte[] pdf, CancellationToken ct = default);
}

public sealed class NoRfqSender : IRfqSender
{
    public Task<bool> SendAsync(Rfq rfq, Supplier supplier, byte[] pdf, CancellationToken ct = default) => Task.FromResult(false);
}

/// <summary>
/// «المشتريات» (docs/PURCHASING.md): suppliers, purchase requisitions with approval, RFQs to several suppliers with the quotations and the
/// comparison sheet, purchase orders with approval levels by amount, goods receipts (partial, lots / serials, rejected quantities), purchase
/// returns, landed costs, and the three-way match exposed to accounting (which owns the supplier bill, payment and VAT return).
/// </summary>
[ApiController, Route("api/purchasing"), Authorize]
public class PurchasingController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, InventoryService inv, IRfqSender rfqSender) : ControllerBase
{
    public const string LevelsKey = "purchasing.approvalLevels", TolKey = "purchasing.matchTolerance";
    private static string? Clean(string? s) => PurText.Clean(s);

    private async Task<Actor> ReadAsync(params Section[] s) { await PurAccess.Module(db, Modules.Purchasing); var a = await actor.GetAsync(); PurAccess.View(a, s); return a; }
    private async Task<Actor> EditAsync(Section s) { await PurAccess.Module(db, Modules.Purchasing); var a = await actor.GetAsync(); PurAccess.Edit(a, s); return a; }

    private async Task<IActionResult> Tx(Func<Task<IActionResult>> work)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        var r = await work();
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return r;
    }

    private static readonly HashSet<string> Lockable = ["rfqs", "purchase_orders", "goods_receipts", "landed_costs"];
#pragma warning disable EF1002 // the table name comes from the fixed list above; the id is a parameter
    private async Task LockAsync(string table, Guid id) => await db.Database.ExecuteSqlRawAsync(Lockable.Contains(table) ? $"SELECT 1 FROM {table} WHERE id = {{0}} FOR UPDATE" : throw new ArgumentException(table), id);
#pragma warning restore EF1002

    // ── settings ───────────────────────────────────────────────────────────────────────────────────────────────────
    private async Task<(decimal[] Levels, MatchTolerance Tol)> SettingsAsync()
    {
        var s = await db.Settings.Where(x => x.Key == LevelsKey || x.Key == TolKey).ToDictionaryAsync(x => x.Key, x => x.Value);
        var levels = PurchaseApprovalRules.DefaultThresholds;
        try { levels = PurchaseApprovalRules.Parse(s.GetValueOrDefault(LevelsKey)); } catch (DomainException) { }
        var tol = new MatchTolerance();
        if (s.GetValueOrDefault(TolKey) is { } t && t.Split(',') is { Length: 3 } p
            && decimal.TryParse(p[0], NumberStyles.Number, CultureInfo.InvariantCulture, out var pp) && decimal.TryParse(p[1], NumberStyles.Number, CultureInfo.InvariantCulture, out var pa)
            && decimal.TryParse(p[2], NumberStyles.Number, CultureInfo.InvariantCulture, out var qp)) tol = new MatchTolerance(qp, pp, pa);
        return (levels, tol);
    }

    [HttpGet("meta")]
    public async Task<IActionResult> Meta()
    {
        var a = await ReadAsync([.. PurAccess.RequestReaders, .. PurAccess.PurchaseReaders, Section.Warehouses, Section.Costs]);
        var (levels, tol) = await SettingsAsync();
        var co = await CompanySettings.GetAsync(db);
        return Ok(new
        {
            departments = PurchasingText.Departments, landedKinds = PurchasingText.LandedKinds, priorities = new[] { "عادي", "عاجل", "طارئ" }, vatRate = co.VatRate, currency = co.Currency,
            approvalLevels = levels, tolerance = tol,
            warehouses = await db.Warehouses.Where(w => w.IsActive && w.Kind != WarehouseKind.Transit).OrderBy(w => w.Name).Select(w => new { w.Id, w.Name, w.Kind, w.Bins }).ToListAsync(),
            suppliers = await db.Suppliers.Where(s => s.IsActive).OrderBy(s => s.Name).Select(s => new { s.Id, s.Code, s.Name, s.PaymentDays, s.Approved }).ToListAsync(),
            can = new
            {
                request = a.Can(Section.PurchaseRequest, PermissionLevel.Edit), approve = a.Can(Section.PurchaseApprove, PermissionLevel.Edit), purchase = a.Can(Section.Purchasing, PermissionLevel.Edit),
                receive = a.Can(Section.Receiving, PermissionLevel.Edit), match = a.Can(Section.Purchasing, PermissionLevel.Edit) || a.Can(Section.Costs, PermissionLevel.Edit),
                cost = PurAccess.SeesCost(a), export = a.Can(Section.Export, PermissionLevel.Edit),
            },
        });
    }

    [HttpPut("settings")]
    public async Task<IActionResult> SaveSettings(PurchaseSettingsInput i)
    {
        var a = await EditAsync(Section.PurchaseApprove);
        var levels = PurchaseApprovalRules.Parse(i.ApprovalLevels);
        if (levels.Length > 5) throw new DomainException("حتى خمسة حدود اعتماد.");
        var lv = string.Join(",", levels.Select(l => l.ToString(CultureInfo.InvariantCulture)));
        var tol = string.Join(",", new[] { i.PricePct, i.PriceAbs, i.QtyPct }.Select(v => v.ToString(CultureInfo.InvariantCulture)));
        foreach (var (k, v) in new[] { (LevelsKey, lv), (TolKey, tol) })
        {
            var s = await db.Settings.FirstOrDefaultAsync(x => x.Key == k);
            if (s is null) db.Settings.Add(new Setting { Key = k, Value = v }); else s.Value = v;
        }
        audit.Write(a, "settings", Guid.Empty, "إعدادات المشتريات", $"حدود الاعتماد {lv} · تسامح السعر {i.PricePct:P0} أو {i.PriceAbs} · تسامح الكمية {i.QtyPct:P0}");
        await db.SaveChangesAsync();
        return Ok(new { approvalLevels = levels, tolerance = new MatchTolerance(i.QtyPct, i.PricePct, i.PriceAbs) });
    }

    // ── suppliers ──────────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("suppliers")]
    public async Task<IActionResult> Suppliers([FromQuery, StringLength(80)] string? q)
    {
        await ReadAsync([.. PurAccess.PurchaseReaders, .. PurAccess.ItemReaders, Section.Costs]);
        var qy = db.Suppliers.AsQueryable();
        if (Clean(q) is { } s) qy = qy.Where(x => x.Name.Contains(s) || x.Code.Contains(s) || (x.VatNo != null && x.VatNo.Contains(s)));
        var list = await qy.OrderBy(x => x.Name).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var pos = await db.PurchaseOrders.Where(p => p.Status != PurchaseOrderStatus.Cancelled && p.Status != PurchaseOrderStatus.Rejected && p.Status != PurchaseOrderStatus.Draft)
            .GroupBy(p => p.SupplierId).Select(g => new { g.Key, n = g.Count(), total = g.Sum(p => p.Total) }).ToDictionaryAsync(x => x.Key);
        return Ok(list.Select(x => new
        {
            x.Id, x.Code, x.Name, x.VatNo, x.CrNo, x.ContactName, x.Phone, x.Email, x.Address, x.PaymentDays, x.PaymentTerms, x.Categories, x.Approved, x.IsActive, x.Notes,
            orders = pos.GetValueOrDefault(x.Id)?.n ?? 0, ordersTotal = pos.GetValueOrDefault(x.Id)?.total ?? 0,
        }));
    }

    private async Task ApplySupplierAsync(Supplier s, SupplierInput i)
    {
        var code = i.Code.Trim().ToUpperInvariant();
        if (await db.Suppliers.AnyAsync(x => x.Code == code && x.Id != s.Id)) throw new DomainException($"رمز المورد {code} مستخدم.");
        var vat = Clean(i.VatNo);
        if (vat is not null && (vat.Length != 15 || !vat.All(char.IsAsciiDigit) || vat[0] != '3' || vat[^1] != '3')) throw new DomainException("الرقم الضريبي 15 رقمًا يبدأ وينتهي بالرقم 3.");
        if (vat is not null && await db.Suppliers.AnyAsync(x => x.VatNo == vat && x.Id != s.Id)) throw new DomainException("الرقم الضريبي مسجّل لمورد آخر.");
        (s.Code, s.Name, s.VatNo, s.CrNo, s.ContactName, s.Phone, s.Email, s.Address, s.PaymentDays, s.PaymentTerms, s.Approved, s.IsActive, s.Notes) =
            (code, i.Name.Trim(), vat, Clean(i.CrNo), Clean(i.ContactName), Clean(i.Phone), Clean(i.Email), Clean(i.Address), i.PaymentDays, Clean(i.PaymentTerms), i.Approved, i.IsActive, Clean(i.Notes));
        s.Categories = (i.Categories ?? []).Select(c => c.Trim()).Where(c => c.Length is > 0 and <= 40).Distinct().ToList();
    }

    [HttpPost("suppliers")]
    public async Task<IActionResult> AddSupplier(SupplierInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        var s = new Supplier();
        await ApplySupplierAsync(s, i);
        db.Suppliers.Add(s);
        audit.Write(a, "supplier", s.Id, "إضافة مورد", $"{s.Code} · {s.Name}");
        await db.SaveChangesAsync();
        return Ok(s);
    }

    [HttpPut("suppliers/{id:guid}")]
    public async Task<IActionResult> EditSupplier(Guid id, SupplierInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        var s = await db.Suppliers.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المورد");
        var before = $"{s.Name} · {s.VatNo} · {s.PaymentDays} يوم · {(s.Approved ? "معتمد" : "غير معتمد")}";
        await ApplySupplierAsync(s, i);
        audit.Write(a, "supplier", s.Id, "تعديل مورد", s.Name, before, $"{s.Name} · {s.VatNo} · {s.PaymentDays} يوم · {(s.Approved ? "معتمد" : "غير معتمد")}");
        await db.SaveChangesAsync();
        return Ok(s);
    }

    // ── lines ──────────────────────────────────────────────────────────────────────────────────────────────────────
    private async Task<List<T>> LinesAsync<T>(IEnumerable<DocLineInput> input, bool priced) where T : DocLine, new()
    {
        var list = new List<T>(); var no = 0;
        foreach (var l in input)
        {
            var t = new T { LineNo = ++no, Qty = l.Qty, UnitPrice = l.UnitPrice ?? 0, Note = Clean(l.Note), RequestId = l.RequestId, RequestLineNo = l.RequestLineNo };
            if (l.CatalogId is { } cid)
            {
                var c = await inv.ItemAsync(cid);
                if (!c.IsActive) throw new DomainException($"الصنف «{c.Name}» موقوف.");
                t.CatalogId = c.Id; t.Description = Clean(l.Description) ?? $"{c.Code} — {c.Name}";
                t.Unit = Clean(l.Unit) ?? c.Unit ?? ""; t.Factor = InventoryMath.Factor(c.Unit ?? "", c.Units, t.Unit);
                if (c.Tracking == PartTracking.Individual && l.Qty * t.Factor != decimal.Truncate(l.Qty * t.Factor)) throw new DomainException($"«{c.Name}» يُتابع فرديًا: الكمية عدد صحيح.");
                if (priced && l.UnitPrice is null) t.UnitPrice = InventoryMath.R2((c.UnitCost ?? c.AvgCost) * t.Factor);
            }
            else
            {
                t.Description = Clean(l.Description) ?? throw new DomainException("اكتب وصف البند أو اختر صنفًا.");
                t.Unit = Clean(l.Unit) ?? "خدمة";
            }
            list.Add(t);
        }
        if (list.Count == 0) throw new DomainException("أضف بندًا واحدًا على الأقل.");
        return list;
    }

    private static object LineView(DocLine l, bool cost) => new
    {
        l.LineNo, l.CatalogId, l.Description, l.Unit, l.Factor, l.Qty, unitPrice = cost ? l.UnitPrice : (decimal?)null, total = cost ? InventoryMath.R2(l.Qty * l.UnitPrice) : (decimal?)null, l.Note, l.RequestId, l.RequestLineNo,
        receivedQty = (l as PoLine)?.ReceivedQty, returnedQty = (l as PoLine)?.ReturnedQty, invoicedQty = (l as PoLine)?.InvoicedQty,
        openQty = l is PoLine p ? Math.Max(0, p.Qty - p.ReceivedQty + p.ReturnedQty) : (decimal?)null,
    };

    // ── purchase requests ──────────────────────────────────────────────────────────────────────────────────────────
    private object PrView(PurchaseRequest r, PurLookups L, bool cost) => new
    {
        r.Id, r.No, r.Department, r.Purpose, r.NeededBy, r.WarehouseId, warehouse = L.Wh(r.WarehouseId), r.ContractId, contract = L.Contract(r.ContractId), r.CostCenter, r.VehicleId, plate = L.Plate(r.VehicleId),
        r.WorkOrderId, r.Priority, r.Status, statusLabel = PurchasingText.Pr(r.Status), r.CreatedAt, createdById = r.CreatedBy, createdBy = L.User(r.CreatedBy), r.SubmittedAt, r.DecidedAt, decidedBy = L.User(r.DecidedBy), r.DecisionNote,
        lines = r.Lines.Select(l => LineView(l, cost)), items = r.Lines.Count, estimate = cost ? r.Lines.Sum(l => InventoryMath.R2(l.Qty * l.UnitPrice)) : (decimal?)null,
    };

    [HttpGet("requests")]
    public async Task<IActionResult> Requests([FromQuery] PurchaseRequestStatus? status)
    {
        var a = await ReadAsync(PurAccess.RequestReaders);
        var L = await PurLookups.LoadAsync(db);
        var q = db.PurchaseRequests.AsQueryable();
        if (status is { } s) q = q.Where(x => x.Status == s);
        // a requester without purchasing / approval rights sees his own requests
        if (!a.Can(Section.Purchasing) && !a.Can(Section.PurchaseApprove)) q = q.Where(x => x.CreatedBy == a.UserId);
        var list = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(list.Select(r => PrView(r, L, PurAccess.SeesCost(a))));
    }

    private async Task<PurchaseRequest> RequestAsync(Guid id, Actor a)
    {
        var r = await db.PurchaseRequests.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب الشراء");
        if (!a.Can(Section.Purchasing) && !a.Can(Section.PurchaseApprove) && r.CreatedBy != a.UserId) throw new NotFoundException("طلب الشراء");
        return r;
    }

    [HttpGet("requests/{id:guid}")]
    public async Task<IActionResult> RequestOne(Guid id)
    {
        var a = await ReadAsync(PurAccess.RequestReaders);
        var r = await RequestAsync(id, a);
        var orders = (await db.PurchaseOrders.Where(p => p.Status != PurchaseOrderStatus.Cancelled).ToListAsync()).Where(p => p.RequestIds.Contains(id)).Select(p => new { p.Id, p.No, p.Status, statusLabel = PurchasingText.Po(p.Status) });
        var rfqs = (await db.Rfqs.ToListAsync()).Where(x => x.RequestIds.Contains(id)).Select(x => new { x.Id, x.No, x.Status, statusLabel = PurchasingText.Rfq(x.Status) });
        return Ok(new
        {
            request = PrView(r, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)), orders, rfqs,
            canApprove = a.Can(Section.PurchaseApprove, PermissionLevel.Edit) && r.CreatedBy != a.UserId, canEdit = r.CreatedBy == a.UserId && r.Status == PurchaseRequestStatus.Draft,
        });
    }

    private async Task ApplyRequestAsync(PurchaseRequest r, RequestInput i)
    {
        if (i.WarehouseId is { } w) await inv.WarehouseAsync(w, moving: false);
        await Refs.EnsureAsync<Contract>(db, i.ContractId, "المشروع");
        await Refs.EnsureAsync<Vehicle>(db, i.VehicleId, "المركبة");
        await Refs.EnsureAsync<WorkOrder>(db, i.WorkOrderId, "أمر الصيانة");
        (r.Department, r.Purpose, r.NeededBy, r.WarehouseId, r.ContractId, r.CostCenter, r.VehicleId, r.WorkOrderId, r.Priority) =
            (i.Department.Trim(), Clean(i.Purpose), i.NeededBy, i.WarehouseId, i.ContractId, Clean(i.CostCenter), i.VehicleId, i.WorkOrderId, Clean(i.Priority) ?? "عادي");
        r.Lines = await LinesAsync<DocLine>(i.Lines, priced: true);
    }

    [HttpPost("requests")]
    public async Task<IActionResult> AddRequest(RequestInput i)
    {
        var a = await EditAsync(Section.PurchaseRequest);
        var r = new PurchaseRequest { CreatedBy = a.UserId, Status = PurchaseRequestStatus.Draft };
        await ApplyRequestAsync(r, i);
        r.No = await DocNumbers.NextAsync(db, "PR");
        db.PurchaseRequests.Add(r);
        audit.Write(a, "purchase-request", r.Id, "طلب شراء (مسودة)", $"{r.No} · {r.Department} · {r.Lines.Count} بند");
        await db.SaveChangesAsync();
        return Ok(PrView(r, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
    }

    [HttpPut("requests/{id:guid}")]
    public async Task<IActionResult> EditRequest(Guid id, RequestInput i)
    {
        var a = await EditAsync(Section.PurchaseRequest);
        var r = await RequestAsync(id, a);
        if (r.CreatedBy != a.UserId) throw new ForbiddenException();
        if (r.Status != PurchaseRequestStatus.Draft) throw new DomainException($"طلب الشراء {r.No} «{PurchasingText.Pr(r.Status)}»: لا يُعدّل.");
        await ApplyRequestAsync(r, i);
        audit.Write(a, "purchase-request", r.Id, "تعديل طلب شراء", r.No);
        await db.SaveChangesAsync();
        return Ok(PrView(r, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
    }

    [HttpPost("requests/{id:guid}/submit")]
    public async Task<IActionResult> SubmitRequest(Guid id)
    {
        var a = await EditAsync(Section.PurchaseRequest);
        var r = await RequestAsync(id, a);
        if (r.CreatedBy != a.UserId) throw new ForbiddenException();
        if (r.Status != PurchaseRequestStatus.Draft) throw new DomainException($"طلب الشراء {r.No} «{PurchasingText.Pr(r.Status)}».");
        (r.Status, r.SubmittedAt) = (PurchaseRequestStatus.Submitted, DateTimeOffset.UtcNow);
        audit.Write(a, "purchase-request", r.Id, "إرسال طلب شراء للاعتماد", r.No);
        await db.SaveChangesAsync();
        return Ok(new { r.Id, r.Status });
    }

    [HttpPost("requests/{id:guid}/approve")]
    public async Task<IActionResult> ApproveRequest(Guid id, DecisionInput i)
    {
        var a = await EditAsync(Section.PurchaseApprove);
        var r = await db.PurchaseRequests.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب الشراء");
        if (r.Status != PurchaseRequestStatus.Submitted) throw new DomainException($"طلب الشراء {r.No} «{PurchasingText.Pr(r.Status)}».");
        PurAccess.NotOwn(a, r.CreatedBy, "طلب الشراء");
        (r.Status, r.DecidedBy, r.DecidedAt, r.DecisionNote) = (PurchaseRequestStatus.Approved, a.UserId, DateTimeOffset.UtcNow, Clean(i.Note));
        audit.Write(a, "purchase-request", r.Id, "اعتماد طلب شراء", r.No);
        await db.SaveChangesAsync();
        return Ok(new { r.Id, r.Status });
    }

    [HttpPost("requests/{id:guid}/reject")]
    public async Task<IActionResult> RejectRequest(Guid id, DecisionInput i)
    {
        var a = await EditAsync(Section.PurchaseApprove);
        var r = await db.PurchaseRequests.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب الشراء");
        if (r.Status != PurchaseRequestStatus.Submitted) throw new DomainException($"طلب الشراء {r.No} «{PurchasingText.Pr(r.Status)}».");
        PurAccess.NotOwn(a, r.CreatedBy, "طلب الشراء");
        (r.Status, r.DecidedBy, r.DecidedAt, r.DecisionNote) = (PurchaseRequestStatus.Rejected, a.UserId, DateTimeOffset.UtcNow, Clean(i.Note) ?? throw new DomainException("اكتب سبب الرفض."));
        audit.Write(a, "purchase-request", r.Id, "رفض طلب شراء", $"{r.No} · {r.DecisionNote}");
        await db.SaveChangesAsync();
        return Ok(new { r.Id, r.Status });
    }

    [HttpPost("requests/{id:guid}/cancel")]
    public async Task<IActionResult> CancelRequest(Guid id)
    {
        await PurAccess.Module(db, Modules.Purchasing);
        var a = await actor.GetAsync();
        if (!a.Can(Section.PurchaseRequest, PermissionLevel.Edit) && !a.Can(Section.Purchasing, PermissionLevel.Edit)) throw new ForbiddenException();
        var r = await RequestAsync(id, a);
        if (r.CreatedBy != a.UserId) a.Require(Section.Purchasing, PermissionLevel.Edit);
        if (r.Status is PurchaseRequestStatus.Ordered or PurchaseRequestStatus.Cancelled or PurchaseRequestStatus.Rejected) throw new DomainException($"طلب الشراء {r.No} «{PurchasingText.Pr(r.Status)}».");
        r.Status = PurchaseRequestStatus.Cancelled;
        audit.Write(a, "purchase-request", r.Id, "إلغاء طلب شراء", r.No);
        await db.SaveChangesAsync();
        return Ok(new { r.Id, r.Status });
    }

    private async Task<List<DocLine>> RequestLinesAsync(IReadOnlyCollection<Guid> ids)
    {
        var reqs = await db.PurchaseRequests.Where(r => ids.Contains(r.Id)).ToListAsync();
        if (reqs.Count != ids.Count) throw new NotFoundException("طلب الشراء");
        if (reqs.FirstOrDefault(r => r.Status != PurchaseRequestStatus.Approved) is { } bad) throw new DomainException($"طلب الشراء {bad.No} «{PurchasingText.Pr(bad.Status)}»: يُشترى المعتمد فقط.");
        var no = 0;
        return reqs.SelectMany(r => r.Lines.Select(l => new DocLine
        {
            LineNo = ++no, CatalogId = l.CatalogId, Description = l.Description, Unit = l.Unit, Factor = l.Factor, Qty = l.Qty, UnitPrice = l.UnitPrice, Note = l.Note, RequestId = r.Id, RequestLineNo = l.LineNo,
        })).ToList();
    }

    // ── RFQs and quotations ────────────────────────────────────────────────────────────────────────────────────────
    private object RfqView(Rfq r, PurLookups L) => new
    {
        r.Id, r.No, r.Title, r.RequestIds, r.SupplierIds, suppliers = r.SupplierIds.Select(s => new { id = s, name = L.Sup(s) }), lines = r.Lines.Select(l => LineView(l, false)),
        r.DueDate, r.Terms, r.Status, statusLabel = PurchasingText.Rfq(r.Status), r.SentAt, r.CreatedAt, createdBy = L.User(r.CreatedBy),
    };

    [HttpGet("rfqs")]
    public async Task<IActionResult> Rfqs()
    {
        await ReadAsync(PurAccess.PurchaseReaders);
        var L = await PurLookups.LoadAsync(db);
        var list = await db.Rfqs.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        var quotes = await db.SupplierQuotes.GroupBy(q => q.RfqId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        return Ok(list.Select(r => new { rfq = RfqView(r, L), quotes = quotes.GetValueOrDefault(r.Id) }).Select(x => x));
    }

    /// <summary>The RFQ with its quotations and the comparison sheet: per line each supplier's price, the lowest marked; totals, delivery and terms.</summary>
    [HttpGet("rfqs/{id:guid}")]
    public async Task<IActionResult> RfqOne(Guid id)
    {
        var a = await ReadAsync(PurAccess.PurchaseReaders);
        var r = await db.Rfqs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب عرض السعر");
        var L = await PurLookups.LoadAsync(db);
        var quotes = await db.SupplierQuotes.Where(q => q.RfqId == id).OrderBy(q => q.Subtotal).ToListAsync();
        var perf = await PerformanceAsync(quotes.Select(q => q.SupplierId).ToList());
        var comparison = r.Lines.Select(l =>
        {
            var offers = quotes.Select(q => (q, line: q.Lines.FirstOrDefault(x => x.LineNo == l.LineNo))).Where(x => x.line is { UnitPrice: > 0, Qty: > 0 }).ToList();
            var best = offers.Count == 0 ? (decimal?)null : offers.Min(o => o.line!.UnitPrice);
            return new
            {
                l.LineNo, l.Description, l.Unit, l.Qty, best,
                offers = quotes.Select(q => { var ql = q.Lines.FirstOrDefault(x => x.LineNo == l.LineNo); return new { quoteId = q.Id, qty = ql?.Qty, unitPrice = ql?.UnitPrice, total = ql is null ? (decimal?)null : InventoryMath.R2(ql.Qty * ql.UnitPrice), lowest = ql is { UnitPrice: > 0 } && ql.UnitPrice == best, note = ql?.Note }; }),
            };
        });
        var lowest = quotes.Where(q => q.Lines.Count(l => l.Qty > 0) == r.Lines.Count).OrderBy(q => q.Subtotal).FirstOrDefault();
        return Ok(new
        {
            rfq = RfqView(r, L),
            quotes = quotes.Select(q => new
            {
                q.Id, q.SupplierId, supplier = L.Sup(q.SupplierId), q.SupplierRef, q.Date, q.ValidUntil, q.DeliveryDays, q.PaymentDays, q.PaymentTerms, q.VatRate, q.Subtotal,
                vat = InventoryMath.R2(q.Subtotal * q.VatRate), total = q.Subtotal + InventoryMath.R2(q.Subtotal * q.VatRate), q.Status, q.Note, lines = q.Lines,
                complete = q.Lines.Count(l => l.Qty > 0) == r.Lines.Count, lowest = lowest?.Id == q.Id, performance = perf.GetValueOrDefault(q.SupplierId),
                orderId = (Guid?)null,
            }),
            comparison, lowestQuoteId = lowest?.Id,
            order = await db.PurchaseOrders.Where(p => p.RfqId == id && p.Status != PurchaseOrderStatus.Cancelled).Select(p => new { p.Id, p.No, p.Status }).FirstOrDefaultAsync(),
            canEdit = a.Can(Section.Purchasing, PermissionLevel.Edit),
        });
    }

    [HttpPost("rfqs")]
    public async Task<IActionResult> AddRfq(RfqInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        var sup = i.SupplierIds.Distinct().ToList();
        if (sup.Count == 0) throw new DomainException("اختر موردًا واحدًا على الأقل.");
        var found = await db.Suppliers.Where(s => sup.Contains(s.Id)).ToListAsync();
        if (found.Count != sup.Count) throw new NotFoundException("المورد");
        if (found.FirstOrDefault(s => !s.IsActive) is { } off) throw new DomainException($"المورد «{off.Name}» موقوف.");
        var reqIds = (i.RequestIds ?? []).Distinct().ToList();
        var lines = i.Lines is { Count: > 0 } ? await LinesAsync<DocLine>(i.Lines, priced: false) : reqIds.Count > 0 ? await RequestLinesAsync(reqIds) : throw new DomainException("أضف بنودًا أو اختر طلبات شراء معتمدة.");
        if (reqIds.Count > 0 && i.Lines is { Count: > 0 }) await RequestLinesAsync(reqIds);   // the linked requests must be approved
        foreach (var l in lines) l.UnitPrice = 0;
        var r = new Rfq { Title = i.Title.Trim(), RequestIds = reqIds, SupplierIds = sup, Lines = lines, DueDate = i.DueDate, Terms = Clean(i.Terms), Status = RfqStatus.Draft, CreatedBy = a.UserId };
        r.No = await DocNumbers.NextAsync(db, "RFQ");
        db.Rfqs.Add(r);
        audit.Write(a, "rfq", r.Id, "طلب عرض سعر", $"{r.No} · {sup.Count} مورد · {lines.Count} بند");
        await db.SaveChangesAsync();
        return Ok(RfqView(r, await PurLookups.LoadAsync(db)));
    }

    private OfficialDoc RfqDoc(Rfq r, Supplier? s, CompanyProfile co) => new()
    {
        Title = "طلب عرض سعر", No = r.No, StatusLabel = PurchasingText.Rfq(r.Status),
        Meta = [("التاريخ", Ksa.Day(r.CreatedAt).ToString("yyyy-MM-dd")), ("آخر موعد للعرض", r.DueDate?.ToString("yyyy-MM-dd") ?? "—"), ("الموضوع", r.Title)],
        Parties = s is null ? [] : [("المورد", s.Name), ("الرقم الضريبي", s.VatNo ?? "—"), ("المسؤول", s.ContactName ?? "—"), ("الهاتف", s.Phone ?? "—")],
        Tables = [new PdfTable
        {
            Headers = ["#", "البند", "الوحدة", "الكمية", "سعر الوحدة", "الإجمالي"], Widths = [-24, 5, 1.2f, 1.2f, 1.5f, 1.5f], Numeric = [true, false, false, true, true, true],
            Rows = r.Lines.Select(l => new string?[] { l.LineNo.ToString(), l.Description, l.Unit, InventoryMath.N(l.Qty), "", "" }).ToList(),
        }],
        Notes = [r.Terms, "نرجو تعبئة الأسعار شاملة مدة التوريد وشروط الدفع وصلاحية العرض، والأسعار بالريال قبل ضريبة القيمة المضافة."],
    };

    [HttpGet("rfqs/{id:guid}/pdf")]
    public async Task<IActionResult> RfqPdf(Guid id, [FromQuery] Guid? supplierId)
    {
        var a = await ReadAsync(PurAccess.PurchaseReaders);
        var r = await db.Rfqs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب عرض السعر");
        var s = supplierId is { } sid ? await db.Suppliers.FirstOrDefaultAsync(x => x.Id == sid && r.SupplierIds.Contains(x.Id)) ?? throw new NotFoundException("المورد") : null;
        var bytes = OfficialPdf.Render(RfqDoc(r, s, await CompanyProfile.LoadAsync(db)), await CompanyProfile.LoadAsync(db));
        audit.Write(a, "rfq", r.Id, "تنزيل PDF", r.No + (s is null ? "" : $" · {s.Name}"));
        await db.SaveChangesAsync();
        Response.Headers.CacheControl = "no-store";
        return File(bytes, "application/pdf", $"طلب عرض سعر {r.No}.pdf");
    }

    /// <summary>Marks the RFQ sent; each supplier's copy goes through <see cref="IRfqSender"/> (the default delivers nothing: print or download it).</summary>
    [HttpPost("rfqs/{id:guid}/send")]
    public async Task<IActionResult> SendRfq(Guid id)
    {
        var a = await EditAsync(Section.Purchasing);
        var r = await db.Rfqs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب عرض السعر");
        if (r.Status is not (RfqStatus.Draft or RfqStatus.Sent)) throw new DomainException($"طلب عرض السعر {r.No} «{PurchasingText.Rfq(r.Status)}».");
        var co = await CompanyProfile.LoadAsync(db);
        var delivered = new List<string>(); var manual = new List<string>();
        foreach (var s in await db.Suppliers.Where(s => r.SupplierIds.Contains(s.Id)).ToListAsync())
        {
            var ok = await rfqSender.SendAsync(r, s, OfficialPdf.Render(RfqDoc(r, s, co), co));
            (ok ? delivered : manual).Add(s.Name);
        }
        (r.Status, r.SentAt) = (RfqStatus.Sent, DateTimeOffset.UtcNow);
        audit.Write(a, "rfq", r.Id, "إرسال طلب عرض سعر", $"{r.No} · أُرسل آليًا: {delivered.Count} · يُرسل يدويًا: {string.Join("، ", manual)}");
        await db.SaveChangesAsync();
        return Ok(new { r.Id, r.Status, delivered, manual });
    }

    [HttpPost("rfqs/{id:guid}/quotes")]
    public async Task<IActionResult> AddQuote(Guid id, SupplierQuoteInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        var r = await db.Rfqs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب عرض السعر");
        if (r.Status is RfqStatus.Awarded or RfqStatus.Cancelled) throw new DomainException($"طلب عرض السعر {r.No} «{PurchasingText.Rfq(r.Status)}».");
        if (!r.SupplierIds.Contains(i.SupplierId)) throw new DomainException("المورد ليس من الموردين المدعوين لهذا الطلب.");
        var s = await db.Suppliers.FirstAsync(x => x.Id == i.SupplierId);
        var lines = new List<QuoteLine>();
        foreach (var l in i.Lines)
        {
            if (r.Lines.All(x => x.LineNo != l.LineNo)) throw new DomainException($"البند {l.LineNo} ليس في طلب عرض السعر.");
            if (lines.Any(x => x.LineNo == l.LineNo)) throw new DomainException($"البند {l.LineNo} مكرر.");
            lines.Add(new QuoteLine { LineNo = l.LineNo, Qty = l.Qty, UnitPrice = l.UnitPrice, Note = Clean(l.Note) });
        }
        if (!lines.Any(l => l.Qty > 0 && l.UnitPrice > 0)) throw new DomainException("سجّل سعر بند واحد على الأقل.");
        var co = await CompanySettings.GetAsync(db);
        var q = await db.SupplierQuotes.FirstOrDefaultAsync(x => x.RfqId == id && x.SupplierId == s.Id);
        var isNew = q is null;
        q ??= new SupplierQuote { RfqId = id, SupplierId = s.Id, CreatedBy = a.UserId };
        (q.SupplierRef, q.Date, q.ValidUntil, q.DeliveryDays, q.PaymentDays, q.PaymentTerms, q.VatRate, q.Lines, q.Note, q.Status) =
            (Clean(i.SupplierRef), i.Date ?? PurText.Today, i.ValidUntil, i.DeliveryDays, i.PaymentDays ?? s.PaymentDays, Clean(i.PaymentTerms) ?? s.PaymentTerms, i.VatRate ?? co.VatRate, lines, Clean(i.Note), SupplierQuoteStatus.Received);
        q.Subtotal = InventoryMath.Totals(lines.Select(l => (l.Qty, l.UnitPrice)), 0).Subtotal;
        if (isNew) db.SupplierQuotes.Add(q);
        if (r.Status == RfqStatus.Draft) (r.Status, r.SentAt) = (RfqStatus.Sent, r.SentAt ?? DateTimeOffset.UtcNow);
        audit.Write(a, "rfq", r.Id, isNew ? "تسجيل عرض مورد" : "تعديل عرض مورد", $"{r.No} · {s.Name} · {InventoryMath.N(q.Subtotal)}");
        await db.SaveChangesAsync();
        return Ok(new { q.Id, q.Subtotal });
    }

    /// <summary>Award: the chosen quotation becomes a draft purchase order (its quantities and prices); the other quotations are marked not awarded.</summary>
    [HttpPost("rfqs/{id:guid}/award")]
    public async Task<IActionResult> Award(Guid id, AwardInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        return await Tx(async () =>
        {
            await LockAsync("rfqs", id);
            var r = await db.Rfqs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب عرض السعر");
            await db.Entry(r).ReloadAsync();
            if (r.Status != RfqStatus.Sent) throw new DomainException($"طلب عرض السعر {r.No} «{PurchasingText.Rfq(r.Status)}»: تكون الترسية بعد استلام العروض.");
            var quotes = await db.SupplierQuotes.Where(q => q.RfqId == id).ToListAsync();
            var q = quotes.FirstOrDefault(x => x.Id == i.QuoteId) ?? throw new NotFoundException("عرض المورد");
            var s = await db.Suppliers.FirstAsync(x => x.Id == q.SupplierId);
            if (!s.Approved) throw new DomainException($"المورد «{s.Name}» غير معتمد: اعتمده في بيانات الموردين أولًا.");
            var lines = new List<PoLine>(); var no = 0;
            foreach (var ql in q.Lines.Where(l => l.Qty > 0 && l.UnitPrice > 0).OrderBy(l => l.LineNo))
            {
                var rl = r.Lines.First(l => l.LineNo == ql.LineNo);
                lines.Add(new PoLine { LineNo = ++no, CatalogId = rl.CatalogId, Description = rl.Description, Unit = rl.Unit, Factor = rl.Factor, Qty = ql.Qty, UnitPrice = ql.UnitPrice, Note = ql.Note ?? rl.Note, RequestId = rl.RequestId, RequestLineNo = rl.RequestLineNo });
            }
            var req = r.RequestIds.Count > 0 ? await db.PurchaseRequests.FirstOrDefaultAsync(x => x.Id == r.RequestIds[0]) : null;
            var po = new PurchaseOrder
            {
                SupplierId = s.Id, SupplierName = s.Name, RfqId = r.Id, QuoteId = q.Id, RequestIds = r.RequestIds, Date = PurText.Today, ExpectedDate = i.ExpectedDate ?? PurText.Today.AddDays(q.DeliveryDays),
                WarehouseId = i.WarehouseId ?? req?.WarehouseId, ContractId = req?.ContractId, CostCenter = req?.CostCenter, PaymentDays = q.PaymentDays, PaymentTerms = q.PaymentTerms, VatRate = q.VatRate,
                Lines = lines, Note = Clean(i.Note), Status = PurchaseOrderStatus.Draft, CreatedBy = a.UserId,
            };
            Totals(po);
            po.No = await DocNumbers.NextAsync(db, "PO");
            db.PurchaseOrders.Add(po);
            foreach (var x in quotes) x.Status = x.Id == q.Id ? SupplierQuoteStatus.Awarded : SupplierQuoteStatus.NotAwarded;
            r.Status = RfqStatus.Awarded;
            var lowest = quotes.Where(x => x.Lines.Count(l => l.Qty > 0) == r.Lines.Count).OrderBy(x => x.Subtotal).FirstOrDefault();
            audit.Write(a, "rfq", r.Id, "ترسية طلب عرض السعر", $"{r.No} → {s.Name} · أمر الشراء {po.No}" + (lowest is not null && lowest.Id != q.Id ? " · ليس أقل العروض سعرًا" : ""));
            return Ok(new { po.Id, po.No });
        });
    }

    [HttpPost("rfqs/{id:guid}/cancel")]
    public async Task<IActionResult> CancelRfq(Guid id)
    {
        var a = await EditAsync(Section.Purchasing);
        var r = await db.Rfqs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب عرض السعر");
        if (r.Status is RfqStatus.Awarded or RfqStatus.Cancelled) throw new DomainException($"طلب عرض السعر {r.No} «{PurchasingText.Rfq(r.Status)}».");
        r.Status = RfqStatus.Cancelled;
        audit.Write(a, "rfq", r.Id, "إلغاء طلب عرض سعر", r.No);
        await db.SaveChangesAsync();
        return Ok(new { r.Id, r.Status });
    }

    // ── purchase orders ────────────────────────────────────────────────────────────────────────────────────────────
    private static void Totals(PurchaseOrder po) => (po.Subtotal, po.Vat, po.Total) = InventoryMath.Totals(po.Lines.Select(l => (l.Qty, l.UnitPrice)), po.VatRate);

    private object PoView(PurchaseOrder p, PurLookups L, bool cost) => new
    {
        p.Id, p.No, p.SupplierId, supplier = p.SupplierName, p.RfqId, p.QuoteId, p.RequestIds, p.Date, p.ExpectedDate, p.WarehouseId, warehouse = L.Wh(p.WarehouseId), p.ContractId, contract = L.Contract(p.ContractId),
        p.CostCenter, p.PaymentDays, p.PaymentTerms, p.VatRate, lines = p.Lines.Select(l => LineView(l, cost)),
        subtotal = cost ? p.Subtotal : (decimal?)null, vat = cost ? p.Vat : (decimal?)null, total = cost ? p.Total : (decimal?)null,
        p.RequiredApprovals, approvals = p.Approvals, p.Status, statusLabel = PurchasingText.Po(p.Status), p.Note, p.CloseReason, p.CreatedAt, createdById = p.CreatedBy, createdBy = L.User(p.CreatedBy), p.ApprovedAt,
        received = p.Lines.Sum(l => l.Qty) == 0 ? 0 : Math.Round(p.Lines.Sum(l => Math.Min(l.Qty, l.ReceivedQty - l.ReturnedQty)) / p.Lines.Sum(l => l.Qty) * 100, 0),
        late = p.ExpectedDate is { } e && e < PurText.Today && p.Status is PurchaseOrderStatus.Approved or PurchaseOrderStatus.PartiallyReceived,
    };

    [HttpGet("orders")]
    public async Task<IActionResult> Orders([FromQuery] PurchaseOrderStatus? status, [FromQuery] Guid? supplierId, [FromQuery] bool? open)
    {
        var a = await ReadAsync([.. PurAccess.PurchaseReaders, Section.Costs]);
        var L = await PurLookups.LoadAsync(db);
        var q = db.PurchaseOrders.AsQueryable();
        if (status is { } s) q = q.Where(x => x.Status == s);
        if (supplierId is { } sid) q = q.Where(x => x.SupplierId == sid);
        if (open == true) q = q.Where(x => x.Status == PurchaseOrderStatus.Approved || x.Status == PurchaseOrderStatus.PartiallyReceived);
        var list = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(list.Select(p => PoView(p, L, PurAccess.SeesCost(a))));
    }

    [HttpGet("orders/{id:guid}")]
    public async Task<IActionResult> Order(Guid id)
    {
        var a = await ReadAsync([.. PurAccess.PurchaseReaders, Section.Costs]);
        var p = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الشراء");
        var L = await PurLookups.LoadAsync(db);
        var cost = PurAccess.SeesCost(a);
        var grns = await db.GoodsReceipts.Where(g => g.PurchaseOrderId == id).OrderBy(g => g.CreatedAt).Select(g => new { g.Id, g.No, g.Date, g.Status, g.Value, g.WarehouseId }).ToListAsync();
        var returns = await db.PurchaseReturns.Where(r => r.PurchaseOrderId == id).Select(r => new { r.Id, r.No, r.Date, r.Value, r.Reason }).ToListAsync();
        var matches = await db.InvoiceMatches.Where(m => m.PurchaseOrderId == id).Select(m => new { m.Id, m.SupplierInvoiceNo, m.InvoiceDate, m.Total, m.Matched, m.OverrideReason }).ToListAsync();
        var canApprove = a.Can(Section.PurchaseApprove, PermissionLevel.Edit) && p.Status == PurchaseOrderStatus.PendingApproval && p.CreatedBy != a.UserId && p.Approvals.All(x => x.By != a.UserId);
        return Ok(new
        {
            order = PoView(p, L, cost), receipts = grns.Select(g => new { g.Id, g.No, g.Date, g.Status, statusLabel = PurchasingText.Doc(g.Status), value = cost ? g.Value : (decimal?)null, warehouse = L.Wh(g.WarehouseId) }),
            returns = returns.Select(r => new { r.Id, r.No, r.Date, value = cost ? r.Value : (decimal?)null, r.Reason }), matches = cost ? matches.Cast<object>() : [],
            canApprove, canEdit = a.Can(Section.Purchasing, PermissionLevel.Edit), canReceive = a.Can(Section.Receiving, PermissionLevel.Edit),
        });
    }

    private async Task ApplyPoAsync(PurchaseOrder po, PoInput i)
    {
        var s = await db.Suppliers.FirstOrDefaultAsync(x => x.Id == i.SupplierId) ?? throw new NotFoundException("المورد");
        if (!s.IsActive) throw new DomainException($"المورد «{s.Name}» موقوف.");
        if (i.WarehouseId is { } w) { var wh = await inv.WarehouseAsync(w, moving: false); if (wh.Kind == WarehouseKind.Transit) throw new DomainException("اختر مستودع استلام."); }
        await Refs.EnsureAsync<Contract>(db, i.ContractId, "المشروع");
        var reqIds = (i.RequestIds ?? []).Distinct().ToList();
        if (reqIds.Count > 0) await RequestLinesAsync(reqIds);
        var co = await CompanySettings.GetAsync(db);
        (po.SupplierId, po.SupplierName, po.RequestIds, po.Date, po.ExpectedDate, po.WarehouseId, po.ContractId, po.CostCenter, po.PaymentDays, po.PaymentTerms, po.VatRate, po.Note) =
            (s.Id, s.Name, reqIds, i.Date ?? PurText.Today, i.ExpectedDate, i.WarehouseId, i.ContractId, Clean(i.CostCenter), i.PaymentDays ?? s.PaymentDays, Clean(i.PaymentTerms) ?? s.PaymentTerms, i.VatRate ?? co.VatRate, Clean(i.Note));
        po.Lines = await LinesAsync<PoLine>(i.Lines, priced: true);
        if (po.Lines.Any(l => l.UnitPrice <= 0)) throw new DomainException("أدخل سعر كل بند في أمر الشراء.");
        Totals(po);
    }

    [HttpPost("orders")]
    public async Task<IActionResult> AddOrder(PoInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        var po = new PurchaseOrder { CreatedBy = a.UserId, Status = PurchaseOrderStatus.Draft };
        await ApplyPoAsync(po, i);
        po.No = await DocNumbers.NextAsync(db, "PO");
        db.PurchaseOrders.Add(po);
        audit.Write(a, "purchase-order", po.Id, "أمر شراء (مسودة)", $"{po.No} · {po.SupplierName} · {InventoryMath.N(po.Total)}");
        await db.SaveChangesAsync();
        return Ok(PoView(po, await PurLookups.LoadAsync(db), true));
    }

    [HttpPut("orders/{id:guid}")]
    public async Task<IActionResult> EditOrder(Guid id, PoInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        var po = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الشراء");
        if (po.Status is not (PurchaseOrderStatus.Draft or PurchaseOrderStatus.Rejected)) throw new DomainException($"أمر الشراء {po.No} «{PurchasingText.Po(po.Status)}»: لا يُعدّل.");
        var before = $"{po.SupplierName} · {InventoryMath.N(po.Total)}";
        await ApplyPoAsync(po, i);
        (po.Status, po.Approvals) = (PurchaseOrderStatus.Draft, []);
        audit.Write(a, "purchase-order", po.Id, "تعديل أمر شراء", po.No, before, $"{po.SupplierName} · {InventoryMath.N(po.Total)}");
        await db.SaveChangesAsync();
        return Ok(PoView(po, await PurLookups.LoadAsync(db), true));
    }

    /// <summary>Submit for approval: the number of approvals is fixed now from the total and the company's thresholds.</summary>
    [HttpPost("orders/{id:guid}/submit")]
    public async Task<IActionResult> SubmitOrder(Guid id)
    {
        var a = await EditAsync(Section.Purchasing);
        var po = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الشراء");
        if (po.Status is not (PurchaseOrderStatus.Draft or PurchaseOrderStatus.Rejected)) throw new DomainException($"أمر الشراء {po.No} «{PurchasingText.Po(po.Status)}».");
        var (levels, _) = await SettingsAsync();
        (po.RequiredApprovals, po.Approvals, po.Status) = (PurchaseApprovalRules.Required(po.Total, levels), [], PurchaseOrderStatus.PendingApproval);
        audit.Write(a, "purchase-order", po.Id, "إرسال أمر شراء للاعتماد", $"{po.No} · {InventoryMath.N(po.Total)} · يحتاج {po.RequiredApprovals} اعتماد");
        await db.SaveChangesAsync();
        return Ok(new { po.Id, po.Status, po.RequiredApprovals });
    }

    [HttpPost("orders/{id:guid}/approve")]
    public async Task<IActionResult> ApproveOrder(Guid id, DecisionInput i)
    {
        var a = await EditAsync(Section.PurchaseApprove);
        return await Tx(async () =>
        {
            await LockAsync("purchase_orders", id);
            var po = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الشراء");
            await db.Entry(po).ReloadAsync();
            if (po.Status != PurchaseOrderStatus.PendingApproval) throw new DomainException($"أمر الشراء {po.No} «{PurchasingText.Po(po.Status)}».");
            PurAccess.NotOwn(a, po.CreatedBy, "أمر الشراء");
            if (po.Approvals.Any(x => x.By == a.UserId)) throw new DomainException("اعتمدت هذا الأمر من قبل: المستوى التالي يعتمده مستخدم آخر.");
            var name = await db.Users.Where(u => u.Id == a.UserId).Select(u => u.DisplayName).FirstAsync();
            po.Approvals = [.. po.Approvals, new Approval { Level = po.Approvals.Count + 1, By = a.UserId, ByName = name, At = DateTimeOffset.UtcNow, Note = Clean(i.Note) }];
            if (po.Approvals.Count >= po.RequiredApprovals)
            {
                (po.Status, po.ApprovedAt) = (PurchaseOrderStatus.Approved, DateTimeOffset.UtcNow);
                foreach (var r in await db.PurchaseRequests.Where(r => po.RequestIds.Contains(r.Id) && r.Status == PurchaseRequestStatus.Approved).ToListAsync()) r.Status = PurchaseRequestStatus.Ordered;
            }
            audit.Write(a, "purchase-order", po.Id, "اعتماد أمر شراء", $"{po.No} · المستوى {po.Approvals.Count} من {po.RequiredApprovals}");
            return Ok(new { po.Id, po.Status, approvals = po.Approvals.Count, po.RequiredApprovals });
        });
    }

    [HttpPost("orders/{id:guid}/reject")]
    public async Task<IActionResult> RejectOrder(Guid id, DecisionInput i)
    {
        var a = await EditAsync(Section.PurchaseApprove);
        var po = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الشراء");
        if (po.Status != PurchaseOrderStatus.PendingApproval) throw new DomainException($"أمر الشراء {po.No} «{PurchasingText.Po(po.Status)}».");
        PurAccess.NotOwn(a, po.CreatedBy, "أمر الشراء");
        var note = Clean(i.Note) ?? throw new DomainException("اكتب سبب الرفض.");
        (po.Status, po.Note) = (PurchaseOrderStatus.Rejected, string.Join(" — ", new[] { po.Note, $"مرفوض: {note}" }.Where(x => x != null)));
        audit.Write(a, "purchase-order", po.Id, "رفض أمر شراء", $"{po.No} · {note}");
        await db.SaveChangesAsync();
        return Ok(new { po.Id, po.Status });
    }

    [HttpPost("orders/{id:guid}/close")]
    public async Task<IActionResult> CloseOrder(Guid id, PoCloseInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        var po = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الشراء");
        if (po.Status is not (PurchaseOrderStatus.Approved or PurchaseOrderStatus.PartiallyReceived or PurchaseOrderStatus.Received)) throw new DomainException($"أمر الشراء {po.No} «{PurchasingText.Po(po.Status)}».");
        if (await db.GoodsReceipts.AnyAsync(g => g.PurchaseOrderId == id && g.Status == StockDocStatus.Draft)) throw new DomainException("للأمر سند استلام مسودة: رحّله أو ألغه أولًا.");
        (po.Status, po.CloseReason) = (PurchaseOrderStatus.Closed, i.Reason.Trim());
        audit.Write(a, "purchase-order", po.Id, "إغلاق أمر شراء", $"{po.No} · {po.CloseReason}");
        await db.SaveChangesAsync();
        return Ok(new { po.Id, po.Status });
    }

    [HttpPost("orders/{id:guid}/cancel")]
    public async Task<IActionResult> CancelOrder(Guid id, PoCloseInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        var po = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الشراء");
        if (po.Status is not (PurchaseOrderStatus.Draft or PurchaseOrderStatus.PendingApproval or PurchaseOrderStatus.Approved or PurchaseOrderStatus.Rejected))
            throw new DomainException($"أمر الشراء {po.No} «{PurchasingText.Po(po.Status)}»: بعد الاستلام يُغلق ولا يُلغى.");
        if (await db.GoodsReceipts.AnyAsync(g => g.PurchaseOrderId == id && g.Status != StockDocStatus.Cancelled)) throw new DomainException("للأمر سندات استلام: أغلقه بدل الإلغاء.");
        (po.Status, po.CloseReason) = (PurchaseOrderStatus.Cancelled, i.Reason.Trim());
        foreach (var r in await db.PurchaseRequests.Where(r => po.RequestIds.Contains(r.Id) && r.Status == PurchaseRequestStatus.Ordered).ToListAsync()) r.Status = PurchaseRequestStatus.Approved;
        audit.Write(a, "purchase-order", po.Id, "إلغاء أمر شراء", $"{po.No} · {po.CloseReason}");
        await db.SaveChangesAsync();
        return Ok(new { po.Id, po.Status });
    }

    [HttpGet("orders/{id:guid}/pdf")]
    public async Task<IActionResult> OrderPdf(Guid id)
    {
        var a = await ReadAsync([.. PurAccess.PurchaseReaders, Section.Costs]);
        if (!PurAccess.SeesCost(a)) throw new ForbiddenException();
        var p = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الشراء");
        var s = await db.Suppliers.FirstAsync(x => x.Id == p.SupplierId);
        var co = await CompanyProfile.LoadAsync(db);
        var L = await PurLookups.LoadAsync(db);
        var d = new OfficialDoc
        {
            Title = "أمر شراء", No = p.No, StatusLabel = PurchasingText.Po(p.Status),
            Meta = [("التاريخ", p.Date.ToString("yyyy-MM-dd")), ("موعد التوريد", p.ExpectedDate?.ToString("yyyy-MM-dd") ?? "—"), ("مكان التسليم", L.Wh(p.WarehouseId) is { Length: > 0 } w ? w : "—"),
                ("شروط الدفع", p.PaymentTerms ?? $"{p.PaymentDays} يوم"), ("المشروع", L.Contract(p.ContractId) is { Length: > 0 } c ? c : "—")],
            Parties = [("المورد", s.Name), ("الرقم الضريبي", s.VatNo ?? "—"), ("السجل التجاري", s.CrNo ?? "—"), ("العنوان", s.Address ?? "—")],
            Tables = [new PdfTable
            {
                Headers = ["#", "البند", "الوحدة", "الكمية", "سعر الوحدة", "الإجمالي"], Widths = [-24, 5, 1.2f, 1.2f, 1.5f, 1.6f], Numeric = [true, false, false, true, true, true],
                Rows = p.Lines.Select(l => new string?[] { l.LineNo.ToString(), l.Description, l.Unit, InventoryMath.N(l.Qty), InventoryMath.N(l.UnitPrice), InventoryMath.N(InventoryMath.R2(l.Qty * l.UnitPrice)) }).ToList(),
            }],
            Totals = [("الإجمالي قبل الضريبة", InventoryMath.N(p.Subtotal), false), ($"ضريبة القيمة المضافة {p.VatRate:P0}", InventoryMath.N(p.Vat), false), ("الإجمالي", InventoryMath.N(p.Total), true)],
            Notes = [p.Note, p.Approvals.Count > 0 ? "الاعتماد: " + string.Join("، ", p.Approvals.Select(x => $"{x.ByName} ({Ksa.Day(x.At):yyyy-MM-dd})")) : null,
                "يُذكر رقم أمر الشراء في سند التسليم والفاتورة؛ تُطابق الفاتورة مع أمر الشراء وسند الاستلام قبل السداد."],
        };
        var bytes = OfficialPdf.Render(d, co);
        audit.Write(a, "purchase-order", p.Id, "تنزيل PDF", p.No);
        await db.SaveChangesAsync();
        Response.Headers.CacheControl = "no-store";
        return File(bytes, "application/pdf", $"أمر شراء {p.No}.pdf");
    }

    // ── goods receipts ─────────────────────────────────────────────────────────────────────────────────────────────
    private object GrnView(GoodsReceipt g, PurLookups L, bool cost) => new
    {
        g.Id, g.No, g.PurchaseOrderId, g.PurchaseOrderNo, g.SupplierId, supplier = g.SupplierName, g.WarehouseId, warehouse = L.Wh(g.WarehouseId), g.Date, g.DeliveryNote, g.Status, statusLabel = PurchasingText.Doc(g.Status),
        g.Note, g.CreatedAt, createdBy = L.User(g.CreatedBy), g.PostedAt, postedBy = L.User(g.PostedBy),
        lines = g.Lines.Select(l => new
        {
            l.LineNo, l.PoLineNo, l.CatalogId, l.Description, l.Unit, l.Factor, l.Qty, l.RejectedQty, l.RejectReason, l.Bin, l.LotNo, l.ExpiryDate, l.Serials, l.PartIds, l.ReturnedQty,
            unitPrice = cost ? l.UnitPrice : (decimal?)null, value = cost ? InventoryMath.R2(l.Qty * l.UnitPrice) : (decimal?)null, landedCost = cost ? l.LandedCost : (decimal?)null,
        }),
        value = cost ? g.Value : (decimal?)null, landedTotal = cost ? g.LandedTotal : (decimal?)null,
    };

    [HttpGet("receipts")]
    public async Task<IActionResult> Receipts([FromQuery] StockDocStatus? status, [FromQuery] Guid? purchaseOrderId)
    {
        var a = await ReadAsync([.. PurAccess.PurchaseReaders, Section.Warehouses, Section.Costs]);
        var L = await PurLookups.LoadAsync(db);
        var q = db.GoodsReceipts.AsQueryable();
        if (status is { } s) q = q.Where(x => x.Status == s);
        if (purchaseOrderId is { } p) q = q.Where(x => x.PurchaseOrderId == p);
        var list = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(list.Select(g => GrnView(g, L, PurAccess.SeesCost(a))));
    }

    [HttpGet("receipts/{id:guid}")]
    public async Task<IActionResult> ReceiptOne(Guid id)
    {
        var a = await ReadAsync([.. PurAccess.PurchaseReaders, Section.Warehouses, Section.Costs]);
        var g = await db.GoodsReceipts.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("سند الاستلام");
        var events = PurAccess.SeesCost(a) ? await db.InventoryEvents.Where(e => e.SourceId == id).ToListAsync() : [];
        var returns = await db.PurchaseReturns.Where(r => r.GoodsReceiptId == id).Select(r => new { r.Id, r.No, r.Date, r.Reason }).ToListAsync();
        return Ok(new { receipt = GrnView(g, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)), events, returns, canPost = a.Can(Section.Receiving, PermissionLevel.Edit) && g.Status == StockDocStatus.Draft });
    }

    /// <summary>A draft receipt against an approved PO (partial allowed). The same ClientId returns the first draft.</summary>
    [HttpPost("receipts")]
    public async Task<IActionResult> AddReceipt(GrnInput i)
    {
        var a = await EditAsync(Section.Receiving);
        if (i.ClientId is { } cid && await db.GoodsReceipts.FirstOrDefaultAsync(x => x.ClientId == cid) is { } dup) return Ok(GrnView(dup, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
        var po = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == i.PurchaseOrderId) ?? throw new NotFoundException("أمر الشراء");
        if (po.Status is not (PurchaseOrderStatus.Approved or PurchaseOrderStatus.PartiallyReceived)) throw new DomainException($"أمر الشراء {po.No} «{PurchasingText.Po(po.Status)}»: يُستلم الأمر المعتمد فقط.");
        var w = await inv.WarehouseAsync(i.WarehouseId ?? po.WarehouseId ?? throw new DomainException("اختر مستودع الاستلام."), moving: false);
        if (w.Kind == WarehouseKind.Transit) throw new DomainException("اختر مستودع استلام.");
        var g = new GoodsReceipt { PurchaseOrderId = po.Id, PurchaseOrderNo = po.No, SupplierId = po.SupplierId, SupplierName = po.SupplierName, WarehouseId = w.Id, Date = i.Date ?? PurText.Today, DeliveryNote = Clean(i.DeliveryNote), Note = Clean(i.Note), Status = StockDocStatus.Draft, CreatedBy = a.UserId, ClientId = i.ClientId };
        var no = 0;
        foreach (var l in i.Lines.Where(l => l.Qty > 0 || l.RejectedQty > 0))
        {
            var pl = po.Lines.FirstOrDefault(x => x.LineNo == l.PoLineNo) ?? throw new DomainException($"البند {l.PoLineNo} ليس في أمر الشراء.");
            if (g.Lines.Any(x => x.PoLineNo == l.PoLineNo)) throw new DomainException($"البند {l.PoLineNo} مكرر.");
            var bin = Clean(l.Bin);
            if (bin is not null && w.Bins.Count > 0 && !w.Bins.Contains(bin)) throw new DomainException($"الموقع «{bin}» غير معرّف في المستودع «{w.Name}».");
            g.Lines.Add(new GrnLine
            {
                LineNo = ++no, PoLineNo = pl.LineNo, CatalogId = pl.CatalogId, Description = pl.Description, Unit = pl.Unit, Factor = pl.Factor, Qty = l.Qty, RejectedQty = l.RejectedQty,
                RejectReason = Clean(l.RejectReason), UnitPrice = pl.UnitPrice, Bin = bin, LotNo = Clean(l.LotNo), ExpiryDate = l.ExpiryDate, Serials = (l.Serials ?? []).Select(s => s.Trim()).Where(s => s.Length > 0).ToList(),
            });
            if (l.RejectedQty > 0 && g.Lines[^1].RejectReason is null) throw new DomainException($"اكتب سبب رفض كمية البند {l.PoLineNo}.");
        }
        if (g.Lines.Count == 0 || g.Lines.All(l => l.Qty == 0)) throw new DomainException("أدخل الكمية المستلمة لبند واحد على الأقل.");
        Check(po, g);
        g.Value = g.Lines.Sum(l => InventoryMath.R2(l.Qty * l.UnitPrice));
        g.No = await DocNumbers.NextAsync(db, "GRN");
        db.GoodsReceipts.Add(g);
        audit.Write(a, "goods-receipt", g.Id, "سند استلام (مسودة)", $"{g.No} · {po.No} · {g.Lines.Count} بند");
        await db.SaveChangesAsync();
        return Ok(GrnView(g, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
    }

    /// <summary>Received never exceeds ordered (net of returns): over-delivery is rejected at the gate or ordered by a new PO.</summary>
    private static void Check(PurchaseOrder po, GoodsReceipt g)
    {
        foreach (var l in g.Lines)
        {
            var pl = po.Lines.First(x => x.LineNo == l.PoLineNo);
            var open = pl.Qty - pl.ReceivedQty + pl.ReturnedQty;
            if (l.Qty > open) throw new DomainException($"المستلم من «{pl.Description}» ({InventoryMath.N(l.Qty)}) أكثر من المتبقي في أمر الشراء ({InventoryMath.N(open)}).");
        }
    }

    /// <summary>
    /// Post: stock in at the PO price (per base unit) into the warehouse (bins, lots, serial parts), the item's weighted average moves, the PO
    /// lines' received quantities and status update, and the accounting event goods_receipt (inventory / expense Dr — GRNI Cr) is written once.
    /// </summary>
    [HttpPost("receipts/{id:guid}/post")]
    public async Task<IActionResult> PostReceipt(Guid id)
    {
        var a = await EditAsync(Section.Receiving);
        return await Tx(async () =>
        {
            await LockAsync("goods_receipts", id);
            var g = await db.GoodsReceipts.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("سند الاستلام");
            await db.Entry(g).ReloadAsync();
            if (g.Status == StockDocStatus.Posted) return Ok(GrnView(g, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));   // a retried post
            if (g.Status != StockDocStatus.Draft) throw new DomainException($"سند الاستلام {g.No} «{PurchasingText.Doc(g.Status)}».");
            await LockAsync("purchase_orders", g.PurchaseOrderId!.Value);
            var po = await db.PurchaseOrders.FirstAsync(x => x.Id == g.PurchaseOrderId);
            await db.Entry(po).ReloadAsync();
            if (po.Status is not (PurchaseOrderStatus.Approved or PurchaseOrderStatus.PartiallyReceived)) throw new DomainException($"أمر الشراء {po.No} «{PurchasingText.Po(po.Status)}».");
            Check(po, g);
            var w = await inv.WarehouseAsync(g.WarehouseId);
            var r = new MoveRef("grn-receive", "grn", g.Id, g.No) { Vendor = g.SupplierName, ContractId = po.ContractId, CostCenter = po.CostCenter, Reason = $"أمر الشراء {po.No}" };
            var lines = new List<InventoryPostingLine>();
            foreach (var l in g.Lines.Where(l => l.Qty > 0))
            {
                var pl = po.Lines.First(x => x.LineNo == l.PoLineNo);
                var value = InventoryMath.R2(l.Qty * l.UnitPrice);
                var item = l.CatalogId is { } cid ? await inv.ItemAsync(cid) : null;
                if (item is not null && item.Type != ItemType.Service)
                {
                    var baseQty = l.Qty * l.Factor;
                    var unitCost = InventoryMath.R4(l.UnitPrice / l.Factor);
                    var parts = await inv.InAsync(a, item, w, baseQty, unitCost, r with { Lot = l.LotNo }, moveAverage: true, l.Bin, l.Serials);
                    l.PartIds = parts.Select(p => p.Id).ToList();
                    if (l.ExpiryDate is not null) foreach (var p in parts) p.ExpiryDate = l.ExpiryDate;
                    lines.Add(new InventoryPostingLine { Role = InvEvents.Inventory, Debit = value, CatalogId = item.Id, WarehouseId = w.Id, Memo = l.Description });
                }
                else lines.Add(new InventoryPostingLine { Role = InvEvents.Expense, Debit = value, ContractId = po.ContractId, CostCenter = po.CostCenter, Memo = $"{l.Description} (خدمة / غير مخزني)" });
                pl.ReceivedQty += l.Qty;
            }
            lines.Add(new InventoryPostingLine { Role = InvEvents.Grni, Credit = lines.Sum(x => x.Debit), SupplierId = g.SupplierId, Memo = $"{g.No} · {po.No}" });
            db.Entry(po).Property(p => p.Lines).IsModified = true;
            db.Entry(g).Property(p => p.Lines).IsModified = true;
            po.Status = po.Lines.All(l => l.ReceivedQty - l.ReturnedQty >= l.Qty) ? PurchaseOrderStatus.Received : PurchaseOrderStatus.PartiallyReceived;
            (g.Status, g.PostedAt, g.PostedBy, g.Value) = (StockDocStatus.Posted, DateTimeOffset.UtcNow, a.UserId, g.Lines.Sum(l => InventoryMath.R2(l.Qty * l.UnitPrice)));
            await inv.EventAsync($"grn:{g.Id}", InvEvents.GoodsReceipt, "grn", g.Id, g.No, g.Date, lines);
            audit.Write(a, "goods-receipt", g.Id, "ترحيل سند استلام", $"{g.No} · {po.No} · {w.Name} · {InventoryMath.N(g.Value)}" + (g.Lines.Any(l => l.RejectedQty > 0) ? " · كميات مرفوضة" : ""));
            return Ok(GrnView(g, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
        });
    }

    [HttpPost("receipts/{id:guid}/cancel")]
    public async Task<IActionResult> CancelReceipt(Guid id)
    {
        var a = await EditAsync(Section.Receiving);
        var g = await db.GoodsReceipts.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("سند الاستلام");
        if (g.Status != StockDocStatus.Draft) throw new DomainException($"سند الاستلام {g.No} «{PurchasingText.Doc(g.Status)}»: المرحّل يُصحَّح بمرتجع مشتريات.");
        g.Status = StockDocStatus.Cancelled;
        audit.Write(a, "goods-receipt", g.Id, "إلغاء سند استلام", g.No);
        await db.SaveChangesAsync();
        return Ok(new { g.Id, g.Status });
    }

    // ── purchase returns ───────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("returns")]
    public async Task<IActionResult> Returns()
    {
        var a = await ReadAsync([.. PurAccess.PurchaseReaders, Section.Warehouses, Section.Costs]);
        var L = await PurLookups.LoadAsync(db);
        var cost = PurAccess.SeesCost(a);
        var list = await db.PurchaseReturns.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(list.Select(r => new
        {
            r.Id, r.No, r.GoodsReceiptId, r.GoodsReceiptNo, r.PurchaseOrderId, r.SupplierId, supplier = r.SupplierName, r.WarehouseId, warehouse = L.Wh(r.WarehouseId), r.Date, r.Reason, r.Status,
            statusLabel = PurchasingText.Doc(r.Status), lines = r.Lines.Select(l => new { l.GrnLineNo, l.CatalogId, l.Description, l.Qty, l.PartIds, l.Reason, unitCost = cost ? l.UnitCost : (decimal?)null }),
            value = cost ? r.Value : (decimal?)null, createdBy = L.User(r.CreatedBy), r.PostedAt,
        }));
    }

    /// <summary>
    /// «مرتجع مشتريات» against a posted receipt, posted at once: the goods leave at their purchase price per unit (landed costs stay in stock), the
    /// average is re-weighted, the PO line's returned quantity grows, and purchase_return (GRNI Dr — inventory Cr) is written.
    /// </summary>
    [HttpPost("returns")]
    public async Task<IActionResult> AddReturn(PurReturnInput i)
    {
        var a = await EditAsync(Section.Receiving);
        return await Tx(async () =>
        {
            await LockAsync("goods_receipts", i.GoodsReceiptId);
            var g = await db.GoodsReceipts.FirstOrDefaultAsync(x => x.Id == i.GoodsReceiptId) ?? throw new NotFoundException("سند الاستلام");
            await db.Entry(g).ReloadAsync();
            if (g.Status != StockDocStatus.Posted) throw new DomainException($"سند الاستلام {g.No} «{PurchasingText.Doc(g.Status)}»: يُرتجع من المرحّل فقط.");
            PurchaseOrder? po = null;
            if (g.PurchaseOrderId is { } pid) { await LockAsync("purchase_orders", pid); po = await db.PurchaseOrders.FirstAsync(x => x.Id == pid); await db.Entry(po).ReloadAsync(); }
            var w = await inv.WarehouseAsync(g.WarehouseId);
            var ret = new PurchaseReturn { GoodsReceiptId = g.Id, GoodsReceiptNo = g.No, PurchaseOrderId = g.PurchaseOrderId, SupplierId = g.SupplierId, SupplierName = g.SupplierName, WarehouseId = w.Id, Date = PurText.Today, Reason = i.Reason.Trim(), Status = StockDocStatus.Posted, CreatedBy = a.UserId, PostedAt = DateTimeOffset.UtcNow };
            ret.No = await DocNumbers.NextAsync(db, "PRT");
            var r = new MoveRef("purchase-return", "purchase-return", ret.Id, ret.No) { Vendor = g.SupplierName, Reason = $"{ret.Reason} · {g.No}" };
            var lines = new List<InventoryPostingLine>();
            foreach (var l in i.Lines)
            {
                var gl = g.Lines.FirstOrDefault(x => x.LineNo == l.GrnLineNo) ?? throw new DomainException($"البند {l.GrnLineNo} ليس في سند الاستلام.");
                if (l.Qty > gl.Qty - gl.ReturnedQty) throw new DomainException($"المرتجع من «{gl.Description}» أكثر من المستلم غير المرتجع ({InventoryMath.N(gl.Qty - gl.ReturnedQty)}).");
                // back at the purchase price: the supplier credits the price; freight and customs already paid stay in the stock that remains
                var unitCost = InventoryMath.R4(gl.UnitPrice / gl.Factor);
                var item = gl.CatalogId is { } cid ? await inv.LockItemAsync(cid) : null;
                var baseQty = l.Qty * gl.Factor;
                decimal value;
                if (item is not null && item.Type != ItemType.Service)
                {
                    var parts = l.PartIds ?? [];
                    if (item.Tracking == PartTracking.Individual && parts.Any(p => !gl.PartIds.Contains(p))) throw new DomainException("القطعة المرتجعة ليست من هذا الاستلام.");
                    var onHand = await inv.OnHandAsync(item);
                    item.AvgCost = InventoryMath.WeightedAverage(onHand, item.AvgCost, -baseQty, unitCost);
                    await inv.OutAsync(a, item, w, baseQty, r, parts, PartStatus.ReturnedToSupplier, atCost: unitCost);
                    value = InventoryMath.R2(baseQty * unitCost);
                    lines.Add(new InventoryPostingLine { Role = InvEvents.Inventory, Credit = value, CatalogId = item.Id, WarehouseId = w.Id, Memo = gl.Description });
                }
                else
                {
                    value = InventoryMath.R2(l.Qty * gl.UnitPrice);
                    lines.Add(new InventoryPostingLine { Role = InvEvents.Expense, Credit = value, ContractId = po?.ContractId, CostCenter = po?.CostCenter, Memo = gl.Description });
                }
                gl.ReturnedQty += l.Qty;
                if (po?.Lines.FirstOrDefault(x => x.LineNo == gl.PoLineNo) is { } pl) pl.ReturnedQty += l.Qty;
                ret.Lines.Add(new ReturnLine { GrnLineNo = gl.LineNo, CatalogId = gl.CatalogId, Description = gl.Description, Qty = l.Qty, UnitCost = unitCost, PartIds = l.PartIds ?? [], Reason = Clean(l.Reason) });
                ret.Value += value;
            }
            if (ret.Lines.Count == 0) throw new DomainException("أضف بندًا واحدًا على الأقل.");
            lines.Add(new InventoryPostingLine { Role = InvEvents.Grni, Debit = lines.Sum(x => x.Credit), SupplierId = g.SupplierId, Memo = $"{ret.No} · {g.No}" });
            db.Entry(g).Property(p => p.Lines).IsModified = true;
            if (po is not null)
            {
                db.Entry(po).Property(p => p.Lines).IsModified = true;
                if (po.Status == PurchaseOrderStatus.Received) po.Status = PurchaseOrderStatus.PartiallyReceived;
            }
            db.PurchaseReturns.Add(ret);
            await inv.EventAsync($"return:{ret.Id}", InvEvents.PurchaseReturn, "purchase-return", ret.Id, ret.No, ret.Date, lines);
            audit.Write(a, "purchase-return", ret.Id, "مرتجع مشتريات", $"{ret.No} · {g.No} · {g.SupplierName} · {InventoryMath.N(ret.Value)}");
            return Ok(new { ret.Id, ret.No, ret.Value });
        });
    }

    // ── landed costs ───────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("landed-costs")]
    public async Task<IActionResult> LandedCosts()
    {
        await ReadAsync([Section.Purchasing, Section.PurchaseApprove, Section.Costs]);
        var list = await db.LandedCosts.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        var L = await PurLookups.LoadAsync(db);
        return Ok(list.Select(x => new { x.Id, x.No, x.GoodsReceiptIds, receipts = x.Allocations.Select(l => l.GoodsReceiptNo).Distinct(), x.Method, x.Charges, x.Allocations, x.Total, x.Date, x.Status, statusLabel = PurchasingText.Doc(x.Status), x.Note, x.CreatedAt, createdBy = L.User(x.CreatedBy), x.PostedAt }));
    }

    private async Task<List<LandedAllocation>> AllocateAsync(IReadOnlyCollection<Guid> grnIds, LandedCostMethod method, decimal total)
    {
        var grns = await db.GoodsReceipts.Where(g => grnIds.Contains(g.Id)).ToListAsync();
        if (grns.Count != grnIds.Count) throw new NotFoundException("سند الاستلام");
        if (grns.FirstOrDefault(g => g.Status != StockDocStatus.Posted) is { } bad) throw new DomainException($"سند الاستلام {bad.No} غير مرحّل.");
        var catIds = grns.SelectMany(g => g.Lines).Where(l => l.CatalogId != null).Select(l => l.CatalogId!.Value).Distinct().ToList();
        var items = await db.PartCatalog.Where(c => catIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var lines = grns.SelectMany(g => g.Lines.Where(l => l.Qty > 0 && l.CatalogId is { } c && items.ContainsKey(c) && items[c].Type != ItemType.Service).Select(l => (g, l))).ToList();
        if (lines.Count == 0) throw new DomainException("لا توجد بنود مخزنية في سندات الاستلام المختارة.");
        var basis = lines.Select(x => method switch
        {
            LandedCostMethod.Qty => x.l.Qty * x.l.Factor,
            LandedCostMethod.Weight => x.l.Qty * x.l.Factor * (items[x.l.CatalogId!.Value].WeightKg ?? 0),
            _ => InventoryMath.R2(x.l.Qty * x.l.UnitPrice),
        }).ToList();
        var amounts = InventoryMath.Distribute(total, basis);
        return lines.Select((x, i) => new LandedAllocation { GoodsReceiptId = x.g.Id, GoodsReceiptNo = x.g.No, LineNo = x.l.LineNo, CatalogId = x.l.CatalogId, Description = x.l.Description, Basis = basis[i], Amount = amounts[i] }).ToList();
    }

    [HttpPost("landed-costs")]
    public async Task<IActionResult> AddLanded(LandedInput i)
    {
        var a = await EditAsync(Section.Purchasing);
        var ids = i.GoodsReceiptIds.Distinct().ToList();
        if (ids.Count == 0) throw new DomainException("اختر سند استلام واحدًا على الأقل.");
        if (i.Charges.Count == 0) throw new DomainException("أضف تكلفة واحدة على الأقل.");
        var charges = i.Charges.Select(c => new LandedCharge { Kind = c.Kind.Trim(), Vendor = Clean(c.Vendor), Ref = Clean(c.Ref), Amount = c.Amount }).ToList();
        var total = charges.Sum(c => c.Amount);
        var x = new LandedCost { GoodsReceiptIds = ids, Method = i.Method, Charges = charges, Total = total, Date = i.Date ?? PurText.Today, Note = Clean(i.Note), Status = StockDocStatus.Draft, CreatedBy = a.UserId, Allocations = await AllocateAsync(ids, i.Method, total) };
        x.No = await DocNumbers.NextAsync(db, "LC");
        db.LandedCosts.Add(x);
        audit.Write(a, "landed-cost", x.Id, "تكاليف إضافية (مسودة)", $"{x.No} · {InventoryMath.N(total)} · {x.Allocations.Count} بند");
        await db.SaveChangesAsync();
        return Ok(x);
    }

    /// <summary>
    /// Post: each allocation is added to its GRN line; the part still on hand raises the item's average (value / on hand), the part already issued
    /// goes to cost; landed_cost (inventory + expense Dr — landed-cost clearing Cr) is written. Allocations are recomputed at posting.
    /// </summary>
    [HttpPost("landed-costs/{id:guid}/post")]
    public async Task<IActionResult> PostLanded(Guid id)
    {
        var a = await EditAsync(Section.Purchasing);
        return await Tx(async () =>
        {
            await LockAsync("landed_costs", id);
            var x = await db.LandedCosts.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("التكاليف الإضافية");
            await db.Entry(x).ReloadAsync();
            if (x.Status == StockDocStatus.Posted) return Ok(x);
            if (x.Status != StockDocStatus.Draft) throw new DomainException($"المستند {x.No} «{PurchasingText.Doc(x.Status)}».");
            x.Allocations = await AllocateAsync(x.GoodsReceiptIds, x.Method, x.Total);
            var grns = await db.GoodsReceipts.Where(g => x.GoodsReceiptIds.Contains(g.Id)).ToDictionaryAsync(g => g.Id);
            var lines = new List<InventoryPostingLine>();
            foreach (var al in x.Allocations)
            {
                var g = grns[al.GoodsReceiptId];
                var gl = g.Lines.First(l => l.LineNo == al.LineNo);
                var item = await inv.LockItemAsync(al.CatalogId!.Value);
                var onHand = await inv.OnHandAsync(item);
                var lineBase = (gl.Qty - gl.ReturnedQty) * gl.Factor;
                (al.ToStock, al.ToExpense) = InventoryMath.SplitLanded(al.Amount, lineBase, Math.Min(onHand, lineBase));
                if (onHand <= 0) (al.ToStock, al.ToExpense) = (0, al.Amount);
                item.AvgCost = InventoryMath.AddValue(onHand, item.AvgCost, al.ToStock);
                gl.LandedCost += al.Amount;
                g.LandedTotal += al.Amount;
                db.Entry(g).Property(p => p.Lines).IsModified = true;
                if (al.ToStock > 0) lines.Add(new InventoryPostingLine { Role = InvEvents.Inventory, Debit = al.ToStock, CatalogId = item.Id, WarehouseId = g.WarehouseId, Memo = $"{g.No} · {al.Description}" });
                if (al.ToExpense > 0) lines.Add(new InventoryPostingLine { Role = InvEvents.Expense, Debit = al.ToExpense, CatalogId = item.Id, Memo = $"{g.No} · {al.Description} (صُرف قبل التحميل)" });
            }
            foreach (var c in x.Charges) lines.Add(new InventoryPostingLine { Role = InvEvents.LandedClearing, Credit = c.Amount, Memo = $"{c.Kind}{(c.Vendor is null ? "" : " · " + c.Vendor)}{(c.Ref is null ? "" : " · " + c.Ref)}" });
            (x.Status, x.PostedAt) = (StockDocStatus.Posted, DateTimeOffset.UtcNow);
            await inv.EventAsync($"landed:{x.Id}", InvEvents.LandedCost, "landed-cost", x.Id, x.No, x.Date, lines);
            audit.Write(a, "landed-cost", x.Id, "ترحيل تكاليف إضافية", $"{x.No} · {InventoryMath.N(x.Total)} · للمخزون {InventoryMath.N(x.Allocations.Sum(l => l.ToStock))} · للتكلفة {InventoryMath.N(x.Allocations.Sum(l => l.ToExpense))}");
            return Ok(x);
        });
    }

    // ── three-way match (consumed by accounting) ───────────────────────────────────────────────────────────────────
    private async Task<(PurchaseOrder Po, List<MatchLine> Lines, bool Matched, decimal Subtotal, decimal Vat)> EvaluateAsync(SupplierMatchInput i, bool lockPo)
    {
        if (lockPo) await LockAsync("purchase_orders", i.PurchaseOrderId);
        var po = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == i.PurchaseOrderId) ?? throw new NotFoundException("أمر الشراء");
        if (lockPo) await db.Entry(po).ReloadAsync();
        if (po.Status is PurchaseOrderStatus.Draft or PurchaseOrderStatus.PendingApproval or PurchaseOrderStatus.Rejected or PurchaseOrderStatus.Cancelled)
            throw new DomainException($"أمر الشراء {po.No} «{PurchasingText.Po(po.Status)}».");
        var (_, tol) = await SettingsAsync();
        var input = new List<ThreeWayMatch.Input>();
        foreach (var l in i.Lines)
        {
            var pl = po.Lines.FirstOrDefault(x => x.LineNo == l.PoLineNo) ?? throw new DomainException($"البند {l.PoLineNo} ليس في أمر الشراء.");
            input.Add(new ThreeWayMatch.Input(pl.LineNo, pl.Description, pl.Qty, pl.UnitPrice, pl.ReceivedQty, pl.ReturnedQty, pl.InvoicedQty, l.Qty, l.UnitPrice));
        }
        if (input.Count == 0) throw new DomainException("أضف بنود الفاتورة.");
        var (lines, matched) = ThreeWayMatch.Evaluate(input, tol);
        var subtotal = lines.Sum(l => l.Amount);
        var expectedVat = InventoryMath.R2(subtotal * po.VatRate);
        var vat = i.Vat ?? expectedVat;
        if (Math.Abs(vat - expectedVat) > 1) { matched = false; }
        return (po, lines, matched, subtotal, vat);
    }

    /// <summary>Checks a supplier invoice against the PO and its receipts without saving: per line state, variances and amounts.</summary>
    [HttpPost("match/check")]
    public async Task<IActionResult> MatchCheck(SupplierMatchInput i)
    {
        await PurAccess.Module(db, Modules.Purchasing);
        var a = await actor.GetAsync();
        if (!a.Can(Section.Purchasing, PermissionLevel.Edit) && !a.Can(Section.Costs, PermissionLevel.Edit)) throw new ForbiddenException();
        var (po, lines, matched, sub, vat) = await EvaluateAsync(i, false);
        var dup = await db.InvoiceMatches.AnyAsync(m => m.SupplierId == po.SupplierId && m.SupplierInvoiceNo == i.SupplierInvoiceNo.Trim());
        return Ok(new
        {
            purchaseOrderId = po.Id, po.No, supplierId = po.SupplierId, supplier = po.SupplierName, matched, duplicate = dup, subtotal = sub, vat, total = sub + vat, expectedVat = InventoryMath.R2(sub * po.VatRate),
            lines = lines.Select(l => new { l.PoLineNo, l.Description, l.OrderedQty, l.ReceivedQty, l.PreviouslyInvoicedQty, l.InvoiceQty, l.PoPrice, l.InvoicePrice, l.QtyVariance, l.PriceVariance, l.Amount, l.State, stateLabel = PurchasingText.Match(l.State), l.Message }),
        });
    }

    /// <summary>
    /// Records the match of a supplier invoice (called by accounting's bill, or by purchasing): refused with variances unless an approver gives a
    /// reason; books the invoiced quantities on the PO (no double invoicing; the same supplier invoice number is recorded once) and writes
    /// supplier_invoice_matched (GRNI Dr at PO price + price variance + input VAT Dr — AP Cr).
    /// </summary>
    [HttpPost("matches")]
    public async Task<IActionResult> RecordMatch(SupplierMatchInput i)
    {
        await PurAccess.Module(db, Modules.Purchasing);
        var a = await actor.GetAsync();
        if (!a.Can(Section.Purchasing, PermissionLevel.Edit) && !a.Can(Section.Costs, PermissionLevel.Edit)) throw new ForbiddenException();
        return await Tx(async () =>
        {
            var no = i.SupplierInvoiceNo.Trim();
            var (po, lines, matched, sub, vat) = await EvaluateAsync(i, true);
            if (await db.InvoiceMatches.FirstOrDefaultAsync(m => m.SupplierId == po.SupplierId && m.SupplierInvoiceNo == no) is { } dup)
            {
                var same = dup.PurchaseOrderId == po.Id && dup.Lines.Count == i.Lines.Count
                    && i.Lines.All(l => dup.Lines.Any(d => d.PoLineNo == l.PoLineNo && d.InvoiceQty == l.Qty && d.InvoicePrice == l.UnitPrice));
                if (same) return Ok(dup);   // a retried call (same invoice, same lines): recorded once
                throw new DomainException($"فاتورة المورد رقم {no} مسجّلة من قبل.");
            }
            var reason = Clean(i.OverrideReason);
            if (!matched)
            {
                if (reason is null) throw new DomainException("الفاتورة غير مطابقة: " + string.Join("؛ ", lines.Where(l => l.State != MatchLineState.Matched).Select(l => $"البند {l.PoLineNo}: {l.Message}")));
                if (!a.Can(Section.PurchaseApprove, PermissionLevel.Edit)) throw new DomainException("قبول فاتورة بفروقات يحتاج صلاحية «اعتماد المشتريات».");
                if (lines.Any(l => l.State is MatchLineState.NotReceived or MatchLineState.QtyOverInvoiced)) throw new DomainException("لا تُقبل فاتورة بكمية غير مستلمة: سجّل الاستلام أو اطلب إشعارًا دائنًا من المورد.");
            }
            foreach (var l in lines) po.Lines.First(x => x.LineNo == l.PoLineNo).InvoicedQty += l.InvoiceQty;
            db.Entry(po).Property(p => p.Lines).IsModified = true;
            var m = new InvoiceMatch
            {
                PurchaseOrderId = po.Id, PurchaseOrderNo = po.No, SupplierId = po.SupplierId, SupplierInvoiceNo = no, InvoiceDate = i.InvoiceDate, Lines = lines, Subtotal = sub, Vat = vat, Total = sub + vat,
                Matched = matched, OverrideReason = reason, ExternalRef = Clean(i.ExternalRef), ByUserId = a.UserId,
            };
            db.InvoiceMatches.Add(m);
            var grni = lines.Sum(l => InventoryMath.R2(l.InvoiceQty * l.PoPrice));
            await inv.EventAsync($"match:{m.Id}", InvEvents.InvoiceMatched, "invoice-match", m.Id, $"{po.No}/{no}", i.InvoiceDate,
            [
                new InventoryPostingLine { Role = InvEvents.Grni, Debit = grni, SupplierId = po.SupplierId, Memo = po.No },
                new InventoryPostingLine { Role = InvEvents.PriceVariance, Debit = sub - grni > 0 ? sub - grni : 0, Credit = sub - grni < 0 ? grni - sub : 0, SupplierId = po.SupplierId },
                new InventoryPostingLine { Role = InvEvents.InputVat, Debit = vat, SupplierId = po.SupplierId },
                new InventoryPostingLine { Role = InvEvents.Ap, Credit = sub + vat, SupplierId = po.SupplierId, ContractId = po.ContractId, CostCenter = po.CostCenter, Memo = $"فاتورة المورد {no}" },
            ]);
            audit.Write(a, "invoice-match", m.Id, matched ? "مطابقة فاتورة مورد" : "قبول فاتورة مورد بفروقات", $"{po.No} · {no} · {InventoryMath.N(m.Total)}" + (reason is null ? "" : $" · {reason}"));
            return Ok(m);
        });
    }

    [HttpGet("matches")]
    public async Task<IActionResult> Matches([FromQuery] Guid? purchaseOrderId)
    {
        await PurAccess.Module(db, Modules.Purchasing);
        var a = await actor.GetAsync();
        if (!PurAccess.Any(a, Section.Purchasing, Section.PurchaseApprove, Section.Costs)) throw new ForbiddenException();
        var q = db.InvoiceMatches.AsQueryable();
        if (purchaseOrderId is { } p) q = q.Where(m => m.PurchaseOrderId == p);
        var L = await PurLookups.LoadAsync(db);
        return Ok((await q.OrderByDescending(m => m.At).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync()).Select(m => new
        {
            m.Id, m.PurchaseOrderId, m.PurchaseOrderNo, m.SupplierId, supplier = L.Sup(m.SupplierId), m.SupplierInvoiceNo, m.InvoiceDate, m.Subtotal, m.Vat, m.Total, m.Matched, m.OverrideReason, m.ExternalRef, m.At, by = L.User(m.ByUserId), m.Lines,
        }));
    }

    /// <summary>
    /// What accounting needs to raise a supplier bill for a PO: per line ordered / received (net of returns) / already invoiced / open to invoice,
    /// at the PO price, with the receipts behind it.
    /// </summary>
    [HttpGet("orders/{id:guid}/match-basis")]
    public async Task<IActionResult> MatchBasis(Guid id)
    {
        await PurAccess.Module(db, Modules.Purchasing);
        var a = await actor.GetAsync();
        if (!PurAccess.Any(a, Section.Purchasing, Section.PurchaseApprove, Section.Costs)) throw new ForbiddenException();
        var po = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الشراء");
        var grns = await db.GoodsReceipts.Where(g => g.PurchaseOrderId == id && g.Status == StockDocStatus.Posted).ToListAsync();
        return Ok(new
        {
            po.Id, po.No, po.SupplierId, supplier = po.SupplierName, po.VatRate, po.PaymentDays, po.Status,
            lines = po.Lines.Select(l => new
            {
                l.LineNo, l.CatalogId, l.Description, l.Unit, ordered = l.Qty, received = l.ReceivedQty - l.ReturnedQty, invoiced = l.InvoicedQty, openToInvoice = Math.Max(0, l.ReceivedQty - l.ReturnedQty - l.InvoicedQty),
                l.UnitPrice, openAmount = InventoryMath.R2(Math.Max(0, l.ReceivedQty - l.ReturnedQty - l.InvoicedQty) * l.UnitPrice),
                receipts = grns.SelectMany(g => g.Lines.Where(x => x.PoLineNo == l.LineNo).Select(x => new { g.Id, g.No, g.Date, x.Qty, x.ReturnedQty })),
            }),
        });
    }

    // ── reports ────────────────────────────────────────────────────────────────────────────────────────────────────
    private async Task<Dictionary<Guid, object>> PerformanceAsync(List<Guid>? only = null)
    {
        var pos = await db.PurchaseOrders.Where(p => p.Status != PurchaseOrderStatus.Draft && p.Status != PurchaseOrderStatus.Cancelled && p.Status != PurchaseOrderStatus.Rejected && p.Status != PurchaseOrderStatus.PendingApproval).ToListAsync();
        var grns = await db.GoodsReceipts.Where(g => g.Status == StockDocStatus.Posted).ToListAsync();
        var rets = await db.PurchaseReturns.ToListAsync();
        var quotes = await db.SupplierQuotes.ToListAsync();
        var matches = await db.InvoiceMatches.ToListAsync();
        var r = new Dictionary<Guid, object>();
        foreach (var sid in (only ?? pos.Select(p => p.SupplierId).Concat(quotes.Select(q => q.SupplierId)).Distinct().ToList()))
        {
            var sp = pos.Where(p => p.SupplierId == sid).ToList();
            var sg = grns.Where(g => g.SupplierId == sid).ToList();
            var onTime = sg.Count(g => sp.FirstOrDefault(p => p.Id == g.PurchaseOrderId)?.ExpectedDate is not { } e || g.Date <= e);
            var lead = sp.Select(p => (p, first: sg.Where(g => g.PurchaseOrderId == p.Id).OrderBy(g => g.Date).FirstOrDefault())).Where(x => x.first is not null)
                .Select(x => (double)(x.first!.Date.DayNumber - (x.p.ApprovedAt is { } ap ? Ksa.Day(ap) : x.p.Date).DayNumber)).ToList();
            var accepted = sg.Sum(g => g.Lines.Sum(l => l.Qty)); var rejected = sg.Sum(g => g.Lines.Sum(l => l.RejectedQty));
            var sq = quotes.Where(q => q.SupplierId == sid).ToList();
            var sm = matches.Where(m => m.SupplierId == sid).ToList();
            r[sid] = new
            {
                orders = sp.Count, ordersValue = sp.Sum(p => p.Total), receipts = sg.Count, onTimePct = sg.Count == 0 ? (decimal?)null : Math.Round(100m * onTime / sg.Count, 0),
                avgLeadDays = lead.Count == 0 ? (double?)null : Math.Round(lead.Average(), 1), rejectPct = accepted + rejected == 0 ? (decimal?)null : Math.Round(100 * rejected / (accepted + rejected), 1),
                returnsValue = rets.Where(x => x.SupplierId == sid).Sum(x => x.Value), quotes = sq.Count, awarded = sq.Count(q => q.Status == SupplierQuoteStatus.Awarded),
                invoices = sm.Count, invoiceMatchPct = sm.Count == 0 ? (decimal?)null : Math.Round(100m * sm.Count(m => m.Matched) / sm.Count, 0),
            };
        }
        return r;
    }

    [HttpGet("reports/supplier-performance")]
    public async Task<IActionResult> SupplierPerformance()
    {
        await ReadAsync([Section.Purchasing, Section.PurchaseApprove, Section.Costs]);
        var perf = await PerformanceAsync();
        var names = await db.Suppliers.ToDictionaryAsync(s => s.Id, s => new { s.Code, s.Name, s.Approved });
        return Ok(perf.Select(kv => new { supplierId = kv.Key, code = names.GetValueOrDefault(kv.Key)?.Code, name = names.GetValueOrDefault(kv.Key)?.Name, approved = names.GetValueOrDefault(kv.Key)?.Approved, kpi = kv.Value }).OrderBy(x => x.name));
    }
}
