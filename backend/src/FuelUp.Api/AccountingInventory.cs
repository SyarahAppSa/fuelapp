using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using FuelUp.Zatca;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

// «المحاسبة والمالية» ← «المشتريات والمستودعات» + «مركز الخدمة» (docs/ACCOUNTING.md §6ج, docs/PURCHASING.md «عقد الأحداث المحاسبية»):
//   • InventoryGlPosting — the general ledger's implementation of IInventoryAccounting (replaces RecordOnlyInventoryAccounting in Program.cs);
//   • InventoryLedgerEventsController — «أحداث المخزون في الدفاتر», the backlog posted in order on demand;
//   • WsCustomerLink — a service-center customer (ws_customers) linked to (or created as) a customer of the books;
//   • WorkshopEInvoicing — the service-center invoice WSI-… through the one e-invoicing connector.

/// <summary>
/// Posts every inventory event (outbox <see cref="InventoryEvent"/>, unique by its key) through the posting engine under the SAME key: source type
/// «inventory-{event source}», source id, event = the outbox key — so an event is journalised once whoever repeats it, and the unique journal index
/// refuses a second entry. When the books cannot take it (accounting off, auto-posting off, a closed period, an unmapped account) the stock / purchasing
/// operation still succeeds and the event stays «pending-gl»; «ترحيل المعلق» posts the backlog in order later. Dated before «بداية الترحيل»: history.
///
/// The supplier's payable is created by ONE path only: «supplier_invoice_matched» (Dr GRNI + price variance + input VAT · Cr AP). The goods receipt
/// is Dr inventory · Cr GRNI (goods received not invoiced); a supplier invoice of a purchase order is never also entered as a bill in the books.
/// </summary>
public sealed class InventoryGlPosting(FuelUpDb db, PostingEngine engine, ActorAccessor actor, ILogger<InventoryGlPosting> log) : IInventoryAccounting
{
    public const string Posted = "posted", Pending = "pending-gl", History = "history";

    /// <summary>«ربط الحسابات» key of each role of the purchasing contract (docs/PURCHASING.md).</summary>
    public static string Map(string role) => role switch
    {
        InvEvents.Inventory => "inv_inventory", InvEvents.Grni => "inv_grni", InvEvents.InputVat => "vat_input", InvEvents.Ap => "inv_payable",
        InvEvents.Expense => "inv_expense", InvEvents.Adjust => "inv_adjustment", InvEvents.PriceVariance => "inv_price_variance",
        InvEvents.LandedClearing => "inv_landed_clearing", InvEvents.Ar => "ar", InvEvents.ServiceRevenue => "ws_service_revenue",
        InvEvents.PartsRevenue => "ws_parts_revenue", InvEvents.OutputVat => "vat_output", InvEvents.CostOfService => "ws_cost_of_service",
        _ => throw new DomainException($"دور محاسبي غير معروف في حدث المخزون: {role}."),
    };

    public async Task PostAsync(InventoryEvent e, CancellationToken ct = default)
    {
        var (status, entryNo, problem) = await TryPostAsync(await actor.GetAsync(), e, ct);
        Mark(e, status, entryNo, problem);
    }

    public static void Mark(InventoryEvent e, string status, string? entryNo, string? problem)
    {
        e.GlStatus = status; e.PostedRef = entryNo; e.GlProblem = problem;
        e.PostedAt = status == Posted ? DateTimeOffset.UtcNow : null;
    }

    /// <summary>The engine's source of an outbox key: «grn:{id}» → (inventory-grn, id, «grn»); «ws-parts:{job}:{clientId}» → (inventory-wsjob, job, «ws-parts:{clientId}»).</summary>
    public static (string Type, Guid Id, string Event) Source(InventoryEvent e)
    {
        var ev = e.Key.Replace(":" + e.SourceId, "");
        if (ev.Length > 60) ev = "k:" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(e.Key)))[..40];
        return ("inventory-" + e.SourceType, e.SourceId, ev);
    }

    /// <summary>Posts one event; never throws for a books problem (returns it), so the stock operation keeps working.</summary>
    public async Task<(string Status, string? EntryNo, string? Problem)> TryPostAsync(Actor a, InventoryEvent e, CancellationToken ct = default)
    {
        try
        {
            IPostingService svc = engine;
            if (!await engine.Books.OnAsync(ct)) return (Pending, null, "المحاسبة غير مفعلة أو غير مهيأة.");
            var s = (await engine.Books.SettingsAsync(ct))!;
            if (e.Date < s.PostingFrom) return (History, null, $"بتاريخ {e.Date:yyyy-MM-dd} قبل بداية الترحيل ({s.PostingFrom:yyyy-MM-dd}): تغطيه الأرصدة الافتتاحية.");
            var (type, id, ev) = Source(e);
            var res = await svc.PostAsync(a, new PostingRequest(type, id, ev, e.SourceNo, e.Date, Memo(e), await LinesAsync(e, ct)), ct);
            return res.Outcome is PostingOutcome.Posted or PostingOutcome.AlreadyPosted ? (Posted, res.EntryNo, null)
                : (Pending, null, res.Outcome == PostingOutcome.AccountingOff ? "المحاسبة غير مفعلة." : "الترحيل التلقائي متوقف.");
        }
        catch (DomainException x)
        {
            log.LogWarning("Inventory event {Key} left pending for the ledger: {Problem}", e.Key, x.Message);
            return (Pending, null, x.Message);
        }
    }

    public static string Label(string ev) => ev switch
    {
        InvEvents.GoodsReceipt => "استلام بضاعة", InvEvents.PurchaseReturn => "مرتجع مشتريات", InvEvents.LandedCost => "تكاليف شحن واستيراد",
        InvEvents.InvoiceMatched => "فاتورة مورد مطابقة", InvEvents.Issue => "صرف مخزون", InvEvents.TransferShip => "شحن تحويل", InvEvents.TransferReceive => "استلام تحويل",
        InvEvents.Adjustment => "تسوية مخزون", InvEvents.WorkshopInvoice => "فاتورة مركز الخدمة", _ => ev,
    };

    private static string Memo(InventoryEvent e) => $"{Label(e.Event)} {e.SourceNo}";

    /// <summary>The event's lines by «ربط الحسابات» key; a supplier is the party of AP / GRNI lines, the books' customer of the AR / revenue lines.</summary>
    public async Task<List<LedgerLine>> LinesAsync(InventoryEvent e, CancellationToken ct = default)
    {
        var sup = e.Lines.Where(l => l.SupplierId != null).Select(l => l.SupplierId!.Value).Distinct().ToList();
        var names = sup.Count == 0 ? [] : await db.Suppliers.Where(x => sup.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.Name, ct);
        var doc = e.SourceType switch { "wsjob" => "wsinvoice", _ => "inventory-" + e.SourceType };
        var list = new List<LedgerLine>();
        foreach (var l in e.Lines)
        {
            var key = Map(l.Role);
            if (l.Role == InvEvents.Ar && l.CustomerId is null) throw new DomainException($"فاتورة {e.SourceNo} بلا عميل في الدفاتر: اربط عميل مركز الخدمة.");
            var party = l.SupplierId is { } sid ? names.GetValueOrDefault(sid) ?? "مورد" : null;
            var tax = l.Role switch
            {
                InvEvents.OutputVat or InvEvents.ServiceRevenue or InvEvents.PartsRevenue => e.Lines.Any(x => x.Role == InvEvents.OutputVat && x.Credit != 0) ? "S15" : "Z0",
                InvEvents.InputVat => "P15",
                InvEvents.Grni or InvEvents.PriceVariance when e.Event == InvEvents.InvoiceMatched => e.Lines.Any(x => x.Role == InvEvents.InputVat && x.Debit != 0) ? "P15" : null,
                _ => null,
            };
            list.Add(new(key, null, l.Debit, l.Credit, l.Memo ?? Memo(e), CustomerId: l.CustomerId, PartyName: party, VehicleId: l.VehicleId, ContractId: l.ContractId,
                TaxCode: tax, DocType: doc, DocId: e.SourceId, DocNo: e.SourceNo, Department: l.CostCenter));
        }
        return list;
    }
}

/// <summary>«أحداث المخزون والمشتريات في الدفاتر»: inventory events and whether each reached the ledger; the backlog is posted in order on demand.</summary>
[ApiController, Route("api/accounting/inventory-events"), Module(Modules.Accounting)]
public class InventoryLedgerEventsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, InventoryGlPosting gl) : ControllerBase
{
    private static string Label(string? s) => s switch { InventoryGlPosting.Posted => "مرحّل", InventoryGlPosting.History => "قبل بداية الترحيل", _ => "بانتظار الدفاتر" };

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? status, [FromQuery] string? ev)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.InventoryEvents.AsQueryable();
        if (!string.IsNullOrWhiteSpace(status)) set = set.Where(x => x.GlStatus == status);
        if (!string.IsNullOrWhiteSpace(ev)) set = set.Where(x => x.Event == ev);
        var rows = await set.OrderByDescending(x => x.At).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        var pending = await db.InventoryEvents.CountAsync(x => x.GlStatus == InventoryGlPosting.Pending);
        return Ok(new
        {
            pending,
            rows = rows.Select(x => new { x.Id, x.Key, x.Event, eventLabel = InventoryGlPosting.Label(x.Event), x.SourceType, x.SourceId, x.SourceNo, x.Date, x.Amount,
                status = x.GlStatus, statusLabel = Label(x.GlStatus), entryNo = x.PostedRef, problem = x.GlProblem, createdAt = x.At }),
        });
    }

    /// <summary>Posts the pending events in the order they happened (AcctPost: Edit). Idempotent: an event already in the ledger is only marked.</summary>
    [HttpPost("post-pending")]
    public async Task<IActionResult> PostPending()
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var rows = await db.InventoryEvents.Where(x => x.GlStatus == InventoryGlPosting.Pending).OrderBy(x => x.At).Take(200).ToListAsync();
        var posted = 0; var problems = new List<string>();
        foreach (var r in rows)
        {
            var (status, no, problem) = await gl.TryPostAsync(a, r);
            InventoryGlPosting.Mark(r, status, no, problem);
            await db.SaveChangesAsync();
            if (status == InventoryGlPosting.Posted) posted++;
            else if (status == InventoryGlPosting.Pending) problems.Add($"{r.SourceNo} ({InventoryGlPosting.Label(r.Event)}): {problem}");
        }
        if (posted > 0) { audit.Write(a, "accounting", Guid.Empty, "ترحيل أحداث المخزون المعلقة", $"{posted} حدث"); await db.SaveChangesAsync(); }
        return Ok(new { posted, remaining = await db.InventoryEvents.CountAsync(x => x.GlStatus == InventoryGlPosting.Pending), problems });
    }
}

/// <summary>
/// A service-center customer (ws_customers, docs/PURCHASING.md) is not a sales customer; its invoice needs one in the books (receivable, statement,
/// e-invoice buyer data). The first invoice links it: to the customer it was linked to before, or a new customer of the company with its name and
/// phone («مركز الخدمة» as site). The link is kept on the service-center customer (accounting_customer_id), so the next visits use the same one.
/// </summary>
public static class WsCustomerLink
{
    public const string Site = "مركز الخدمة";

    public static async Task<Guid> EnsureAsync(FuelUpDb db, WsCustomer c, CancellationToken ct = default)
    {
        if (c.AccountingCustomerId is { } id && await db.Customers.AnyAsync(x => x.Id == id, ct)) return id;
        var cust = new Customer { Name = c.Name.Trim(), Site = Site, Recipient = c.Name.Trim(), RecipientPhone = c.Phone };
        db.Customers.Add(cust);
        c.AccountingCustomerId = cust.Id;
        return cust.Id;
    }
}

/// <summary>
/// «مركز الخدمة» invoices WSI-… through the one e-invoicing connector (IEInvoiceSubmitter): sent when the job is delivered and invoiced, if the
/// company e-invoices automatically. Simplified (B2C) when the service-center customer has no VAT number; standard otherwise, with the buyer's tax
/// data of the linked customer («البيانات الضريبية للعميل» — until it is complete the invoice waits in «تحتاج بيانات»).
/// </summary>
public class WorkshopEInvoicing(FuelUpDb db, EInvoiceService svc, InvoiceEInvoicing invoices, ILogger<WorkshopEInvoicing> log)
{
    public const string Kind = "workshop-invoice";

    private static ZLine Line(WsLine l, decimal rate)
    {
        var name = string.IsNullOrWhiteSpace(l.Description) ? WorkshopRules.Line(l.Kind) : l.Description.Trim();
        return InventoryMath.R2(l.Qty * l.UnitPrice) == l.Amount ? new ZLine(name, l.Qty, l.UnitPrice, "S", rate) : new ZLine($"{name} ({l.Qty:0.###} × {l.UnitPrice:0.####})", 1, l.Amount, "S", rate);
    }

    public static EInvoiceRequest Request(WsJob j, WsCustomer c, Guid? by) => new()
    {
        SourceKind = Kind, SourceId = j.Id, Number = j.InvoiceNo ?? j.No, Kind = EDocKind.Invoice,
        Simplified = string.IsNullOrWhiteSpace(c.VatNo) ? true : null,
        IssuedAt = j.DeliveredAt ?? DateTimeOffset.UtcNow, SupplyDate = j.InvoiceDate,
        CustomerId = c.AccountingCustomerId, BuyerDisplayName = c.Name,
        Lines = j.Lines.Where(l => l.Amount != 0).OrderBy(l => l.LineNo).Select(l => Line(l, j.VatRate)).ToList(),
        ExpectedTotal = j.Total, Note = $"أمر الخدمة {j.No}", By = by,
    };

    public Task<EInvoiceTicket?> StatusAsync(Guid jobId, CancellationToken ct = default) => svc.StatusAsync(Kind, jobId, ct);

    public async Task<List<string>> CheckAsync(WsJob j, CancellationToken ct = default) =>
        await svc.CheckAsync(Request(j, await db.WsCustomers.FirstAsync(x => x.Id == j.CustomerId, ct), null), ct);

    /// <summary>Right after a job is delivered and invoiced (and its event posted): e-invoice it when the company e-invoices automatically. Never fails the delivery.</summary>
    public async Task OnInvoicedAsync(WsJob j, Guid by, CancellationToken ct = default)
    {
        try
        {
            if (j.InvoiceNo is null || await invoices.AutoProfileAsync(ct) is not { } p || j.DeliveredAt < p.ActiveFrom) return;
            await svc.SubmitAsync(Request(j, await db.WsCustomers.FirstAsync(x => x.Id == j.CustomerId, ct), by), ct);
        }
        catch (DomainException) { }   // data missing: «تحتاج بيانات» on the monitor; the queue picks it up once completed
        catch (Exception e) { log.LogError(e, "E-invoicing of service-center invoice {Invoice} failed; the queue will pick it up", j.InvoiceNo); }
    }

    /// <summary>Send now, or after a rejection and a data fix, re-issue as a new attempt. Accepted documents are never resent.</summary>
    public async Task<EInvoiceTicket> SubmitAsync(Guid jobId, Guid by, bool regenerate, CancellationToken ct = default)
    {
        var j = await db.WsJobs.FirstOrDefaultAsync(x => x.Id == jobId, ct) ?? throw new NotFoundException("أمر الخدمة");
        if (j.InvoiceNo is null) throw new DomainException("يُرسل أمر الخدمة إلى الهيئة بعد تسليمه وفوترته.");
        var c = await db.WsCustomers.FirstAsync(x => x.Id == j.CustomerId, ct);
        if (c.AccountingCustomerId is null) { await WsCustomerLink.EnsureAsync(db, c, ct); await db.SaveChangesAsync(ct); }
        var d = await svc.PrepareAsync(Request(j, c, by), regenerate, ct);
        if (d.Status == EDocStatus.Pending) d = await svc.SendAsync(d.Id, by, ct) ?? d;
        return EInvoiceService.Ticket(d);
    }

    /// <summary>Service-center invoices delivered since «يبدأ من» without an e-document.</summary>
    public async Task<List<WsJob>> TodoAsync(ZatcaDb zdb, DateTimeOffset since, int take, CancellationToken ct = default)
    {
        var done = await zdb.Documents.Where(d => d.SourceKind == Kind).Select(d => d.SourceId).Distinct().ToListAsync(ct);
        return await db.WsJobs.Where(j => j.InvoiceNo != null && j.DeliveredAt >= since && !done.Contains(j.Id)).OrderBy(j => j.DeliveredAt).Take(take).ToListAsync(ct);
    }

    public async Task SweepAsync(ZatcaDb zdb, EInvoiceProfile p, CancellationToken ct)
    {
        foreach (var j in await TodoAsync(zdb, p.ActiveFrom!.Value, 20, ct))
        {
            try { await svc.PrepareAsync(Request(j, await db.WsCustomers.FirstAsync(x => x.Id == j.CustomerId, ct), null), false, ct); }
            catch (DomainException) { }
        }
    }
}

/// <summary>«الفوترة الإلكترونية (فاتورة)» card of a service-center job: its e-document, what blocks it, and «إرسال إلى الهيئة» (EInvoicing: Edit).</summary>
[ApiController, Route("api/workshop/jobs"), Module(Modules.Workshop)]
public class WorkshopEInvoiceController(FuelUpDb db, ZatcaDb zdb, ActorAccessor actor, AuditWriter audit, WorkshopEInvoicing einvoice) : ControllerBase
{
    [HttpGet("{id:guid}/einvoice")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); PurAccess.View(a, Section.Maintenance, Section.Costs);
        var j = await db.WsJobs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الخدمة");
        var configured = await zdb.Units.AnyAsync(u => u.Status == EgsStatus.Active);
        var d = await zdb.Documents.Where(x => x.SourceKind == WorkshopEInvoicing.Kind && x.SourceId == id).OrderByDescending(x => x.Attempt).FirstOrDefaultAsync();
        var problems = d is null && j.InvoiceNo != null && configured ? await einvoice.CheckAsync(j) : [];
        return Ok(new
        {
            configured, canSend = a.Can(Section.EInvoicing, PermissionLevel.Edit), issued = j.InvoiceNo != null, cancelled = false, problems,
            document = d is null ? null : new
            {
                d.Id, d.SourceKind, status = d.Status.ToString(), statusLabel = EInvoiceService.Label(d.Status, d.Simplified), typeLabel = ZatcaEnvironments.KindLabel(d.Kind, d.Simplified),
                d.Simplified, environment = d.Environment.ToString(), environmentLabel = ZatcaEnvironments.Label(d.Environment), d.Icv, d.Uuid, d.Attempt, d.Tries, d.LastError,
                d.AcceptedAt, d.FirstSentAt, d.Total, d.Vat, warnings = EInvoiceService.Messages(d.WarningsJson), errors = EInvoiceService.Messages(d.ErrorsJson), hasCleared = d.ClearedXml != null,
            },
        });
    }

    [HttpPost("{id:guid}/einvoice")]
    public async Task<IActionResult> Send(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.EInvoicing, PermissionLevel.Edit);
        var j = await db.WsJobs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الخدمة");
        var before = await einvoice.StatusAsync(id);
        var t = await einvoice.SubmitAsync(id, a.UserId, regenerate: before?.Status == "Rejected");
        audit.Write(a, "workshop", id, "إرسال فاتورة مركز الخدمة إلى الهيئة (فاتورة)", $"{j.InvoiceNo} · {t.StatusLabel} · ICV {t.Icv} · {ZatcaEnvironments.Label(t.Environment)}");
        await db.SaveChangesAsync();
        return Ok(t);
    }
}
