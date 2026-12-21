using FuelUp.Domain;
using FuelUp.Infrastructure;
using FuelUp.Zatca;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// «المحاسبة والمالية» → «الفوترة الإلكترونية»: credit notes (also sales returns) and debit notes of the books are e-invoiced through the one
/// connector (FuelUp.Zatca.<see cref="IEInvoiceSubmitter"/>, SourceKind "credit-note" / "debit-note", SourceId = the note's id).
/// The accounting effect is NOT driven by the platform's answer: the note is a fact of the books, posted once when it is issued (posting engine,
/// key note/{id}/issue) exactly like a customer invoice is posted when issued. The e-document only reports it; a rejected standard note is corrected
/// (buyer / seller data) and re-issued as a new attempt of the same note — same amounts, so the posted entry stays right and is never posted twice.
/// An issued note is never edited; a wrong amount is corrected by another note. (docs/ACCOUNTING.md §الفوترة الإلكترونية, docs/ZATCA.md)
/// </summary>
public class NoteEInvoicing(FuelUpDb db, EInvoiceService svc, InvoiceEInvoicing invoices, ILogger<NoteEInvoicing> log)
{
    public const string CreditKind = "credit-note", DebitKind = "debit-note";
    public static string KindOf(CustomerNote n) => n.Kind == NoteKind.Credit ? CreditKind : DebitKind;
    public static bool IsNote(string sourceKind) => sourceKind is CreditKind or DebitKind;

    public static EInvoiceRequest Request(CustomerNote n, Guid? by) => new()
    {
        SourceKind = KindOf(n), SourceId = n.Id, Number = n.No, Kind = n.Kind == NoteKind.Credit ? EDocKind.CreditNote : EDocKind.DebitNote,
        IssuedAt = n.IssuedAt ?? DateTimeOffset.UtcNow, SupplyDate = n.Date, CustomerId = n.CustomerId, BuyerDisplayName = n.CustomerName,
        Lines = [new ZLine($"{CustomerNotesLabel(n)} على الفاتورة {n.InvoiceNo}" + (n.ReturnQty is { } q ? $" — كمية {q:0.###}" : ""), 1, n.Subtotal, "S", n.VatRate)],
        OriginalNo = n.InvoiceNo, Reason = n.Reason, ExpectedTotal = n.Total, By = by,
    };

    private static string CustomerNotesLabel(CustomerNote n) => n.IsReturn ? "مرتجع مبيعات" : n.Kind == NoteKind.Credit ? "إشعار دائن" : "إشعار مدين";

    public Task<EInvoiceTicket?> StatusAsync(CustomerNote n, CancellationToken ct = default) => svc.StatusAsync(KindOf(n), n.Id, ct);

    /// <summary>What prevents e-invoicing an issued note that has no e-document yet (empty = ready).</summary>
    public Task<List<string>> CheckAsync(CustomerNote n, CancellationToken ct = default) => svc.CheckAsync(Request(n, null), ct);

    /// <summary>Right after a note is issued (and posted): e-invoice it when the company e-invoices automatically. Never fails the issue.</summary>
    public async Task OnIssuedAsync(CustomerNote n, Guid by, CancellationToken ct = default)
    {
        try
        {
            if (await invoices.AutoProfileAsync(ct) is not { } p || n.IssuedAt < p.ActiveFrom) return;
            await svc.SubmitAsync(Request(n, by), ct);
        }
        catch (DomainException) { }   // data missing: listed on the note («تحتاج بيانات») and picked up by the queue once completed
        catch (Exception e) { log.LogError(e, "E-invoicing of note {Note} on issue failed; the queue will pick it up", n.No); }
    }

    /// <summary>Send now, or after a rejection and a data fix, re-issue as a new attempt (new UUID / ICV). Accepted documents are never resent.</summary>
    public async Task<EInvoiceTicket> SubmitAsync(Guid noteId, Guid by, bool regenerate, CancellationToken ct = default)
    {
        var n = await db.CustomerNotes.FirstOrDefaultAsync(x => x.Id == noteId, ct) ?? throw new NotFoundException("الإشعار");
        if (n.Status != NoteStatus.Issued) throw new DomainException("يُرسل الإشعار إلى الهيئة بعد إصداره.");
        var d = await svc.PrepareAsync(Request(n, by), regenerate, ct);
        if (d.Status == EDocStatus.Pending) d = await svc.SendAsync(d.Id, by, ct) ?? d;
        return EInvoiceService.Ticket(d);
    }

    /// <summary>The queue: issued notes since «يبدأ من» without an e-document yet (20 a round).</summary>
    public async Task SweepAsync(ZatcaDb zdb, EInvoiceProfile p, CancellationToken ct)
    {
        var done = await zdb.Documents.Where(d => (d.SourceKind == CreditKind || d.SourceKind == DebitKind) && d.IssuedAt >= p.ActiveFrom).Select(d => d.SourceId).Distinct().ToListAsync(ct);
        var todo = await db.CustomerNotes.Where(n => n.Status == NoteStatus.Issued && n.IssuedAt >= p.ActiveFrom && !done.Contains(n.Id)).OrderBy(n => n.IssuedAt).Take(20).ToListAsync(ct);
        foreach (var n in todo)
        {
            try { await svc.PrepareAsync(Request(n, null), false, ct); }
            catch (DomainException) { }
        }
    }
}
