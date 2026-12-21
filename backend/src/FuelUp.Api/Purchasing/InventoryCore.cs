using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

// ───────────────────────────── accounting events (the seam to feature/accounting) ─────────────────────────────

/// <summary>
/// «واجهة الأحداث المحاسبية» of purchasing and warehouses (contract in docs/PURCHASING.md). Every stock posting builds one balanced
/// <see cref="InventoryEvent"/> (account ROLES + dimensions, debit = credit), stores it in the outbox table <c>inventory_events</c> under a
/// unique key (so a retried posting yields one event) and hands it here inside the same database transaction.
/// The default <see cref="RecordOnlyInventoryAccounting"/> only records; accounting registers its own implementation that calls its posting
/// engine — post(sourceType, sourceId, event, lines by role + dimensions), idempotent by <see cref="InventoryEvent.Key"/> — and may set
/// <see cref="InventoryEvent.PostedRef"/>. Events recorded before it was wired can be replayed from the outbox (rows with PostedAt null).
/// </summary>
public interface IInventoryAccounting
{
    Task PostAsync(InventoryEvent e, CancellationToken ct = default);
}

/// <summary>Default: nothing is posted to a ledger; the event stays in the outbox for accounting to pick up.</summary>
public sealed class RecordOnlyInventoryAccounting : IInventoryAccounting
{
    public Task PostAsync(InventoryEvent e, CancellationToken ct = default) => Task.CompletedTask;
}

/// <summary>Event names and account roles of the contract.</summary>
public static class InvEvents
{
    public const string GoodsReceipt = "goods_receipt", InvoiceMatched = "supplier_invoice_matched", Issue = "stock_issue", Adjustment = "stock_adjustment",
        LandedCost = "landed_cost", PurchaseReturn = "purchase_return", TransferShip = "transfer_ship", TransferReceive = "transfer_receive",
        WorkshopInvoice = "workshop_invoice";

    /// <summary>Account roles: accounting maps each to an account of its chart (per company).</summary>
    public const string Inventory = "inventory", Grni = "grni", InputVat = "input_vat", Ap = "accounts_payable", Expense = "inventory_expense",
        Adjust = "inventory_adjustment", PriceVariance = "purchase_price_variance", LandedClearing = "landed_cost_clearing",
        Ar = "accounts_receivable", ServiceRevenue = "service_revenue", PartsRevenue = "parts_revenue", OutputVat = "output_vat", CostOfService = "cost_of_service";
}

// ───────────────────────────── stock core ─────────────────────────────

/// <summary>Where a movement's cost goes and which document made it.</summary>
public record MoveRef(string Type, string SourceType, Guid SourceId, string SourceNo)
{
    public Guid? VehicleId { get; init; }
    public Guid? WorkOrderId { get; init; }
    public Guid? ContractId { get; init; }
    public string? CostCenter { get; init; }
    public Guid? EquipmentId { get; init; }
    public string? Reason { get; init; }
    public string? Note { get; init; }
    public string? Vendor { get; init; }
    public string? Lot { get; init; }
    public decimal? Km { get; init; }
}

/// <summary>
/// The one place stock moves for the purchasing and warehouse documents: quantity items in <see cref="StockBalance"/> (atomic, never below
/// zero, CHECK constraint), serial items as <see cref="Part"/> rows, fuel in the tank ledger of a fuel warehouse; every move appends a
/// <see cref="PartMovement"/> carrying its document and cost; receipts move the item's weighted average under a row lock on the item.
/// A warehouse frozen by a stocktake refuses every movement (the stocktake's own posting excepted).
/// </summary>
public class InventoryService(FuelUpDb db, CustodyService custody, TankLedger tanks, AuditWriter audit, IInventoryAccounting accounting)
{
    public const string TransitName = "بضاعة في الطريق";

    public async Task<PartCatalog> ItemAsync(Guid id, CancellationToken ct = default) =>
        await db.PartCatalog.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("الصنف");

    public async Task<Warehouse> WarehouseAsync(Guid id, bool moving = true, CancellationToken ct = default)
    {
        var w = await db.Warehouses.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("المستودع");
        if (moving && !w.IsActive) throw new DomainException($"المستودع «{w.Name}» موقوف.");
        if (moving && w.FrozenBy is not null && !custody.AllowFrozen) throw new DomainException($"المستودع «{w.Name}» مجمّد للجرد ({w.FrozenNo}): لا حركة حتى يُعتمد الجرد أو يُلغى.");
        return w;
    }

    /// <summary>«بضاعة في الطريق»: the company's transit warehouse, created on first use.</summary>
    public async Task<Warehouse> TransitAsync(CancellationToken ct = default)
    {
        var w = await db.Warehouses.FirstOrDefaultAsync(x => x.Kind == WarehouseKind.Transit, ct);
        if (w is not null) return w;
        w = new Warehouse { Name = TransitName, Code = "TRANSIT", Kind = WarehouseKind.Transit, IsActive = true };
        db.Warehouses.Add(w);
        await db.SaveChangesAsync(ct);
        return w;
    }

    /// <summary>Row lock on the item: receipts, returns and landed costs that move its average cost never interleave.</summary>
    public async Task<PartCatalog> LockItemAsync(Guid id, CancellationToken ct = default)
    {
        if (db.IsPostgres && db.Database.CurrentTransaction is not null)
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM part_catalog WHERE id = {id} FOR UPDATE", ct);
        var c = await ItemAsync(id, ct);
        if (db.Entry(c).State == EntityState.Unchanged) await db.Entry(c).ReloadAsync(ct);
        return c;
    }

    /// <summary>Quantity of an item in one warehouse (base units).</summary>
    public async Task<decimal> QtyAsync(PartCatalog c, Warehouse w, CancellationToken ct = default)
    {
        if (w.Kind == WarehouseKind.Fuel && w.TankId is { } tid) return await db.SiteTanks.Where(t => t.Id == tid).Select(t => t.Balance).FirstOrDefaultAsync(ct);
        if (c.Tracking == PartTracking.Individual) return await db.Parts.CountAsync(p => p.CatalogId == c.Id && p.WarehouseId == w.Id && p.Status == PartStatus.Stock, ct);
        return await db.StockBalances.Where(x => x.CatalogId == c.Id && x.WarehouseId == w.Id).Select(x => (decimal?)x.Qty).FirstOrDefaultAsync(ct) ?? 0;
    }

    /// <summary>Company-wide quantity on hand of an item (all warehouses incl. in transit; fuel = its fuel warehouses' tanks).</summary>
    public async Task<decimal> OnHandAsync(PartCatalog c, CancellationToken ct = default)
    {
        if (c.Type == ItemType.Fuel)
        {
            var tankIds = await db.Warehouses.Where(w => w.Kind == WarehouseKind.Fuel && w.TankId != null).Select(w => w.TankId!.Value).ToListAsync(ct);
            var fuel = await db.SiteTanks.Where(t => tankIds.Contains(t.Id)).SumAsync(t => (decimal?)t.Balance, ct) ?? 0;
            return fuel + (await db.StockBalances.Where(x => x.CatalogId == c.Id).SumAsync(x => (decimal?)x.Qty, ct) ?? 0);
        }
        if (c.Tracking == PartTracking.Individual) return await db.Parts.CountAsync(p => p.CatalogId == c.Id && p.Status == PartStatus.Stock, ct);
        return await db.StockBalances.Where(x => x.CatalogId == c.Id).SumAsync(x => (decimal?)x.Qty, ct) ?? 0;
    }

    private PartMovement Log(Actor a, PartCatalog c, decimal qty, MoveRef r, decimal unitCost, Action<PartMovement> fill)
    {
        var m = new PartMovement
        {
            Type = r.Type, CatalogId = c.Id, Qty = qty, At = DateTimeOffset.UtcNow, ByUserId = a.UserId, UnitCost = InventoryMath.R2(unitCost), Cost = InventoryMath.R2(Math.Abs(qty) * unitCost),
            SourceType = r.SourceType, SourceId = r.SourceId, SourceNo = r.SourceNo, DocRef = r.SourceNo, VehicleId = r.VehicleId, WorkOrderId = r.WorkOrderId, ContractId = r.ContractId,
            CostCenter = r.CostCenter, EquipmentId = r.EquipmentId, Reason = r.Reason, Note = r.Note, Vendor = r.Vendor, BatchNo = r.Lot, Km = r.Km, ApprovedBy = a.UserId,
        };
        fill(m);
        db.PartMovements.Add(m);
        return m;
    }

    /// <summary>
    /// Stock in at a unit cost (base unit): GRN, adjustment gain, transfer receipt. <paramref name="moveAverage"/> = a purchase or a gain at its own
    /// cost moves the weighted average; a transfer (same company) does not. Serial items get one <see cref="Part"/> per unit (serials optional).
    /// Returns the created parts.
    /// </summary>
    public async Task<List<Part>> InAsync(Actor a, PartCatalog c, Warehouse w, decimal qty, decimal unitCost, MoveRef r, bool moveAverage, string? bin = null,
        IReadOnlyList<string>? serials = null, IReadOnlyList<Guid>? existingParts = null, CancellationToken ct = default)
    {
        if (qty <= 0) throw new DomainException("الكمية يجب أن تكون أكبر من صفر.");
        if (c.Type == ItemType.Service) return [];
        if (moveAverage)
        {
            c = await LockItemAsync(c.Id, ct);
            var onHand = await OnHandAsync(c, ct);
            c.AvgCost = InventoryMath.WeightedAverage(onHand, c.AvgCost, qty, unitCost);
            c.UnitCost = InventoryMath.R2(unitCost);
        }
        var created = new List<Part>();
        if (w.Kind == WarehouseKind.Fuel)
        {
            if (c.Type != ItemType.Fuel) throw new DomainException($"مستودع الوقود «{w.Name}» يستقبل أصناف الوقود فقط.");
            if (w.TankId is not { } tid) throw new DomainException($"مستودع الوقود «{w.Name}» غير مربوط بخزان.");
            await tanks.PostAsync(a, tid, TankMovementKind.Receipt, qty, reference: r.SourceNo, note: r.Note ?? r.Reason, ct: ct);
        }
        else if (c.Tracking == PartTracking.Individual)
        {
            if (qty != decimal.Truncate(qty)) throw new DomainException($"«{c.Name}» يُتابع فرديًا: الكمية عدد صحيح.");
            if (existingParts is { Count: > 0 })
            {
                if (existingParts.Count != qty) throw new DomainException($"اختر {InventoryMath.N(qty)} قطعة من «{c.Name}».");
                foreach (var pid in existingParts)
                {
                    var p = await custody.LockPartAsync(pid, ct);
                    p.WarehouseId = w.Id; p.Status = PartStatus.Stock; p.Bin = bin ?? p.Bin;
                    created.Add(p);
                }
            }
            else
            {
                var list = (serials ?? []).Select(s => s?.Trim().ToUpperInvariant().Replace(" ", "")).Where(s => !string.IsNullOrEmpty(s)).ToList();
                if (list.Count > 0 && list.Count != qty) throw new DomainException($"«{c.Name}» يُتابع بالرقم التسلسلي: أدخل {InventoryMath.N(qty)} رقمًا (أدخلت {list.Count}).");
                if (list.Distinct().Count() != list.Count) throw new DomainException("رقم تسلسلي مكرر في السند.");
                for (var i = 0; i < (int)qty; i++)
                {
                    var serial = i < list.Count ? list[i] : null;
                    var key = serial is null ? null : $"{(c.Brand ?? "").Trim().ToUpperInvariant()}|{serial}";
                    if (key is not null && await db.Parts.AnyAsync(p => p.SerialKey == key, ct)) throw new DomainException($"الرقم التسلسلي {serial} مسجّل من قبل لهذه الماركة.");
                    var p = new Part
                    {
                        CatalogId = c.Id, Status = PartStatus.Stock, WarehouseId = w.Id, Bin = bin, Serial = serial, SerialKey = key, Brand = c.Brand, Model = c.Model,
                        Supplier = r.Vendor, InvoiceNo = r.SourceNo, Cost = InventoryMath.R2(unitCost), BatchNo = r.Lot, Condition = "جديد",
                        PurchaseDate = Ksa.Day(DateTimeOffset.UtcNow), InternalNo = await custody.NextNoAsync("PART", "P-", 6),
                    };
                    db.Parts.Add(p);
                    created.Add(p);
                }
            }
        }
        else await custody.AddStockAsync(c.Id, w.Id, qty, bin, ct);
        if (created.Count > 0)
            foreach (var p in created) Log(a, c, 1, r, unitCost, m => { m.PartId = p.Id; m.ToWarehouseId = w.Id; m.StatusAfter = PartStatus.Stock.ToString(); });
        else Log(a, c, qty, r, unitCost, m => m.ToWarehouseId = w.Id);
        return created;
    }

    /// <summary>
    /// Stock out at the current average (base units): issue, adjustment loss, transfer shipment, purchase return. Never below zero.
    /// Serial items need the parts (in this warehouse, in stock); <paramref name="partStatus"/> is their status after (Installed on the vehicle,
    /// ReturnedToSupplier, Lost… or Stock for a transfer). Returns the unit cost used.
    /// </summary>
    public async Task<decimal> OutAsync(Actor a, PartCatalog c, Warehouse w, decimal qty, MoveRef r, IReadOnlyList<Guid>? partIds = null, PartStatus partStatus = PartStatus.Lost,
        Warehouse? toWarehouse = null, decimal? atCost = null, CancellationToken ct = default)
    {
        if (qty <= 0) throw new DomainException("الكمية يجب أن تكون أكبر من صفر.");
        if (c.Type == ItemType.Service) return 0;
        var cost = atCost ?? c.AvgCost;
        if (w.Kind == WarehouseKind.Fuel)
        {
            if (w.TankId is not { } tid) throw new DomainException($"مستودع الوقود «{w.Name}» غير مربوط بخزان.");
            var bal = await db.SiteTanks.Where(t => t.Id == tid).Select(t => t.Balance).FirstAsync(ct);
            InventoryMath.Take(bal, qty, c.Name, c.Unit);
            if (toWarehouse is { Kind: WarehouseKind.Fuel, TankId: { } toTank })
            {
                await tanks.PostAsync(a, tid, TankMovementKind.TransferOut, qty, otherTankId: toTank, reference: r.SourceNo, note: r.Note, ct: ct);
                await tanks.PostAsync(a, toTank, TankMovementKind.TransferIn, qty, otherTankId: tid, reference: r.SourceNo, note: r.Note, ct: ct);
            }
            else await tanks.PostAsync(a, tid, TankMovementKind.Issue, qty, reference: r.SourceNo, note: r.Note ?? r.Reason, ct: ct);
            Log(a, c, qty, r, cost, m => { m.FromWarehouseId = w.Id; m.ToWarehouseId = toWarehouse?.Id; });
            return cost;
        }
        if (c.Tracking == PartTracking.Individual)
        {
            var ids = partIds ?? [];
            if (ids.Count != qty) throw new DomainException($"«{c.Name}» يُتابع فرديًا: اختر {InventoryMath.N(qty)} قطعة بأرقامها.");
            foreach (var pid in ids)
            {
                var p = await custody.LockPartAsync(pid, ct);
                if (p.CatalogId != c.Id || p.Status != PartStatus.Stock || p.WarehouseId != w.Id) throw new DomainException($"القطعة {p.InternalNo} ليست بالمستودع «{w.Name}».");
                var before = p.Status;
                p.Status = partStatus; p.StatusReason = r.Reason ?? r.SourceNo;
                if (partStatus == PartStatus.Installed) { p.VehicleId = r.VehicleId; p.WarehouseId = null; p.InstalledAt = DateTimeOffset.UtcNow; p.InstallKm = r.Km; }
                else if (partStatus == PartStatus.Stock) p.WarehouseId = toWarehouse?.Id;
                else { p.WarehouseId = null; p.LastLocation = w.Name; }
                Log(a, c, 1, r, p.Cost ?? cost, m => { m.PartId = p.Id; m.FromWarehouseId = w.Id; m.ToWarehouseId = toWarehouse?.Id; m.StatusBefore = before.ToString(); m.StatusAfter = p.Status.ToString(); });
            }
            return cost;
        }
        await custody.TakeStockAsync(c, w.Id, qty, ct);
        Log(a, c, qty, r, cost, m => { m.FromWarehouseId = w.Id; m.ToWarehouseId = toWarehouse?.Id; });
        return cost;
    }

    /// <summary>A stock adjustment line (signed): a gain at <paramref name="gainCost"/> (or the average), a loss at the average.</summary>
    public async Task<decimal> AdjustAsync(Actor a, PartCatalog c, Warehouse w, decimal delta, decimal? gainCost, MoveRef r, CancellationToken ct = default)
    {
        if (delta == 0) return c.AvgCost;
        if (c.Tracking == PartTracking.Individual) throw new DomainException($"«{c.Name}» يُتابع فرديًا: تُسوّى قطعه من «العهد وقطع الغيار» (فقد، تلف، استلام).");
        if (delta > 0)
        {
            var cost = gainCost is > 0 ? gainCost.Value : c.AvgCost;
            await InAsync(a, c, w, delta, cost, r, moveAverage: true, ct: ct);
            return cost;
        }
        if (w.Kind == WarehouseKind.Fuel && w.TankId is { } tid)
        {
            var bal = await db.SiteTanks.Where(t => t.Id == tid).Select(t => t.Balance).FirstAsync(ct);
            InventoryMath.Take(bal, -delta, c.Name, c.Unit);
            await tanks.PostAsync(a, tid, TankMovementKind.Count, bal + delta, reference: r.SourceNo, note: r.Reason, ct: ct);
            Log(a, c, delta, r, c.AvgCost, m => m.ToWarehouseId = w.Id);
            return c.AvgCost;
        }
        await custody.TakeStockAsync(c, w.Id, -delta, ct);
        Log(a, c, delta, r, c.AvgCost, m => m.ToWarehouseId = w.Id);   // signed, on the warehouse (same convention as «تسوية مخزون» of custody)
        return c.AvgCost;
    }

    /// <summary>Writes the accounting event (once per key) and hands it to the accounting implementation.</summary>
    public async Task<InventoryEvent?> EventAsync(string key, string ev, string sourceType, Guid sourceId, string sourceNo, DateOnly date, List<InventoryPostingLine> lines, CancellationToken ct = default)
    {
        lines = lines.Where(l => l.Debit != 0 || l.Credit != 0).ToList();
        if (lines.Count == 0) return null;
        var dr = lines.Sum(l => l.Debit); var cr = lines.Sum(l => l.Credit);
        if (dr != cr) throw new InvalidOperationException($"unbalanced inventory event {key}: {dr} ≠ {cr}");
        if (db.InventoryEvents.Local.Any(e => e.Key == key) || await db.InventoryEvents.AnyAsync(e => e.Key == key, ct)) return null;
        var e = new InventoryEvent { Key = key, Event = ev, SourceType = sourceType, SourceId = sourceId, SourceNo = sourceNo, Date = date, Amount = dr, Lines = lines };
        db.InventoryEvents.Add(e);
        await accounting.PostAsync(e, ct);
        return e;
    }

    public void Audit(Actor a, string entity, Guid id, string action, string? detail = null) => audit.Write(a, entity, id, action, detail);
}
