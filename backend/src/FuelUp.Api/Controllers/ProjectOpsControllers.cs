using System.ComponentModel.DataAnnotations;
using ClosedXML.Excel;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «المشاريع» (docs/PROJECTS.md), the second batch: the customer invoice from an approved certificate, the downtime log («سجل التوقف») and the
// project cost center («مركز تكلفة المشروع»).

public record DowntimeInput(Guid ContractId, DateTimeOffset Start, DateTimeOffset? End, DowntimeSubject Subject, [Required, StringLength(100, MinimumLength = 2)] string SubjectName,
    Guid? VehicleId, DowntimeReason Reason, [StringLength(500)] string? ReasonText, [Range(typeof(decimal), "0", "10000000")] decimal EstimatedCost, Guid? TripId);

/// <summary>«فاتورة المستخلص»: the customer invoice draft from an approved certificate (Costs: Edit). See <see cref="InvoiceService.DraftFromCertificateAsync"/>.</summary>
[ApiController, Route("api/certificates/{id:guid}/invoice"), Module(Modules.Projects)]
public class CertificateInvoiceController(FuelUpDb db, ActorAccessor actor, InvoiceService invoices) : ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Draft(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.Edit);
        var inv = await invoices.DraftFromCertificateAsync(a, id);
        var names = await db.Users.Where(u => u.Id == inv.CreatedBy).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var no = await db.Certificates.Where(c => c.Id == id).Select(c => c.No).FirstAsync();
        return Ok(InvoiceService.View(inv, names, null, no));
    }
}

internal static class DowntimeAccess
{
    /// <summary>Read: the project side (Sales or Approve) or operations (Ops view). Write: Sales: Edit or Ops: Edit (as change orders).</summary>
    public static void Read(Actor a) { if (!a.Can(Section.Sales) && !a.Can(Section.Approve) && !a.Can(Section.Ops)) throw new ForbiddenException(); }
    public static void Edit(Actor a) { if (!a.Can(Section.Sales, PermissionLevel.Edit) && !a.Can(Section.Ops, PermissionLevel.Edit)) throw new ForbiddenException(); }
    public static void Excel(Actor a) => a.Require(Section.Export, PermissionLevel.Edit);
    public const string OwnerType = "downtime";
}

/// <summary>
/// «سجل التوقف»: stops of a project's teams and equipment with their reason and estimated cost, optionally the trip held up and an attachment
/// (photo or PDF). The report ranks the reasons (how often, hours, cost) and totals hours and cost per project contract (Excel too).
/// </summary>
[ApiController, Route("api/downtime"), Module(Modules.Projects)]
public class DowntimeController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, FileStore store, SecurityEvents events) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? contractId, [FromQuery] DowntimeReason? reason, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var a = await actor.GetAsync(); DowntimeAccess.Read(a);
        var rows = await Query(contractId, reason, from, to).OrderByDescending(x => x.Start).Take(1000).ToListAsync();
        return Ok(await ViewsAsync(rows));
    }

    private IQueryable<DowntimeEntry> Query(Guid? contractId, DowntimeReason? reason, DateOnly? from, DateOnly? to)
    {
        var q = db.Downtime.AsQueryable();
        if (contractId is { } c) q = q.Where(x => x.ContractId == c);
        if (reason is { } r) q = q.Where(x => x.Reason == r);
        var (fs, te) = KsaPeriod.Bounds(from, to);
        if (fs != null) q = q.Where(x => x.Start >= fs);
        if (te != null) q = q.Where(x => x.Start < te);
        return q;
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); DowntimeAccess.Read(a);
        var x = await db.Downtime.FirstOrDefaultAsync(d => d.Id == id) ?? throw new NotFoundException("التوقف");
        var files = await db.Attachments.Where(f => f.OwnerType == DowntimeAccess.OwnerType && f.OwnerId == id).OrderBy(f => f.UploadedAt).ToListAsync();
        var names = await ProjectAccess.NamesAsync(db, files.Select(f => (Guid?)f.ByUserId));
        return Ok(new { entry = (await ViewsAsync([x]))[0], files = files.Select(f => new { f.Id, f.FileName, f.ContentType, f.Size, f.UploadedAt, by = names.GetValueOrDefault(f.ByUserId) }) });
    }

    private async Task<List<object>> ViewsAsync(List<DowntimeEntry> rows)
    {
        var cids = rows.Select(r => r.ContractId).Distinct().ToList();
        var contracts = await db.Contracts.Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var names = await ProjectAccess.NamesAsync(db, rows.Select(r => (Guid?)r.CreatedBy));
        var ids = rows.Select(r => r.Id).ToList();
        var files = await db.Attachments.Where(f => f.OwnerType == DowntimeAccess.OwnerType && ids.Contains(f.OwnerId)).GroupBy(f => f.OwnerId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var now = DateTimeOffset.UtcNow;
        return rows.Select(r => (object)new
        {
            r.Id, r.No, r.ContractId, contractNo = contracts.GetValueOrDefault(r.ContractId)?.No, contractTitle = contracts.GetValueOrDefault(r.ContractId)?.Title,
            r.Start, r.End, open = r.End is null, hours = ProjectRules.Hours(r.Start, r.End, now), subject = r.Subject, subjectLabel = ProjectRules.Label(r.Subject), r.SubjectName, r.VehicleId,
            reason = r.Reason, reasonLabel = ProjectRules.Label(r.Reason), r.ReasonText, r.EstimatedCost, r.TripId, r.TripNo, r.CreatedAt, createdBy = names.GetValueOrDefault(r.CreatedBy),
            files = files.GetValueOrDefault(r.Id),
        }).ToList();
    }

    [HttpPost] public Task<IActionResult> Add(DowntimeInput i) => Save(null, i);
    [HttpPut("{id:guid}")] public Task<IActionResult> Update(Guid id, DowntimeInput i) => Save(id, i);

    private async Task<IActionResult> Save(Guid? id, DowntimeInput i)
    {
        var a = await actor.GetAsync(); DowntimeAccess.Edit(a);
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == i.ContractId) ?? throw new NotFoundException("العقد");
        if (i.End is { } e && e < i.Start) throw new DomainException("نهاية التوقف قبل بدايته.");
        if (i.Start > DateTimeOffset.UtcNow.AddMinutes(10)) throw new DomainException("بداية التوقف في المستقبل.");
        if (!Enum.IsDefined(i.Reason) || !Enum.IsDefined(i.Subject)) throw new DomainException("سبب أو نوع غير معروف.");
        if (i.Reason == DowntimeReason.Other && string.IsNullOrWhiteSpace(i.ReasonText)) throw new DomainException("اكتب سبب التوقف («أخرى»).");
        await Refs.EnsureAsync<Vehicle>(db, i.VehicleId, "الشاحنة");
        Trip? trip = null;
        if (i.TripId is { } tid)
        {
            trip = await db.Trips.FirstOrDefaultAsync(t => t.Id == tid) ?? throw new NotFoundException("الرحلة");
            if (trip.OrderId is not { } oid || !await db.Orders.AnyAsync(o => o.Id == oid && o.ContractId == c.Id)) throw new DomainException($"الرحلة {trip.No} ليست من طلبات العقد {c.No}.");
        }
        var x = id is { } xid ? await db.Downtime.FirstOrDefaultAsync(d => d.Id == xid) ?? throw new NotFoundException("التوقف")
            : new DowntimeEntry { No = await DocNumbers.NextAsync(db, "DT"), CreatedBy = a.UserId };
        var before = id is null ? null : $"{Ksa.Text(x.Start)} ← {Ksa.Text(x.End)} · {ProjectRules.Label(x.Reason)} · {x.EstimatedCost:#,0.00}";
        (x.ContractId, x.Start, x.End, x.Subject, x.SubjectName, x.VehicleId, x.Reason, x.ReasonText, x.EstimatedCost, x.TripId, x.TripNo) =
            (c.Id, i.Start, i.End, i.Subject, i.SubjectName.Trim(), i.VehicleId, i.Reason, string.IsNullOrWhiteSpace(i.ReasonText) ? null : i.ReasonText.Trim(), InvoiceMath.Round(i.EstimatedCost), trip?.Id, trip?.No);
        if (id is null) db.Downtime.Add(x);
        var after = $"{Ksa.Text(x.Start)} ← {Ksa.Text(x.End)} · {ProjectRules.Label(x.Reason)} · {x.EstimatedCost:#,0.00}";
        audit.Write(a, "contract", c.Id, id is null ? "تسجيل توقف" : "تعديل توقف", $"{x.No} · {ProjectRules.Label(x.Subject)} «{x.SubjectName}» · {after}" + (x.ReasonText is null ? "" : " — " + x.ReasonText), before, after);
        await db.SaveChangesAsync();
        return Ok((await ViewsAsync([x]))[0]);
    }

    /// <summary>Attachment of a stop (a photo of the breakdown, the client's letter): image or PDF ≤ 10 MB, type checked from its bytes.</summary>
    [HttpPost("{id:guid}/files"), RequestSizeLimit(AttachmentsController.MaxBytes + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = AttachmentsController.MaxBytes + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Upload(Guid id, [FromForm] IFormFile file)
    {
        var a = await actor.GetAsync(); DowntimeAccess.Edit(a);
        var x = await db.Downtime.FirstOrDefaultAsync(d => d.Id == id) ?? throw new NotFoundException("التوقف");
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
        var att = new Attachment
        {
            OwnerType = DowntimeAccess.OwnerType, OwnerId = id, Kind = "downtime", FileName = safeName, ContentType = contentType, Size = bytes.Length, Sha256 = sha, StoragePath = path,
            UploadedAt = DateTimeOffset.UtcNow, FromGallery = true, ByUserId = a.UserId,
        };
        db.Attachments.Add(att);
        audit.Write(a, "contract", x.ContractId, "إرفاق مستند بالتوقف", $"{x.No} · {safeName}");
        await db.SaveChangesAsync();
        return Ok(new { att.Id, att.FileName, att.ContentType, att.Size, att.UploadedAt });
    }

    [HttpGet("{id:guid}/files/{fileId:guid}")]
    public async Task<IActionResult> Download(Guid id, Guid fileId)
    {
        var a = await actor.GetAsync(); DowntimeAccess.Read(a);
        var att = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == fileId && x.OwnerType == DowntimeAccess.OwnerType && x.OwnerId == id) ?? throw new NotFoundException("الملف");
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType, att.ContentType.StartsWith("image/") ? null : $"{att.Id:N}{Path.GetExtension(att.StoragePath)}");
    }

    /// <summary>
    /// «تقرير التوقف»: the reasons ranked by how often they stopped work (count, hours, estimated cost, share of hours) and the totals per project
    /// contract, for the period (by the start, KSA days). An open stop counts its hours up to now. Excel with format=xlsx (Export: Edit).
    /// </summary>
    [HttpGet("report")]
    public async Task<IActionResult> Report([FromQuery] Guid? contractId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); DowntimeAccess.Read(a);
        if (format == "xlsx") DowntimeAccess.Excel(a);
        var rows = await Query(contractId, null, from, to).OrderBy(x => x.Start).ToListAsync();
        var now = DateTimeOffset.UtcNow;
        var cids = rows.Select(r => r.ContractId).Distinct().ToList();
        var contracts = await db.Contracts.Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var totalHours = rows.Sum(r => ProjectRules.Hours(r.Start, r.End, now));
        var reasons = rows.GroupBy(r => r.Reason).Select(g =>
        {
            var h = g.Sum(r => ProjectRules.Hours(r.Start, r.End, now));
            return new { reason = g.Key, label = ProjectRules.Label(g.Key), count = g.Count(), hours = h, cost = g.Sum(r => r.EstimatedCost), share = totalHours == 0 ? 0 : Math.Round(h / totalHours * 100, 1),
                details = g.Where(r => r.ReasonText != null).Select(r => r.ReasonText!).Distinct().Take(5).ToList() };
        }).OrderByDescending(x => x.count).ThenByDescending(x => x.hours).ToList();
        var perContract = rows.GroupBy(r => r.ContractId).Select(g => new
        {
            contractId = g.Key, contractNo = contracts.GetValueOrDefault(g.Key)?.No, contractTitle = contracts.GetValueOrDefault(g.Key)?.Title, customer = contracts.GetValueOrDefault(g.Key)?.CustomerName,
            count = g.Count(), open = g.Count(r => r.End is null), hours = g.Sum(r => ProjectRules.Hours(r.Start, r.End, now)), cost = g.Sum(r => r.EstimatedCost),
            topReason = g.GroupBy(r => r.Reason).OrderByDescending(x => x.Count()).Select(x => ProjectRules.Label(x.Key)).First(),
        }).OrderByDescending(x => x.hours).ToList();
        var summary = new { count = rows.Count, open = rows.Count(r => r.End is null), hours = totalHours, cost = rows.Sum(r => r.EstimatedCost) };
        if (format != "xlsx") return Ok(new { summary, reasons, contracts = perContract });

        using var wb = new XLWorkbook();
        var w1 = Sheet(wb, "الأسباب", ["السبب", "عدد مرات التوقف", "الساعات", "نسبة الساعات %", "التكلفة التقديرية", "تفاصيل"]);
        var n = 2;
        foreach (var r in reasons) Row(w1, n++, [r.label, r.count, r.hours, r.share, r.cost, string.Join("، ", r.details)]);
        Row(w1, n, ["الإجمالي", summary.count, summary.hours, 100m, summary.cost, null]); w1.Row(n).Style.Font.Bold = true;
        var w2 = Sheet(wb, "حسب العقد", ["العقد", "العنوان", "العميل", "عدد مرات التوقف", "مفتوح", "الساعات", "التكلفة التقديرية", "أكثر الأسباب"]);
        n = 2;
        foreach (var r in perContract) Row(w2, n++, [r.contractNo, r.contractTitle, r.customer, r.count, r.open, r.hours, r.cost, r.topReason]);
        var w3 = Sheet(wb, "السجل", ["الرقم", "العقد", "البداية (السعودية)", "النهاية (السعودية)", "الساعات", "النوع", "الفريق / المعدة", "السبب", "التفاصيل", "التكلفة التقديرية", "الرحلة"]);
        n = 2;
        foreach (var r in rows)
            Row(w3, n++, [r.No, contracts.GetValueOrDefault(r.ContractId)?.No, Ksa.Text(r.Start), r.End is null ? "مفتوح" : Ksa.Text(r.End), ProjectRules.Hours(r.Start, r.End, now),
                ProjectRules.Label(r.Subject), r.SubjectName, ProjectRules.Label(r.Reason), r.ReasonText, r.EstimatedCost, r.TripNo]);
        foreach (var w in new[] { w1, w2, w3 }) w.Columns().AdjustToContents();
        await using var ms = new MemoryStream(); wb.SaveAs(ms);
        return File(ms.ToArray(), CertificateExport.Mime, $"downtime-{Ksa.Day(now):yyyyMMdd}.xlsx");
    }

    internal static IXLWorksheet Sheet(XLWorkbook wb, string name, string[] head)
    {
        var ws = wb.AddWorksheet(name); ws.RightToLeft = true;
        for (var k = 0; k < head.Length; k++) ws.Cell(1, k + 1).Value = head[k];
        ws.Row(1).Style.Font.Bold = true; ws.Row(1).Style.Fill.BackgroundColor = XLColor.FromHtml("#E8EEF7");
        return ws;
    }

    internal static void Row(IXLWorksheet ws, int n, object?[] v)
    {
        for (var k = 0; k < v.Length; k++)
        {
            var c = ws.Cell(n, k + 1);
            c.Value = v[k] switch { null => Blank.Value, decimal d => d, int i => i, double x => x, string s => s, var o => o.ToString() };
            if (v[k] is decimal) c.Style.NumberFormat.Format = "#,##0.##";
        }
    }
}

/// <summary>
/// «مركز تكلفة المشروع»: one page per project contract — its trips with revenue and costs (carrier bill, diesel, driver allowance, other; each figure
/// recorded or estimated, from <see cref="ProfitService"/>), the fuel issued from the project's site tanks (per equipment), the downtime cost, and the
/// certificates with what is approved, invoiced and collected (plus the order invoices of the contract). Costs: View; Excel also Export: Edit.
/// </summary>
[ApiController, Route("api/projects"), Module(Modules.Projects)]
public class CostCenterController(FuelUpDb db, ActorAccessor actor, ProfitService profit) : ControllerBase
{
    /// <summary>Every project contract (a contract with items) with its headline numbers, for the list page.</summary>
    [HttpGet("cost-centers")]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var withItems = db.ContractItems.Select(i => i.ContractId);
        var contracts = await db.Contracts.Where(c => withItems.Contains(c.Id) || db.Orders.Any(o => o.ContractId == c.Id)).OrderByDescending(c => c.CreatedAt).Take(ExportMode.Cap(HttpContext, 200)).ToListAsync();
        var list = new List<object>();
        foreach (var c in contracts)
        {
            var d = await BuildAsync(c, null, null);
            list.Add(new { c.Id, c.No, c.Title, c.CustomerName, status = c.Status, statusLabel = LogisticsLabels.Contract(c.Status), d.Summary });
        }
        return Ok(list);
    }

    [HttpGet("{contractId:guid}/cost-center")]
    public async Task<IActionResult> Get(Guid contractId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        if (format == "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == contractId) ?? throw new NotFoundException("العقد");
        var d = await BuildAsync(c, from, to);
        if (format != "xlsx")
            return Ok(new { contract = new { c.Id, c.No, c.Title, c.CustomerName, c.From, c.To, statusLabel = LogisticsLabels.Contract(c.Status) }, from, to, d.Summary, d.Trips, d.Fuel, d.Downtime, d.Certificates, d.OrderInvoices });
        return File(Excel(c, from, to, d), CertificateExport.Mime, $"cost-center-{c.No}-{Ksa.Day(DateTimeOffset.UtcNow):yyyyMMdd}.xlsx");
    }

    public record CostSummary(int Trips, decimal TripRevenue, decimal OtherRevenue, decimal Revenue, decimal CarrierCost, decimal Diesel, decimal Allowance, decimal OtherCost, decimal TripCosts,
        decimal DowntimeCost, decimal DowntimeHours, decimal TotalCost, decimal Profit, decimal? Margin, bool Estimated, decimal FuelIssued,
        decimal CertClaimed, decimal CertApproved, decimal Invoiced, decimal Collected, decimal Outstanding);
    public record TripRow(Guid TripId, string TripNo, string Date, string Status, string Site, string? OrderNo, string? Carrier, decimal Qty, Figure Revenue, Figure CarrierCost, Figure Diesel,
        Figure Allowance, decimal OtherCost, decimal Costs, decimal Profit);
    public record FuelRow(string Site, string Tank, string Equipment, int Issues, decimal Liters, string? LastAt);
    public record DowntimeRow(string Reason, int Count, decimal Hours, decimal Cost);
    public record CertRow(Guid Id, string No, DateOnly PeriodFrom, DateOnly PeriodTo, string Status, decimal Claimed, decimal Approved, string? InvoiceNo, string? InvoiceStatus, decimal Invoiced, decimal Collected);
    public record InvoiceRow(Guid Id, string No, string? OrderNo, string Status, decimal Total, decimal Collected);
    public record Data(CostSummary Summary, List<TripRow> Trips, List<FuelRow> Fuel, List<DowntimeRow> Downtime, List<CertRow> Certificates, List<InvoiceRow> OrderInvoices);

    private async Task<Data> BuildAsync(Contract c, DateOnly? from, DateOnly? to)
    {
        var orders = await db.Orders.Where(o => o.ContractId == c.Id).ToListAsync();
        var oids = orders.Select(o => o.Id).ToList();
        var (rows, _) = await profit.BuildAsync(new ProfitFilter(from, to, null, null, null, null, oids));
        var others = (TripProfit r) => r.Toll.Amount + r.Waiting.Amount + r.Other.Amount;
        var trips = rows.Select(r => new TripRow(r.TripId, r.TripNo, r.Date, r.Status, r.Customer, r.OrderNo, r.Carrier, r.Qty, r.Revenue, r.CarrierCost, r.Fuel, r.Allowance, others(r), r.Costs, r.Profit)).ToList();

        // the project's sites: the contract's customer, its items' delivery sites and its orders' sites; fuel issued from their tanks
        var siteIds = (await db.ContractItems.Where(i => i.ContractId == c.Id && i.SiteId != null).Select(i => i.SiteId!.Value).ToListAsync())
            .Concat(orders.Select(o => o.CustomerId)).Append(c.CustomerId).Distinct().ToList();
        var tanks = await db.SiteTanks.Where(t => siteIds.Contains(t.CustomerId)).ToDictionaryAsync(t => t.Id);
        var tids = tanks.Keys.ToList();
        var siteNames = await db.Customers.Where(s => siteIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name + " — " + s.Site);
        var (fs, te) = KsaPeriod.Bounds(from, to);
        var mq = db.TankMovements.Where(m => tids.Contains(m.TankId) && m.Kind == TankMovementKind.Issue);
        if (fs != null) mq = mq.Where(m => m.At >= fs);
        if (te != null) mq = mq.Where(m => m.At < te);
        var issues = await mq.ToListAsync();
        var fuel = issues.GroupBy(m => new { m.TankId, Equipment = string.IsNullOrWhiteSpace(m.Equipment) ? "غير محددة" : m.Equipment.Trim() })
            .Select(g => new FuelRow(siteNames.GetValueOrDefault(tanks[g.Key.TankId].CustomerId) ?? "", tanks[g.Key.TankId].Name, g.Key.Equipment, g.Count(), g.Sum(m => -m.Qty), Ksa.Text(g.Max(m => m.At))))
            .OrderByDescending(x => x.Liters).ToList();

        var dq = db.Downtime.Where(x => x.ContractId == c.Id);
        if (fs != null) dq = dq.Where(x => x.Start >= fs);
        if (te != null) dq = dq.Where(x => x.Start < te);
        var stops = await dq.ToListAsync();
        var now = DateTimeOffset.UtcNow;
        var downtime = stops.GroupBy(s => s.Reason).Select(g => new DowntimeRow(ProjectRules.Label(g.Key), g.Count(), g.Sum(s => ProjectRules.Hours(s.Start, s.End, now)), g.Sum(s => s.EstimatedCost)))
            .OrderByDescending(x => x.Cost).ToList();

        var cq = db.Certificates.Include(x => x.Lines).Where(x => x.ContractId == c.Id);
        if (from is { } f) cq = cq.Where(x => x.PeriodTo >= f);
        if (to is { } t) cq = cq.Where(x => x.PeriodTo <= t);
        var certs = await cq.OrderBy(x => x.PeriodFrom).ToListAsync();
        var certInv = await CertificatesController.InvoicesOfAsync(db, certs.Select(x => x.Id));
        var certRows = certs.Select(x =>
        {
            var s = ProjectRules.Sum(x.Lines); var inv = certInv.GetValueOrDefault(x.Id);
            return new CertRow(x.Id, x.No, x.PeriodFrom, x.PeriodTo, ProjectRules.Label(x.Status), s.Claimed, s.Approved, inv?.No, inv?.StatusLabel, inv?.Total ?? 0, inv?.Collected ?? 0);
        }).ToList();
        // approved certificate work that is not a trip (change orders, progress claims) is project revenue too
        var otherRevenue = certs.SelectMany(x => x.Lines).Where(l => l.Status == CertLineStatus.Approved && l.TripId == null).Sum(l => l.ApprovedAmount ?? 0);

        var iq = db.Invoices.Where(i => i.OrderId != null && oids.Contains(i.OrderId.Value));
        if (fs != null) iq = iq.Where(i => i.CreatedAt >= fs);
        if (te != null) iq = iq.Where(i => i.CreatedAt < te);
        var orderInvs = await iq.OrderBy(i => i.CreatedAt).ToListAsync();
        var oiIds = orderInvs.Select(i => i.Id).ToList();
        var paid = await db.Payments.Where(p => p.Kind == "invoice" && oiIds.Contains(p.DocId)).GroupBy(p => p.DocId).Select(g => new { g.Key, s = g.Sum(p => p.Amount) }).ToDictionaryAsync(x => x.Key, x => x.s);
        var orderNos = orders.ToDictionary(o => o.Id, o => o.No);
        var invRows = orderInvs.Select(i => new InvoiceRow(i.Id, i.No, i.OrderId is { } o ? orderNos.GetValueOrDefault(o) : null, i.Status == InvoiceStatus.Issued ? "صادرة" : "مسودة", i.Total, paid.GetValueOrDefault(i.Id))).ToList();

        var tripRevenue = rows.Sum(r => r.Revenue.Amount);
        var revenue = tripRevenue + otherRevenue;
        var tripCosts = rows.Sum(r => r.Costs);
        var dcost = stops.Sum(s => s.EstimatedCost);
        var totalCost = tripCosts + dcost;
        var invoiced = certRows.Where(x => x.InvoiceStatus == "صادرة").Sum(x => x.Invoiced) + invRows.Where(x => x.Status == "صادرة").Sum(x => x.Total);   // issued invoices only
        var collected = certRows.Sum(x => x.Collected) + invRows.Sum(x => x.Collected);
        var summary = new CostSummary(rows.Count, tripRevenue, otherRevenue, revenue, rows.Sum(r => r.CarrierCost.Amount), rows.Sum(r => r.Fuel.Amount), rows.Sum(r => r.Allowance.Amount),
            rows.Sum(others), tripCosts, dcost, stops.Sum(s => ProjectRules.Hours(s.Start, s.End, now)), totalCost, revenue - totalCost,
            revenue == 0 ? null : Math.Round((revenue - totalCost) / revenue * 100, 1), rows.Any(r => r.Estimated) || dcost > 0, fuel.Sum(x => x.Liters),
            certRows.Sum(x => x.Claimed), certRows.Sum(x => x.Approved), invoiced, collected, invoiced - collected);
        return new Data(summary, trips, fuel, downtime, certRows, invRows);
    }

    private static byte[] Excel(Contract c, DateOnly? from, DateOnly? to, Data d)
    {
        using var wb = new XLWorkbook();
        var s = d.Summary;
        var w0 = DowntimeController.Sheet(wb, "الخلاصة", ["البند", "المبلغ"]);
        var n = 2;
        (string, object?)[] facts =
        [
            ("العقد", $"{c.No} — {c.Title}"), ("العميل", c.CustomerName), ("الفترة", from is null && to is null ? "كل المدة" : $"{from:yyyy-MM-dd} — {to:yyyy-MM-dd}"),
            ("عدد الرحلات", s.Trips), ("إيراد الرحلات", s.TripRevenue), ("أوامر التغيير وبنود الإنجاز المعتمدة", s.OtherRevenue), ("إجمالي الإيراد", s.Revenue),
            ("تكلفة الناقلين", s.CarrierCost), ("الديزل", s.Diesel), ("مستحقات السائقين", s.Allowance), ("تكاليف أخرى للرحلات", s.OtherCost), ("تكلفة التوقف (تقديرية)", s.DowntimeCost),
            ("إجمالي التكلفة", s.TotalCost), ("صافي المشروع", s.Profit), ("الهامش %", s.Margin), ("الوقود المصروف من خزانات الموقع (لتر)", s.FuelIssued), ("ساعات التوقف", s.DowntimeHours),
            ("المطالب في المستخلصات", s.CertClaimed), ("المعتمد في المستخلصات", s.CertApproved), ("المفوتر", s.Invoiced), ("المحصّل", s.Collected), ("المتبقي للتحصيل", s.Outstanding),
        ];
        foreach (var (k, v) in facts) DowntimeController.Row(w0, n++, [k, v]);
        var w1 = DowntimeController.Sheet(wb, "الرحلات", ["الرحلة", "التاريخ (السعودية)", "الحالة", "الموقع", "الطلب", "الناقل", "الكمية", "الإيراد", "مصدر الإيراد", "تكلفة الناقل", "الديزل", "مستحق السائق", "أخرى", "إجمالي التكلفة", "الربح"]);
        n = 2;
        var est = XLColor.FromHtml("#FFF4CC");
        foreach (var t in d.Trips)
        {
            DowntimeController.Row(w1, n, [t.TripNo, t.Date, t.Status, t.Site, t.OrderNo, t.Carrier, t.Qty, t.Revenue.Amount, t.Revenue.Source ?? t.Revenue.Basis, t.CarrierCost.Amount, t.Diesel.Amount, t.Allowance.Amount, t.OtherCost, t.Costs, t.Profit]);
            (int Col, Figure F)[] figs = [(8, t.Revenue), (10, t.CarrierCost), (11, t.Diesel), (12, t.Allowance)];
            foreach (var (col, f) in figs) if (f.Basis == "estimated") w1.Cell(n, col).Style.Fill.BackgroundColor = est;   // estimates shaded, as in the profit reports
            n++;
        }
        var w2 = DowntimeController.Sheet(wb, "صرف الوقود", ["الموقع", "الخزان", "المعدة", "مرات الصرف", "اللترات", "آخر صرف"]);
        n = 2;
        foreach (var f in d.Fuel) DowntimeController.Row(w2, n++, [f.Site, f.Tank, f.Equipment, f.Issues, f.Liters, f.LastAt]);
        var w3 = DowntimeController.Sheet(wb, "التوقف", ["السبب", "عدد مرات التوقف", "الساعات", "التكلفة التقديرية"]);
        n = 2;
        foreach (var x in d.Downtime) DowntimeController.Row(w3, n++, [x.Reason, x.Count, x.Hours, x.Cost]);
        var w4 = DowntimeController.Sheet(wb, "المستخلصات والفواتير", ["المستند", "الفترة / الطلب", "الحالة", "المطالب", "المعتمد", "الفاتورة", "حالة الفاتورة", "المفوتر", "المحصّل"]);
        n = 2;
        foreach (var x in d.Certificates) DowntimeController.Row(w4, n++, [x.No, $"{x.PeriodFrom:yyyy-MM-dd} — {x.PeriodTo:yyyy-MM-dd}", x.Status, x.Claimed, x.Approved, x.InvoiceNo, x.InvoiceStatus, x.Invoiced, x.Collected]);
        foreach (var x in d.OrderInvoices) DowntimeController.Row(w4, n++, [x.No, x.OrderNo, "فاتورة طلب", null, null, x.No, x.Status, x.Total, x.Collected]);
        foreach (var w in new[] { w0, w1, w2, w3, w4 }) w.Columns().AdjustToContents();
        using var ms = new MemoryStream(); wb.SaveAs(ms);
        return ms.ToArray();
    }
}
