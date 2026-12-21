using System.ComponentModel.DataAnnotations;
using System.Text;
using System.Text.Json;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using FuelUp.Zatca;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static FuelUp.Api.OfficialPdf;

namespace FuelUp.Api.Controllers;

// «الفوترة الإلكترونية» (docs/ZATCA.md). EInvoicing: View to read settings (never keys or secrets) and follow submissions; EInvoicing: Edit to change the
// billing entity, onboard units (keys, CSR, CSIDs), send / retry and make sandbox test documents. Every change is audited.

public record EProfileInput([Required, StringLength(200)] string LegalNameAr, [StringLength(200)] string? LegalNameEn, [Required, StringLength(15)] string VatNumber,
    [Required, StringLength(5)] string IdScheme, [Required, StringLength(50)] string IdValue, [Required, StringLength(127)] string Street, [Required, StringLength(4)] string BuildingNo,
    [Required, StringLength(127)] string District, [Required, StringLength(127)] string City, [Required, StringLength(5)] string PostalCode, [StringLength(4)] string? AdditionalNo,
    [StringLength(100)] string? Industry, [StringLength(2)] string? PaymentMeansCode, bool AutoSubmit, DateTimeOffset? ActiveFrom,
    [StringLength(1)] string? ZeroCategory, [StringLength(30)] string? ZeroReasonCode, [StringLength(200)] string? ZeroReason);
public record EBranchInput([Required, StringLength(100)] string Name, [StringLength(127)] string? Street, [StringLength(4)] string? BuildingNo, [StringLength(127)] string? District,
    [StringLength(127)] string? City, [StringLength(5)] string? PostalCode, [StringLength(4)] string? AdditionalNo, bool IsActive = true);
public record EUnitInput([Required, StringLength(60)] string Name, Guid? BranchId, ZatcaEnvironment Environment, [StringLength(100)] string? Location, [StringLength(100)] string? Industry,
    [StringLength(4)] string? InvoiceType);
public record EOtpInput([Required, StringLength(6, MinimumLength = 6)] string Otp);
public record EBuyerInput([Required, StringLength(200)] string LegalName, [StringLength(15)] string? VatNumber, [StringLength(5)] string? IdScheme, [StringLength(50)] string? IdValue,
    [StringLength(127)] string? Street, [StringLength(4)] string? BuildingNo, [StringLength(127)] string? District, [StringLength(127)] string? City, [StringLength(10)] string? PostalCode,
    [StringLength(4)] string? AdditionalNo, [StringLength(2)] string? Country, bool Simplified);
public record ETestInput(EDocKind Kind, bool Simplified, Guid? OriginalDocumentId, [Range(typeof(decimal), "0.01", "1000000")] decimal? Amount, [StringLength(300)] string? Reason, Guid? CustomerId);

[ApiController, Route("api/einvoicing")]
public class EInvoicingController(FuelUpDb db, ZatcaDb zdb, ActorAccessor actor, AuditWriter audit, EInvoiceService svc, InvoiceEInvoicing invoices, NoteEInvoicing notes, TradeEInvoicing trade, WorkshopEInvoicing workshop) : ControllerBase
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private async Task<Actor> Can(PermissionLevel level)
    {
        var a = await actor.GetAsync(); a.Require(Section.EInvoicing, level);
        return a;
    }

    // ── settings ─────────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("settings")]
    public async Task<IActionResult> Settings()
    {
        var a = await Can(PermissionLevel.View);
        var p = await zdb.Profiles.FirstOrDefaultAsync();
        var branches = await zdb.Branches.OrderBy(b => b.Name).ToListAsync();
        var units = await zdb.Units.OrderByDescending(u => u.IsDefault).ThenBy(u => u.CreatedAt).ToListAsync();
        var docs = await zdb.Documents.GroupBy(d => d.UnitId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var company = await CompanySettings.GetAsync(db);
        return Ok(new
        {
            profile = p is null ? null : ProfileView(p), problems = EInvoiceService.SellerProblems(p), canEdit = a.Can(Section.EInvoicing, PermissionLevel.Edit),
            company = new { company.Name, company.Currency, company.VatRate },
            branches = branches.Select(b => new { b.Id, b.Name, b.Street, b.BuildingNo, b.District, b.City, b.PostalCode, b.AdditionalNo, b.IsActive }),
            units = units.Select(u => UnitView(u, branches.FirstOrDefault(b => b.Id == u.BranchId)?.Name, docs.GetValueOrDefault(u.Id))),
            environments = Enum.GetValues<ZatcaEnvironment>().Select(e => new { key = e.ToString(), label = ZatcaEnvironments.Label(e), url = ZatcaEnvironments.BaseUrl(e) }),
            sellerSchemes = EInvoiceService.SellerSchemes, buyerSchemes = EInvoiceService.BuyerSchemes,
        });
    }

    private static object ProfileView(EInvoiceProfile p) => new
    {
        p.LegalNameAr, p.LegalNameEn, p.VatNumber, p.IdScheme, p.IdValue, p.Street, p.BuildingNo, p.District, p.City, p.PostalCode, p.AdditionalNo, p.Industry, p.PaymentMeansCode,
        p.AutoSubmit, p.ActiveFrom, p.ZeroCategory, p.ZeroReasonCode, p.ZeroReason, p.UpdatedAt,
    };

    private static object UnitView(EgsUnit u, string? branch, int documents) => new
    {
        u.Id, u.Name, u.BranchId, branch, environment = u.Environment.ToString(), environmentLabel = ZatcaEnvironments.Label(u.Environment), status = u.Status.ToString(),
        statusLabel = u.Status switch
        {
            EgsStatus.New => "بانتظار شهادة الامتثال", EgsStatus.ComplianceIssued => "بانتظار فحوص الامتثال", EgsStatus.ComplianceChecked => "بانتظار شهادة الإنتاج",
            EgsStatus.Active => "مفعّلة", _ => "موقوفة",
        },
        step = u.Status switch { EgsStatus.New => 1, EgsStatus.ComplianceIssued => 2, EgsStatus.ComplianceChecked => 3, EgsStatus.Active => 4, _ => 0 },
        u.Serial, u.CommonName, u.Location, u.Industry, u.InvoiceType, u.IsDefault, hasKey = u.PrivateKeyProtected != null, u.ComplianceRequestId,
        u.CertificateSubject, u.CertificateIssuer, u.CertificateExpiry, u.LastIcv, u.CreatedAt, u.ActivatedAt, documents,
        checks = string.IsNullOrEmpty(u.ChecksJson) ? (JsonElement?)null : JsonDocument.Parse(u.ChecksJson).RootElement,
    };

    [HttpPut("profile")]
    public async Task<IActionResult> SaveProfile(EProfileInput i)
    {
        var a = await Can(PermissionLevel.Edit);
        var p = await zdb.Profiles.FirstOrDefaultAsync();
        var isNew = p is null;
        p ??= new EInvoiceProfile();
        var oldVat = p.VatNumber;
        (p.LegalNameAr, p.LegalNameEn, p.VatNumber, p.IdScheme, p.IdValue) = (i.LegalNameAr.Trim(), Blank(i.LegalNameEn), i.VatNumber.Trim(), i.IdScheme.Trim().ToUpperInvariant(), i.IdValue.Trim());
        (p.Street, p.BuildingNo, p.District, p.City, p.PostalCode, p.AdditionalNo) = (i.Street.Trim(), i.BuildingNo.Trim(), i.District.Trim(), i.City.Trim(), i.PostalCode.Trim(), Blank(i.AdditionalNo));
        p.Industry = i.Industry?.Trim() ?? ""; p.PaymentMeansCode = i.PaymentMeansCode is "1" or "10" or "30" or "42" or "48" ? i.PaymentMeansCode : "30";
        p.AutoSubmit = i.AutoSubmit; p.ActiveFrom = i.ActiveFrom;
        p.ZeroCategory = i.ZeroCategory is "Z" or "E" or "O" ? i.ZeroCategory : "O"; p.ZeroReasonCode = Blank(i.ZeroReasonCode); p.ZeroReason = Blank(i.ZeroReason);
        p.UpdatedAt = DateTimeOffset.UtcNow; p.UpdatedBy = a.UserId;
        var problems = EInvoiceService.SellerProblems(p);
        if (problems.Count > 0) throw new DomainException(string.Join(" ", problems));
        if (!isNew && oldVat != p.VatNumber && await zdb.Units.AnyAsync(u => u.Status != EgsStatus.Retired))
            throw new DomainException("للكيان وحدات مرتبطة بالرقم الضريبي الحالي؛ أوقفها قبل تغيير الرقم الضريبي (الشهادات صادرة له).");
        if (isNew) zdb.Profiles.Add(p);
        await zdb.SaveChangesAsync();
        audit.Write(a, "einvoicing", a.CompanyId, "حفظ بيانات الكيان المفوتر", $"{p.LegalNameAr} · {p.VatNumber} · {p.IdScheme} {p.IdValue} · الإرسال التلقائي {(p.AutoSubmit ? "مفعّل" : "متوقف")}" +
            (p.ActiveFrom is { } f ? $" من {Ksa.Text(f)}" : ""));
        await db.SaveChangesAsync();
        return Ok(ProfileView(p));
    }

    private static string? Blank(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();

    [HttpPost("branches")] public Task<IActionResult> AddBranch(EBranchInput i) => SaveBranch(null, i);
    [HttpPut("branches/{id:guid}")] public Task<IActionResult> EditBranch(Guid id, EBranchInput i) => SaveBranch(id, i);

    private async Task<IActionResult> SaveBranch(Guid? id, EBranchInput i)
    {
        var a = await Can(PermissionLevel.Edit);
        var b = id is { } x ? await zdb.Branches.FirstOrDefaultAsync(r => r.Id == x) ?? throw new NotFoundException("الفرع") : new EInvoiceBranch();
        if (await zdb.Branches.AnyAsync(r => r.Name == i.Name.Trim() && r.Id != b.Id)) throw new DomainException("اسم الفرع مستخدم.");
        (b.Name, b.Street, b.BuildingNo, b.District, b.City, b.PostalCode, b.AdditionalNo, b.IsActive) =
            (i.Name.Trim(), Blank(i.Street), Blank(i.BuildingNo), Blank(i.District), Blank(i.City), Blank(i.PostalCode), Blank(i.AdditionalNo), i.IsActive);
        if (b.Street != null && (b.BuildingNo is null || !System.Text.RegularExpressions.Regex.IsMatch(b.BuildingNo, "^[0-9]{4}$") || b.PostalCode is null || !System.Text.RegularExpressions.Regex.IsMatch(b.PostalCode, "^[0-9]{5}$") || b.District is null || b.City is null))
            throw new DomainException("عنوان الفرع: الشارع ورقم المبنى (4 أرقام) والحي والمدينة والرمز البريدي (5 أرقام) معًا، أو اتركه فارغًا لاستخدام عنوان الكيان.");
        if (id is null) zdb.Branches.Add(b);
        await zdb.SaveChangesAsync();
        audit.Write(a, "einvoicing", b.Id, id is null ? "إضافة فرع للفوترة الإلكترونية" : "تعديل فرع الفوترة الإلكترونية", b.Name);
        await db.SaveChangesAsync();
        return Ok(new { b.Id, b.Name });
    }

    // ── units & onboarding ───────────────────────────────────────────────────────────────────────────────────────
    [HttpPost("units")]
    public async Task<IActionResult> AddUnit(EUnitInput i)
    {
        var a = await Can(PermissionLevel.Edit);
        var u = await svc.CreateUnitAsync(i.Name, i.BranchId, i.Environment, i.Location ?? "", i.Industry, string.IsNullOrWhiteSpace(i.InvoiceType) ? "1100" : i.InvoiceType.Trim(), a.UserId);
        audit.Write(a, "einvoicing", u.Id, "إضافة وحدة إصدار فواتير", $"{u.Name} · {ZatcaEnvironments.Label(u.Environment)} · {u.Serial} · أُنشئ زوج المفاتيح وطلب الشهادة (CSR)");
        await db.SaveChangesAsync();
        return Ok(UnitView(u, null, 0));
    }

    [HttpGet("units/{id:guid}/csr")]
    public async Task<IActionResult> Csr(Guid id)
    {
        await Can(PermissionLevel.View);
        var u = await zdb.Units.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الوحدة");
        return File(Encoding.UTF8.GetBytes(u.CsrPem ?? ""), "application/pkcs10", $"{u.Name}.csr");
    }

    [HttpPost("units/{id:guid}/compliance-csid")]
    public async Task<IActionResult> ComplianceCsid(Guid id, EOtpInput i)
    {
        var a = await Can(PermissionLevel.Edit);
        var r = await svc.ComplianceCsidAsync(id, i.Otp);
        audit.Write(a, "einvoicing", id, "إصدار شهادة الامتثال (CCSID)", $"طلب {r.RequestId} · {r.Disposition}");
        await db.SaveChangesAsync();
        return Ok(new { requestId = r.RequestId, disposition = r.Disposition });
    }

    [HttpPost("units/{id:guid}/compliance-checks")]
    public async Task<IActionResult> ComplianceChecks(Guid id)
    {
        var a = await Can(PermissionLevel.Edit);
        var results = await svc.RunComplianceChecksAsync(id);
        audit.Write(a, "einvoicing", id, "فحوص الامتثال", string.Join(" · ", results.Select(r => $"{r.Label}: {(r.Passed ? "ناجح" : "لم ينجح")}")));
        await db.SaveChangesAsync();
        return Ok(new { passed = results.All(r => r.Passed), results });
    }

    [HttpPost("units/{id:guid}/production-csid")]
    public async Task<IActionResult> ProductionCsid(Guid id)
    {
        var a = await Can(PermissionLevel.Edit);
        var r = await svc.ProductionCsidAsync(id);
        var u = await zdb.Units.FirstAsync(x => x.Id == id);
        audit.Write(a, "einvoicing", id, "إصدار شهادة الإنتاج (PCSID) وتفعيل الوحدة", $"{u.Name} · طلب {r.RequestId} · {u.CertificateIssuer} · تنتهي {u.CertificateExpiry:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(UnitView(u, null, 0));
    }

    [HttpPost("units/{id:guid}/default")]
    public async Task<IActionResult> MakeDefault(Guid id)
    {
        var a = await Can(PermissionLevel.Edit);
        var u = await zdb.Units.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الوحدة");
        if (u.Status != EgsStatus.Active) throw new DomainException("تُعيَّن وحدة مفعّلة فقط وحدةً افتراضية.");
        foreach (var o in await zdb.Units.Where(x => x.IsDefault && x.Id != id).ToListAsync()) o.IsDefault = false;
        u.IsDefault = true;
        await zdb.SaveChangesAsync();
        audit.Write(a, "einvoicing", id, "تعيين الوحدة الافتراضية", u.Name);
        await db.SaveChangesAsync();
        return Ok(new { u.Id, u.IsDefault });
    }

    [HttpPost("units/{id:guid}/retire")]
    public async Task<IActionResult> Retire(Guid id, DecisionNote i)
    {
        var a = await Can(PermissionLevel.Edit);
        var u = await zdb.Units.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الوحدة");
        if (string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب إيقاف الوحدة.");
        if (await zdb.Documents.AnyAsync(d => d.UnitId == id && d.Status == EDocStatus.Pending)) throw new DomainException("للوحدة مستندات بانتظار الإرسال؛ أرسلها أولًا.");
        u.Status = EgsStatus.Retired; u.IsDefault = false;
        await zdb.SaveChangesAsync();
        audit.Write(a, "einvoicing", id, "إيقاف وحدة الإصدار", $"{u.Name} — {i.Note.Trim()}");
        await db.SaveChangesAsync();
        return Ok(new { u.Id, status = u.Status.ToString() });
    }

    // ── buyers ───────────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("buyers")]
    public async Task<IActionResult> Buyers()
    {
        await Can(PermissionLevel.View);
        var customers = await db.Customers.OrderBy(c => c.Name).ThenBy(c => c.Site).Select(c => new { c.Id, c.Name, c.Site, c.Project }).ToListAsync();
        var data = await zdb.Buyers.ToDictionaryAsync(b => b.CustomerId);
        return Ok(customers.Select(c =>
        {
            var b = data.GetValueOrDefault(c.Id);
            var problems = EInvoiceService.BuyerProblems(b);
            return new { c.Id, c.Name, c.Site, c.Project, buyer = b, ready = problems.Count == 0, problems, type = b is null ? "—" : b.Simplified ? "مبسطة (فرد)" : "ضريبية (منشأة)" };
        }));
    }

    [HttpPut("buyers/{customerId:guid}")]
    public async Task<IActionResult> SaveBuyer(Guid customerId, EBuyerInput i)
    {
        var a = await Can(PermissionLevel.Edit);
        var c = await db.Customers.FirstOrDefaultAsync(x => x.Id == customerId) ?? throw new NotFoundException("العميل");
        var b = await zdb.Buyers.FirstOrDefaultAsync(x => x.CustomerId == customerId);
        var isNew = b is null;
        b ??= new EInvoiceBuyer { CustomerId = customerId };
        (b.LegalName, b.VatNumber, b.IdScheme, b.IdValue, b.Street, b.BuildingNo, b.District, b.City, b.PostalCode, b.AdditionalNo, b.Country, b.Simplified) =
            (i.LegalName.Trim(), Blank(i.VatNumber), Blank(i.IdScheme)?.ToUpperInvariant(), Blank(i.IdValue), Blank(i.Street), Blank(i.BuildingNo), Blank(i.District), Blank(i.City), Blank(i.PostalCode),
             Blank(i.AdditionalNo), (Blank(i.Country) ?? "SA").ToUpperInvariant(), i.Simplified);
        b.UpdatedAt = DateTimeOffset.UtcNow;
        var problems = EInvoiceService.BuyerProblems(b);
        if (problems.Count > 0) throw new DomainException(string.Join(" ", problems));
        if (isNew) zdb.Buyers.Add(b);
        await zdb.SaveChangesAsync();
        audit.Write(a, "customer", c.Id, "حفظ البيانات الضريبية للعميل", $"{b.LegalName} · {(b.VatNumber ?? $"{b.IdScheme} {b.IdValue}")} · {(b.Simplified ? "فواتير مبسطة" : "فواتير ضريبية")}");
        await db.SaveChangesAsync();
        return Ok(b);
    }

    // ── monitoring «متابعة الفوترة الإلكترونية» ─────────────────────────────────────────────────────────────────────
    /// <summary>
    /// Every e-document (latest attempt per source; superseded attempts are in the document's history) with its state, reasons and warnings,
    /// and the issued invoices still waiting for data. status: pending | cleared | reported | rejected | warnings | overdue | needs.
    /// </summary>
    [HttpGet("documents")]
    public async Task<IActionResult> Documents([FromQuery] string? status, [FromQuery] string? q, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? kind)
    {
        await Can(PermissionLevel.View);
        var set = zdb.Documents.Where(d => d.Status != EDocStatus.Superseded);
        var (fs, te) = KsaPeriod.Bounds(from, to);
        if (fs != null) set = set.Where(d => d.IssuedAt >= fs);
        if (te != null) set = set.Where(d => d.IssuedAt < te);
        if (!string.IsNullOrWhiteSpace(q)) { var t = q.Trim(); set = set.Where(d => d.SourceNo.Contains(t) || (d.BuyerName != null && d.BuyerName.Contains(t)) || d.Uuid.ToString() == t); }
        if (kind is "Invoice" or "CreditNote" or "DebitNote") { var k = Enum.Parse<EDocKind>(kind); set = set.Where(d => d.Kind == k); }
        var all = await set.OrderByDescending(d => d.CreatedAt).Take(ExportMode.Cap(HttpContext, 2000)).ToListAsync();
        var units = await zdb.Units.ToDictionaryAsync(u => u.Id, u => u.Name);
        var now = DateTimeOffset.UtcNow;
        bool Overdue(EInvoiceDocument d) => d.Status == EDocStatus.Pending && d.Simplified && now - d.IssuedAt > TimeSpan.FromHours(24);
        var needs = status is null or "" or "needs" ? await NeedsAsync() : [];
        bool Match(EInvoiceDocument d) => status switch
        {
            "pending" => d.Status == EDocStatus.Pending, "cleared" => d.Status == EDocStatus.Cleared, "reported" => d.Status == EDocStatus.Reported,
            "rejected" => d.Status == EDocStatus.Rejected, "warnings" => d.WarningsJson != null, "overdue" => Overdue(d), "needs" => false, _ => true,
        };
        var rows = all.Where(Match).Select(d => Row(d, units.GetValueOrDefault(d.UnitId), Overdue(d))).ToList();
        var tabs = new
        {
            all = all.Count, pending = all.Count(d => d.Status == EDocStatus.Pending), cleared = all.Count(d => d.Status == EDocStatus.Cleared),
            reported = all.Count(d => d.Status == EDocStatus.Reported), rejected = all.Count(d => d.Status == EDocStatus.Rejected), warnings = all.Count(d => d.WarningsJson != null),
            overdue = all.Count(Overdue), needs = needs.Count,
        };
        var accepted = all.Where(d => d.Status is EDocStatus.Cleared or EDocStatus.Reported).ToList();
        return Ok(new
        {
            rows, needs, tabs, configured = await zdb.Units.AnyAsync(u => u.Status == EgsStatus.Active),
            totals = new { accepted = accepted.Count, acceptedAmount = accepted.Sum(d => d.Total), acceptedVat = accepted.Sum(d => d.Vat), pendingAmount = all.Where(d => d.Status == EDocStatus.Pending).Sum(d => d.Total) },
            environments = all.GroupBy(d => d.Environment).Select(g => new { key = g.Key.ToString(), label = ZatcaEnvironments.Label(g.Key), count = g.Count() }),
        });
    }

    private static object Row(EInvoiceDocument d, string? unit, bool overdue) => new
    {
        d.Id, d.SourceKind, d.SourceId, d.SourceNo, kind = d.Kind.ToString(), d.Simplified, typeLabel = ZatcaEnvironments.KindLabel(d.Kind, d.Simplified),
        status = d.Status.ToString(), statusLabel = EInvoiceService.Label(d.Status, d.Simplified), d.ZatcaStatus, d.ValidationStatus, d.LastHttp,
        environment = d.Environment.ToString(), environmentLabel = ZatcaEnvironments.Label(d.Environment), unit, d.Icv, d.Uuid, d.Attempt, d.IssuedAt, d.BuyerName, d.OriginalNo,
        d.TaxExclusive, d.Vat, d.Total, d.Tries, d.LastError, d.FirstSentAt, d.LastTriedAt, d.NextTryAt, d.AcceptedAt, overdue,
        warnings = EInvoiceService.Messages(d.WarningsJson), errors = EInvoiceService.Messages(d.ErrorsJson), hasCleared = d.ClearedXml != null,
        reasons = d.Status == EDocStatus.Rejected ? EInvoiceService.Messages(d.ErrorsJson) : d.Status == EDocStatus.Pending && d.LastError != null ? [d.LastError] : EInvoiceService.Messages(d.WarningsJson),
    };

    /// <summary>Issued invoices in scope (from «يبدأ من») that have no e-document yet, with what blocks them.</summary>
    private async Task<List<object>> NeedsAsync()
    {
        var p = await zdb.Profiles.FirstOrDefaultAsync();
        if (p?.ActiveFrom is not { } since) return [];
        var done = await zdb.Documents.Where(d => d.SourceKind == InvoiceEInvoicing.Kind && d.IssuedAt >= since).Select(d => d.SourceId).Distinct().ToListAsync();
        var todo = await db.Invoices.Include(i => i.Lines).Where(i => i.Status == InvoiceStatus.Issued && i.IssuedAt >= since && !done.Contains(i.Id)).OrderBy(i => i.IssuedAt).Take(200).ToListAsync();
        var list = new List<object>();
        foreach (var inv in todo)
        {
            var problems = await svc.CheckAsync(InvoiceEInvoicing.Request(inv, null));
            list.Add(new { key = inv.Id, invoiceId = inv.Id, no = inv.No, kindLabel = "فاتورة", link = $"/invoices/{inv.Id}", send = $"/api/invoices/{inv.Id}/einvoice",
                customerName = inv.CustomerName, customerId = inv.CustomerId, issuedAt = inv.IssuedAt, total = inv.Total,
                problems = problems.Count > 0 ? problems : ["جاهزة — تُرسل مع الدفعة التالية أو بزر «إرسال الآن»."], ready = problems.Count == 0 });
        }
        // credit / debit notes of the books (accounting module) issued since «يبدأ من» without an e-document yet
        var notesDone = await zdb.Documents.Where(d => (d.SourceKind == NoteEInvoicing.CreditKind || d.SourceKind == NoteEInvoicing.DebitKind) && d.IssuedAt >= since).Select(d => d.SourceId).Distinct().ToListAsync();
        foreach (var n in await db.CustomerNotes.Where(n => n.Status == NoteStatus.Issued && n.IssuedAt >= since && !notesDone.Contains(n.Id)).OrderBy(n => n.IssuedAt).Take(200).ToListAsync())
        {
            var problems = await notes.CheckAsync(n);
            list.Add(new { key = n.Id, invoiceId = n.InvoiceId, no = n.No, kindLabel = n.Kind == NoteKind.Credit ? "إشعار دائن" : "إشعار مدين", link = $"/accounting/notes/{n.Id}",
                send = $"/api/accounting/notes/{n.Id}/einvoice", customerName = n.CustomerName, customerId = n.CustomerId, issuedAt = n.IssuedAt, total = n.Total,
                problems = problems.Count > 0 ? problems : ["جاهز — يُرسل مع الدفعة التالية أو بزر «إرسال الآن»."], ready = problems.Count == 0 });
        }
        // trade invoices (customs CI / shipping SI / yards YI) issued since «يبدأ من», and the credit notes of cancelled e-invoiced ones
        foreach (var t in await trade.TodoAsync(zdb, since, 200))
        {
            var credit = t.Status == TradeInvoiceStatus.Cancelled;
            var problems = await svc.CheckAsync(TradeEInvoicing.Request(t, null, credit));
            list.Add(new { key = t.Id, invoiceId = t.Id, no = credit ? $"{t.No}-CN" : t.No, kindLabel = credit ? "إشعار دائن (فاتورة تجارة ملغاة)" : TradeInvoiceService.Title(t.Module), link = $"/trade/invoices/{t.Id}",
                send = $"/api/trade/invoices/{t.Id}/einvoice", customerName = t.CustomerName, customerId = t.CustomerId, issuedAt = credit ? t.CancelledAt : t.IssuedAt, total = t.Total,
                problems = problems.Count > 0 ? problems : ["جاهزة — تُرسل مع الدفعة التالية أو بزر «إرسال الآن»."], ready = problems.Count == 0 });
        }
        // service-center invoices WSI-… delivered since «يبدأ من»
        foreach (var j in await workshop.TodoAsync(zdb, since, 200))
        {
            var problems = await workshop.CheckAsync(j);
            var wc = await db.WsCustomers.FirstAsync(x => x.Id == j.CustomerId);
            list.Add(new { key = j.Id, invoiceId = j.Id, no = j.InvoiceNo, kindLabel = "فاتورة مركز الخدمة", link = $"/workshop/jobs/{j.Id}",
                send = $"/api/workshop/jobs/{j.Id}/einvoice", customerName = wc.Name, customerId = wc.AccountingCustomerId, issuedAt = j.DeliveredAt, total = j.Total,
                problems = problems.Count > 0 ? problems : ["جاهزة — تُرسل مع الدفعة التالية أو بزر «إرسال الآن»."], ready = problems.Count == 0 });
        }
        return list;
    }

    [HttpGet("documents/{id:guid}")]
    public async Task<IActionResult> Document(Guid id)
    {
        await Can(PermissionLevel.View);
        var d = await zdb.Documents.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المستند الإلكتروني");
        var unit = await zdb.Units.Where(u => u.Id == d.UnitId).Select(u => u.Name).FirstOrDefaultAsync();
        var attempts = await zdb.Attempts.Where(x => x.DocumentId == id).OrderBy(x => x.At).ToListAsync();
        var history = await zdb.Documents.Where(x => x.SourceKind == d.SourceKind && x.SourceId == d.SourceId).OrderBy(x => x.Attempt)
            .Select(x => new { x.Id, x.Attempt, x.Icv, x.Uuid, status = x.Status.ToString(), x.CreatedAt }).ToListAsync();
        return Ok(new
        {
            document = Row(d, unit, d.Status == EDocStatus.Pending && d.Simplified && DateTimeOffset.UtcNow - d.IssuedAt > TimeSpan.FromHours(24)),
            d.Hash, d.Pih, qr = d.ClearedQr ?? d.Qr, d.Reason,
            attempts = attempts.Select(x => new { x.At, x.Endpoint, x.Http, x.Outcome, x.Ms, response = x.Response }), history,
            readable = ReadableView(ReadableInvoice.Parse(d.ClearedXml ?? d.Xml)),
        });
    }

    private static object ReadableView(ReadableInvoice r) => new
    {
        r.Title, r.Number, r.IssueDate, r.IssueTime, r.SupplyDate, r.BillingReference, r.Reason, r.Icv,
        seller = new { r.Seller.Name, vat = r.Seller.VatNumber, address = ReadableInvoice.AddressText(r.Seller.Address) },
        buyer = r.Buyer is null ? null : new { r.Buyer.Name, vat = r.Buyer.VatNumber, id = r.Buyer.IdValue, address = ReadableInvoice.AddressText(r.Buyer.Address) },
        lines = r.Lines.Select(l => new { l.Name, l.Qty, l.Price, l.Net, l.Category, l.Percent, l.Tax }), r.TaxExclusive, r.Tax, r.TaxInclusive, r.Payable,
    };

    [HttpGet("documents/{id:guid}/xml")]
    public async Task<IActionResult> Xml(Guid id, [FromQuery] bool cleared = true)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.EInvoicing) && !a.Can(Section.Costs)) throw new ForbiddenException();
        var d = await zdb.Documents.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المستند الإلكتروني");
        if (!a.Can(Section.EInvoicing) && d.SourceKind != InvoiceEInvoicing.Kind) throw new ForbiddenException();   // Costs alone: the e-invoices of customer invoices only
        var xml = cleared && d.ClearedXml != null ? d.ClearedXml : d.Xml;
        audit.Write(a, "einvoicing", d.Id, "تنزيل XML الفاتورة الإلكترونية", $"{d.SourceNo} · {(xml == d.ClearedXml ? "النسخة المعتمدة من الهيئة" : "النسخة الموقعة")}");
        await db.SaveChangesAsync();
        return File(Encoding.UTF8.GetBytes(xml), "application/xml", $"{d.SourceNo}{(xml == d.ClearedXml ? "-cleared" : "")}.xml".Replace('/', '-'));
    }

    /// <summary>«النسخة المقروءة»: an A4 PDF made from the e-invoice XML itself (cleared copy when there is one), with the phase-2 QR.</summary>
    [HttpGet("documents/{id:guid}/pdf")]
    public async Task<IActionResult> Pdf(Guid id)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.EInvoicing) && !a.Can(Section.Costs)) throw new ForbiddenException();
        var d = await zdb.Documents.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المستند الإلكتروني");
        if (!a.Can(Section.EInvoicing) && d.SourceKind != InvoiceEInvoicing.Kind) throw new ForbiddenException();   // Costs alone: the e-invoices of customer invoices only
        var co = await CompanyProfile.LoadAsync(db);
        var pdf = Render(ReadableDoc(d), co with { Name = ReadableInvoice.Parse(d.Xml).Seller.Name is { Length: > 0 } n ? n : co.Name });
        audit.Write(a, "einvoicing", d.Id, "تنزيل النسخة المقروءة للفاتورة الإلكترونية", d.SourceNo);
        await db.SaveChangesAsync();
        Response.Headers.CacheControl = "no-store";
        return File(pdf, "application/pdf", $"{ZatcaEnvironments.KindLabel(d.Kind, d.Simplified)} {d.SourceNo}.pdf".Replace('/', '-'));
    }

    public static OfficialDoc ReadableDoc(EInvoiceDocument d)
    {
        var r = ReadableInvoice.Parse(d.ClearedXml ?? d.Xml);
        var state = EInvoiceService.Label(d.Status, d.Simplified);
        var accepted = d.Status is EDocStatus.Cleared or EDocStatus.Reported;
        var shareable = accepted || (d.Simplified && d.Status == EDocStatus.Pending);
        return new OfficialDoc
        {
            Title = r.Title, No = r.Number, StatusLabel = state,
            Meta = [("تاريخ الإصدار", r.IssueDate), ("وقت الإصدار", r.IssueTime), ("تاريخ التوريد", r.SupplyDate ?? "—"), ("رقم المستند الفريد", r.Uuid), ("عداد الفواتير", r.Icv),
                .. (r.BillingReference is { } br ? new[] { ("الفاتورة الأصلية", br), ("سبب الإصدار", r.Reason ?? "—") } : []),
                .. (d.Environment != ZatcaEnvironment.Production ? new[] { ("البيئة", ZatcaEnvironments.Label(d.Environment) + " — مستند غير معتد به ضريبيًا") } : [])],
            Parties = [("البائع", r.Seller.Name), ("الرقم الضريبي للبائع", r.Seller.VatNumber ?? "—"), ("عنوان البائع", ReadableInvoice.AddressText(r.Seller.Address)),
                ("المشتري", r.Buyer?.Name ?? d.BuyerName ?? "—"), ("الرقم الضريبي للمشتري", r.Buyer?.VatNumber ?? (r.Buyer?.IdValue is { } bid ? $"{r.Buyer.IdScheme} {bid}" : "—")),
                ("عنوان المشتري", ReadableInvoice.AddressText(r.Buyer?.Address) is { Length: > 0 } ba ? ba : "—")],
            Tables = [new PdfTable { Headers = ["#", "البيان", "الكمية", "سعر الوحدة", "الضريبة", "المبلغ قبل الضريبة", "الإجمالي"], Widths = [-22, 6, 2, 2, 2, 2.4f, 2.4f],
                Numeric = [false, false, true, true, true, true, true],
                Rows = r.Lines.Select((l, i) => new string?[] { (i + 1).ToString(), l.Name, Num(l.Qty), l.Price.ToString("#,0.00##", System.Globalization.CultureInfo.InvariantCulture),
                    $"{(l.Percent is { } p ? p.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture) + "%" : l.Category)} · {Money(l.Tax)}", Money(l.Net), Money(l.Net + l.Tax) }).ToList() }],
            Totals = [("الإجمالي قبل الضريبة", Money(r.TaxExclusive) + " ر.س", false), ("ضريبة القيمة المضافة", Money(r.Tax) + " ر.س", false), ("الإجمالي شامل الضريبة", Money(r.TaxInclusive) + " ر.س", true),
                .. (r.Payable != r.TaxInclusive ? new[] { ("المستحق", Money(r.Payable) + " ر.س", true) } : [])],
            Notes = [accepted ? null : d.Simplified ? "لم يُبلَّغ عنها بعد: تُبلَّغ الهيئة خلال 24 ساعة من إصدارها." : "لم تعتمدها الهيئة بعد: لا تُسلَّم للعميل قبل اعتمادها (التخليص).",
                d.Status == EDocStatus.Rejected ? "رفضت الهيئة هذا المستند؛ يُصحَّح بإصدار مستند جديد." : null],
            QrPayload = shareable ? d.ClearedQr ?? d.Qr : null,
            QrCaption = shareable ? "رمز الفاتورة الإلكترونية (المرحلة الثانية)" : null,
        };
    }

    [HttpPost("documents/{id:guid}/retry")]
    public async Task<IActionResult> Retry(Guid id)
    {
        var a = await Can(PermissionLevel.Edit);
        var d = await zdb.Documents.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المستند الإلكتروني");
        EInvoiceTicket t;
        if (d.Status == EDocStatus.Pending)
        {
            // same XML, same UUID / ICV / hash: the platform answers a document it already has with the same result
            d = await svc.SendAsync(d.Id, a.UserId) ?? throw new DomainException("يجري إرسال المستند الآن؛ أعد المحاولة بعد دقيقة.");
            t = EInvoiceService.Ticket(d);
        }
        else if (d.Status == EDocStatus.Rejected && d.SourceKind == InvoiceEInvoicing.Kind) t = await invoices.SubmitAsync(d.SourceId, a.UserId, regenerate: true);
        else if (d.Status == EDocStatus.Rejected && NoteEInvoicing.IsNote(d.SourceKind)) t = await notes.SubmitAsync(d.SourceId, a.UserId, regenerate: true);
        else if (d.Status == EDocStatus.Rejected && TradeEInvoicing.IsTrade(d.SourceKind)) t = await trade.SubmitAsync(d.SourceId, a.UserId, regenerate: true, credit: d.SourceKind == TradeEInvoicing.CreditKind);
        else if (d.Status == EDocStatus.Rejected && d.SourceKind == WorkshopEInvoicing.Kind) t = await workshop.SubmitAsync(d.SourceId, a.UserId, regenerate: true);
        else if (d.Status == EDocStatus.Rejected) throw new DomainException("المستند المرفوض يُعاد من مصدره (القيد أو الإشعار) بعد تصحيحه.");
        else throw new DomainException($"المستند {EInvoiceService.Label(d.Status, d.Simplified)}؛ لا يُعاد إرساله. التصحيح بإشعار دائن أو مدين.");
        audit.Write(a, "einvoicing", d.Id, d.Status == EDocStatus.Rejected ? "إعادة إصدار المستند الإلكتروني بعد التصحيح" : "إعادة محاولة الإرسال إلى الهيئة", $"{d.SourceNo} · {t.StatusLabel}");
        await db.SaveChangesAsync();
        return Ok(t);
    }

    /// <summary>
    /// «مستند تجريبي»: a test invoice, credit or debit note on a sandbox / simulation unit (never production), through the full path (stamp, chain,
    /// send, store). A note refers to an e-document already sent (its number, type and buyer).
    /// </summary>
    [HttpPost("test-documents")]
    public async Task<IActionResult> Test(ETestInput i)
    {
        var a = await Can(PermissionLevel.Edit);
        var unit = await zdb.Units.Where(u => u.Status == EgsStatus.Active).OrderByDescending(u => u.IsDefault).FirstOrDefaultAsync() ?? throw new DomainException("لا توجد وحدة مفعّلة.");
        if (unit.Environment == ZatcaEnvironment.Production) throw new DomainException("المستندات التجريبية لبيئة المطورين أو المحاكاة فقط، لا لبيئة الإنتاج.");
        EInvoiceDocument? orig = null;
        if (i.Kind != EDocKind.Invoice)
        {
            orig = i.OriginalDocumentId is { } oid ? await zdb.Documents.FirstOrDefaultAsync(d => d.Id == oid) : null;
            if (orig is null || orig.Kind != EDocKind.Invoice || orig.Status is not (EDocStatus.Cleared or EDocStatus.Reported)) throw new DomainException("اختر فاتورة معتمدة أو مُبلّغًا عنها يصدر الإشعار عليها.");
        }
        var original = orig is null ? null : ReadableInvoice.Parse(orig.Xml);
        var simplified = orig?.Simplified ?? i.Simplified;
        var amount = i.Amount ?? (original is null ? 1000m : Math.Max(1, Math.Round(original.TaxExclusive / 10, 2)));
        var n = await zdb.Documents.CountAsync(d => d.SourceKind == "test") + 1;
        var rate = (await CompanySettings.GetAsync(db)).VatRate;
        var req = new EInvoiceRequest
        {
            SourceKind = "test", SourceId = Guid.NewGuid(), Number = $"TST-{Ksa.Day(DateTimeOffset.UtcNow):yyMMdd}-{n:000}", Kind = i.Kind, Simplified = simplified,
            IssuedAt = DateTimeOffset.UtcNow.AddSeconds(-30), CustomerId = original is null ? i.CustomerId : null, Buyer = original?.Buyer,
            BuyerDisplayName = original?.Buyer?.Name ?? (simplified ? "عميل نقدي (تجريبي)" : null),
            Lines = [new ZLine(i.Kind switch { EDocKind.CreditNote => "تخفيض قيمة النقل — تصحيح الكمية المسلمة (تجريبي)", EDocKind.DebitNote => "رسوم انتظار إضافية معتمدة (تجريبي)", _ => "نقل وتوريد ديزل (تجريبي)" }, 1, amount, "S", rate)],
            OriginalNo = original?.Number, Reason = i.Kind == EDocKind.Invoice ? null : (string.IsNullOrWhiteSpace(i.Reason) ? "تصحيح الكمية المسلمة بعد المطابقة" : i.Reason.Trim()),
            By = a.UserId,
        };
        if (!simplified && req.Buyer is null && req.CustomerId is null)
            req = new EInvoiceRequest { SourceKind = req.SourceKind, SourceId = req.SourceId, Number = req.Number, Kind = req.Kind, Simplified = false, IssuedAt = req.IssuedAt, Lines = req.Lines, By = a.UserId,
                Buyer = new ZParty("شركة العميل التجريبي", "399999999800003", null, null, new ZAddress("طريق الملك فهد", "1234", "العليا", "الرياض", "12211")), BuyerDisplayName = "شركة العميل التجريبي" };
        var t = await svc.SubmitAsync(req);
        audit.Write(a, "einvoicing", t.DocumentId, "إرسال مستند تجريبي", $"{req.Number} · {ZatcaEnvironments.KindLabel(i.Kind, simplified)} · {ZatcaEnvironments.Label(unit.Environment)} · {t.StatusLabel}");
        await db.SaveChangesAsync();
        return Ok(t);
    }
}

/// <summary>The e-invoice of one customer invoice: status on the invoice page (Costs: View) and «إرسال إلى الهيئة» (EInvoicing: Edit).</summary>
[ApiController, Route("api/invoices")]
public class InvoiceEInvoiceController(FuelUpDb db, ZatcaDb zdb, ActorAccessor actor, AuditWriter audit, EInvoiceService svc, InvoiceEInvoicing map) : ControllerBase
{
    [HttpGet("{id:guid}/einvoice")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var inv = await db.Invoices.Include(i => i.Lines).FirstOrDefaultAsync(i => i.Id == id) ?? throw new NotFoundException("الفاتورة");
        var configured = await zdb.Units.AnyAsync(u => u.Status == EgsStatus.Active);
        var d = await zdb.Documents.Where(x => x.SourceKind == InvoiceEInvoicing.Kind && x.SourceId == id).OrderByDescending(x => x.Attempt).FirstOrDefaultAsync();
        var problems = d is null && inv.Status == InvoiceStatus.Issued && configured ? await svc.CheckAsync(InvoiceEInvoicing.Request(inv, null)) : [];
        return Ok(new
        {
            configured, canSend = a.Can(Section.EInvoicing, PermissionLevel.Edit), issued = inv.Status == InvoiceStatus.Issued,
            document = d is null ? null : new
            {
                d.Id, status = d.Status.ToString(), statusLabel = EInvoiceService.Label(d.Status, d.Simplified), typeLabel = ZatcaEnvironments.KindLabel(d.Kind, d.Simplified), d.Simplified,
                environment = d.Environment.ToString(), environmentLabel = ZatcaEnvironments.Label(d.Environment), d.Icv, d.Uuid, d.Hash, d.Attempt, d.Tries, d.LastError, d.AcceptedAt, d.FirstSentAt,
                warnings = EInvoiceService.Messages(d.WarningsJson), errors = EInvoiceService.Messages(d.ErrorsJson), hasCleared = d.ClearedXml != null,
            },
            problems,
        });
    }

    [HttpPost("{id:guid}/einvoice")]
    public async Task<IActionResult> Send(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.EInvoicing, PermissionLevel.Edit);
        var last = await zdb.Documents.Where(x => x.SourceKind == InvoiceEInvoicing.Kind && x.SourceId == id).OrderByDescending(x => x.Attempt).FirstOrDefaultAsync();
        var t = await map.SubmitAsync(id, a.UserId, regenerate: last?.Status == EDocStatus.Rejected);
        audit.Write(a, "invoice", id, "إرسال الفاتورة إلى الهيئة (فاتورة)", $"{t.StatusLabel} · ICV {t.Icv} · {ZatcaEnvironments.Label(t.Environment)}");
        await db.SaveChangesAsync();
        return Ok(t);
    }
}
