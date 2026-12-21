using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using FuelUp.Zatca;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

// «المحاسبة والمالية» ← «التجارة واللوجستيات» (docs/ACCOUNTING.md §6ب, docs/TRADE.md «الحدث المحاسبي»):
//   • TradeGlPosting — the general ledger's implementation of the trade seam ITradeAccounting (replaces NoopTradeAccounting in Program.cs);
//   • TradeEventsController — «أحداث التجارة في الدفاتر», the backlog posted in order on demand;
//   • TradeEInvoicing — the trade invoices CI / SI / YI (and the credit note of a cancelled one) through the one e-invoicing connector.

/// <summary>
/// Posts every trade event (outbox <see cref="TradeAccountingEvent"/>, unique by its key) through the posting engine under the SAME key: the outbox key
/// «invoice:{id}:issue» is the engine's (source type «trade-invoice», source id, event «issue»), so an event is journalised once whoever repeats it,
/// and the unique journal index refuses a second entry. A cancelled invoice / a voided cost is the linked reversal of its entry (never an edit).
/// When the books cannot take it (accounting off, auto-posting off, a closed period, an unmapped account) the trade operation still succeeds and the
/// event stays «pending-gl»; «ترحيل المعلق» posts the backlog in order later. Dated before «بداية الترحيل»: history (opening balances), never posted.
///
/// The rules: services → revenue by service + output VAT; disbursements paid on the customer's behalf are NOT revenue and carry NO VAT — paid:
/// Dr «مصروفات مستردة من العملاء» · Cr bank; invoiced: Dr AR · Cr «مصروفات مستردة»; agent / line costs → cost of revenue · Cr the agent's payable;
/// collections → Dr bank · Cr AR of the invoice.
/// </summary>
public sealed class TradeGlPosting(FuelUpDb db, PostingEngine engine, ActorAccessor actor, ILogger<TradeGlPosting> log) : ITradeAccounting
{
    public const string Posted = "posted", Pending = "pending-gl", History = "history";

    public async Task OnEventAsync(TradeAccountingEvent e, CancellationToken ct = default)
    {
        var (status, entryNo, problem) = await TryPostAsync(await actor.GetAsync(), e, ct);
        Mark(e, status, entryNo, problem);
    }

    public static void Mark(TradeAccountingEvent e, string status, string? entryNo, string? problem)
    {
        e.GlStatus = status; e.EntryNo = entryNo; e.GlProblem = problem;
        e.PostedAt = status == Posted ? DateTimeOffset.UtcNow : null;
    }

    /// <summary>The engine's source of an outbox key: «invoice:{id}:issue» → (trade-invoice, id, issue); «receipt:{id}» → (trade-receipt, id, receipt).</summary>
    public static (string Type, Guid Id, string Event) Source(TradeAccountingEvent e)
    {
        var p = e.Key.Split(':');
        return ("trade-" + p[0], Guid.Parse(p[1]), p.Length > 2 ? p[2] : p[0]);
    }

    /// <summary>«ربط الحسابات» key of a revenue / cost line by its service type (customs.*, shipping.*, yards.*).</summary>
    public static string RevenueRole(string service) => service.StartsWith("customs.") ? "trade_revenue_clearance" : service.StartsWith("shipping.") ? "trade_revenue_freight" : "trade_revenue_storage";
    public static string CostRole(string service) => service.StartsWith("shipping.") ? "trade_cost_freight" : "trade_cost_clearance";

    /// <summary>Posts one event; never throws for a books problem (returns it), so the trade operation keeps working.</summary>
    public async Task<(string Status, string? EntryNo, string? Problem)> TryPostAsync(Actor a, TradeAccountingEvent e, CancellationToken ct = default)
    {
        try
        {
            IPostingService svc = engine;
            if (!await engine.Books.OnAsync(ct)) return (Pending, null, "المحاسبة غير مفعلة أو غير مهيأة.");
            var s = (await engine.Books.SettingsAsync(ct))!;
            var (type, id, ev) = Source(e);
            if (e.Kind == "Reversal")
            {
                var orig = ev == "cancel" ? "issue" : "cost";
                if (await svc.FindAsync(type, id, "reverse:" + orig, ct) is { } done) return (Posted, done.EntryNo, null);
                if (await svc.FindAsync(type, id, orig, ct) is null)
                {
                    var origKey = $"{type[6..]}:{id}:{orig}";
                    var origRow = db.Set<TradeAccountingEvent>().Local.FirstOrDefault(x => x.Key == origKey) ?? await db.Set<TradeAccountingEvent>().FirstOrDefaultAsync(x => x.Key == origKey, ct);
                    return origRow?.GlStatus == History ? (History, null, "الأصل قبل بداية الترحيل (الأرصدة الافتتاحية).") : (Pending, null, "بانتظار ترحيل قيد المستند الأصلي.");
                }
                if (!s.AutoPost) return (Pending, null, "الترحيل التلقائي متوقف.");
                var r = await svc.ReverseAsync(a, type, id, orig, $"{(ev == "cancel" ? "إلغاء الفاتورة" : "إلغاء بند التكلفة")} {e.SourceNo}", ct);
                return (Posted, r.EntryNo, null);
            }
            if (e.Date < s.PostingFrom) return (History, null, $"بتاريخ {e.Date:yyyy-MM-dd} قبل بداية الترحيل ({s.PostingFrom:yyyy-MM-dd}): تغطيه الأرصدة الافتتاحية.");
            var res = await svc.PostAsync(a, new PostingRequest(type, id, ev, e.SourceNo, e.Date, Memo(e), Lines(e)), ct);
            return res.Outcome is PostingOutcome.Posted or PostingOutcome.AlreadyPosted ? (Posted, res.EntryNo, null)
                : (Pending, null, res.Outcome == PostingOutcome.AccountingOff ? "المحاسبة غير مفعلة." : "الترحيل التلقائي متوقف.");
        }
        catch (DomainException x)
        {
            log.LogWarning("Trade event {Key} left pending for the ledger: {Problem}", e.Key, x.Message);
            return (Pending, null, x.Message);
        }
    }

    private static string ModuleLabel(string m) => m switch { Modules.Customs => "التخليص", Modules.Shipping => "الشحن الدولي", Modules.Yards => "الساحات", _ => m };

    private static string Memo(TradeAccountingEvent e) => e.Kind switch
    {
        "Revenue" => $"{TradeInvoiceService.Title(e.Module)} {e.SourceNo} · {e.Party}",
        "Disbursement" => $"صرف {e.SourceNo} نيابة عن العميل · {e.Party}",
        "Cost" => $"تكلفة {ModuleLabel(e.Module)} {e.SourceNo} · {e.Party}",
        "Receipt" => $"تحصيل {e.SourceNo} · {e.Party}",
        _ => $"{e.Kind} {e.SourceNo}",
    };

    /// <summary>The event's lines by «ربط الحسابات» key.</summary>
    public static List<LedgerLine> Lines(TradeAccountingEvent e)
    {
        var list = new List<LedgerLine>();
        switch (e.Kind)
        {
            case "Revenue":
            {
                var total = TradeMath.Round(e.Lines.Sum(l => l.Net + l.Vat));
                list.Add(new("ar", null, total, 0, Memo(e), CustomerId: e.CustomerId, DocType: "tradeinvoice", DocId: e.SourceId, DocNo: e.SourceNo));
                foreach (var l in e.Lines)
                    list.Add(l.PassThrough
                        // recovered at cost: clears what was paid on the customer's behalf — no revenue, no VAT, no tax code
                        ? new("trade_disbursements", null, 0, l.Net, $"{l.Description} — مصروف نيابة عن العميل", CustomerId: e.CustomerId, DocType: "tradeinvoice", DocId: e.SourceId, DocNo: e.SourceNo)
                        : new(RevenueRole(l.ServiceType), null, 0, l.Net, l.Description, CustomerId: e.CustomerId, TaxCode: l.Vat != 0 ? "S15" : "Z0", DocType: "tradeinvoice", DocId: e.SourceId, DocNo: e.SourceNo));
                var vat = TradeMath.Round(e.Lines.Sum(l => l.Vat));
                if (vat != 0) list.Add(new("vat_output", null, 0, vat, $"ضريبة القيمة المضافة · {e.SourceNo}", CustomerId: e.CustomerId, TaxCode: "S15", DocType: "tradeinvoice", DocId: e.SourceId, DocNo: e.SourceNo));
                break;
            }
            case "Disbursement":
                foreach (var l in e.Lines)
                    list.Add(new("trade_disbursements", null, l.Net, 0, l.Description, CustomerId: e.CustomerId, DocType: "trade-payreq", DocId: e.SourceId, DocNo: e.SourceNo));
                list.Add(new("trade_bank", null, 0, TradeMath.Round(e.Lines.Sum(l => l.Net)), Memo(e), DocType: "trade-payreq", DocId: e.SourceId, DocNo: e.SourceNo));
                break;
            case "Cost":
                foreach (var l in e.Lines)
                {
                    list.Add(new(CostRole(l.ServiceType), null, l.Net, 0, l.Description, PartyName: l.Vendor ?? e.Party, DocType: "trade-charge", DocId: l.RefId, DocNo: e.SourceNo));
                    list.Add(new("trade_payable", null, 0, l.Net, $"{l.Vendor ?? e.Party} — {l.Description}", PartyName: l.Vendor ?? e.Party ?? "وكيل", DocType: "trade-charge", DocId: l.RefId, DocNo: e.SourceNo));
                }
                break;
            case "Receipt":
                var amount = TradeMath.Round(e.Lines.Sum(l => l.Net));
                list.Add(new("trade_bank", null, amount, 0, Memo(e), DocType: "tradereceipt", DocId: e.SourceId, DocNo: e.SourceNo));
                list.Add(new("ar", null, 0, amount, Memo(e), CustomerId: e.CustomerId, DocType: "tradeinvoice", DocId: e.Lines.FirstOrDefault()?.RefId, DocNo: e.SourceNo));
                break;
            default:
                throw new DomainException($"حدث تجاري غير معروف: {e.Kind}.");
        }
        return list;
    }
}

/// <summary>«أحداث التجارة في الدفاتر»: trade events and whether each reached the ledger; the backlog is posted in order on demand.</summary>
[ApiController, Route("api/accounting/trade-events"), Module(Modules.Accounting)]
public class TradeLedgerEventsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, TradeGlPosting gl) : ControllerBase
{
    private static string Label(string s) => s switch { TradeGlPosting.Posted => "مرحّل", TradeGlPosting.History => "قبل بداية الترحيل", _ => "بانتظار الدفاتر" };

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? status, [FromQuery] string? module)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.Set<TradeAccountingEvent>().AsQueryable();
        if (!string.IsNullOrWhiteSpace(status)) set = set.Where(x => x.GlStatus == status);
        if (!string.IsNullOrWhiteSpace(module)) set = set.Where(x => x.Module == module);
        var rows = await set.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        var pending = await db.Set<TradeAccountingEvent>().CountAsync(x => x.GlStatus == TradeGlPosting.Pending);
        return Ok(new
        {
            pending,
            rows = rows.Select(x => new { x.Id, x.Key, x.Module, x.Kind, x.SourceType, x.SourceId, x.SourceNo, x.Date, x.Party, x.Net, x.Vat, x.Total, status = x.GlStatus,
                statusLabel = Label(x.GlStatus), entryNo = x.EntryNo, problem = x.GlProblem, x.CreatedAt }),
        });
    }

    /// <summary>Posts the pending events in the order they happened (AcctPost: Edit). Idempotent: an event already in the ledger is only marked.</summary>
    [HttpPost("post-pending")]
    public async Task<IActionResult> PostPending()
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var rows = await db.Set<TradeAccountingEvent>().Where(x => x.GlStatus == TradeGlPosting.Pending).OrderBy(x => x.CreatedAt).Take(200).ToListAsync();
        var posted = 0; var problems = new List<string>();
        foreach (var r in rows)
        {
            var (status, no, problem) = await gl.TryPostAsync(a, r);
            TradeGlPosting.Mark(r, status, no, problem);
            await db.SaveChangesAsync();   // one event at a time: a later reversal finds its original entry
            if (status == TradeGlPosting.Posted) posted++;
            else if (status == TradeGlPosting.Pending) problems.Add($"{r.SourceNo} ({r.Kind}): {problem}");
        }
        if (posted > 0) { audit.Write(a, "accounting", Guid.Empty, "ترحيل أحداث التجارة المعلقة", $"{posted} حدث"); await db.SaveChangesAsync(); }
        return Ok(new { posted, remaining = await db.Set<TradeAccountingEvent>().CountAsync(x => x.GlStatus == TradeGlPosting.Pending), problems });
    }
}

/// <summary>
/// Trade invoices («فاتورة تخليص» CI, «فاتورة شحن» SI, «فاتورة تخزين» YI) → the one e-invoicing connector (SourceKind «trade-invoice», SourceId = the
/// invoice), standard or simplified from the customer's tax data like any customer invoice. Services are standard-rated lines (15 %, or the company's
/// 0 % category for a non-taxable service); disbursements paid on the customer's behalf are out of scope of VAT (category O, VATEX-SA-OOS) — see
/// docs/ZATCA.md «فواتير التجارة» for how they are written. A cancelled invoice that reached the platform is answered by a credit note
/// («trade-credit-note», same id, number «{no}-CN»). The ledger does not wait for the platform: the invoice is posted when issued.
/// </summary>
public class TradeEInvoicing(FuelUpDb db, EInvoiceService svc, InvoiceEInvoicing invoices, ILogger<TradeEInvoicing> log)
{
    public const string Kind = "trade-invoice", CreditKind = "trade-credit-note";
    public static bool IsTrade(string sourceKind) => sourceKind is Kind or CreditKind;
    public const string DisbursementReason = "مصروفات دفعت نيابة عن العميل بصفة الوكيل وتسترد بالتكلفة — خارج نطاق ضريبة القيمة المضافة";

    /// <summary>
    /// Disbursements on the tax invoice: ZATCA (EN 16931 BR-O-11…14) does not accept an «O» (not subject to VAT) line next to taxed lines, so a trade
    /// invoice that also bills services carries only its services; the disbursements are on the trade invoice (and its PDF) as a recovery at cost
    /// outside the tax invoice. An invoice of disbursements only is a tax invoice of «O» lines.
    /// </summary>
    public static bool Excluded(TradeInvoice inv, TradeInvoiceLine l) => l.PassThrough && inv.Lines.Any(x => !x.PassThrough);

    private static ZLine Line(TradeInvoiceLine l)
    {
        var name = string.IsNullOrWhiteSpace(l.Description) ? $"بند {l.No}" : l.Description.Trim();
        if (l.PassThrough) return new ZLine(name, 1, l.Net, "O", 0, ExemptionCode: "VATEX-SA-OOS", ExemptionReason: DisbursementReason);
        return TradeMath.Round(l.Qty * l.Rate) == l.Net ? new ZLine(name, l.Qty, l.Rate, "S", l.VatRate) : new ZLine($"{name} ({l.Qty:0.###} × {l.Rate:0.####})", 1, l.Net, "S", l.VatRate);
    }

    public static EInvoiceRequest Request(TradeInvoice inv, Guid? by, bool credit = false)
    {
        var lines = inv.Lines.OrderBy(l => l.No).Where(l => !Excluded(inv, l)).ToList();
        return new EInvoiceRequest
        {
            SourceKind = credit ? CreditKind : Kind, SourceId = inv.Id, Number = credit ? $"{inv.No}-CN" : inv.No, Kind = credit ? EDocKind.CreditNote : EDocKind.Invoice,
            IssuedAt = credit ? inv.CancelledAt ?? DateTimeOffset.UtcNow : inv.IssuedAt ?? DateTimeOffset.UtcNow,
            SupplyDate = inv.PeriodFrom ?? inv.Date, SupplyEndDate = inv.PeriodFrom != null && inv.PeriodTo >= inv.PeriodFrom ? inv.PeriodTo : null,
            CustomerId = inv.CustomerId, BuyerDisplayName = inv.CustomerName, Lines = lines.Select(Line).ToList(), Currency = inv.Currency,
            ExpectedTotal = TradeMath.Round(lines.Sum(l => l.Net + l.Vat)), OriginalNo = credit ? inv.No : null, Reason = credit ? $"إلغاء الفاتورة: {inv.CancelReason}" : null,
            Note = lines.Count < inv.Lines.Count ? $"مصروفات مستردة نيابة عن العميل خارج الفاتورة الضريبية: {inv.Lines.Where(l => Excluded(inv, l)).Sum(l => l.Net):0.00} {inv.Currency}" : null,
            By = by,
        };
    }

    public Task<EInvoiceTicket?> StatusAsync(Guid id, CancellationToken ct = default) => svc.StatusAsync(Kind, id, ct);
    public Task<EInvoiceTicket?> CreditStatusAsync(Guid id, CancellationToken ct = default) => svc.StatusAsync(CreditKind, id, ct);
    public Task<List<string>> CheckAsync(TradeInvoice inv, CancellationToken ct = default) => svc.CheckAsync(Request(inv, null), ct);

    /// <summary>Right after a trade invoice is issued (and posted): e-invoice it when the company e-invoices automatically. Never fails the issue.</summary>
    public async Task OnIssuedAsync(TradeInvoice inv, Guid by, CancellationToken ct = default)
    {
        try
        {
            if (await invoices.AutoProfileAsync(ct) is not { } p || inv.IssuedAt < p.ActiveFrom) return;
            await svc.SubmitAsync(Request(inv, by), ct);
        }
        catch (DomainException) { }   // data missing: «تحتاج بيانات» on the monitor and the invoice page; the queue picks it up once completed
        catch (Exception e) { log.LogError(e, "E-invoicing of trade invoice {Invoice} on issue failed; the queue will pick it up", inv.No); }
    }

    /// <summary>A cancelled invoice whose e-document exists (and was not rejected) is answered by a credit note on it. Never fails the cancellation.</summary>
    public async Task OnCancelledAsync(TradeInvoice inv, Guid by, CancellationToken ct = default)
    {
        try
        {
            if (await svc.StatusAsync(Kind, inv.Id, ct) is not { } t || t.Status == nameof(EDocStatus.Rejected)) return;
            await svc.SubmitAsync(Request(inv, by, credit: true), ct);
        }
        catch (DomainException) { }
        catch (Exception e) { log.LogError(e, "Credit note of cancelled trade invoice {Invoice} failed; the queue will pick it up", inv.No); }
    }

    /// <summary>Send now, or after a rejection and a data fix, re-issue as a new attempt (new UUID / ICV). Accepted documents are never resent.</summary>
    public async Task<EInvoiceTicket> SubmitAsync(Guid id, Guid by, bool regenerate, bool credit = false, CancellationToken ct = default)
    {
        var inv = await db.Set<TradeInvoice>().FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("الفاتورة");
        if (!credit && inv.Status == TradeInvoiceStatus.Draft) throw new DomainException("تُرسل الفاتورة إلى الهيئة بعد إصدارها.");
        if (credit && inv.Status != TradeInvoiceStatus.Cancelled) throw new DomainException("الإشعار الدائن للفاتورة الملغاة فقط.");
        var d = await svc.PrepareAsync(Request(inv, by, credit), regenerate, ct);
        if (d.Status == EDocStatus.Pending) d = await svc.SendAsync(d.Id, by, ct) ?? d;
        return EInvoiceService.Ticket(d);
    }

    /// <summary>Trade invoices issued since «يبدأ من» without an e-document (and cancelled ones whose e-invoice needs its credit note).</summary>
    public async Task<List<TradeInvoice>> TodoAsync(ZatcaDb zdb, DateTimeOffset since, int take, CancellationToken ct = default)
    {
        var done = await zdb.Documents.Where(d => d.SourceKind == Kind && d.IssuedAt >= since).Select(d => new { d.SourceId, d.Status }).ToListAsync(ct);
        var doneIds = done.Select(d => d.SourceId).Distinct().ToList();
        var credited = await zdb.Documents.Where(d => d.SourceKind == CreditKind).Select(d => d.SourceId).Distinct().ToListAsync(ct);
        var live = done.Where(d => d.Status != EDocStatus.Rejected && d.Status != EDocStatus.Superseded).Select(d => d.SourceId).Distinct().ToList();
        return await db.Set<TradeInvoice>().Where(i => i.IssuedAt >= since &&
                ((i.Status == TradeInvoiceStatus.Issued && !doneIds.Contains(i.Id)) || (i.Status == TradeInvoiceStatus.Cancelled && live.Contains(i.Id) && !credited.Contains(i.Id))))
            .OrderBy(i => i.IssuedAt).Take(take).ToListAsync(ct);
    }

    /// <summary>The queue: what <see cref="TodoAsync"/> lists, stamped (sent by the queue's next round).</summary>
    public async Task SweepAsync(ZatcaDb zdb, EInvoiceProfile p, CancellationToken ct)
    {
        foreach (var inv in await TodoAsync(zdb, p.ActiveFrom!.Value, 20, ct))
        {
            try { await svc.PrepareAsync(Request(inv, null, credit: inv.Status == TradeInvoiceStatus.Cancelled), false, ct); }
            catch (DomainException) { }
        }
    }
}
