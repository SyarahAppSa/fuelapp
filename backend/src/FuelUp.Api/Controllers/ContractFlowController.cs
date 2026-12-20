using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «تفاصيل العقد» (one page for sales and project contracts): terms, contracting modes and their usage, versions with the approval / signing flow,
// history, tariffs, items (project) and invoices — in ONE call, so the page does not fan out into many requests (rate limiter).
// Reading: Sales: View. Flow steps and files: Sales: Edit; the internal approval is by another Sales: Edit user than the author.

[ApiController, Route("api/contracts"), Module(Modules.Logistics, Modules.Projects)]
public class ContractFlowController(FuelUpDb db, ActorAccessor actor, ContractService svc, FileStore store, SecurityEvents events) : ControllerBase
{
    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id, [FromQuery] DateOnly? weekOf)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.View);
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العقد");
        var versions = await svc.VersionsAsync(c);
        if (db.ChangeTracker.HasChanges()) await db.SaveChangesAsync();   // baseline version of a contract made before versions existed
        var vids = versions.Select(v => v.Id).ToList();
        var files = await db.Attachments.Where(f => f.OwnerType == ContractService.FileOwner && vids.Contains(f.OwnerId)).OrderBy(f => f.UploadedAt).ToListAsync();
        var history = await db.ContractEvents.Where(e => e.ContractId == id).OrderByDescending(e => e.At).Take(ExportMode.Cap(HttpContext, 300)).ToListAsync();
        var names = await ProjectAccess.NamesAsync(db, versions.SelectMany(v => new[] { (Guid?)v.CreatedBy, v.LastEditedBy, v.SubmittedBy, v.ApprovedBy, v.SentBy, v.SignedRecordedBy })
            .Concat(files.Select(f => (Guid?)f.ByUserId)).Concat(history.Select(h => (Guid?)h.UserId)));
        string? N(Guid? u) => u is { } x ? names.GetValueOrDefault(x) : null;
        var tariffs = await db.Tariffs.CountAsync(t => t.ContractId == id && t.IsActive);
        var items = await db.ContractItems.CountAsync(i => i.ContractId == id);
        var orders = await db.Orders.Where(o => o.ContractId == id).OrderByDescending(o => o.CreatedAt).Take(ExportMode.Cap(HttpContext, 100))
            .Select(o => new { o.Id, o.No, o.CustomerName, o.Site, o.QtyRequested, o.Status, o.CreatedAt }).ToListAsync();
        var open = ContractService.Open(versions);
        var live = ContractService.InForce(versions);
        var canEdit = a.Can(Section.Sales, PermissionLevel.Edit);

        object? invoices = null;
        if (a.Can(Section.Costs))
        {
            var oids = await db.Orders.Where(o => o.ContractId == id).Select(o => (Guid?)o.Id).ToListAsync();
            var cerIds = await db.Certificates.Where(c => c.ContractId == id).Select(c => (Guid?)c.Id).ToListAsync();
            var rows = await InvoiceBook.RowsAsync(db, db.Invoices.Where(i => i.ContractId == id || oids.Contains(i.OrderId) || cerIds.Contains(i.CertificateId)));
            invoices = new { rows = rows.Select(InvoiceBook.View), totals = InvoiceBook.Totals(rows) };
        }
        var sorted = versions.OrderBy(v => v.No).ToList();
        return Ok(new
        {
            contract = new
            {
                c.Id, c.No, c.CustomerId, c.CustomerName, c.Title, c.From, c.To, c.PaymentDays, status = c.Status, statusLabel = LogisticsLabels.Contract(c.Status), c.SupportTerms, c.Notes,
                c.CreatedAt, createdBy = N(c.CreatedBy), inForce = ContractsController.InForce(c, ContractsController.Today()), version = c.CurrentVersion,
                c.BundleUnit, c.BundleQty, c.BundleFrom, c.BundleTo, c.BundlePrice, c.WeeklyTrips, c.Allocations, tariffs, items, isProject = items > 0,
            },
            inForceVersion = live?.No, openVersion = open?.No,
            // the version in force (its terms are the contract's own fields above): «تنزيل» / «طباعة» of the current version
            current = live is { } lv ? new { lv.No, statusLabel = ContractRules.Label(lv.Status), lv.Tariffs, lv.SignedOn, lv.SignedByName, lv.SignedByTitle, lv.ApprovedAt } : null,
            versions = sorted.OrderByDescending(v => v.No).Select(v => new
            {
                v.No, status = v.Status, statusLabel = ContractRules.Label(v.Status), v.Terms, v.Tariffs, v.ChangeNote,
                diff = ContractRules.Diff(sorted.LastOrDefault(p => p.No < v.No && p.Status is ContractVersionStatus.Signed or ContractVersionStatus.Superseded)?.Terms, v.Terms),
                v.CreatedAt, createdBy = N(v.CreatedBy), lastEditedBy = N(v.LastEditedBy), v.SubmittedAt, submittedBy = N(v.SubmittedBy), v.ApprovedAt, approvedBy = N(v.ApprovedBy),
                v.SentAt, sentBy = N(v.SentBy), v.SentTo, v.SentVia, v.ExternalRef, v.SignedOn, v.SignedByName, v.SignedByTitle, v.SignedAttachmentId, v.SignedRecordedAt, signedRecordedBy = N(v.SignedRecordedBy),
                v.Direct, v.SupersededAt,
                files = files.Where(f => f.OwnerId == v.Id).Select(f => new { f.Id, f.Kind, f.FileName, f.ContentType, f.Size, f.UploadedAt, by = N(f.ByUserId) }),
                // the approver must be someone else than the author: the page offers «اعتماد» only to such a user
                canApprove = canEdit && v.Status == ContractVersionStatus.Submitted && !ContractRules.SameAuthor(v, a.UserId),
            }),
            history = history.Select(h => new { h.At, h.VersionNo, h.Action, h.Note, by = N(h.UserId) }),
            usage = await svc.UsageAsync(c, weekOf),
            orders = orders.Select(o => new { o.Id, o.No, o.CustomerName, o.Site, o.QtyRequested, status = o.Status, statusLabel = OrderRules.StatusLabel(o.Status), o.CreatedAt }),
            invoices,
            signature = new { provider = "manual", note = "لا يوجد ربط توقيع إلكتروني؛ يُسلَّم الإصدار للعميل يدويًا وتُرفع نسخته الموقعة (PDF)." },
        });
    }

    /// <summary>Weekly reservation and bundle usage for another week (week navigation on the page).</summary>
    [HttpGet("{id:guid}/usage"), Module(Modules.Logistics)]
    public async Task<IActionResult> Usage(Guid id, [FromQuery] DateOnly? weekOf)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.View);
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العقد");
        return Ok(await svc.UsageAsync(c, weekOf) ?? new { bundle = (object?)null, weekly = (object?)null });
    }

    /// <summary>Would new work (trips / litres) exceed the contract's bundle? Used by the quote and order screens before converting or linking.</summary>
    [HttpGet("{id:guid}/bundle-check"), Module(Modules.Logistics)]
    public async Task<IActionResult> BundleCheck(Guid id, [FromQuery] int trips = 1, [FromQuery] decimal liters = 0)
    {
        var a = await actor.GetAsync(); if (!a.Can(Section.Sales) && !a.Can(Section.Ops)) a.Require(Section.Sales, PermissionLevel.View);
        if (!await db.Contracts.AnyAsync(x => x.Id == id)) throw new NotFoundException("العقد");
        var w = await svc.BundleWarningAsync(id, trips, liters);
        return Ok(new { exceeds = w != null, warning = w });
    }

    [HttpPost("{id:guid}/versions")]
    public async Task<IActionResult> Amend(Guid id, ContractStep i)
    {
        var v = await svc.AmendAsync(await actor.GetAsync(), id, i.Note);
        return Ok(new { no = v.No, status = v.Status, statusLabel = ContractRules.Label(v.Status) });
    }

    [HttpPost("{id:guid}/submit")] public Task<IActionResult> Submit(Guid id, ContractStep i) => Step(id, "submit", i);
    [HttpPost("{id:guid}/approve")] public Task<IActionResult> Approve(Guid id, ContractStep i) => Step(id, "approve", i);
    [HttpPost("{id:guid}/return")] public Task<IActionResult> Return(Guid id, ContractStep i) => Step(id, "return", i);
    [HttpPost("{id:guid}/send")] public Task<IActionResult> Send(Guid id, ContractStep i) => Step(id, "send", i);
    [HttpPost("{id:guid}/sign")] public Task<IActionResult> Sign(Guid id, ContractStep i) => Step(id, "sign", i);

    private async Task<IActionResult> Step(Guid id, string action, ContractStep i)
    {
        var (c, v) = await svc.StepAsync(await actor.GetAsync(), id, action, i);
        return Ok(new { contractId = c.Id, contractNo = c.No, contractStatus = c.Status, version = c.CurrentVersion, no = v.No, status = v.Status, statusLabel = ContractRules.Label(v.Status) });
    }

    /// <summary>A file of a version: the signed contract (kind «signed», PDF) or an annex / letter (image or PDF ≤ 10 MB, type checked from its bytes).
    /// Files of a signed or superseded version are frozen, except that a version registered directly may receive its signed copy.</summary>
    [HttpPost("{id:guid}/versions/{no:int}/files"), RequestSizeLimit(AttachmentsController.MaxBytes + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = AttachmentsController.MaxBytes + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Upload(Guid id, int no, [FromForm] IFormFile file, [FromForm, StringLength(40)] string? kind)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العقد");
        var versions = await svc.VersionsAsync(c);
        var v = versions.FirstOrDefault(x => x.No == no) ?? throw new NotFoundException("الإصدار");
        if (!ContractRules.IsOpen(v.Status) && !(v.Direct && v.Status == ContractVersionStatus.Signed)) throw new DomainException("ملفات الإصدار الموقّع لا تتغير؛ افتح إصدارًا جديدًا.");
        if (file is null || file.Length == 0 || file.Length > AttachmentsController.MaxBytes) throw new DomainException("حجم الملف يجب ألا يتجاوز 10 ميجابايت.");
        await using var ms = new MemoryStream();
        await file.CopyToAsync(ms, HttpContext.RequestAborted);
        var bytes = ms.ToArray();
        if (FileSignatures.Detect(bytes) is not var (contentType, ext))
        {
            await events.RecordAsync("upload.rejected", Severity.Medium, "رُفض ملف مرفوع لأن محتواه ليس صورة أو PDF.", a.CompanyId, a.UserId);
            throw new DomainException("نوع الملف غير مدعوم. المسموح: صور JPEG/PNG/WebP/HEIC أو PDF.");
        }
        var k = kind?.Trim() == "signed" ? "signed" : "attachment";
        if (k == "signed" && contentType != "application/pdf") throw new DomainException("النسخة الموقعة يجب أن تكون ملف PDF.");
        var (path, sha) = await store.SaveAsync(bytes, ext, HttpContext.RequestAborted);
        var safeName = new string(Path.GetFileName(file.FileName ?? "").Where(ch => !char.IsControl(ch) && ch is not ('<' or '>' or '"' or '\\' or '/')).Take(100).ToArray());
        var att = new Attachment
        {
            OwnerType = ContractService.FileOwner, OwnerId = v.Id, Kind = k, FileName = safeName, ContentType = contentType, Size = bytes.Length, Sha256 = sha, StoragePath = path,
            UploadedAt = DateTimeOffset.UtcNow, FromGallery = true, ByUserId = a.UserId,
        };
        db.Attachments.Add(att);
        if (v.Direct && v.Status == ContractVersionStatus.Signed && k == "signed" && v.SignedAttachmentId is null) v.SignedAttachmentId = att.Id;
        svc.Event(a, c, v.No, k == "signed" ? "رفع نسخة العقد الموقعة" : "إرفاق ملف بالإصدار", safeName);
        await db.SaveChangesAsync();
        return Ok(new { att.Id, att.Kind, att.FileName, att.ContentType, att.Size, att.UploadedAt });
    }

    [HttpGet("{id:guid}/files/{fileId:guid}")]
    public async Task<IActionResult> Download(Guid id, Guid fileId)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.View);
        var vids = await db.ContractVersions.Where(v => v.ContractId == id).Select(v => v.Id).ToListAsync();
        var att = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == fileId && x.OwnerType == ContractService.FileOwner && vids.Contains(x.OwnerId)) ?? throw new NotFoundException("الملف");
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        var inline = att.ContentType.StartsWith("image/");
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType, inline ? null : $"{att.Id:N}{Path.GetExtension(att.StoragePath)}");
    }
}
