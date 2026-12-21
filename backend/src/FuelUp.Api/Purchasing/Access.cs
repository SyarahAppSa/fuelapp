using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// Who may do what in «المشتريات» / «المستودعات» / «الصيانة» (docs/PURCHASING.md «الصلاحيات»). Separate sections for each step:
/// request (PurchaseRequest), approve (PurchaseApprove), purchase (Purchasing), receive (Receiving), warehouse keeper (Warehouses),
/// stock-adjustment approval (StockApprove), workshop (Maintenance). Approvers never approve their own document.
/// </summary>
public static class PurAccess
{
    public static bool Any(Actor a, params Section[] s) => s.Any(x => a.Can(x));
    public static void View(Actor a, params Section[] s) { if (!Any(a, s)) throw new ForbiddenException(); }
    public static void Edit(Actor a, Section s) => a.Require(s, PermissionLevel.Edit);

    /// <summary>Items and their stock: anyone in the cycle (and custody, whose catalogue it is).</summary>
    public static readonly Section[] ItemReaders = [Section.Warehouses, Section.Purchasing, Section.PurchaseRequest, Section.Receiving, Section.StockApprove, Section.Maintenance, Section.Custody, Section.PurchaseApprove];
    public static readonly Section[] StockReaders = [Section.Warehouses, Section.StockApprove, Section.Receiving, Section.Purchasing, Section.Custody];
    public static readonly Section[] PurchaseReaders = [Section.Purchasing, Section.PurchaseApprove, Section.Receiving];
    public static readonly Section[] RequestReaders = [Section.PurchaseRequest, Section.Purchasing, Section.PurchaseApprove];

    /// <summary>Items are edited by the warehouse keeper or purchasing.</summary>
    public static void EditItems(Actor a) { if (!a.Can(Section.Warehouses, PermissionLevel.Edit) && !a.Can(Section.Purchasing, PermissionLevel.Edit)) throw new ForbiddenException(); }

    /// <summary>Unit costs and values: costs, purchasing, the approver of adjustments and the warehouse keeper.</summary>
    public static bool SeesCost(Actor a) => Any(a, Section.Costs, Section.Purchasing, Section.StockApprove, Section.PurchaseApprove) || a.Can(Section.Warehouses, PermissionLevel.Edit);

    public static void NotOwn(Actor a, Guid createdBy, string what)
    {
        if (createdBy == a.UserId) throw new DomainException($"لا يعتمد {what} من أنشأه: يعتمده مستخدم آخر له صلاحية الاعتماد.");
    }

    public static Task Module(FuelUpDb db, params string[] keys) => FuelUp.Api.Controllers.ModuleGate.RequireAsync(db, keys);
}

/// <summary>Names for ids in the purchasing / warehouse screens (one company's master data is small).</summary>
public class PurLookups
{
    public Dictionary<Guid, PartCatalog> Items = new();
    public Dictionary<Guid, Warehouse> Warehouses = new();
    public Dictionary<Guid, string> Suppliers = new();
    public Dictionary<Guid, string> Users = new();
    public Dictionary<Guid, string> Plates = new();
    public Dictionary<Guid, string> Contracts = new();
    public Dictionary<Guid, string> Categories = new();

    public static async Task<PurLookups> LoadAsync(FuelUpDb db, CancellationToken ct = default) => new()
    {
        Items = await db.PartCatalog.AsNoTracking().ToDictionaryAsync(x => x.Id, ct),
        Warehouses = await db.Warehouses.AsNoTracking().ToDictionaryAsync(x => x.Id, ct),
        Suppliers = await db.Suppliers.ToDictionaryAsync(x => x.Id, x => x.Name, ct),
        Users = await db.Users.ToDictionaryAsync(x => x.Id, x => x.DisplayName, ct),
        Plates = await db.Vehicles.ToDictionaryAsync(x => x.Id, x => x.Plate, ct),
        Contracts = await db.Contracts.ToDictionaryAsync(x => x.Id, x => x.No + " — " + x.Title, ct),
        Categories = await db.ItemCategories.ToDictionaryAsync(x => x.Id, x => x.Name, ct),
    };

    public string Wh(Guid? id) => id is { } x && Warehouses.TryGetValue(x, out var w) ? w.Name : "";
    public string Sup(Guid? id) => id is { } x ? Suppliers.GetValueOrDefault(x, "") : "";
    public string User(Guid? id) => id is { } x ? Users.GetValueOrDefault(x, "") : "";
    public string Plate(Guid? id) => id is { } x ? Plates.GetValueOrDefault(x, "") : "";
    public string Contract(Guid? id) => id is { } x ? Contracts.GetValueOrDefault(x, "") : "";
    public string Item(Guid? id) => id is { } x && Items.TryGetValue(x, out var c) ? c.Name : "";
    public string Code(Guid? id) => id is { } x && Items.TryGetValue(x, out var c) ? c.Code : "";
}

public static class PurText
{
    public static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    public static DateOnly Today => Ksa.Day(DateTimeOffset.UtcNow);
}
