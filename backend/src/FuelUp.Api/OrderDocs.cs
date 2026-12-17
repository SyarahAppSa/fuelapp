using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// «مستندات الطلب»: files attached to a customer order (Attachment with OwnerType «order», Kind = the document code) and the
/// company's list of required documents (<see cref="OrderDocPolicy"/>, setting «orderDocsPolicy»). A required document that is
/// missing blocks the dispatch of the order with the reason «ناقص مستند: …» (see <see cref="OrderService.DispatchAsync"/>).
/// </summary>
public static class OrderDocs
{
    public const string OwnerType = "order", Other = "other", BlockCode = "order-doc-missing";

    public static async Task<OrderDocPolicy> PolicyAsync(FuelUpDb db, CancellationToken ct = default) =>
        OrderDocPolicy.Parse(await db.Settings.AsNoTracking().Where(s => s.Key == OrderDocPolicy.Key).Select(s => s.Value).FirstOrDefaultAsync(ct));

    public static async Task<List<string>> CodesAsync(FuelUpDb db, Guid orderId, CancellationToken ct = default) =>
        await db.Attachments.AsNoTracking().Where(x => x.OwnerType == OwnerType && x.OwnerId == orderId).Select(x => x.Kind).Distinct().ToListAsync(ct);

    public static async Task<List<OrderDocRequirement>> MissingAsync(FuelUpDb db, CustomerOrder o, CancellationToken ct = default) =>
        (await PolicyAsync(db, ct)).Missing(o.Type, o.CreatedAt, await CodesAsync(db, o.Id, ct));

    /// <summary>The dispatch block for missing documents (not overridable unless the company's policy says so).</summary>
    public static async Task<List<ReadinessIssue>> BlocksAsync(FuelUpDb db, CustomerOrder o, CancellationToken ct = default)
    {
        var policy = await PolicyAsync(db, ct);
        var missing = policy.Missing(o.Type, o.CreatedAt, await CodesAsync(db, o.Id, ct));
        return missing.Count == 0 ? [] : [new ReadinessIssue(BlockCode, $"الطلب {o.No} ناقص مستند: {OrderDocPolicy.MissingText(missing)}", policy.Overridable, missing[0].Code, o.Id)];
    }

    /// <summary>
    /// Once per company: stores the default policy («أمر الشراء من العميل» required for both order types) starting now, so orders
    /// created before this release are never blocked by it. A company that edits the list keeps its own.
    /// <paramref name="requirePurchaseOrder"/> false (config «OrderDocs:RequirePurchaseOrder»): the stored policy starts with no
    /// required documents, so dispatch is never blocked until the company adds one.
    /// </summary>
    public static async Task SeedAsync(FuelUpDb db, TenantContext tenant, bool requirePurchaseOrder = true)
    {
        foreach (var company in await db.Companies.IgnoreQueryFilters().Select(c => c.Id).ToListAsync())
        {
            tenant.Set(company);
            if (await db.Settings.AnyAsync(s => s.Key == OrderDocPolicy.Key)) continue;
            var policy = requirePurchaseOrder ? OrderDocPolicy.Default(DateTimeOffset.UtcNow) : new OrderDocPolicy([], DateTimeOffset.UtcNow);
            db.Settings.Add(new Setting { Key = OrderDocPolicy.Key, Value = policy.ToJson() });
            await db.SaveChangesAsync();
        }
        tenant.Clear();
    }
}
