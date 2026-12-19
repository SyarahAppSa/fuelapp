using System.ComponentModel.DataAnnotations;
using System.Globalization;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace FuelUp.Api.Controllers;

// «المشاريع والمقاولات» (docs/PROJECTS.md): contract items, change orders and transport progress certificates.
// Contractor side (items, change orders, certificates, sending): Sales: Edit (change orders also Ops: Edit).
// Reviewer side (owner / consultant decisions on change orders and certificate lines): Approve: Edit. Reading: Sales or Approve view.

public record ContractItemInput([Required, StringLength(20)] string Code, [Required, StringLength(300)] string Description, ItemUnit Unit,
    [Range(typeof(decimal), "0", "100000000")] decimal UnitPrice, [Range(typeof(decimal), "0", "100000000")] decimal Qty, Guid? SiteId, [StringLength(40)] string? Product,
    int SortOrder = 0, bool IsActive = true);
public record OrderContractLink(Guid? ContractId, Guid? ContractItemId);

public record ChangeOrderInput(ChangeOrderKind Kind, Guid? OrderId, Guid? TripId, Guid? ContractItemId, [StringLength(150)] string? Title,
    Guid? NewSiteId, [Range(typeof(decimal), "0", "100000000")] decimal? NewQty, [StringLength(300)] string? OriginalValue, [StringLength(300)] string? NewValue,
    [Range(typeof(decimal), "-100000000", "100000000")] decimal PriceImpact, [Range(-3650, 3650)] int? ScheduleDays, DateOnly? NewDate, [Required, StringLength(1000)] string Reason);
public record ChangeOrderNote([StringLength(1000)] string? Note);

public record CertificateInput(Guid ContractId, DateOnly PeriodFrom, DateOnly PeriodTo, [MaxLength(100)] List<Guid>? ItemIds, [StringLength(150)] string? ReviewerName,
    [StringLength(150)] string? ReviewerOrg, [StringLength(1000)] string? Notes);
public record CertificateAddLines([MaxLength(500)] List<Guid>? TripIds, [MaxLength(100)] List<Guid>? ChangeOrderIds);
public record LineCorrection(Guid LineId, [StringLength(1000)] string? Correction, Guid? ChangeOrderId);
public record CertificateSend([StringLength(150)] string? ReviewerName, [StringLength(150)] string? ReviewerOrg, [StringLength(1000)] string? Note, [MaxLength(500)] List<LineCorrection>? Corrections);
public record LineDecision(Guid LineId, bool Approve, [Range(typeof(decimal), "0", "100000000")] decimal? ApprovedQty, [StringLength(1000)] string? Reason);
public record CertificateDecide([StringLength(200)] string? OnBehalfOf, [Required, MinLength(1), MaxLength(500)] List<LineDecision> Lines);

internal static class ProjectAccess
{
    public static void Read(Actor a) { if (!a.Can(Section.Sales) && !a.Can(Section.Approve)) throw new ForbiddenException(); }
    public static string Num(decimal v) => v.ToString("#,0.##", CultureInfo.InvariantCulture);
    public static async Task<Dictionary<Guid, string>> NamesAsync(FuelUpDb db, IEnumerable<Guid?> ids)
    {
        var list = ids.Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        return await db.Users.Where(u => list.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
    }
    public static bool IsUnique(DbUpdateException e) => e.InnerException is PostgresException { SqlState: "23505" };
}

// ───────────────────────────── «بنود عقد المشروع» ─────────────────────────────
[ApiController, Route("api/contracts/{contractId:guid}/items")]
public class ContractItemsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    /// <summary>The contract's items with their progress: contracted, approved to date, under review, remaining, and approved change orders.</summary>
    [HttpGet]
    public async Task<IActionResult> List(Guid contractId)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == contractId) ?? throw new NotFoundException("العقد");
        var items = await db.ContractItems.Where(i => i.ContractId == contractId).OrderBy(i => i.SortOrder).ThenBy(i => i.Code).ToListAsync();
        var ids = items.Select(i => i.Id).ToList();
        var lines = await db.CertificateLines.Where(l => ids.Contains(l.ContractItemId)).ToListAsync();
        var sites = await db.Customers.ToDictionaryAsync(x => x.Id, x => x.Name + " — " + x.Site);
        var orders = await db.Orders.Where(o => o.ContractId == contractId).Select(o => new { o.Id, o.No, o.ContractItemId, o.QtyRequested, o.Status }).ToListAsync();
        return Ok(new
        {
            contract = new { c.Id, c.No, c.Title, c.CustomerId, c.CustomerName, c.From, c.To, status = c.Status, statusLabel = LogisticsLabels.Contract(c.Status) },
            items = items.Select(i => View(i, lines.Where(l => l.ContractItemId == i.Id).ToList(), sites)),
            orders = orders.Select(o => new { o.Id, o.No, o.ContractItemId, o.QtyRequested, status = o.Status }),
            totals = new
            {
                contractValue = items.Where(i => i.IsActive).Sum(i => ProjectRules.Amount(i.Qty, i.UnitPrice)),
                approved = lines.Where(l => l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedAmount ?? 0),
                underReview = lines.Where(l => l.Status == CertLineStatus.Submitted).Sum(l => l.Amount),
                returned = lines.Where(l => l.Status == CertLineStatus.Returned).Sum(l => l.Amount),
            },
        });
    }

    /// <summary>Choices for the project pages: delivery sites, and the contract's orders with their trips (for change orders and linking).</summary>
    [HttpGet("lookups")]
    public async Task<IActionResult> Lookups(Guid contractId)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        if (!await db.Contracts.AnyAsync(x => x.Id == contractId)) throw new NotFoundException("العقد");
        var sites = await db.Customers.OrderBy(c => c.Name).ThenBy(c => c.Site).Select(c => new { c.Id, c.Name, c.Site, c.Project }).ToListAsync();
        var orders = await db.Orders.Where(o => o.ContractId == contractId).OrderByDescending(o => o.CreatedAt).Take(200).ToListAsync();
        var oids = orders.Select(o => o.Id).ToList();
        var trips = await db.Trips.Where(t => t.OrderId != null && oids.Contains(t.OrderId.Value) && t.Status != TripStatus.Cancelled).OrderBy(t => t.CreatedAt)
            .Select(t => new { t.Id, t.No, t.Status, t.OrderId, t.CustomerId, t.QtyRequested }).ToListAsync();
        var names = sites.ToDictionary(s => s.Id, s => s.Name + " — " + s.Site);
        return Ok(new
        {
            sites,
            orders = orders.Select(o => new
            {
                o.Id, o.No, o.CustomerName, o.Site, o.QtyRequested, status = o.Status, o.ContractItemId,
                trips = trips.Where(t => t.OrderId == o.Id).Select(t => new { t.Id, t.No, status = t.Status, t.CustomerId, site = names.GetValueOrDefault(t.CustomerId), t.QtyRequested }),
            }),
        });
    }

    internal static object View(ContractItem i, List<CertificateLine> lines, IReadOnlyDictionary<Guid, string> sites)
    {
        var work = lines.Where(l => l.Kind == CertLineKind.Trip).ToList();
        var approvedQty = work.Where(l => l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedQty ?? 0);
        var (remaining, overrun) = ProjectRules.Remaining(i.Qty, approvedQty);
        return new
        {
            i.Id, i.ContractId, i.Code, i.Description, unit = i.Unit, unitLabel = ProjectRules.UnitLabel(i.Unit), i.UnitPrice, i.Qty, value = ProjectRules.Amount(i.Qty, i.UnitPrice),
            i.SiteId, site = i.SiteId is { } s ? sites.GetValueOrDefault(s) : null, i.Product, i.SortOrder, i.IsActive,
            approvedQty, approvedAmount = work.Where(l => l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedAmount ?? 0),
            underReviewQty = work.Where(l => l.Status is CertLineStatus.Submitted).Sum(l => l.Qty),
            returnedQty = work.Where(l => l.Status is CertLineStatus.Returned).Sum(l => l.Qty),
            draftQty = work.Where(l => l.Status is CertLineStatus.Draft).Sum(l => l.Qty),
            remaining, overrun,
            changeOrdersApproved = lines.Where(l => l.Kind == CertLineKind.ChangeOrder && l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedAmount ?? 0),
        };
    }

    [HttpPost] public Task<IActionResult> Add(Guid contractId, ContractItemInput i) => Save(contractId, null, i);
    [HttpPut("{id:guid}")] public Task<IActionResult> Update(Guid contractId, Guid id, ContractItemInput i) => Save(contractId, id, i);

    private async Task<IActionResult> Save(Guid contractId, Guid? id, ContractItemInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == contractId) ?? throw new NotFoundException("العقد");
        await Refs.EnsureAsync<Customer>(db, i.SiteId, "الموقع");
        var code = i.Code.Trim();
        if (await db.ContractItems.AnyAsync(x => x.ContractId == contractId && x.Code == code && x.Id != id)) throw new DomainException($"يوجد بند بالرمز «{code}» في العقد {c.No}.");
        if (i.Unit == ItemUnit.Lump && i.Qty != 1 && i.Qty != 0) throw new DomainException("كمية البند المقطوع 1.");
        var it = id is { } x ? await db.ContractItems.FirstOrDefaultAsync(r => r.Id == x && r.ContractId == contractId) ?? throw new NotFoundException("البند") : new ContractItem { ContractId = contractId, CreatedBy = a.UserId };
        var before = id is null ? null : $"{it.Code} · {ProjectAccess.Num(it.Qty)} {ProjectRules.UnitLabel(it.Unit)} × {it.UnitPrice.ToString("0.####", CultureInfo.InvariantCulture)}";
        if (id is not null && (it.Unit != i.Unit || it.UnitPrice != i.UnitPrice)
            && await db.CertificateLines.AnyAsync(l => l.ContractItemId == it.Id && l.Status != CertLineStatus.Draft))
            throw new DomainException("للبند أعمال مرسلة في مستخلص؛ لا تتغير وحدته أو سعره. أضف بندًا جديدًا أو أمر تغيير.");
        (it.Code, it.Description, it.Unit, it.UnitPrice, it.Qty, it.SiteId, it.Product, it.SortOrder, it.IsActive) =
            (code, i.Description.Trim(), i.Unit, i.UnitPrice, i.Unit == ItemUnit.Lump ? 1 : i.Qty, i.SiteId, string.IsNullOrWhiteSpace(i.Product) ? null : i.Product.Trim(), i.SortOrder, i.IsActive);
        if (id is null) db.ContractItems.Add(it);
        var after = $"{it.Code} · {ProjectAccess.Num(it.Qty)} {ProjectRules.UnitLabel(it.Unit)} × {it.UnitPrice.ToString("0.####", CultureInfo.InvariantCulture)}";
        audit.Write(a, "contract", contractId, id is null ? "إضافة بند للعقد" : "تعديل بند العقد", $"{c.No} · {after} · {it.Description}" + (it.IsActive ? "" : " · موقوف"), before, after);
        await db.SaveChangesAsync();
        var sites = await db.Customers.ToDictionaryAsync(s => s.Id, s => s.Name + " — " + s.Site);
        return Ok(View(it, await db.CertificateLines.Where(l => l.ContractItemId == it.Id).ToListAsync(), sites));
    }

    /// <summary>Deletes an item nothing refers to yet; an item already used in a certificate or a change order is deactivated instead.</summary>
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid contractId, Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        var it = await db.ContractItems.FirstOrDefaultAsync(r => r.Id == id && r.ContractId == contractId) ?? throw new NotFoundException("البند");
        var used = await db.CertificateLines.AnyAsync(l => l.ContractItemId == id) || await db.ChangeOrders.AnyAsync(c => c.ContractItemId == id) || await db.Orders.AnyAsync(o => o.ContractItemId == id);
        if (used) it.IsActive = false; else db.ContractItems.Remove(it);
        audit.Write(a, "contract", contractId, used ? "إيقاف بند العقد" : "حذف بند العقد", $"{it.Code} · {it.Description}" + (used ? " (مستخدم في مستخلص أو أمر تغيير؛ أوقف بدل الحذف)" : ""));
        await db.SaveChangesAsync();
        return Ok(new { deleted = !used, deactivated = used });
    }
}

/// <summary>Links a customer order to a project contract (and optionally one of its items): its approved trips become executed work of the contract.</summary>
[ApiController, Route("api/orders/{orderId:guid}/contract")]
public class OrderContractController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, ContractService contracts) : ControllerBase
{
    [HttpPut]
    public async Task<IActionResult> Link(Guid orderId, OrderContractLink i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        var o = await db.Orders.FirstOrDefaultAsync(x => x.Id == orderId) ?? throw new NotFoundException("الطلب");
        Contract? c = null;
        if (i.ContractId is { } cid)
        {
            c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == cid) ?? throw new NotFoundException("العقد");
            if (c.CustomerId != o.CustomerId && !await db.ContractItems.AnyAsync(x => x.ContractId == cid && x.SiteId == o.CustomerId))
                throw new DomainException($"الطلب {o.No} لموقع «{o.CustomerName}» وليس ضمن عقد {c.No}.");
        }
        if (i.ContractItemId is { } iid && (c is null || !await db.ContractItems.AnyAsync(x => x.Id == iid && x.ContractId == c.Id && x.IsActive)))
            throw new DomainException("البند ليس من بنود العقد المختار.");
        var certified = await db.Trips.Where(t => t.OrderId == orderId).Join(db.CertificateLines, t => t.Id, l => l.TripId, (t, l) => l.Id).AnyAsync();
        if (certified && (o.ContractId != i.ContractId || o.ContractItemId != i.ContractItemId)) throw new DomainException("رحلات هذا الطلب مدرجة في مستخلص؛ لا يتغير عقده أو بنده.");
        var before = o.ContractId is { } oc ? await db.Contracts.Where(x => x.Id == oc).Select(x => x.No).FirstOrDefaultAsync() : null;
        var linking = i.ContractId is not null && o.ContractId != i.ContractId;
        var tripCount = linking ? await db.Trips.CountAsync(t => t.OrderId == orderId && t.Status != TripStatus.Cancelled) : 0;
        var warning = linking ? await contracts.BundleWarningAsync(i.ContractId, Math.Max(1, tripCount), o.QtyRequested, orderId) : null;
        (o.ContractId, o.ContractItemId) = (i.ContractId, i.ContractId is null ? null : i.ContractItemId);
        audit.Write(a, "order", o.Id, "ربط الطلب بعقد المشروع", c is null ? "إلغاء الربط" : $"العقد {c.No}" + (i.ContractItemId is null ? "" : " · بند محدد"), before, c?.No);
        await db.SaveChangesAsync();
        return Ok(new { o.Id, o.No, o.ContractId, o.ContractItemId, warnings = warning is null ? Array.Empty<string>() : [warning] });
    }
}

// ───────────────────────────── «أوامر التغيير» ─────────────────────────────
[ApiController, Route("api/change-orders")]
public class ChangeOrdersController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, FileStore store, SecurityEvents events) : ControllerBase
{
    public const string OwnerType = "changeorder";

    private static void RequireEdit(Actor a) { if (!a.Can(Section.Sales, PermissionLevel.Edit) && !a.Can(Section.Ops, PermissionLevel.Edit)) throw new ForbiddenException(); }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? contractId, [FromQuery] ChangeOrderStatus? status, [FromQuery] Guid? orderId, [FromQuery] Guid? tripId, [FromQuery] string? q)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        var x = db.ChangeOrders.AsQueryable();
        if (contractId is { } c) x = x.Where(r => r.ContractId == c);
        if (status is { } s) x = x.Where(r => r.Status == s);
        if (orderId is { } o) x = x.Where(r => r.OrderId == o);
        if (tripId is { } t) x = x.Where(r => r.TripId == t);
        if (!string.IsNullOrWhiteSpace(q)) { var k = q.Trim(); x = x.Where(r => r.No.Contains(k) || r.Title.Contains(k) || r.Reason.Contains(k)); }
        var rows = await x.OrderByDescending(r => r.CreatedAt).Take(500).ToListAsync();
        return Ok(await ViewsAsync(rows));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        var co = await db.ChangeOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر التغيير");
        var files = await db.Attachments.Where(f => f.OwnerType == OwnerType && f.OwnerId == id).OrderBy(f => f.UploadedAt).ToListAsync();
        var history = await db.Audit.Where(h => h.Entity == "changeorder" && h.EntityId == id).OrderBy(h => h.At).ToListAsync();
        var names = await ProjectAccess.NamesAsync(db, files.Select(f => (Guid?)f.ByUserId).Concat(history.Select(h => h.UserId)));
        return Ok(new
        {
            changeOrder = (await ViewsAsync([co]))[0],
            files = files.Select(f => new { f.Id, f.Kind, f.FileName, f.ContentType, f.Size, f.UploadedAt, by = names.GetValueOrDefault(f.ByUserId) }),
            history = history.Select(h => new { h.At, h.Action, h.Detail, by = h.UserId is { } u ? names.GetValueOrDefault(u) : null }),
        });
    }

    private async Task<List<object>> ViewsAsync(List<ChangeOrder> rows)
    {
        var names = await ProjectAccess.NamesAsync(db, rows.SelectMany(r => new[] { (Guid?)r.CreatedBy, r.SubmittedBy, r.DecidedBy }));
        var cids = rows.Where(r => r.ContractId != null).Select(r => r.ContractId!.Value).Distinct().ToList();
        var contracts = await db.Contracts.Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.No);
        var iids = rows.Where(r => r.ContractItemId != null).Select(r => r.ContractItemId!.Value).Distinct().ToList();
        var items = await db.ContractItems.Where(i => iids.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Code + " — " + i.Description);
        var oids = rows.Where(r => r.OrderId != null).Select(r => r.OrderId!.Value).Distinct().ToList();
        var orders = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
        var tids = rows.Where(r => r.TripId != null).Select(r => r.TripId!.Value).Distinct().ToList();
        var trips = await db.Trips.Where(t => tids.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => new { t.No, t.Status });
        var ids = rows.Select(r => r.Id).ToList();
        var certs = await db.CertificateLines.Where(l => l.ChangeOrderId != null && ids.Contains(l.ChangeOrderId.Value))
            .Join(db.Certificates, l => l.CertificateId, c => c.Id, (l, c) => new { Co = l.ChangeOrderId!.Value, c.Id, c.No, l.Status }).ToListAsync();
        var files = await db.Attachments.Where(f => f.OwnerType == OwnerType && ids.Contains(f.OwnerId)).GroupBy(f => f.OwnerId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        return rows.Select(r =>
        {
            var cert = certs.FirstOrDefault(c => c.Co == r.Id);
            return (object)new
            {
                r.Id, r.No, kind = r.Kind, kindLabel = ProjectRules.KindLabel(r.Kind), r.Title, r.ContractId, contractNo = r.ContractId is { } c ? contracts.GetValueOrDefault(c) : null,
                r.ContractItemId, item = r.ContractItemId is { } i ? items.GetValueOrDefault(i) : null, r.OrderId, orderNo = r.OrderId is { } o ? orders.GetValueOrDefault(o) : null,
                r.TripId, tripNo = r.TripId is { } t ? trips.GetValueOrDefault(t)?.No : null, tripStatus = r.TripId is { } t2 ? trips.GetValueOrDefault(t2)?.Status : null,
                r.OriginalValue, r.NewValue, r.OldSiteId, r.NewSiteId, r.OldQty, r.NewQty, r.PriceImpact, r.ScheduleDays, r.NewDate, r.Reason,
                status = r.Status, statusLabel = ProjectRules.Label(r.Status), r.CreatedAt, createdBy = names.GetValueOrDefault(r.CreatedBy),
                r.SubmittedAt, submittedBy = r.SubmittedBy is { } sb ? names.GetValueOrDefault(sb) : null, r.DecidedAt, decidedBy = r.DecidedBy is { } db2 ? names.GetValueOrDefault(db2) : null,
                r.DecisionNote, r.Effect, r.EffectNote, files = files.GetValueOrDefault(r.Id),
                certificate = cert is null ? null : new { cert.Id, cert.No, status = cert.Status, statusLabel = ProjectRules.Label(cert.Status) },
            };
        }).ToList();
    }

    [HttpPost] public Task<IActionResult> Add(ChangeOrderInput i) => Save(null, i);
    [HttpPut("{id:guid}")] public Task<IActionResult> Update(Guid id, ChangeOrderInput i) => Save(id, i);

    private async Task<IActionResult> Save(Guid? id, ChangeOrderInput i)
    {
        var a = await actor.GetAsync(); RequireEdit(a);
        var co = id is { } x ? await db.ChangeOrders.FirstOrDefaultAsync(r => r.Id == x) ?? throw new NotFoundException("أمر التغيير") : new ChangeOrder { No = await DocNumbers.NextAsync(db, "CO"), CreatedBy = a.UserId };
        if (id is not null && co.Status is not (ChangeOrderStatus.Draft or ChangeOrderStatus.Rejected)) throw new DomainException($"أمر التغيير {ProjectRules.Label(co.Status)}؛ لا يُعدَّل.");
        if (i.OrderId is null && i.TripId is null) throw new DomainException("حدّد الطلب أو الرحلة التي يغيّرها أمر التغيير.");
        var trip = i.TripId is { } tid ? await db.Trips.FirstOrDefaultAsync(t => t.Id == tid) ?? throw new NotFoundException("الرحلة") : null;
        var orderId = trip?.OrderId ?? i.OrderId;
        if (trip is not null && i.OrderId is { } io && trip.OrderId != io) throw new DomainException($"الرحلة {trip.No} ليست من هذا الطلب.");
        var order = orderId is { } oid ? await db.Orders.FirstOrDefaultAsync(o => o.Id == oid) ?? throw new NotFoundException("الطلب") : null;
        var item = i.ContractItemId is { } iid ? await db.ContractItems.FirstOrDefaultAsync(r => r.Id == iid) ?? throw new NotFoundException("البند") : null;
        var contractId = item?.ContractId ?? order?.ContractId;
        if (item is not null && order?.ContractId is { } oc && oc != item.ContractId) throw new DomainException("البند ليس من عقد الطلب.");
        if (item is null && contractId is { } cid && trip is not null)
        {
            var items = await db.ContractItems.Where(r => r.ContractId == cid).ToListAsync();
            item = ProjectRules.ItemFor(items, order?.ContractItemId, trip.CustomerId, trip.Product);
        }
        var sites = await db.Customers.ToDictionaryAsync(c => c.Id);
        string SiteText(Guid sid) => sites.TryGetValue(sid, out var s) ? $"{s.Name} — {s.Site}" : "موقع غير معروف";
        (co.OldSiteId, co.NewSiteId, co.OldQty, co.NewQty) = (null, null, null, null);
        string original, @new;
        switch (i.Kind)
        {
            case ChangeOrderKind.Site:
                if (i.NewSiteId is not { } ns || !sites.ContainsKey(ns)) throw new DomainException("اختر موقع التفريغ الجديد.");
                var old = trip?.CustomerId ?? order!.CustomerId;
                if (old == ns) throw new DomainException("الموقع الجديد هو نفس الموقع الحالي.");
                (co.OldSiteId, co.NewSiteId) = (old, ns);
                (original, @new) = (SiteText(old), SiteText(ns));
                break;
            case ChangeOrderKind.Quantity:
                if (i.NewQty is not { } nq || nq <= 0) throw new DomainException("أدخل الكمية الجديدة.");
                var oq = trip?.QtyRequested ?? order!.QtyRequested;
                if (oq == nq) throw new DomainException("الكمية الجديدة تساوي الحالية.");
                (co.OldQty, co.NewQty) = (oq, nq);
                (original, @new) = ($"{ProjectAccess.Num(oq)} لتر", $"{ProjectAccess.Num(nq)} لتر");
                break;
            default:
                if (string.IsNullOrWhiteSpace(i.OriginalValue) || string.IsNullOrWhiteSpace(i.NewValue)) throw new DomainException("اكتب نطاق العمل الأصلي والمعدّل.");
                (original, @new) = (i.OriginalValue.Trim(), i.NewValue.Trim());
                break;
        }
        if (string.IsNullOrWhiteSpace(i.Reason)) throw new DomainException("اكتب سبب التغيير.");
        (co.Kind, co.OrderId, co.TripId, co.ContractId, co.ContractItemId, co.OriginalValue, co.NewValue, co.PriceImpact, co.ScheduleDays, co.NewDate, co.Reason) =
            (i.Kind, order?.Id, trip?.Id, contractId, item?.Id, original, @new, i.PriceImpact, i.ScheduleDays, i.NewDate, i.Reason.Trim());
        co.Title = string.IsNullOrWhiteSpace(i.Title) ? $"تغيير {ProjectRules.KindLabel(i.Kind)}" + (trip is null ? $" — الطلب {order?.No}" : $" — الرحلة {trip.No}") : i.Title.Trim();
        if (co.Status == ChangeOrderStatus.Rejected) { ProjectRules.EnsureTransition(co.Status, ChangeOrderStatus.Draft); co.Status = ChangeOrderStatus.Draft; (co.DecidedAt, co.DecidedBy, co.DecisionNote) = (null, null, null); }
        if (id is null) db.ChangeOrders.Add(co);
        audit.Write(a, "changeorder", co.Id, id is null ? "إنشاء أمر التغيير" : "تعديل أمر التغيير", Describe(co), original, @new);
        await db.SaveChangesAsync();
        return Ok((await ViewsAsync([co]))[0]);
    }

    private static string Describe(ChangeOrder co) =>
        $"{co.No} · {ProjectRules.KindLabel(co.Kind)}: «{co.OriginalValue}» ← «{co.NewValue}» · أثر السعر {(co.PriceImpact >= 0 ? "+" : "")}{co.PriceImpact.ToString("#,0.00", CultureInfo.InvariantCulture)}"
        + (co.ScheduleDays is { } d ? $" · أثر الموعد {(d >= 0 ? "+" : "")}{d} يوم" : "") + (co.NewDate is { } nd ? $" · الموعد الجديد {nd:yyyy-MM-dd}" : "");

    [HttpPost("{id:guid}/submit")]
    public async Task<IActionResult> Submit(Guid id, ChangeOrderNote i)
    {
        var a = await actor.GetAsync(); RequireEdit(a);
        var co = await db.ChangeOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر التغيير");
        ProjectRules.EnsureTransition(co.Status, ChangeOrderStatus.Submitted);
        (co.Status, co.SubmittedAt, co.SubmittedBy) = (ChangeOrderStatus.Submitted, DateTimeOffset.UtcNow, a.UserId);
        var files = await db.Attachments.CountAsync(f => f.OwnerType == OwnerType && f.OwnerId == id);
        audit.Write(a, "changeorder", co.Id, "إرسال أمر التغيير للاعتماد", Describe(co) + $" · المرفقات {files}" + (string.IsNullOrWhiteSpace(i.Note) ? "" : " — " + i.Note.Trim()));
        await db.SaveChangesAsync();
        return Ok((await ViewsAsync([co]))[0]);
    }

    [HttpPost("{id:guid}/approve")] public Task<IActionResult> Approve(Guid id, ChangeOrderNote i) => Decide(id, true, i.Note);
    [HttpPost("{id:guid}/reject")] public Task<IActionResult> Reject(Guid id, ChangeOrderNote i) => Decide(id, false, i.Note);

    /// <summary>
    /// Approval by the authorised party (Approve: Edit). A site change of a trip not yet delivered moves the trip to the new site (its snapshot too);
    /// a quantity change of a trip not yet loaded changes its quantity; an order-level quantity change changes the order while open; otherwise it is recorded only.
    /// The original values stay on the change order.
    /// </summary>
    private async Task<IActionResult> Decide(Guid id, bool approve, string? note)
    {
        var a = await actor.GetAsync(); a.Require(Section.Approve, PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM change_orders WHERE id = {id} FOR UPDATE");
        var co = await db.ChangeOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر التغيير");
        ProjectRules.EnsureTransition(co.Status, approve ? ChangeOrderStatus.Approved : ChangeOrderStatus.Rejected);
        if (!approve && string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب سبب رفض أمر التغيير.");
        (co.Status, co.DecidedAt, co.DecidedBy, co.DecisionNote) = (approve ? ChangeOrderStatus.Approved : ChangeOrderStatus.Rejected, DateTimeOffset.UtcNow, a.UserId, note?.Trim());
        if (approve) await ApplyAsync(a, co);
        audit.Write(a, "changeorder", co.Id, approve ? "اعتماد أمر التغيير" : "رفض أمر التغيير", Describe(co) + (co.EffectNote is null ? "" : " · " + co.EffectNote) + (string.IsNullOrWhiteSpace(note) ? "" : " — " + note.Trim()));
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok((await ViewsAsync([co]))[0]);
    }

    private async Task ApplyAsync(Actor a, ChangeOrder co)
    {
        (co.Effect, co.EffectNote) = ("recorded", "سُجّل التغيير دون تعديل التشغيل");
        if (co.TripId is { } tid)
        {
            var t = await db.Trips.FirstAsync(x => x.Id == tid);
            if (!ProjectRules.AppliesToTrip(co.Kind, t.Status))
            {
                if (co.Kind != ChangeOrderKind.Scope) co.EffectNote = $"الرحلة {t.No} {TripLabel(t.Status)}؛ سُجّل التغيير فقط (الموقع والكمية الأصليان محفوظان في أمر التغيير)";
                return;
            }
            if (co.Kind == ChangeOrderKind.Site && co.NewSiteId is { } ns)
            {
                var s = await db.Customers.FirstAsync(c => c.Id == ns);
                t.CustomerId = ns;
                if (t.Snapshot is { } snap) t.Snapshot = snap with { CustomerName = s.Name, Project = s.Project, Site = s.Site };
                audit.Write(a, "trip", t.Id, "تغيير موقع التفريغ بأمر تغيير", $"{co.No}: «{co.OriginalValue}» ← «{co.NewValue}»", co.OriginalValue, co.NewValue);
                (co.Effect, co.EffectNote) = ("applied", $"نُقلت الرحلة {t.No} إلى الموقع الجديد");
            }
            else if (co.Kind == ChangeOrderKind.Quantity && co.NewQty is { } nq)
            {
                t.QtyRequested = nq;
                audit.Write(a, "trip", t.Id, "تعديل الكمية بأمر تغيير", $"{co.No}: {co.OriginalValue} ← {co.NewValue}", co.OriginalValue, co.NewValue);
                (co.Effect, co.EffectNote) = ("applied", $"عُدّلت كمية الرحلة {t.No}");
            }
            return;
        }
        if (co.OrderId is { } oid && co.Kind == ChangeOrderKind.Quantity && co.NewQty is { } q)
        {
            var o = await db.Orders.FirstAsync(x => x.Id == oid);
            if (OrderRules.IsOpen(o.Status))
            {
                o.QtyRequested = q;
                audit.Write(a, "order", o.Id, "تعديل الكمية بأمر تغيير", $"{co.No}: {co.OriginalValue} ← {co.NewValue}", co.OriginalValue, co.NewValue);
                (co.Effect, co.EffectNote) = ("applied", $"عُدّلت كمية الطلب {o.No}");
            }
            else co.EffectNote = $"الطلب {o.No} مغلق؛ سُجّل التغيير فقط";
        }
        else if (co.OrderId is not null && co.Kind == ChangeOrderKind.Site) co.EffectNote = "تغيير موقع على مستوى الطلب: يُطبَّق عند إسناد الرحلات القادمة؛ سُجّل فقط";
    }

    private static string TripLabel(TripStatus s) => s switch
    {
        TripStatus.Approved => "معتمدة", TripStatus.Cancelled => "ملغاة", TripStatus.AwaitingApproval => "مسلّمة بانتظار الاعتماد", TripStatus.UnderReview => "مسلّمة تحت المراجعة",
        TripStatus.Arrived or TripStatus.Unloading => "وصلت الموقع", TripStatus.Loaded or TripStatus.EnRoute => "محمّلة", _ => "مسلّمة",
    };

    /// <summary>Attachment of a change order (the approval of the diversion cost, a letter, a photo): image or PDF ≤ 10 MB, type checked from its bytes.</summary>
    [HttpPost("{id:guid}/files"), RequestSizeLimit(AttachmentsController.MaxBytes + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = AttachmentsController.MaxBytes + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Upload(Guid id, [FromForm] IFormFile file, [FromForm, StringLength(40)] string? kind)
    {
        var a = await actor.GetAsync(); RequireEdit(a);
        var co = await db.ChangeOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر التغيير");
        if (file is null || file.Length == 0 || file.Length > AttachmentsController.MaxBytes) throw new DomainException("حجم الملف يجب ألا يتجاوز 10 ميجابايت.");
        await using var ms = new MemoryStream();
        await file.CopyToAsync(ms, HttpContext.RequestAborted);
        var bytes = ms.ToArray();
        if (FileSignatures.Detect(bytes) is not var (contentType, ext))
        {
            await events.RecordAsync("upload.rejected", Severity.Medium, "رُفض ملف مرفوع لأن محتواه ليس صورة أو PDF.", a.CompanyId, a.UserId);
            throw new DomainException("نوع الملف غير مدعوم. المسموح: صور JPEG/PNG/WebP/HEIC أو PDF.");
        }
        var (path, sha) = await store.SaveAsync(bytes, ext, HttpContext.RequestAborted);
        var safeName = new string(Path.GetFileName(file.FileName ?? "").Where(ch => !char.IsControl(ch) && ch is not ('<' or '>' or '"' or '\\' or '/')).Take(100).ToArray());
        var k = string.IsNullOrWhiteSpace(kind) ? "approval" : kind.Trim();
        var att = new Attachment
        {
            OwnerType = OwnerType, OwnerId = id, Kind = k, FileName = safeName, ContentType = contentType, Size = bytes.Length, Sha256 = sha, StoragePath = path,
            UploadedAt = DateTimeOffset.UtcNow, FromGallery = true, ByUserId = a.UserId,
        };
        db.Attachments.Add(att);
        audit.Write(a, "changeorder", id, "إرفاق مستند بأمر التغيير", $"{co.No} · {safeName}");
        await db.SaveChangesAsync();
        return Ok(new { att.Id, att.FileName, att.ContentType, att.Size, att.UploadedAt });
    }

    [HttpGet("{id:guid}/files/{fileId:guid}")]
    public async Task<IActionResult> Download(Guid id, Guid fileId)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        var att = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == fileId && x.OwnerType == OwnerType && x.OwnerId == id) ?? throw new NotFoundException("الملف");
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        var inline = att.ContentType.StartsWith("image/");
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType, inline ? null : $"{att.Id:N}{Path.GetExtension(att.StoragePath)}");
    }
}

// ───────────────────────────── «مستخلص إنجاز النقل» ─────────────────────────────
[ApiController, Route("api/certificates")]
public class CertificatesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    /// <summary>An execution available for a certificate (an approved trip of the contract, or an approved change order) and whether it is already certified.</summary>
    private record Candidate(CertLineKind Kind, Guid Id, string Ref, ContractItem? Item, string Description, DateOnly WorkDate, decimal? Qty, decimal UnitPrice, string? CertifiedIn, string? Problem);

    /// <summary>
    /// Executed work of a contract up to a date: approved trips of its orders (work date = the delivery date, in the period) and approved change orders
    /// on its items (approved up to the period end), each with its item, quantity and price, and the certificate that already holds it (if any).
    /// </summary>
    private async Task<List<Candidate>> CandidatesAsync(Contract c, DateOnly from, DateOnly to, IReadOnlyCollection<Guid>? itemIds)
    {
        var items = await db.ContractItems.Where(i => i.ContractId == c.Id).ToListAsync();
        var orders = await db.Orders.Where(o => o.ContractId == c.Id).ToDictionaryAsync(o => o.Id);
        var oids = orders.Keys.ToList();
        var trips = await db.Trips.Include(t => t.Deliveries).Where(t => t.OrderId != null && oids.Contains(t.OrderId.Value) && t.Status == TripStatus.Approved).ToListAsync();
        var sites = await db.Customers.ToDictionaryAsync(s => s.Id, s => s.Name + " — " + s.Site);
        var cos = await db.ChangeOrders.Where(x => x.ContractId == c.Id && x.Status == ChangeOrderStatus.Approved).ToListAsync();
        var tids = trips.Select(t => t.Id).ToList(); var coids = cos.Select(x => x.Id).ToList();
        var certified = await db.CertificateLines.Where(l => (l.TripId != null && tids.Contains(l.TripId.Value)) || (l.ChangeOrderId != null && coids.Contains(l.ChangeOrderId.Value)))
            .Join(db.Certificates, l => l.CertificateId, x => x.Id, (l, x) => new { l.TripId, l.ChangeOrderId, x.No }).ToListAsync();
        var list = new List<Candidate>();
        foreach (var t in trips)
        {
            var done = t.Deliveries.Where(d => d.SubmittedAt != null).Select(d => d.SubmittedAt!.Value).DefaultIfEmpty(t.ApprovedAt ?? t.CreatedAt).Max();
            var day = Ksa.Day(done);
            if (day < from || day > to) continue;
            var o = orders[t.OrderId!.Value];
            var item = ProjectRules.ItemFor(items, o.ContractItemId, t.CustomerId, t.Product);
            if (itemIds is { Count: > 0 } && (item is null || !itemIds.Contains(item.Id))) continue;
            var received = OrderRules.Receipt(t);
            var qty = item is null ? null : ProjectRules.TripQty(item.Unit, received);
            var problem = item is null ? "لا يوجد بند مطابق لموقع الرحلة ومنتجها؛ اربط الطلب ببند" : qty is null ? "لا توجد كمية مستلمة للرحلة" : null;
            var site = sites.GetValueOrDefault(t.CustomerId) ?? t.Snapshot?.Site ?? "";
            list.Add(new(CertLineKind.Trip, t.Id, t.No, item, $"الرحلة {t.No} · الطلب {o.No} · {site}" + (received is { } r ? $" · {ProjectAccess.Num(r)} لتر" : ""), day, qty, item?.UnitPrice ?? 0,
                certified.FirstOrDefault(x => x.TripId == t.Id)?.No, problem));
        }
        foreach (var x in cos)
        {
            var day = Ksa.Day(x.DecidedAt ?? x.CreatedAt);
            if (day > to) continue;
            var item = x.ContractItemId is { } iid ? items.FirstOrDefault(i => i.Id == iid) : null;
            if (itemIds is { Count: > 0 } && (item is null || !itemIds.Contains(item.Id))) continue;
            list.Add(new(CertLineKind.ChangeOrder, x.Id, x.No, item, $"أمر تغيير {x.No} · {ProjectRules.KindLabel(x.Kind)}: «{x.OriginalValue}» ← «{x.NewValue}»", day, 1, x.PriceImpact,
                certified.FirstOrDefault(y => y.ChangeOrderId == x.Id)?.No, item is null ? "أمر التغيير غير مرتبط ببند من العقد" : x.PriceImpact == 0 ? "لا أثر ماليًا لأمر التغيير" : null));
        }
        return list.OrderBy(x => x.Kind).ThenBy(x => x.WorkDate).ThenBy(x => x.Ref).ToList();
    }

    /// <summary>Preview of what a certificate for this contract and period would collect, and what is already certified or cannot be certified (and why).</summary>
    [HttpGet("candidates")]
    public async Task<IActionResult> Candidates([FromQuery] Guid contractId, [FromQuery] DateOnly from, [FromQuery] DateOnly to, [FromQuery] List<Guid>? itemIds)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == contractId) ?? throw new NotFoundException("العقد");
        var list = await CandidatesAsync(c, from, to, itemIds);
        return Ok(list.Select(x => new
        {
            kind = x.Kind, x.Id, x.Ref, itemId = x.Item?.Id, item = x.Item is null ? null : $"{x.Item.Code} — {x.Item.Description}", x.Description, x.WorkDate, x.Qty, x.UnitPrice,
            amount = x.Qty is { } q ? ProjectRules.Amount(q, x.UnitPrice) : (decimal?)null, x.CertifiedIn, x.Problem, available = x.CertifiedIn is null && x.Problem is null,
        }));
    }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? contractId, [FromQuery] CertificateStatus? status, [FromQuery] string? q)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        var x = db.Certificates.Include(c => c.Lines).AsQueryable();
        if (contractId is { } cid) x = x.Where(c => c.ContractId == cid);
        if (status is { } s) x = x.Where(c => c.Status == s);
        if (!string.IsNullOrWhiteSpace(q)) { var k = q.Trim(); x = x.Where(c => c.No.Contains(k) || (c.ReviewerName != null && c.ReviewerName.Contains(k))); }
        var rows = await x.OrderByDescending(c => c.CreatedAt).Take(300).ToListAsync();
        var cids = rows.Select(r => r.ContractId).Distinct().ToList();
        var contracts = await db.Contracts.Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var names = await ProjectAccess.NamesAsync(db, rows.Select(r => (Guid?)r.CreatedBy));
        return Ok(rows.Select(r => Summary(r, contracts.GetValueOrDefault(r.ContractId), names)));
    }

    internal static object Summary(ProgressCertificate r, Contract? c, IReadOnlyDictionary<Guid, string> names)
    {
        var t = ProjectRules.Sum(r.Lines);
        return new
        {
            r.Id, r.No, r.ContractId, contractNo = c?.No, contractTitle = c?.Title, customer = c?.CustomerName, r.PeriodFrom, r.PeriodTo, status = r.Status, statusLabel = ProjectRules.Label(r.Status),
            r.ReviewerName, r.ReviewerOrg, r.Notes, r.CreatedAt, createdBy = names.GetValueOrDefault(r.CreatedBy), r.SubmittedAt,
            lines = r.Lines.Count, approvedLines = r.Lines.Count(l => l.Status == CertLineStatus.Approved), returnedLines = r.Lines.Count(l => l.Status == CertLineStatus.Returned),
            reviewLines = r.Lines.Count(l => l.Status == CertLineStatus.Submitted),
            totals = TotalsView(t),
        };
    }

    private static object TotalsView(ProjectRules.Totals t) => new
    {
        claimed = t.Claimed, approved = t.Approved, pending = t.Pending, underReview = t.UnderReview, returned = t.Returned, notSent = t.NotSent,
        beforeChanges = t.BeforeChanges, changeOrders = t.ChangeOrders, afterChanges = t.AfterChanges, approvedChangeOrders = t.ApprovedChangeOrders,
    };

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        return Ok(await DetailAsync(db, id));
    }

    internal static async Task<object> DetailAsync(FuelUpDb db, Guid id)
    {
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw new NotFoundException("المستخلص");
        var c = await db.Contracts.FirstAsync(x => x.Id == r.ContractId);
        var items = await db.ContractItems.Where(i => i.ContractId == r.ContractId).OrderBy(i => i.SortOrder).ThenBy(i => i.Code).ToListAsync();
        var iids = items.Select(i => i.Id).ToList();
        var allLines = await db.CertificateLines.Where(l => iids.Contains(l.ContractItemId)).ToListAsync();
        var events = await db.CertificateEvents.Where(e => e.CertificateId == id).OrderBy(e => e.At).ToListAsync();
        var names = await ProjectAccess.NamesAsync(db, r.Lines.Select(l => l.DecidedBy).Append(r.CreatedBy).Append(r.SubmittedBy));
        var sites = await db.Customers.ToDictionaryAsync(s => s.Id, s => s.Name + " — " + s.Site);
        var linked = r.Lines.Where(l => l.LinkedChangeOrderId != null).Select(l => l.LinkedChangeOrderId!.Value).ToList();
        var linkedNos = await db.ChangeOrders.Where(x => linked.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.No);
        object LineView(CertificateLine l) => new
        {
            l.Id, l.LineNo, l.ContractItemId, kind = l.Kind, l.TripId, l.ChangeOrderId, l.Ref, l.Description, l.WorkDate, l.Qty, l.UnitPrice, l.Amount,
            status = l.Status, statusLabel = ProjectRules.Label(l.Status), l.ApprovedQty, l.ApprovedAmount, l.ReturnReason, l.Correction,
            l.LinkedChangeOrderId, linkedChangeOrderNo = l.LinkedChangeOrderId is { } k ? linkedNos.GetValueOrDefault(k) : null, l.Round, l.DecidedAt,
            decidedBy = l.DecidedBy is { } d ? names.GetValueOrDefault(d) : null,
            trail = events.Where(e => e.LineId == l.Id).Select(e => new { e.At, e.Action, e.Note, e.Qty, e.Amount, by = e.ByName, e.OnBehalfOf }),
        };
        var groups = items.Select(i => new
        {
            item = ContractItemsController.View(i, allLines.Where(l => l.ContractItemId == i.Id).ToList(), sites),
            lines = r.Lines.Where(l => l.ContractItemId == i.Id).OrderBy(l => l.Kind).ThenBy(l => l.LineNo).Select(LineView).ToList(),
            totals = TotalsView(ProjectRules.Sum(r.Lines.Where(l => l.ContractItemId == i.Id))),
        }).Where(g => g.lines.Count > 0).ToList();
        return new
        {
            certificate = Summary(r, c, names),
            contract = new { c.Id, c.No, c.Title, c.CustomerName },
            submittedBy = r.SubmittedBy is { } sb ? names.GetValueOrDefault(sb) : null,
            groups,
            trail = events.Select(e => new { e.At, e.Action, e.Note, e.LineId, line = r.Lines.FirstOrDefault(l => l.Id == e.LineId)?.Ref, e.Qty, e.Amount, by = e.ByName, e.OnBehalfOf }),
            canEdit = r.Status != CertificateStatus.Approved,
        };
    }

    /// <summary>
    /// New certificate for a contract and a period (optionally some items): every executed work of the period not in any certificate yet becomes a draft line.
    /// </summary>
    [HttpPost]
    public async Task<IActionResult> Create(CertificateInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        if (i.PeriodTo < i.PeriodFrom) throw new DomainException("نهاية فترة المستخلص قبل بدايتها.");
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == i.ContractId) ?? throw new NotFoundException("العقد");
        if (!await db.ContractItems.AnyAsync(x => x.ContractId == c.Id && x.IsActive)) throw new DomainException($"أضف بنود العقد {c.No} قبل إنشاء مستخلص.");
        var r = new ProgressCertificate
        {
            No = await DocNumbers.NextAsync(db, "PC"), ContractId = c.Id, PeriodFrom = i.PeriodFrom, PeriodTo = i.PeriodTo, CreatedBy = a.UserId,
            ReviewerName = T(i.ReviewerName), ReviewerOrg = T(i.ReviewerOrg), Notes = T(i.Notes),
        };
        db.Certificates.Add(r);
        var added = await CollectAsync(r, c, i.ItemIds, null, null);
        if (added.Count == 0) throw new DomainException($"لا توجد أعمال منفذة غير مدرجة في مستخلص للعقد {c.No} في الفترة {i.PeriodFrom:yyyy-MM-dd} — {i.PeriodTo:yyyy-MM-dd}.");
        var me = await MeAsync(a);
        Event(r, null, "إنشاء المستخلص", $"{added.Count} بندًا · {ProjectRules.Sum(r.Lines).Claimed.ToString("#,0.00", CultureInfo.InvariantCulture)}", a, me);
        audit.Write(a, "certificate", r.Id, "إنشاء المستخلص", $"{r.No} · العقد {c.No} · {i.PeriodFrom:yyyy-MM-dd} — {i.PeriodTo:yyyy-MM-dd} · {added.Count} بندًا");
        await SaveAsync();
        return Ok(await DetailAsync(db, r.Id));
    }

    /// <summary>Adds executions to the certificate as draft lines: everything new of its period (collect), or the trips / change orders named.</summary>
    private async Task<List<CertificateLine>> CollectAsync(ProgressCertificate r, Contract c, IReadOnlyCollection<Guid>? itemIds, IReadOnlyCollection<Guid>? tripIds, IReadOnlyCollection<Guid>? coIds)
    {
        var named = tripIds is { Count: > 0 } || coIds is { Count: > 0 };
        var to = named ? DateOnly.MaxValue : r.PeriodTo;
        var from = named ? DateOnly.MinValue : r.PeriodFrom;
        var list = await CandidatesAsync(c, from, to, itemIds);
        if (named)
        {
            foreach (var id in (tripIds ?? []).Concat(coIds ?? []))
            {
                var x = list.FirstOrDefault(l => l.Id == id) ?? throw new DomainException("التنفيذ المختار ليس رحلة معتمدة أو أمر تغيير معتمدًا من هذا العقد.");
                ProjectRules.EnsureNotCertified(x.Kind == CertLineKind.Trip ? $"الرحلة {x.Ref}" : $"أمر التغيير {x.Ref}", x.CertifiedIn);
                if (x.Problem is not null) throw new DomainException($"{x.Ref}: {x.Problem}.");
            }
            var want = (tripIds ?? []).Concat(coIds ?? []).ToHashSet();
            list = list.Where(l => want.Contains(l.Id)).ToList();
        }
        else list = list.Where(l => l.CertifiedIn is null && l.Problem is null).ToList();
        var next = r.Lines.Count == 0 ? 1 : r.Lines.Max(l => l.LineNo) + 1;
        var added = new List<CertificateLine>();
        foreach (var x in list)
        {
            var l = new CertificateLine
            {
                CertificateId = r.Id, LineNo = next++, ContractItemId = x.Item!.Id, Kind = x.Kind, TripId = x.Kind == CertLineKind.Trip ? x.Id : null, ChangeOrderId = x.Kind == CertLineKind.ChangeOrder ? x.Id : null,
                Ref = x.Ref, Description = x.Description, WorkDate = x.WorkDate, Qty = x.Qty!.Value, UnitPrice = x.UnitPrice, Amount = ProjectRules.Amount(x.Qty!.Value, x.UnitPrice),
            };
            r.Lines.Add(l); db.CertificateLines.Add(l); added.Add(l);
        }
        return added;
    }

    [HttpPost("{id:guid}/collect")]
    public async Task<IActionResult> Collect(Guid id) => await AddLines(id, new CertificateAddLines(null, null));

    /// <summary>Adds lines to a certificate not fully approved: new executions of its period, or named trips / approved change orders (e.g. the change order of a returned trip).</summary>
    [HttpPost("{id:guid}/lines")]
    public async Task<IActionResult> AddLines(Guid id, CertificateAddLines i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        await using var tx = await LockAsync(id);
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw new NotFoundException("المستخلص");
        if (r.Status == CertificateStatus.Approved) throw new DomainException($"المستخلص {r.No} معتمد بالكامل؛ أضف الأعمال الجديدة في مستخلص جديد.");
        var c = await db.Contracts.FirstAsync(x => x.Id == r.ContractId);
        var added = await CollectAsync(r, c, null, i.TripIds, i.ChangeOrderIds);
        if (added.Count == 0) throw new DomainException("لا توجد أعمال جديدة لإضافتها.");
        var me = await MeAsync(a);
        foreach (var l in added) Event(r, l, "إضافة للمستخلص", l.Description, a, me, l.Qty, l.Amount);
        audit.Write(a, "certificate", r.Id, "إضافة بنود للمستخلص", $"{r.No}: " + string.Join("، ", added.Select(l => l.Ref)));
        r.Status = ProjectRules.State(r.Lines, r.SubmittedAt != null);
        await SaveAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(await DetailAsync(db, r.Id));
    }

    /// <summary>Removes a line not sent yet (the execution becomes free for another certificate).</summary>
    [HttpDelete("{id:guid}/lines/{lineId:guid}")]
    public async Task<IActionResult> RemoveLine(Guid id, Guid lineId)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw new NotFoundException("المستخلص");
        var l = r.Lines.FirstOrDefault(x => x.Id == lineId) ?? throw new NotFoundException("البند");
        if (l.Status != CertLineStatus.Draft) throw new DomainException($"البند {l.Ref} {ProjectRules.Label(l.Status)}؛ لا يُحذف بعد إرساله.");
        r.Lines.Remove(l); db.CertificateLines.Remove(l);
        Event(r, null, "حذف بند لم يُرسل", $"{l.Ref} · {l.Amount.ToString("#,0.00", CultureInfo.InvariantCulture)}", a, await MeAsync(a));
        audit.Write(a, "certificate", r.Id, "حذف بند من المستخلص", $"{r.No}: {l.Ref}");
        r.Status = ProjectRules.State(r.Lines, r.SubmittedAt != null);
        await SaveAsync();
        return Ok(await DetailAsync(db, r.Id));
    }

    /// <summary>
    /// «إرسال للمراجعة»: sends every line not sent yet, and the returned lines the contractor corrected (each with its correction and / or the change order
    /// that explains it), to the owner / consultant. The reviewing party is named on the first send.
    /// </summary>
    [HttpPost("{id:guid}/submit")]
    public async Task<IActionResult> Submit(Guid id, CertificateSend i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        await using var tx = await LockAsync(id);
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw new NotFoundException("المستخلص");
        if (T(i.ReviewerName) is { } rn) r.ReviewerName = rn;
        if (T(i.ReviewerOrg) is { } ro) r.ReviewerOrg = ro;
        if (r.ReviewerName is null) throw new DomainException("حدّد المراجع (المالك أو الاستشاري) الذي يُرسل إليه المستخلص.");
        var me = await MeAsync(a);
        var sent = new List<CertificateLine>();
        foreach (var fix in i.Corrections ?? [])
        {
            var l = r.Lines.FirstOrDefault(x => x.Id == fix.LineId) ?? throw new NotFoundException("البند");
            if (fix.ChangeOrderId is { } coId)
            {
                var co = await db.ChangeOrders.FirstOrDefaultAsync(x => x.Id == coId) ?? throw new NotFoundException("أمر التغيير");
                if (co.Status != ChangeOrderStatus.Approved) throw new DomainException($"أمر التغيير {co.No} {ProjectRules.Label(co.Status)}؛ اعتمده قبل ربطه بالبند.");
                if (co.ContractId != r.ContractId) throw new DomainException($"أمر التغيير {co.No} ليس من عقد المستخلص.");
            }
            ProjectRules.Resubmit(l, fix.Correction, fix.ChangeOrderId);
            Event(r, l, "إعادة الإرسال بعد الاستكمال", l.Correction ?? "", a, me, l.Qty, l.Amount);
            sent.Add(l);
        }
        foreach (var l in r.Lines.Where(x => x.Status == CertLineStatus.Draft))
        {
            (l.Status, l.Round) = (CertLineStatus.Submitted, Math.Max(1, l.Round));
            Event(r, l, "إرسال للمراجعة", null, a, me, l.Qty, l.Amount);
            sent.Add(l);
        }
        if (sent.Count == 0) throw new DomainException("لا توجد بنود جديدة أو مستكملة لإرسالها.");
        var first = r.SubmittedAt is null;
        (r.SubmittedAt, r.SubmittedBy) = (r.SubmittedAt ?? DateTimeOffset.UtcNow, r.SubmittedBy ?? a.UserId);
        r.Status = ProjectRules.State(r.Lines, true);
        var amount = sent.Sum(l => l.Amount).ToString("#,0.00", CultureInfo.InvariantCulture);
        Event(r, null, first ? "إرسال المستخلص للمراجعة" : "إعادة إرسال بنود للمراجعة", $"{sent.Count} بندًا · {amount} إلى {Reviewer(r)}" + (string.IsNullOrWhiteSpace(i.Note) ? "" : " — " + i.Note.Trim()), a, me);
        audit.Write(a, "certificate", r.Id, first ? "إرسال المستخلص للمراجعة" : "إعادة إرسال بنود المستخلص", $"{r.No} · {string.Join("، ", sent.Select(l => l.Ref))} · {amount} → {Reviewer(r)}");
        await SaveAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(await DetailAsync(db, r.Id));
    }

    /// <summary>The owner's / consultant's decisions (Approve: Edit), line by line: approve (all or a smaller quantity, with a reason) or return with a reason.</summary>
    [HttpPost("{id:guid}/decide")]
    public async Task<IActionResult> Decide(Guid id, CertificateDecide i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Approve, PermissionLevel.Edit);
        await using var tx = await LockAsync(id);
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw new NotFoundException("المستخلص");
        if (i.Lines.Select(x => x.LineId).Distinct().Count() != i.Lines.Count) throw new DomainException("بند مكرر في القرارات.");
        var me = await MeAsync(a);
        var onBehalf = T(i.OnBehalfOf) ?? Reviewer(r);
        var now = DateTimeOffset.UtcNow;
        foreach (var d in i.Lines)
        {
            var l = r.Lines.FirstOrDefault(x => x.Id == d.LineId) ?? throw new NotFoundException("البند");
            ProjectRules.Decide(l, d.Approve, d.ApprovedQty, d.Reason);
            (l.DecidedAt, l.DecidedBy) = (now, a.UserId);
            Event(r, l, d.Approve ? (l.ApprovedQty < l.Qty ? "اعتماد جزئي" : "اعتماد") : "إعادة للاستكمال", d.Approve ? l.ReturnReason : l.ReturnReason, a, me,
                d.Approve ? l.ApprovedQty : l.Qty, d.Approve ? l.ApprovedAmount : l.Amount, onBehalf);
        }
        r.Status = ProjectRules.State(r.Lines, true);
        var ok = i.Lines.Count(x => x.Approve); var back = i.Lines.Count - ok;
        if (i.Lines.Count > 1) Event(r, null, "قرار المراجع", $"اعتماد {ok} · إعادة {back} · الحالة: {ProjectRules.Label(r.Status)}", a, me, null, null, onBehalf);
        audit.Write(a, "certificate", r.Id, "قرار المراجع على المستخلص", $"{r.No} · اعتماد {ok} · إعادة {back} · عن {onBehalf} · الحالة {ProjectRules.Label(r.Status)}");
        await SaveAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(await DetailAsync(db, r.Id));
    }

    private static string Reviewer(ProgressCertificate r) => r.ReviewerName is null ? "المراجع" : r.ReviewerName + (r.ReviewerOrg is null ? "" : $" ({r.ReviewerOrg})");

    private void Event(ProgressCertificate r, CertificateLine? l, string action, string? note, Actor a, string me, decimal? qty = null, decimal? amount = null, string? onBehalf = null) =>
        db.CertificateEvents.Add(new CertificateEvent { CertificateId = r.Id, LineId = l?.Id, Action = action, Note = note, Qty = qty, Amount = amount, ByUserId = a.UserId, ByName = me, OnBehalfOf = onBehalf });

    private async Task<string> MeAsync(Actor a) => await db.Users.Where(u => u.Id == a.UserId).Select(u => u.DisplayName).FirstOrDefaultAsync() ?? "";

    private async Task<Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction?> LockAsync(Guid id)
    {
        if (!db.IsPostgres) return null;
        var tx = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM progress_certificates WHERE id = {id} FOR UPDATE");
        return tx;
    }

    private async Task SaveAsync()
    {
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (ProjectAccess.IsUnique(e))
        {
            throw new DomainException("أحد الأعمال أُدرج في مستخلص آخر في اللحظة نفسها؛ لا يُدرج التنفيذ نفسه مرتين. أعد المحاولة.");
        }
    }

    private static string? T(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}
