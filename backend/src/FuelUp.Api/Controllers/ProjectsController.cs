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
    int SortOrder = 0, bool IsActive = true, [StringLength(20)] string? UnitName = null);
public record OrderContractLink(Guid? ContractId, Guid? ContractItemId);

public record ChangeOrderInput(ChangeOrderKind Kind, Guid? OrderId, Guid? TripId, Guid? ContractItemId, [StringLength(150)] string? Title,
    Guid? NewSiteId, [Range(typeof(decimal), "0", "100000000")] decimal? NewQty, [StringLength(300)] string? OriginalValue, [StringLength(300)] string? NewValue,
    [Range(typeof(decimal), "-100000000", "100000000")] decimal PriceImpact, [Range(-3650, 3650)] int? ScheduleDays, DateOnly? NewDate, [Required, StringLength(1000)] string Reason);
public record ChangeOrderNote([StringLength(1000)] string? Note);

public record CertificateInput(Guid ContractId, DateOnly PeriodFrom, DateOnly PeriodTo, [MaxLength(100)] List<Guid>? ItemIds, [StringLength(150)] string? ReviewerName,
    [StringLength(150)] string? ReviewerOrg, [StringLength(1000)] string? Notes);
public record CertificateAddLines([MaxLength(500)] List<Guid>? TripIds, [MaxLength(100)] List<Guid>? ChangeOrderIds);
public record LineCorrection(Guid LineId, [StringLength(1000)] string? Correction, Guid? ChangeOrderId, [Range(typeof(decimal), "0", "100000000")] decimal? Cumulative = null);
/// <summary>A progress claim of a lump-sum item (cumulative percent complete) or a measured item (cumulative quantity).</summary>
public record ProgressClaim(Guid ContractItemId, [Range(typeof(decimal), "0", "100000000")] decimal Cumulative, [StringLength(500)] string? Note);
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
[ApiController, Route("api/contracts/{contractId:guid}/items"), Module(Modules.Projects)]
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
        var work = lines.Where(l => l.Kind != CertLineKind.ChangeOrder).ToList();
        // a lump sum's lines count percent points; its contracted quantity is 1 (the whole), so quantities are shown as a fraction of it
        var k = i.Unit == ItemUnit.Lump ? 0.01m : 1m;
        var approvedQty = work.Where(l => l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedQty ?? 0) * k;
        var (remaining, overrun) = ProjectRules.Remaining(i.Qty, approvedQty);
        var progress = ProjectRules.IsProgress(i.Unit) ? work.Where(l => l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedQty ?? 0) : (decimal?)null;
        var claim = work.Where(l => l.Kind == CertLineKind.Progress && l.Status != CertLineStatus.Approved).OrderByDescending(l => l.LineNo).FirstOrDefault();
        return new
        {
            i.Id, i.ContractId, i.Code, i.Description, unit = i.Unit, unitLabel = ProjectRules.UnitLabel(i), i.UnitName, i.UnitPrice, i.Qty, value = ProjectRules.Amount(i.Qty, i.UnitPrice),
            i.SiteId, site = i.SiteId is { } s ? sites.GetValueOrDefault(s) : null, i.Product, i.SortOrder, i.IsActive,
            approvedQty, approvedAmount = work.Where(l => l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedAmount ?? 0),
            underReviewQty = work.Where(l => l.Status is CertLineStatus.Submitted).Sum(l => l.Qty) * k,
            returnedQty = work.Where(l => l.Status is CertLineStatus.Returned).Sum(l => l.Qty) * k,
            draftQty = work.Where(l => l.Status is CertLineStatus.Draft).Sum(l => l.Qty) * k,
            remaining, overrun,
            // lump sum: approved cumulative percent; measured: approved cumulative quantity; and the claim still open (draft / under review / returned)
            progress, progressCap = i.Unit == ItemUnit.Lump ? 100m : ProjectRules.IsProgress(i.Unit) ? i.Qty : (decimal?)null,
            openClaim = claim is null ? null : new { claim.Id, claim.CertificateId, claim.CumProgress, status = claim.Status, statusLabel = ProjectRules.Label(claim.Status) },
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
        if (i.Unit == ItemUnit.Measured && i.Qty <= 0) throw new DomainException("أدخل الكمية المتعاقد عليها للبند المقاس بالكمية.");
        if (i.Unit == ItemUnit.Lump && i.UnitPrice != InvoiceMath.Round(i.UnitPrice)) throw new DomainException("قيمة البند المقطوع بالهللة (منزلتان عشريتان).");
        var it = id is { } x ? await db.ContractItems.FirstOrDefaultAsync(r => r.Id == x && r.ContractId == contractId) ?? throw new NotFoundException("البند") : new ContractItem { ContractId = contractId, CreatedBy = a.UserId };
        var before = id is null ? null : $"{it.Code} · {ProjectAccess.Num(it.Qty)} {ProjectRules.UnitLabel(it.Unit)} × {it.UnitPrice.ToString("0.####", CultureInfo.InvariantCulture)}";
        if (id is not null && (it.Unit != i.Unit || it.UnitPrice != i.UnitPrice)
            && await db.CertificateLines.AnyAsync(l => l.ContractItemId == it.Id && l.Status != CertLineStatus.Draft))
            throw new DomainException("للبند أعمال مرسلة في مستخلص؛ لا تتغير وحدته أو سعره. أضف بندًا جديدًا أو أمر تغيير.");
        (it.Code, it.Description, it.Unit, it.UnitPrice, it.Qty, it.SiteId, it.Product, it.SortOrder, it.IsActive) =
            (code, i.Description.Trim(), i.Unit, i.UnitPrice, i.Unit == ItemUnit.Lump ? 1 : i.Qty, i.SiteId, string.IsNullOrWhiteSpace(i.Product) ? null : i.Product.Trim(), i.SortOrder, i.IsActive);
        it.UnitName = i.Unit == ItemUnit.Measured && !string.IsNullOrWhiteSpace(i.UnitName) ? i.UnitName.Trim() : null;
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
[ApiController, Route("api/orders/{orderId:guid}/contract"), Module(Modules.Projects)]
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
        if (i.ContractItemId is { } pid && await db.ContractItems.AnyAsync(x => x.Id == pid && (x.Unit == ItemUnit.Lump || x.Unit == ItemUnit.Measured)))
            throw new DomainException("البند المقطوع أو المقاس بالكمية يُطالب به بنسبة الإنجاز في المستخلص، لا بالرحلات؛ اختر بندًا بالرحلة أو باللتر.");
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
[ApiController, Route("api/change-orders"), Module(Modules.Projects)]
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
        var rows = await x.OrderByDescending(r => r.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(await ViewsAsync(db, rows));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        var co = await db.ChangeOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر التغيير");
        return Ok(await DetailAsync(db, co));
    }

    internal static async Task<object> DetailAsync(FuelUpDb db, ChangeOrder co)
    {
        var id = co.Id;
        var files = await db.Attachments.Where(f => f.OwnerType == OwnerType && f.OwnerId == id).OrderBy(f => f.UploadedAt).ToListAsync();
        var history = await db.Audit.Where(h => h.Entity == "changeorder" && h.EntityId == id).OrderBy(h => h.At).ToListAsync();
        var names = await ProjectAccess.NamesAsync(db, files.Select(f => (Guid?)f.ByUserId).Concat(history.Select(h => h.UserId)));
        return new
        {
            changeOrder = (await ViewsAsync(db, [co]))[0],
            files = files.Select(f => new { f.Id, f.Kind, f.FileName, f.ContentType, f.Size, f.UploadedAt, by = names.GetValueOrDefault(f.ByUserId) }),
            history = history.Select(h => new { h.At, h.Action, h.Detail, by = h.UserId is { } u ? names.GetValueOrDefault(u) : null }),
        };
    }

    internal static async Task<List<object>> ViewsAsync(FuelUpDb db, List<ChangeOrder> rows)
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
                r.SubmittedAt, submittedBy = r.SubmittedBy is { } sb ? names.GetValueOrDefault(sb) : null, r.DecidedAt, decidedBy = r.DecidedBy is { } db2 ? names.GetValueOrDefault(db2) : null, r.DecidedRole,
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
        return Ok((await ViewsAsync(db, [co]))[0]);
    }

    internal static string Describe(ChangeOrder co) =>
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
        return Ok((await ViewsAsync(db, [co]))[0]);
    }

    [HttpPost("{id:guid}/approve")] public Task<IActionResult> Approve(Guid id, ChangeOrderNote i) => Decide(id, true, i.Note);
    [HttpPost("{id:guid}/reject")] public Task<IActionResult> Reject(Guid id, ChangeOrderNote i) => Decide(id, false, i.Note);

    /// <summary>Approval by the authorised party (Approve: Edit) — staff deciding for the owner / consultant. See <see cref="ProjectReview.DecideChangeOrderAsync"/>.</summary>
    private async Task<IActionResult> Decide(Guid id, bool approve, string? note)
    {
        var a = await actor.GetAsync(); a.Require(Section.Approve, PermissionLevel.Edit);
        var co = await new ProjectReview(db, audit).DecideChangeOrderAsync(a, id, approve, note, consultant: false);
        return Ok((await ViewsAsync(db, [co]))[0]);
    }

    internal static string TripLabel(TripStatus s) => s switch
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
[ApiController, Route("api/certificates"), Module(Modules.Projects)]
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
        // a trip already billed by its order's invoice is not certified again (it would be billed twice)
        var invoiced = await db.InvoiceLines.Where(l => l.Kind == "Trip" && l.TripId != null && tids.Contains(l.TripId.Value))
            .Join(db.Invoices, l => l.InvoiceId, x => x.Id, (l, x) => new { TripId = l.TripId!.Value, x.No }).ToListAsync();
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
            var inv = invoiced.FirstOrDefault(x => x.TripId == t.Id)?.No;
            var problem = inv is not null ? $"مفوترة في فاتورة الطلب {inv}؛ لا تُدرج في مستخلص" : item is null ? "لا يوجد بند مطابق لموقع الرحلة ومنتجها؛ اربط الطلب ببند" : qty is null ? "لا توجد كمية مستلمة للرحلة" : null;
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
        var rows = await x.OrderByDescending(c => c.CreatedAt).Take(ExportMode.Cap(HttpContext, 300)).ToListAsync();
        var cids = rows.Select(r => r.ContractId).Distinct().ToList();
        var contracts = await db.Contracts.Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var names = await ProjectAccess.NamesAsync(db, rows.Select(r => (Guid?)r.CreatedBy));
        var invoices = await InvoicesOfAsync(db, rows.Select(r => r.Id));
        return Ok(rows.Select(r => Summary(r, contracts.GetValueOrDefault(r.ContractId), names, invoices.GetValueOrDefault(r.Id))));
    }

    public record CertInvoice(Guid Id, string No, InvoiceStatus Status, string StatusLabel, decimal Subtotal, decimal Vat, decimal Total, decimal Collected, DateTimeOffset CreatedAt, DateTimeOffset? IssuedAt);

    /// <summary>The invoice drafted from each certificate (at most one), with what is collected on it.</summary>
    internal static async Task<Dictionary<Guid, CertInvoice>> InvoicesOfAsync(FuelUpDb db, IEnumerable<Guid> certificateIds)
    {
        var ids = certificateIds.ToList();
        var invs = await db.Invoices.Where(i => i.CertificateId != null && ids.Contains(i.CertificateId.Value)).ToListAsync();
        var iids = invs.Select(i => i.Id).ToList();
        var paid = await db.Payments.Where(p => p.Kind == "invoice" && iids.Contains(p.DocId)).GroupBy(p => p.DocId).Select(g => new { g.Key, s = g.Sum(p => p.Amount) }).ToDictionaryAsync(x => x.Key, x => x.s);
        return invs.ToDictionary(i => i.CertificateId!.Value, i => new CertInvoice(i.Id, i.No, i.Status, i.Status == InvoiceStatus.Issued ? "صادرة" : "مسودة", i.Subtotal, i.Vat, i.Total,
            paid.GetValueOrDefault(i.Id), i.CreatedAt, i.IssuedAt));
    }

    internal static object Summary(ProgressCertificate r, Contract? c, IReadOnlyDictionary<Guid, string> names, CertInvoice? invoice = null)
    {
        var t = ProjectRules.Sum(r.Lines);
        return new
        {
            invoice,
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
        var invoice = (await InvoicesOfAsync(db, [id])).GetValueOrDefault(id);
        object LineView(CertificateLine l) => new
        {
            l.Id, l.LineNo, l.ContractItemId, kind = l.Kind, l.TripId, l.ChangeOrderId, l.Ref, l.Description, l.WorkDate, l.Qty, l.UnitPrice, l.Amount,
            status = l.Status, statusLabel = ProjectRules.Label(l.Status), l.ApprovedQty, l.ApprovedAmount, l.ReturnReason, l.Correction,
            l.LinkedChangeOrderId, linkedChangeOrderNo = l.LinkedChangeOrderId is { } k ? linkedNos.GetValueOrDefault(k) : null, l.Round, l.DecidedAt,
            decidedBy = l.DecidedBy is { } d ? names.GetValueOrDefault(d) : null, l.DecidedRole, l.PrevProgress, l.CumProgress,
            trail = events.Where(e => e.LineId == l.Id).Select(e => new { e.At, e.Action, e.Note, e.Qty, e.Amount, by = e.ByName, e.OnBehalfOf, e.ByRole }),
        };
        var groups = items.Select(i => new
        {
            item = ContractItemsController.View(i, allLines.Where(l => l.ContractItemId == i.Id).ToList(), sites),
            lines = r.Lines.Where(l => l.ContractItemId == i.Id).OrderBy(l => l.Kind).ThenBy(l => l.LineNo).Select(LineView).ToList(),
            totals = TotalsView(ProjectRules.Sum(r.Lines.Where(l => l.ContractItemId == i.Id))),
        }).Where(g => g.lines.Count > 0).ToList();
        return new
        {
            certificate = Summary(r, c, names, invoice),
            contract = new { c.Id, c.No, c.Title, c.CustomerName },
            submittedBy = r.SubmittedBy is { } sb ? names.GetValueOrDefault(sb) : null,
            groups,
            trail = events.Select(e => new { e.At, e.Action, e.Note, e.LineId, line = r.Lines.FirstOrDefault(l => l.Id == e.LineId)?.Ref, e.Qty, e.Amount, by = e.ByName, e.OnBehalfOf, e.ByRole }),
            canEdit = r.Status != CertificateStatus.Approved && invoice is null,
            // can a customer invoice be drafted now: every line decided (approved or returned), at least one approved, not invoiced yet
            invoiceable = invoice is null && r.Lines.Any(l => l.Status == CertLineStatus.Approved) && !r.Lines.Any(l => l.Status is CertLineStatus.Draft or CertLineStatus.Submitted),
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
        // a contract with lump-sum / measured items may open a certificate with no trips: its progress claims are added next
        if (added.Count == 0 && !await db.ContractItems.AnyAsync(x => x.ContractId == c.Id && x.IsActive && (x.Unit == ItemUnit.Lump || x.Unit == ItemUnit.Measured)))
            throw new DomainException($"لا توجد أعمال منفذة غير مدرجة في مستخلص للعقد {c.No} في الفترة {i.PeriodFrom:yyyy-MM-dd} — {i.PeriodTo:yyyy-MM-dd}.");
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
        await EnsureNotInvoicedAsync(r);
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
        var invoiced = await db.Invoices.AnyAsync(x => x.CertificateId == r.Id);
        var release = l.Status == CertLineStatus.Returned && invoiced;
        if (l.Status != CertLineStatus.Draft && !release)
            throw new DomainException($"البند {l.Ref} {ProjectRules.Label(l.Status)}؛ لا يُحذف بعد إرساله" + (l.Status == CertLineStatus.Returned ? " (يُسحب البند المُعاد بعد فوترة المستخلص فقط)." : "."));
        if (invoiced && !release) throw new DomainException($"المستخلص {r.No} مفوتر؛ لا تتغير بنوده.");
        r.Lines.Remove(l); db.CertificateLines.Remove(l);
        Event(r, null, release ? "سحب بند مُعاد لمستخلص لاحق" : "حذف بند لم يُرسل", $"{l.Ref} · {l.Amount.ToString("#,0.00", CultureInfo.InvariantCulture)}" + (release ? $" · {l.ReturnReason}" : ""), a, await MeAsync(a));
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
        await EnsureNotInvoicedAsync(r);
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
            if (fix.Cumulative is { } cum)
            {
                if (l.Kind != CertLineKind.Progress) throw new DomainException($"البند {l.Ref} ليس مطالبة بنسبة إنجاز.");
                if (l.Status != CertLineStatus.Returned) throw new DomainException($"البند {l.Ref} ليس مُعادًا للاستكمال.");
                var it = await db.ContractItems.FirstAsync(x => x.Id == l.ContractItemId);
                SetProgress(l, it, await ApprovedProgressAsync(it.Id), cum);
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

    /// <summary>The owner's / consultant's decisions (Approve: Edit), line by line: approve (all or a smaller quantity, with a reason) or return with a reason.
    /// Staff decide on behalf of the reviewing party (named); a consultant account decides through its portal as itself (ProjectReview).</summary>
    [HttpPost("{id:guid}/decide")]
    public async Task<IActionResult> Decide(Guid id, CertificateDecide i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Approve, PermissionLevel.Edit);
        await new ProjectReview(db, audit).DecideAsync(a, id, i, consultant: false);
        return Ok(await DetailAsync(db, id));
    }

    /// <summary>
    /// «مطالبة بنسبة الإنجاز»: a draft line claiming the cumulative progress of a lump-sum item (percent) or a measured item (quantity) at the end of the
    /// period. Amount = (cumulative − approved before) × value / 100 (lump) or × unit price (measured); capped at 100% / the contracted quantity.
    /// One open claim per item: a new one waits until the previous is approved.
    /// </summary>
    [HttpPost("{id:guid}/progress")]
    public async Task<IActionResult> Progress(Guid id, ProgressClaim i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        await using var tx = await LockAsync(id);
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw new NotFoundException("المستخلص");
        if (r.Status == CertificateStatus.Approved) throw new DomainException($"المستخلص {r.No} معتمد بالكامل؛ أضف المطالبة في مستخلص جديد.");
        await EnsureNotInvoicedAsync(r);
        var it = await db.ContractItems.FirstOrDefaultAsync(x => x.Id == i.ContractItemId && x.ContractId == r.ContractId) ?? throw new NotFoundException("البند");
        if (!it.IsActive) throw new DomainException($"البند {it.Code} موقوف.");
        var open = await db.CertificateLines.Where(l => l.ContractItemId == it.Id && l.Kind == CertLineKind.Progress && l.Status != CertLineStatus.Approved)
            .Join(db.Certificates, l => l.CertificateId, c => c.Id, (l, c) => new { c.No, l.Status }).FirstOrDefaultAsync();
        if (open is not null) throw new DomainException($"للبند {it.Code} مطالبة إنجاز مفتوحة في المستخلص {open.No} ({ProjectRules.Label(open.Status)})؛ تُعتمد أولًا قبل مطالبة جديدة.");
        var l = new CertificateLine
        {
            CertificateId = r.Id, LineNo = r.Lines.Count == 0 ? 1 : r.Lines.Max(x => x.LineNo) + 1, ContractItemId = it.Id, Kind = CertLineKind.Progress,
            Ref = $"{it.Code}-{(it.Unit == ItemUnit.Lump ? "%" : "Q")}", WorkDate = r.PeriodTo,
        };
        SetProgress(l, it, await ApprovedProgressAsync(it.Id), i.Cumulative);
        if (!string.IsNullOrWhiteSpace(i.Note)) l.Description += " — " + i.Note.Trim();
        r.Lines.Add(l); db.CertificateLines.Add(l);
        var me = await MeAsync(a);
        Event(r, l, "مطالبة بنسبة الإنجاز", l.Description, a, me, l.Qty, l.Amount);
        audit.Write(a, "certificate", r.Id, "مطالبة بنسبة الإنجاز", $"{r.No}: {l.Description} · {l.Amount.ToString("#,0.00", CultureInfo.InvariantCulture)}");
        r.Status = ProjectRules.State(r.Lines, r.SubmittedAt != null);
        await SaveAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(await DetailAsync(db, r.Id));
    }

    /// <summary>Cumulative progress of an item approved so far (percent points or quantity).</summary>
    private Task<decimal> ApprovedProgressAsync(Guid itemId) =>
        db.CertificateLines.Where(l => l.ContractItemId == itemId && l.Kind == CertLineKind.Progress && l.Status == CertLineStatus.Approved).SumAsync(l => l.ApprovedQty ?? 0);

    private static void SetProgress(CertificateLine l, ContractItem it, decimal previous, decimal cumulative)
    {
        var (qty, price) = ProjectRules.Progress(it, previous, cumulative);
        var lump = it.Unit == ItemUnit.Lump;
        string N(decimal v) => ProjectAccess.Num(v) + (lump ? "%" : " " + ProjectRules.UnitLabel(it));
        (l.PrevProgress, l.CumProgress, l.Qty, l.UnitPrice, l.Amount) = (previous, cumulative, qty, price, ProjectRules.Amount(qty, price));
        l.Description = $"{it.Description} · {(lump ? "نسبة الإنجاز" : "الكمية المنفذة")} التراكمية {N(cumulative)} (السابق {N(previous)}، الحالي {N(qty)})";
    }

    private async Task EnsureNotInvoicedAsync(ProgressCertificate r)
    {
        if (await db.Invoices.Where(x => x.CertificateId == r.Id).Select(x => x.No).FirstOrDefaultAsync() is { } no)
            throw new DomainException($"المستخلص {r.No} مفوتر في الفاتورة {no}؛ لا تتغير بنوده. أضف الأعمال الجديدة في مستخلص جديد.");
    }

    /// <summary>«تصدير المستخلص»: one sheet in the customer's format (CertificateExport).</summary>
    [HttpGet("{id:guid}/export")]
    public async Task<IActionResult> Export(Guid id)
    {
        var a = await actor.GetAsync(); ProjectAccess.Read(a); a.Require(Section.Export, PermissionLevel.Edit);
        var (bytes, name) = await CertificateExport.BuildAsync(db, id);
        return File(bytes, CertificateExport.Mime, name);
    }

    internal static string Reviewer(ProgressCertificate r) => r.ReviewerName is null ? "المراجع" : r.ReviewerName + (r.ReviewerOrg is null ? "" : $" ({r.ReviewerOrg})");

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
