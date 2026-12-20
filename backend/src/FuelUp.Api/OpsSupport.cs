using System.ComponentModel.DataAnnotations;
using System.Globalization;
using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

public record CompanySettingsInput([Required, StringLength(64)] string TimeZone, [Required, StringLength(3)] string Currency, [Required, StringLength(20)] string Locale,
    [Required, StringLength(8)] string VolumeUnit, [Range(typeof(decimal), "0", "1")] decimal VatRate,
    // «PDF رسمي» seller block: null = unchanged, "" = cleared. Logo: a PNG/JPEG data URL (≤ 300 KB); RemoveLogo clears it.
    [StringLength(15)] string? VatNumber = null, [StringLength(300)] string? Address = null, [StringLength(420_000)] string? Logo = null, bool RemoveLogo = false);
public record TankInput([Required, StringLength(100, MinimumLength = 1)] string Name, [Required, StringLength(40)] string Product,
    [Range(typeof(decimal), "1", "10000000")] decimal Capacity, [Range(typeof(decimal), "0", "10000000")] decimal SafetyLevel,
    [Range(typeof(decimal), "0", "10000000")] decimal DailyUsage, [StringLength(60)] string? SensorId, [Range(typeof(decimal), "0", "10000000")] decimal? SensorReading,
    DateTimeOffset? SensorAt, bool IsActive = true);
/// <summary>Kind: Issue (صرف), Transfer (تحويل to <see cref="ToTankId"/>), Count (جرد: <see cref="Qty"/> is the measured quantity).</summary>
public record MovementInput([Required, RegularExpression("^(Issue|Transfer|Count)$")] string Kind, [Range(typeof(decimal), "0", "10000000")] decimal Qty,
    Guid? ToTankId, DateTimeOffset? At, [StringLength(60)] string? Ref, [StringLength(500)] string? Note,
    [StringLength(80)] string? Equipment = null, [Range(typeof(decimal), "0", "100000000")] decimal? EquipmentMeter = null, [StringLength(100)] string? ReceivedBy = null,
    Guid? EquipmentId = null);
public record SetTankInput(Guid? TankId);
public record ChargeInput(Guid TripId, [Required, RegularExpression("^(Waiting|Toll|Return|Other)$")] string Kind, [Range(typeof(decimal), "0.01", "1000000")] decimal Amount,
    [Required, StringLength(500, MinimumLength = 3)] string Note);
public record DecisionInput([StringLength(500)] string? Note);

/// <summary>Company settings (time zone, currency, locale, unit, VAT) for the new screens.</summary>
public static class CompanySettings
{
    public static async Task<Company> GetAsync(FuelUpDb db, CancellationToken ct = default) =>
        await db.Companies.FirstOrDefaultAsync(ct) ?? throw new NotFoundException("الشركة");

    public static TimeZoneInfo Zone(Company c)
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(c.TimeZone); } catch (Exception) { return TimeZoneInfo.FindSystemTimeZoneById("Asia/Riyadh"); }
    }

    public static object View(Company c) => new { c.TimeZone, c.Currency, c.Locale, c.VolumeUnit, c.VatRate, unitLabel = UnitLabel(c.VolumeUnit) };
    public static string UnitLabel(string unit) => unit switch { "gal" => "جالون", "m3" => "م³", _ => "لتر" };

    /// <summary>Office accounts (any section other than the driver app) may read the settings.</summary>
    public static bool IsOffice(Actor a) => a.Levels.Any(l => l.Value > PermissionLevel.None && l.Key is not (Section.Driver or Section.VehicleFile or Section.Attendance));

    public static string ChargeLabel(string kind) => kind switch { "Waiting" => "رسوم انتظار", "Toll" => "رسوم طريق", "Return" => "رسوم إرجاع", _ => "رسوم أخرى" };
}

/// <summary>
/// «الفواتير»: a draft is made from the approved trips of an order that are not invoiced yet (receipt quantity × transport rate, plus the
/// fuel price for «نقل وتوريد») and their approved charges, with the company's VAT rate and currency. Issued invoices never change.
/// Costs: View reads invoices; Costs: Edit drafts and issues them.
/// </summary>
public class InvoiceService(FuelUpDb db, AuditWriter audit, PostingEngine? posting = null)
{
    /// <summary>INV-yyMM-####, per company, the month in the company's time zone, from one atomic UPSERT.</summary>
    private async Task<string> NextNoAsync(Company c, CancellationToken ct)
    {
        var period = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, CompanySettings.Zone(c)).ToString("yyMM", CultureInfo.InvariantCulture);
        var prefix = $"INV-{period}-";
        int n;
        if (db.IsPostgres && db.CurrentCompanyId is { } cid)
        {
            var like = prefix + "%";
            var from = prefix.Length + 1;
            n = (await db.Database.SqlQuery<int>($"""
                INSERT INTO invoice_counters (company_id, period, last)
                VALUES ({cid}, {period}, COALESCE((SELECT max(CAST(substring(no from {from}) AS int)) FROM invoices WHERE company_id = {cid} AND no LIKE {like}), 0) + 1)
                ON CONFLICT (company_id, period) DO UPDATE SET last = invoice_counters.last + 1
                RETURNING last AS "Value"
                """).ToListAsync(ct))[0];
        }
        else
        {
            var last = await db.Invoices.Where(t => t.No.StartsWith(prefix)).OrderByDescending(t => t.No).Select(t => t.No).FirstOrDefaultAsync(ct);
            n = (last is null ? 0 : int.Parse(last[prefix.Length..], CultureInfo.InvariantCulture)) + 1;
        }
        return prefix + n.ToString("0000", CultureInfo.InvariantCulture);
    }

    public async Task<Invoice> DraftAsync(Actor a, Guid orderId, CancellationToken ct = default)
    {
        a.Require(Section.Costs, PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync(ct) : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM customer_orders WHERE id = {orderId} FOR UPDATE", ct);   // one draft at a time per order
        var o = await db.Orders.FirstOrDefaultAsync(x => x.Id == orderId, ct) ?? throw new NotFoundException("طلب العميل");
        if (o.TransportRatePerLiter is null) throw new DomainException("حدّد أجرة النقل للتر في الطلب قبل إنشاء الفاتورة.");
        if (o.Type == OrderType.TransportAndSupply && o.FuelPricePerLiter is null) throw new DomainException("حدّد سعر الوقود للتر في طلب «نقل وتوريد» قبل إنشاء الفاتورة.");
        var company = await CompanySettings.GetAsync(db, ct);
        var invoicedTrips = db.InvoiceLines.Where(l => l.Kind == "Trip" && l.TripId != null).Select(l => l.TripId!.Value);
        // a trip put in a progress certificate («مستخلص») is billed through that certificate's invoice, never here (docs/PROJECTS.md)
        var certifiedTrips = db.CertificateLines.Where(l => l.TripId != null).Select(l => l.TripId!.Value);
        var trips = await db.Trips.Include(t => t.Deliveries)
            .Where(t => t.OrderId == orderId && t.Status == TripStatus.Approved && !invoicedTrips.Contains(t.Id) && !certifiedTrips.Contains(t.Id)).OrderBy(t => t.ApprovedAt).ToListAsync(ct);
        trips = trips.Where(t => OrderRules.Receipt(t) is > 0).ToList();
        var orderTrips = await db.Trips.Where(t => t.OrderId == orderId && t.Status == TripStatus.Approved).Select(t => new { t.Id, t.No }).ToDictionaryAsync(t => t.Id, t => t.No, ct);
        var tripIds = orderTrips.Keys.ToList();
        var invoicedCharges = db.InvoiceLines.Where(l => l.ChargeId != null).Select(l => l.ChargeId!.Value);
        var charges = await db.TripCharges.Where(c => tripIds.Contains(c.TripId) && c.Status == ApprovalState.Approved && !invoicedCharges.Contains(c.Id))
            .OrderBy(c => c.CreatedAt).ToListAsync(ct);
        if (trips.Count == 0 && charges.Count == 0)
        {
            var inCert = await db.Trips.Where(t => t.OrderId == orderId && t.Status == TripStatus.Approved && !invoicedTrips.Contains(t.Id) && certifiedTrips.Contains(t.Id)).CountAsync(ct);
            throw new DomainException(inCert > 0
                ? $"رحلات هذا الطلب المعتمدة غير المفوترة ({inCert}) مدرجة في مستخلص؛ تُفوتر من المستخلص بعد اعتماده، لا من الطلب."
                : "لا توجد رحلات معتمدة أو رسوم معتمدة غير مفوترة في هذا الطلب.");
        }

        var unit = CompanySettings.UnitLabel(company.VolumeUnit);
        var price = InvoiceMath.UnitPrice(o.Type, o.TransportRatePerLiter, o.FuelPricePerLiter);
        var perTrip = o.RateBasis == RateBasis.PerTrip && o.Type == OrderType.Transport;
        var inv = new Invoice
        {
            No = await NextNoAsync(company, ct), OrderId = o.Id, CustomerId = o.CustomerId, CustomerName = o.CustomerName, Currency = company.Currency, VatRate = company.VatRate, CreatedBy = a.UserId,
            ContractId = o.ContractId,
        };
        var n = 0;
        foreach (var t in trips)
        {
            var qty = OrderRules.Receipt(t)!.Value;
            var receipts = string.Join("، ", t.Deliveries.Where(d => d.SubmittedAt != null && !string.IsNullOrEmpty(d.ReceiptNo)).Select(d => d.ReceiptNo));
            inv.Lines.Add(new InvoiceLine
            {
                // «للرحلة»: a flat price per trip (transport only); else the receipt quantity × the price per unit
                InvoiceId = inv.Id, LineNo = ++n, Kind = "Trip", TripId = t.Id, Qty = perTrip ? 1 : qty, UnitPrice = price, Amount = perTrip ? InvoiceMath.Round(price) : InvoiceMath.LineAmount(qty, price),
                Description = $"{(o.Type == OrderType.TransportAndSupply ? "نقل وتوريد" : "نقل")} {o.Product} · الرحلة {t.No} · سند الاستلام {receipts} · {qty.ToString("#,0.##", CultureInfo.InvariantCulture)} {unit}",
            });
        }
        foreach (var c in charges)
            inv.Lines.Add(new InvoiceLine
            {
                InvoiceId = inv.Id, LineNo = ++n, Kind = "Charge", TripId = c.TripId, ChargeId = c.Id, Qty = 1, UnitPrice = c.Amount, Amount = InvoiceMath.Round(c.Amount),
                Description = $"{CompanySettings.ChargeLabel(c.Kind)} · الرحلة {orderTrips.GetValueOrDefault(c.TripId)} · {c.Note}",
            });
        (inv.Subtotal, inv.Vat, inv.Total) = InvoiceMath.Totals(inv.Lines.Select(l => l.Amount), inv.VatRate);
        db.Invoices.Add(inv);
        var detail = $"{inv.No} · {trips.Count} رحلة · {charges.Count} رسوم · الإجمالي {inv.Total.ToString("#,0.00", CultureInfo.InvariantCulture)} {inv.Currency}";
        audit.Write(a, "invoice", inv.Id, "إنشاء مسودة فاتورة", detail);
        audit.Write(a, "order", o.Id, "إنشاء مسودة فاتورة", detail);
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return inv;
    }

    public async Task<Invoice> IssueAsync(Actor a, Guid id, CancellationToken ct = default)
    {
        a.Require(Section.Costs, PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync(ct) : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM invoices WHERE id = {id} FOR UPDATE", ct);
        var inv = await db.Invoices.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("الفاتورة");
        if (inv.Status == InvoiceStatus.Issued) throw new DomainException($"الفاتورة {inv.No} صادرة ولا تُعدَّل.");
        inv.Status = InvoiceStatus.Issued; inv.IssuedAt = DateTimeOffset.UtcNow; inv.IssuedBy = a.UserId;
        // «تاريخ الاستحقاق»: issue day (KSA) + the payment days of the contract (the order's, or the certificate's); no contract = due on issue
        inv.ContractId ??= inv.OrderId is { } ordId ? await db.Orders.Where(o => o.Id == ordId).Select(o => o.ContractId).FirstOrDefaultAsync(ct)
            : inv.CertificateId is { } certId ? await db.Certificates.Where(c => c.Id == certId).Select(c => (Guid?)c.ContractId).FirstOrDefaultAsync(ct) : null;
        inv.PaymentDays = inv.ContractId is { } kid ? await db.Contracts.Where(c => c.Id == kid).Select(c => c.PaymentDays).FirstOrDefaultAsync(ct) : 0;
        inv.IssueDate = Ksa.Day(inv.IssuedAt.Value);
        inv.DueDate = Aging.Due(inv.IssueDate.Value, inv.PaymentDays);
        audit.Write(a, "invoice", inv.Id, "إصدار الفاتورة", $"{inv.No} · {inv.Total.ToString("#,0.00", CultureInfo.InvariantCulture)} {inv.Currency} · يستحق {inv.DueDate:yyyy-MM-dd}"
            + (inv.PaymentDays == 0 ? " (عند الإصدار)" : $" ({inv.PaymentDays} يومًا)"));
        if (inv.OrderId is { } oid) audit.Write(a, "order", oid, "إصدار الفاتورة", inv.No);
        if (inv.CertificateId is { } cid) audit.Write(a, "certificate", cid, "إصدار فاتورة المستخلص", $"{inv.No} · {inv.Total.ToString("#,0.00", CultureInfo.InvariantCulture)} {inv.Currency}");
        // «حد الائتمان»: a blocking limit refuses the issue; a warning limit is recorded in the audit
        if (await CreditCheck.GuardAsync(db, inv.CustomerId, inv.Total, inv.CustomerName, ct) is { } warn) audit.Write(a, "invoice", inv.Id, "تنبيه حد الائتمان", warn);
        // «المحاسبة»: the issue posts its entry (AR / revenue / VAT) in the same transaction, and queues it for e-invoicing
        if (posting != null && await posting.OnInvoiceIssuedAsync(a, inv, ct) is { } entry)
        {
            audit.Write(a, "invoice", inv.Id, "قيد الفاتورة", $"{entry.No} · مدين ذمم العملاء {inv.Total.ToString("#,0.00", CultureInfo.InvariantCulture)}");
            EInvoicing.Queue(db, "invoice", inv.Id, inv.No, "Standard");
        }
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return inv;
    }

    /// <summary>
    /// «فاتورة المستخلص»: a draft from a progress certificate whose lines are all decided (approved or returned; none still under review or unsent).
    /// Its lines are the approved lines only — trips (approved quantity and amount; Kind "Trip", so the unique trip index keeps a trip in one invoice ever),
    /// progress claims and change orders — at the company's VAT rate. A certificate is invoiced once (unique index). A trip already billed by an order
    /// invoice cannot be billed again: the draft is refused and names it (the certificate refuses such a trip in the first place).
    /// </summary>
    public async Task<Invoice> DraftFromCertificateAsync(Actor a, Guid certificateId, CancellationToken ct = default)
    {
        a.Require(Section.Costs, PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync(ct) : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM progress_certificates WHERE id = {certificateId} FOR UPDATE", ct);
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == certificateId, ct) ?? throw new NotFoundException("المستخلص");
        if (await db.Invoices.Where(i => i.CertificateId == r.Id).Select(i => i.No).FirstOrDefaultAsync(ct) is { } done)
            throw new DomainException($"المستخلص {r.No} مفوتر في الفاتورة {done}؛ يُفوتر المستخلص مرة واحدة.");
        if (r.Status is not (CertificateStatus.Approved or CertificateStatus.PartiallyApproved))
            throw new DomainException($"المستخلص {r.No} {ProjectRules.Label(r.Status)}؛ تُنشأ الفاتورة من مستخلص معتمد.");
        var open = r.Lines.Where(l => l.Status is CertLineStatus.Draft or CertLineStatus.Submitted).Select(l => l.Ref).ToList();
        if (open.Count > 0) throw new DomainException($"بنود المستخلص {r.No} لم يُبت فيها بعد ({string.Join("، ", open.Take(5))}{(open.Count > 5 ? "…" : "")}); انتظر قرار المراجع قبل الفوترة.");
        var approved = r.Lines.Where(l => l.Status == CertLineStatus.Approved).OrderBy(l => l.Kind == CertLineKind.ChangeOrder).ThenBy(l => l.LineNo).ToList();
        if (approved.Count == 0) throw new DomainException($"لا توجد بنود معتمدة في المستخلص {r.No}.");
        var tids = approved.Where(l => l.TripId != null).Select(l => l.TripId!.Value).ToList();
        var billed = await db.InvoiceLines.Where(l => l.Kind == "Trip" && l.TripId != null && tids.Contains(l.TripId.Value))
            .Join(db.Invoices, l => l.InvoiceId, i => i.Id, (l, i) => new { l.TripId, i.No }).ToListAsync(ct);
        if (billed.Count > 0)
            throw new DomainException("رحلات مفوترة من قبل في فاتورة الطلب: " + string.Join("، ", billed.Select(b => $"{approved.First(l => l.TripId == b.TripId).Ref} ({b.No})")) + "؛ لا تُفوتر الرحلة مرتين.");
        var c = await db.Contracts.FirstAsync(x => x.Id == r.ContractId, ct);
        var items = await db.ContractItems.Where(i => i.ContractId == c.Id).ToDictionaryAsync(i => i.Id, ct);
        var company = await CompanySettings.GetAsync(db, ct);
        var inv = new Invoice
        {
            No = await NextNoAsync(company, ct), CertificateId = r.Id, ContractId = c.Id, CustomerId = c.CustomerId, CustomerName = c.CustomerName, Currency = company.Currency, VatRate = company.VatRate, CreatedBy = a.UserId,
        };
        var n = 0;
        foreach (var l in approved)
        {
            var it = items.GetValueOrDefault(l.ContractItemId);
            var code = it is null ? "" : $"البند {it.Code} · ";
            var desc = l.Kind switch
            {
                CertLineKind.Progress => $"{code}{it?.Description} · الإنجاز التراكمي {ProjectAccess.Num(l.PrevProgress ?? 0)} ← {ProjectAccess.Num((l.PrevProgress ?? 0) + (l.ApprovedQty ?? l.Qty))}{(it?.Unit == ItemUnit.Lump ? "%" : " " + (it is null ? "" : ProjectRules.UnitLabel(it)))}",
                _ => $"{code}{l.Description}",
            };
            inv.Lines.Add(new InvoiceLine
            {
                InvoiceId = inv.Id, LineNo = ++n, Kind = l.Kind == CertLineKind.Trip ? "Trip" : l.Kind.ToString(), TripId = l.TripId, CertificateLineId = l.Id,
                Qty = l.ApprovedQty ?? l.Qty, UnitPrice = l.UnitPrice, Amount = l.ApprovedAmount ?? l.Amount, Description = $"المستخلص {r.No} · {desc}",
            });
        }
        (inv.Subtotal, inv.Vat, inv.Total) = InvoiceMath.Totals(inv.Lines.Select(l => l.Amount), inv.VatRate);
        db.Invoices.Add(inv);
        var detail = $"{inv.No} · المستخلص {r.No} · {approved.Count} بندًا معتمدًا · الإجمالي {inv.Total.ToString("#,0.00", CultureInfo.InvariantCulture)} {inv.Currency}";
        audit.Write(a, "invoice", inv.Id, "إنشاء مسودة فاتورة من المستخلص", detail);
        audit.Write(a, "certificate", r.Id, "إنشاء مسودة فاتورة", detail);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException e) when (ProjectAccess.IsUnique(e)) { throw new DomainException($"المستخلص {r.No} أو إحدى رحلاته فُوترت في اللحظة نفسها؛ لا يُفوتر التنفيذ مرتين."); }
        if (tx != null) await tx.CommitAsync(ct);
        return inv;
    }

    public static object View(Invoice i, IReadOnlyDictionary<Guid, string> names, string? orderNo = null, string? certificateNo = null) => new
    {
        i.Id, i.No, i.OrderId, orderNo, i.CertificateId, certificateNo, i.CustomerId, i.CustomerName, status = i.Status, statusLabel = i.Status == InvoiceStatus.Issued ? "صادرة" : "مسودة",
        i.Currency, i.VatRate, i.Subtotal, i.Vat, i.Total, i.CreatedAt, createdBy = names.GetValueOrDefault(i.CreatedBy), i.IssuedAt,
        i.ContractId, i.IssueDate, i.PaymentDays, dueDate = InvoiceBook.DueOf(i),
        issuedBy = i.IssuedBy is { } u ? names.GetValueOrDefault(u) : null,
        lines = i.Lines.OrderBy(l => l.LineNo).Select(l => new { l.Id, l.LineNo, l.Kind, l.TripId, l.ChargeId, l.CertificateLineId, l.Description, l.Qty, l.UnitPrice, l.Amount }),
    };
}

/// <summary>
/// «مطابقة الشحنة»: for each trip of an order, the quantity at every stage — requested → loaded (loading document) → delivered (meter) →
/// receipt (customer's receipt) → added to the site tank → invoiced — with the difference from the previous stage, the tolerance,
/// the evidence that opens from the page (photos and documents), who did and who approved it. The stage where a difference first appears is marked.
/// </summary>
public class ReconciliationBuilder(FuelUpDb db, TankLedger tanks)
{
    private static readonly Dictionary<string, string> PhotoLabels = new()
    {
        ["load-doc"] = "صورة سند التحميل", ["meter-start"] = "عداد بداية التعبئة", ["meter-end"] = "عداد نهاية التعبئة", ["seals"] = "الأختام",
        ["unload-meter-before"] = "العداد قبل التفريغ", ["unload-meter-after"] = "العداد بعد التفريغ", ["receipt"] = "صورة سند الاستلام",
    };
    private static readonly string[] LoadedTrip = ["load-doc", "meter-start", "meter-end"], LoadedReport = [LoadingDocRules.LoadingDoc, LoadingDocRules.PreFill, LoadingDocRules.PostFill];
    private static readonly string[] DeliveredTrip = ["unload-meter-before", "unload-meter-after"], DeliveredReport = ["meter-before", "meter-after", LoadingDocRules.Arrival, LoadingDocRules.PostUnload];
    private static readonly string[] ReceiptTrip = ["receipt"];

    public record Evidence(string Kind, string Label, Guid? AttachmentId, string? Url, DateTimeOffset? At, string? By, bool CanOpen, string? Ref = null);

    public async Task<object> BuildAsync(Actor a, CustomerOrder o, CancellationToken ct = default)
    {
        var company = await CompanySettings.GetAsync(db, ct);
        var tol = await TripService.ToleranceOf(db, ct);
        var trips = await db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Where(t => t.OrderId == o.Id && t.Status != TripStatus.Cancelled)
            .OrderBy(t => t.CreatedAt).ToListAsync(ct);
        var ids = trips.Select(t => t.Id).ToList();
        var reports = await db.FillReports.Where(r => ids.Contains(r.TripId)).ToDictionaryAsync(r => r.TripId, ct);
        var reportIds = reports.Values.Select(r => r.Id).ToList();
        var atts = await db.Attachments.Where(x => (x.OwnerType == "trip" && ids.Contains(x.OwnerId)) || (x.OwnerType == "fillreport" && reportIds.Contains(x.OwnerId)))
            .OrderBy(x => x.UploadedAt).ToListAsync(ct);
        var moves = await db.TankMovements.Where(m => m.TripId != null && ids.Contains(m.TripId.Value) && m.Kind == TankMovementKind.Receipt).ToDictionaryAsync(m => m.TripId!.Value, ct);
        var siteTanks = await db.SiteTanks.Where(x => x.CustomerId == o.CustomerId).OrderBy(x => x.Name).ToListAsync(ct);
        var lines = await db.InvoiceLines.Where(l => l.TripId != null && ids.Contains(l.TripId.Value)).ToListAsync(ct);
        var invIds = lines.Select(l => l.InvoiceId).Distinct().ToList();
        var invoices = await db.Invoices.Include(i => i.Lines).Where(i => i.OrderId == o.Id || invIds.Contains(i.Id)).OrderBy(i => i.CreatedAt).ToListAsync(ct);
        var charges = await db.TripCharges.Where(c => ids.Contains(c.TripId)).OrderBy(c => c.CreatedAt).ToListAsync(ct);
        var uids = trips.SelectMany(t => new[] { (Guid?)t.CreatedBy, t.ApprovedBy, t.Loading?.ByUserId })
            .Concat(reports.Values.Select(r => r.ReviewedBy)).Concat(atts.Select(x => (Guid?)x.ByUserId)).Concat(moves.Values.Select(m => (Guid?)m.ByUserId))
            .Concat(invoices.SelectMany(i => new[] { (Guid?)i.CreatedBy, i.IssuedBy })).Concat(charges.SelectMany(c => new[] { (Guid?)c.CreatedBy, c.DecidedBy }))
            .Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        var names = await db.Users.Where(u => uids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, ct);
        string? Name(Guid? id) => id is { } x ? names.GetValueOrDefault(x) : null;
        var money = a.Can(Section.Costs);
        bool canTrip = a.Can(Section.Ops) || a.Can(Section.Moves) || a.Can(Section.Approve), canReport = a.Can(Section.FillReports);

        List<Evidence> Photos(Trip t, string[] tripKinds, string[] reportKinds)
        {
            var list = new List<Evidence>();
            foreach (var x in atts.Where(x => x.OwnerType == "trip" && x.OwnerId == t.Id && tripKinds.Contains(x.Kind)).GroupBy(x => x.Kind).Select(g => g.Last()))
                list.Add(new Evidence("photo", PhotoLabels.GetValueOrDefault(x.Kind, x.Kind), x.Id, $"/api/attachments/{x.Id}", x.CapturedAt ?? x.UploadedAt, Name(x.ByUserId), canTrip));
            if (reports.TryGetValue(t.Id, out var rep))
                foreach (var x in atts.Where(x => x.OwnerType == "fillreport" && x.OwnerId == rep.Id && reportKinds.Contains(x.Kind)).GroupBy(x => x.Kind).Select(g => g.Last())
                             .OrderBy(x => Array.IndexOf(reportKinds, x.Kind)))
                    list.Add(new Evidence("photo", FillReportsController.SlotLabel(x.Kind), x.Id, $"/api/attachments/{x.Id}", x.CapturedAt ?? x.UploadedAt, Name(x.ByUserId), canReport, rep.No));
            return list;
        }

        var rows = new List<object>();
        var sums = new decimal?[6];
        foreach (var t in trips)
        {
            var rep = reports.GetValueOrDefault(t.Id);
            var done = t.Deliveries.Where(d => d.SubmittedAt != null).OrderBy(d => d.Seq).ToList();
            var metered = done.Any(d => d.MeterQty != null);
            var lastAt = done.LastOrDefault()?.SubmittedAt;
            var receiptNos = string.Join("، ", done.Select(d => d.ReceiptNo).Where(x => !string.IsNullOrEmpty(x)));
            var mv = moves.GetValueOrDefault(t.Id);
            var tripLine = lines.FirstOrDefault(l => l.TripId == t.Id && l.Kind == "Trip");
            var inv = tripLine is null ? null : invoices.FirstOrDefault(i => i.Id == tripLine.InvoiceId);
            var (tankId, tankReason) = mv is null ? await tanks.ResolveAsync(t, ct) : (mv.TankId, null);
            var tank = siteTanks.FirstOrDefault(x => x.Id == (mv?.TankId ?? tankId));

            // direct fueling of equipment is consumed at the site, not stocked: it counts at the «tank» stage beside the tank receipt once approved
            var direct = t.Status == TripStatus.Approved ? DirectFuel.Direct(t) : 0;
            var toTank = DirectFuel.TankReceipt(t);
            decimal?[] q = [t.QtyRequested, t.Loading?.Qty, OrderRules.Delivered(t), OrderRules.Receipt(t), mv is null && direct == 0 ? null : (mv?.Qty ?? 0) + direct, tripLine?.Qty];
            var tolerance = tol.For(t.Loading?.Qty ?? t.QtyRequested);
            var diffs = ShipmentChain.Diffs(q, tolerance);
            var first = ShipmentChain.FirstDiff(diffs);
            for (var i = 0; i < 6; i++) if (q[i] is { } v) sums[i] = (sums[i] ?? 0) + v;

            string? tankStatus = mv is not null || (direct > 0 && toTank is not > 0) ? null
                : t.Status != TripStatus.Approved ? (OrderRules.Receipt(t) is null ? "لم يُسلَّم بعد" : "يُضاف للمخزون عند اعتماد الرحلة")
                : OrderRules.Receipt(t) is not > 0 ? "لا توجد كمية في سند الاستلام"
                : tankReason is not null ? $"لم يُضف للمخزون: {tankReason}"
                : "لم يُضف للمخزون: اعتُمدت الرحلة قبل تسجيل الخزان (أضفه من «خزان الرحلة»)";
            string? invoiceStatus = tripLine is not null ? null : t.Status != TripStatus.Approved ? "يُفوتر بعد اعتماد الرحلة" : "لم يُفوتر بعد";

            var stages = new List<object>();
            for (var i = 0; i < 6; i++)
            {
                var key = ShipmentChain.Stages[i].Key;
                List<Evidence> ev = []; DateTimeOffset? at = null; string? by = null, approvedBy = null, note = null, docNo = null, status = null; object? extra = null;
                switch (key)
                {
                    case "requested":
                        at = t.CreatedAt; by = Name(t.CreatedBy); docNo = t.SourceRef; note = t.Eta is { } eta ? $"الوصول المتوقع {Format(eta, company)}" : null;
                        break;
                    case "loaded":
                        if (t.Loading is { } l)
                        {
                            at = l.At; by = Name(l.ByUserId); docNo = rep?.LoadingDocNo ?? l.DocNo;
                            ev.Add(new Evidence("document", $"سند التحميل {l.DocNo}", null, null, l.At, Name(l.ByUserId), true, l.DocNo));
                            extra = new { meterStart = l.MeterStart, meterEnd = l.MeterEnd, loadMeterQty = l.MeterStart is { } s && l.MeterEnd is { } e ? e - s : (decimal?)null };
                        }
                        else status = "لم يُحمَّل بعد";
                        ev.AddRange(Photos(t, LoadedTrip, LoadedReport));
                        if (rep is { Status: FillReportStatus.Approved }) { approvedBy = Name(rep.ReviewedBy); note = rep.ReviewNote; }
                        break;
                    case "delivered":
                        if (done.Count > 0)
                        {
                            at = lastAt; by = Name(t.Loading?.ByUserId);
                            extra = new { meterBefore = done.First().MeterBefore, meterAfter = done.Last().MeterAfter, metered, secretMeter = rep is null ? null : new { rep.MeterBefore, rep.MeterAfter, rep.SecretMeterSerial } };
                            if (!metered) note = "الشاحنة بدون عداد: المسلّم = كمية سند الاستلام";
                        }
                        else status = "لم يُفرَّغ بعد";
                        ev.AddRange(Photos(t, DeliveredTrip, DeliveredReport));
                        if (!string.IsNullOrEmpty(t.ReviewReason)) { note = (note is null ? "" : note + " · ") + $"سبب المراجعة: {t.ReviewReason}"; }
                        break;
                    case "receipt":
                        if (done.Count > 0) { at = lastAt; docNo = receiptNos; ev.Add(new Evidence("document", $"سند الاستلام {receiptNos}", null, null, lastAt, null, true, receiptNos)); }
                        else status = "لا يوجد سند استلام بعد";
                        ev.AddRange(Photos(t, ReceiptTrip, []));
                        if (t.Status == TripStatus.Approved) { approvedBy = Name(t.ApprovedBy); note = t.Resolution is { } r ? $"قرار التسوية: {r}" : t.ApprovalNote; }
                        break;
                    case "tank":
                        if (mv is not null)
                        {
                            at = mv.At; by = Name(mv.ByUserId); docNo = $"#{mv.Seq}";
                            ev.Add(new Evidence("movement", $"حركة استلام #{mv.Seq} — {tank?.Name}", null, null, mv.At, Name(mv.ByUserId), true, mv.Id.ToString()));
                            extra = new { movementId = mv.Id, tankId = mv.TankId, tankName = tank?.Name, balanceAfter = mv.BalanceAfter, seq = mv.Seq };
                        }
                        else { status = tankStatus; extra = new { tankId, tankName = tank?.Name, reason = tankReason }; }
                        if (direct > 0)
                        {
                            at ??= lastAt;
                            var eq = string.Join("، ", t.Deliveries.Where(DirectFuel.IsEquipment).Select(d => d.Equipment!.Trim()).Distinct());
                            note = $"منها {direct:#,0.##} لتر تزويد مباشر للمعدات ({eq}) خارج رصيد الخزان";
                            extra = new { movementId = mv?.Id, tankId = mv?.TankId ?? tankId, tankName = tank?.Name, balanceAfter = mv?.BalanceAfter, seq = mv?.Seq, direct, equipment = eq };
                        }
                        break;
                    case "invoiced":
                        if (tripLine is not null && inv is not null)
                        {
                            at = inv.IssuedAt ?? inv.CreatedAt; by = Name(inv.IssuedBy ?? inv.CreatedBy); docNo = inv.No;
                            ev.Add(new Evidence("invoice", $"الفاتورة {inv.No} ({(inv.Status == InvoiceStatus.Issued ? "صادرة" : "مسودة")})", null, null, at, by, money, inv.Id.ToString()));
                            extra = new { invoiceId = inv.Id, invoiceNo = inv.No, invoiceStatus = inv.Status, lineAmount = money ? tripLine.Amount : (decimal?)null, unitPrice = money ? tripLine.UnitPrice : (decimal?)null };
                        }
                        else status = invoiceStatus;
                        break;
                }
                stages.Add(new
                {
                    key, label = ShipmentChain.Stages[i].Label, qty = q[i], diffFromPrevious = diffs[i].Diff, withinTolerance = diffs[i].Within, isFirstDiff = first == i,
                    at, by, docNo, approvedBy, note, status, evidence = ev, detail = extra,
                });
            }
            var tCharges = charges.Where(c => c.TripId == t.Id).ToList();
            rows.Add(new
            {
                t.Id, t.No, status = t.Status, statusLabel = TripWorkflow.Label(t.Status), driver = t.Snapshot?.DriverName, plate = t.Snapshot?.Plate, t.Eta, t.TankId,
                tolerance, firstDiffStage = first is { } f ? ShipmentChain.Stages[f].Key : null, firstDiffLabel = first is { } f2 ? ShipmentChain.Stages[f2].Label : null,
                fillReport = rep is null ? null : new { rep.Id, rep.No, status = rep.Status },
                stages,
                charges = tCharges.Select(c => new
                {
                    c.Id, c.Kind, kindLabel = CompanySettings.ChargeLabel(c.Kind), amount = money ? c.Amount : (decimal?)null, c.Note, status = c.Status, c.CreatedAt, createdBy = Name(c.CreatedBy),
                    decidedBy = Name(c.DecidedBy), c.DecidedAt, c.DecisionNote, invoiced = lines.Any(l => l.ChargeId == c.Id),
                }),
            });
        }

        object? cost = null;
        if (money)
        {
            var receiptQty = trips.Where(t => t.Status == TripStatus.Approved).Sum(t => OrderRules.Receipt(t) ?? 0);
            var fuelPrice = o.Type == OrderType.TransportAndSupply ? o.FuelPricePerLiter ?? 0 : 0;
            var fuel = InvoiceMath.Round(receiptQty * fuelPrice);
            var transport = InvoiceMath.Round(receiptQty * (o.TransportRatePerLiter ?? 0));
            var approvedCharges = charges.Where(c => c.Status == ApprovalState.Approved).Sum(c => c.Amount);
            var pendingCharges = charges.Where(c => c.Status == ApprovalState.Pending).Sum(c => c.Amount);
            var total = fuel + transport + approvedCharges;
            cost = new
            {
                basis = "الرحلات المعتمدة بكمية سند الاستلام، والرسوم المعتمدة فقط", receiptQty, o.TransportRatePerLiter, fuelPricePerLiter = o.Type == OrderType.TransportAndSupply ? o.FuelPricePerLiter : null,
                fuel, transport, charges = approvedCharges, pendingCharges, total, costPerLiter = receiptQty > 0 ? Math.Round(total / receiptQty, 4) : (decimal?)null, currency = company.Currency,
            };
        }
        return new
        {
            order = new { o.Id, o.No, o.CustomerId, o.CustomerName, o.Site, type = o.Type, typeLabel = OrderRules.TypeLabel(o.Type), o.Product, o.QtyRequested, o.TankId, status = o.Status, statusLabel = OrderRules.StatusLabel(o.Status) },
            settings = CompanySettings.View(company),
            stages = ShipmentChain.Stages.Select(s => new { key = s.Key, label = s.Label }),
            totals = ShipmentChain.Stages.Select((s, i) => new { key = s.Key, label = s.Label, qty = i == 0 ? o.QtyRequested : sums[i], tripsQty = sums[i] }),
            trips = rows,
            cost,
            tanks = siteTanks.Select(x => new { x.Id, x.Name, x.Product, x.Capacity, x.Balance, x.SafetyLevel, x.IsActive }),
            invoices = money ? invoices.Select(i => InvoiceService.View(i, names, o.No)) : null,
            can = new
            {
                invoice = a.Can(Section.Costs, PermissionLevel.Edit), addCharge = a.Can(Section.Ops, PermissionLevel.Edit), decideCharge = a.Can(Section.Approve, PermissionLevel.Edit),
                setTank = a.Can(Section.Sites, PermissionLevel.Edit), money,
            },
        };
    }

    private static string Format(DateTimeOffset t, Company c) => TimeZoneInfo.ConvertTime(t, CompanySettings.Zone(c)).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);
}
