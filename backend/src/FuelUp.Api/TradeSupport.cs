using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

// ════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
//  Shared services of the trade modules (docs/TRADE.md): access rules, the accounting-events seam, the Fasah placeholder,
//  and the module invoices (issue, cancel, collect, statement).
// ════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

/// <summary>Access of a trade module: View reads, Edit records, Approve = the module's Edit AND «الاعتماد: تعديل» (as approving a quote).</summary>
public static class TradeAccess
{
    public static Section SectionOf(string module) => module switch
    {
        Modules.Crm => Section.Crm, Modules.Customs => Section.Customs, Modules.Shipping => Section.Shipping, Modules.Yards => Section.Yards,
        _ => throw new DomainException("وحدة غير معروفة."),
    };
    public static void Read(Actor a, Section s) => a.Require(s, PermissionLevel.View);
    public static void Edit(Actor a, Section s) => a.Require(s, PermissionLevel.Edit);
    public static bool CanApprove(Actor a, Section s) => a.Can(s, PermissionLevel.Edit) && a.Can(Section.Approve, PermissionLevel.Edit);
    public static void Approve(Actor a, Section s) { if (!CanApprove(a, s)) throw new ForbiddenException(); }
    public static object Rights(Actor a, Section s) => new { view = a.Can(s), edit = a.Can(s, PermissionLevel.Edit), approve = CanApprove(a, s), costs = a.Can(s) };
}

/// <summary>
/// The accounting seam of the trade modules. Every billing or cost fact is raised once as a <see cref="TradeAccountingEvent"/> (kept in the
/// outbox table trade_accounting_events, unique by its key) and handed to this interface inside the same unit of work: an implementation may add
/// its journal rows to the same <see cref="FuelUpDb"/> and they are saved with the business change, or nothing at all. The default does nothing
/// (<see cref="NoopTradeAccounting"/>); the posting engine replaces it in Program.cs and can replay the outbox for events raised before.
/// Contract: docs/TRADE.md «حدث محاسبي».
/// </summary>
public interface ITradeAccounting
{
    Task OnEventAsync(TradeAccountingEvent e, CancellationToken ct = default);
}

public sealed class NoopTradeAccounting : ITradeAccounting
{
    public Task OnEventAsync(TradeAccountingEvent e, CancellationToken ct = default) => Task.CompletedTask;
}

public class TradeEvents(FuelUpDb db, ITradeAccounting sink)
{
    /// <summary>Raises the event once: a key already in the outbox (or added in this unit of work) is ignored. Saved by the caller's SaveChanges.</summary>
    public async Task<bool> RaiseAsync(Actor a, TradeAccountingEvent e, CancellationToken ct = default)
    {
        if (db.ChangeTracker.Entries<TradeAccountingEvent>().Any(x => x.Entity.Key == e.Key) || await db.Set<TradeAccountingEvent>().AnyAsync(x => x.Key == e.Key, ct)) return false;
        e.CreatedBy = a.UserId;
        e.Net = TradeMath.Round(e.Lines.Sum(l => l.Net));
        e.Vat = TradeMath.Round(e.Lines.Sum(l => l.Vat));
        e.Total = TradeMath.Round(e.Net + e.Vat);
        db.Set<TradeAccountingEvent>().Add(e);
        await sink.OnEventAsync(e, ct);
        return true;
    }
}

/// <summary>
/// «فسح» (the Saudi customs platform) placeholder: the clearance screens call this to submit a declaration and read its status. The default
/// makes no external call and answers «غير مربوط»; a real connector replaces it in Program.cs once the company has its Fasah credentials.
/// </summary>
public interface IFasahGateway
{
    bool Connected { get; }
    Task<FasahResult> SubmitDeclarationAsync(ClearanceTxn t, CancellationToken ct = default);
    Task<FasahResult> StatusAsync(ClearanceTxn t, CancellationToken ct = default);
}

public sealed record FasahResult(bool Connected, string Status, string Message, string? Reference = null);

public sealed class FasahNotConnected : IFasahGateway
{
    public bool Connected => false;
    private static FasahResult No(ClearanceTxn t) => new(false, "NotConnected", $"الربط مع «فسح» غير مفعّل بعد. تابع البيان {t.DeclarationNo ?? "(بلا رقم)"} من منصة فسح وسجّل المرحلة هنا.");
    public Task<FasahResult> SubmitDeclarationAsync(ClearanceTxn t, CancellationToken ct = default) => Task.FromResult(No(t));
    public Task<FasahResult> StatusAsync(ClearanceTxn t, CancellationToken ct = default) => Task.FromResult(No(t));
}

/// <summary>Names of lookups and users for views (one query each).</summary>
public static class TradeNames
{
    public static async Task<Dictionary<Guid, string>> LookupsAsync(FuelUpDb db, IEnumerable<Guid?> ids)
    {
        var set = ids.Where(x => x.HasValue).Select(x => x!.Value).Distinct().ToList();
        return set.Count == 0 ? [] : await db.Set<TradeLookup>().Where(l => set.Contains(l.Id)).ToDictionaryAsync(l => l.Id, l => l.Name);
    }
    public static async Task<Dictionary<Guid, string>> UsersAsync(FuelUpDb db, IEnumerable<Guid?> ids)
    {
        var set = ids.Where(x => x.HasValue).Select(x => x!.Value).Distinct().ToList();
        return set.Count == 0 ? [] : await db.Users.Where(u => set.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
    }
    public static async Task<Dictionary<Guid, string>> CustomersAsync(FuelUpDb db, IEnumerable<Guid?> ids)
    {
        var set = ids.Where(x => x.HasValue).Select(x => x!.Value).Distinct().ToList();
        return set.Count == 0 ? [] : await db.Customers.Where(u => set.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name);
    }
    public static string? Of(Dictionary<Guid, string> d, Guid? id) => id is { } v && d.TryGetValue(v, out var n) ? n : null;

    /// <summary>A lookup id must exist and be of the expected kind (null passes).</summary>
    public static async Task<TradeLookup?> EnsureAsync(FuelUpDb db, Guid? id, string kind, string label)
    {
        if (id is not { } v) return null;
        return await db.Set<TradeLookup>().FirstOrDefaultAsync(l => l.Id == v && l.Kind == kind) ?? throw new NotFoundException(label);
    }

    public static string? Clean(string? s, int max = 500) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    public static DateOnly Today(Company c) => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, CompanySettings.Zone(c)).DateTime);
}

/// <summary>
/// Issue, cancel and collect the module invoices (<see cref="TradeInvoice"/>), and the customer statement. Issue and cancel are approvals;
/// a collection is an edit, recorded once per client key. Each step raises its accounting event (Revenue, Reversal, Receipt).
/// </summary>
public class TradeInvoiceService(FuelUpDb db, AuditWriter audit, TradeEvents events)
{
    public static string Prefix(string module) => module switch { Modules.Customs => "CI", Modules.Shipping => "SI", Modules.Yards => "YI", _ => "TI" };
    public static string Title(string module) => module switch { Modules.Customs => "فاتورة تخليص", Modules.Shipping => "فاتورة شحن", Modules.Yards => "فاتورة تخزين", _ => "فاتورة" };
    public static string StatusLabel(TradeInvoiceStatus s) => s switch { TradeInvoiceStatus.Draft => "مسودة", TradeInvoiceStatus.Issued => "صادرة", _ => "ملغاة" };

    /// <summary>A new draft (number, totals, the company's VAT rate already applied on the lines).</summary>
    public async Task<TradeInvoice> DraftAsync(Actor a, string module, Customer customer, List<TradeInvoiceLine> lines, string sourceType, List<Guid> sourceIds, string? sourceNos,
        int paymentDays, DateOnly? periodFrom = null, DateOnly? periodTo = null, string? note = null)
    {
        if (lines.Count == 0) throw new DomainException("لا بنود مفتوحة للفوترة.");
        var c = await CompanySettings.GetAsync(db);
        for (var i = 0; i < lines.Count; i++) lines[i].No = i + 1;
        var (net, vat, pass, total) = TradeMath.Totals(lines);
        var today = TradeNames.Today(c);
        var inv = new TradeInvoice
        {
            No = await Controllers.DocNumbers.NextAsync(db, Prefix(module)), Module = module, CustomerId = customer.Id, CustomerName = customer.Name, Date = today,
            DueDate = today.AddDays(Math.Max(0, paymentDays)), Lines = lines, Currency = c.Currency, VatRate = c.VatRate, Net = net, Vat = vat, PassThrough = pass, Total = total,
            SourceType = sourceType, SourceIds = sourceIds, SourceNos = sourceNos, PeriodFrom = periodFrom, PeriodTo = periodTo, Note = note, CreatedBy = a.UserId,
        };
        db.Set<TradeInvoice>().Add(inv);
        audit.Write(a, "tradeinvoice", inv.Id, "مسودة فاتورة", $"{inv.No} · {customer.Name} · {sourceNos} · {total:0.00}");
        return inv;
    }

    public async Task<TradeInvoice> IssueAsync(Actor a, TradeInvoice inv)
    {
        TradeAccess.Approve(a, TradeAccess.SectionOf(inv.Module));
        if (inv.Status != TradeInvoiceStatus.Draft) throw new DomainException($"الفاتورة {inv.No} {StatusLabel(inv.Status)} ولا تُصدر مرة أخرى.");
        var c = await CompanySettings.GetAsync(db);
        var days = inv.DueDate is { } d ? d.DayNumber - inv.Date.DayNumber : 0;
        inv.Status = TradeInvoiceStatus.Issued; inv.IssuedAt = DateTimeOffset.UtcNow; inv.IssuedBy = a.UserId;
        inv.Date = TradeNames.Today(c); inv.DueDate = inv.Date.AddDays(Math.Max(0, days));
        await events.RaiseAsync(a, new TradeAccountingEvent
        {
            Key = $"invoice:{inv.Id}:issue", Module = inv.Module, Kind = "Revenue", SourceType = "tradeinvoice", SourceId = inv.Id, SourceNo = inv.No, Date = inv.Date,
            CustomerId = inv.CustomerId, Party = inv.CustomerName, Currency = inv.Currency,
            Lines = inv.Lines.Select(l => new TradeAccountingLine { ServiceType = l.ServiceType, Description = l.Description, Net = l.Net, VatRate = l.VatRate, Vat = l.Vat, PassThrough = l.PassThrough, RefType = l.RefType, RefId = l.RefId }).ToList(),
        });
        audit.Write(a, "tradeinvoice", inv.Id, "إصدار فاتورة", $"{inv.No} · {inv.CustomerName} · الصافي {inv.Net:0.00} · الضريبة {inv.Vat:0.00} · مصروفات {inv.PassThrough:0.00} · الإجمالي {inv.Total:0.00}");
        return inv;
    }

    /// <summary>Cancels a draft (Edit) or an issued invoice without collections (Approve: a Reversal event). Its charges and storage days are freed.</summary>
    public async Task CancelAsync(Actor a, TradeInvoice inv, string reason)
    {
        var s = TradeAccess.SectionOf(inv.Module);
        if (inv.Status == TradeInvoiceStatus.Cancelled) throw new DomainException($"الفاتورة {inv.No} ملغاة.");
        if (inv.Status == TradeInvoiceStatus.Issued) TradeAccess.Approve(a, s); else TradeAccess.Edit(a, s);
        if (inv.Paid > 0) throw new DomainException($"على الفاتورة {inv.No} تحصيلات؛ لا تُلغى.");
        if (string.IsNullOrWhiteSpace(reason)) throw new DomainException("اكتب سبب الإلغاء.");
        var wasIssued = inv.Status == TradeInvoiceStatus.Issued;
        inv.Status = TradeInvoiceStatus.Cancelled; inv.CancelledAt = DateTimeOffset.UtcNow; inv.CancelledBy = a.UserId; inv.CancelReason = reason.Trim();
        foreach (var ch in await db.Set<TradeCharge>().Where(x => x.InvoiceId == inv.Id).ToListAsync()) { ch.InvoiceId = null; if (ch.Status == ChargeStatus.Invoiced) ch.Status = ChargeStatus.Open; }
        var itemIds = inv.Lines.Where(l => l.RefType == "yarditem" && l.RefId != null).Select(l => l.RefId!.Value).Distinct().ToList();
        if (itemIds.Count > 0)
        {
            var items = await db.Set<YardItem>().Where(x => itemIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id);
            foreach (var l in inv.Lines.Where(l => l.RefType == "yarditem" && l.RefId != null && items.ContainsKey(l.RefId.Value)))
            {
                var it = items[l.RefId!.Value];
                if (l.ServiceType == "yards.storage" && it.BilledThrough == l.To) it.BilledThrough = l.PrevBilledThrough;
                if (l.ServiceType == "yards.handling-in") it.InHandlingBilled = false;
                if (l.ServiceType == "yards.handling-out") it.OutHandlingBilled = false;
            }
        }
        if (wasIssued)
            await events.RaiseAsync(a, new TradeAccountingEvent
            {
                Key = $"invoice:{inv.Id}:cancel", Module = inv.Module, Kind = "Reversal", SourceType = "tradeinvoice", SourceId = inv.Id, SourceNo = inv.No,
                Date = TradeNames.Today(await CompanySettings.GetAsync(db)), CustomerId = inv.CustomerId, Party = inv.CustomerName, Currency = inv.Currency,
                Lines = inv.Lines.Select(l => new TradeAccountingLine { ServiceType = l.ServiceType, Description = "عكس: " + l.Description, Net = -l.Net, VatRate = l.VatRate, Vat = -l.Vat, PassThrough = l.PassThrough, RefType = l.RefType, RefId = l.RefId }).ToList(),
            });
        audit.Write(a, "tradeinvoice", inv.Id, "إلغاء فاتورة", $"{inv.No} — {reason.Trim()}");
    }

    /// <summary>Records a collection (row lock on the invoice; the same client key never collects twice; never more than is due).</summary>
    public async Task<(TradeReceipt Receipt, bool Repeated)> CollectAsync(Actor a, Guid invoiceId, decimal amount, DateOnly? date, string? method, string? reference, Guid? clientId)
    {
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM trade_invoices WHERE id = {invoiceId} FOR UPDATE");
        var inv = await db.Set<TradeInvoice>().FirstOrDefaultAsync(x => x.Id == invoiceId) ?? throw new NotFoundException("الفاتورة");
        TradeAccess.Edit(a, TradeAccess.SectionOf(inv.Module));
        if (clientId is { } cid && await db.Set<TradeReceipt>().FirstOrDefaultAsync(r => r.ClientId == cid) is { } again) return (again, true);
        if (inv.Status != TradeInvoiceStatus.Issued) throw new DomainException("التحصيل على فاتورة صادرة فقط.");
        amount = TradeMath.Round(amount);
        var due = TradeMath.Round(inv.Total - inv.Paid);
        if (amount <= 0) throw new DomainException("مبلغ التحصيل يجب أن يكون أكبر من صفر.");
        if (amount > due) throw new DomainException($"المتبقي على الفاتورة {inv.No} هو {due:0.00} فقط.");
        var c = await CompanySettings.GetAsync(db);
        var r = new TradeReceipt { InvoiceId = inv.Id, CustomerId = inv.CustomerId, Amount = amount, Date = date ?? TradeNames.Today(c), Method = TradeNames.Clean(method, 40), Ref = TradeNames.Clean(reference, 80), ClientId = clientId, CreatedBy = a.UserId };
        db.Set<TradeReceipt>().Add(r);
        inv.Paid = TradeMath.Round(inv.Paid + amount);
        await events.RaiseAsync(a, new TradeAccountingEvent
        {
            Key = $"receipt:{r.Id}", Module = inv.Module, Kind = "Receipt", SourceType = "tradereceipt", SourceId = r.Id, SourceNo = inv.No, Date = r.Date, CustomerId = inv.CustomerId,
            Party = inv.CustomerName, Currency = inv.Currency,
            Lines = [new TradeAccountingLine { ServiceType = $"{inv.Module}.receipt", Description = $"تحصيل الفاتورة {inv.No}" + (r.Ref is null ? "" : $" — {r.Ref}"), Net = amount, RefType = "tradeinvoice", RefId = inv.Id }],
        });
        audit.Write(a, "tradeinvoice", inv.Id, "تحصيل", $"{inv.No} · {amount:0.00} · المتبقي {TradeMath.Round(inv.Total - inv.Paid):0.00}" + (r.Ref is null ? "" : $" · {r.Ref}"));
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return (r, false);
    }

    public static object View(TradeInvoice i, DateOnly today) => new
    {
        i.Id, i.No, i.Module, title = Title(i.Module), i.CustomerId, i.CustomerName, i.Date, i.DueDate, i.Status, statusLabel = StatusLabel(i.Status), i.Currency, i.VatRate,
        i.Net, i.Vat, i.PassThrough, i.Total, i.Paid, remaining = i.Status == TradeInvoiceStatus.Issued ? TradeMath.Round(i.Total - i.Paid) : 0m,
        overdueDays = i.Status == TradeInvoiceStatus.Issued && i.Total > i.Paid && i.DueDate is { } d && d < today ? today.DayNumber - d.DayNumber : 0,
        i.SourceType, i.SourceIds, i.SourceNos, i.PeriodFrom, i.PeriodTo, i.Note, i.CreatedAt, i.IssuedAt, i.CancelledAt, i.CancelReason, lines = i.Lines,
    };

    /// <summary>
    /// «كشف حساب العميل»: the opening balance, then every issued invoice (debit) and collection (credit) by date with the running balance.
    /// One module or all trade modules.
    /// </summary>
    public async Task<object> StatementAsync(Guid customerId, string? module, DateOnly? from, DateOnly? to)
    {
        var cust = await db.Customers.FirstOrDefaultAsync(c => c.Id == customerId) ?? throw new NotFoundException("العميل");
        var openings = await db.Set<TradeOpening>().Where(o => o.PartyType == "customer" && o.PartyId == customerId && (module == null || o.Module == module)).ToListAsync();
        var invs = await db.Set<TradeInvoice>().Where(i => i.CustomerId == customerId && i.Status == TradeInvoiceStatus.Issued && (module == null || i.Module == module)).ToListAsync();
        var invIds = invs.Select(i => i.Id).ToList();
        var recs = await db.Set<TradeReceipt>().Where(r => invIds.Contains(r.InvoiceId)).ToListAsync();
        var byInv = invs.ToDictionary(i => i.Id);
        var moves = invs.Select(i => (Date: i.Date, Kind: "invoice", Ref: i.No, Text: $"{Title(i.Module)} {i.No}" + (i.SourceNos is null ? "" : $" ({i.SourceNos})"), Debit: i.Total, Credit: 0m, Id: i.Id))
            .Concat(recs.Select(r => (Date: r.Date, Kind: "receipt", Ref: byInv[r.InvoiceId].No, Text: $"تحصيل {byInv[r.InvoiceId].No}" + (r.Ref is null ? "" : $" — {r.Ref}"), Debit: 0m, Credit: r.Amount, Id: r.InvoiceId)))
            .OrderBy(m => m.Date).ThenBy(m => m.Kind == "invoice" ? 0 : 1).ToList();
        var opening = openings.Sum(o => o.Amount) + moves.Where(m => from is { } f && m.Date < f).Sum(m => m.Debit - m.Credit);
        var bal = opening;
        var rows = new List<object>();
        var shown = moves.Where(m => (from is not { } f || m.Date >= f) && (to is not { } t || m.Date <= t)).ToList();
        foreach (var m in shown)
        {
            bal += m.Debit - m.Credit;
            rows.Add(new { date = m.Date, kind = m.Kind, reference = m.Ref, text = m.Text, debit = m.Debit, credit = m.Credit, balance = TradeMath.Round(bal), invoiceId = m.Id });
        }
        return new
        {
            customer = new { cust.Id, cust.Name, cust.Site }, module, from, to, opening = TradeMath.Round(opening),
            debit = TradeMath.Round(shown.Sum(m => m.Debit)), credit = TradeMath.Round(shown.Sum(m => m.Credit)),
            closing = TradeMath.Round(bal), rows,
        };
    }

    /// <summary>«أرصدة العملاء»: opening + issued − collected per customer of the module(s), with the overdue part and aging buckets by due date.</summary>
    public async Task<List<BalanceRow>> BalancesAsync(string? module, DateOnly today)
    {
        var openings = await db.Set<TradeOpening>().Where(o => o.PartyType == "customer" && (module == null || o.Module == module)).ToListAsync();
        var invs = await db.Set<TradeInvoice>().Where(i => i.Status == TradeInvoiceStatus.Issued && (module == null || i.Module == module)).ToListAsync();
        var ids = invs.Select(i => i.CustomerId).Concat(openings.Select(o => o.PartyId)).Distinct().ToList();
        var names = await db.Customers.Where(c => ids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.Name);
        return ids.Select(id =>
        {
            var mine = invs.Where(i => i.CustomerId == id).ToList();
            var open = openings.Where(o => o.PartyId == id).Sum(o => o.Amount);
            decimal Bucket(int lo, int hi) => TradeMath.Round(mine.Where(i => i.Total > i.Paid).Where(i => { var d = i.DueDate is { } x ? today.DayNumber - x.DayNumber : 0; return d >= lo && d <= hi; }).Sum(i => i.Total - i.Paid));
            var invoiced = mine.Sum(i => i.Total); var paid = mine.Sum(i => i.Paid);
            return new BalanceRow(id, names.GetValueOrDefault(id, "—"), TradeMath.Round(open), TradeMath.Round(invoiced), TradeMath.Round(paid), TradeMath.Round(open + invoiced - paid),
                Bucket(int.MinValue, 0), Bucket(1, 30), Bucket(31, 60), Bucket(61, 90), Bucket(91, int.MaxValue), mine.Count(i => i.Total > i.Paid));
        }).Where(r => r.Balance != 0 || r.Invoiced != 0).OrderByDescending(r => r.Balance).ToList();
    }
}

public sealed record BalanceRow(Guid CustomerId, string Customer, decimal Opening, decimal Invoiced, decimal Collected, decimal Balance,
    decimal NotDue, decimal D1_30, decimal D31_60, decimal D61_90, decimal D90Plus, int OpenInvoices);
