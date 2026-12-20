using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static FuelUp.Api.OfficialPdf;

namespace FuelUp.Api.Controllers;

// «المحاسبة والمالية» — treasury: cheques received and issued (post-dated with due-date tracking, deposit, collection, bounce, clearing, printing),
// bank facilities (limit / used / available / expiry) and cash custody for engineers, supervisors and drivers settled against expenses.
// A received cheque is a receipt voucher into «حافظة الشيكات الواردة» (Dr cheques under collection / Cr AR); its collection a transfer to the bank;
// a bounce reverses the receipt (the invoices reopen). An issued cheque is a payment voucher from «الشيكات الصادرة المؤجلة» (Dr AP / Cr PDC payable);
// its clearing a transfer from the bank (Dr PDC payable / Cr bank).

public record ChequeInput([Required, StringLength(40, MinimumLength = 1)] string ChequeNo, [StringLength(100)] string? BankName, PartyKind PartyKind, Guid? PartyId, [StringLength(150)] string? PartyName,
    [Range(typeof(decimal), "0.01", "1000000000")] decimal Amount, DateOnly? IssueDate, DateOnly DueDate, Guid? BankAccountId, List<AllocInput>? Allocations, bool AutoAllocate = false,
    [StringLength(500)] string? Memo = null, Guid? ClientId = null);
public record ChequeActionInput(DateOnly? Date, Guid? BankAccountId, [StringLength(300)] string? Reason);
public record FacilityInput([Required, StringLength(100, MinimumLength = 2)] string Name, [Required] string Kind, [StringLength(100)] string? BankName, Guid? AccountId,
    [Range(typeof(decimal), "0", "10000000000")] decimal Limit, decimal? Rate, DateOnly? Start, DateOnly? Expiry, decimal? ManualUsed, [StringLength(500)] string? Notes, bool IsActive = true);
public record CustodyInput(PartyKind HolderKind, Guid? HolderId, [StringLength(150)] string? HolderName, Guid BankAccountId, [Range(typeof(decimal), "0.01", "10000000")] decimal Amount, DateOnly? Date,
    [Required, StringLength(300, MinimumLength = 3)] string Purpose, Guid? ContractId, Guid? ClientId);
public record CustodyLineInput(Guid AccountId, [Required, StringLength(200)] string Description, [Range(typeof(decimal), "0.01", "10000000")] decimal Amount, [Range(typeof(decimal), "0", "10000000")] decimal Vat,
    [StringLength(60)] string? ReceiptNo, [StringLength(150)] string? Vendor, Guid? TripId, Guid? VehicleId, Guid? ContractId);
public record SettlementInput(DateOnly? Date, List<CustodyLineInput> Lines, [Range(typeof(decimal), "0", "10000000")] decimal Returned, Guid? ReturnBankAccountId);

[ApiController, Route("api/accounting/cheques"), Module(Modules.Accounting)]
public class ChequesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine engine) : ControllerBase
{
    private VoucherService Svc => new(db, audit, engine);

    public static string Label(ChequeStatus s) => s switch
    {
        ChequeStatus.InHand => "في الحافظة", ChequeStatus.Deposited => "مودع — تحت التحصيل", ChequeStatus.Collected => "محصّل", ChequeStatus.Bounced => "مرتجع",
        ChequeStatus.Issued => "صادر — لم يُصرف", ChequeStatus.Cleared => "مصروف من البنك", ChequeStatus.Cancelled => "ملغى", _ => s.ToString(),
    };

    private async Task<BankAccount> BoxAsync(string key, string name)
    {
        var acc = await engine.Books.MapAsync(key);
        var box = await db.BankAccounts.FirstOrDefaultAsync(b => b.AccountId == acc);
        if (box != null) return box;
        box = new BankAccount { Name = name, Kind = "Cheques", AccountId = acc };
        db.BankAccounts.Add(box);
        return box;
    }

    private static object View(Cheque c, Dictionary<Guid, string> banks, DateOnly today) => new
    {
        c.Id, c.No, direction = c.Direction, directionLabel = c.Direction == ChequeDirection.Received ? "وارد" : "صادر", status = c.Status, statusLabel = Label(c.Status), c.ChequeNo, c.BankName,
        partyKind = c.PartyKind, c.PartyId, c.PartyName, c.Amount, c.IssueDate, c.DueDate, postDated = c.DueDate > c.IssueDate, daysToDue = c.DueDate.DayNumber - today.DayNumber,
        dueSoon = c.Status is ChequeStatus.InHand or ChequeStatus.Deposited or ChequeStatus.Issued && c.DueDate.DayNumber - today.DayNumber <= 7,
        c.BankAccountId, bank = c.BankAccountId is { } b ? banks.GetValueOrDefault(b) : null, c.Memo, c.BounceReason, c.VoucherId, c.SettleVoucherId, c.CreatedAt, c.ChangedAt,
    };

    /// <summary>«الشيكات»: received and issued cheques by status, with those due within a week flagged and totals per status.</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] ChequeDirection? direction, [FromQuery] ChequeStatus? status, [FromQuery] DateOnly? dueTo, [FromQuery] string? q)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.Cheques.AsQueryable();
        if (direction is { } d) set = set.Where(c => c.Direction == d);
        if (status is { } s) set = set.Where(c => c.Status == s);
        if (dueTo is { } dt) set = set.Where(c => c.DueDate <= dt);
        if (!string.IsNullOrWhiteSpace(q)) set = set.Where(c => c.ChequeNo.Contains(q) || c.PartyName.Contains(q) || c.No.Contains(q));
        var rows = await set.OrderBy(c => c.DueDate).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var banks = await db.BankAccounts.ToDictionaryAsync(b => b.Id, b => b.Name);
        var today = ContractsController.Today();
        var totals = await db.Cheques.GroupBy(c => new { c.Direction, c.Status }).Select(g => new { g.Key.Direction, g.Key.Status, n = g.Count(), amount = g.Sum(c => c.Amount) }).ToListAsync();
        return Ok(new { rows = rows.Select(c => View(c, banks, today)), totals = totals.Select(t => new { direction = t.Direction, status = t.Status, label = Label(t.Status), t.n, t.amount }) });
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var c = await db.Cheques.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشيك");
        var vids = new[] { c.VoucherId, c.SettleVoucherId }.Where(x => x != null).Select(x => x!.Value).ToList();
        var vouchers = await db.Vouchers.Include(v => v.Allocations).Where(v => vids.Contains(v.Id)).ToListAsync();
        var entries = await db.JournalEntries.Where(e => (e.SourceType == "voucher" && e.SourceId != null && vids.Contains(e.SourceId.Value)) || (e.SourceType == "cheque" && e.SourceId == id))
            .Select(e => new { e.Id, e.No, e.Date, e.Memo, e.TotalDebit }).ToListAsync();
        var banks = await db.BankAccounts.ToDictionaryAsync(b => b.Id, b => b.Name);
        return Ok(new { cheque = View(c, banks, ContractsController.Today()), vouchers = vouchers.Select(v => VoucherService.View(v, banks)), entries });
    }

    private async Task<IActionResult?> RetryAsync(Guid? clientId)
    {
        if (clientId is not { } cid) return null;
        var c = await db.Cheques.FirstOrDefaultAsync(x => x.ClientId == cid);
        return c is null ? null : Ok(View(c, await db.BankAccounts.ToDictionaryAsync(b => b.Id, b => b.Name), ContractsController.Today()));
    }

    private async Task<Cheque> NewAsync(Actor a, ChequeInput i, ChequeDirection dir)
    {
        await engine.Books.RequireAsync();
        var partyId = i.PartyKind is PartyKind.Supplier or PartyKind.Other ? null : i.PartyId;
        return new Cheque
        {
            No = await DocNumbers.NextAsync(db, dir == ChequeDirection.Received ? "CHR" : "CHI"), Direction = dir, Status = dir == ChequeDirection.Received ? ChequeStatus.InHand : ChequeStatus.Issued,
            ChequeNo = i.ChequeNo.Trim(), BankName = i.BankName?.Trim(), PartyKind = i.PartyKind, PartyId = partyId, PartyName = await Svc.Sub.PartyNameAsync(i.PartyKind, partyId, i.PartyName),
            Amount = JournalRules.R(i.Amount), IssueDate = i.IssueDate ?? ContractsController.Today(), DueDate = i.DueDate, BankAccountId = i.BankAccountId, Memo = i.Memo?.Trim(), ClientId = i.ClientId, CreatedBy = a.UserId,
        };
    }

    private Voucher VoucherOf(Actor a, Cheque c, VoucherKind kind, Guid bankId, List<AllocInput> allocs, List<OpenDoc> open) => new()
    {
        Kind = kind, Date = c.IssueDate, BankAccountId = bankId, PartyKind = c.PartyKind, PartyId = c.PartyId, PartyName = c.PartyName, Amount = c.Amount, Method = "cheque", Ref = c.ChequeNo,
        Memo = $"شيك {c.ChequeNo}" + (c.BankName is null ? "" : $" · {c.BankName}") + $" · يستحق {c.DueDate:yyyy-MM-dd}" + (c.Memo is null ? "" : $" · {c.Memo}"), CreatedBy = a.UserId,
        Allocations = allocs.Select(x => new VoucherAllocation { DocType = x.DocType, DocId = x.DocId, DocNo = open.First(o => o.DocId == x.DocId).DocNo, Amount = x.Amount, Date = c.IssueDate, CreatedBy = a.UserId }).ToList(),
    };

    /// <summary>«شيك وارد» (AcctPay: Edit): posted at once into «حافظة الشيكات الواردة» against the customer's invoices (by hand or by due date); the rest an advance.</summary>
    [HttpPost("received")]
    public async Task<IActionResult> Receive(ChequeInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPay, PermissionLevel.Edit);
        if (await RetryAsync(i.ClientId) is { } done) return done;
        if (i.PartyKind != PartyKind.Customer) throw new DomainException("الشيك الوارد من عميل.");
        var c = await NewAsync(a, i, ChequeDirection.Received);
        var open = await Svc.Sub.OpenDocsAsync(c.PartyKind, c.PartyId, c.PartyName);
        var allocs = i.Allocations is { Count: > 0 } l ? l : i.AutoAllocate ? Subledger.AutoAllocate(open, c.Amount) : [];
        var box = await BoxAsync("cheques_receivable", "حافظة الشيكات الواردة");
        var v = VoucherOf(a, c, VoucherKind.Receipt, box.Id, allocs, open);
        v.No = await DocNumbers.NextAsync(db, "RV");
        foreach (var x in v.Allocations) x.VoucherId = v.Id;
        db.Vouchers.Add(v); db.Cheques.Add(c);
        await Svc.PostAsync(a, v);
        c.VoucherId = v.Id;
        audit.Write(a, "cheque", c.Id, "استلام شيك", $"{c.No} · شيك {c.ChequeNo} · {c.PartyName} · {c.Amount:#,0.00} · يستحق {c.DueDate:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(View(c, await db.BankAccounts.ToDictionaryAsync(b => b.Id, b => b.Name), ContractsController.Today()));
    }

    /// <summary>«شيك صادر» (AcctPay: Edit): to a carrier / supplier / driver, drawn on a bank account, against their open documents; posted to «الشيكات الصادرة المؤجلة».</summary>
    [HttpPost("issued")]
    public async Task<IActionResult> Issue(ChequeInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPay, PermissionLevel.Edit);
        if (await RetryAsync(i.ClientId) is { } done) return done;
        if (i.PartyKind == PartyKind.Customer) throw new DomainException("الشيك الصادر لناقل أو مورد أو سائق.");
        if (i.BankAccountId is not { } bid || !await db.BankAccounts.AnyAsync(b => b.Id == bid && b.Kind == "Bank")) throw new DomainException("اختر الحساب البنكي المسحوب عليه الشيك.");
        var c = await NewAsync(a, i, ChequeDirection.Issued);
        var open = await Svc.Sub.OpenDocsAsync(c.PartyKind, c.PartyId, c.PartyName);
        var allocs = i.Allocations is { Count: > 0 } l ? l : i.AutoAllocate ? Subledger.AutoAllocate(open, c.Amount) : [];
        var box = await BoxAsync("cheques_payable", "الشيكات الصادرة المؤجلة");
        var v = VoucherOf(a, c, VoucherKind.Payment, box.Id, allocs, open);
        v.No = await DocNumbers.NextAsync(db, "PV");
        foreach (var x in v.Allocations) x.VoucherId = v.Id;
        if (v.Allocations.Count == 0)
        {
            if (c.PartyKind == PartyKind.Other) throw new DomainException("خصص الشيك لمستندات الطرف.");
        }
        (v.ApprovedAt, v.ApprovedBy) = (DateTimeOffset.UtcNow, a.UserId);
        db.Vouchers.Add(v); db.Cheques.Add(c);
        await Svc.PostAsync(a, v);
        c.VoucherId = v.Id;
        audit.Write(a, "cheque", c.Id, "إصدار شيك", $"{c.No} · شيك {c.ChequeNo} · {c.PartyName} · {c.Amount:#,0.00} · يستحق {c.DueDate:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(View(c, await db.BankAccounts.ToDictionaryAsync(b => b.Id, b => b.Name), ContractsController.Today()));
    }

    private async Task<Cheque> LoadAsync(Guid id, Actor a)
    {
        a.Require(Section.AcctPay, PermissionLevel.Edit);
        return await db.Cheques.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشيك");
    }

    [HttpPost("{id:guid}/deposit")]
    public async Task<IActionResult> Deposit(Guid id, ChequeActionInput i)
    {
        var a = await actor.GetAsync(); var c = await LoadAsync(id, a);
        if (c.Status != ChequeStatus.InHand) throw new DomainException("يودع الشيك الموجود في الحافظة فقط.");
        if (i.BankAccountId is not { } bid || !await db.BankAccounts.AnyAsync(b => b.Id == bid && b.Kind == "Bank")) throw new DomainException("اختر البنك المودع فيه.");
        (c.Status, c.BankAccountId, c.ChangedAt, c.ChangedBy) = (ChequeStatus.Deposited, bid, DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "cheque", c.Id, "إيداع شيك", $"{c.No} · شيك {c.ChequeNo}");
        await db.SaveChangesAsync();
        return Ok(new { c.Id, status = c.Status });
    }

    /// <summary>Collection of a received cheque (its due date reached): a transfer from «حافظة الشيكات» to the bank — the line the bank statement matches.</summary>
    [HttpPost("{id:guid}/collect")]
    public async Task<IActionResult> Collect(Guid id, ChequeActionInput i)
    {
        var a = await actor.GetAsync(); var c = await LoadAsync(id, a);
        if (c.Status is not (ChequeStatus.InHand or ChequeStatus.Deposited)) throw new DomainException("الشيك ليس تحت التحصيل.");
        var bankId = i.BankAccountId ?? c.BankAccountId ?? throw new DomainException("اختر البنك المحصّل فيه.");
        var on = i.Date ?? ContractsController.Today();
        if (on < c.DueDate) throw new DomainException($"الشيك مؤجل حتى {c.DueDate:yyyy-MM-dd}.");
        var box = await BoxAsync("cheques_receivable", "حافظة الشيكات الواردة");
        var t = new Voucher { Kind = VoucherKind.Transfer, Date = on, BankAccountId = box.Id, ToBankAccountId = bankId, PartyKind = PartyKind.Other, PartyName = c.PartyName, Amount = c.Amount,
            Method = "cheque", Ref = c.ChequeNo, Memo = $"تحصيل الشيك {c.ChequeNo} · {c.PartyName}", CreatedBy = a.UserId, No = await DocNumbers.NextAsync(db, "TV") };
        db.Vouchers.Add(t);
        await Svc.PostAsync(a, t);
        (c.Status, c.BankAccountId, c.SettleVoucherId, c.ChangedAt, c.ChangedBy) = (ChequeStatus.Collected, bankId, t.Id, DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "cheque", c.Id, "تحصيل شيك", $"{c.No} · شيك {c.ChequeNo} · {c.Amount:#,0.00} · {t.No}");
        await db.SaveChangesAsync();
        return Ok(new { c.Id, status = c.Status, voucherNo = t.No });
    }

    /// <summary>Undoes the recording voucher of a bounced / cancelled cheque: its entry reversed (linked), its document payments reversed (the invoices / bills reopen).</summary>
    private async Task UndoAsync(Actor a, Cheque c, string reason, DateOnly on)
    {
        var v = await db.Vouchers.Include(x => x.Allocations).FirstAsync(x => x.Id == c.VoucherId);
        var e = await engine.ExistingAsync("voucher", v.Id, "post") ?? throw new DomainException("قيد الشيك غير موجود.");
        await new JournalService(db, engine.Books, audit).ReverseSystemAsync(a, e, on, reason);
        foreach (var al in v.Allocations)
            await Svc.Sub.ApplyAsync(a, al.DocType, al.DocId, al.DocNo, -al.Amount, on, "cheque-reversal", c.ChequeNo, $"{reason} · شيك {c.ChequeNo}");
    }

    /// <summary>«شيك مرتجع»: the receipt is reversed — the customer owes the invoices again — with the reason (AcctPay: Edit).</summary>
    [HttpPost("{id:guid}/bounce")]
    public async Task<IActionResult> Bounce(Guid id, ChequeActionInput i)
    {
        var a = await actor.GetAsync(); var c = await LoadAsync(id, a);
        if (c.Direction != ChequeDirection.Received || c.Status is not (ChequeStatus.InHand or ChequeStatus.Deposited)) throw new DomainException("يرتد الشيك الوارد غير المحصّل فقط.");
        if (string.IsNullOrWhiteSpace(i.Reason)) throw new DomainException("اكتب سبب الارتجاع.");
        await UndoAsync(a, c, $"شيك مرتجع: {i.Reason.Trim()}", i.Date ?? ContractsController.Today());
        (c.Status, c.BounceReason, c.ChangedAt, c.ChangedBy) = (ChequeStatus.Bounced, i.Reason.Trim(), DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "cheque", c.Id, "ارتجاع شيك", $"{c.No} · شيك {c.ChequeNo} · {c.PartyName} · {c.Amount:#,0.00} — {i.Reason}");
        await db.SaveChangesAsync();
        return Ok(new { c.Id, status = c.Status });
    }

    /// <summary>An issued cheque paid by the bank: a transfer bank → «الشيكات الصادرة المؤجلة».</summary>
    [HttpPost("{id:guid}/clear")]
    public async Task<IActionResult> Clear(Guid id, ChequeActionInput i)
    {
        var a = await actor.GetAsync(); var c = await LoadAsync(id, a);
        if (c.Direction != ChequeDirection.Issued || c.Status != ChequeStatus.Issued) throw new DomainException("يُصرف الشيك الصادر القائم فقط.");
        var on = i.Date ?? ContractsController.Today();
        var box = await BoxAsync("cheques_payable", "الشيكات الصادرة المؤجلة");
        var t = new Voucher { Kind = VoucherKind.Transfer, Date = on, BankAccountId = c.BankAccountId!.Value, ToBankAccountId = box.Id, PartyKind = PartyKind.Other, PartyName = c.PartyName, Amount = c.Amount,
            Method = "cheque", Ref = c.ChequeNo, Memo = $"صرف الشيك {c.ChequeNo} · {c.PartyName}", CreatedBy = a.UserId, No = await DocNumbers.NextAsync(db, "TV") };
        db.Vouchers.Add(t);
        await Svc.PostAsync(a, t);
        (c.Status, c.SettleVoucherId, c.ChangedAt, c.ChangedBy) = (ChequeStatus.Cleared, t.Id, DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "cheque", c.Id, "صرف شيك من البنك", $"{c.No} · شيك {c.ChequeNo} · {c.Amount:#,0.00} · {t.No}");
        await db.SaveChangesAsync();
        return Ok(new { c.Id, status = c.Status, voucherNo = t.No });
    }

    [HttpPost("{id:guid}/cancel")]
    public async Task<IActionResult> Cancel(Guid id, ChequeActionInput i)
    {
        var a = await actor.GetAsync(); var c = await LoadAsync(id, a);
        if (c.Direction != ChequeDirection.Issued || c.Status != ChequeStatus.Issued) throw new DomainException("يُلغى الشيك الصادر غير المصروف فقط.");
        if (string.IsNullOrWhiteSpace(i.Reason)) throw new DomainException("اكتب سبب الإلغاء.");
        await UndoAsync(a, c, $"إلغاء شيك صادر: {i.Reason.Trim()}", i.Date ?? ContractsController.Today());
        (c.Status, c.BounceReason, c.ChangedAt, c.ChangedBy) = (ChequeStatus.Cancelled, i.Reason.Trim(), DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "cheque", c.Id, "إلغاء شيك صادر", $"{c.No} · شيك {c.ChequeNo} — {i.Reason}");
        await db.SaveChangesAsync();
        return Ok(new { c.Id, status = c.Status });
    }

    /// <summary>«طباعة الشيك»: the cheque face (payee, date, amount in figures and words) on A4 with the company header, to print on the cheque or attach.</summary>
    [HttpGet("{id:guid}/pdf")]
    public async Task<IActionResult> Pdf(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var c = await db.Cheques.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشيك");
        var co = await CompanyProfile.LoadAsync(db);
        var bank = c.BankAccountId is { } b ? await db.BankAccounts.Where(x => x.Id == b).Select(x => x.BankName ?? x.Name).FirstOrDefaultAsync() : c.BankName;
        var d = new OfficialDoc
        {
            Title = c.Direction == ChequeDirection.Issued ? "شيك" : "إيصال استلام شيك", No = c.ChequeNo, StatusLabel = Label(c.Status),
            Meta = [("تاريخ الاستحقاق", Day(c.DueDate)), ("تاريخ التحرير", Day(c.IssueDate)), ("البنك", bank ?? "—"), ("الرقم الداخلي", c.No)],
            Parties = [(c.Direction == ChequeDirection.Issued ? "ادفعوا لأمر" : "استلمنا من", c.PartyName), ("مبلغ وقدره", AmountWords.Sar(c.Amount))],
            Totals = [("المبلغ", Money(c.Amount) + " " + Cur(co.Currency), true)],
            Notes = [c.Memo, "التوقيع: ____________________"],
        };
        audit.Write(a, "cheque", c.Id, "طباعة الشيك", $"{c.No} · شيك {c.ChequeNo}");
        await db.SaveChangesAsync();
        return File(Render(d, co), "application/pdf", $"شيك {c.ChequeNo}.pdf");
    }
}

[ApiController, Route("api/accounting/facilities"), Module(Modules.Accounting)]
public class BankFacilitiesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    public static readonly string[] Kinds = ["Overdraft", "Loan", "Guarantee", "LetterOfCredit", "CardLimit"];
    public static string KindLabel(string k) => k switch
    {
        "Overdraft" => "سحب على المكشوف", "Loan" => "قرض", "Guarantee" => "خطاب ضمان", "LetterOfCredit" => "اعتماد مستندي", "CardLimit" => "حد بطاقة ائتمان", _ => k,
    };

    /// <summary>«التسهيلات البنكية»: limit, used (the linked GL account's balance, or the amount entered for off-balance guarantees / LCs), available and expiry.</summary>
    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var rows = await db.BankFacilities.OrderBy(f => f.Name).ToListAsync();
        var ids = rows.Where(f => f.AccountId != null).Select(f => f.AccountId!.Value).ToList();
        var bal = await Acct.Posted(db).Where(l => ids.Contains(l.AccountId)).GroupBy(l => l.AccountId).Select(g => new { g.Key, b = g.Sum(x => x.Credit - x.Debit) }).ToDictionaryAsync(x => x.Key, x => x.b);
        var today = ContractsController.Today();
        var list = rows.Select(f =>
        {
            var used = f.ManualUsed ?? (f.AccountId is { } acc ? Math.Max(bal.GetValueOrDefault(acc), 0) : 0);
            return new { f.Id, f.Name, f.Kind, kindLabel = KindLabel(f.Kind), f.BankName, f.AccountId, f.Limit, used, available = f.Limit - used, usage = f.Limit == 0 ? (decimal?)null : Math.Round(used / f.Limit * 100, 1),
                f.Rate, f.Start, f.Expiry, expiresIn = f.Expiry is { } e ? e.DayNumber - today.DayNumber : (int?)null, alert = used > f.Limit ? "over" : f.Expiry is { } e2 && e2.DayNumber - today.DayNumber <= 60 ? "expiring" : null,
                f.Notes, f.IsActive };
        }).ToList();
        return Ok(new { rows = list, totals = new { limit = list.Where(x => x.IsActive).Sum(x => x.Limit), used = list.Where(x => x.IsActive).Sum(x => x.used), available = list.Where(x => x.IsActive).Sum(x => x.available) } });
    }

    private async Task<BankFacility> Fill(BankFacility f, FacilityInput i)
    {
        if (!Kinds.Contains(i.Kind)) throw new DomainException("نوع التسهيل غير معروف.");
        if (i.AccountId is { } acc && !await db.Accounts.AnyAsync(x => x.Id == acc && x.Type == AccountType.Liability && x.IsPostable)) throw new DomainException("اربط التسهيل بحساب التزام فرعي (أو اتركه لخطابات الضمان).");
        (f.Name, f.Kind, f.BankName, f.AccountId, f.Limit, f.Rate, f.Start, f.Expiry, f.ManualUsed, f.Notes, f.IsActive) =
            (i.Name.Trim(), i.Kind, i.BankName?.Trim(), i.AccountId, i.Limit, i.Rate, i.Start, i.Expiry, i.ManualUsed, i.Notes?.Trim(), i.IsActive);
        return f;
    }

    [HttpPost]
    public async Task<IActionResult> Add(FacilityInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        var f = await Fill(new BankFacility(), i);
        db.BankFacilities.Add(f);
        audit.Write(a, "accounting", f.Id, "إضافة تسهيل بنكي", $"{f.Name} · {KindLabel(f.Kind)} · الحد {f.Limit:#,0.00}");
        await db.SaveChangesAsync();
        return Ok(new { f.Id });
    }

    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Edit(Guid id, FacilityInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        var f = await db.BankFacilities.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("التسهيل");
        var before = $"الحد {f.Limit:#,0.00}";
        await Fill(f, i);
        audit.Write(a, "accounting", f.Id, "تعديل تسهيل بنكي", f.Name, before, $"الحد {f.Limit:#,0.00}");
        await db.SaveChangesAsync();
        return Ok(new { f.Id });
    }
}

[ApiController, Route("api/accounting/cash-custody"), Module(Modules.Accounting)]
public class CashCustodyController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine engine) : ControllerBase
{
    private VoucherService Svc => new(db, audit, engine);

    private static object View(CashCustody c, Dictionary<Guid, string> banks) => new
    {
        c.Id, c.No, holderKind = c.HolderKind, c.HolderId, c.HolderName, c.BankAccountId, bank = banks.GetValueOrDefault(c.BankAccountId), c.Amount, c.Date, c.Purpose, c.ContractId,
        status = c.Status, statusLabel = c.Status == CustodyStatus.Open ? "مفتوحة" : "مسوّاة", c.Settled, c.Returned, remaining = c.Amount - c.Settled - c.Returned, c.VoucherId, c.CreatedAt,
        ageDays = ContractsController.Today().DayNumber - c.Date.DayNumber,
    };

    /// <summary>«العهد النقدية»: open and settled custodies with what is still with each holder, and the holders' balances.</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] CustodyStatus? status, [FromQuery] string? q)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.CashCustodies.AsQueryable();
        if (status is { } s) set = set.Where(c => c.Status == s);
        if (!string.IsNullOrWhiteSpace(q)) set = set.Where(c => c.HolderName.Contains(q) || c.No.Contains(q));
        var rows = await set.OrderByDescending(c => c.Date).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var banks = await db.BankAccounts.ToDictionaryAsync(b => b.Id, b => b.Name);
        var holders = rows.Where(r => r.Status == CustodyStatus.Open).GroupBy(r => r.HolderName).Select(g => new { holder = g.Key, count = g.Count(), remaining = g.Sum(x => x.Amount - x.Settled - x.Returned),
            oldest = g.Min(x => x.Date) }).OrderByDescending(x => x.remaining);
        return Ok(new { rows = rows.Select(c => View(c, banks)), holders });
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var c = await db.CashCustodies.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العهدة");
        var settlements = await db.CustodySettlements.Where(s => s.CustodyId == id).OrderBy(s => s.Date).ToListAsync();
        var sids = settlements.Select(s => s.Id).ToList();
        var entries = await db.JournalEntries.Where(e => (e.SourceType == "custody" && e.SourceId != null && sids.Contains(e.SourceId.Value)) || (e.SourceType == "voucher" && e.SourceId == c.VoucherId))
            .Select(e => new { e.Id, e.No, e.Date, e.Memo, e.TotalDebit, e.SourceId }).ToListAsync();
        var acc = await db.Accounts.ToDictionaryAsync(x => x.Id, x => x.Code + " " + x.Name);
        return Ok(new
        {
            custody = View(c, await db.BankAccounts.ToDictionaryAsync(b => b.Id, b => b.Name)), entries,
            settlements = settlements.Select(s => new { s.Id, s.No, s.Date, s.Status, statusLabel = s.Status == "Approved" ? "معتمدة ومرحّلة" : "مسودة", s.Total, s.Returned,
                lines = s.Lines.Select(l => new { l.AccountId, account = acc.GetValueOrDefault(l.AccountId), l.Description, l.Amount, l.Vat, l.ReceiptNo, l.Vendor, l.TripId, l.VehicleId, l.ContractId }),
                entry = entries.FirstOrDefault(e => e.SourceId == s.Id) }),
        });
    }

    /// <summary>Gives a custody (AcctPay: Edit): a posted payment voucher from the cash box / bank to «العهد النقدية» in the holder's name.</summary>
    [HttpPost]
    public async Task<IActionResult> Add(CustodyInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPay, PermissionLevel.Edit);
        if (i.ClientId is { } cid && await db.CashCustodies.FirstOrDefaultAsync(x => x.ClientId == cid) is { } same) return Ok(new { same.Id, same.No });
        await engine.Books.RequireAsync();
        if (i.HolderKind is not (PartyKind.Driver or PartyKind.Other)) throw new DomainException("صاحب العهدة سائق أو موظف (مهندس / مشرف).");
        var holderId = i.HolderKind == PartyKind.Driver ? i.HolderId : null;
        var name = await Svc.Sub.PartyNameAsync(i.HolderKind, holderId, i.HolderName);
        _ = await db.BankAccounts.FirstOrDefaultAsync(b => b.Id == i.BankAccountId && b.IsActive && (b.Kind == "Cash" || b.Kind == "Bank")) ?? throw new DomainException("اختر الصندوق أو البنك الذي تُصرف منه العهدة.");
        var c = new CashCustody { No = await DocNumbers.NextAsync(db, "CU"), HolderKind = i.HolderKind, HolderId = holderId, HolderName = name, BankAccountId = i.BankAccountId, Amount = JournalRules.R(i.Amount),
            Date = i.Date ?? ContractsController.Today(), Purpose = i.Purpose.Trim(), ContractId = i.ContractId, ClientId = i.ClientId, CreatedBy = a.UserId };
        var v = new Voucher { No = await DocNumbers.NextAsync(db, "PV"), Kind = VoucherKind.Payment, Date = c.Date, BankAccountId = c.BankAccountId, PartyKind = c.HolderKind, PartyId = holderId, PartyName = name,
            Amount = c.Amount, ExpenseAccountId = await engine.Books.MapAsync("cash_custody"), ContractId = c.ContractId, Method = "cash", Ref = c.No, Memo = $"عهدة نقدية {c.No}: {c.Purpose}",
            CreatedBy = a.UserId, ApprovedAt = DateTimeOffset.UtcNow, ApprovedBy = a.UserId };
        db.Vouchers.Add(v); db.CashCustodies.Add(c);
        await Svc.PostAsync(a, v);
        c.VoucherId = v.Id;
        audit.Write(a, "accounting", c.Id, "صرف عهدة نقدية", $"{c.No} · {name} · {c.Amount:#,0.00} · {c.Purpose}");
        await db.SaveChangesAsync();
        return Ok(new { c.Id, c.No, voucherNo = v.No });
    }

    /// <summary>A settlement (Accounting: Edit): the expenses with receipts and the cash returned, as a draft.</summary>
    [HttpPost("{id:guid}/settlements")]
    public async Task<IActionResult> Settle(Guid id, SettlementInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var c = await db.CashCustodies.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العهدة");
        if (c.Status != CustodyStatus.Open) throw new DomainException("العهدة مسوّاة.");
        if (i.Lines.Count == 0 && i.Returned == 0) throw new DomainException("أدخل المصروفات أو المبلغ المرتجع.");
        var acc = await db.Accounts.Where(x => i.Lines.Select(l => l.AccountId).Contains(x.Id)).ToDictionaryAsync(x => x.Id);
        foreach (var l in i.Lines)
            if (!acc.TryGetValue(l.AccountId, out var x) || !x.IsPostable || !x.IsActive || x.Type is not (AccountType.Expense or AccountType.Asset) || x.Control is "bank" or "ar" or "ap")
                throw new DomainException("بنود التسوية على حسابات مصروفات (أو أصول غير نقدية).");
        if (i.Returned > 0 && i.ReturnBankAccountId is null) throw new DomainException("حدّد الصندوق الذي أُعيد إليه المبلغ.");
        var total = i.Lines.Sum(l => JournalRules.R(l.Amount + l.Vat));
        var pending = await db.CustodySettlements.Where(s => s.CustodyId == id && s.Status == "Draft").SumAsync(s => (decimal?)(s.Total + s.Returned)) ?? 0;
        if (total + i.Returned + pending > c.Amount - c.Settled - c.Returned) throw new DomainException($"التسوية ({total + i.Returned:#,0.00}) أكبر من المتبقي من العهدة ({c.Amount - c.Settled - c.Returned - pending:#,0.00}).");
        var s = new CustodySettlement
        {
            CustodyId = id, No = await DocNumbers.NextAsync(db, "CS"), Date = i.Date ?? ContractsController.Today(), Returned = JournalRules.R(i.Returned), ReturnBankAccountId = i.ReturnBankAccountId, Total = total,
            CreatedBy = a.UserId, Lines = i.Lines.Select(l => new CustodyExpense { AccountId = l.AccountId, Description = l.Description.Trim(), Amount = JournalRules.R(l.Amount), Vat = JournalRules.R(l.Vat),
                ReceiptNo = l.ReceiptNo?.Trim(), Vendor = l.Vendor?.Trim(), TripId = l.TripId, VehicleId = l.VehicleId, ContractId = l.ContractId ?? c.ContractId }).ToList(),
        };
        db.CustodySettlements.Add(s);
        audit.Write(a, "accounting", c.Id, "تسوية عهدة (مسودة)", $"{c.No} · {s.No} · مصروفات {total:#,0.00} · مرتجع {s.Returned:#,0.00}");
        await db.SaveChangesAsync();
        return Ok(new { s.Id, s.No });
    }

    /// <summary>Approves a settlement (AcctApprove: Edit; not its author when duties are separated): Dr expenses + input VAT, Dr cash returned / Cr the holder's custody.</summary>
    [HttpPost("settlements/{sid:guid}/approve")]
    public async Task<IActionResult> Approve(Guid sid)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctApprove, PermissionLevel.Edit);
        var st = await engine.Books.RequireAsync();
        var s = await db.CustodySettlements.FirstOrDefaultAsync(x => x.Id == sid) ?? throw new NotFoundException("التسوية");
        if (s.Status != "Draft") throw new DomainException("التسوية معتمدة.");
        if (st.SeparateDuties && s.CreatedBy == a.UserId) throw new DomainException("فصل المهام: لا يعتمد منشئ التسوية تسويته.");
        var c = await db.CashCustodies.FirstAsync(x => x.Id == s.CustodyId);
        var custody = await engine.Books.MapAsync("cash_custody"); var vatIn = await engine.Books.MapAsync("vat_input");
        var memo = $"تسوية العهدة {c.No} · {c.HolderName} · {s.No}";
        var lines = new List<PostingLine>();
        foreach (var l in s.Lines)
        {
            lines.Add(new PostingLine(null, null, l.Amount, 0, $"{l.Description}" + (l.ReceiptNo is null ? "" : $" · إيصال {l.ReceiptNo}"), PartyName: l.Vendor, VehicleId: l.VehicleId, TripId: l.TripId, ContractId: l.ContractId,
                TaxCode: l.Vat > 0 ? "P15" : "PX0", DocType: "custody", DocId: s.Id, DocNo: s.No) { AccountCode = (await db.Accounts.FirstAsync(x => x.Id == l.AccountId)).Code });
            if (l.Vat > 0) lines.Add(new PostingLine("vat_input", null, l.Vat, 0, $"ضريبة المدخلات · {l.Description}", PartyName: l.Vendor, TaxCode: "P15", DocType: "custody", DocId: s.Id, DocNo: s.No));
        }
        if (s.Returned > 0)
        {
            var back = await db.BankAccounts.FirstAsync(b => b.Id == s.ReturnBankAccountId);
            lines.Add(new PostingLine(null, (await db.Accounts.FirstAsync(x => x.Id == back.AccountId)).Code, s.Returned, 0, $"المبلغ المرتجع من العهدة {c.No}"));
        }
        lines.Add(new PostingLine("cash_custody", null, 0, s.Total + s.Returned, memo, DriverId: c.HolderKind == PartyKind.Driver ? c.HolderId : null, PartyName: c.HolderKind == PartyKind.Driver ? null : c.HolderName,
            DocType: "custody", DocId: c.Id, DocNo: c.No));
        var res = await ((IPostingService)engine).PostAsync(a, new PostingRequest("custody", s.Id, "approve", s.No, s.Date, memo, lines, Auto: false));
        (s.Status, s.ApprovedAt, s.ApprovedBy) = ("Approved", DateTimeOffset.UtcNow, a.UserId);
        c.Settled += s.Total; c.Returned += s.Returned;
        if (c.Settled + c.Returned >= c.Amount) c.Status = CustodyStatus.Settled;
        audit.Write(a, "accounting", c.Id, "اعتماد تسوية العهدة", $"{c.No} · {s.No} · {s.Total + s.Returned:#,0.00} · القيد {res.EntryNo}");
        await db.SaveChangesAsync();
        return Ok(new { s.Id, entryNo = res.EntryNo, custodyStatus = c.Status });
    }
}
