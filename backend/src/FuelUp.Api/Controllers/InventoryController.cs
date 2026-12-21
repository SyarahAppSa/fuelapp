using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record CategoryInput([Required, StringLength(30, MinimumLength = 1)] string Code, [Required, StringLength(100, MinimumLength = 2)] string Name, Guid? ParentId, bool IsActive = true);
public record UnitInput([Required, StringLength(20, MinimumLength = 1)] string Unit, [Range(typeof(decimal), "0.0001", "1000000")] decimal Factor, [StringLength(40)] string? Barcode);
public record KitInput(Guid CatalogId, [Range(typeof(decimal), "0.0001", "100000")] decimal Qty);
public record ItemInput([Required, StringLength(40, MinimumLength = 1)] string Code, [Required, StringLength(150, MinimumLength = 2)] string Name, ItemType Type, PartTracking Tracking,
    Guid? CategoryId, [StringLength(60)] string? Category, [StringLength(60)] string? Brand, [StringLength(60)] string? Model, [StringLength(60)] string? MfrPartNo,
    [Required, StringLength(20, MinimumLength = 1)] string Unit, [StringLength(40)] string? Barcode, [Range(typeof(decimal), "0", "1000000")] decimal? MinQty,
    [Range(typeof(decimal), "0", "1000000")] decimal? ReorderQty, [MaxLength(10)] List<UnitInput>? Units, [MaxLength(30)] List<KitInput>? Components, [MaxLength(10)] List<Guid>? PreferredSupplierIds,
    [Range(typeof(decimal), "0", "100000")] decimal? WeightKg, [Range(0, 365)] int? LeadTimeDays, [StringLength(40)] string? FuelProduct, [StringLength(300)] string? Specs,
    [Range(typeof(decimal), "0", "10000000")] decimal? UnitCost, bool IsActive = true);
public record InvWarehouseInput([Required, StringLength(100, MinimumLength = 2)] string Name, [StringLength(20)] string? Code, WarehouseKind Kind, [StringLength(150)] string? Location,
    [StringLength(100)] string? Keeper, Guid? KeeperUserId, [StringLength(60)] string? Branch, Guid? SiteId, Guid? ContractId, Guid? TankId, [MaxLength(200)] List<string>? Bins, bool IsActive = true);
public record StockLineInput(Guid CatalogId, [Range(typeof(decimal), "-1000000", "1000000")] decimal Qty, [StringLength(20)] string? Unit, [MaxLength(500)] List<Guid>? PartIds,
    [StringLength(40)] string? LotNo, [Range(typeof(decimal), "0", "10000000")] decimal? UnitCost, [StringLength(300)] string? Note);
public record IssueInput2(Guid WarehouseId, IssueTarget Target, Guid? TargetId, [StringLength(150)] string? TargetName, Guid? WorkOrderId, [StringLength(100)] string? CostCenter,
    [StringLength(300)] string? Reason, [StringLength(100)] string? ReceivedBy, [Range(typeof(decimal), "0", "9999999")] decimal? Km, [MaxLength(100)] List<StockLineInput> Lines, Guid? ClientId);
public record TransferInput2(Guid FromWarehouseId, Guid ToWarehouseId, [MaxLength(200)] List<StockLineInput> Lines, [StringLength(500)] string? Note);
public record TransferReceiveLine(int LineNo, [Range(typeof(decimal), "0", "1000000")] decimal ReceivedQty, [StringLength(300)] string? Note);
public record TransferReceiveInput([MaxLength(200)] List<TransferReceiveLine>? Lines, [StringLength(500)] string? Note);
public record AdjustmentInput(Guid WarehouseId, [Required, StringLength(60, MinimumLength = 2)] string Reason, [StringLength(500)] string? Note, [MaxLength(200)] List<StockLineInput> Lines);
public record StocktakeInput(Guid WarehouseId, Guid? CategoryId, ItemType? Type, bool Blind, [StringLength(500)] string? Note);
public record CountEntry(Guid CatalogId, [Range(typeof(decimal), "0", "10000000")] decimal? CountedQty, [StringLength(300)] string? Note);
public record CountsInput([MaxLength(5000)] List<CountEntry> Lines);

/// <summary>
/// «المستودعات» (docs/PURCHASING.md): the item master (categories tree, units and conversions, item types, barcodes, kits, reorder levels,
/// preferred suppliers), warehouses and bins (fuel warehouses are site tanks), and the warehouse documents — issue, transfer in transit,
/// adjustment with approval, stocktake with freeze — with the stock card, valuation, slow-moving and reorder reports.
/// </summary>
[ApiController, Route("api/inventory"), Authorize]
public class InventoryController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, InventoryService inv, CustodyService custody) : ControllerBase
{
    private async Task<Actor> ReadAsync(params Section[] s) { await PurAccess.Module(db, Modules.Warehouses, Modules.Purchasing); var a = await actor.GetAsync(); PurAccess.View(a, s); return a; }
    private async Task<Actor> WhEditAsync() { await PurAccess.Module(db, Modules.Warehouses); var a = await actor.GetAsync(); PurAccess.Edit(a, Section.Warehouses); return a; }
    private static string? Clean(string? s) => PurText.Clean(s);

    private async Task<IActionResult> Tx(Func<Task<IActionResult>> work)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        var r = await work();
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return r;
    }

    // ── meta ───────────────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("meta")]
    public async Task<IActionResult> Meta()
    {
        var a = await ReadAsync(PurAccess.ItemReaders);
        var whs = await db.Warehouses.Where(w => w.IsActive).OrderBy(w => w.Kind).ThenBy(w => w.Name).Select(w => new { w.Id, w.Name, w.Code, w.Kind, w.FrozenNo, w.Bins, w.TankId }).ToListAsync();
        return Ok(new
        {
            types = Enum.GetValues<ItemType>().Select(t => new { value = t, label = PurchasingText.Type(t) }),
            targets = Enum.GetValues<IssueTarget>().Select(t => new { value = t, label = PurchasingText.Target(t) }),
            adjustReasons = PurchasingText.AdjustReasons, issueReasons = CustodyText.IssueReasons, categories = CustodyText.Categories, warehouses = whs,
            can = new
            {
                editItems = a.Can(Section.Warehouses, PermissionLevel.Edit) || a.Can(Section.Purchasing, PermissionLevel.Edit), keeper = a.Can(Section.Warehouses, PermissionLevel.Edit),
                approve = a.Can(Section.StockApprove, PermissionLevel.Edit), cost = PurAccess.SeesCost(a), export = a.Can(Section.Export, PermissionLevel.Edit),
            },
        });
    }

    // ── categories ─────────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("categories")]
    public async Task<IActionResult> Categories()
    {
        await ReadAsync(PurAccess.ItemReaders);
        var cats = await db.ItemCategories.OrderBy(c => c.Code).ToListAsync();
        var counts = await db.PartCatalog.Where(c => c.CategoryId != null).GroupBy(c => c.CategoryId!.Value).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        string Path(ItemCategory c) { var parts = new List<string>(); var cur = c; var guard = 0; while (cur is not null && guard++ < 10) { parts.Insert(0, cur.Name); cur = cur.ParentId is { } p ? cats.FirstOrDefault(x => x.Id == p) : null; } return string.Join(" › ", parts); }
        return Ok(cats.Select(c => new { c.Id, c.Code, c.Name, c.ParentId, c.IsActive, path = Path(c), items = counts.GetValueOrDefault(c.Id) }));
    }

    [HttpPost("categories")]
    public async Task<IActionResult> AddCategory(CategoryInput i)
    {
        await PurAccess.Module(db, Modules.Warehouses, Modules.Purchasing);
        var a = await actor.GetAsync(); PurAccess.EditItems(a);
        await CheckParentAsync(null, i.ParentId);
        if (await db.ItemCategories.AnyAsync(c => c.Code == i.Code.Trim())) throw new DomainException($"رمز الفئة {i.Code} مستخدم.");
        var c = new ItemCategory { Code = i.Code.Trim(), Name = i.Name.Trim(), ParentId = i.ParentId, IsActive = i.IsActive };
        db.ItemCategories.Add(c);
        audit.Write(a, "item-category", c.Id, "إضافة فئة أصناف", $"{c.Code} · {c.Name}");
        await db.SaveChangesAsync();
        return Ok(c);
    }

    [HttpPut("categories/{id:guid}")]
    public async Task<IActionResult> EditCategory(Guid id, CategoryInput i)
    {
        await PurAccess.Module(db, Modules.Warehouses, Modules.Purchasing);
        var a = await actor.GetAsync(); PurAccess.EditItems(a);
        var c = await db.ItemCategories.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفئة");
        await CheckParentAsync(id, i.ParentId);
        if (await db.ItemCategories.AnyAsync(x => x.Code == i.Code.Trim() && x.Id != id)) throw new DomainException($"رمز الفئة {i.Code} مستخدم.");
        (c.Code, c.Name, c.ParentId, c.IsActive) = (i.Code.Trim(), i.Name.Trim(), i.ParentId, i.IsActive);
        audit.Write(a, "item-category", c.Id, "تعديل فئة أصناف", $"{c.Code} · {c.Name}");
        await db.SaveChangesAsync();
        return Ok(c);
    }

    private async Task CheckParentAsync(Guid? self, Guid? parent)
    {
        if (parent is not { } p) return;
        var all = await db.ItemCategories.ToDictionaryAsync(x => x.Id, x => x.ParentId);
        if (!all.ContainsKey(p)) throw new NotFoundException("الفئة الأم");
        Guid? cur = p; var guard = 0;
        while (cur is { } x && guard++ < 50) { if (x == self) throw new DomainException("لا تكون الفئة أمًّا لنفسها أو لإحدى فئاتها الأم."); cur = all.GetValueOrDefault(x); }
    }

    // ── items ──────────────────────────────────────────────────────────────────────────────────────────────────────
    private async Task<Dictionary<Guid, decimal>> OnHandAllAsync()
    {
        var qty = await db.StockBalances.GroupBy(x => x.CatalogId).Select(g => new { g.Key, q = g.Sum(x => x.Qty) }).ToDictionaryAsync(x => x.Key, x => x.q);
        var parts = await db.Parts.Where(p => p.Status == PartStatus.Stock).GroupBy(p => p.CatalogId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => (decimal)x.n);
        foreach (var (k, v) in parts) qty[k] = qty.GetValueOrDefault(k) + v;
        var tankIds = await db.Warehouses.Where(w => w.Kind == WarehouseKind.Fuel && w.TankId != null).Select(w => w.TankId!.Value).ToListAsync();
        var fuel = tankIds.Count == 0 ? 0 : await db.SiteTanks.Where(t => tankIds.Contains(t.Id)).SumAsync(t => t.Balance);
        if (fuel != 0) foreach (var f in await db.PartCatalog.Where(c => c.Type == ItemType.Fuel).Select(c => c.Id).ToListAsync()) { qty[f] = qty.GetValueOrDefault(f) + fuel; break; }
        return qty;
    }

    private object ItemRow(PartCatalog c, decimal onHand, PurLookups L, bool cost, decimal openPo = 0) => new
    {
        c.Id, c.Code, c.Name, type = c.Type, typeLabel = PurchasingText.Type(c.Type), c.Tracking, c.CategoryId, category = c.CategoryId is { } cid ? L.Categories.GetValueOrDefault(cid, c.Category) : c.Category,
        c.Brand, c.Model, c.MfrPartNo, unit = c.Unit ?? "", c.Barcode, c.Units, components = c.Components.Select(k => new { k.CatalogId, k.Qty, code = L.Code(k.CatalogId), name = L.Item(k.CatalogId) }),
        isKit = c.IsKit, c.PreferredSupplierIds, preferredSuppliers = c.PreferredSupplierIds.Select(s => L.Sup(s)).Where(x => x != ""), c.MinQty, c.ReorderQty, c.WeightKg, c.LeadTimeDays, c.FuelProduct, c.Specs, c.IsActive,
        onHand, openPo, belowReorder = c.MinQty is { } m && c.Type != ItemType.Service && onHand <= m,
        avgCost = cost ? c.AvgCost : (decimal?)null, lastCost = cost ? c.UnitCost : null, value = cost ? InventoryMath.R2(onHand * c.AvgCost) : (decimal?)null,
    };

    [HttpGet("items")]
    public async Task<IActionResult> Items([FromQuery, StringLength(80)] string? q, [FromQuery] ItemType? type, [FromQuery] Guid? categoryId, [FromQuery] bool? reorder)
    {
        var a = await ReadAsync(PurAccess.ItemReaders);
        var L = await PurLookups.LoadAsync(db);
        var qy = db.PartCatalog.AsNoTracking().AsQueryable();
        if (type is { } t) qy = qy.Where(c => c.Type == t);
        if (categoryId is { } cat)
        {
            var all = await db.ItemCategories.Select(x => new { x.Id, x.ParentId }).ToListAsync();
            var set = new HashSet<Guid> { cat }; bool grew = true;
            while (grew) { grew = false; foreach (var x in all) if (x.ParentId is { } p && set.Contains(p) && set.Add(x.Id)) grew = true; }
            qy = qy.Where(c => c.CategoryId != null && set.Contains(c.CategoryId.Value));
        }
        if (Clean(q) is { } s) qy = qy.Where(c => c.Code.Contains(s) || c.Name.Contains(s) || (c.Barcode != null && c.Barcode == s) || (c.MfrPartNo != null && c.MfrPartNo.Contains(s)));
        var items = await qy.OrderBy(c => c.Code).Take(ExportMode.Cap(HttpContext, 2000)).ToListAsync();
        var onHand = await OnHandAllAsync();
        var open = await OpenPoQtyAsync();
        var cost = PurAccess.SeesCost(a);
        var rows = items.Select(c => (c, h: onHand.GetValueOrDefault(c.Id))).Where(x => reorder != true || (x.c.MinQty is { } m && x.c.Type != ItemType.Service && x.h <= m));
        return Ok(new { rows = rows.Select(x => ItemRow(x.c, x.h, L, cost, open.GetValueOrDefault(x.c.Id))), canEdit = a.Can(Section.Warehouses, PermissionLevel.Edit) || a.Can(Section.Purchasing, PermissionLevel.Edit), canSeeCost = cost });
    }

    /// <summary>Open purchase-order quantity per item (approved, not fully received), in base units.</summary>
    private async Task<Dictionary<Guid, decimal>> OpenPoQtyAsync()
    {
        var pos = await db.PurchaseOrders.Where(p => p.Status == PurchaseOrderStatus.Approved || p.Status == PurchaseOrderStatus.PartiallyReceived).Select(p => p.Lines).ToListAsync();
        return pos.SelectMany(l => l).Where(l => l.CatalogId != null).GroupBy(l => l.CatalogId!.Value)
            .ToDictionary(g => g.Key, g => g.Sum(l => Math.Max(0, l.Qty - l.ReceivedQty + l.ReturnedQty) * l.Factor));
    }

    /// <summary>A scanned barcode (item or one of its units) or a code opens the item, with the unit it stands for.</summary>
    [HttpGet("items/lookup")]
    public async Task<IActionResult> Lookup([FromQuery, Required, StringLength(60)] string code)
    {
        await ReadAsync(PurAccess.ItemReaders);
        var t = code.Trim();
        var c = await db.PartCatalog.FirstOrDefaultAsync(x => x.Barcode == t || x.Code == t);
        if (c is not null) return Ok(new { c.Id, c.Code, c.Name, unit = c.Unit ?? "", factor = 1m });
        var all = await db.PartCatalog.Where(x => x.Units.Count > 0).ToListAsync();
        foreach (var x in all) if (x.Units.FirstOrDefault(u => u.Barcode == t) is { } u) return Ok(new { x.Id, x.Code, x.Name, unit = u.Unit, factor = u.Factor });
        throw new NotFoundException("الصنف بهذا الرمز");
    }

    [HttpGet("items/{id:guid}")]
    public async Task<IActionResult> Item(Guid id)
    {
        var a = await ReadAsync(PurAccess.ItemReaders);
        var c = await inv.ItemAsync(id);
        var L = await PurLookups.LoadAsync(db);
        var cost = PurAccess.SeesCost(a);
        var balances = await db.StockBalances.Where(x => x.CatalogId == id).ToListAsync();
        var parts = await db.Parts.Where(p => p.CatalogId == id && p.Status == PartStatus.Stock && p.WarehouseId != null).GroupBy(p => p.WarehouseId!.Value).Select(g => new { g.Key, n = g.Count() }).ToListAsync();
        var rows = balances.Select(b => new { warehouseId = b.WarehouseId, warehouse = L.Wh(b.WarehouseId), qty = b.Qty, bin = b.Bin }).ToList();
        rows.AddRange(parts.Select(p => new { warehouseId = p.Key, warehouse = L.Wh(p.Key), qty = (decimal)p.n, bin = (string?)null }));
        if (c.Type == ItemType.Fuel)
            foreach (var w in L.Warehouses.Values.Where(w => w.Kind == WarehouseKind.Fuel && w.TankId != null))
                rows.Add(new { warehouseId = w.Id, warehouse = w.Name, qty = await db.SiteTanks.Where(t => t.Id == w.TankId).Select(t => t.Balance).FirstAsync(), bin = (string?)null });
        var onHand = rows.Sum(r => r.qty);
        var lastIssue = await db.PartMovements.Where(m => m.CatalogId == id && m.FromWarehouseId != null && m.ToWarehouseId == null).MaxAsync(m => (DateTimeOffset?)m.At);
        var lastReceipt = await db.PartMovements.Where(m => m.CatalogId == id && m.ToWarehouseId != null && m.FromWarehouseId == null && m.Qty > 0).MaxAsync(m => (DateTimeOffset?)m.At);
        var open = await OpenPoQtyAsync();
        var usedIn = (await db.PartCatalog.Where(x => x.Components.Count > 0).ToListAsync()).Where(x => x.Components.Any(k => k.CatalogId == id)).Select(x => new { x.Id, x.Code, x.Name });
        return Ok(new
        {
            item = ItemRow(c, onHand, L, cost, open.GetValueOrDefault(id)), balances = rows.OrderBy(r => r.warehouse), lastIssue, lastReceipt, usedIn,
            canEdit = a.Can(Section.Warehouses, PermissionLevel.Edit) || a.Can(Section.Purchasing, PermissionLevel.Edit),
        });
    }

    private async Task ApplyItemAsync(PartCatalog c, ItemInput i)
    {
        if (i.CategoryId is { } cid && !await db.ItemCategories.AnyAsync(x => x.Id == cid)) throw new NotFoundException("الفئة");
        var units = (i.Units ?? []).Select(u => new UnitConversion { Unit = u.Unit.Trim(), Factor = u.Factor, Barcode = Clean(u.Barcode) }).ToList();
        InventoryMath.ValidateUnits(i.Unit.Trim(), units);
        var comps = (i.Components ?? []).GroupBy(k => k.CatalogId).Select(g => new KitComponent { CatalogId = g.Key, Qty = g.Sum(x => x.Qty) }).ToList();
        if (comps.Count > 0)
        {
            if (i.Tracking != PartTracking.Quantity || i.Type is ItemType.Fuel or ItemType.Service) throw new DomainException("الصنف المجمّع صنف كمّي من قطع أو مستهلكات.");
            if (comps.Any(k => k.CatalogId == c.Id)) throw new DomainException("لا يكون الصنف مكوّنًا لنفسه.");
            var compIds = comps.Select(k => k.CatalogId).ToList();
            var found = await db.PartCatalog.Where(x => compIds.Contains(x.Id)).ToListAsync();
            if (found.Count != comps.Count) throw new NotFoundException("أحد مكوّنات الصنف المجمّع");
            if (found.Any(x => x.Components.Count > 0)) throw new DomainException("مكوّن الصنف المجمّع لا يكون صنفًا مجمّعًا.");
            if (found.Any(x => x.Tracking == PartTracking.Individual)) throw new DomainException("مكوّنات الصنف المجمّع أصناف كمّية (القطع الفردية تُصرف برقمها).");
        }
        var sup = (i.PreferredSupplierIds ?? []).Distinct().ToList();
        if (sup.Count > 0 && await db.Suppliers.CountAsync(s => sup.Contains(s.Id)) != sup.Count) throw new NotFoundException("المورد");
        if (i.Type == ItemType.Service && i.Tracking == PartTracking.Individual) throw new DomainException("الخدمة لا تُتابع فرديًا.");
        if (i.Type == ItemType.Fuel && i.Tracking == PartTracking.Individual) throw new DomainException("الوقود صنف كمّي.");
        var barcode = Clean(i.Barcode);
        if (barcode is not null && await db.PartCatalog.AnyAsync(x => x.Barcode == barcode && x.Id != c.Id)) throw new DomainException($"الباركود {barcode} مستخدم لصنف آخر.");
        var catName = i.CategoryId is { } k2 ? await db.ItemCategories.Where(x => x.Id == k2).Select(x => x.Name).FirstAsync() : null;
        c.Code = i.Code.Trim(); c.Name = i.Name.Trim(); c.Type = i.Type; c.Tracking = i.Tracking; c.CategoryId = i.CategoryId; c.Category = Clean(i.Category) ?? catName ?? (c.Category is { Length: > 0 } ? c.Category : "أخرى");
        c.Brand = Clean(i.Brand); c.Model = Clean(i.Model); c.MfrPartNo = Clean(i.MfrPartNo); c.Unit = i.Unit.Trim(); c.Barcode = barcode; c.MinQty = i.MinQty; c.ReorderQty = i.ReorderQty;
        c.Units = units; c.Components = comps; c.PreferredSupplierIds = sup; c.WeightKg = i.WeightKg; c.LeadTimeDays = i.LeadTimeDays; c.FuelProduct = Clean(i.FuelProduct); c.Specs = Clean(i.Specs);
        c.IsActive = i.IsActive;
        if (i.UnitCost is { } uc) { c.UnitCost = uc; if (c.AvgCost == 0) c.AvgCost = uc; }
    }

    [HttpPost("items")]
    public async Task<IActionResult> AddItem(ItemInput i)
    {
        await PurAccess.Module(db, Modules.Warehouses, Modules.Purchasing);
        var a = await actor.GetAsync(); PurAccess.EditItems(a);
        if (await db.PartCatalog.AnyAsync(x => x.Code == i.Code.Trim())) throw new DomainException($"رمز الصنف {i.Code} مستخدم.");
        var c = new PartCatalog();
        await ApplyItemAsync(c, i);
        db.PartCatalog.Add(c);
        audit.Write(a, "catalog", c.Id, "إضافة صنف", $"{c.Code} · {c.Name} · {PurchasingText.Type(c.Type)}");
        await db.SaveChangesAsync();
        return Ok(new { c.Id, c.Code });
    }

    [HttpPut("items/{id:guid}")]
    public async Task<IActionResult> EditItem(Guid id, ItemInput i)
    {
        await PurAccess.Module(db, Modules.Warehouses, Modules.Purchasing);
        var a = await actor.GetAsync(); PurAccess.EditItems(a);
        var c = await inv.ItemAsync(id);
        if (await db.PartCatalog.AnyAsync(x => x.Code == i.Code.Trim() && x.Id != id)) throw new DomainException($"رمز الصنف {i.Code} مستخدم.");
        var moved = await db.PartMovements.AnyAsync(m => m.CatalogId == id) || await db.StockBalances.AnyAsync(b => b.CatalogId == id && b.Qty != 0);
        if (moved && (i.Tracking != c.Tracking || !string.Equals(i.Unit.Trim(), c.Unit ?? "", StringComparison.OrdinalIgnoreCase) || i.Type == ItemType.Service && c.Type != ItemType.Service))
            throw new DomainException("للصنف حركات: لا تتغير طريقة متابعته ولا وحدته الأساسية ولا يصبح خدمة (أنشئ صنفًا جديدًا).");
        var before = $"{c.Code} · {c.Name} · {c.Unit} · حد {c.MinQty}";
        await ApplyItemAsync(c, i);
        audit.Write(a, "catalog", c.Id, "تعديل صنف", $"{c.Code} · {c.Name}", before, $"{c.Code} · {c.Name} · {c.Unit} · حد {c.MinQty}");
        await db.SaveChangesAsync();
        return Ok(new { c.Id, c.Code });
    }

    /// <summary>«بطاقة الصنف»: every movement of an item in a warehouse (or all) with the running balance and value; fuel warehouses read the tank ledger.</summary>
    [HttpGet("items/{id:guid}/card")]
    public async Task<IActionResult> Card(Guid id, [FromQuery] Guid? warehouseId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var a = await ReadAsync(PurAccess.StockReaders);
        var c = await inv.ItemAsync(id);
        var L = await PurLookups.LoadAsync(db);
        var cost = PurAccess.SeesCost(a);
        var (f, t) = KsaPeriod.Bounds(from, to);
        var w = warehouseId is { } wid ? await inv.WarehouseAsync(wid, moving: false) : null;
        if (w is { Kind: WarehouseKind.Fuel, TankId: { } tank })
        {
            var tm = await db.TankMovements.Where(m => m.TankId == tank).OrderBy(m => m.Seq).ToListAsync();
            var open0 = tm.Where(m => f != null && m.At < f).Select(m => m.BalanceAfter).LastOrDefault();
            var rowsT = tm.Where(m => (f == null || m.At >= f) && (t == null || m.At < t)).Select(m => new
            {
                at = m.At, type = m.Kind.ToString(), label = TankMath.Label(m.Kind), doc = m.Ref, sourceType = m.TripId != null ? "trip" : null, sourceId = m.TripId,
                @in = m.Qty > 0 ? m.Qty : 0, @out = m.Qty < 0 ? -m.Qty : 0, balance = m.BalanceAfter, unitCost = cost ? c.AvgCost : (decimal?)null, value = cost ? InventoryMath.R2(m.Qty * c.AvgCost) : (decimal?)null,
                from = (string?)null, to = m.Equipment, by = L.User(m.ByUserId), note = m.Note,
            }).ToList();
            return Ok(new { item = new { c.Id, c.Code, c.Name, unit = c.Unit }, warehouse = w.Name, opening = open0, rows = rowsT, closing = rowsT.LastOrDefault()?.balance ?? open0, current = await inv.QtyAsync(c, w) });
        }
        var q = db.PartMovements.Where(m => m.CatalogId == id && (m.FromWarehouseId != null || m.ToWarehouseId != null));
        if (w is not null) q = q.Where(m => m.FromWarehouseId == w.Id || m.ToWarehouseId == w.Id);
        var moves = await q.OrderBy(m => m.At).ThenBy(m => m.Id).ToListAsync();
        decimal Delta(PartMovement m) => w is not null
            ? (m.ToWarehouseId == w.Id ? m.Qty : 0) - (m.FromWarehouseId == w.Id ? m.Qty : 0)
            : (m.ToWarehouseId != null ? m.Qty : 0) - (m.FromWarehouseId != null ? m.Qty : 0);
        var opening = moves.Where(m => f != null && m.At < f).Sum(Delta);
        var bal = opening;
        var rows = new List<object>();
        foreach (var m in moves.Where(m => (f == null || m.At >= f) && (t == null || m.At < t)))
        {
            var d = Delta(m); bal += d;
            if (d == 0) continue;
            rows.Add(new
            {
                at = m.At, type = m.Type, label = CustodyText.Move(m.Type), doc = m.SourceNo ?? m.DocRef, sourceType = m.SourceType, sourceId = m.SourceId,
                @in = d > 0 ? d : 0, @out = d < 0 ? -d : 0, balance = bal, unitCost = cost ? m.UnitCost : null, value = cost ? InventoryMath.R2(d * (m.UnitCost ?? 0)) : (decimal?)null,
                from = L.Wh(m.FromWarehouseId), to = m.VehicleId is { } v ? L.Plate(v) : L.Wh(m.ToWarehouseId), by = L.User(m.ByUserId), note = m.Reason ?? m.Note, lot = m.BatchNo,
            });
        }
        var current = w is not null ? await inv.QtyAsync(c, w) : await inv.OnHandAsync(c);
        return Ok(new { item = new { c.Id, c.Code, c.Name, unit = c.Unit, avgCost = cost ? c.AvgCost : (decimal?)null }, warehouse = w?.Name, opening, rows, closing = bal, current });
    }

    // ── warehouses ─────────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("warehouses")]
    public async Task<IActionResult> Warehouses()
    {
        var a = await ReadAsync(PurAccess.ItemReaders);
        var L = await PurLookups.LoadAsync(db);
        var cost = PurAccess.SeesCost(a);
        var bal = await db.StockBalances.Where(b => b.Qty != 0).ToListAsync();
        var parts = await db.Parts.Where(p => p.Status == PartStatus.Stock && p.WarehouseId != null).GroupBy(p => new { p.WarehouseId, p.CatalogId }).Select(g => new { g.Key.WarehouseId, g.Key.CatalogId, n = g.Count() }).ToListAsync();
        var tanks = await db.SiteTanks.ToDictionaryAsync(t => t.Id);
        var sites = await db.Customers.ToDictionaryAsync(x => x.Id, x => x.Name);
        var fuelItem = L.Items.Values.FirstOrDefault(c => c.Type == ItemType.Fuel);
        return Ok(L.Warehouses.Values.OrderBy(w => w.Kind).ThenBy(w => w.Name).Select(w =>
        {
            var lines = bal.Where(b => b.WarehouseId == w.Id).Select(b => (b.CatalogId, q: b.Qty)).Concat(parts.Where(p => p.WarehouseId == w.Id).Select(p => (p.CatalogId, q: (decimal)p.n))).ToList();
            var tank = w.TankId is { } tid ? tanks.GetValueOrDefault(tid) : null;
            var value = lines.Sum(l => l.q * (L.Items.GetValueOrDefault(l.CatalogId)?.AvgCost ?? 0)) + (tank is not null ? tank.Balance * (fuelItem?.AvgCost ?? 0) : 0);
            return new
            {
                w.Id, w.Name, w.Code, w.Kind, w.Location, w.Keeper, w.KeeperUserId, keeperUser = L.User(w.KeeperUserId), w.Branch, w.SiteId, site = w.SiteId is { } s ? sites.GetValueOrDefault(s) : null,
                w.ContractId, contract = L.Contract(w.ContractId), w.TankId, tank = tank is null ? null : new { tank.Id, tank.Name, tank.Balance, tank.Capacity, tank.Product },
                w.Bins, w.IsActive, w.FrozenBy, w.FrozenNo, items = lines.Count(l => l.q != 0) + (tank is not null ? 1 : 0), qty = lines.Sum(l => l.q) + (tank?.Balance ?? 0),
                value = cost ? InventoryMath.R2(value) : (decimal?)null,
            };
        }));
    }

    private async Task ApplyWarehouseAsync(Warehouse w, InvWarehouseInput i)
    {
        if (i.Kind == WarehouseKind.Transit) throw new DomainException("مستودع «بضاعة في الطريق» ينشئه النظام.");
        if (i.Kind == WarehouseKind.Fuel)
        {
            if (i.TankId is not { } tid) throw new DomainException("مستودع الوقود يُربط بخزان.");
            if (!await db.SiteTanks.AnyAsync(t => t.Id == tid)) throw new NotFoundException("الخزان");
            if (await db.Warehouses.AnyAsync(x => x.TankId == tid && x.Id != w.Id)) throw new DomainException("هذا الخزان مربوط بمستودع آخر.");
        }
        else if (i.TankId is not null) throw new DomainException("الخزان يُربط بمستودع وقود فقط.");
        await Refs.EnsureAsync<Customer>(db, i.SiteId, "الموقع");
        await Refs.EnsureAsync<Contract>(db, i.ContractId, "المشروع");
        if (i.KeeperUserId is { } ku && !await db.Users.AnyAsync(u => u.Id == ku)) throw new NotFoundException("أمين المستودع");
        var code = Clean(i.Code)?.ToUpperInvariant();
        if (code is not null && await db.Warehouses.AnyAsync(x => x.Code == code && x.Id != w.Id)) throw new DomainException($"رمز المستودع {code} مستخدم.");
        (w.Name, w.Code, w.Kind, w.Location, w.Keeper, w.KeeperUserId, w.Branch, w.SiteId, w.ContractId, w.TankId, w.IsActive) =
            (i.Name.Trim(), code, i.Kind, Clean(i.Location), Clean(i.Keeper), i.KeeperUserId, Clean(i.Branch), i.SiteId, i.ContractId, i.Kind == WarehouseKind.Fuel ? i.TankId : null, i.IsActive);
        w.Bins = (i.Bins ?? []).Select(b => b.Trim()).Where(b => b.Length > 0 && b.Length <= 40).Distinct().ToList();
    }

    [HttpPost("warehouses")]
    public async Task<IActionResult> AddWarehouse(InvWarehouseInput i)
    {
        var a = await WhEditAsync();
        var w = new Warehouse();
        await ApplyWarehouseAsync(w, i);
        db.Warehouses.Add(w);
        audit.Write(a, "warehouse", w.Id, "إضافة مستودع", $"{w.Name} · {w.Kind}");
        await db.SaveChangesAsync();
        return Ok(new { w.Id, w.Name });
    }

    [HttpPut("warehouses/{id:guid}")]
    public async Task<IActionResult> EditWarehouse(Guid id, InvWarehouseInput i)
    {
        var a = await WhEditAsync();
        var w = await inv.WarehouseAsync(id, moving: false);
        if (w.Kind == WarehouseKind.Transit) throw new DomainException("مستودع «بضاعة في الطريق» ينشئه النظام ولا يُعدَّل.");
        if (w.Kind != i.Kind && (await db.StockBalances.AnyAsync(b => b.WarehouseId == id && b.Qty != 0) || await db.Parts.AnyAsync(p => p.WarehouseId == id)))
            throw new DomainException("في المستودع رصيد: لا يتغير نوعه.");
        await ApplyWarehouseAsync(w, i);
        audit.Write(a, "warehouse", w.Id, "تعديل مستودع", $"{w.Name} · {w.Kind}");
        await db.SaveChangesAsync();
        return Ok(new { w.Id, w.Name });
    }

    /// <summary>«الأرصدة»: item × warehouse balances (with bins), quantity items, serial items in stock and fuel warehouses.</summary>
    [HttpGet("stock")]
    public async Task<IActionResult> Stock([FromQuery] Guid? warehouseId, [FromQuery, StringLength(80)] string? q, [FromQuery] ItemType? type)
    {
        var a = await ReadAsync(PurAccess.StockReaders);
        var L = await PurLookups.LoadAsync(db);
        var cost = PurAccess.SeesCost(a);
        var bal = await db.StockBalances.Where(b => warehouseId == null || b.WarehouseId == warehouseId).ToListAsync();
        var parts = await db.Parts.Where(p => p.Status == PartStatus.Stock && p.WarehouseId != null && (warehouseId == null || p.WarehouseId == warehouseId))
            .GroupBy(p => new { p.WarehouseId, p.CatalogId }).Select(g => new { g.Key.WarehouseId, g.Key.CatalogId, n = g.Count() }).ToListAsync();
        var rows = bal.Select(b => (b.CatalogId, b.WarehouseId, b.Qty, b.Bin)).Concat(parts.Select(p => (p.CatalogId, WarehouseId: p.WarehouseId!.Value, Qty: (decimal)p.n, Bin: (string?)null))).ToList();
        var fuel = L.Items.Values.FirstOrDefault(c => c.Type == ItemType.Fuel);
        if (fuel is not null)
            foreach (var w in L.Warehouses.Values.Where(w => w.Kind == WarehouseKind.Fuel && w.TankId != null && (warehouseId == null || w.Id == warehouseId)))
                rows.Add((fuel.Id, w.Id, await db.SiteTanks.Where(t => t.Id == w.TankId).Select(t => t.Balance).FirstAsync(), null));
        var s = Clean(q);
        var list = rows.Where(r => L.Items.ContainsKey(r.CatalogId)).Select(r => (r, c: L.Items[r.CatalogId]))
            .Where(x => (type == null || x.c.Type == type) && (s == null || x.c.Code.Contains(s) || x.c.Name.Contains(s) || x.c.Barcode == s))
            .OrderBy(x => x.c.Code).ThenBy(x => L.Wh(x.r.WarehouseId)).ToList();
        var totals = list.GroupBy(x => x.c.Id).ToDictionary(g => g.Key, g => g.Sum(x => x.r.Qty));
        return Ok(new
        {
            rows = list.Select(x => new
            {
                catalogId = x.c.Id, x.c.Code, x.c.Name, type = x.c.Type, typeLabel = PurchasingText.Type(x.c.Type), unit = x.c.Unit ?? "", x.c.Tracking, warehouseId = x.r.WarehouseId, warehouse = L.Wh(x.r.WarehouseId),
                bin = x.r.Bin, qty = x.r.Qty, total = totals[x.c.Id], min = x.c.MinQty, belowReorder = x.c.MinQty is { } m && totals[x.c.Id] <= m,
                avgCost = cost ? x.c.AvgCost : (decimal?)null, value = cost ? InventoryMath.R2(x.r.Qty * x.c.AvgCost) : (decimal?)null,
            }),
            value = cost ? InventoryMath.R2(list.Sum(x => x.r.Qty * x.c.AvgCost)) : (decimal?)null,
        });
    }

    // ── line resolution ────────────────────────────────────────────────────────────────────────────────────────────
    private async Task<(PartCatalog Item, decimal BaseQty, StockLine Line)> LineAsync(StockLineInput l, int no, bool signed = false)
    {
        var c = await inv.ItemAsync(l.CatalogId);
        if (c.Type == ItemType.Service) throw new DomainException($"«{c.Name}» خدمة لا مخزون لها.");
        if (!signed && l.Qty <= 0) throw new DomainException($"كمية «{c.Name}» يجب أن تكون أكبر من صفر.");
        if (l.Qty == 0) throw new DomainException($"كمية «{c.Name}» صفر.");
        var unit = Clean(l.Unit) ?? c.Unit ?? "";
        var factor = InventoryMath.Factor(c.Unit ?? "", c.Units, unit);
        var baseQty = l.Qty * factor;
        if (c.Tracking == PartTracking.Individual && baseQty != decimal.Truncate(baseQty)) throw new DomainException($"«{c.Name}» يُتابع فرديًا: الكمية عدد صحيح.");
        return (c, baseQty, new StockLine { LineNo = no, CatalogId = c.Id, Code = c.Code, Name = c.Name, Unit = unit, Factor = factor, Qty = l.Qty, PartIds = l.PartIds ?? [], LotNo = Clean(l.LotNo), Note = Clean(l.Note), UnitCost = l.UnitCost ?? 0 });
    }

    // ── issues ─────────────────────────────────────────────────────────────────────────────────────────────────────
    private object IssueRow(StockIssue x, PurLookups L, bool cost) => new
    {
        x.Id, x.No, x.WarehouseId, warehouse = L.Wh(x.WarehouseId), x.Target, targetLabel = PurchasingText.Target(x.Target), x.TargetId, x.TargetName, x.VehicleId, plate = L.Plate(x.VehicleId),
        x.WorkOrderId, x.ContractId, contract = L.Contract(x.ContractId), x.CostCenter, x.Reason, x.ReceivedBy, x.Km, x.At, by = L.User(x.ByUserId), x.Status, statusLabel = PurchasingText.Doc(x.Status),
        lines = x.Lines.Select(l => new { l.LineNo, l.CatalogId, l.Code, l.Name, l.Unit, l.Qty, l.LotNo, l.PartIds, l.Note, l.KitId, unitCost = cost ? l.UnitCost : (decimal?)null, value = cost ? l.Value : (decimal?)null }),
        items = x.Lines.Count, value = cost ? x.Value : (decimal?)null,
    };

    [HttpGet("issues")]
    public async Task<IActionResult> Issues([FromQuery] Guid? warehouseId, [FromQuery] IssueTarget? target, [FromQuery] Guid? vehicleId, [FromQuery] Guid? workOrderId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var a = await ReadAsync(Section.Warehouses, Section.StockApprove, Section.Maintenance, Section.Costs);
        var L = await PurLookups.LoadAsync(db);
        var (f, t) = KsaPeriod.Bounds(from, to);
        var q = db.StockIssues.AsQueryable();
        if (warehouseId is { } w) q = q.Where(x => x.WarehouseId == w);
        if (target is { } tg) q = q.Where(x => x.Target == tg);
        if (vehicleId is { } v) q = q.Where(x => x.VehicleId == v);
        if (workOrderId is { } wo) q = q.Where(x => x.WorkOrderId == wo);
        if (f is { } ff) q = q.Where(x => x.At >= ff);
        if (t is { } tt) q = q.Where(x => x.At < tt);
        var list = await q.OrderByDescending(x => x.At).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(list.Select(x => IssueRow(x, L, PurAccess.SeesCost(a))));
    }

    [HttpGet("issues/{id:guid}")]
    public async Task<IActionResult> Issue(Guid id)
    {
        var a = await ReadAsync(Section.Warehouses, Section.StockApprove, Section.Maintenance, Section.Costs);
        var x = await db.StockIssues.FirstOrDefaultAsync(i => i.Id == id) ?? throw new NotFoundException("إذن الصرف");
        var L = await PurLookups.LoadAsync(db);
        var events = await db.InventoryEvents.Where(e => e.SourceId == id).ToListAsync();
        return Ok(new { issue = IssueRow(x, L, PurAccess.SeesCost(a)), events = PurAccess.SeesCost(a) ? events : [] });
    }

    /// <summary>
    /// «إذن صرف»: posted at once. A vehicle (or its work order) needs an open work order or an approved reason, like custody issues; a kit issues
    /// its components; serial parts are installed on the vehicle; every line leaves at the weighted average and one accounting event
    /// (expense by vehicle / project / cost center Dr, inventory Cr) is written. Re-sending the same ClientId returns the first issue.
    /// </summary>
    [HttpPost("issues")]
    public async Task<IActionResult> CreateIssue(IssueInput2 i)
    {
        var a = await WhEditAsync();
        if (i.ClientId is { } cid && await db.StockIssues.FirstOrDefaultAsync(x => x.ClientId == cid) is { } dup)
            return Ok(IssueRow(dup, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
        if (i.Lines.Count == 0) throw new DomainException("أضف صنفًا واحدًا على الأقل.");
        var w = await inv.WarehouseAsync(i.WarehouseId);
        if (w.Kind == WarehouseKind.Transit) throw new DomainException("لا يُصرف من «بضاعة في الطريق»: استلم التحويل أولًا.");
        var x = new StockIssue { WarehouseId = w.Id, Target = i.Target, TargetId = i.TargetId, CostCenter = Clean(i.CostCenter), Reason = Clean(i.Reason), ReceivedBy = Clean(i.ReceivedBy), Km = i.Km, ByUserId = a.UserId, ClientId = i.ClientId, Status = StockDocStatus.Posted };
        switch (i.Target)
        {
            case IssueTarget.Vehicle:
            {
                var v = await custody.VehicleAsync(i.TargetId ?? Guid.Empty);
                var wo = await custody.RequireWorkOrderOrReasonAsync(i.WorkOrderId, i.Reason, v.Id);
                (x.VehicleId, x.WorkOrderId, x.TargetName) = (v.Id, wo?.Id, v.Plate);
                break;
            }
            case IssueTarget.WorkOrder:
            {
                var wo = await db.WorkOrders.FirstOrDefaultAsync(o => o.Id == (i.WorkOrderId ?? i.TargetId)) ?? throw new NotFoundException("أمر الصيانة");
                if (wo.Closed) throw new DomainException($"أمر الصيانة {wo.No} مغلق.");
                (x.WorkOrderId, x.VehicleId, x.TargetId, x.TargetName) = (wo.Id, wo.VehicleId, wo.Id, wo.No);
                break;
            }
            case IssueTarget.Equipment:
            {
                var e = await db.EquipmentRegister.FirstOrDefaultAsync(q => q.Id == i.TargetId) ?? throw new NotFoundException("المعدة");
                x.TargetName = e.Name;
                break;
            }
            case IssueTarget.Project:
            {
                var c = await db.Contracts.FirstOrDefaultAsync(q => q.Id == i.TargetId) ?? throw new NotFoundException("المشروع");
                (x.ContractId, x.TargetName) = (c.Id, $"{c.No} — {c.Title}");
                break;
            }
            default:
                x.TargetName = Clean(i.TargetName) ?? Clean(i.CostCenter) ?? throw new DomainException("اكتب مركز التكلفة أو الإدارة المستلمة.");
                if (i.Target == IssueTarget.CostCenter) x.CostCenter ??= x.TargetName;
                break;
        }
        if (x.Target is not (IssueTarget.Vehicle or IssueTarget.WorkOrder) && x.Reason is null) throw new DomainException("اكتب سبب الصرف أو الغرض منه.");
        return await Tx(async () =>
        {
            x.No = await DocNumbers.NextAsync(db, "ISS");
            var r = new MoveRef("stock-issue", "issue", x.Id, x.No)
            {
                VehicleId = x.VehicleId, WorkOrderId = x.WorkOrderId, ContractId = x.ContractId, CostCenter = x.CostCenter ?? (x.Target == IssueTarget.Department ? x.TargetName : null),
                EquipmentId = x.Target == IssueTarget.Equipment ? x.TargetId : null, Reason = x.Reason ?? $"صرف إلى {x.TargetName}", Km = x.Km, Note = x.ReceivedBy is null ? null : $"المستلم: {x.ReceivedBy}",
            };
            var no = 0;
            foreach (var l in i.Lines)
            {
                var (c, baseQty, line) = await LineAsync(l, ++no);
                foreach (var (compId, compQty, kitId) in InventoryMath.Explode(c.Id, baseQty, c.Components))
                {
                    var ci = kitId is null ? c : await inv.ItemAsync(compId);
                    var sl = kitId is null ? line : new StockLine { LineNo = no, CatalogId = ci.Id, Code = ci.Code, Name = ci.Name, Unit = ci.Unit ?? "", Factor = 1, Qty = compQty, KitId = kitId, Note = $"من الصنف المجمّع {c.Code}" };
                    var serial = ci.Tracking == PartTracking.Individual;
                    if (serial && x.VehicleId is null) throw new DomainException($"«{ci.Name}» يُتابع فرديًا: يُصرف على مركبة (يُركَّب عليها)، أو من «العهد وقطع الغيار» لشخص.");
                    var mr = serial ? r with { Type = "install" } : r;
                    var cost = await inv.OutAsync(a, ci, w, kitId is null ? baseQty : compQty, mr, sl.PartIds, PartStatus.Installed);
                    sl.UnitCost = cost; sl.Value = InventoryMath.R2((kitId is null ? baseQty : compQty) * cost);
                    x.Lines.Add(sl);
                }
            }
            x.Value = x.Lines.Sum(l => l.Value);
            db.StockIssues.Add(x);
            var dims = new InventoryPostingLine { Role = InvEvents.Expense, Debit = x.Value, VehicleId = x.VehicleId, ContractId = x.ContractId, CostCenter = r.CostCenter, Memo = $"صرف {x.No} إلى {x.TargetName}" };
            await inv.EventAsync($"issue:{x.Id}", InvEvents.Issue, "issue", x.Id, x.No, PurText.Today,
                [dims, .. x.Lines.GroupBy(l => l.CatalogId).Select(g => new InventoryPostingLine { Role = InvEvents.Inventory, Credit = g.Sum(l => l.Value), CatalogId = g.Key, WarehouseId = w.Id })]);
            audit.Write(a, "issue", x.Id, "إذن صرف", $"{x.No} · {w.Name} → {PurchasingText.Target(x.Target)} {x.TargetName} · {x.Lines.Count} بند");
            await db.SaveChangesAsync();
            return Ok(IssueRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
        });
    }

    // ── transfers ──────────────────────────────────────────────────────────────────────────────────────────────────
    private static object TransferRow(StockTransfer x, PurLookups L, bool cost) => new
    {
        x.Id, x.No, x.FromWarehouseId, from = L.Wh(x.FromWarehouseId), x.ToWarehouseId, to = L.Wh(x.ToWarehouseId), x.Status, statusLabel = PurchasingText.Transfer(x.Status), x.Note,
        x.CreatedAt, createdBy = L.User(x.CreatedBy), x.ShippedAt, shippedBy = L.User(x.ShippedBy), x.ReceivedAt, receivedBy = L.User(x.ReceivedBy), x.ShortageAdjustmentId,
        lines = x.Lines.Select(l => new { l.LineNo, l.CatalogId, l.Code, l.Name, l.Unit, l.Qty, l.ReceivedQty, shortage = x.Status == TransferStatus.Received ? l.Qty - l.ReceivedQty : 0, l.PartIds, l.LotNo, l.Note, unitCost = cost ? l.UnitCost : (decimal?)null, value = cost ? l.Value : (decimal?)null }),
        items = x.Lines.Count, value = cost ? x.Lines.Sum(l => l.Value) : (decimal?)null,
    };

    [HttpGet("transfers")]
    public async Task<IActionResult> Transfers([FromQuery] TransferStatus? status, [FromQuery] Guid? warehouseId)
    {
        var a = await ReadAsync(Section.Warehouses, Section.StockApprove);
        var L = await PurLookups.LoadAsync(db);
        var q = db.StockTransfers.AsQueryable();
        if (status is { } s) q = q.Where(x => x.Status == s);
        if (warehouseId is { } w) q = q.Where(x => x.FromWarehouseId == w || x.ToWarehouseId == w);
        var list = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(list.Select(x => TransferRow(x, L, PurAccess.SeesCost(a))));
    }

    [HttpGet("transfers/{id:guid}")]
    public async Task<IActionResult> Transfer(Guid id)
    {
        var a = await ReadAsync(Section.Warehouses, Section.StockApprove);
        var x = await db.StockTransfers.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("التحويل");
        return Ok(TransferRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
    }

    [HttpPost("transfers")]
    public async Task<IActionResult> CreateTransfer(TransferInput2 i)
    {
        var a = await WhEditAsync();
        var f = await inv.WarehouseAsync(i.FromWarehouseId); var t = await inv.WarehouseAsync(i.ToWarehouseId);
        if (f.Id == t.Id) throw new DomainException("المستودعان متطابقان.");
        if (f.Kind == WarehouseKind.Transit || t.Kind == WarehouseKind.Transit) throw new DomainException("«بضاعة في الطريق» لا يُختار في التحويل.");
        if ((f.Kind == WarehouseKind.Fuel) != (t.Kind == WarehouseKind.Fuel)) throw new DomainException("الوقود يُحوَّل بين مستودعات الوقود (الخزانات) فقط.");
        if (i.Lines.Count == 0) throw new DomainException("أضف صنفًا واحدًا على الأقل.");
        var x = new StockTransfer { FromWarehouseId = f.Id, ToWarehouseId = t.Id, Note = Clean(i.Note), CreatedBy = a.UserId, Status = TransferStatus.Draft };
        var no = 0;
        foreach (var l in i.Lines)
        {
            var (c, baseQty, line) = await LineAsync(l, ++no);
            if (c.IsKit) throw new DomainException($"«{c.Name}» صنف مجمّع: حوّل مكوّناته.");
            line.Qty = baseQty; line.Unit = c.Unit ?? ""; line.Factor = 1;
            x.Lines.Add(line);
        }
        x.No = await DocNumbers.NextAsync(db, "TRF");
        db.StockTransfers.Add(x);
        audit.Write(a, "transfer", x.Id, "تحويل مخزني (مسودة)", $"{x.No} · {f.Name} → {t.Name}");
        await db.SaveChangesAsync();
        return Ok(TransferRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
    }

    /// <summary>Ship: stock leaves the source into «بضاعة في الطريق» (fuel goes tank to tank at once and the transfer is received).</summary>
    [HttpPost("transfers/{id:guid}/ship")]
    public async Task<IActionResult> Ship(Guid id)
    {
        var a = await WhEditAsync();
        return await Tx(async () =>
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM stock_transfers WHERE id = {id} FOR UPDATE");
            var x = await db.StockTransfers.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("التحويل");
            await db.Entry(x).ReloadAsync();
            if (x.Status != TransferStatus.Draft) throw new DomainException($"التحويل {x.No} «{PurchasingText.Transfer(x.Status)}».");
            var f = await inv.WarehouseAsync(x.FromWarehouseId); var dest = await inv.WarehouseAsync(x.ToWarehouseId);
            var fuel = f.Kind == WarehouseKind.Fuel;
            var transit = fuel ? dest : await inv.TransitAsync();
            var r = new MoveRef("transfer-out", "transfer", x.Id, x.No) { Reason = $"تحويل إلى {dest.Name}" };
            foreach (var l in x.Lines)
            {
                var c = await inv.ItemAsync(l.CatalogId);
                var cost = await inv.OutAsync(a, c, f, l.Qty, r, l.PartIds, PartStatus.Stock, transit);
                if (!fuel)
                {
                    if (c.Tracking == PartTracking.Quantity) await custody.AddStockAsync(c.Id, transit.Id, l.Qty, null);
                    // serial parts: OutAsync already put them in the transit warehouse (status Stock)
                }
                l.UnitCost = cost; l.Value = InventoryMath.R2(l.Qty * cost);
                if (fuel) l.ReceivedQty = l.Qty;
            }
            db.Entry(x).Property(p => p.Lines).IsModified = true;
            (x.Status, x.ShippedAt, x.ShippedBy) = (fuel ? TransferStatus.Received : TransferStatus.InTransit, DateTimeOffset.UtcNow, a.UserId);
            if (fuel) (x.ReceivedAt, x.ReceivedBy) = (x.ShippedAt, a.UserId);
            var value = x.Lines.Sum(l => l.Value);
            await inv.EventAsync($"transfer-ship:{x.Id}", InvEvents.TransferShip, "transfer", x.Id, x.No, PurText.Today,
                [new InventoryPostingLine { Role = InvEvents.Inventory, Debit = value, WarehouseId = transit.Id, Memo = $"{x.No} في الطريق" }, new InventoryPostingLine { Role = InvEvents.Inventory, Credit = value, WarehouseId = f.Id }]);
            audit.Write(a, "transfer", x.Id, "شحن تحويل", $"{x.No} · {f.Name} → {dest.Name}");
            return Ok(TransferRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
        });
    }

    /// <summary>Receive at the destination: received quantities leave transit into it; a shortage stays in transit and becomes a «عجز تحويل» adjustment for approval.</summary>
    [HttpPost("transfers/{id:guid}/receive")]
    public async Task<IActionResult> ReceiveTransfer(Guid id, TransferReceiveInput i)
    {
        var a = await WhEditAsync();
        return await Tx(async () =>
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM stock_transfers WHERE id = {id} FOR UPDATE");
            var x = await db.StockTransfers.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("التحويل");
            await db.Entry(x).ReloadAsync();
            if (x.Status != TransferStatus.InTransit) throw new DomainException($"التحويل {x.No} «{PurchasingText.Transfer(x.Status)}»: لا يُستلم.");
            var dest = await inv.WarehouseAsync(x.ToWarehouseId);
            var transit = await inv.TransitAsync();
            var got = (i.Lines ?? []).ToDictionary(l => l.LineNo);
            var r = new MoveRef("transfer-in", "transfer", x.Id, x.No) { Reason = $"تحويل من {(await inv.WarehouseAsync(x.FromWarehouseId, moving: false)).Name}" };
            var shortage = new List<StockLine>();
            foreach (var l in x.Lines)
            {
                var c = await inv.ItemAsync(l.CatalogId);
                var rec = got.TryGetValue(l.LineNo, out var g) ? g.ReceivedQty : l.Qty;
                if (rec > l.Qty) throw new DomainException($"المستلم من «{l.Name}» أكثر من المشحون.");
                if (c.Tracking == PartTracking.Individual && rec != l.Qty) throw new DomainException($"«{l.Name}» يُتابع فرديًا: سجّل القطعة الناقصة مفقودة من «العهد وقطع الغيار» بعد استلام الموجود.");
                l.ReceivedQty = rec;
                if (rec > 0)
                {
                    if (c.Tracking == PartTracking.Individual) await inv.InAsync(a, c, dest, rec, l.UnitCost, r, moveAverage: false, existingParts: l.PartIds);
                    else
                    {
                        await custody.TakeStockAsync(c, transit.Id, rec);
                        await inv.InAsync(a, c, dest, rec, l.UnitCost, r, moveAverage: false);
                    }
                }
                if (rec < l.Qty) shortage.Add(new StockLine { LineNo = l.LineNo, CatalogId = c.Id, Code = c.Code, Name = c.Name, Unit = c.Unit ?? "", Qty = -(l.Qty - rec), UnitCost = l.UnitCost, Note = g?.Note ?? "عجز عند الاستلام" });
            }
            // the movements logged by InAsync record the destination; the source is transit (stock card of «بضاعة في الطريق»)
            foreach (var mv in db.PartMovements.Local.Where(m => m.SourceId == x.Id && m.Type == "transfer-in" && m.FromWarehouseId == null)) mv.FromWarehouseId = transit.Id;
            db.Entry(x).Property(p => p.Lines).IsModified = true;
            (x.Status, x.ReceivedAt, x.ReceivedBy) = (TransferStatus.Received, DateTimeOffset.UtcNow, a.UserId);
            var value = x.Lines.Sum(l => InventoryMath.R2(l.ReceivedQty * l.UnitCost));
            await inv.EventAsync($"transfer-receive:{x.Id}", InvEvents.TransferReceive, "transfer", x.Id, x.No, PurText.Today,
                [new InventoryPostingLine { Role = InvEvents.Inventory, Debit = value, WarehouseId = dest.Id }, new InventoryPostingLine { Role = InvEvents.Inventory, Credit = value, WarehouseId = transit.Id, Memo = $"{x.No} استلام" }]);
            if (shortage.Count > 0)
            {
                var adj = new StockAdjustment
                {
                    WarehouseId = transit.Id, Reason = "عجز تحويل", Note = Clean(i.Note) ?? $"عجز في التحويل {x.No}", Lines = shortage, Value = shortage.Sum(l => InventoryMath.R2(l.Qty * l.UnitCost)),
                    Status = StockDocStatus.PendingApproval, SourceType = "transfer", SourceId = x.Id, SourceNo = x.No, CreatedBy = a.UserId, No = await DocNumbers.NextAsync(db, "ADJ"),
                };
                db.StockAdjustments.Add(adj);
                x.ShortageAdjustmentId = adj.Id;
            }
            audit.Write(a, "transfer", x.Id, "استلام تحويل", $"{x.No} · {dest.Name}" + (shortage.Count > 0 ? $" · عجز في {shortage.Count} بند (تسوية بانتظار الاعتماد)" : ""));
            return Ok(TransferRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
        });
    }

    [HttpPost("transfers/{id:guid}/cancel")]
    public async Task<IActionResult> CancelTransfer(Guid id)
    {
        var a = await WhEditAsync();
        var x = await db.StockTransfers.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("التحويل");
        if (x.Status != TransferStatus.Draft) throw new DomainException("يُلغى التحويل وهو مسودة فقط (بعد الشحن يُستلم ثم يُعاد بتحويل جديد).");
        x.Status = TransferStatus.Cancelled;
        audit.Write(a, "transfer", x.Id, "إلغاء تحويل", x.No);
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.Status });
    }

    // ── adjustments ────────────────────────────────────────────────────────────────────────────────────────────────
    private static object AdjRow(StockAdjustment x, PurLookups L, bool cost) => new
    {
        x.Id, x.No, x.WarehouseId, warehouse = L.Wh(x.WarehouseId), x.Reason, x.Note, x.Status, statusLabel = PurchasingText.Doc(x.Status), x.SourceType, x.SourceId, x.SourceNo,
        x.CreatedAt, createdById = x.CreatedBy, createdBy = L.User(x.CreatedBy), x.DecidedAt, decidedBy = L.User(x.DecidedBy), x.DecisionNote,
        lines = x.Lines.Select(l => new { l.LineNo, l.CatalogId, l.Code, l.Name, l.Unit, l.Qty, l.Note, unitCost = cost ? l.UnitCost : (decimal?)null, value = cost ? InventoryMath.R2(l.Qty * l.UnitCost) : (decimal?)null }),
        items = x.Lines.Count, gain = x.Lines.Where(l => l.Qty > 0).Sum(l => l.Qty), loss = x.Lines.Where(l => l.Qty < 0).Sum(l => -l.Qty), value = cost ? x.Value : (decimal?)null,
    };

    [HttpGet("adjustments")]
    public async Task<IActionResult> Adjustments([FromQuery] StockDocStatus? status)
    {
        var a = await ReadAsync(Section.Warehouses, Section.StockApprove);
        var L = await PurLookups.LoadAsync(db);
        var q = db.StockAdjustments.AsQueryable();
        if (status is { } s) q = q.Where(x => x.Status == s);
        var list = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(list.Select(x => AdjRow(x, L, PurAccess.SeesCost(a))));
    }

    [HttpGet("adjustments/{id:guid}")]
    public async Task<IActionResult> Adjustment(Guid id)
    {
        var a = await ReadAsync(Section.Warehouses, Section.StockApprove);
        var x = await db.StockAdjustments.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("التسوية");
        var events = PurAccess.SeesCost(a) ? await db.InventoryEvents.Where(e => e.SourceId == id).ToListAsync() : [];
        return Ok(new { adjustment = AdjRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)), events, canApprove = a.Can(Section.StockApprove, PermissionLevel.Edit) && x.CreatedBy != a.UserId });
    }

    /// <summary>A signed adjustment with a reason: waits for approval by another person with «اعتماد التسويات».</summary>
    [HttpPost("adjustments")]
    public async Task<IActionResult> CreateAdjustment(AdjustmentInput i)
    {
        var a = await WhEditAsync();
        var w = await inv.WarehouseAsync(i.WarehouseId);
        if (i.Lines.Count == 0) throw new DomainException("أضف صنفًا واحدًا على الأقل.");
        var x = new StockAdjustment { WarehouseId = w.Id, Reason = i.Reason.Trim(), Note = Clean(i.Note), CreatedBy = a.UserId, Status = StockDocStatus.PendingApproval };
        var no = 0;
        foreach (var l in i.Lines)
        {
            var (c, baseQty, line) = await LineAsync(l, ++no, signed: true);
            if (c.Tracking == PartTracking.Individual) throw new DomainException($"«{c.Name}» يُتابع فرديًا: تُسوّى قطعه من «العهد وقطع الغيار».");
            if (c.IsKit) throw new DomainException($"«{c.Name}» صنف مجمّع: سوِّ مكوّناته.");
            line.Qty = baseQty; line.Unit = c.Unit ?? ""; line.Factor = 1;
            line.UnitCost = baseQty > 0 && l.UnitCost is > 0 ? l.UnitCost.Value : c.AvgCost;
            if (baseQty < 0) InventoryMath.Take(await inv.QtyAsync(c, w), -baseQty, c.Name, c.Unit);
            x.Lines.Add(line);
        }
        x.Value = x.Lines.Sum(l => InventoryMath.R2(l.Qty * l.UnitCost));
        x.No = await DocNumbers.NextAsync(db, "ADJ");
        db.StockAdjustments.Add(x);
        audit.Write(a, "adjustment", x.Id, "تسوية مخزون (بانتظار الاعتماد)", $"{x.No} · {w.Name} · {x.Reason}");
        await db.SaveChangesAsync();
        return Ok(AdjRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
    }

    private async Task PostAdjustmentAsync(Actor a, StockAdjustment x)
    {
        var w = await inv.WarehouseAsync(x.WarehouseId);
        var r = new MoveRef(x.SourceType == "stocktake" ? "count-adjust" : "stock-adjust", x.SourceType ?? "adjustment", x.SourceType == "stocktake" ? x.SourceId!.Value : x.Id, x.SourceNo ?? x.No) { Reason = $"{x.Reason} · {x.No}" };
        foreach (var l in x.Lines)
        {
            var c = await inv.ItemAsync(l.CatalogId);
            var cost = await inv.AdjustAsync(a, c, w, l.Qty, l.Qty > 0 ? l.UnitCost : null, r);
            l.UnitCost = cost; l.Value = InventoryMath.R2(l.Qty * cost);
        }
        db.Entry(x).Property(p => p.Lines).IsModified = true;
        x.Value = x.Lines.Sum(l => l.Value);
        var gain = x.Lines.Where(l => l.Value > 0).Sum(l => l.Value); var loss = -x.Lines.Where(l => l.Value < 0).Sum(l => l.Value);
        var lines = new List<InventoryPostingLine>();
        foreach (var l in x.Lines.Where(l => l.Value != 0))
            lines.Add(l.Value > 0 ? new InventoryPostingLine { Role = InvEvents.Inventory, Debit = l.Value, CatalogId = l.CatalogId, WarehouseId = w.Id } : new InventoryPostingLine { Role = InvEvents.Inventory, Credit = -l.Value, CatalogId = l.CatalogId, WarehouseId = w.Id });
        if (gain > 0) lines.Add(new InventoryPostingLine { Role = InvEvents.Adjust, Credit = gain, Memo = $"{x.Reason} (زيادة)" });
        if (loss > 0) lines.Add(new InventoryPostingLine { Role = InvEvents.Adjust, Debit = loss, Memo = $"{x.Reason} (عجز)" });
        await inv.EventAsync($"adjustment:{x.Id}", InvEvents.Adjustment, "adjustment", x.Id, x.No, PurText.Today, lines);
        x.Status = StockDocStatus.Posted;
    }

    [HttpPost("adjustments/{id:guid}/approve")]
    public async Task<IActionResult> ApproveAdjustment(Guid id, DecisionInput i)
    {
        await PurAccess.Module(db, Modules.Warehouses);
        var a = await actor.GetAsync(); PurAccess.Edit(a, Section.StockApprove);
        return await Tx(async () =>
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM stock_adjustments WHERE id = {id} FOR UPDATE");
            var x = await db.StockAdjustments.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("التسوية");
            await db.Entry(x).ReloadAsync();
            if (x.Status != StockDocStatus.PendingApproval) throw new DomainException($"التسوية {x.No} «{PurchasingText.Doc(x.Status)}».");
            PurAccess.NotOwn(a, x.CreatedBy, "التسوية");
            if (x.SourceType == "transfer")
            {
                // a transfer shortage leaves the transit warehouse (it was never received)
                var transit = await inv.TransitAsync();
                x.WarehouseId = transit.Id;
            }
            await PostAdjustmentAsync(a, x);
            (x.DecidedBy, x.DecidedAt, x.DecisionNote) = (a.UserId, DateTimeOffset.UtcNow, Clean(i.Note));
            audit.Write(a, "adjustment", x.Id, "اعتماد تسوية مخزون", $"{x.No} · {InventoryMath.N(x.Value)}");
            return Ok(AdjRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a)));
        });
    }

    [HttpPost("adjustments/{id:guid}/reject")]
    public async Task<IActionResult> RejectAdjustment(Guid id, DecisionInput i)
    {
        await PurAccess.Module(db, Modules.Warehouses);
        var a = await actor.GetAsync(); PurAccess.Edit(a, Section.StockApprove);
        var x = await db.StockAdjustments.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("التسوية");
        if (x.Status != StockDocStatus.PendingApproval) throw new DomainException($"التسوية {x.No} «{PurchasingText.Doc(x.Status)}».");
        if (Clean(i.Note) is null) throw new DomainException("اكتب سبب الرفض.");
        if (x.SourceType == "transfer") throw new DomainException("عجز التحويل لا يُرفض: البضاعة غير موجودة في الطريق؛ اعتمده أو صحّح الاستلام بتحويل جديد.");
        (x.Status, x.DecidedBy, x.DecidedAt, x.DecisionNote) = (StockDocStatus.Rejected, a.UserId, DateTimeOffset.UtcNow, Clean(i.Note));
        audit.Write(a, "adjustment", x.Id, "رفض تسوية مخزون", $"{x.No} · {x.DecisionNote}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.Status });
    }

    // ── stocktakes ─────────────────────────────────────────────────────────────────────────────────────────────────
    private static object StkRow(Stocktake x, PurLookups L, bool cost, bool hideBook) => new
    {
        x.Id, x.No, x.WarehouseId, warehouse = L.Wh(x.WarehouseId), x.Blind, x.Note, x.Status, statusLabel = PurchasingText.Stocktake(x.Status), x.AdjustmentId,
        x.CreatedAt, createdBy = L.User(x.CreatedBy), x.FrozenAt, x.SubmittedAt, submittedBy = L.User(x.SubmittedBy), x.DecidedAt, decidedBy = L.User(x.DecidedBy),
        lines = x.Lines.Select(l =>
        {
            var v = l.CountedQty is { } cq ? InventoryMath.Variance(l.BookQty, cq, l.UnitCost) : ((decimal Qty, decimal Value)?)null;
            return new { l.CatalogId, l.Code, l.Name, l.Unit, l.Bin, bookQty = hideBook ? (decimal?)null : l.BookQty, l.CountedQty, variance = hideBook ? null : v?.Qty, varianceValue = cost && !hideBook ? v?.Value : null, unitCost = cost ? l.UnitCost : (decimal?)null, l.Note };
        }),
        items = x.Lines.Count, counted = x.Lines.Count(l => l.CountedQty != null), differences = hideBook ? (int?)null : x.Lines.Count(l => l.CountedQty is { } c && c != l.BookQty),
        varianceValue = cost && !hideBook ? x.Lines.Where(l => l.CountedQty != null).Sum(l => InventoryMath.Variance(l.BookQty, l.CountedQty!.Value, l.UnitCost).Value) : (decimal?)null,
    };

    /// <summary>A blind count hides the book quantity from whoever counts until it is submitted (approvers always see it).</summary>
    private static bool HideBook(Stocktake x, Actor a) => x.Blind && x.Status is StocktakeStatus.Draft or StocktakeStatus.Frozen && !a.Can(Section.StockApprove, PermissionLevel.Edit);

    [HttpGet("stocktakes")]
    public async Task<IActionResult> Stocktakes()
    {
        var a = await ReadAsync(Section.Warehouses, Section.StockApprove);
        var L = await PurLookups.LoadAsync(db);
        var list = await db.Stocktakes.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 300)).ToListAsync();
        return Ok(list.Select(x => StkRow(x, L, PurAccess.SeesCost(a), HideBook(x, a))));
    }

    [HttpGet("stocktakes/{id:guid}")]
    public async Task<IActionResult> StocktakeOne(Guid id)
    {
        var a = await ReadAsync(Section.Warehouses, Section.StockApprove);
        var x = await db.Stocktakes.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("الجرد");
        return Ok(new { stocktake = StkRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a), HideBook(x, a)), canApprove = a.Can(Section.StockApprove, PermissionLevel.Edit), canCount = a.Can(Section.Warehouses, PermissionLevel.Edit) });
    }

    private async Task<List<StocktakeLine>> SheetAsync(Warehouse w, Guid? categoryId, ItemType? type)
    {
        var items = await db.PartCatalog.Where(c => c.Tracking == PartTracking.Quantity && c.Type != ItemType.Service && c.Components.Count == 0).ToListAsync();
        if (categoryId is { } cat) items = items.Where(c => c.CategoryId == cat).ToList();
        if (type is { } t) items = items.Where(c => c.Type == t).ToList();
        if (w.Kind == WarehouseKind.Fuel) items = items.Where(c => c.Type == ItemType.Fuel).ToList();
        else items = items.Where(c => c.Type != ItemType.Fuel).ToList();
        var bal = await db.StockBalances.Where(b => b.WarehouseId == w.Id).ToDictionaryAsync(b => b.CatalogId);
        var lines = new List<StocktakeLine>();
        foreach (var c in items.OrderBy(c => c.Code))
        {
            var q = w.Kind == WarehouseKind.Fuel ? await inv.QtyAsync(c, w) : bal.GetValueOrDefault(c.Id)?.Qty ?? 0;
            if (q == 0 && !bal.ContainsKey(c.Id) && w.Kind != WarehouseKind.Fuel) continue;   // items never in this warehouse stay off the sheet
            lines.Add(new StocktakeLine { CatalogId = c.Id, Code = c.Code, Name = c.Name, Unit = c.Unit ?? "", Bin = bal.GetValueOrDefault(c.Id)?.Bin, BookQty = q, UnitCost = c.AvgCost });
        }
        return lines;
    }

    [HttpPost("stocktakes")]
    public async Task<IActionResult> CreateStocktake(StocktakeInput i)
    {
        var a = await WhEditAsync();
        var w = await inv.WarehouseAsync(i.WarehouseId);
        if (w.Kind == WarehouseKind.Transit) throw new DomainException("«بضاعة في الطريق» لا يُجرد: استلم التحويلات.");
        if (await db.Stocktakes.AnyAsync(s => s.WarehouseId == w.Id && (s.Status == StocktakeStatus.Draft || s.Status == StocktakeStatus.Frozen || s.Status == StocktakeStatus.Submitted)))
            throw new DomainException($"للمستودع «{w.Name}» جرد مفتوح.");
        var x = new Stocktake { WarehouseId = w.Id, Blind = i.Blind, Note = Clean(i.Note), CreatedBy = a.UserId, Status = StocktakeStatus.Draft, Lines = await SheetAsync(w, i.CategoryId, i.Type) };
        if (x.Lines.Count == 0) throw new DomainException("لا توجد أصناف كمّية في هذا المستودع بهذه التصفية.");
        x.No = await DocNumbers.NextAsync(db, "STK");
        db.Stocktakes.Add(x);
        audit.Write(a, "stocktake", x.Id, "إنشاء جرد", $"{x.No} · {w.Name} · {x.Lines.Count} صنف");
        await db.SaveChangesAsync();
        return Ok(StkRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a), HideBook(x, a)));
    }

    /// <summary>Freeze: snapshot the book quantities again and stop every movement of the warehouse until approval or cancellation.</summary>
    [HttpPost("stocktakes/{id:guid}/freeze")]
    public async Task<IActionResult> Freeze(Guid id)
    {
        var a = await WhEditAsync();
        return await Tx(async () =>
        {
            var x = await LockStocktakeAsync(id);
            if (x.Status != StocktakeStatus.Draft) throw new DomainException($"الجرد {x.No} «{PurchasingText.Stocktake(x.Status)}».");
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM warehouses WHERE id = {x.WarehouseId} FOR UPDATE");
            var w = await inv.WarehouseAsync(x.WarehouseId);
            await db.Entry(w).ReloadAsync();
            if (w.FrozenBy is not null) throw new DomainException($"المستودع مجمّد بجرد آخر ({w.FrozenNo}).");
            if (await db.StockTransfers.AnyAsync(t => t.Status == TransferStatus.InTransit && t.ToWarehouseId == w.Id))
                throw new DomainException("للمستودع تحويلات في الطريق إليه: استلمها قبل تجميده للجرد.");
            var lineIds = x.Lines.Select(l => l.CatalogId).ToList();
            var c = await db.PartCatalog.Where(p => lineIds.Contains(p.Id)).ToDictionaryAsync(p => p.Id);
            foreach (var l in x.Lines) { l.BookQty = await inv.QtyAsync(c[l.CatalogId], w); l.UnitCost = c[l.CatalogId].AvgCost; }
            db.Entry(x).Property(p => p.Lines).IsModified = true;
            (w.FrozenBy, w.FrozenNo) = (x.Id, x.No);
            (x.Status, x.FrozenAt) = (StocktakeStatus.Frozen, DateTimeOffset.UtcNow);
            audit.Write(a, "stocktake", x.Id, "تجميد المستودع للجرد", $"{x.No} · {w.Name}");
            return Ok(StkRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a), HideBook(x, a)));
        });
    }

    private async Task<Stocktake> LockStocktakeAsync(Guid id)
    {
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM stocktakes WHERE id = {id} FOR UPDATE");
        var x = await db.Stocktakes.FirstOrDefaultAsync(t => t.Id == id) ?? throw new NotFoundException("الجرد");
        await db.Entry(x).ReloadAsync();
        return x;
    }

    [HttpPut("stocktakes/{id:guid}/counts")]
    public async Task<IActionResult> Counts(Guid id, CountsInput i)
    {
        var a = await WhEditAsync();
        return await Tx(async () =>
        {
            var x = await LockStocktakeAsync(id);
            if (x.Status != StocktakeStatus.Frozen) throw new DomainException("تُدخل الكميات المعدودة بعد تجميد المستودع وقبل الإرسال.");
            var map = x.Lines.ToDictionary(l => l.CatalogId);
            foreach (var e in i.Lines)
            {
                if (!map.TryGetValue(e.CatalogId, out var l)) throw new DomainException("صنف ليس في ورقة الجرد.");
                (l.CountedQty, l.Note) = (e.CountedQty, Clean(e.Note));
            }
            db.Entry(x).Property(p => p.Lines).IsModified = true;
            audit.Write(a, "stocktake", x.Id, "إدخال كميات الجرد", $"{x.No} · {i.Lines.Count} صنف");
            return Ok(StkRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a), HideBook(x, a)));
        });
    }

    [HttpPost("stocktakes/{id:guid}/submit")]
    public async Task<IActionResult> SubmitStocktake(Guid id)
    {
        var a = await WhEditAsync();
        return await Tx(async () =>
        {
            var x = await LockStocktakeAsync(id);
            if (x.Status != StocktakeStatus.Frozen) throw new DomainException($"الجرد {x.No} «{PurchasingText.Stocktake(x.Status)}».");
            var missing = x.Lines.Count(l => l.CountedQty is null);
            if (missing > 0) throw new DomainException($"لم تُعد {missing} صنف: أدخل الكمية المعدودة لكل صنف (صفر إن لم يوجد).");
            (x.Status, x.SubmittedAt, x.SubmittedBy) = (StocktakeStatus.Submitted, DateTimeOffset.UtcNow, a.UserId);
            audit.Write(a, "stocktake", x.Id, "إرسال الجرد للاعتماد", $"{x.No} · فروقات {x.Lines.Count(l => l.CountedQty != l.BookQty)}");
            return Ok(StkRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a), false));
        });
    }

    /// <summary>Approve: the variances become one approved adjustment (posted at once into the frozen warehouse), then the warehouse is released.</summary>
    [HttpPost("stocktakes/{id:guid}/approve")]
    public async Task<IActionResult> ApproveStocktake(Guid id, DecisionInput i)
    {
        await PurAccess.Module(db, Modules.Warehouses);
        var a = await actor.GetAsync(); PurAccess.Edit(a, Section.StockApprove);
        return await Tx(async () =>
        {
            var x = await LockStocktakeAsync(id);
            if (x.Status != StocktakeStatus.Submitted) throw new DomainException($"الجرد {x.No} «{PurchasingText.Stocktake(x.Status)}».");
            if (x.SubmittedBy == a.UserId) throw new DomainException("لا يعتمد الجرد من أرسله: يعتمده مستخدم آخر له صلاحية الاعتماد.");
            var w = await inv.WarehouseAsync(x.WarehouseId, moving: false);
            var lines = x.Lines.Where(l => l.CountedQty is { } c && c != l.BookQty)
                .Select((l, n) => new StockLine { LineNo = n + 1, CatalogId = l.CatalogId, Code = l.Code, Name = l.Name, Unit = l.Unit, Qty = l.CountedQty!.Value - l.BookQty, UnitCost = l.UnitCost, Note = l.Note }).ToList();
            if (lines.Count > 0)
            {
                var adj = new StockAdjustment
                {
                    WarehouseId = w.Id, Reason = "فرق جرد", Note = $"جرد {x.No}", Lines = lines, SourceType = "stocktake", SourceId = x.Id, SourceNo = x.No, CreatedBy = x.SubmittedBy ?? x.CreatedBy,
                    No = await DocNumbers.NextAsync(db, "ADJ"), Status = StockDocStatus.PendingApproval, DecidedBy = a.UserId, DecidedAt = DateTimeOffset.UtcNow, DecisionNote = Clean(i.Note),
                };
                db.StockAdjustments.Add(adj);
                custody.AllowFrozen = true;
                try { await PostAdjustmentAsync(a, adj); } finally { custody.AllowFrozen = false; }
                x.AdjustmentId = adj.Id;
            }
            (w.FrozenBy, w.FrozenNo) = (null, null);
            (x.Status, x.DecidedAt, x.DecidedBy) = (StocktakeStatus.Approved, DateTimeOffset.UtcNow, a.UserId);
            audit.Write(a, "stocktake", x.Id, "اعتماد الجرد", $"{x.No} · {lines.Count} فرق · المستودع «{w.Name}» متاح للحركة");
            return Ok(StkRow(x, await PurLookups.LoadAsync(db), PurAccess.SeesCost(a), false));
        });
    }

    [HttpPost("stocktakes/{id:guid}/cancel")]
    public async Task<IActionResult> CancelStocktake(Guid id, DecisionInput i)
    {
        await PurAccess.Module(db, Modules.Warehouses);
        var a = await actor.GetAsync();
        if (!a.Can(Section.Warehouses, PermissionLevel.Edit) && !a.Can(Section.StockApprove, PermissionLevel.Edit)) throw new ForbiddenException();
        return await Tx(async () =>
        {
            var x = await LockStocktakeAsync(id);
            if (x.Status is StocktakeStatus.Approved or StocktakeStatus.Cancelled) throw new DomainException($"الجرد {x.No} «{PurchasingText.Stocktake(x.Status)}».");
            var w = await inv.WarehouseAsync(x.WarehouseId, moving: false);
            if (w.FrozenBy == x.Id) (w.FrozenBy, w.FrozenNo) = (null, null);
            x.Status = StocktakeStatus.Cancelled;
            x.Note = string.Join(" — ", new[] { x.Note, Clean(i.Note) is { } n ? $"أُلغي: {n}" : "أُلغي" }.Where(s => s != null));
            audit.Write(a, "stocktake", x.Id, "إلغاء الجرد", x.No);
            return Ok(new { x.Id, x.Status });
        });
    }

    // ── reports ────────────────────────────────────────────────────────────────────────────────────────────────────
    /// <summary>«تقييم المخزون»: quantity × weighted average per item and warehouse, with the totals (cost readers only).</summary>
    [HttpGet("reports/valuation")]
    public async Task<IActionResult> Valuation([FromQuery] Guid? warehouseId)
    {
        var a = await ReadAsync(PurAccess.StockReaders);
        if (!PurAccess.SeesCost(a)) throw new ForbiddenException();
        var r = (OkObjectResult)await Stock(warehouseId, null, null);
        return Ok(new { method = "WeightedAverage", methodLabel = "المتوسط المرجّح المستمر", generatedAt = DateTimeOffset.UtcNow, data = r.Value });
    }

    /// <summary>«الأصناف الراكدة»: items in stock with no issue / transfer out for <paramref name="days"/> days.</summary>
    [HttpGet("reports/slow-moving")]
    public async Task<IActionResult> SlowMoving([FromQuery, Range(7, 3650)] int days = 90)
    {
        var a = await ReadAsync(PurAccess.StockReaders);
        var L = await PurLookups.LoadAsync(db);
        var onHand = await OnHandAllAsync();
        var lastOut = await db.PartMovements.Where(m => m.FromWarehouseId != null).GroupBy(m => m.CatalogId).Select(g => new { g.Key, at = g.Max(m => m.At) }).ToDictionaryAsync(x => x.Key, x => x.at);
        var lastIn = await db.PartMovements.Where(m => m.ToWarehouseId != null && m.Qty > 0).GroupBy(m => m.CatalogId).Select(g => new { g.Key, at = g.Max(m => m.At) }).ToDictionaryAsync(x => x.Key, x => x.at);
        var cutoff = DateTimeOffset.UtcNow.AddDays(-days);
        var cost = PurAccess.SeesCost(a);
        var rows = L.Items.Values.Where(c => onHand.GetValueOrDefault(c.Id) > 0 && c.Type != ItemType.Service && (!lastOut.TryGetValue(c.Id, out var lo) || lo < cutoff))
            .Select(c => new
            {
                catalogId = c.Id, c.Code, c.Name, typeLabel = PurchasingText.Type(c.Type), unit = c.Unit ?? "", qty = onHand[c.Id], lastIssue = lastOut.TryGetValue(c.Id, out var x) ? x : (DateTimeOffset?)null,
                lastReceipt = lastIn.TryGetValue(c.Id, out var y) ? y : (DateTimeOffset?)null,
                idleDays = (int)((DateTimeOffset.UtcNow - (lastOut.TryGetValue(c.Id, out var z) ? z : lastIn.TryGetValue(c.Id, out var z2) ? z2 : DateTimeOffset.UtcNow.AddDays(-days))).TotalDays),
                value = cost ? InventoryMath.R2(onHand[c.Id] * c.AvgCost) : (decimal?)null,
            }).OrderByDescending(r => r.value ?? 0).ThenBy(r => r.Code).ToList();
        return Ok(new { days, rows, value = cost ? rows.Sum(r => r.value ?? 0) : (decimal?)null });
    }

    /// <summary>«إعادة الطلب»: items at or below their reorder level, with what is already on order and a suggested quantity.</summary>
    [HttpGet("reports/reorder")]
    public async Task<IActionResult> Reorder()
    {
        var a = await ReadAsync(PurAccess.ItemReaders);
        var L = await PurLookups.LoadAsync(db);
        var onHand = await OnHandAllAsync();
        var open = await OpenPoQtyAsync();
        var cost = PurAccess.SeesCost(a);
        var rows = L.Items.Values.Where(c => c.IsActive && c.MinQty is { } m && c.Type != ItemType.Service && onHand.GetValueOrDefault(c.Id) <= m)
            .Select(c =>
            {
                var h = onHand.GetValueOrDefault(c.Id); var o = open.GetValueOrDefault(c.Id);
                var suggested = Math.Max(0, (c.ReorderQty ?? (c.MinQty!.Value * 2 - h)) - o);
                return new
                {
                    catalogId = c.Id, c.Code, c.Name, unit = c.Unit ?? "", onHand = h, reorderLevel = c.MinQty, reorderQty = c.ReorderQty, onOrder = o, suggested, c.LeadTimeDays,
                    preferredSupplier = c.PreferredSupplierIds.Select(s => L.Sup(s)).FirstOrDefault(s => s != ""), preferredSupplierId = c.PreferredSupplierIds.FirstOrDefault(),
                    lastCost = cost ? c.UnitCost : null, estValue = cost ? InventoryMath.R2(suggested * (c.UnitCost ?? c.AvgCost)) : (decimal?)null,
                };
            }).OrderBy(r => r.Code).ToList();
        return Ok(new { rows });
    }

    /// <summary>The accounting events written by stock postings (the outbox accounting will consume). Cost readers only.</summary>
    [HttpGet("events")]
    public async Task<IActionResult> Events([FromQuery] Guid? sourceId, [FromQuery, StringLength(40)] string? ev)
    {
        await PurAccess.Module(db, Modules.Warehouses, Modules.Purchasing);
        var a = await actor.GetAsync();
        if (!PurAccess.Any(a, Section.Costs, Section.Purchasing, Section.StockApprove)) throw new ForbiddenException();
        var q = db.InventoryEvents.AsQueryable();
        if (sourceId is { } s) q = q.Where(e => e.SourceId == s);
        if (Clean(ev) is { } e1) q = q.Where(e => e.Event == e1);
        return Ok(await q.OrderByDescending(e => e.At).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync());
    }
}
