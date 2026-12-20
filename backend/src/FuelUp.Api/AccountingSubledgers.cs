using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

// «المحاسبة والمالية» — sub-ledgers: open documents of a party, allocating money to them (one Payment row per document, so the invoice register,
// the aging reports and the bill «المسدد» keep working), receipt / payment / transfer vouchers, customer credit limits.

/// <summary>An open document of a party: a customer invoice, a carrier / supplier bill or a driver allowance, with what is left.</summary>
public record OpenDoc(string DocType, Guid DocId, string DocNo, DateOnly Date, DateOnly Due, decimal Total, decimal Paid, decimal Outstanding, int DaysOverdue, string? Ref);

public record AllocInput(string DocType, Guid DocId, decimal Amount);

public class Subledger(FuelUpDb db)
{
    /// <summary>Open documents of a party, oldest due first (the order of automatic allocation).</summary>
    public async Task<List<OpenDoc>> OpenDocsAsync(PartyKind kind, Guid? partyId, string? partyName, CancellationToken ct = default)
    {
        var today = ContractsController.Today();
        var list = new List<OpenDoc>();
        switch (kind)
        {
            case PartyKind.Customer when partyId is { } c:
                var rows = await InvoiceBook.RowsAsync(db, db.Invoices.Where(i => i.Status == InvoiceStatus.Issued && i.CustomerId == c), 5000, ct);
                list.AddRange(rows.Where(r => r.Outstanding > 0).Select(r => new OpenDoc("invoice", r.Inv.Id, r.Inv.No, r.Inv.IssueDate ?? Ksa.Day(r.Inv.IssuedAt ?? r.Inv.CreatedAt),
                    r.Due ?? today, r.Inv.Total + r.Notes, r.Collected, r.Outstanding, r.DaysOverdue, r.OrderNo)));
                break;
            case PartyKind.Carrier or PartyKind.Supplier:
                var q = db.CarrierBills.Where(b => b.Status == BillStatus.Approved && b.Paid < b.Total);
                q = partyId is { } k ? q.Where(b => b.CarrierId == k) : q.Where(b => b.CarrierId == null && b.PartyName == partyName);
                foreach (var b in await q.ToListAsync(ct))
                {
                    var due = b.DueDate ?? b.Date;
                    list.Add(new OpenDoc("bill", b.Id, b.No, b.Date, due, b.Total, b.Paid, b.Total - b.Paid, Math.Max(0, Aging.DaysPast(due, today)), b.SupplierInvoiceNo));
                }
                break;
            case PartyKind.Driver when partyId is { } d:
                foreach (var x in await db.DriverAllowances.Where(x => x.DriverId == d && x.Status == ApprovalState.Approved && x.Paid < x.Amount).ToListAsync(ct))
                {
                    var on = Ksa.Day(x.DecidedAt ?? x.CreatedAt);
                    list.Add(new OpenDoc("allowance", x.Id, x.TripNo, on, on, x.Amount, x.Paid, x.Amount - x.Paid, Math.Max(0, Aging.DaysPast(on, today)), null));
                }
                break;
        }
        return list.OrderBy(x => x.Due).ThenBy(x => x.Date).ThenBy(x => x.DocNo).ToList();
    }

    /// <summary>«التخصيص الآلي حسب الاستحقاق»: fills the oldest due documents first.</summary>
    public static List<AllocInput> AutoAllocate(IEnumerable<OpenDoc> docs, decimal amount)
    {
        var res = new List<AllocInput>(); var left = amount;
        foreach (var d in docs)
        {
            if (left <= 0) break;
            var a = Math.Min(left, d.Outstanding);
            res.Add(new AllocInput(d.DocType, d.DocId, a)); left -= a;
        }
        return res;
    }

    /// <summary>Checks allocations against the party's open documents (each ≤ what is left, total ≤ the amount); returns them with their numbers.</summary>
    public async Task<List<(AllocInput A, OpenDoc Doc)>> CheckAsync(PartyKind kind, Guid? partyId, string? partyName, decimal amount, IEnumerable<AllocInput> allocs, CancellationToken ct = default)
    {
        var open = (await OpenDocsAsync(kind, partyId, partyName, ct)).ToDictionary(d => (d.DocType, d.DocId));
        var list = allocs.Where(a => a.Amount != 0).GroupBy(a => (a.DocType, a.DocId)).Select(g => new AllocInput(g.Key.DocType, g.Key.DocId, JournalRules.R(g.Sum(x => x.Amount)))).ToList();
        foreach (var a in list) if (!open.ContainsKey((a.DocType, a.DocId))) throw new DomainException("مستند التخصيص ليس من المستندات المفتوحة لهذا الطرف (أو سُدّد بالكامل).");
        AllocationRules.Validate(amount, list.Select(a => (open[(a.DocType, a.DocId)].DocNo, a.Amount, open[(a.DocType, a.DocId)].Outstanding)));
        return list.Select(a => (a, open[(a.DocType, a.DocId)])).ToList();
    }

    /// <summary>Records the money on the document: a Payment row (and the bill's / allowance's «المسدد»). The GL entry is the caller's.</summary>
    public async Task<Payment> ApplyAsync(Actor a, string docType, Guid docId, string docNo, decimal amount, DateOnly date, string method, string? reference, string note, CancellationToken ct = default)
    {
        var kind = docType;
        var p = new Payment { Kind = kind, DocId = docId, DocNo = docNo, Amount = amount, Date = date, Method = method, Ref = reference, Note = note, CreatedBy = a.UserId };
        db.Payments.Add(p);
        if (docType == "bill") { var b = await db.CarrierBills.FirstAsync(x => x.Id == docId, ct); b.Paid += amount; }
        else if (docType == "allowance") { var x = await db.DriverAllowances.FirstAsync(r => r.Id == docId, ct); x.Paid += amount; }
        return p;
    }

    /// <summary>The party's name for a voucher / cheque (customer, carrier or driver from the master; supplier and others as typed).</summary>
    public async Task<string> PartyNameAsync(PartyKind kind, Guid? id, string? name, CancellationToken ct = default) => kind switch
    {
        PartyKind.Customer when id is { } c => await db.Customers.Where(x => x.Id == c).Select(x => x.Name).FirstOrDefaultAsync(ct) ?? throw new NotFoundException("العميل"),
        PartyKind.Carrier when id is { } c => await db.Carriers.Where(x => x.Id == c).Select(x => x.Name).FirstOrDefaultAsync(ct) ?? throw new NotFoundException("الناقل"),
        PartyKind.Driver when id is { } c => await db.Drivers.Where(x => x.Id == c).Select(x => x.Name).FirstOrDefaultAsync(ct) ?? throw new NotFoundException("السائق"),
        PartyKind.Customer or PartyKind.Carrier or PartyKind.Driver => throw new DomainException("حدّد الطرف."),
        _ => string.IsNullOrWhiteSpace(name) ? throw new DomainException("اكتب اسم الطرف.") : name.Trim(),
    };

    public static string KindLabel(PartyKind k) => k switch
    {
        PartyKind.Customer => "عميل", PartyKind.Carrier => "ناقل", PartyKind.Supplier => "مورد", PartyKind.Driver => "سائق / موظف", _ => "أخرى",
    };
}

/// <summary>«حد الائتمان»: the customer's exposure (outstanding issued invoices) against the limit.</summary>
public static class CreditCheck
{
    public record Result(decimal? Limit, decimal Exposure, bool Over, bool Block, string? Category, string? Region);

    public static async Task<Result> OfAsync(FuelUpDb db, Guid customerId, decimal extra = 0, CancellationToken ct = default)
    {
        var c = await db.CustomerCredits.AsNoTracking().FirstOrDefaultAsync(x => x.CustomerId == customerId, ct);
        var rows = await InvoiceBook.RowsAsync(db, db.Invoices.Where(i => i.Status == InvoiceStatus.Issued && i.CustomerId == customerId), 5000, ct);
        var exposure = rows.Sum(r => r.Outstanding) + extra;
        var over = c?.CreditLimit is { } l && exposure > l;
        return new Result(c?.CreditLimit, exposure, over, c?.Block == true, c?.Category, c?.Region);
    }

    /// <summary>Before issuing an invoice: refuses when the limit blocks, else returns a warning to audit (null when within the limit).</summary>
    public static async Task<string?> GuardAsync(FuelUpDb db, Guid customerId, decimal total, string customerName, CancellationToken ct = default)
    {
        if (!await db.CustomerCredits.AnyAsync(x => x.CustomerId == customerId && x.CreditLimit != null, ct)) return null;
        var r = await OfAsync(db, customerId, total, ct);
        if (!r.Over) return null;
        var msg = $"تجاوز حد الائتمان للعميل {customerName}: الرصيد بعد الفاتورة {r.Exposure:#,0.00} والحد {r.Limit:#,0.00}.";
        if (r.Block) throw new DomainException(msg + " الحد مانع: سدّد أو ارفع الحد قبل الإصدار.");
        return msg;
    }
}

/// <summary>«سندات القبض والصرف والتحويل»: records, allocates and posts vouchers.</summary>
public class VoucherService(FuelUpDb db, AuditWriter audit, PostingEngine engine)
{
    public Subledger Sub { get; } = new(db);

    public static string Prefix(VoucherKind k) => k switch { VoucherKind.Receipt => "RV", VoucherKind.Payment => "PV", _ => "TV" };
    public static string Label(VoucherKind k) => k switch { VoucherKind.Receipt => "سند قبض", VoucherKind.Payment => "سند صرف", _ => "سند تحويل" };
    public static string Label(VoucherStatus s) => s switch
    {
        VoucherStatus.Draft => "مسودة", VoucherStatus.Approved => "معتمد — بانتظار الصرف", VoucherStatus.Posted => "مرحّل", VoucherStatus.Cancelled => "ملغى", _ => s.ToString(),
    };

    /// <summary>Applies the voucher's allocations to their documents and posts it (one entry: bank against the documents and the unallocated rest).</summary>
    public async Task<JournalEntry?> PostAsync(Actor a, Voucher v, CancellationToken ct = default)
    {
        if (v.Allocations.Count > 0)
        {
            var check = await Sub.CheckAsync(v.PartyKind, v.PartyId, v.PartyName, v.Amount, v.Allocations.Select(x => new AllocInput(x.DocType, x.DocId, x.Amount)), ct);
            foreach (var al in v.Allocations)
            {
                var doc = check.First(c => c.A.DocType == al.DocType && c.A.DocId == al.DocId).Doc;
                al.DocNo = doc.DocNo; al.Date = v.Date;
                var p = await Sub.ApplyAsync(a, al.DocType, al.DocId, al.DocNo, al.Amount, v.Date, "voucher", v.No, $"{Label(v.Kind)} {v.No}", ct);
                al.PaymentId = p.Id;
                audit.Write(a, al.DocType switch { "invoice" => "invoice", "bill" => "carrierBill", _ => "trip" }, al.DocId, v.Kind == VoucherKind.Receipt ? "تحصيل" : "سداد",
                    $"{al.DocNo} · {al.Amount:#,0.00} · {Label(v.Kind)} {v.No}");
            }
        }
        v.Status = VoucherStatus.Posted; v.PostedAt = DateTimeOffset.UtcNow; v.PostedBy = a.UserId;
        var e = await engine.PostAsync(a, await engine.VoucherAsync(v, ct), false, ct);
        audit.Write(a, "voucher", v.Id, "ترحيل السند", $"{Label(v.Kind)} {v.No} · {v.Amount:#,0.00} · {v.PartyName}" + (e is null ? "" : $" · القيد {e.No}"));
        return e;
    }

    /// <summary>Allocates part of a posted voucher's unallocated amount (an advance) to open documents later — its own entry (advances ↔ AR / AP).</summary>
    public async Task<List<JournalEntry>> AllocateLaterAsync(Actor a, Voucher v, List<AllocInput> allocs, DateOnly date, CancellationToken ct = default)
    {
        if (v.Status != VoucherStatus.Posted) throw new DomainException("يُخصَّص السند المرحّل فقط.");
        if (v.Kind == VoucherKind.Transfer || v.ExpenseAccountId != null) throw new DomainException("هذا السند ليس دفعة مقدمة لطرف.");
        var free = v.Amount - v.Allocations.Sum(x => x.Amount);
        if (free <= 0) throw new DomainException("لا رصيد غير مخصص في السند.");
        var check = await Sub.CheckAsync(v.PartyKind, v.PartyId, v.PartyName, free, allocs, ct);
        var res = new List<JournalEntry>();
        foreach (var (al, doc) in check)
        {
            var row = new VoucherAllocation { VoucherId = v.Id, DocType = al.DocType, DocId = al.DocId, DocNo = doc.DocNo, Amount = al.Amount, Later = true, Date = date, CreatedBy = a.UserId };
            var p = await Sub.ApplyAsync(a, al.DocType, al.DocId, doc.DocNo, al.Amount, date, "advance-allocation", v.No, $"تخصيص من {Label(v.Kind)} {v.No}", ct);
            row.PaymentId = p.Id;
            v.Allocations.Add(row); db.VoucherAllocations.Add(row);
            if (await engine.PostAsync(a, await engine.AllocationAsync(row, v, ct), false, ct) is { } e) res.Add(e);
            audit.Write(a, "voucher", v.Id, "تخصيص دفعة مقدمة", $"{v.No} → {doc.DocNo} · {al.Amount:#,0.00}");
        }
        return res;
    }

    public static object View(Voucher v, Dictionary<Guid, string> banks, Dictionary<Guid, string>? users = null) => new
    {
        v.Id, v.No, kind = v.Kind, kindLabel = Label(v.Kind), status = v.Status, statusLabel = Label(v.Status), v.Date, v.BankAccountId, bank = banks.GetValueOrDefault(v.BankAccountId),
        v.ToBankAccountId, toBank = v.ToBankAccountId is { } tb ? banks.GetValueOrDefault(tb) : null, partyKind = v.PartyKind, partyKindLabel = Subledger.KindLabel(v.PartyKind), v.PartyId, v.PartyName,
        v.Amount, allocated = v.Allocations.Sum(x => x.Amount), unallocated = v.Amount - v.Allocations.Sum(x => x.Amount), v.ExpenseAccountId, v.TripId, v.VehicleId, v.ContractId, v.Method, v.Ref, v.Memo,
        v.CreatedAt, createdBy = users?.GetValueOrDefault(v.CreatedBy), v.ApprovedAt, approvedBy = v.ApprovedBy is { } ab ? users?.GetValueOrDefault(ab) : null, v.PostedAt,
        allocations = v.Allocations.OrderBy(x => x.CreatedAt).Select(x => new { x.Id, x.DocType, x.DocId, x.DocNo, x.Amount, x.Later, x.Date, link = Acct.Link(x.DocType, x.DocId) }),
    };
}

/// <summary>The e-mail hook for statements and reports (no provider in FuelUp yet: the default sends nothing and says so).</summary>
public interface IStatementMailer
{
    bool Enabled { get; }
    Task SendAsync(string to, string subject, string body, IReadOnlyList<(string Name, byte[] Bytes, string ContentType)> attachments, CancellationToken ct = default);
}

public sealed class NoStatementMailer : IStatementMailer
{
    public bool Enabled => false;
    public Task SendAsync(string to, string subject, string body, IReadOnlyList<(string Name, byte[] Bytes, string ContentType)> attachments, CancellationToken ct = default) =>
        throw new DomainException("لا يوجد مزود بريد مربوط بفيول آب بعد؛ نزّل الملف وأرسله يدويًا.");
}

/// <summary>«التفقيط»: an amount in Arabic words for vouchers and cheques (riyals and halalas), up to the billions.</summary>
public static class AmountWords
{
    private static readonly string[] Ones = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة", "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر",
        "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر"];
    private static readonly string[] Tens = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
    private static readonly string[] Hundreds = ["", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"];

    private static string Below1000(int n)
    {
        var parts = new List<string>();
        if (n >= 100) { parts.Add(Hundreds[n / 100]); n %= 100; }
        if (n >= 20) parts.Add(n % 10 == 0 ? Tens[n / 10] : $"{Ones[n % 10]} و{Tens[n / 10]}");
        else if (n > 0) parts.Add(Ones[n]);
        return string.Join(" و", parts);
    }

    private static string Scale(long n, string one, string two, string few, string many)
    {
        if (n == 1) return one;
        if (n == 2) return two;
        var w = Below1000((int)n);
        return n % 100 is >= 3 and <= 10 ? $"{w} {few}" : $"{w} {many}";
    }

    public static string Words(long n)
    {
        if (n == 0) return "صفر";
        var parts = new List<string>();
        var b = n / 1_000_000_000; n %= 1_000_000_000;
        var m = n / 1_000_000; n %= 1_000_000;
        var t = n / 1000; n %= 1000;
        if (b > 0) parts.Add(Scale(b, "مليار", "ملياران", "مليارات", "مليار"));
        if (m > 0) parts.Add(Scale(m, "مليون", "مليونان", "ملايين", "مليون"));
        if (t > 0) parts.Add(Scale(t, "ألف", "ألفان", "آلاف", "ألف"));
        if (n > 0) parts.Add(Below1000((int)n));
        return string.Join(" و", parts);
    }

    /// <summary>«فقط ألف ومائتان وخمسون ريالًا سعوديًا و50 هللة لا غير».</summary>
    public static string Sar(decimal amount)
    {
        amount = Math.Round(Math.Abs(amount), 2);
        var riyals = (long)Math.Floor(amount);
        var halalas = (int)Math.Round((amount - riyals) * 100);
        var s = $"فقط {Words(riyals)} ريال سعودي";
        if (halalas > 0) s += $" و{Words(halalas)} هللة";
        return s + " لا غير";
    }
}
