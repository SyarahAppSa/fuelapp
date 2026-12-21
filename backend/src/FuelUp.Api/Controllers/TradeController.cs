using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using static FuelUp.Api.OfficialPdf;

namespace FuelUp.Api.Controllers;

public record LookupInput([Required, StringLength(40)] string Kind, [Required, StringLength(150, MinimumLength = 1)] string Name, [StringLength(30)] string? Code, [StringLength(150)] string? NameEn,
    [StringLength(30)] string? Group, [Range(typeof(decimal), "0", "100000000")] decimal? Rate, bool Vatable, [Range(0, 1000)] int Seq, [StringLength(30)] string? Phone,
    [StringLength(120)] string? Email, [StringLength(500)] string? Note, bool IsActive = true);
public record OpeningInput([Required, RegularExpression("^(customs|shipping|yards)$")] string Module, [Required, RegularExpression("^(customer|agent)$")] string PartyType, Guid PartyId,
    [Range(typeof(decimal), "-100000000", "100000000")] decimal Amount, DateOnly AsOf, [StringLength(300)] string? Note);
public record CancelInput([Required, StringLength(300, MinimumLength = 3)] string Reason);
public record ReceiptInput([Range(typeof(decimal), "0.01", "100000000")] decimal Amount, DateOnly? Date, [StringLength(40)] string? Method, [StringLength(80)] string? Ref, Guid? ClientId);

/// <summary>
/// Shared screens of the trade modules: «البيانات الأساسية» lookups of every module, opening balances, the module invoices (issue, cancel, collect,
/// official PDF), customer statements and balances, the accounting-events outbox and the attachments of trade records.
/// Each call checks the module it touches (switched on, and its section level).
/// </summary>
[ApiController, Route("api/trade")]
public class TradeController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, TradeInvoiceService invoices, FileStore store, SecurityEvents secEvents,
    TradeEInvoicing? einvoice = null, FuelUp.Zatca.ZatcaDb? zdb = null) : ControllerBase
{
    private static readonly string[] Billing = [Modules.Customs, Modules.Shipping, Modules.Yards];

    private async Task<Dictionary<string, bool>> OnAsync() => await ModuleGate.StatesAsync(db);

    /// <summary>The modules of a lookup kind this account may read (switched on and at least View).</summary>
    private static bool CanRead(Actor a, Dictionary<string, bool> on, TradeLookups.KindInfo k) => k.Modules.Any(m => on.GetValueOrDefault(m, true) && a.Can(TradeAccess.SectionOf(m)));
    private static bool CanEdit(Actor a, Dictionary<string, bool> on, TradeLookups.KindInfo k) => k.Modules.Any(m => on.GetValueOrDefault(m, true) && a.Can(TradeAccess.SectionOf(m), PermissionLevel.Edit));

    private async Task<Actor> ModuleAsync(string module, PermissionLevel level)
    {
        if (!Billing.Contains(module) && module != Modules.Crm) throw new DomainException("وحدة غير معروفة.");
        var a = await actor.GetAsync();
        await ModuleGate.RequireAsync(db, module);
        a.Require(TradeAccess.SectionOf(module), level);
        return a;
    }

    /// <summary>Before a record is looked up by id: the account reads (or edits) at least one of the modules (billing ones, or CRM too), so a refusal
    /// never depends on whether the id exists.</summary>
    private async Task<Actor> AnyAsync(PermissionLevel level, bool withCrm = false)
    {
        var a = await actor.GetAsync(); var on = await OnAsync();
        if (!(withCrm ? Billing.Append(Modules.Crm) : Billing).Any(m => on.GetValueOrDefault(m, true) && a.Can(TradeAccess.SectionOf(m), level))) throw new ForbiddenException();
        return a;
    }

    /// <summary>Customers for the pickers of the trade screens (any trade module the account reads), without the master-data right.</summary>
    [HttpGet("customers")]
    public async Task<IActionResult> Customers()
    {
        var a = await actor.GetAsync(); var on = await OnAsync();
        if (!Billing.Append(Modules.Crm).Any(m => on.GetValueOrDefault(m, true) && a.Can(TradeAccess.SectionOf(m)))) throw new ForbiddenException();
        return Ok(await db.Customers.OrderBy(c => c.Name).Take(ExportMode.Cap(HttpContext, 5000)).Select(c => new { c.Id, c.Name, c.Site, c.Code }).ToListAsync());
    }

    /// <summary>Office users (owner / assignee pickers of CRM activities, opportunities and complaints): active, not drivers nor portal accounts.</summary>
    [HttpGet("users")]
    public async Task<IActionResult> Users()
    {
        var a = await actor.GetAsync(); var on = await OnAsync();
        if (!Billing.Append(Modules.Crm).Any(m => on.GetValueOrDefault(m, true) && a.Can(TradeAccess.SectionOf(m)))) throw new ForbiddenException();
        Role[] office = [Role.Admin, Role.OpsSupervisor, Role.Storekeeper, Role.Viewer, Role.Custom];
        return Ok(await db.Users.Where(u => u.IsActive && office.Contains(u.Role)).OrderBy(u => u.DisplayName).Select(u => new { u.Id, u.DisplayName }).ToListAsync());
    }

    // ── lookups ──────────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>Lookups of one kind (or of every kind of a module / every readable kind), with the kinds' descriptions for the forms.</summary>
    [HttpGet("lookups")]
    public async Task<IActionResult> Lookups([FromQuery] string? kind, [FromQuery] string? module, [FromQuery] bool all = false)
    {
        var a = await actor.GetAsync(); var on = await OnAsync();
        var kinds = TradeLookups.Kinds.Where(k => (kind == null || k.Key == kind) && (module == null || k.Modules.Contains(module))).ToList();
        if (kind != null && kinds.Count == 0) throw new NotFoundException("نوع البيانات");
        var readable = kinds.Where(k => CanRead(a, on, k)).ToList();
        if (readable.Count == 0) throw new ForbiddenException();
        var keys = readable.Select(k => k.Key).ToList();
        var rows = await db.Set<TradeLookup>().Where(l => keys.Contains(l.Kind) && (all || l.IsActive)).OrderBy(l => l.Kind).ThenBy(l => l.Seq).ThenBy(l => l.Name).Take(ExportMode.Cap(HttpContext, 5000)).ToListAsync();
        return Ok(new
        {
            kinds = readable.Select(k => new { k.Key, module = k.Modules[0], k.Modules, k.Label, k.Single, k.Groups, groupLabels = k.Groups?.ToDictionary(g => g, TradeLookups.GroupLabel), k.GroupLabel, k.RateLabel, k.HasVat, k.HasContact, k.HasCode, canEdit = CanEdit(a, on, k) }),
            rows = rows.Select(l => new { l.Id, l.Kind, l.Code, l.Name, l.NameEn, l.Group, groupLabel = TradeLookups.GroupLabel(l.Group), l.Rate, l.Vatable, l.Seq, l.Phone, l.Email, l.Note, l.IsActive }),
        });
    }

    [HttpPost("lookups")]
    public Task<IActionResult> AddLookup(LookupInput i) => SaveLookup(null, i);

    [HttpPut("lookups/{id:guid}")]
    public Task<IActionResult> EditLookup(Guid id, LookupInput i) => SaveLookup(id, i);

    private async Task<IActionResult> SaveLookup(Guid? id, LookupInput i)
    {
        var a = await actor.GetAsync(); var on = await OnAsync();
        var k = TradeLookups.Find(i.Kind) ?? throw new DomainException("نوع البيانات غير معروف.");
        if (!CanEdit(a, on, k)) throw new ForbiddenException();
        if (k.Groups is { } gs && i.Group is { } g && !gs.Contains(g)) throw new DomainException($"قيمة «{k.GroupLabel}» غير صالحة.");
        if (k.Groups is not null && string.IsNullOrWhiteSpace(i.Group)) throw new DomainException($"اختر «{k.GroupLabel}».");
        var name = i.Name.Trim();
        var row = id is { } v ? await db.Set<TradeLookup>().FirstOrDefaultAsync(l => l.Id == v && l.Kind == k.Key) ?? throw new NotFoundException(k.Single) : new TradeLookup { Kind = k.Key };
        if (await db.Set<TradeLookup>().AnyAsync(l => l.Kind == k.Key && l.Name == name && l.Id != row.Id)) throw new DomainException($"«{name}» مسجّل في {k.Label}.");
        var before = id is null ? null : $"{row.Code} {row.Name} {row.Group} {row.Rate} {(row.IsActive ? "نشط" : "موقوف")}";
        row.Name = name; row.Code = TradeNames.Clean(i.Code, 30)?.ToUpperInvariant(); row.NameEn = TradeNames.Clean(i.NameEn, 150); row.Group = TradeNames.Clean(i.Group, 30);
        row.Rate = i.Rate; row.Vatable = k.HasVat && i.Vatable; row.Seq = i.Seq; row.Phone = TradeNames.Clean(i.Phone, 30); row.Email = TradeNames.Clean(i.Email, 120);
        row.Note = TradeNames.Clean(i.Note); row.IsActive = i.IsActive;
        if (id is null) db.Set<TradeLookup>().Add(row);
        audit.Write(a, "tradelookup", row.Id, id is null ? $"إضافة {k.Single}" : $"تعديل {k.Single}", $"{k.Label} · {row.Name}", before, $"{row.Code} {row.Name} {row.Group} {row.Rate} {(row.IsActive ? "نشط" : "موقوف")}");
        await db.SaveChangesAsync();
        return Ok(new { row.Id, row.Kind, row.Code, row.Name, row.Group, row.Rate, row.Vatable, row.IsActive });
    }

    // ── opening balances ─────────────────────────────────────────────────────────────────────────────────────────

    [HttpGet("openings")]
    public async Task<IActionResult> Openings([FromQuery, Required, RegularExpression("^(customs|shipping|yards)$")] string module)
    {
        await ModuleAsync(module, PermissionLevel.View);
        var rows = await db.Set<TradeOpening>().Where(o => o.Module == module).OrderBy(o => o.PartyType).ThenBy(o => o.PartyName).ToListAsync();
        return Ok(rows.Select(o => new { o.Id, o.Module, o.PartyType, partyTypeLabel = o.PartyType == "agent" ? "وكيل" : "عميل", o.PartyId, o.PartyName, o.Amount, o.AsOf, o.Note, o.CreatedAt }));
    }

    /// <summary>Sets the opening balance of a customer or an agent in a module (one per party). Refused once the party has an issued invoice there.</summary>
    [HttpPost("openings")]
    public async Task<IActionResult> SetOpening(OpeningInput i)
    {
        var a = await ModuleAsync(i.Module, PermissionLevel.Edit);
        string name;
        if (i.PartyType == "customer")
        {
            name = await db.Customers.Where(c => c.Id == i.PartyId).Select(c => c.Name).FirstOrDefaultAsync() ?? throw new NotFoundException("العميل");
            if (await db.Set<TradeInvoice>().AnyAsync(x => x.Module == i.Module && x.CustomerId == i.PartyId && x.Status == TradeInvoiceStatus.Issued))
                throw new DomainException($"للعميل «{name}» فواتير صادرة في هذه الوحدة؛ الرصيد الافتتاحي يُضبط قبل أول فاتورة.");
        }
        else name = await db.Set<TradeLookup>().Where(l => l.Id == i.PartyId && l.Kind == "trade.agent").Select(l => l.Name).FirstOrDefaultAsync() ?? throw new NotFoundException("الوكيل");
        var row = await db.Set<TradeOpening>().FirstOrDefaultAsync(o => o.Module == i.Module && o.PartyType == i.PartyType && o.PartyId == i.PartyId);
        var before = row is null ? null : $"{row.Amount:0.00} في {row.AsOf:yyyy-MM-dd}";
        if (row is null) db.Set<TradeOpening>().Add(row = new TradeOpening { Module = i.Module, PartyType = i.PartyType, PartyId = i.PartyId, CreatedBy = a.UserId });
        row.PartyName = name; row.Amount = TradeMath.Round(i.Amount); row.AsOf = i.AsOf; row.Note = TradeNames.Clean(i.Note, 300);
        audit.Write(a, "tradeopening", row.Id, "رصيد افتتاحي", $"{Modules.Label(i.Module)} · {name} · {row.Amount:0.00}", before, $"{row.Amount:0.00} في {row.AsOf:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(new { row.Id, row.PartyName, row.Amount, row.AsOf });
    }

    // ── invoices ────────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>Invoices of a module (or of every billing module the account reads): status, customer, outstanding only, overdue only.</summary>
    [HttpGet("invoices")]
    public async Task<IActionResult> Invoices([FromQuery] string? module, [FromQuery] TradeInvoiceStatus? status, [FromQuery] Guid? customerId, [FromQuery] bool outstanding = false)
    {
        var a = await actor.GetAsync(); var on = await OnAsync();
        var mods = Billing.Where(m => (module == null || m == module) && on.GetValueOrDefault(m, true) && a.Can(TradeAccess.SectionOf(m))).ToList();
        if (mods.Count == 0) { if (module != null) await ModuleAsync(module, PermissionLevel.View); throw new ForbiddenException(); }
        var q = db.Set<TradeInvoice>().Where(x => mods.Contains(x.Module));
        if (status is { } s) q = q.Where(x => x.Status == s);
        if (customerId is { } c) q = q.Where(x => x.CustomerId == c);
        if (outstanding) q = q.Where(x => x.Status == TradeInvoiceStatus.Issued && x.Total > x.Paid);
        var rows = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var today = TradeNames.Today(await CompanySettings.GetAsync(db));
        var views = rows.Select(r => TradeInvoiceService.View(r, today)).ToList();
        return Ok(new
        {
            summary = new
            {
                count = rows.Count, drafts = rows.Count(r => r.Status == TradeInvoiceStatus.Draft),
                issued = TradeMath.Round(rows.Where(r => r.Status == TradeInvoiceStatus.Issued).Sum(r => r.Total)),
                collected = TradeMath.Round(rows.Where(r => r.Status == TradeInvoiceStatus.Issued).Sum(r => r.Paid)),
                outstanding = TradeMath.Round(rows.Where(r => r.Status == TradeInvoiceStatus.Issued).Sum(r => r.Total - r.Paid)),
            },
            rows = views,
        });
    }

    [HttpGet("invoices/{id:guid}")]
    public async Task<IActionResult> Invoice(Guid id)
    {
        await AnyAsync(PermissionLevel.View);
        var inv = await db.Set<TradeInvoice>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفاتورة");
        var a = await ModuleAsync(inv.Module, PermissionLevel.View);
        return Ok(await DetailAsync(a, inv));
    }

    private async Task<object> DetailAsync(Actor a, TradeInvoice inv)
    {
        var today = TradeNames.Today(await CompanySettings.GetAsync(db));
        var receipts = await db.Set<TradeReceipt>().Where(r => r.InvoiceId == inv.Id).OrderBy(r => r.CreatedAt).ToListAsync();
        var evs = await db.Set<TradeAccountingEvent>().Where(e => e.SourceId == inv.Id || receipts.Select(r => r.Id).Contains(e.SourceId)).OrderBy(e => e.CreatedAt).ToListAsync();
        var users = await TradeNames.UsersAsync(db, receipts.Select(r => (Guid?)r.CreatedBy).Append(inv.CreatedBy).Append(inv.IssuedBy));
        var s = TradeAccess.SectionOf(inv.Module);
        return new
        {
            invoice = TradeInvoiceService.View(inv, today),
            createdBy = TradeNames.Of(users, inv.CreatedBy), issuedBy = TradeNames.Of(users, inv.IssuedBy),
            receipts = receipts.Select(r => new { r.Id, r.Amount, r.Date, r.Method, r.Ref, r.CreatedAt, by = TradeNames.Of(users, r.CreatedBy) }),
            events = evs.Select(e => new { e.Id, e.Key, e.Kind, e.Date, e.Net, e.Vat, e.Total, lines = e.Lines.Count, glStatus = e.GlStatus, entryNo = e.EntryNo, glProblem = e.GlProblem }),
            can = new
            {
                issue = inv.Status == TradeInvoiceStatus.Draft && TradeAccess.CanApprove(a, s),
                cancel = inv.Status == TradeInvoiceStatus.Draft ? a.Can(s, PermissionLevel.Edit) : inv.Status == TradeInvoiceStatus.Issued && inv.Paid == 0 && TradeAccess.CanApprove(a, s),
                collect = inv.Status == TradeInvoiceStatus.Issued && inv.Paid < inv.Total && a.Can(s, PermissionLevel.Edit),
            },
        };
    }

    /// <summary>Issues a draft (module Edit + «الاعتماد: تعديل»): dated today, due after the payment days, and raised as a Revenue event.</summary>
    [HttpPost("invoices/{id:guid}/issue")]
    public async Task<IActionResult> Issue(Guid id)
    {
        var a = await AnyAsync(PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM trade_invoices WHERE id = {id} FOR UPDATE");
        var inv = await db.Set<TradeInvoice>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفاتورة");
        await ModuleGate.RequireAsync(db, inv.Module);
        await invoices.IssueAsync(a, inv);
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        if (einvoice != null) await einvoice.OnIssuedAsync(inv, a.UserId);   // after the invoice and its entry are saved: the e-document reports a fact of the books
        return Ok(await DetailAsync(a, inv));
    }

    [HttpPost("invoices/{id:guid}/cancel")]
    public async Task<IActionResult> Cancel(Guid id, CancelInput i)
    {
        var a = await AnyAsync(PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM trade_invoices WHERE id = {id} FOR UPDATE");
        var inv = await db.Set<TradeInvoice>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفاتورة");
        await ModuleGate.RequireAsync(db, inv.Module);
        var wasIssued = inv.Status == TradeInvoiceStatus.Issued;
        await invoices.CancelAsync(a, inv, i.Reason);
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        if (wasIssued && einvoice != null) await einvoice.OnCancelledAsync(inv, a.UserId);   // an e-invoiced invoice is cancelled by a credit note at the platform
        return Ok(await DetailAsync(a, inv));
    }

    /// <summary>
    /// «الفوترة الإلكترونية (فاتورة)» card of a trade invoice: the e-document (and the credit note of a cancelled one), what blocks it, and whether the
    /// account may send (EInvoicing: Edit). Read with the invoice's module View.
    /// </summary>
    [HttpGet("invoices/{id:guid}/einvoice")]
    public async Task<IActionResult> EInvoice(Guid id)
    {
        await AnyAsync(PermissionLevel.View);
        var inv = await db.Set<TradeInvoice>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفاتورة");
        var a = await ModuleAsync(inv.Module, PermissionLevel.View);
        if (einvoice is null || zdb is null) return Ok(new { configured = false, canSend = false, issued = false, document = (object?)null, credit = (object?)null, problems = Array.Empty<string>() });
        var configured = await zdb.Units.AnyAsync(u => u.Status == FuelUp.Zatca.EgsStatus.Active);
        object? Doc(FuelUp.Zatca.EInvoiceDocument? d) => d is null ? null : new
        {
            d.Id, d.SourceKind, status = d.Status.ToString(), statusLabel = FuelUp.Zatca.EInvoiceService.Label(d.Status, d.Simplified), typeLabel = FuelUp.Zatca.ZatcaEnvironments.KindLabel(d.Kind, d.Simplified),
            d.Simplified, environment = d.Environment.ToString(), environmentLabel = FuelUp.Zatca.ZatcaEnvironments.Label(d.Environment), d.Icv, d.Uuid, d.Attempt, d.Tries, d.LastError,
            d.AcceptedAt, d.FirstSentAt, d.Total, d.Vat, warnings = FuelUp.Zatca.EInvoiceService.Messages(d.WarningsJson), errors = FuelUp.Zatca.EInvoiceService.Messages(d.ErrorsJson), hasCleared = d.ClearedXml != null,
        };
        var d = await zdb.Documents.Where(x => x.SourceKind == TradeEInvoicing.Kind && x.SourceId == id).OrderByDescending(x => x.Attempt).FirstOrDefaultAsync();
        var c = await zdb.Documents.Where(x => x.SourceKind == TradeEInvoicing.CreditKind && x.SourceId == id).OrderByDescending(x => x.Attempt).FirstOrDefaultAsync();
        var problems = d is null && inv.Status == TradeInvoiceStatus.Issued && configured ? await einvoice.CheckAsync(inv) : [];
        var excluded = inv.Lines.Where(l => TradeEInvoicing.Excluded(inv, l)).Sum(l => l.Net);
        return Ok(new
        {
            configured, canSend = a.Can(Section.EInvoicing, PermissionLevel.Edit), issued = inv.Status != TradeInvoiceStatus.Draft, cancelled = inv.Status == TradeInvoiceStatus.Cancelled,
            document = Doc(d), credit = Doc(c), problems, disbursementsOutside = excluded,
        });
    }

    /// <summary>«إرسال إلى الهيئة» (EInvoicing: Edit): the invoice, or the credit note of a cancelled one; a rejected document is re-issued after its data is fixed.</summary>
    [HttpPost("invoices/{id:guid}/einvoice")]
    public async Task<IActionResult> SendEInvoice(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.EInvoicing, PermissionLevel.Edit);
        if (einvoice is null) throw new DomainException("الفوترة الإلكترونية غير متاحة هنا.");
        var inv = await db.Set<TradeInvoice>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفاتورة");
        var credit = inv.Status == TradeInvoiceStatus.Cancelled;
        var before = credit ? await einvoice.CreditStatusAsync(id) : await einvoice.StatusAsync(id);
        var t = await einvoice.SubmitAsync(id, a.UserId, regenerate: before?.Status == "Rejected", credit: credit);
        audit.Write(a, "tradeinvoice", id, credit ? "إرسال الإشعار الدائن للفاتورة الملغاة إلى الهيئة (فاتورة)" : "إرسال الفاتورة إلى الهيئة (فاتورة)",
            $"{inv.No} · {t.StatusLabel} · ICV {t.Icv} · {FuelUp.Zatca.ZatcaEnvironments.Label(t.Environment)}");
        await db.SaveChangesAsync();
        return Ok(t);
    }

    /// <summary>«تحصيل» on an issued invoice; the same clientId never collects twice (the first receipt is returned, repeated=true).</summary>
    [HttpPost("invoices/{id:guid}/receipts")]
    public async Task<IActionResult> Collect(Guid id, ReceiptInput i)
    {
        var a = await AnyAsync(PermissionLevel.Edit);
        var mod = await db.Set<TradeInvoice>().Where(x => x.Id == id).Select(x => x.Module).FirstOrDefaultAsync() ?? throw new NotFoundException("الفاتورة");
        await ModuleGate.RequireAsync(db, mod);
        var (r, repeated) = await invoices.CollectAsync(a, id, i.Amount, i.Date, i.Method, i.Ref, i.ClientId);
        var inv = await db.Set<TradeInvoice>().AsNoTracking().FirstAsync(x => x.Id == id);
        return Ok(new { receipt = new { r.Id, r.Amount, r.Date, r.Ref }, repeated, paid = inv.Paid, remaining = TradeMath.Round(inv.Total - inv.Paid) });
    }

    /// <summary>«PDF رسمي» of a trade invoice (same right as reading it; audited).</summary>
    [HttpGet("invoices/{id:guid}/pdf")]
    public async Task<IActionResult> Pdf(Guid id)
    {
        await AnyAsync(PermissionLevel.View);
        var inv = await db.Set<TradeInvoice>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفاتورة");
        var a = await ModuleAsync(inv.Module, PermissionLevel.View);
        var co = await CompanyProfile.LoadAsync(db);
        var cur = Cur(inv.Currency);
        var d = new OfficialDoc
        {
            Title = TradeInvoiceService.Title(inv.Module), No = inv.No, StatusLabel = inv.Status == TradeInvoiceStatus.Issued ? "صادرة" : inv.Status == TradeInvoiceStatus.Draft ? "مسودة — غير صادرة" : "ملغاة",
            Meta = [("التاريخ", Day(inv.Date)), ("تاريخ الاستحقاق", Day(inv.DueDate)), ("المرجع", inv.SourceNos ?? "—"),
                ("الفترة", inv.PeriodFrom is null ? "—" : $"{Day(inv.PeriodFrom)} — {Day(inv.PeriodTo)}")],
            Parties = [("العميل", inv.CustomerName), ("العملة", inv.Currency)],
            Tables = [new PdfTable { Headers = ["#", "البيان", "الكمية", $"السعر ({cur})", $"المبلغ ({cur})", "الضريبة"], Widths = [-22, 6, 2, 2, 2, 2], Numeric = [false, false, true, true, true, true],
                Rows = inv.Lines.Select(l => new string?[] { l.No.ToString(), l.Description + (l.PassThrough ? " (مصروف نيابة عن العميل)" : ""), Num(l.Qty), Num(l.Rate), Money(l.Net), Money(l.Vat) }).ToList() }],
            Totals = [("الخدمات قبل الضريبة", Money(inv.Net) + " " + cur, false), ($"ضريبة القيمة المضافة {Pct(inv.VatRate)}", Money(inv.Vat) + " " + cur, false),
                ("مصروفات نيابة عن العميل (بلا ضريبة)", Money(inv.PassThrough) + " " + cur, false), ("الإجمالي", Money(inv.Total) + " " + cur, true)],
            Notes = [inv.Status == TradeInvoiceStatus.Draft ? "مسودة: ليست فاتورة صادرة." : null, "المصروفات المدفوعة نيابة عن العميل (الرسوم الجمركية ورسوم الموانئ) تُسترد بقيمتها دون ضريبة.", inv.Note],
            QrPayload = $"{Request.Scheme}://{Request.Host}/trade/invoices/{inv.Id}", QrCaption = "رابط الفاتورة في فيول آب",
        };
        var bytes = Render(d, co);
        audit.Write(a, "tradeinvoice", inv.Id, "تنزيل PDF رسمي", $"{d.Title} {d.No}");
        await db.SaveChangesAsync();
        Response.Headers.CacheControl = "no-store";
        return File(bytes, "application/pdf", $"{d.Title} {d.No}.pdf");
    }

    // ── statements and balances ─────────────────────────────────────────────────────────────────────────────────

    /// <summary>«كشف حساب العميل» of one module (or all billing modules the account reads).</summary>
    [HttpGet("statement")]
    public async Task<IActionResult> Statement([FromQuery] Guid customerId, [FromQuery] string? module, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        if (module != null) await ModuleAsync(module, PermissionLevel.View);
        else { var a = await actor.GetAsync(); if (!Billing.Any(m => a.Can(TradeAccess.SectionOf(m)))) throw new ForbiddenException(); }
        return Ok(await invoices.StatementAsync(customerId, module, from, to));
    }

    /// <summary>«أرصدة العملاء» with aging buckets (by due date).</summary>
    [HttpGet("balances")]
    public async Task<IActionResult> Balances([FromQuery, Required, RegularExpression("^(customs|shipping|yards)$")] string module)
    {
        await ModuleAsync(module, PermissionLevel.View);
        var rows = await invoices.BalancesAsync(module, TradeNames.Today(await CompanySettings.GetAsync(db)));
        return Ok(new { rows, total = new { balance = rows.Sum(r => r.Balance), overdue = rows.Sum(r => r.D1_30 + r.D31_60 + r.D61_90 + r.D90Plus) } });
    }

    /// <summary>The accounting events raised by a module (outbox), newest first: what accounting will post.</summary>
    [HttpGet("events")]
    public async Task<IActionResult> Events([FromQuery, Required, RegularExpression("^(customs|shipping|yards)$")] string module, [FromQuery] string? kind)
    {
        await ModuleAsync(module, PermissionLevel.View);
        var q = db.Set<TradeAccountingEvent>().Where(e => e.Module == module);
        if (kind != null) q = q.Where(e => e.Kind == kind);
        var rows = await q.OrderByDescending(e => e.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(rows.Select(e => new { e.Id, e.Key, e.Kind, e.SourceType, e.SourceId, e.SourceNo, e.Date, e.Party, e.Currency, e.Net, e.Vat, e.Total, e.Lines, e.CreatedAt }));
    }

    // ── attachments ─────────────────────────────────────────────────────────────────────────────────────────────

    private static readonly Dictionary<string, string> OwnerModule = new()
    {
        ["clearance"] = Modules.Customs, ["shipment"] = Modules.Shipping, ["yardmove"] = Modules.Yards, ["yarditem"] = Modules.Yards, ["ticket"] = Modules.Crm, ["opportunity"] = Modules.Crm,
    };

    private async Task EnsureOwnerAsync(string ownerType, Guid ownerId)
    {
        var found = ownerType switch
        {
            "clearance" => await db.Set<ClearanceTxn>().AnyAsync(x => x.Id == ownerId),
            "shipment" => await db.Set<Shipment>().AnyAsync(x => x.Id == ownerId),
            "yardmove" => await db.Set<YardMove>().AnyAsync(x => x.Id == ownerId),
            "yarditem" => await db.Set<YardItem>().AnyAsync(x => x.Id == ownerId),
            "ticket" => await db.Set<CrmTicket>().AnyAsync(x => x.Id == ownerId),
            "opportunity" => await db.Set<CrmOpportunity>().AnyAsync(x => x.Id == ownerId),
            _ => false,
        };
        if (!found) throw new NotFoundException("السجل");
    }

    /// <summary>Attachment of a trade record (B/L copy, gate photo, complaint evidence): image or PDF ≤ 10 MB, type checked from its bytes.</summary>
    [HttpPost("files"), RequestSizeLimit(AttachmentsController.MaxBytes + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = AttachmentsController.MaxBytes + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Upload([FromForm] string ownerType, [FromForm] Guid ownerId, [FromForm] string? kind, [FromForm] IFormFile file)
    {
        var module = OwnerModule.GetValueOrDefault(ownerType ?? "") ?? throw new DomainException("نوع السجل غير معروف.");
        var a = await ModuleAsync(module, PermissionLevel.Edit);
        await EnsureOwnerAsync(ownerType!, ownerId);
        if (file is null || file.Length == 0 || file.Length > AttachmentsController.MaxBytes) throw new DomainException("حجم الملف يجب ألا يتجاوز 10 ميجابايت.");
        await using var ms = new MemoryStream();
        await file.CopyToAsync(ms, HttpContext.RequestAborted);
        var bytes = ms.ToArray();
        if (FileSignatures.Detect(bytes) is not var (contentType, ext))
        {
            await secEvents.RecordAsync("upload.rejected", Severity.Medium, "رُفض ملف مرفوع لأن محتواه ليس صورة أو PDF.", a.CompanyId, a.UserId);
            throw new DomainException("نوع الملف غير مدعوم. المسموح: صور JPEG/PNG/WebP/HEIC أو PDF.");
        }
        var (path, sha) = await store.SaveAsync(bytes, ext, HttpContext.RequestAborted);
        var safeName = new string(Path.GetFileName(file.FileName ?? "").Where(ch => !char.IsControl(ch) && ch is not ('<' or '>' or '"' or '\\' or '/')).Take(100).ToArray());
        var att = new Attachment
        {
            OwnerType = "trade:" + ownerType, OwnerId = ownerId, Kind = TradeNames.Clean(kind, 40) ?? "file", FileName = safeName, ContentType = contentType, Size = bytes.Length, Sha256 = sha,
            StoragePath = path, UploadedAt = DateTimeOffset.UtcNow, FromGallery = true, ByUserId = a.UserId,
        };
        db.Attachments.Add(att);
        audit.Write(a, ownerType!, ownerId, "إرفاق ملف", $"{att.Kind} · {safeName}");
        await db.SaveChangesAsync();
        return Ok(new { att.Id, att.Kind, att.FileName, att.ContentType, att.Size, att.UploadedAt });
    }

    [HttpGet("files/{id:guid}")]
    public async Task<IActionResult> Download(Guid id)
    {
        await AnyAsync(PermissionLevel.View, withCrm: true);
        var att = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && x.OwnerType.StartsWith("trade:")) ?? throw new NotFoundException("الملف");
        var module = OwnerModule.GetValueOrDefault(att.OwnerType[6..]) ?? throw new NotFoundException("الملف");
        await ModuleAsync(module, PermissionLevel.View);
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType, att.ContentType.StartsWith("image/") ? null : $"{att.Id:N}{Path.GetExtension(att.StoragePath)}");
    }

    /// <summary>Files of trade records for a detail view.</summary>
    internal static async Task<List<object>> FilesAsync(FuelUpDb db, string ownerType, IEnumerable<Guid> ownerIds)
    {
        var ids = ownerIds.ToList(); var t = "trade:" + ownerType;
        return (await db.Attachments.Where(x => x.OwnerType == t && ids.Contains(x.OwnerId)).OrderBy(x => x.UploadedAt).ToListAsync())
            .Select(x => (object)new { x.Id, x.OwnerId, x.Kind, x.FileName, x.ContentType, x.Size, x.UploadedAt, url = $"/api/trade/files/{x.Id}" }).ToList();
    }
}
