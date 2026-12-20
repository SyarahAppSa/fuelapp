using System.ComponentModel.DataAnnotations;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static FuelUp.Api.OfficialPdf;

namespace FuelUp.Api.Controllers;

// «المحاسبة والمالية» — customers and suppliers: credit / debit notes and sales returns, receipt / payment / transfer vouchers with allocation,
// party statements from the ledger, AR / AP control reconciliation, credit limits and customer classification, and e-invoicing follow-up.

public record NoteInput(NoteKind Kind, Guid InvoiceId, DateOnly? Date, [Required, StringLength(500, MinimumLength = 3)] string Reason,
    [Range(typeof(decimal), "0", "100000000")] decimal Subtotal, Guid? TripId = null, bool IsReturn = false, [Range(typeof(decimal), "0", "100000000")] decimal? ReturnQty = null, bool Full = false);
public record VoucherInput(VoucherKind Kind, DateOnly? Date, Guid BankAccountId, Guid? ToBankAccountId, PartyKind PartyKind, Guid? PartyId, [StringLength(150)] string? PartyName,
    [Range(typeof(decimal), "0.01", "1000000000")] decimal Amount, List<AllocInput>? Allocations, bool AutoAllocate = false, Guid? ExpenseAccountId = null, Guid? TripId = null, Guid? VehicleId = null,
    Guid? ContractId = null, [StringLength(30)] string? Method = null, [StringLength(80)] string? Ref = null, [StringLength(500)] string? Memo = null, Guid? ClientId = null);
public record AllocateInput([Required, MinLength(1)] List<AllocInput> Allocations, DateOnly? Date);
public record CreditInput(decimal? CreditLimit, bool Block, [StringLength(60)] string? Category, [StringLength(60)] string? Region, int? PaymentDays, [StringLength(300)] string? Note);
public record SendInput([Required, EmailAddress, StringLength(200)] string To, [StringLength(200)] string? Subject);

[ApiController, Route("api/accounting/notes"), Module(Modules.Accounting)]
public class CustomerNotesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine engine) : ControllerBase
{
    public static string Label(NoteKind k, bool ret) => ret ? "مرتجع مبيعات (إشعار دائن)" : k == NoteKind.Credit ? "إشعار دائن" : "إشعار مدين";

    private static object View(CustomerNote n, EInvoiceRecord? e = null, JournalEntry? entry = null) => new
    {
        n.Id, n.No, kind = n.Kind, kindLabel = Label(n.Kind, n.IsReturn), n.IsReturn, n.ReturnQty, n.InvoiceId, n.InvoiceNo, n.CustomerId, n.CustomerName, n.TripId, n.Date, n.Reason, n.TaxCode, n.VatRate,
        n.Subtotal, n.Vat, n.Total, status = n.Status, statusLabel = n.Status == NoteStatus.Issued ? "صادر" : "مسودة", n.CreatedAt, n.IssuedAt,
        einvoice = e is null ? null : new { status = e.Status, statusLabel = EInvoicing.Label(e.Status), e.Uuid, e.SubmissionRef, e.Errors },
        entry = entry is null ? null : new { entry.Id, entry.No },
    };

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? customerId, [FromQuery] Guid? invoiceId, [FromQuery] NoteKind? kind, [FromQuery] NoteStatus? status, [FromQuery] string? q)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.CustomerNotes.AsQueryable();
        if (customerId is { } c) set = set.Where(x => x.CustomerId == c);
        if (invoiceId is { } i) set = set.Where(x => x.InvoiceId == i);
        if (kind is { } k) set = set.Where(x => x.Kind == k);
        if (status is { } s) set = set.Where(x => x.Status == s);
        if (!string.IsNullOrWhiteSpace(q)) set = set.Where(x => x.No.Contains(q) || x.InvoiceNo.Contains(q) || x.CustomerName.Contains(q));
        var rows = await set.OrderByDescending(x => x.Date).ThenByDescending(x => x.No).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        return Ok(rows.Select(n => View(n)));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var n = await db.CustomerNotes.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الإشعار");
        var e = await db.EInvoices.FirstOrDefaultAsync(x => x.SourceType == "note" && x.SourceId == id);
        var entry = await engine.ExistingAsync("note", id, "issue");
        return Ok(View(n, e, entry));
    }

    /// <summary>What can still be credited on an invoice (its total with earlier notes) — the base of a full return.</summary>
    private async Task<(Invoice Inv, decimal Net, decimal NetSubtotal)> BaseAsync(Guid invoiceId, Guid? except = null)
    {
        var inv = await db.Invoices.FirstOrDefaultAsync(x => x.Id == invoiceId) ?? throw new NotFoundException("الفاتورة");
        if (inv.Status != InvoiceStatus.Issued) throw new DomainException("الإشعار يكون على فاتورة صادرة.");
        var notes = await db.CustomerNotes.Where(n => n.InvoiceId == invoiceId && n.Status == NoteStatus.Issued && n.Id != except).ToListAsync();
        var net = inv.Total + notes.Sum(n => n.Kind == NoteKind.Debit ? n.Total : -n.Total);
        var netSub = inv.Subtotal + notes.Sum(n => n.Kind == NoteKind.Debit ? n.Subtotal : -n.Subtotal);
        return (inv, net, netSub);
    }

    private async Task Fill(CustomerNote n, NoteInput i)
    {
        var (inv, _, netSub) = await BaseAsync(i.InvoiceId, n.Id);
        var sub = i.Full && i.Kind == NoteKind.Credit ? netSub : JournalRules.R(i.Subtotal);
        if (sub <= 0) throw new DomainException("أدخل مبلغ الإشعار قبل الضريبة.");
        if (i.Kind == NoteKind.Credit && sub > netSub) throw new DomainException($"الإشعار الدائن ({sub:#,0.00}) أكبر من صافي الفاتورة قبل الضريبة بعد الإشعارات السابقة ({netSub:#,0.00}).");
        if (i.TripId is { } t && !await db.InvoiceLines.AnyAsync(l => l.InvoiceId == inv.Id && l.TripId == t)) throw new DomainException("الرحلة ليست من رحلات الفاتورة.");
        (n.Kind, n.InvoiceId, n.InvoiceNo, n.CustomerId, n.CustomerName, n.TripId, n.Date, n.Reason) = (i.Kind, inv.Id, inv.No, inv.CustomerId, inv.CustomerName, i.TripId, i.Date ?? ContractsController.Today(), i.Reason.Trim());
        (n.IsReturn, n.ReturnQty) = (i.Kind == NoteKind.Credit && i.IsReturn, i.IsReturn ? i.ReturnQty : null);
        n.VatRate = inv.VatRate; n.TaxCode = inv.VatRate > 0 ? "S15" : "Z0";
        n.Subtotal = sub; n.Vat = InvoiceMath.Round(sub * inv.VatRate); n.Total = n.Subtotal + n.Vat;
        if (i.Full && i.Kind == NoteKind.Credit) { var (_, net, _) = await BaseAsync(i.InvoiceId, n.Id); n.Total = net; n.Vat = net - sub; }
    }

    /// <summary>A credit note (also a full / partial sales return) or a debit note on an issued invoice, as a draft (Accounting: Edit).</summary>
    [HttpPost]
    public async Task<IActionResult> Add(NoteInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        await engine.Books.RequireAsync();
        var n = new CustomerNote { No = await DocNumbers.NextAsync(db, i.Kind == NoteKind.Credit ? "CN" : "DN"), CreatedBy = a.UserId };
        await Fill(n, i);
        db.CustomerNotes.Add(n);
        audit.Write(a, "invoice", n.InvoiceId, $"إنشاء {Label(n.Kind, n.IsReturn)}", $"{n.No} · {n.Total:#,0.00} · {n.Reason}");
        await db.SaveChangesAsync();
        return Ok(View(n));
    }

    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Edit(Guid id, NoteInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var n = await db.CustomerNotes.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الإشعار");
        if (n.Status != NoteStatus.Draft) throw new DomainException("الإشعار الصادر لا يتغير؛ أصدر إشعارًا معاكسًا.");
        if (i.Kind != n.Kind) throw new DomainException("لا يتغير نوع الإشعار.");
        await Fill(n, i);
        await db.SaveChangesAsync();
        return Ok(View(n));
    }

    /// <summary>Issues the note (AcctApprove: Edit; not by its author when duties are separated): posted (Dr returns + VAT / Cr AR, or the reverse), queued for e-invoicing.</summary>
    [HttpPost("{id:guid}/issue")]
    public async Task<IActionResult> Issue(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctApprove, PermissionLevel.Edit);
        var s = await engine.Books.RequireAsync();
        var n = await db.CustomerNotes.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الإشعار");
        if (n.Status != NoteStatus.Draft) throw new DomainException("الإشعار صادر من قبل.");
        if (s.SeparateDuties && n.CreatedBy == a.UserId) throw new DomainException("فصل المهام: لا يعتمد منشئ الإشعار إشعاره.");
        var (_, net, _) = await BaseAsync(n.InvoiceId, n.Id);
        if (n.Kind == NoteKind.Credit && n.Total > net) throw new DomainException("الإشعار الدائن أكبر من صافي الفاتورة.");
        (n.Status, n.IssuedAt, n.IssuedBy) = (NoteStatus.Issued, DateTimeOffset.UtcNow, a.UserId);
        var e = await engine.PostAsync(a, await engine.NoteAsync(n), true);
        EInvoicing.Queue(db, "note", n.Id, n.No, n.Kind == NoteKind.Credit ? "Credit" : "Debit");
        audit.Write(a, "invoice", n.InvoiceId, $"إصدار {Label(n.Kind, n.IsReturn)}", $"{n.No} · {n.Total:#,0.00}" + (e is null ? "" : $" · القيد {e.No}"));
        await db.SaveChangesAsync();
        return Ok(View(n, null, e));
    }

    [HttpGet("{id:guid}/pdf")]
    public async Task<IActionResult> Pdf(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var n = await db.CustomerNotes.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الإشعار");
        var co = await CompanyProfile.LoadAsync(db);
        var d = new OfficialDoc
        {
            Title = Label(n.Kind, n.IsReturn), No = n.No, StatusLabel = n.Status == NoteStatus.Issued ? "صادر" : "مسودة",
            Meta = [("التاريخ", Day(n.Date)), ("الفاتورة الأصلية", n.InvoiceNo), ("صدر", Ksa.Text(n.IssuedAt))],
            Parties = [("العميل", n.CustomerName), ("العملة", co.Currency)],
            Tables = [new PdfTable { Headers = ["البيان", "الكمية المرتجعة", $"المبلغ ({Cur(co.Currency)})"], Widths = [6, 2, 2], Numeric = [false, true, true],
                Rows = [[n.Reason, n.ReturnQty is { } q ? Num(q) : "—", Money(n.Subtotal)]] }],
            Totals = [("المبلغ قبل الضريبة", Money(n.Subtotal), false), ($"ضريبة القيمة المضافة {Pct(n.VatRate)}", Money(n.Vat), false), ("الإجمالي", Money(n.Total), true)],
        };
        audit.Write(a, "invoice", n.InvoiceId, "تنزيل PDF رسمي", $"{d.Title} {n.No}");
        await db.SaveChangesAsync();
        return File(Render(d, co), "application/pdf", $"{d.Title} {n.No}.pdf");
    }
}

[ApiController, Route("api/accounting/vouchers"), Module(Modules.Accounting)]
public class VouchersController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine engine) : ControllerBase
{
    private VoucherService Svc => new(db, audit, engine);

    private async Task<Dictionary<Guid, string>> BanksAsync() => await db.BankAccounts.ToDictionaryAsync(b => b.Id, b => b.Name);

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] VoucherKind? kind, [FromQuery] VoucherStatus? status, [FromQuery] Guid? bankAccountId, [FromQuery] PartyKind? partyKind, [FromQuery] Guid? partyId,
        [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? q)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.Vouchers.Include(v => v.Allocations).AsQueryable();
        if (kind is { } k) set = set.Where(v => v.Kind == k);
        if (status is { } s) set = set.Where(v => v.Status == s);
        if (bankAccountId is { } b) set = set.Where(v => v.BankAccountId == b || v.ToBankAccountId == b);
        if (partyKind is { } pk) set = set.Where(v => v.PartyKind == pk);
        if (partyId is { } pid) set = set.Where(v => v.PartyId == pid);
        if (from is { } f) set = set.Where(v => v.Date >= f);
        if (to is { } t) set = set.Where(v => v.Date <= t);
        if (!string.IsNullOrWhiteSpace(q)) set = set.Where(v => v.No.Contains(q) || v.PartyName.Contains(q) || (v.Ref != null && v.Ref.Contains(q)));
        var rows = await set.OrderByDescending(v => v.Date).ThenByDescending(v => v.No).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var banks = await BanksAsync();
        return Ok(rows.Select(v => VoucherService.View(v, banks)));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var v = await db.Vouchers.Include(x => x.Allocations).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("السند");
        var users = await Acct.NamesAsync(db, [v.CreatedBy, v.ApprovedBy, v.PostedBy]);
        var entries = await db.JournalEntries.Where(e => (e.SourceType == "voucher" && e.SourceId == id) || (e.SourceType == "allocation" && e.SourceNo == v.No)).Select(e => new { e.Id, e.No, e.Date, e.TotalDebit }).ToListAsync();
        var open = v.Status == VoucherStatus.Posted && v.Kind != VoucherKind.Transfer && v.ExpenseAccountId == null && v.Amount > v.Allocations.Sum(x => x.Amount)
            ? await Svc.Sub.OpenDocsAsync(v.PartyKind, v.PartyId, v.PartyName) : [];
        return Ok(new { voucher = VoucherService.View(v, await BanksAsync(), users), entries, openDocs = open });
    }

    /// <summary>Open documents of a party (to allocate a voucher / cheque), with the auto-allocation by due date of an amount.</summary>
    [HttpGet("open-docs")]
    public async Task<IActionResult> OpenDocs([FromQuery] PartyKind partyKind, [FromQuery] Guid? partyId, [FromQuery] string? partyName, [FromQuery] decimal? amount)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var docs = await Svc.Sub.OpenDocsAsync(partyKind, partyId, partyName);
        var advances = await db.Vouchers.Include(v => v.Allocations).Where(v => v.Status == VoucherStatus.Posted && v.PartyKind == partyKind && v.ExpenseAccountId == null && v.Kind != VoucherKind.Transfer
            && (partyId == null ? v.PartyName == partyName : v.PartyId == partyId)).ToListAsync();
        return Ok(new
        {
            docs, total = docs.Sum(d => d.Outstanding), suggestion = amount is { } am ? Subledger.AutoAllocate(docs, am) : null,
            advances = advances.Where(v => v.Amount > v.Allocations.Sum(x => x.Amount)).Select(v => new { v.Id, v.No, v.Date, free = v.Amount - v.Allocations.Sum(x => x.Amount) }),
        });
    }

    private async Task<Voucher> BuildAsync(Actor a, VoucherInput i)
    {
        await engine.Books.RequireAsync();
        var bank = await db.BankAccounts.FirstOrDefaultAsync(b => b.Id == i.BankAccountId && b.IsActive) ?? throw new NotFoundException("الحساب البنكي أو الصندوق");
        var v = new Voucher
        {
            Kind = i.Kind, Date = i.Date ?? ContractsController.Today(), BankAccountId = bank.Id, Amount = JournalRules.R(i.Amount), Method = i.Method?.Trim(), Ref = i.Ref?.Trim(), Memo = i.Memo?.Trim(),
            ClientId = i.ClientId, CreatedBy = a.UserId, TripId = i.TripId, VehicleId = i.VehicleId, ContractId = i.ContractId,
        };
        if (i.Kind == VoucherKind.Transfer)
        {
            var to = await db.BankAccounts.FirstOrDefaultAsync(b => b.Id == i.ToBankAccountId && b.IsActive) ?? throw new DomainException("اختر الحساب المحوَّل إليه.");
            if (to.Id == bank.Id) throw new DomainException("التحويل بين حسابين مختلفين.");
            (v.ToBankAccountId, v.PartyKind, v.PartyName) = (to.Id, PartyKind.Other, $"{bank.Name} ← {to.Name}");
            return v;
        }
        v.PartyKind = i.PartyKind; v.PartyId = i.PartyKind is PartyKind.Supplier or PartyKind.Other ? null : i.PartyId;
        v.PartyName = await Svc.Sub.PartyNameAsync(i.PartyKind, v.PartyId, i.PartyName);
        if (i.ExpenseAccountId is { } ea)
        {
            var acc = await db.Accounts.FirstOrDefaultAsync(x => x.Id == ea) ?? throw new NotFoundException("الحساب المقابل");
            if (!acc.IsPostable || !acc.IsActive) throw new DomainException("الحساب المقابل ليس حسابًا فرعيًا نشطًا.");
            if (acc.Control == "bank") throw new DomainException("للتحويل بين البنوك والصناديق استخدم سند التحويل.");
            v.ExpenseAccountId = ea;
        }
        var allocs = i.Allocations ?? [];
        if (i.AutoAllocate && allocs.Count == 0) allocs = Subledger.AutoAllocate(await Svc.Sub.OpenDocsAsync(v.PartyKind, v.PartyId, v.PartyName), v.Amount);
        if (allocs.Count > 0)
        {
            if (v.ExpenseAccountId != null) throw new DomainException("السند إما على حساب مقابل أو مخصص لمستندات، لا الاثنين.");
            var wrong = i.Kind == VoucherKind.Receipt ? allocs.Any(x => x.DocType != "invoice") : allocs.Any(x => x.DocType == "invoice");
            if (wrong) throw new DomainException(i.Kind == VoucherKind.Receipt ? "سند القبض يُخصَّص لفواتير العملاء." : "سند الصرف يُخصَّص لفواتير الناقلين والموردين وردود السائقين.");
            foreach (var (al, doc) in await Svc.Sub.CheckAsync(v.PartyKind, v.PartyId, v.PartyName, v.Amount, allocs))
                v.Allocations.Add(new VoucherAllocation { VoucherId = v.Id, DocType = al.DocType, DocId = al.DocId, DocNo = doc.DocNo, Amount = al.Amount, Date = v.Date, CreatedBy = a.UserId });
        }
        if (i.Kind == VoucherKind.Receipt && v.PartyKind != PartyKind.Customer && v.ExpenseAccountId == null) throw new DomainException("القبض من غير العملاء يحتاج الحساب المقابل.");
        if (i.Kind == VoucherKind.Payment && v.PartyKind == PartyKind.Other && v.ExpenseAccountId == null && v.Allocations.Count == 0) throw new DomainException("حدّد حساب المصروف أو خصص السند لمستندات.");
        return v;
    }

    private async Task<IActionResult?> RetryAsync(Guid? clientId, decimal amount)
    {
        if (clientId is not { } cid) return null;
        var same = await db.Vouchers.Include(x => x.Allocations).FirstOrDefaultAsync(x => x.ClientId == cid);
        if (same is null) return null;
        if (same.Amount != JournalRules.R(amount)) throw new DomainException("رقم العملية مستخدم لسند آخر.");
        return Ok(VoucherService.View(same, await BanksAsync()));   // already recorded: the retry changes nothing
    }

    private async Task<IActionResult> SaveAsync(Voucher v)
    {
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (v.ClientId is { } cid && e.InnerException is Npgsql.PostgresException { SqlState: "23505" })
        {
            db.ChangeTracker.Clear();   // the same voucher sent twice at once: the other request recorded it
            var same = await db.Vouchers.Include(x => x.Allocations).AsNoTracking().FirstAsync(x => x.ClientId == cid);
            return Ok(VoucherService.View(same, await BanksAsync()));
        }
        return Ok(VoucherService.View(v, await BanksAsync()));
    }

    /// <summary>«سند قبض» (AcctPay: Edit): money in from a customer, allocated to invoices (by hand or by due date) — the rest is an advance — or from another account.
    /// Posted at once. A retry with the same ClientId returns the first voucher.</summary>
    [HttpPost("receipts")]
    public async Task<IActionResult> Receipt(VoucherInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPay, PermissionLevel.Edit);
        if (await RetryAsync(i.ClientId, i.Amount) is { } done) return done;
        var v = await BuildAsync(a, i with { Kind = VoucherKind.Receipt });
        v.No = await DocNumbers.NextAsync(db, "RV");
        db.Vouchers.Add(v);
        await Svc.PostAsync(a, v);
        return await SaveAsync(v);
    }

    /// <summary>«سند صرف»: a draft (Accounting: Edit or AcctPay: Edit) → approved (AcctApprove: Edit) → paid and posted (AcctPay: Edit).</summary>
    [HttpPost("payments")]
    public async Task<IActionResult> Payment(VoucherInput i)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.Accounting, PermissionLevel.Edit) && !a.Can(Section.AcctPay, PermissionLevel.Edit)) throw new ForbiddenException();
        if (await RetryAsync(i.ClientId, i.Amount) is { } done) return done;
        var v = await BuildAsync(a, i with { Kind = VoucherKind.Payment });
        v.No = await DocNumbers.NextAsync(db, "PV");
        db.Vouchers.Add(v);
        audit.Write(a, "voucher", v.Id, "إنشاء سند صرف", $"{v.No} · {v.Amount:#,0.00} · {v.PartyName}");
        return await SaveAsync(v);
    }

    /// <summary>«سند تحويل» between banks / cash boxes / card accounts (AcctPay: Edit), posted at once.</summary>
    [HttpPost("transfers")]
    public async Task<IActionResult> Transfer(VoucherInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPay, PermissionLevel.Edit);
        if (await RetryAsync(i.ClientId, i.Amount) is { } done) return done;
        var v = await BuildAsync(a, i with { Kind = VoucherKind.Transfer, Allocations = null });
        v.No = await DocNumbers.NextAsync(db, "TV");
        db.Vouchers.Add(v);
        await Svc.PostAsync(a, v);
        return await SaveAsync(v);
    }

    [HttpPost("{id:guid}/approve")]
    public async Task<IActionResult> Approve(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctApprove, PermissionLevel.Edit);
        var s = await engine.Books.RequireAsync();
        var v = await db.Vouchers.Include(x => x.Allocations).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("السند");
        if (v.Status != VoucherStatus.Draft) throw new DomainException("يُعتمد السند المسودة فقط.");
        if (s.SeparateDuties && v.CreatedBy == a.UserId) throw new DomainException("فصل المهام: لا يعتمد منشئ السند سنده.");
        (v.Status, v.ApprovedAt, v.ApprovedBy) = (VoucherStatus.Approved, DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "voucher", v.Id, "اعتماد سند الصرف", $"{v.No} · {v.Amount:#,0.00} · {v.PartyName}");
        await db.SaveChangesAsync();
        return Ok(VoucherService.View(v, await BanksAsync()));
    }

    /// <summary>Pays an approved payment voucher: the allocations are applied to the bills / allowances (checked again) and the voucher posted.</summary>
    [HttpPost("{id:guid}/pay")]
    public async Task<IActionResult> Pay(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPay, PermissionLevel.Edit);
        var v = await db.Vouchers.Include(x => x.Allocations).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("السند");
        if (v.Status == VoucherStatus.Posted) return Ok(VoucherService.View(v, await BanksAsync()));   // paid already: a retry changes nothing
        if (v.Status != VoucherStatus.Approved) throw new DomainException("اعتمد سند الصرف قبل صرفه.");
        await Svc.PostAsync(a, v);
        await db.SaveChangesAsync();
        return Ok(VoucherService.View(v, await BanksAsync()));
    }

    [HttpPost("{id:guid}/cancel")]
    public async Task<IActionResult> Cancel(Guid id, MoveInput i)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.AcctApprove, PermissionLevel.Edit) && !a.Can(Section.AcctPay, PermissionLevel.Edit)) throw new ForbiddenException();
        var v = await db.Vouchers.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("السند");
        if (v.Status is VoucherStatus.Posted or VoucherStatus.Cancelled) throw new DomainException("السند المرحّل لا يُلغى؛ صحّحه بقيد عكسي أو سند معاكس.");
        if (string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب الإلغاء.");
        v.Status = VoucherStatus.Cancelled;
        audit.Write(a, "voucher", v.Id, "إلغاء السند", $"{v.No} — {i.Note.Trim()}");
        await db.SaveChangesAsync();
        return Ok(new { v.Id, status = v.Status });
    }

    /// <summary>Allocates the unallocated part of a posted voucher (a customer advance, a supplier / driver advance) to open documents (AcctPay: Edit).</summary>
    [HttpPost("{id:guid}/allocate")]
    public async Task<IActionResult> Allocate(Guid id, AllocateInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPay, PermissionLevel.Edit);
        var v = await db.Vouchers.Include(x => x.Allocations).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("السند");
        var entries = await Svc.AllocateLaterAsync(a, v, i.Allocations, i.Date ?? ContractsController.Today());
        await db.SaveChangesAsync();
        return Ok(new { voucher = VoucherService.View(v, await BanksAsync()), entries = entries.Select(e => new { e.Id, e.No }) });
    }

    /// <summary>The printable voucher (company header, amount in words, signatures) as PDF.</summary>
    [HttpGet("{id:guid}/pdf")]
    public async Task<IActionResult> Pdf(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var v = await db.Vouchers.Include(x => x.Allocations).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("السند");
        var co = await CompanyProfile.LoadAsync(db);
        var banks = await BanksAsync();
        var users = await Acct.NamesAsync(db, [v.CreatedBy, v.ApprovedBy, v.PostedBy]);
        var d = new OfficialDoc
        {
            Title = VoucherService.Label(v.Kind), No = v.No, StatusLabel = VoucherService.Label(v.Status),
            Meta = [("التاريخ", Day(v.Date)), ("طريقة الدفع", v.Method ?? "—"), ("المرجع", v.Ref ?? "—"), (v.Kind == VoucherKind.Receipt ? "أودع في" : "من", banks.GetValueOrDefault(v.BankAccountId) ?? "—")],
            Parties = [(v.Kind == VoucherKind.Receipt ? "استلمنا من" : v.Kind == VoucherKind.Payment ? "صرفنا إلى" : "التحويل", v.PartyName),
                ("مبلغ وقدره", AmountWords.Sar(v.Amount)), ("وذلك عن", v.Memo ?? (v.Allocations.Count > 0 ? string.Join("، ", v.Allocations.Select(x => x.DocNo)) : "—"))],
            Tables = v.Allocations.Count == 0 ? [] : [new PdfTable { Title = "التخصيص", Headers = ["المستند", "التاريخ", $"المبلغ ({Cur(co.Currency)})"], Widths = [4, 2, 2], Numeric = [false, false, true],
                Rows = v.Allocations.Select(x => new string?[] { x.DocNo, Day(x.Date), Money(x.Amount) }).ToList() }],
            Totals = [("المبلغ", Money(v.Amount) + " " + Cur(co.Currency), true)],
            Notes = [$"أعدّه: {users.GetValueOrDefault(v.CreatedBy)}" + (v.ApprovedBy is { } ab ? $" · اعتمده: {users.GetValueOrDefault(ab)}" : "") + (v.PostedBy is { } pb ? $" · رحّله: {users.GetValueOrDefault(pb)}" : ""),
                "توقيع المستلم: ____________________          توقيع أمين الصندوق: ____________________"],
        };
        audit.Write(a, "voucher", v.Id, "طباعة السند", $"{d.Title} {v.No}");
        await db.SaveChangesAsync();
        return File(Render(d, co), "application/pdf", $"{d.Title} {v.No}.pdf");
    }
}

[ApiController, Route("api/accounting/parties"), Module(Modules.Accounting)]
public class PartiesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, IStatementMailer mailer) : ControllerBase
{
    private static readonly string[] Controls = ["ar", "ap", "driver", "advances"];

    /// <summary>Lines of the party on the control accounts (AR / AP / driver dues / advances / retention / custody).</summary>
    private async Task<IQueryable<Acct.PL>> PartyLinesAsync(PartyKind kind, Guid? id, string? name)
    {
        var ctl = await db.Accounts.Where(x => x.Control != null && Controls.Contains(x.Control)).Select(x => x.Id).ToListAsync();
        var q = Acct.Posted(db).Where(l => ctl.Contains(l.AccountId));
        return kind switch
        {
            PartyKind.Customer => q.Where(l => l.CustomerId == id),
            PartyKind.Carrier => q.Where(l => l.CarrierId == id),
            PartyKind.Driver => q.Where(l => l.DriverId == id),
            _ => q.Where(l => l.PartyName == name && l.CustomerId == null && l.CarrierId == null && l.DriverId == null),
        };
    }

    /// <summary>«أرصدة العملاء / الناقلين / الموردين / السائقين»: each party's ledger balance (positive = owed to us for customers, owed by us for the others),
    /// with the sub-ledger outstanding and the credit limit.</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] PartyKind kind, [FromQuery] DateOnly? at)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var d = at ?? ContractsController.Today();
        var ctl = await db.Accounts.Where(x => x.Control != null && Controls.Contains(x.Control)).Select(x => x.Id).ToListAsync();
        var q = Acct.Posted(db).Where(l => ctl.Contains(l.AccountId) && l.Date <= d);
        var sign = kind == PartyKind.Customer ? 1 : -1;
        List<(Guid? Id, string? Name, decimal Bal)> bal = kind switch
        {
            PartyKind.Customer => (await q.Where(l => l.CustomerId != null).GroupBy(l => l.CustomerId).Select(g => new { g.Key, b = g.Sum(x => x.Debit - x.Credit) }).ToListAsync()).Select(x => (x.Key, (string?)null, x.b)).ToList(),
            PartyKind.Carrier => (await q.Where(l => l.CarrierId != null).GroupBy(l => l.CarrierId).Select(g => new { g.Key, b = g.Sum(x => x.Debit - x.Credit) }).ToListAsync()).Select(x => (x.Key, (string?)null, x.b)).ToList(),
            PartyKind.Driver => (await q.Where(l => l.DriverId != null).GroupBy(l => l.DriverId).Select(g => new { g.Key, b = g.Sum(x => x.Debit - x.Credit) }).ToListAsync()).Select(x => (x.Key, (string?)null, x.b)).ToList(),
            _ => (await q.Where(l => l.PartyName != null && l.CustomerId == null && l.CarrierId == null && l.DriverId == null).GroupBy(l => l.PartyName).Select(g => new { g.Key, b = g.Sum(x => x.Debit - x.Credit) }).ToListAsync())
                .Select(x => ((Guid?)null, x.Key, x.b)).ToList(),
        };
        var names = kind switch
        {
            PartyKind.Customer => await db.Customers.ToDictionaryAsync(x => x.Id, x => x.Name),
            PartyKind.Carrier => await db.Carriers.ToDictionaryAsync(x => x.Id, x => x.Name),
            PartyKind.Driver => await db.Drivers.ToDictionaryAsync(x => x.Id, x => x.Name),
            _ => [],
        };
        var credit = kind == PartyKind.Customer ? await db.CustomerCredits.ToDictionaryAsync(x => x.CustomerId) : [];
        var sub = new Dictionary<Guid, decimal>();
        if (kind == PartyKind.Customer)
            foreach (var r in await InvoiceBook.RowsAsync(db, db.Invoices.Where(i => i.Status == InvoiceStatus.Issued), 50000)) sub[r.Inv.CustomerId] = sub.GetValueOrDefault(r.Inv.CustomerId) + r.Outstanding;
        var rows = bal.Select(x => new
        {
            id = x.Id, name = x.Id is { } i ? names.GetValueOrDefault(i) ?? "—" : x.Name, balance = sign * x.Bal,
            subledger = x.Id is { } s && kind == PartyKind.Customer ? sub.GetValueOrDefault(s) : (decimal?)null,
            creditLimit = x.Id is { } c && credit.TryGetValue(c, out var cr) ? cr.CreditLimit : null, block = x.Id is { } c2 && credit.TryGetValue(c2, out var cr2) && cr2.Block,
            category = x.Id is { } c3 && credit.TryGetValue(c3, out var cr3) ? cr3.Category : null, region = x.Id is { } c4 && credit.TryGetValue(c4, out var cr4) ? cr4.Region : null,
        }).Select(x => new { x.id, x.name, x.balance, x.subledger, x.creditLimit, x.block, x.category, x.region, overLimit = x.creditLimit is { } l && x.balance > l })
            .Where(x => x.balance != 0 || (x.subledger ?? 0) != 0).OrderByDescending(x => x.balance).ToList();
        return Ok(new { kind, at = d, rows, total = rows.Sum(r => r.balance) });
    }

    /// <summary>«كشف حساب»: the party's movements on the control accounts with the running balance (from the ledger), its open documents with ages and the aging buckets.</summary>
    [HttpGet("statement")]
    public async Task<IActionResult> Statement([FromQuery] PartyKind kind, [FromQuery] Guid? id, [FromQuery] string? name, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        if (format is "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        var res = await BuildStatementAsync(kind, id, name, from, to);
        if (format == "xlsx") return Acct.Xlsx(this, StatementBook(res), $"statement-{res.Party}");
        if (format == "pdf") return File(Render(await StatementPdfAsync(res), await CompanyProfile.LoadAsync(db)), "application/pdf", $"كشف حساب {res.Party}.pdf");
        return Ok(res);
    }

    public record StatementRow(DateOnly Date, Guid EntryId, string EntryNo, string Memo, string? DocNo, string? Link, string Account, decimal Debit, decimal Credit, decimal Balance);
    public record StatementData(string Kind, string Party, DateOnly From, DateOnly To, decimal Opening, decimal Debit, decimal Credit, decimal Closing, List<StatementRow> Rows, List<OpenDoc> OpenDocs,
        decimal[] Buckets, object? CreditInfo);

    private async Task<StatementData> BuildStatementAsync(PartyKind kind, Guid? id, string? name, DateOnly? from, DateOnly? to)
    {
        var (f, t) = Acct.Range(from ?? ContractsController.Today().AddMonths(-3), to);
        var party = await new Subledger(db).PartyNameAsync(kind, id, name);
        var q = await PartyLinesAsync(kind, id, party);
        var sign = kind == PartyKind.Customer ? 1 : -1;   // customers: what they owe us; others: what we owe them
        var open = await q.Where(l => l.Date < f).SumAsync(l => (decimal?)(l.Debit - l.Credit)) ?? 0;
        var lines = await q.Where(l => l.Date >= f && l.Date <= t).OrderBy(l => l.Date).ThenBy(l => l.No).ToListAsync();
        var accounts = await db.Accounts.ToDictionaryAsync(x => x.Id, x => x.Name);
        var run = sign * open;
        var rows = lines.Select(l =>
        {
            run += sign * (l.Debit - l.Credit);
            return new StatementRow(l.Date, l.EntryId, l.No, l.LineMemo ?? l.Memo, l.DocNo ?? l.SourceNo, Acct.Link(l.DocType ?? l.SourceType, l.DocId ?? l.SourceId, l.TripId), accounts.GetValueOrDefault(l.AccountId) ?? "",
                l.Debit, l.Credit, run);
        }).ToList();
        var docs = await new Subledger(db).OpenDocsAsync(kind, id, party);
        var today = ContractsController.Today();
        var buckets = Enumerable.Range(0, 5).Select(i => docs.Where(d => Aging.Bucket(d.Due, today) == i).Sum(d => d.Outstanding)).ToArray();
        object? credit = kind == PartyKind.Customer && id is { } cid ? await CreditCheck.OfAsync(db, cid) : null;
        return new StatementData(Subledger.KindLabel(kind), party, f, t, sign * open, rows.Sum(r => r.Debit), rows.Sum(r => r.Credit), run, rows, docs, buckets, credit);
    }

    private static XLWorkbook StatementBook(StatementData s)
    {
        var wb = new XLWorkbook(); var ws = wb.AddWorksheet("كشف الحساب"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["التاريخ", "رقم القيد", "البيان", "المستند", "الحساب", "مدين", "دائن", "الرصيد"]);
        var r = 2;
        InvoiceBook.Put(ws, r++, [s.From.ToString("yyyy-MM-dd"), "", "رصيد أول المدة", "", "", null, null, s.Opening]);
        foreach (var x in s.Rows) InvoiceBook.Put(ws, r++, [x.Date.ToString("yyyy-MM-dd"), x.EntryNo, x.Memo, x.DocNo, x.Account, x.Debit, x.Credit, x.Balance]);
        InvoiceBook.Put(ws, r, ["", "", "الإجمالي / الرصيد الختامي", "", "", s.Debit, s.Credit, s.Closing]);
        InvoiceBook.Finish(ws);
        var od = wb.AddWorksheet("المستندات المفتوحة"); od.RightToLeft = true;
        InvoiceBook.Head(od, ["المستند", "التاريخ", "الاستحقاق", "الإجمالي", "المسدد", "المتبقي", "أيام التأخير"]);
        r = 2; foreach (var d in s.OpenDocs) InvoiceBook.Put(od, r++, [d.DocNo, d.Date.ToString("yyyy-MM-dd"), d.Due.ToString("yyyy-MM-dd"), d.Total, d.Paid, d.Outstanding, d.DaysOverdue]);
        InvoiceBook.Finish(od);
        ReportGlossary.AddNotesSheet(wb, $"كشف حساب {s.Kind} — {s.Party}", [("الرصيد", "من دفتر الأستاذ: حسابات المراقبة (الذمم والمستحقات والدفعات المقدمة) لهذا الطرف.")], s.Rows.Count, [], $"{s.From:yyyy-MM-dd} → {s.To:yyyy-MM-dd}");
        return wb;
    }

    private async Task<OfficialDoc> StatementPdfAsync(StatementData s)
    {
        var co = await CompanyProfile.LoadAsync(db);
        return new OfficialDoc
        {
            Title = "كشف حساب", No = s.Party, Meta = [("من", Day(s.From)), ("إلى", Day(s.To)), ("نوع الطرف", s.Kind)], Parties = [("الطرف", s.Party), ("العملة", co.Currency)],
            Tables = [new PdfTable { Headers = ["التاريخ", "القيد", "البيان", "المستند", "مدين", "دائن", "الرصيد"], Widths = [2, 2.2f, 5, 2.2f, 2, 2, 2.2f], Numeric = [false, false, false, false, true, true, true], FontSize = 8,
                Rows = new List<string?[]> { new[] { Day(s.From), "", "رصيد أول المدة", "", "", "", Money(s.Opening) } }
                    .Concat(s.Rows.Select(x => new string?[] { Day(x.Date), x.EntryNo, x.Memo, x.DocNo, Money(x.Debit), Money(x.Credit), Money(x.Balance) })).ToList(),
                Footer = ["", "", "الإجمالي", "", Money(s.Debit), Money(s.Credit), Money(s.Closing)] }],
            Totals = [("الرصيد الختامي", Money(s.Closing) + " " + Cur(co.Currency), true)],
        };
    }

    /// <summary>Sends the statement (PDF + Excel) by e-mail through <see cref="IStatementMailer"/> — no provider is connected yet, so it answers 400 with that reason.</summary>
    [HttpPost("statement/send")]
    public async Task<IActionResult> Send([FromQuery] PartyKind kind, [FromQuery] Guid? id, [FromQuery] string? name, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, SendInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        if (!mailer.Enabled) throw new DomainException("لا يوجد مزود بريد مربوط بفيول آب بعد؛ نزّل كشف الحساب (PDF أو Excel) وأرسله يدويًا.");
        var s = await BuildStatementAsync(kind, id, name, from, to);
        using var wb = StatementBook(s); using var ms = new MemoryStream(); wb.SaveAs(ms);
        var pdf = Render(await StatementPdfAsync(s), await CompanyProfile.LoadAsync(db));
        await mailer.SendAsync(i.To, i.Subject ?? $"كشف حساب {s.Party}", $"مرفق كشف الحساب من {s.From:yyyy-MM-dd} إلى {s.To:yyyy-MM-dd}. الرصيد الختامي {s.Closing:#,0.00}.",
            [($"statement.pdf", pdf, "application/pdf"), ("statement.xlsx", ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")]);
        audit.Write(a, "accounting", Guid.Empty, "إرسال كشف حساب", $"{s.Party} → {i.To}");
        await db.SaveChangesAsync();
        return Ok(new { sent = true });
    }

    /// <summary>«مطابقة حسابات المراقبة»: AR control (ledger) vs open invoices (sub-ledger) per customer, AP vs open bills — differences listed with their likely cause.</summary>
    [HttpGet("reconcile")]
    public async Task<IActionResult> Reconcile()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var books = new AcctBooks(db);
        var ar = await books.MapAsync("ar"); var apc = await books.MapAsync("ap_carriers"); var aps = await books.MapAsync("ap_suppliers");
        var gl = await Acct.Posted(db).Where(l => l.AccountId == ar).GroupBy(l => l.CustomerId).Select(g => new { g.Key, b = g.Sum(x => x.Debit - x.Credit) }).ToDictionaryAsync(x => x.Key ?? Guid.Empty, x => x.b);
        var sub = new Dictionary<Guid, decimal>();
        foreach (var r in await InvoiceBook.RowsAsync(db, db.Invoices.Where(i => i.Status == InvoiceStatus.Issued), 50000)) sub[r.Inv.CustomerId] = sub.GetValueOrDefault(r.Inv.CustomerId) + r.Outstanding;
        var names = await db.Customers.ToDictionaryAsync(x => x.Id, x => x.Name);
        var customers = gl.Keys.Union(sub.Keys).Select(id => new { id, name = names.GetValueOrDefault(id) ?? "—", ledger = gl.GetValueOrDefault(id), subledger = sub.GetValueOrDefault(id) })
            .Select(x => new { x.id, x.name, x.ledger, x.subledger, difference = x.ledger - x.subledger }).Where(x => x.ledger != 0 || x.subledger != 0).OrderByDescending(x => Math.Abs(x.difference)).ToList();
        var apGl = await Acct.Posted(db).Where(l => l.AccountId == apc || l.AccountId == aps).SumAsync(l => (decimal?)(l.Credit - l.Debit)) ?? 0;
        var apSub = await db.CarrierBills.Where(b => b.Status == BillStatus.Approved).SumAsync(b => (decimal?)(b.Total - b.Paid)) ?? 0;
        return Ok(new
        {
            ar = new { ledger = customers.Sum(c => c.ledger), subledger = customers.Sum(c => c.subledger), difference = customers.Sum(c => c.difference), customers },
            ap = new { ledger = apGl, subledger = apSub, difference = apGl - apSub },
            note = "الفروقات المعتادة: مستندات قبل «بداية الترحيل» تغطيها الأرصدة الافتتاحية، أو تحصيل/سداد مسجّل قبل التهيئة، أو قيود يدوية على حساب المراقبة.",
        });
    }
}

[ApiController, Route("api/accounting/credit"), Module(Modules.Accounting)]
public class CustomerCreditController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    /// <summary>«حدود الائتمان والتصنيف»: every customer with its limit, block, category, region and current exposure.</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? category, [FromQuery] string? region, [FromQuery] bool over = false)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var credit = await db.CustomerCredits.ToDictionaryAsync(x => x.CustomerId);
        var expo = new Dictionary<Guid, decimal>();
        foreach (var r in await InvoiceBook.RowsAsync(db, db.Invoices.Where(i => i.Status == InvoiceStatus.Issued), 50000)) expo[r.Inv.CustomerId] = expo.GetValueOrDefault(r.Inv.CustomerId) + r.Outstanding;
        var rows = (await db.Customers.OrderBy(c => c.Name).Select(c => new { c.Id, c.Name }).ToListAsync()).Select(c =>
        {
            var cr = credit.GetValueOrDefault(c.Id); var e = expo.GetValueOrDefault(c.Id);
            return new { c.Id, c.Name, limit = cr?.CreditLimit, block = cr?.Block ?? false, category = cr?.Category, region = cr?.Region, paymentDays = cr?.PaymentDays, note = cr?.Note, exposure = e,
                available = cr?.CreditLimit is { } l ? l - e : (decimal?)null, over = cr?.CreditLimit is { } l2 && e > l2, usage = cr?.CreditLimit is { } l3 && l3 > 0 ? Math.Round(e / l3 * 100, 1) : (decimal?)null };
        }).Where(x => (category == null || x.category == category) && (region == null || x.region == region) && (!over || x.over)).ToList();
        return Ok(new { rows, categories = credit.Values.Select(c => c.Category).Where(c => c != null).Distinct(), regions = credit.Values.Select(c => c.Region).Where(c => c != null).Distinct() });
    }

    [HttpPut("{customerId:guid}")]
    public async Task<IActionResult> Save(Guid customerId, CreditInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctApprove, PermissionLevel.Edit);
        var name = await db.Customers.Where(c => c.Id == customerId).Select(c => c.Name).FirstOrDefaultAsync() ?? throw new NotFoundException("العميل");
        if (i.CreditLimit is < 0) throw new DomainException("حد الائتمان لا يكون سالبًا.");
        var c = await db.CustomerCredits.FirstOrDefaultAsync(x => x.CustomerId == customerId);
        var before = c is null ? "بلا حد" : $"الحد {c.CreditLimit:#,0.00} · {(c.Block ? "مانع" : "تنبيه")}";
        if (c is null) { c = new CustomerCredit { CustomerId = customerId }; db.CustomerCredits.Add(c); }
        (c.CreditLimit, c.Block, c.Category, c.Region, c.PaymentDays, c.Note) = (i.CreditLimit, i.Block, i.Category?.Trim(), i.Region?.Trim(), i.PaymentDays, i.Note?.Trim());
        audit.Write(a, "customer", customerId, "حد الائتمان والتصنيف", $"{name}: الحد {c.CreditLimit:#,0.00} · {(c.Block ? "مانع" : "تنبيه")} · {c.Category} · {c.Region}", before, $"الحد {c.CreditLimit:#,0.00} · {(c.Block ? "مانع" : "تنبيه")}");
        await db.SaveChangesAsync();
        return Ok(new { c.CustomerId, c.CreditLimit, c.Block, c.Category, c.Region });
    }

    [HttpGet("{customerId:guid}/check")]
    public async Task<IActionResult> Check(Guid customerId, [FromQuery] decimal amount = 0)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.Accounting) && !a.Can(Section.Sales) && !a.Can(Section.Costs)) throw new ForbiddenException();
        return Ok(await CreditCheck.OfAsync(db, customerId, amount));
    }
}

[ApiController, Route("api/accounting/einvoices"), Module(Modules.Accounting)]
public class EInvoicesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, IEInvoiceSubmitter submitter) : ControllerBase
{
    /// <summary>«متابعة الفوترة الإلكترونية»: documents waiting to be sent, cleared / reported, rejected (with reasons), and whether the connector is on.</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] EInvoiceStatus? status, [FromQuery] string? q)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.EInvoices.AsQueryable();
        if (status is { } s) set = set.Where(x => x.Status == s);
        if (!string.IsNullOrWhiteSpace(q)) set = set.Where(x => x.SourceNo.Contains(q));
        var rows = await set.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var tabs = await db.EInvoices.GroupBy(x => x.Status).Select(g => new { g.Key, n = g.Count() }).ToListAsync();
        return Ok(new
        {
            connector = new { enabled = submitter.Enabled, note = submitter.Enabled ? null : "موصل «فاتورة» (هيئة الزكاة والضريبة والجمارك) غير مفعّل لشركتك: المستندات محفوظة بانتظار الإرسال، وتُرسل عند تفعيل الربط." },
            tabs = tabs.ToDictionary(x => x.Key.ToString(), x => x.n),
            rows = rows.Select(x => new
            {
                x.Id, x.SourceType, x.SourceId, x.SourceNo, x.DocKind, docKindLabel = x.DocKind switch { "Standard" => "فاتورة ضريبية", "Simplified" => "فاتورة ضريبية مبسطة", "Credit" => "إشعار دائن", "Debit" => "إشعار مدين", _ => x.DocKind },
                status = x.Status, statusLabel = EInvoicing.Label(x.Status), x.Uuid, x.Icv, x.InvoiceHash, x.SubmissionRef, x.Errors, x.Warnings, x.Attempts, x.CreatedAt, x.SubmittedAt, x.LastCheckedAt,
                link = x.SourceType == "invoice" ? $"/invoices/{x.SourceId}" : $"/accounting/notes/{x.SourceId}", hasQr = x.Qr != null,
            }),
        });
    }

    /// <summary>Sends (or re-checks) a document through the connector (AcctPost: Edit). The connector checks the state at the authority first, so a retry after a lost
    /// connection never sends it twice; the accounting entry exists once whatever happens here.</summary>
    [HttpPost("{id:guid}/submit")]
    public async Task<IActionResult> Submit(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var r = await db.EInvoices.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المستند");
        if (!submitter.Enabled) throw new DomainException("موصل «فاتورة» غير مفعّل لشركتك بعد (راجع خطوات التفعيل في docs/ACCOUNTING.md).");
        if (r.Status is EInvoiceStatus.Cleared or EInvoiceStatus.Reported) return Ok(new { r.Id, status = r.Status });
        r.Attempts++; r.LastCheckedAt = DateTimeOffset.UtcNow;
        await submitter.SubmitAsync(r);
        audit.Write(a, r.SourceType == "invoice" ? "invoice" : "accounting", r.SourceId, "إرسال للفوترة الإلكترونية", $"{r.SourceNo} · {EInvoicing.Label(r.Status)}" + (r.Errors.Count > 0 ? " · " + string.Join("؛ ", r.Errors) : ""));
        await db.SaveChangesAsync();
        return Ok(new { r.Id, status = r.Status, statusLabel = EInvoicing.Label(r.Status), r.Errors });
    }
}
