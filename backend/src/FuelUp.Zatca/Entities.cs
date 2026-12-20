using FuelUp.Domain;

namespace FuelUp.Zatca;

/// <summary>
/// «الكيان المفوتر»: the seller as it appears on every e-invoice of the company — legal name (Arabic, English), VAT number, another registration
/// (CR by default) and the national address. One per company.
/// </summary>
public class EInvoiceProfile : ITenantOwned
{
    public Guid CompanyId { get; set; }
    public string LegalNameAr { get; set; } = "";
    public string? LegalNameEn { get; set; }
    public string VatNumber { get; set; } = "";
    /// <summary>Scheme of <see cref="IdValue"/>: CRN (commercial registration), MOM, MLS, 700, SAG or OTH.</summary>
    public string IdScheme { get; set; } = "CRN";
    public string IdValue { get; set; } = "";
    public string Street { get; set; } = "";
    public string BuildingNo { get; set; } = "";
    public string District { get; set; } = "";
    public string City { get; set; } = "";
    public string PostalCode { get; set; } = "";
    public string? AdditionalNo { get; set; }
    public string Industry { get; set; } = "";
    /// <summary>UNTDID 4461 code written on documents (30 credit transfer by default).</summary>
    public string PaymentMeansCode { get; set; } = "30";
    /// <summary>Issued invoices are e-invoiced automatically (queued on issue and by the background sweep).</summary>
    public bool AutoSubmit { get; set; } = true;
    /// <summary>Invoices issued from this moment are in scope of e-invoicing (earlier ones are not sent).</summary>
    public DateTimeOffset? ActiveFrom { get; set; }
    /// <summary>Category and exemption reason for lines at a 0 % rate (Z, E or O with its VATEX code).</summary>
    public string ZeroCategory { get; set; } = "O";
    public string? ZeroReasonCode { get; set; } = "VATEX-SA-OOS";
    public string? ZeroReason { get; set; } = "خارج نطاق ضريبة القيمة المضافة";
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid? UpdatedBy { get; set; }
}

/// <summary>«الفرع»: a branch of the billing entity (its name is the CSR OU of its units; its address, when filled, is the seller address of its documents).</summary>
public class EInvoiceBranch : Entity
{
    public string Name { get; set; } = "";
    public string? Street { get; set; }
    public string? BuildingNo { get; set; }
    public string? District { get; set; }
    public string? City { get; set; }
    public string? PostalCode { get; set; }
    public string? AdditionalNo { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public enum EgsStatus { New, ComplianceIssued, ComplianceChecked, Active, Retired }

/// <summary>
/// «وحدة إصدار الفواتير» (EGS unit): its key pair and certificates on one Fatoora platform, and its document chain (ICV counter, hash of the last
/// document). The private key and the CSID secrets are encrypted with ASP.NET Data Protection; they never leave the server and are never shown.
/// </summary>
public class EgsUnit : Entity
{
    public string Name { get; set; } = "";
    public Guid? BranchId { get; set; }
    public ZatcaEnvironment Environment { get; set; }
    public EgsStatus Status { get; set; }
    /// <summary>CSR serial number «1-FuelUp|2-version|3-uuid».</summary>
    public string Serial { get; set; } = "";
    public string CommonName { get; set; } = "";
    public string Location { get; set; } = "";
    public string Industry { get; set; } = "";
    public string InvoiceType { get; set; } = "1100";
    public bool IsDefault { get; set; }
    public string? PrivateKeyProtected { get; set; }
    public string? CsrPem { get; set; }
    public string? ComplianceRequestId { get; set; }
    public string? ComplianceTokenProtected { get; set; }
    public string? ComplianceSecretProtected { get; set; }
    public string? ProductionTokenProtected { get; set; }
    public string? ProductionSecretProtected { get; set; }
    public string? ProductionRequestId { get; set; }
    /// <summary>Public certificate details (not secret): subject, issuer, serial, expiry of the production CSID.</summary>
    public string? CertificateSubject { get; set; }
    public string? CertificateIssuer { get; set; }
    public DateTimeOffset? CertificateExpiry { get; set; }
    /// <summary>JSON of the compliance checks (document, status, warnings, errors) of the last run.</summary>
    public string? ChecksJson { get; set; }
    public long LastIcv { get; set; }
    public string LastHash { get; set; } = ZatcaStamp.InitialPih;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? ActivatedAt { get; set; }
}

public enum EDocStatus { Pending, Cleared, Reported, Rejected, Superseded }

/// <summary>
/// One e-invoice document sent (or to be sent) to the platform: the signed XML as generated, its UUID, ICV, PIH and hash, the QR, the answer
/// (status, warnings, errors, cleared XML). Its XML never changes once created (a correction is a credit or debit note, or — after a rejection —
/// a new attempt with a new ICV/UUID). A retry after a lost connection re-sends exactly the same XML, which the platform answers idempotently.
/// </summary>
public class EInvoiceDocument : Entity
{
    public Guid UnitId { get; set; }
    public ZatcaEnvironment Environment { get; set; }
    /// <summary>What it e-invoices: "invoice" (customer invoice), "credit-note"/"debit-note" (accounting), "test" (sandbox test document).</summary>
    public string SourceKind { get; set; } = "invoice";
    public Guid SourceId { get; set; }
    public string SourceNo { get; set; } = "";
    public int Attempt { get; set; } = 1;
    public EDocKind Kind { get; set; }
    public bool Simplified { get; set; }
    public Guid Uuid { get; set; }
    public long Icv { get; set; }
    public string Pih { get; set; } = "";
    public string Hash { get; set; } = "";
    public string Qr { get; set; } = "";
    public string Xml { get; set; } = "";
    public DateTimeOffset IssuedAt { get; set; }
    public string? BuyerName { get; set; }
    public string? OriginalNo { get; set; }
    public string? Reason { get; set; }
    public decimal TaxExclusive { get; set; }
    public decimal Vat { get; set; }
    public decimal Total { get; set; }
    public EDocStatus Status { get; set; }
    /// <summary>Platform status text (CLEARED, REPORTED, NOT_CLEARED…), the HTTP code of the last answer and its validation status (PASS, WARNING, ERROR).</summary>
    public string? ZatcaStatus { get; set; }
    public int? LastHttp { get; set; }
    public string? ValidationStatus { get; set; }
    public string? WarningsJson { get; set; }
    public string? ErrorsJson { get; set; }
    public string? ClearedXml { get; set; }
    public string? ClearedQr { get; set; }
    public int Tries { get; set; }
    public string? LastError { get; set; }
    public DateTimeOffset? FirstSentAt { get; set; }
    public DateTimeOffset? LastTriedAt { get; set; }
    public DateTimeOffset? NextTryAt { get; set; }
    /// <summary>Claimed by one sender until this time (so two senders never send the same document at once).</summary>
    public DateTimeOffset? LeaseUntil { get; set; }
    public DateTimeOffset? AcceptedAt { get; set; }
    /// <summary>When the acceptance was handed to the listeners (accounting effect) — once.</summary>
    public DateTimeOffset? EffectAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid? CreatedBy { get; set; }
}

/// <summary>One call to the platform for a document (append-only): what was asked, the answer (secrets removed) and how long it took.</summary>
public class EInvoiceAttemptLog : Entity
{
    public Guid DocumentId { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public string Endpoint { get; set; } = "";
    public int? Http { get; set; }
    public string Outcome { get; set; } = "";
    public string? Response { get; set; }
    public int Ms { get; set; }
    public Guid? By { get; set; }
}

/// <summary>
/// «البيانات الضريبية للعميل»: the buyer as it must appear on a standard tax invoice (legal name, VAT number or another identifier, national address).
/// Keyed by the customer (delivery site) record. A buyer marked <see cref="Simplified"/> (an individual) gets simplified invoices.
/// </summary>
public class EInvoiceBuyer : Entity
{
    public Guid CustomerId { get; set; }
    public string LegalName { get; set; } = "";
    public string? VatNumber { get; set; }
    public string? IdScheme { get; set; }
    public string? IdValue { get; set; }
    public string? Street { get; set; }
    public string? BuildingNo { get; set; }
    public string? District { get; set; }
    public string? City { get; set; }
    public string? PostalCode { get; set; }
    public string? AdditionalNo { get; set; }
    public string Country { get; set; } = "SA";
    public bool Simplified { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}
