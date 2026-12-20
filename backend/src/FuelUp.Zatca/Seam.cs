namespace FuelUp.Zatca;

/// <summary>
/// What a module asks to e-invoice: a customer invoice, a credit note or a debit note of the books. The e-invoicing module adds the seller, the
/// unit's chain (ICV, PIH), UUID, stamp and QR, sends it, and reports the outcome to <see cref="IEInvoiceEvents"/> listeners exactly once.
/// </summary>
public sealed class EInvoiceRequest
{
    /// <summary>Source of the document: "invoice" (customer invoice), "credit-note", "debit-note" … plus its id: one e-document per source (and attempt).</summary>
    public required string SourceKind { get; init; }
    public required Guid SourceId { get; init; }
    /// <summary>The document number printed on it (cbc:ID).</summary>
    public required string Number { get; init; }
    public EDocKind Kind { get; init; } = EDocKind.Invoice;
    /// <summary>Simplified (B2C) or standard (B2B). Null: from the buyer's tax data (or, for a note, from the original invoice's e-document).</summary>
    public bool? Simplified { get; init; }
    public required DateTimeOffset IssuedAt { get; init; }
    public DateOnly? SupplyDate { get; init; }
    public DateOnly? SupplyEndDate { get; init; }
    /// <summary>The customer record (its tax data «البيانات الضريبية للعميل» becomes the buyer) unless <see cref="Buyer"/> is given.</summary>
    public Guid? CustomerId { get; init; }
    public ZParty? Buyer { get; init; }
    public string? BuyerDisplayName { get; init; }
    public required IReadOnlyList<ZLine> Lines { get; init; }
    public IReadOnlyList<ZAllowance> Allowances { get; init; } = [];
    public decimal Prepaid { get; init; }
    /// <summary>Notes: the original invoice number (BillingReference) and the reason (KSA-10).</summary>
    public string? OriginalNo { get; init; }
    public string? Reason { get; init; }
    public string? Note { get; init; }
    public string Currency { get; init; } = "SAR";
    /// <summary>The total of the source document: the e-invoice must come to the same amount (refused otherwise).</summary>
    public decimal? ExpectedTotal { get; init; }
    /// <summary>A specific unit; null = the company's default active unit.</summary>
    public Guid? UnitId { get; init; }
    public Guid? By { get; init; }
}

/// <summary>Where an e-document stands, for the source module's screens.</summary>
public sealed record EInvoiceTicket(Guid DocumentId, string SourceKind, Guid SourceId, string Status, string StatusLabel, bool Accepted, bool Simplified,
    Guid Uuid, long Icv, string Hash, string? Qr, int Attempt, ZatcaEnvironment Environment, IReadOnlyList<string> Errors, IReadOnlyList<string> Warnings,
    DateTimeOffset? AcceptedAt);

/// <summary>
/// The integration seam for other modules (customer invoices today; the accounting module's credit / debit notes): submit a source document
/// (idempotent per SourceKind + SourceId — calling again returns the same e-document and never creates a second ICV/UUID), read its status.
/// </summary>
public interface IEInvoiceSubmitter
{
    /// <summary>Prepares (stamps) the document once and tries to send it now; a failed send is retried by the background queue.</summary>
    Task<EInvoiceTicket> SubmitAsync(EInvoiceRequest request, CancellationToken ct = default);
    /// <summary>The current e-document of a source (the latest attempt), or null when it was never submitted.</summary>
    Task<EInvoiceTicket?> StatusAsync(string sourceKind, Guid sourceId, CancellationToken ct = default);
}

/// <summary>
/// Listeners of the outcome (accounting effect, audit, notifications). Called once per document: when it is cleared / reported, or rejected.
/// Run after the document's state is saved; a listener failure is logged and does not undo the platform's answer.
/// </summary>
public interface IEInvoiceEvents
{
    Task AcceptedAsync(EInvoiceDocument document, CancellationToken ct);
    Task RejectedAsync(EInvoiceDocument document, CancellationToken ct);
}
