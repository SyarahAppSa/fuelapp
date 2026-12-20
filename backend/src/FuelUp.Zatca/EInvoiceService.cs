using System.Diagnostics;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using System.Text.RegularExpressions;
using FuelUp.Domain;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace FuelUp.Zatca;

/// <summary>
/// «الفوترة الإلكترونية»: onboarding of units (key, CSR, compliance CSID with OTP, compliance checks, production CSID), stamping of documents
/// on the unit's chain, clearance / reporting with idempotent retries, and the outcome handed to listeners once.
/// </summary>
public sealed class EInvoiceService(ZatcaDb db, FatooraClient client, IDataProtectionProvider dp, IEnumerable<IEInvoiceEvents> listeners, ILogger<EInvoiceService> log)
    : IEInvoiceSubmitter
{
    public const string Version = "1.0";
    private static readonly TimeZoneInfo Ksa = TimeZoneInfo.FindSystemTimeZoneById("Asia/Riyadh");
    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);
    private IDataProtector Protector => dp.CreateProtector("FuelUp.Zatca.Secrets.v1");

    private string Protect(string v) => Protector.Protect(v);
    private string Unprotect(string v) => Protector.Unprotect(v);

    public static DateTime KsaLocal(DateTimeOffset t) => TimeZoneInfo.ConvertTime(t, Ksa).DateTime;

    // ── validation ──────────────────────────────────────────────────────────────────────────────────────────────────
    private static readonly Regex VatRx = new("^3[0-9]{13}3$"), Building = new("^[0-9]{4}$"), Postal = new("^[0-9]{5}$");
    public static readonly string[] SellerSchemes = ["CRN", "MOM", "MLS", "700", "SAG", "OTH"];
    public static readonly string[] BuyerSchemes = ["TIN", "CRN", "MOM", "MLS", "700", "SAG", "NAT", "GCC", "IQA", "PAS", "OTH"];

    public static List<string> SellerProblems(EInvoiceProfile? p)
    {
        if (p is null) return ["أدخل بيانات الكيان المفوتر في «إعدادات الفوترة الإلكترونية»."];
        var r = new List<string>();
        if (string.IsNullOrWhiteSpace(p.LegalNameAr)) r.Add("الاسم القانوني للبائع مطلوب.");
        if (!VatRx.IsMatch(p.VatNumber ?? "")) r.Add("الرقم الضريبي للبائع 15 رقمًا يبدأ وينتهي بالرقم 3.");
        if (!SellerSchemes.Contains(p.IdScheme)) r.Add("نوع معرّف البائع غير صحيح (CRN، MOM، MLS، 700، SAG، OTH).");
        if (string.IsNullOrWhiteSpace(p.IdValue) || !Regex.IsMatch(p.IdValue, "^[A-Za-z0-9]{1,50}$")) r.Add("رقم السجل التجاري (أو المعرّف الآخر) للبائع مطلوب: أرقام وحروف لاتينية فقط.");
        r.AddRange(AddressProblems("البائع", p.Street, p.BuildingNo, p.District, p.City, p.PostalCode, p.AdditionalNo));
        return r;
    }

    public static List<string> BuyerProblems(EInvoiceBuyer? b)
    {
        if (b is null) return ["البيانات الضريبية للعميل غير مسجلة (الاسم القانوني والعنوان والرقم الضريبي) — أكملها في «إعدادات الفوترة الإلكترونية ← بيانات العملاء»."];
        if (b.Simplified) return [];
        var r = new List<string>();
        if (string.IsNullOrWhiteSpace(b.LegalName)) r.Add("الاسم القانوني للعميل مطلوب.");
        if (!string.IsNullOrWhiteSpace(b.VatNumber) && !VatRx.IsMatch(b.VatNumber)) r.Add("الرقم الضريبي للعميل 15 رقمًا يبدأ وينتهي بالرقم 3.");
        if (string.IsNullOrWhiteSpace(b.VatNumber) && (string.IsNullOrWhiteSpace(b.IdValue) || !BuyerSchemes.Contains(b.IdScheme ?? "")))
            r.Add("العميل غير مسجل في ضريبة القيمة المضافة: أدخل معرّفًا آخر ونوعه (سجل تجاري CRN، هوية NAT…).");
        if (b.Country == "SA") r.AddRange(AddressProblems("العميل", b.Street, b.BuildingNo, b.District, b.City, b.PostalCode, b.AdditionalNo));
        else if (string.IsNullOrWhiteSpace(b.Street) || string.IsNullOrWhiteSpace(b.City)) r.Add("عنوان العميل (الشارع والمدينة) مطلوب.");
        return r;
    }

    private static IEnumerable<string> AddressProblems(string who, string? street, string? building, string? district, string? city, string? postal, string? additional)
    {
        if (string.IsNullOrWhiteSpace(street)) yield return $"اسم الشارع في عنوان {who} مطلوب.";
        if (!Building.IsMatch(building ?? "")) yield return $"رقم المبنى في عنوان {who} 4 أرقام.";
        if (string.IsNullOrWhiteSpace(district)) yield return $"الحي في عنوان {who} مطلوب.";
        if (string.IsNullOrWhiteSpace(city)) yield return $"المدينة في عنوان {who} مطلوبة.";
        if (!Postal.IsMatch(postal ?? "")) yield return $"الرمز البريدي في عنوان {who} 5 أرقام.";
        if (!string.IsNullOrWhiteSpace(additional) && !Building.IsMatch(additional)) yield return $"الرقم الإضافي في عنوان {who} 4 أرقام.";
    }

    public static ZParty Seller(EInvoiceProfile p, EInvoiceBranch? branch)
    {
        var useBranch = branch is { Street: { Length: > 0 }, BuildingNo: { Length: > 0 }, District: { Length: > 0 }, City: { Length: > 0 }, PostalCode: { Length: > 0 } };
        var a = useBranch ? new ZAddress(branch!.Street!, branch.BuildingNo!, branch.District!, branch.City!, branch.PostalCode!, branch.AdditionalNo)
                          : new ZAddress(p.Street, p.BuildingNo, p.District, p.City, p.PostalCode, p.AdditionalNo);
        return new ZParty(p.LegalNameAr.Trim(), p.VatNumber.Trim(), p.IdScheme, p.IdValue.Trim(), a);
    }

    public static ZParty Buyer(EInvoiceBuyer b) => new(b.LegalName.Trim(), Blank(b.VatNumber), Blank(b.VatNumber) is null ? b.IdScheme : null, Blank(b.VatNumber) is null ? Blank(b.IdValue) : null,
        string.IsNullOrWhiteSpace(b.Street) ? null : new ZAddress(b.Street!.Trim(), b.BuildingNo?.Trim() ?? "", b.District?.Trim() ?? "", b.City?.Trim() ?? "", b.PostalCode?.Trim() ?? "", Blank(b.AdditionalNo), b.Country));

    private static string? Blank(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();

    // ── onboarding ──────────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>A new unit: its key pair and CSR are made at once (the key never leaves the server).</summary>
    public async Task<EgsUnit> CreateUnitAsync(string name, Guid? branchId, ZatcaEnvironment env, string location, string? industry, string invoiceType, Guid by, CancellationToken ct = default)
    {
        var p = await db.Profiles.FirstOrDefaultAsync(ct);
        var problems = SellerProblems(p);
        if (problems.Count > 0) throw new DomainException("أكمل بيانات الكيان المفوتر قبل إضافة وحدة: " + string.Join(" ", problems));
        if (!Regex.IsMatch(invoiceType, "^[01]{2}00$") || invoiceType == "0000") throw new DomainException("نوع الفواتير: 1100 (ضريبية ومبسطة) أو 1000 (ضريبية) أو 0100 (مبسطة).");
        if (string.IsNullOrWhiteSpace(name) || name.Trim().Length > 60) throw new DomainException("اسم الوحدة مطلوب (حتى 60 حرفًا).");
        if (await db.Units.AnyAsync(u => u.Name == name.Trim(), ct)) throw new DomainException("اسم الوحدة مستخدم.");
        EInvoiceBranch? branch = branchId is { } bid ? await db.Branches.FirstOrDefaultAsync(b => b.Id == bid, ct) ?? throw new DomainException("الفرع غير موجود.") : null;
        var id = Guid.NewGuid();
        var u = new EgsUnit
        {
            Id = id, Name = name.Trim(), BranchId = branch?.Id, Environment = env, Status = EgsStatus.New, InvoiceType = invoiceType,
            Serial = $"1-FuelUp|2-{Version}|3-{id}", CommonName = $"FuelUp-{name.Trim().Replace(' ', '-')}-{p!.VatNumber}",
            Location = string.IsNullOrWhiteSpace(location) ? p.City : location.Trim(), Industry = string.IsNullOrWhiteSpace(industry) ? (string.IsNullOrWhiteSpace(p.Industry) ? "Transport" : p.Industry) : industry.Trim(),
            CreatedBy = by, IsDefault = !await db.Units.AnyAsync(x => x.Status != EgsStatus.Retired, ct),
        };
        if (u.CommonName.Length > 64) u.CommonName = u.CommonName[..64];
        using var key = Csr.NewKey();
        var (pem, _) = Csr.Create(key, CsrFor(u, p, branch));
        u.CsrPem = pem;
        u.PrivateKeyProtected = Protect(Csr.PrivateKeyPem(key));
        db.Units.Add(u);
        await db.SaveChangesAsync(ct);
        return u;
    }

    private static CsrInput CsrFor(EgsUnit u, EInvoiceProfile p, EInvoiceBranch? b) =>
        new(u.CommonName, u.Serial, p.VatNumber, b?.Name ?? (string.IsNullOrWhiteSpace(p.City) ? "Main" : p.City), string.IsNullOrWhiteSpace(p.LegalNameEn) ? p.LegalNameAr : p.LegalNameEn!,
            u.InvoiceType, u.Location, u.Industry, u.Environment);

    /// <summary>Step 1: compliance CSID with the OTP from the Fatoora portal (the developer portal accepts its documented test OTP).</summary>
    public async Task<FatooraResponse> ComplianceCsidAsync(Guid unitId, string otp, CancellationToken ct = default)
    {
        var u = await UnitAsync(unitId, ct);
        if (u.Status is not (EgsStatus.New or EgsStatus.ComplianceIssued)) throw new DomainException("الوحدة تجاوزت هذه الخطوة.");
        if (!Regex.IsMatch(otp?.Trim() ?? "", "^[0-9]{6}$")) throw new DomainException("رمز التحقق (OTP) 6 أرقام من بوابة فاتورة.");
        var csr = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(u.CsrPem!));
        var r = await client.ComplianceCsidAsync(u.Environment, csr, otp!.Trim(), ct);
        if (r.BinarySecurityToken is null || r.Secret is null)
            throw new DomainException("رفضت المنصة طلب شهادة الامتثال: " + (r.Summary() is { Length: > 0 } s ? s : $"HTTP {r.Http}"));
        using var cert = Csr.CertificateFromToken(r.BinarySecurityToken);
        using var key = Key(u);
        if (!cert.PublicKey.ExportSubjectPublicKeyInfo().SequenceEqual(key.ExportSubjectPublicKeyInfo()))
            throw new DomainException("شهادة الامتثال لا تطابق مفتاح الوحدة.");
        u.ComplianceTokenProtected = Protect(r.BinarySecurityToken);
        u.ComplianceSecretProtected = Protect(r.Secret);
        u.ComplianceRequestId = r.RequestId;
        u.Status = EgsStatus.ComplianceIssued;
        await db.SaveChangesAsync(ct);
        return r;
    }

    public sealed record CheckResult(string Document, string Label, int Http, string? Status, string? Validation, List<ZMessage> Warnings, List<ZMessage> Errors, bool Passed);

    /// <summary>
    /// Step 2: the compliance checks — one sample of every document the unit will issue (standard / simplified invoice, credit and debit note),
    /// stamped with the compliance certificate on a separate chain and validated by the platform. All must pass before the production CSID.
    /// </summary>
    public async Task<List<CheckResult>> RunComplianceChecksAsync(Guid unitId, CancellationToken ct = default)
    {
        var u = await UnitAsync(unitId, ct);
        if (u.Status is not (EgsStatus.ComplianceIssued or EgsStatus.ComplianceChecked)) throw new DomainException("اطلب شهادة الامتثال أولًا.");
        var p = await db.Profiles.FirstAsync(ct);
        var branch = u.BranchId is { } bid ? await db.Branches.FirstOrDefaultAsync(b => b.Id == bid, ct) : null;
        var cred = (Unprotect(u.ComplianceTokenProtected!), Unprotect(u.ComplianceSecretProtected!));
        using var cert = Csr.CertificateFromToken(cred.Item1);
        using var key = Key(u);
        var seller = Seller(p, branch);
        var buyer = SampleBuyer(p);
        var kinds = new List<(EDocKind, bool)>();
        if (u.InvoiceType[0] == '1') kinds.AddRange([(EDocKind.Invoice, false), (EDocKind.CreditNote, false), (EDocKind.DebitNote, false)]);
        if (u.InvoiceType[1] == '1') kinds.AddRange([(EDocKind.Invoice, true), (EDocKind.CreditNote, true), (EDocKind.DebitNote, true)]);
        var pih = ZatcaStamp.InitialPih; long icv = 0;
        var results = new List<CheckResult>();
        var now = KsaLocal(DateTimeOffset.UtcNow.AddMinutes(-1));
        foreach (var (kind, simplified) in kinds)
        {
            icv++;
            var d = new ZDocument
            {
                Number = $"CMP-{icv}", Uuid = Guid.NewGuid(), IssuedLocal = now, SupplyDate = DateOnly.FromDateTime(now), Kind = kind, Simplified = simplified,
                Seller = seller, Buyer = simplified ? null : buyer, PaymentMeansCode = p.PaymentMeansCode,
                Lines = [new ZLine("نقل ديزل (عينة امتثال)", 1000, 0.45m), new ZLine("رسوم انتظار (عينة امتثال)", 1, 150m)],
                BillingReference = kind == EDocKind.Invoice ? null : "CMP-1", Reason = kind == EDocKind.Invoice ? null : "تصحيح الكمية المسلمة (عينة امتثال)",
                Icv = icv, Pih = pih,
            };
            var s = ZatcaStamp.Sign(d, UblWriter.Build(d), key, cert);
            var r = await client.ComplianceInvoiceAsync(u.Environment, cred, s.Hash, d.Uuid, s.Xml, ct);
            var status = simplified ? r.ReportingStatus : r.ClearanceStatus;
            var ok = r.Http is 200 or 202 && status is "CLEARED" or "REPORTED";
            results.Add(new CheckResult($"{(int)kind}-{(simplified ? "02" : "01")}", ZatcaEnvironments.KindLabel(kind, simplified), r.Http, status ?? r.Transport, r.ValidationStatus,
                r.Warnings.ToList(), r.Errors.ToList(), ok));
            pih = s.Hash;
        }
        u.ChecksJson = JsonSerializer.Serialize(new { at = DateTimeOffset.UtcNow, results }, JsonOpts);
        if (results.All(x => x.Passed)) u.Status = EgsStatus.ComplianceChecked;
        await db.SaveChangesAsync(ct);
        return results;
    }

    private static ZParty SampleBuyer(EInvoiceProfile p) =>
        new("عميل عينة الامتثال", "399999999800003", null, null, new ZAddress("طريق الملك فهد", "1234", "العليا", string.IsNullOrWhiteSpace(p.City) ? "الرياض" : p.City, "12211"));

    /// <summary>Step 3: the production CSID (after the compliance checks pass). The unit becomes active.</summary>
    public async Task<FatooraResponse> ProductionCsidAsync(Guid unitId, CancellationToken ct = default)
    {
        var u = await UnitAsync(unitId, ct);
        if (u.Status != EgsStatus.ComplianceChecked) throw new DomainException("أكمل فحوص الامتثال بنجاح أولًا.");
        var cred = (Unprotect(u.ComplianceTokenProtected!), Unprotect(u.ComplianceSecretProtected!));
        var r = await client.ProductionCsidAsync(u.Environment, cred, u.ComplianceRequestId ?? "", ct);
        if (r.BinarySecurityToken is null || r.Secret is null)
            throw new DomainException("رفضت المنصة طلب شهادة الإنتاج: " + (r.Summary() is { Length: > 0 } s ? s : $"HTTP {r.Http}"));
        using var cert = Csr.CertificateFromToken(r.BinarySecurityToken);
        using var key = Key(u);
        var matches = cert.PublicKey.ExportSubjectPublicKeyInfo().SequenceEqual(key.ExportSubjectPublicKeyInfo());
        // the developer portal answers with a fixed sample certificate; the simulation and production issue one for the unit's own key
        if (!matches && u.Environment != ZatcaEnvironment.DeveloperPortal) throw new DomainException("شهادة الإنتاج لا تطابق مفتاح الوحدة.");
        u.ProductionTokenProtected = Protect(r.BinarySecurityToken);
        u.ProductionSecretProtected = Protect(r.Secret);
        u.ProductionRequestId = r.RequestId;
        u.CertificateSubject = cert.Subject; u.CertificateIssuer = cert.Issuer; u.CertificateExpiry = new DateTimeOffset(cert.NotAfter.ToUniversalTime());
        u.Status = EgsStatus.Active; u.ActivatedAt = DateTimeOffset.UtcNow;
        if (!await db.Units.AnyAsync(x => x.IsDefault && x.Id != u.Id && x.Status == EgsStatus.Active, ct)) u.IsDefault = true;
        await db.SaveChangesAsync(ct);
        return r;
    }

    private async Task<EgsUnit> UnitAsync(Guid id, CancellationToken ct) =>
        await db.Units.FirstOrDefaultAsync(u => u.Id == id, ct) ?? throw new DomainException("وحدة الإصدار غير موجودة.");

    private ECDsa Key(EgsUnit u) => Csr.KeyFromPem(Unprotect(u.PrivateKeyProtected!));

    // ── documents ───────────────────────────────────────────────────────────────────────────────────────────────────

    public async Task<EInvoiceTicket?> StatusAsync(string sourceKind, Guid sourceId, CancellationToken ct = default)
    {
        var d = await db.Documents.AsNoTracking().Where(x => x.SourceKind == sourceKind && x.SourceId == sourceId).OrderByDescending(x => x.Attempt).FirstOrDefaultAsync(ct);
        return d is null ? null : Ticket(d);
    }

    public async Task<EInvoiceTicket> SubmitAsync(EInvoiceRequest r, CancellationToken ct = default)
    {
        var d = await PrepareAsync(r, regenerate: false, ct);
        if (d.Status == EDocStatus.Pending) d = await SendAsync(d.Id, r.By, ct) ?? d;
        return Ticket(d);
    }

    /// <summary>What still prevents e-invoicing this request (empty = ready). Nothing is stamped or sent.</summary>
    public async Task<List<string>> CheckAsync(EInvoiceRequest r, CancellationToken ct = default) => (await ResolveAsync(r, ct)).Problems;

    private async Task<(List<string> Problems, EInvoiceProfile? Profile, EgsUnit? Unit, bool Simplified, ZParty? Buyer)> ResolveAsync(EInvoiceRequest r, CancellationToken ct)
    {
        var p = await db.Profiles.FirstOrDefaultAsync(ct);
        var problems = SellerProblems(p);
        if (r.Currency != "SAR") problems.Add("الفوترة الإلكترونية هنا بالريال السعودي فقط.");
        if (r.Lines.Count == 0) problems.Add("المستند بلا بنود.");
        if (r.Kind != EDocKind.Invoice && (string.IsNullOrWhiteSpace(r.OriginalNo) || string.IsNullOrWhiteSpace(r.Reason))) problems.Add("الإشعار يحتاج رقم الفاتورة الأصلية وسبب الإصدار.");

        // simplified or standard: as asked; a note follows its original invoice; else the buyer's tax data decides
        var simplified = r.Simplified;
        if (simplified is null && r.Kind != EDocKind.Invoice && r.OriginalNo is { } on)
            simplified = await db.Documents.Where(x => x.SourceNo == on && x.Kind == EDocKind.Invoice && x.Status != EDocStatus.Superseded)
                .OrderByDescending(x => x.Attempt).Select(x => (bool?)x.Simplified).FirstOrDefaultAsync(ct);
        var buyer = r.Buyer;
        EInvoiceBuyer? profile = null;
        if (buyer is null && r.CustomerId is { } cid) profile = await db.Buyers.FirstOrDefaultAsync(b => b.CustomerId == cid, ct);
        simplified ??= buyer is null && (profile?.Simplified ?? false);
        if (!simplified.Value && buyer is null)
        {
            problems.AddRange(BuyerProblems(profile));
            if (profile != null && BuyerProblems(profile).Count == 0) buyer = Buyer(profile);
        }
        else if (simplified.Value && buyer is null && profile is { Simplified: false } && BuyerProblems(profile).Count == 0) buyer = Buyer(profile);

        var unit = r.UnitId is { } uid ? await db.Units.FirstOrDefaultAsync(x => x.Id == uid, ct) : await db.Units.Where(x => x.Status == EgsStatus.Active).OrderByDescending(x => x.IsDefault).ThenBy(x => x.ActivatedAt).FirstOrDefaultAsync(ct);
        if (unit is null || unit.Status != EgsStatus.Active) problems.Add("لا توجد وحدة إصدار مفعّلة: أكمل ربط وحدة في «إعدادات الفوترة الإلكترونية».");
        else if (simplified.Value ? unit.InvoiceType[1] != '1' : unit.InvoiceType[0] != '1')
            problems.Add($"الوحدة {unit.Name} غير مرخصة لإصدار {(simplified.Value ? "الفواتير المبسطة" : "الفواتير الضريبية")}.");
        return (problems, p, unit, simplified.Value, buyer);
    }

    /// <summary>
    /// Stamps the source once: an existing e-document of the source is returned as it is (a re-sent request changes nothing). With
    /// <paramref name="regenerate"/>, a rejected one is replaced by a new attempt (new UUID and ICV on the chain) after its data was corrected.
    /// </summary>
    public async Task<EInvoiceDocument> PrepareAsync(EInvoiceRequest r, bool regenerate, CancellationToken ct = default)
    {
        var last = await db.Documents.Where(x => x.SourceKind == r.SourceKind && x.SourceId == r.SourceId).OrderByDescending(x => x.Attempt).FirstOrDefaultAsync(ct);
        if (last != null && !(regenerate && last.Status == EDocStatus.Rejected)) return last;

        var (problems, p, unit, simplified, buyer) = await ResolveAsync(r, ct);
        if (problems.Count > 0) throw EInvoiceData.Fail(problems);

        var branch = unit!.BranchId is { } bid ? await db.Branches.FirstOrDefaultAsync(b => b.Id == bid, ct) : null;
        var lines = r.Lines.Select(l => l.TaxRate == 0 && l.TaxCategory == "S" ? l with { TaxCategory = p!.ZeroCategory, ExemptionCode = l.ExemptionCode ?? p.ZeroReasonCode, ExemptionReason = l.ExemptionReason ?? p.ZeroReason } : l)
            .Select(l => l.Name.Trim().Length < 3 ? l with { Name = l.Name.Trim().PadRight(3, '.') } : l).ToList();

        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync(ct) : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM einv_units WHERE id = {unit.Id} FOR UPDATE", ct);
        await db.Entry(unit).ReloadAsync(ct);   // the chain head as locked
        // a concurrent request for the same source may have stamped it while we waited for the lock
        var again = await db.Documents.Where(x => x.SourceKind == r.SourceKind && x.SourceId == r.SourceId).OrderByDescending(x => x.Attempt).FirstOrDefaultAsync(ct);
        if (again != null && again.Id != last?.Id) { if (tx != null) await tx.RollbackAsync(ct); return again; }

        var zd = new ZDocument
        {
            Number = r.Number, Uuid = Guid.NewGuid(), IssuedLocal = KsaLocal(r.IssuedAt), SupplyDate = r.SupplyDate ?? DateOnly.FromDateTime(KsaLocal(r.IssuedAt)), SupplyEndDate = r.SupplyEndDate,
            Kind = r.Kind, Simplified = simplified, Currency = r.Currency, Seller = Seller(p!, branch), Buyer = buyer, Lines = lines, Allowances = r.Allowances, Prepaid = r.Prepaid,
            PaymentMeansCode = p!.PaymentMeansCode, BillingReference = r.OriginalNo, Reason = r.Reason, Note = r.Note, Icv = unit.LastIcv + 1, Pih = unit.LastHash,
        };
        var totals = ZatcaMath.Totals(zd);
        if (r.ExpectedTotal is { } exp && Math.Abs(exp - totals.TaxInclusive) > 0.01m)
            throw EInvoiceData.Fail([$"إجمالي المستند الإلكتروني ({totals.TaxInclusive:0.00}) لا يطابق إجمالي المستند في الدفاتر ({exp:0.00})."]);
        var token = Unprotect(unit.ProductionTokenProtected!);
        using var cert = Csr.CertificateFromToken(token);
        using var key = Key(unit);
        var s = ZatcaStamp.Sign(zd, UblWriter.Build(zd), key, cert);
        var doc = new EInvoiceDocument
        {
            UnitId = unit.Id, Environment = unit.Environment, SourceKind = r.SourceKind, SourceId = r.SourceId, SourceNo = r.Number, Attempt = (last?.Attempt ?? 0) + 1,
            Kind = r.Kind, Simplified = simplified, Uuid = zd.Uuid, Icv = zd.Icv, Pih = zd.Pih, Hash = s.Hash, Qr = s.Qr, Xml = s.Xml, IssuedAt = r.IssuedAt,
            BuyerName = buyer?.Name ?? r.BuyerDisplayName, OriginalNo = r.OriginalNo, Reason = r.Reason, TaxExclusive = totals.TaxExclusive, Vat = totals.Tax, Total = totals.TaxInclusive,
            Status = EDocStatus.Pending, NextTryAt = DateTimeOffset.UtcNow, CreatedBy = r.By,
        };
        db.Documents.Add(doc);
        if (last != null) last.Status = EDocStatus.Superseded;
        unit.LastIcv = zd.Icv; unit.LastHash = s.Hash;
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return doc;
    }

    /// <summary>
    /// Sends a pending document (clearance for standard, reporting for simplified). Retrying re-sends exactly the same XML (same UUID, ICV and hash),
    /// which the platform answers with the same result — so a send whose answer was lost is checked by sending again, never by stamping anew.
    /// Returns null when another sender holds the document.
    /// </summary>
    public async Task<EInvoiceDocument?> SendAsync(Guid documentId, Guid? by, CancellationToken ct = default)
    {
        if (!await ClaimAsync(documentId, ct)) return null;
        var d = await db.Documents.FirstAsync(x => x.Id == documentId, ct);
        try
        {
            if (d.Status != EDocStatus.Pending) return d;
            var unit = await db.Units.FirstAsync(u => u.Id == d.UnitId, ct);
            var cred = (Unprotect(unit.ProductionTokenProtected!), Unprotect(unit.ProductionSecretProtected!));
            var sw = Stopwatch.StartNew();
            var r = d.Simplified ? await client.ReportingAsync(d.Environment, cred, d.Hash, d.Uuid, d.Xml, ct) : await client.ClearanceAsync(d.Environment, cred, d.Hash, d.Uuid, d.Xml, ct);
            sw.Stop();
            Apply(d, r);
            db.Attempts.Add(new EInvoiceAttemptLog
            {
                DocumentId = d.Id, Endpoint = d.Simplified ? "reporting" : "clearance", Http = r.Transport is null ? r.Http : null, Ms = (int)sw.ElapsedMilliseconds, By = by,
                Outcome = d.Status switch { EDocStatus.Cleared => "CLEARED", EDocStatus.Reported => "REPORTED", EDocStatus.Rejected => "REJECTED", _ => r.Transport is null ? $"RETRY (HTTP {r.Http})" : "NO ANSWER" },
                Response = r.Transport ?? r.Redacted(),
            });
            d.LeaseUntil = null;
            await db.SaveChangesAsync(ct);
            await EffectAsync(d, ct);
            return d;
        }
        finally
        {
            if (d.LeaseUntil != null) { d.LeaseUntil = null; await db.SaveChangesAsync(CancellationToken.None); }
        }
    }

    /// <summary>Applies an answer to the document (pure; unit-tested).</summary>
    public static void Apply(EInvoiceDocument d, FatooraResponse r, DateTimeOffset? now = null)
    {
        var t = now ?? DateTimeOffset.UtcNow;
        d.Tries++; d.LastTriedAt = t; d.FirstSentAt ??= t;
        d.LastHttp = r.Transport is null ? r.Http : null;
        var accepted = r.Http is 200 or 202 && (d.Simplified ? r.ReportingStatus == "REPORTED" : r.ClearanceStatus == "CLEARED");
        if (accepted)
        {
            d.Status = d.Simplified ? EDocStatus.Reported : EDocStatus.Cleared;
            d.ZatcaStatus = d.Simplified ? r.ReportingStatus : r.ClearanceStatus;
            d.ValidationStatus = r.ValidationStatus;
            d.WarningsJson = r.Warnings.Any() ? JsonSerializer.Serialize(r.Warnings, JsonOpts) : null;
            d.ErrorsJson = null; d.LastError = null; d.NextTryAt = null;
            d.AcceptedAt ??= t;
            if (!d.Simplified && r.ClearedInvoice is { } c && d.ClearedXml is null)
            {
                d.ClearedXml = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(c));
                d.ClearedQr = ZatcaStamp.QrOf(d.ClearedXml);
            }
            return;
        }
        if (r.Http == 400 && r.Errors.Any())
        {
            d.Status = EDocStatus.Rejected;
            d.ZatcaStatus = (d.Simplified ? r.ReportingStatus : r.ClearanceStatus) ?? "REJECTED";
            d.ValidationStatus = r.ValidationStatus;
            d.ErrorsJson = JsonSerializer.Serialize(r.Errors, JsonOpts);
            d.WarningsJson = r.Warnings.Any() ? JsonSerializer.Serialize(r.Warnings, JsonOpts) : null;
            d.LastError = r.Summary(); d.NextTryAt = null;
            return;
        }
        // no verdict (no answer, 5xx, 429, auth/config problems): stays pending, retried later with the same XML
        d.LastError = r.Http is 401 or 403 ? "رفضت المنصة بيانات اعتماد الوحدة (شهادة الإنتاج) — راجع الوحدة في الإعدادات." : r.Summary();
        d.NextTryAt = t + Backoff(d.Tries);
    }

    public static TimeSpan Backoff(int tries) => TimeSpan.FromMinutes(Math.Min(60, Math.Pow(2, Math.Max(0, tries - 1))));

    private async Task<bool> ClaimAsync(Guid id, CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow; var until = now.AddMinutes(2);
        if (db.IsPostgres)
            return await db.Documents.Where(x => x.Id == id && x.Status == EDocStatus.Pending && (x.LeaseUntil == null || x.LeaseUntil < now))
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.LeaseUntil, until), ct) == 1;
        var d = await db.Documents.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (d is null || d.Status != EDocStatus.Pending || d.LeaseUntil > now) return false;
        d.LeaseUntil = until; await db.SaveChangesAsync(ct);
        return true;
    }

    /// <summary>Hands the outcome to the listeners exactly once (guarded by a conditional update of EffectAt).</summary>
    private async Task EffectAsync(EInvoiceDocument d, CancellationToken ct)
    {
        if (d.Status is not (EDocStatus.Cleared or EDocStatus.Reported or EDocStatus.Rejected) || d.EffectAt != null) return;
        var now = DateTimeOffset.UtcNow;
        bool mine;
        if (db.IsPostgres) mine = await db.Documents.Where(x => x.Id == d.Id && x.EffectAt == null).ExecuteUpdateAsync(s => s.SetProperty(x => x.EffectAt, now), ct) == 1;
        else { mine = d.EffectAt == null; d.EffectAt = now; await db.SaveChangesAsync(ct); }
        if (!mine) return;
        d.EffectAt = now;
        foreach (var l in listeners)
        {
            try { if (d.Status == EDocStatus.Rejected) await l.RejectedAsync(d, ct); else await l.AcceptedAsync(d, ct); }
            catch (Exception e) { log.LogError(e, "E-invoice listener {Listener} failed for {Doc}", l.GetType().Name, d.SourceNo); }
        }
    }

    /// <summary>Pending documents due for a (re)try, oldest first.</summary>
    public async Task<int> SendDueAsync(int max, CancellationToken ct = default)
    {
        var now = DateTimeOffset.UtcNow;
        var ids = await db.Documents.Where(x => x.Status == EDocStatus.Pending && (x.NextTryAt == null || x.NextTryAt <= now) && (x.LeaseUntil == null || x.LeaseUntil < now))
            .OrderBy(x => x.Icv).Select(x => x.Id).Take(max).ToListAsync(ct);
        var n = 0;
        foreach (var id in ids) { if (await SendAsync(id, null, ct) != null) n++; db.ChangeTracker.Clear(); }
        return n;
    }

    public static string Label(EDocStatus s, bool simplified) => s switch
    {
        EDocStatus.Pending => simplified ? "بانتظار الإبلاغ" : "بانتظار الاعتماد",
        EDocStatus.Cleared => "معتمدة من الهيئة",
        EDocStatus.Reported => "مُبلّغ عنها",
        EDocStatus.Rejected => "مرفوضة",
        _ => "مستبدلة بمحاولة أحدث",
    };

    public static EInvoiceTicket Ticket(EInvoiceDocument d) => new(d.Id, d.SourceKind, d.SourceId, d.Status.ToString(), Label(d.Status, d.Simplified),
        d.Status is EDocStatus.Cleared or EDocStatus.Reported, d.Simplified, d.Uuid, d.Icv, d.Hash, d.ClearedQr ?? d.Qr, d.Attempt, d.Environment,
        Messages(d.ErrorsJson), Messages(d.WarningsJson), d.AcceptedAt);

    public static List<string> Messages(string? json) =>
        string.IsNullOrEmpty(json) ? [] : (JsonSerializer.Deserialize<List<ZMessage>>(json, JsonOpts) ?? []).Select(m => $"{m.Code}: {m.Message}").ToList();
}

/// <summary>The document cannot be e-invoiced yet: data is missing or invalid (the reasons are listed, in Arabic).</summary>
public static class EInvoiceData
{
    public const string Prefix = "لا يمكن إصدار المستند الإلكتروني: ";
    public static DomainException Fail(IEnumerable<string> problems) => new(Prefix + string.Join(" ", problems));
}
