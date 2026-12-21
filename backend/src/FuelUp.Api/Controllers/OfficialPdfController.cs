using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static FuelUp.Api.OfficialPdf;

namespace FuelUp.Api.Controllers;

/// <summary>
/// «PDF رسمي» (see <see cref="OfficialPdf"/>): GET /api/{quotes|invoices|carrier-bills|certificates}/{id}/pdf with the same right and module as
/// reading the record (Sales; Costs; Costs; Sales or Approve), audited «تنزيل PDF رسمي». The file is named «<title> <no>.pdf».
/// The documents themselves are built by <see cref="OfficialDocs"/>, which the portal endpoints (PortalController, …/pdf) reuse with their own scoping.
/// </summary>
[ApiController, Route("api"), Authorize]
public class OfficialPdfController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    private string Link(string path) => OfficialDocs.Link(Request, path);
    private Task<IActionResult> Send(Actor a, string entity, Guid id, OfficialDoc d, CompanyProfile co) => OfficialDocs.SendAsync(this, db, audit, a, entity, id, d, co);

    // ── عرض السعر ──────────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("quotes/{id:guid}/pdf")]
    public async Task<IActionResult> Quote(Guid id)
    {
        await ModuleGate.RequireAsync(db, Modules.Logistics);
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.View);
        var q = await db.Quotes.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("عرض السعر");
        var (d, co) = await OfficialDocs.QuoteAsync(db, q, Link($"/quotes/{q.Id}"));
        return await Send(a, "quote", q.Id, d, co);
    }

    // ── فاتورة العميل ─────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("invoices/{id:guid}/pdf")]
    public async Task<IActionResult> Invoice(Guid id, [FromServices] FuelUp.Zatca.IEInvoiceSubmitter einvoicing)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var inv = await db.Invoices.Include(i => i.Lines).FirstOrDefaultAsync(i => i.Id == id) ?? throw new NotFoundException("الفاتورة");
        var (d, co) = await OfficialDocs.InvoiceAsync(db, inv, Link($"/invoices/{inv.Id}"), einvoicing);
        return await Send(a, "invoice", inv.Id, d, co);
    }

    // ── فاتورة الناقل / المورد ─────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("carrier-bills/{id:guid}/pdf")]
    public async Task<IActionResult> Bill(Guid id)
    {
        await ModuleGate.RequireAsync(db, Modules.Logistics);
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var b = await db.CarrierBills.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("فاتورة الناقل");
        var (d, co) = await OfficialDocs.BillAsync(db, b, Link($"/carrier-bills?id={b.Id}"));
        return await Send(a, "carrierBill", b.Id, d, co);
    }

    // ── مستخلص إنجاز النقل ────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("certificates/{id:guid}/pdf")]
    public async Task<IActionResult> Certificate(Guid id)
    {
        await ModuleGate.RequireAsync(db, Modules.Projects);
        var a = await actor.GetAsync(); ProjectAccess.Read(a);
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw new NotFoundException("المستخلص");
        var (d, co) = await OfficialDocs.CertificateAsync(db, r, Link($"/projects/certificates/{r.Id}"));
        return await Send(a, "certificate", r.Id, d, co);
    }
}

/// <summary>
/// The four official documents, built from a record already loaded and scoped by the caller (office: the section right; portal: the account's own
/// carrier, sites or contracts). <paramref name="link"/> is the QR link to the record's page where the reader opens it (office page or portal page).
/// </summary>
public static class OfficialDocs
{
    public static string Link(HttpRequest req, string path) => $"{req.Scheme}://{req.Host}{path}";

    /// <summary>Renders, writes the audit row «تنزيل PDF رسمي» (with «البوابة» for a portal account) and returns the file, not cached.</summary>
    public static async Task<IActionResult> SendAsync(ControllerBase c, FuelUpDb db, AuditWriter audit, Actor a, string entity, Guid id, OfficialDoc d, CompanyProfile co, bool portal = false)
    {
        var bytes = Render(d, co);
        audit.Write(a, entity, id, "تنزيل PDF رسمي", $"{d.Title} {d.No}" + (d.QrCaption is { } q ? $" · {q}" : "") + (portal ? " · البوابة" : ""));
        await db.SaveChangesAsync();
        c.Response.Headers.CacheControl = "no-store";
        return c.File(bytes, "application/pdf", $"{d.Title} {d.No}.pdf".Replace('/', '-'));
    }

    public static async Task<(OfficialDoc, CompanyProfile)> QuoteAsync(FuelUpDb db, Quote q, string link)
    {
        var co = await CompanyProfile.LoadAsync(db);
        var contract = q.ContractId is { } cid ? await db.Contracts.Where(c => c.Id == cid).Select(c => c.No + " — " + c.Title).FirstOrDefaultAsync() : null;
        var unit = q.Basis == RateBasis.PerLiter ? "لتر" : "رحلة";
        var qty = q.Basis == RateBasis.PerLiter ? q.Qty : Math.Max(1, q.EstTrips);
        var lines = new List<string?[]> { new[] { "1", $"نقل {q.Product} — {(q.Type == OrderType.TransportAndSupply ? "نقل وتوريد" : "نقل")}" + (q.StationName is { } st ? $" من {st}" : ""), $"{Num(qty)} {unit}", Num(q.Rate), Money(q.Amount) } };
        var fuel = q.FuelPricePerLiter is { } fp ? ProjectRules.Round(fp * q.Qty) : 0m;
        if (q.FuelPricePerLiter is { } p) lines.Add(["2", $"توريد {q.Product}", $"{Num(q.Qty)} لتر", Num(p), Money(fuel)]);
        var sub = q.Amount + fuel; var vat = ProjectRules.Round(sub * co.VatRate);
        var d = new OfficialDoc
        {
            Title = "عرض سعر", No = q.No, StatusLabel = LogisticsLabels.Quote(q.Status),
            Meta = [("التاريخ", Day(Ksa.Day(q.CreatedAt))), ("صالح حتى", Day(q.ValidUntil)), ("العقد", contract ?? "—"),
                ("فترة التنفيذ", q.RequestedFrom is null && q.RequestedTo is null ? "—" : $"{Day(q.RequestedFrom is { } f ? Ksa.Day(f) : null)} — {Day(q.RequestedTo is { } t ? Ksa.Day(t) : null)}"),
                ("عدد الرحلات التقديري", Num(q.EstTrips))],
            Parties = [("إلى", q.CustomerName), ("موقع التسليم", q.Site), ("المنتج والكمية", $"{q.Product} · {Num(q.Qty)} لتر")],
            Tables =
            [
                new PdfTable { Headers = ["#", "البيان", "الكمية", $"سعر الوحدة ({Cur(co.Currency)})", $"المبلغ ({Cur(co.Currency)})"], Widths = [-22, 5, 2, 2, 2], Numeric = [false, false, true, true, true], Rows = lines },
                ..(q.Sites.Count > 1 ? new[] { new PdfTable { Title = "التوزيع على المواقع", Headers = ["#", "الموقع", "العنوان", "الكمية (لتر)"], Widths = [-22, 3, 4, 2], Numeric = [false, false, false, true],
                    Rows = q.Sites.Select((s, i) => new string?[] { (i + 1).ToString(), s.SiteName, s.Address, Num(s.Qty) }).ToList(), Footer = ["", "الإجمالي", "", Num(q.Sites.Sum(s => s.Qty))] } } : []),
            ],
            Totals = [("المجموع قبل الضريبة", Money(sub) + " " + Cur(co.Currency), false), ($"ضريبة القيمة المضافة {Pct(co.VatRate)}", Money(vat) + " " + Cur(co.Currency), false), ("الإجمالي شامل الضريبة", Money(sub + vat) + " " + Cur(co.Currency), true)],
            Notes = [q.Notes, $"المبالغ بعملة الشركة ({co.Currency})، والضريبة محسوبة بنسبتها الحالية وتُثبَّت في الفاتورة عند الإصدار."],
            QrPayload = link, QrCaption = "رابط العرض في فيول آب",
        };
        return (d, co);
    }

    public static async Task<(OfficialDoc, CompanyProfile)> InvoiceAsync(FuelUpDb db, Invoice inv, string link, FuelUp.Zatca.IEInvoiceSubmitter einvoicing)
    {
        var co = await CompanyProfile.LoadAsync(db);
        var order = inv.OrderId is { } oid ? await db.Orders.Where(o => o.Id == oid).Select(o => o.No).FirstOrDefaultAsync() : null;
        var cert = inv.CertificateId is { } ceid ? await db.Certificates.Where(c => c.Id == ceid).Select(c => c.No).FirstOrDefaultAsync() : null;
        var contract = inv.ContractId is { } cid ? await db.Contracts.Where(c => c.Id == cid).Select(c => c.No).FirstOrDefaultAsync() : null;
        var cust = await db.Customers.Where(c => c.Id == inv.CustomerId).Select(c => new { c.Name, c.Site, c.Project }).FirstOrDefaultAsync();
        var issued = inv.Status == InvoiceStatus.Issued;
        var zatca = issued && co.VatNumber is not null;
        // «الفوترة الإلكترونية»: once the invoice has an e-document, its type and its phase-2 QR (the cleared one for a standard invoice) are printed
        var einv = issued ? await einvoicing.StatusAsync(InvoiceEInvoicing.Kind, inv.Id) : null;
        if (einv?.Status is "Rejected" or "Superseded") einv = null;
        var d = new OfficialDoc
        {
            Title = einv != null ? (einv.Simplified ? "فاتورة ضريبية مبسطة" : "فاتورة ضريبية") : zatca ? "فاتورة ضريبية مبسطة" : "فاتورة", No = inv.No, StatusLabel = issued ? "صادرة" : "مسودة — غير صادرة",
            Meta = [("تاريخ الإصدار", issued ? Day(inv.IssueDate) : "—"), ("وقت الإصدار", Ksa.Text(inv.IssuedAt)), ("تاريخ الاستحقاق", Day(inv.DueDate)),
                ("مدة السداد", inv.PaymentDays > 0 ? $"{inv.PaymentDays} يومًا" : "عند الإصدار"), ("المرجع", string.Join(" · ", new[] { order is null ? null : "الطلب " + order, cert is null ? null : "المستخلص " + cert, contract is null ? null : "العقد " + contract }.Where(x => x != null)))],
            Parties = [("العميل", inv.CustomerName), ("المشروع / الموقع", cust is null ? "—" : string.Join(" — ", new[] { cust.Project, cust.Site }.Where(x => !string.IsNullOrWhiteSpace(x)))), ("العملة", inv.Currency)],
            Tables = [new PdfTable { Headers = ["#", "البيان", "الكمية", $"سعر الوحدة ({Cur(inv.Currency)})", $"المبلغ ({Cur(inv.Currency)})"], Widths = [-22, 6, 2, 2, 2], Numeric = [false, false, true, true, true],
                Rows = inv.Lines.OrderBy(l => l.LineNo).Select(l => new string?[] { l.LineNo.ToString(), l.Description, Num(l.Qty), Num(l.UnitPrice), Money(l.Amount) }).ToList() }],
            Totals = [("المجموع قبل الضريبة", Money(inv.Subtotal) + " " + Cur(inv.Currency), false), ($"ضريبة القيمة المضافة {Pct(inv.VatRate)}", Money(inv.Vat) + " " + Cur(inv.Currency), false),
                ("الإجمالي شامل الضريبة", Money(inv.Total) + " " + Cur(inv.Currency), true)],
            Notes = [issued ? null : "مسودة: ليست فاتورة صادرة ولا يُعتدّ بها قبل الإصدار.",
                zatca ? null : issued ? "لم يُسجَّل الرقم الضريبي للشركة في «إعدادات الشركة»، فلا يحمل المستند رمز الفاتورة الضريبية المبسطة." : null],
        };
        if (zatca)
            (d.QrPayload, d.QrCaption) = (ZatcaTlv(co.Name, co.VatNumber!, inv.IssuedAt ?? inv.CreatedAt, inv.Total, inv.Vat), "رمز الفاتورة الضريبية المبسطة (ZATCA)");
        else
            (d.QrPayload, d.QrCaption) = (link, "رابط الفاتورة في فيول آب");
        if (einv != null && (einv.Accepted || einv.Simplified))
            (d.QrPayload, d.QrCaption) = (einv.Qr, $"رمز الفاتورة الإلكترونية — {einv.StatusLabel}" + (einv.Environment == FuelUp.Zatca.ZatcaEnvironment.Production ? "" : " (بيئة اختبار)"));
        else if (einv != null)
        {
            (d.QrPayload, d.QrCaption) = (link, "رابط الفاتورة في فيول آب");
            d.Notes.Add("الفاتورة الضريبية بانتظار اعتماد الهيئة (التخليص)؛ تُسلَّم للعميل بعد اعتمادها، وتحمل حينها رمز الهيئة.");
        }
        if (einv != null) d.Meta.Add(("رقم المستند الفريد (UUID)", einv.Uuid.ToString()));
        return (d, co);
    }

    public static async Task<(OfficialDoc, CompanyProfile)> BillAsync(FuelUpDb db, CarrierBill b, string link)
    {
        var co = await CompanyProfile.LoadAsync(db);
        var plates = await db.Vehicles.ToDictionaryAsync(v => v.Id, v => v.Plate);
        var d = new OfficialDoc
        {
            Title = "فاتورة ناقل", No = b.No, StatusLabel = b.Status == BillStatus.Approved ? (b.Paid >= b.Total ? "معتمدة · مسددة" : "معتمدة") : "مسودة",
            Meta = [("تاريخ الفاتورة", Day(b.Date)), ("تاريخ الاستحقاق", Day(b.DueDate)), ("اعتُمدت", Ksa.Text(b.ApprovedAt)), ("سُجّلت", Ksa.Text(b.CreatedAt))],
            Parties = [("الناقل / المورد", b.PartyName), ("رقم فاتورته", b.SupplierInvoiceNo), ("العملة", co.Currency)],
            Tables = [new PdfTable { Headers = ["#", "الرحلة", "الشاحنة", "البيان", $"المبلغ ({Cur(co.Currency)})"], Widths = [-22, 2, 2, 5, 2], Numeric = [false, false, false, false, true],
                Rows = b.Lines.OrderBy(l => l.LineNo).Select(l => new string?[] { l.LineNo.ToString(), l.TripNo ?? "—", l.VehicleId is { } v ? plates.GetValueOrDefault(v) : "—", l.Description, Money(l.Amount) }).ToList() }],
            Totals = [("المجموع قبل الضريبة", Money(b.Subtotal) + " " + Cur(co.Currency), false), ($"ضريبة القيمة المضافة {Pct(b.VatRate)}", Money(b.Vat) + " " + Cur(co.Currency), false),
                ("الإجمالي شامل الضريبة", Money(b.Total) + " " + Cur(co.Currency), true), ("المسدد", Money(b.Paid) + " " + Cur(co.Currency), false), ("المتبقي", Money(b.Total - b.Paid) + " " + Cur(co.Currency), true)],
            Notes = [b.Note],
            QrPayload = link, QrCaption = "رابط الفاتورة في فيول آب",
        };
        return (d, co);
    }

    public static async Task<(OfficialDoc, CompanyProfile)> CertificateAsync(FuelUpDb db, ProgressCertificate r, string link)
    {
        var c = await db.Contracts.FirstAsync(x => x.Id == r.ContractId);
        var co = await CompanyProfile.LoadAsync(db);
        var items = await db.ContractItems.Where(i => i.ContractId == r.ContractId).ToDictionaryAsync(i => i.Id, i => i.Code);
        var lines = r.Lines.OrderBy(l => items.GetValueOrDefault(l.ContractItemId)).ThenBy(l => l.Kind).ThenBy(l => l.LineNo).ToList();
        var t = ProjectRules.Sum(r.Lines);
        var vat = ProjectRules.Round(t.Approved * co.VatRate);
        var d = new OfficialDoc
        {
            Title = "مستخلص إنجاز", No = r.No, StatusLabel = ProjectRules.Label(r.Status),
            Meta = [("الفترة", $"{Day(r.PeriodFrom)} — {Day(r.PeriodTo)}"), ("أُرسل للمراجعة", Ksa.Text(r.SubmittedAt)), ("أُنشئ", Ksa.Text(r.CreatedAt)), ("العقد", $"{c.No} — {c.Title}")],
            Parties = [("صاحب العمل", c.CustomerName), ("جهة المراجعة", string.Join(" — ", new[] { r.ReviewerName, r.ReviewerOrg }.Where(x => !string.IsNullOrWhiteSpace(x)))), ("العملة", co.Currency)],
            Tables = [new PdfTable { Headers = ["البند", "المرجع", "البيان", "التاريخ", "الكمية", "سعر الوحدة", "المبلغ", "المعتمد", "الحالة"], Widths = [-26, 2.3f, 3.8f, 1.9f, 1.3f, 1.3f, 1.7f, 1.7f, 1.9f], FontSize = 8,
                Numeric = [false, false, false, false, true, true, true, true, false],
                Rows = lines.Select(l => new string?[] { items.GetValueOrDefault(l.ContractItemId), l.Ref, l.Description + (l.ReturnReason is { } why && l.Status == CertLineStatus.Returned ? $" (أُعيد: {why})" : ""),
                    Day(l.WorkDate), Num(l.Qty), Num(l.UnitPrice), Money(l.Amount), l.ApprovedAmount is { } ap ? Money(ap) : "—", ProjectRules.Label(l.Status) }).ToList(),
                Footer = ["", "", "الإجمالي", "", "", "", Money(t.Claimed), Money(t.Approved), ""] }],
            Totals = [("المطالب به", Money(t.Claimed) + " " + Cur(co.Currency), false), ("المعتمد قبل الضريبة", Money(t.Approved) + " " + Cur(co.Currency), true),
                ($"ضريبة القيمة المضافة {Pct(co.VatRate)}", Money(vat) + " " + Cur(co.Currency), false), ("المعتمد شامل الضريبة", Money(t.Approved + vat) + " " + Cur(co.Currency), true)],
            Notes = [r.Notes, t.Returned > 0 ? $"بنود مُعادة للاستكمال بقيمة {Money(t.Returned)} {Cur(co.Currency)} لا تدخل في المعتمد." : null],
            QrPayload = link, QrCaption = "رابط المستخلص في فيول آب",
        };
        return (d, co);
    }
}
