using System.ComponentModel.DataAnnotations;
using System.Globalization;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «المحاسبة والمالية» (docs/ACCOUNTING.md): set-up, chart of accounts, fiscal years and periods, the general journal, account mappings, the posting
// engine's pending list and opening balances. Reading: Accounting: View. Drafts: Accounting: Edit. Review / approve / post / pay / close: their own sections.

public record AcctSetupInput(DateOnly PostingFrom, [Range(1, 12)] int YearStartMonth = 1);
public record AcctSettingsInput(bool AutoPost, bool SeparateDuties, DateOnly? PostingFrom);
public record AccountInput([Required, StringLength(20, MinimumLength = 1)] string Code, [Required, StringLength(150, MinimumLength = 2)] string Name, AccountType Type, Guid? ParentId,
    bool IsPostable = true, [StringLength(20)] string? Control = null, bool IsActive = true, [StringLength(300)] string? Description = null, NormalBalance? Normal = null);
public record PeriodStatusInput(PeriodStatus Status, [StringLength(300)] string? Note);
public record YearInput(DateOnly Start);
public record JLineInput(Guid AccountId, [Range(typeof(decimal), "0", "1000000000")] decimal Debit, [Range(typeof(decimal), "0", "1000000000")] decimal Credit, [StringLength(300)] string? Memo,
    Guid? CustomerId = null, Guid? CarrierId = null, Guid? DriverId = null, [StringLength(150)] string? PartyName = null, Guid? VehicleId = null, Guid? TripId = null, Guid? ContractId = null,
    Guid? EquipmentId = null, [StringLength(10)] string? TaxCode = null, List<SplitInput>? Split = null);
/// <summary>«توزيع السطر على مراكز التكلفة»: the line's amount split by percentage over projects / trucks (the percentages total 100).</summary>
public record SplitInput(Guid? ContractId, Guid? VehicleId, [Range(typeof(decimal), "0.01", "100")] decimal Pct);
/// <summary>A manual entry; with <see cref="Currency"/> other than SAR the line amounts are in that currency and converted at <see cref="Rate"/> (SAR per unit).</summary>
public record JournalInput(DateOnly Date, [Required, StringLength(500, MinimumLength = 3)] string Memo, [Required, MinLength(2), MaxLength(500)] List<JLineInput> Lines,
    [StringLength(3)] string? Currency = null, decimal? Rate = null);
public record MoveInput([StringLength(500)] string? Note);
public record ReverseInput(DateOnly? Date, [Required, StringLength(500, MinimumLength = 3)] string Reason);
public record MappingInput([Required] Dictionary<string, Guid> Map);
public record PostItem([Required] string Type, Guid Id);
public record PostItemsInput([Required, MinLength(1), MaxLength(500)] List<PostItem> Items);

public static class Acct
{
    /// <summary>Lines of posted entries with their entry's date, number, memo and source (a class with init members so EF translates later operators).</summary>
    public class PL
    {
        public Guid Id { get; init; }
        public Guid EntryId { get; init; }
        public string No { get; init; } = "";
        public DateOnly Date { get; init; }
        public string Memo { get; init; } = "";
        public JournalKind Kind { get; init; }
        public string? SourceType { get; init; }
        public Guid? SourceId { get; init; }
        public string? SourceNo { get; init; }
        public Guid AccountId { get; init; }
        public decimal Debit { get; init; }
        public decimal Credit { get; init; }
        public string? LineMemo { get; init; }
        public Guid? CustomerId { get; init; }
        public Guid? CarrierId { get; init; }
        public Guid? DriverId { get; init; }
        public string? PartyName { get; init; }
        public Guid? VehicleId { get; init; }
        public Guid? TripId { get; init; }
        public Guid? ContractId { get; init; }
        public string? DocType { get; init; }
        public Guid? DocId { get; init; }
        public string? DocNo { get; init; }
        public string? TaxCode { get; init; }
        public Guid? EquipmentId { get; init; }
    }

    public static IQueryable<PL> Posted(FuelUpDb db) =>
        from l in db.JournalLines
        join e in db.JournalEntries on l.EntryId equals e.Id
        where e.Status == JournalStatus.Posted
        select new PL
        {
            Id = l.Id,
            EntryId = e.Id,
            No = e.No,
            Date = e.Date,
            Memo = e.Memo,
            Kind = e.Kind,
            SourceType = e.SourceType,
            SourceId = e.SourceId,
            SourceNo = e.SourceNo,
            AccountId = l.AccountId,
            Debit = l.Debit,
            Credit = l.Credit,
            LineMemo = l.Memo,
            CustomerId = l.CustomerId,
            CarrierId = l.CarrierId,
            DriverId = l.DriverId,
            PartyName = l.PartyName,
            VehicleId = l.VehicleId,
            TripId = l.TripId,
            ContractId = l.ContractId,
            DocType = l.DocType,
            DocId = l.DocId,
            DocNo = l.DocNo,
            TaxCode = l.TaxCode,
            EquipmentId = l.EquipmentId,
        };

    public static async Task<Dictionary<Guid, string>> NamesAsync(FuelUpDb db, IEnumerable<Guid?> ids)
    {
        var l = ids.Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        return await db.Users.Where(u => l.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
    }

    /// <summary>Names of the parties and dimensions of a set of lines (customer, carrier, driver, truck, trip, project).</summary>
    public static async Task<Func<Guid?, Guid?, Guid?, string?, string?>> PartyNamesAsync(FuelUpDb db, IEnumerable<(Guid? C, Guid? K, Guid? D)> keys)
    {
        var k = keys.ToList();
        var cs = k.Where(x => x.C != null).Select(x => x.C!.Value).Distinct().ToList();
        var ks = k.Where(x => x.K != null).Select(x => x.K!.Value).Distinct().ToList();
        var ds = k.Where(x => x.D != null).Select(x => x.D!.Value).Distinct().ToList();
        var c = await db.Customers.Where(x => cs.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.Name);
        var r = await db.Carriers.Where(x => ks.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.Name);
        var d = await db.Drivers.Where(x => ds.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.Name);
        return (ci, ki, di, pn) => ci is { } a ? c.GetValueOrDefault(a) : ki is { } b ? r.GetValueOrDefault(b) : di is { } e ? d.GetValueOrDefault(e) : pn;
    }

    /// <summary>The page of the dashboard a source opens on (drill-down from any number to its document).</summary>
    public static string? Link(string? type, Guid? id, Guid? tripId = null) => (type, id) switch
    {
        ("invoice", { } i) => $"/invoices/{i}", ("bill", { } i) => $"/carrier-bills?open={i}", ("allowance", _) => "/allowances",
        ("note", { } i) => $"/accounting/notes/{i}", ("voucher", { } i) => $"/accounting/vouchers/{i}", ("allocation", _) => null,
        ("charge", _) or ("cost", _) => tripId is { } t ? $"/trips/{t}" : "/costs", ("journal", { } i) => $"/accounting/journal/{i}",
        ("cheque", { } i) => $"/accounting/cheques?open={i}", ("custody", { } i) => $"/accounting/cash-custody?open={i}", ("asset", { } i) => $"/accounting/assets?open={i}",
        ("payroll", { } i) => $"/hr/payroll/{i}", ("loan", _) => "/hr/payroll/adjustments", ("eos", _) => "/hr/eos",
        ("tradeinvoice" or "trade-invoice", { } i) => $"/trade/invoices/{i}", ("trade-payreq", _) => "/customs/payment-requests", ("wsinvoice" or "inventory-wsjob", { } i) => $"/workshop/jobs/{i}",
        ("inventory-grn", { } i) => $"/purchasing/receipts/{i}", ("inventory-invoice-match", _) => "/purchasing/matches", ("inventory-landed-cost", _) => "/purchasing/landed-costs",
        ("inventory-purchase-return", _) => "/purchasing/returns", ("inventory-issue", { } i) => $"/inventory/issues/{i}", ("inventory-transfer", { } i) => $"/inventory/transfers/{i}",
        ("inventory-adjustment", { } i) => $"/inventory/adjustments/{i}", ("trade-charge", _) or ("trade-receipt", _) or ("tradereceipt", _) => null,
        _ => null,
    };

    public static string SourceLabel(string? type) => type switch
    {
        "invoice" => "فاتورة عميل", "note" => "إشعار دائن/مدين", "bill" => "فاتورة ناقل/مورد", "allowance" => "رد سائق", "payment" => "تحصيل/سداد", "voucher" => "سند",
        "allocation" => "تخصيص دفعة مقدمة", "charge" => "رسوم رحلة", "cost" => "تكلفة تشغيل", "opening" => "أرصدة افتتاحية", "journal" => "قيد", "cheque" => "شيك",
        "payroll" => "مسير رواتب", "loan" => "سلفة / قرض موظف", "eos" => "مخالصة نهاية خدمة",
        "trade-invoice" or "tradeinvoice" => "فاتورة تجارة (تخليص / شحن / تخزين)", "trade-receipt" or "tradereceipt" => "تحصيل فاتورة تجارة", "trade-payreq" => "طلب صرف نيابة عن العميل",
        "trade-charge" => "تكلفة وكيل / خط ملاحي",
        "wsinvoice" or "inventory-wsjob" => "مركز الخدمة (فاتورة / قطع)", "inventory-grn" => "سند استلام مشتريات", "inventory-invoice-match" => "فاتورة مورد مطابقة",
        "inventory-landed-cost" => "تكاليف شحن واستيراد", "inventory-purchase-return" => "مرتجع مشتريات", "inventory-issue" => "إذن صرف مخزون",
        "inventory-transfer" => "تحويل مخزون", "inventory-adjustment" => "تسوية / جرد مخزون",
        "custody" => "عهدة نقدية", "asset" => "أصل ثابت", "depreciation" => "إهلاك", "closing" => "إقفال السنة", "allocation-overhead" => "توزيع مصروفات", "revaluation" => "إعادة تقييم عملة",
        null => "يدوي", _ => type,
    };

    public static FileContentResult Xlsx(ControllerBase c, XLWorkbook wb, string name)
    {
        using var ms = new MemoryStream(); wb.SaveAs(ms);
        return c.File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"{name}-{Ksa.Day(DateTimeOffset.UtcNow):yyyyMMdd}.xlsx");
    }

    public static (DateOnly From, DateOnly To) Range(DateOnly? from, DateOnly? to)
    {
        var t = to ?? ContractsController.Today();
        return (from ?? new DateOnly(t.Year, t.Month, 1), t);
    }
}

[ApiController, Route("api/accounting"), Module(Modules.Accounting)]
public class AccountingSetupController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    /// <summary>Is accounting set up, its settings, and what the caller may do (the dashboard shows the buttons from it).</summary>
    [HttpGet("status")]
    public async Task<IActionResult> Status()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var s = await db.AcctSettings.FirstOrDefaultAsync();
        return Ok(new
        {
            initialized = s != null, settings = s is null ? null : new { s.AutoPost, s.SeparateDuties, s.PostingFrom, s.InventoryMethod, s.InitializedAt },
            counts = s is null ? null : new { accounts = await db.Accounts.CountAsync(), entries = await db.JournalEntries.CountAsync(), posted = await db.JournalEntries.CountAsync(e => e.Status == JournalStatus.Posted),
                drafts = await db.JournalEntries.CountAsync(e => e.Status != JournalStatus.Posted) },
            can = new
            {
                edit = a.Can(Section.Accounting, PermissionLevel.Edit), review = a.Can(Section.AcctReview, PermissionLevel.Edit), approve = a.Can(Section.AcctApprove, PermissionLevel.Edit),
                post = a.Can(Section.AcctPost, PermissionLevel.Edit), pay = a.Can(Section.AcctPay, PermissionLevel.Edit), close = a.Can(Section.AcctClose, PermissionLevel.Edit),
                export = a.Can(Section.Export, PermissionLevel.Edit),
            },
            roleTemplates = Permissions.FinanceTemplates.Select(t => new { key = t.Key, t.Value.Label, levels = t.Value.Levels.ToDictionary(x => x.Key.ToString(), x => x.Value.ToString()) }),
        });
    }

    /// <summary>«تهيئة المحاسبة»: the default chart, the fiscal year, mappings, tax codes, a cash box and a bank account. AcctClose: Edit.</summary>
    [HttpPost("setup")]
    public async Task<IActionResult> Setup(AcctSetupInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        var s = await AcctSetup.InitializeAsync(db, a, i.PostingFrom, i.YearStartMonth);
        audit.Write(a, "accounting", s.Id, "تهيئة المحاسبة", $"دليل الحسابات الافتراضي ({AcctDefaults.Chart.Length} حسابًا) · بداية الترحيل {i.PostingFrom:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(new { initialized = true });
    }

    [HttpPut("settings")]
    public async Task<IActionResult> Settings(AcctSettingsInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        var s = await new AcctBooks(db).RequireAsync();
        var before = $"ترحيل آلي {(s.AutoPost ? "نعم" : "لا")} · فصل المهام {(s.SeparateDuties ? "نعم" : "لا")} · بداية الترحيل {s.PostingFrom:yyyy-MM-dd}";
        (s.AutoPost, s.SeparateDuties) = (i.AutoPost, i.SeparateDuties);
        if (i.PostingFrom is { } pf && pf != s.PostingFrom)
        {
            if (await db.JournalEntries.AnyAsync(e => e.Kind == JournalKind.System)) throw new DomainException("لا تتغير بداية الترحيل بعد ترحيل قيود آلية.");
            s.PostingFrom = pf;
        }
        audit.Write(a, "accounting", s.Id, "تعديل إعدادات المحاسبة", before, before, $"ترحيل آلي {(s.AutoPost ? "نعم" : "لا")} · فصل المهام {(s.SeparateDuties ? "نعم" : "لا")} · بداية الترحيل {s.PostingFrom:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(new { s.AutoPost, s.SeparateDuties, s.PostingFrom });
    }
}

[ApiController, Route("api/accounting/accounts"), Module(Modules.Accounting)]
public class AccountsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    /// <summary>«دليل الحسابات»: every account in code order with its parent, level, type, control and posted balance.</summary>
    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var accounts = await db.Accounts.OrderBy(x => x.Code).ToListAsync();
        var bal = await Acct.Posted(db).GroupBy(l => l.AccountId).Select(g => new { g.Key, d = g.Sum(x => x.Debit), c = g.Sum(x => x.Credit) }).ToDictionaryAsync(x => x.Key);
        var used = bal.Keys.ToHashSet();
        decimal Own(Account x) => bal.TryGetValue(x.Id, out var b) ? JournalRules.Balance(x.Normal, b.d, b.c) : 0;
        var children = accounts.ToLookup(x => x.ParentId);
        decimal Roll(Account x) => x.IsPostable ? Own(x) : children[x.Id].Sum(c => c.Normal == x.Normal ? Roll(c) : -Roll(c));
        return Ok(accounts.Select(x => new
        {
            x.Id, x.Code, x.Name, type = x.Type, typeLabel = AcctDefaults.TypeLabel(x.Type), normal = x.Normal, x.ParentId, x.Level, x.IsPostable, x.Control, controlLabel = AcctDefaults.ControlLabel(x.Control),
            x.IsActive, x.System, x.Description, balance = Roll(x), used = used.Contains(x.Id),
        }));
    }

    [HttpPost]
    public async Task<IActionResult> Add(AccountInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        await new AcctBooks(db).RequireAsync();
        var code = i.Code.Trim();
        if (await db.Accounts.AnyAsync(x => x.Code == code)) throw new DomainException($"رمز الحساب {code} مستخدم.");
        var parent = i.ParentId is { } pid ? await db.Accounts.FirstOrDefaultAsync(x => x.Id == pid) ?? throw new NotFoundException("الحساب الرئيسي") : null;
        if (parent != null)
        {
            if (parent.Type != i.Type) throw new DomainException("نوع الحساب يطابق نوع الحساب الرئيسي.");
            if (await db.JournalLines.AnyAsync(l => l.AccountId == parent.Id)) throw new DomainException($"الحساب {parent.Code} عليه حركات؛ لا يصبح رئيسيًا.");
            parent.IsPostable = false;
        }
        var x = new Account { Code = code, Name = i.Name.Trim(), Type = i.Type, Normal = i.Normal ?? JournalRules.NormalOf(i.Type), ParentId = parent?.Id, Level = (parent?.Level ?? 0) + 1,
            IsPostable = i.IsPostable, Control = string.IsNullOrWhiteSpace(i.Control) ? null : i.Control, IsActive = i.IsActive, Description = i.Description?.Trim() };
        db.Accounts.Add(x);
        audit.Write(a, "account", x.Id, "إضافة حساب", $"{x.Code} {x.Name} · {AcctDefaults.TypeLabel(x.Type)}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.Code, x.Name });
    }

    /// <summary>Name, description, active, postable and control can change; code and type only while the account has no movement.</summary>
    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Edit(Guid id, AccountInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var x = await db.Accounts.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("الحساب");
        var used = await db.JournalLines.AnyAsync(l => l.AccountId == id);
        var before = $"{x.Code} {x.Name} · {(x.IsActive ? "نشط" : "موقوف")}";
        if (used && (i.Code.Trim() != x.Code || i.Type != x.Type)) throw new DomainException("الحساب عليه حركات: لا يتغير رمزه ولا نوعه.");
        if (used && !i.IsPostable && x.IsPostable) throw new DomainException("الحساب عليه حركات: لا يصبح رئيسيًا.");
        if (i.Code.Trim() != x.Code && await db.Accounts.AnyAsync(r => r.Code == i.Code.Trim())) throw new DomainException($"رمز الحساب {i.Code} مستخدم.");
        if (!i.IsActive && await db.AcctMappings.AnyAsync(m => m.AccountId == id)) throw new DomainException("الحساب مربوط بقاعدة ترحيل؛ غيّر الربط قبل إيقافه.");
        (x.Code, x.Name, x.Type, x.IsPostable, x.Control, x.IsActive, x.Description) = (i.Code.Trim(), i.Name.Trim(), i.Type, i.IsPostable, string.IsNullOrWhiteSpace(i.Control) ? null : i.Control, i.IsActive, i.Description?.Trim());
        audit.Write(a, "account", x.Id, "تعديل حساب", $"{x.Code} {x.Name}", before, $"{x.Code} {x.Name} · {(x.IsActive ? "نشط" : "موقوف")}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.Code, x.Name });
    }
}

[ApiController, Route("api/accounting/periods"), Module(Modules.Accounting)]
public class PeriodsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var years = await db.FiscalYears.OrderByDescending(y => y.Start).ToListAsync();
        var periods = (await db.FiscalPeriods.OrderBy(p => p.Start).ToListAsync()).ToLookup(p => p.YearId);
        var counts = await db.JournalEntries.GroupBy(e => e.PeriodId).Select(g => new { g.Key, n = g.Count(), drafts = g.Count(e => e.Status != JournalStatus.Posted) }).ToDictionaryAsync(x => x.Key);
        return Ok(years.Select(y => new
        {
            y.Id, y.Name, y.Start, y.End, status = y.Status, y.ClosedAt, y.ClosingEntryId,
            periods = periods[y.Id].Select(p => new { p.Id, p.No, p.Name, p.Start, p.End, status = p.Status, statusLabel = PeriodRules.Label(p.Status), p.ChangedAt, p.ChangeNote,
                entries = counts.GetValueOrDefault(p.Id)?.n ?? 0, drafts = counts.GetValueOrDefault(p.Id)?.drafts ?? 0 }),
        }));
    }

    [HttpPost("years")]
    public async Task<IActionResult> AddYear(YearInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        await new AcctBooks(db).RequireAsync();
        var end = i.Start.AddYears(1).AddDays(-1);
        if (await db.FiscalPeriods.AnyAsync(p => p.Start <= end && p.End >= i.Start)) throw new DomainException("تتداخل السنة مع سنة مالية قائمة.");
        var list = AcctBooks.CreateYear(db, i.Start);
        audit.Write(a, "fiscalYear", list[0].YearId, "فتح سنة مالية", $"{i.Start:yyyy-MM-dd} → {end:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(new { yearId = list[0].YearId });
    }

    /// <summary>Open / soft-close / close a period (AcctClose: Edit). Closing refuses while drafts are dated in it; a closed year's periods stay closed.</summary>
    [HttpPost("{id:guid}/status")]
    public async Task<IActionResult> SetStatus(Guid id, PeriodStatusInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        var p = await db.FiscalPeriods.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفترة");
        var y = await db.FiscalYears.FirstAsync(x => x.Id == p.YearId);
        if (y.Status == FiscalYearStatus.Closed) throw new DomainException($"{y.Name} مقفلة؛ لا تتغير فتراتها.");
        if (i.Status == PeriodStatus.Closed && await db.JournalEntries.AnyAsync(e => e.PeriodId == p.Id && e.Status != JournalStatus.Posted))
            throw new DomainException($"في الفترة {p.Name} قيود غير مرحّلة؛ رحّلها أو انقل تاريخها قبل الإقفال.");
        if (i.Status == PeriodStatus.Open && p.Status != PeriodStatus.Open && string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب إعادة فتح الفترة.");
        var before = PeriodRules.Label(p.Status);
        (p.Status, p.ChangedAt, p.ChangedBy, p.ChangeNote) = (i.Status, DateTimeOffset.UtcNow, a.UserId, i.Note?.Trim());
        audit.Write(a, "fiscalPeriod", p.Id, "تغيير حالة الفترة", $"{p.Name}: {before} ← {PeriodRules.Label(p.Status)}" + (i.Note is null ? "" : $" — {i.Note}"), before, PeriodRules.Label(p.Status));
        await db.SaveChangesAsync();
        return Ok(new { p.Id, status = p.Status });
    }

    /// <summary>«إقفال السنة»: every revenue and expense balance to retained earnings (one posted closing entry dated the last day), then the year and its periods closed.</summary>
    [HttpPost("years/{id:guid}/close")]
    public async Task<IActionResult> CloseYear(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        var books = new AcctBooks(db);
        var y = await db.FiscalYears.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("السنة المالية");
        if (y.Status == FiscalYearStatus.Closed) throw new DomainException("السنة مقفلة من قبل.");
        if (await db.JournalEntries.AnyAsync(e => e.Date >= y.Start && e.Date <= y.End && e.Status != JournalStatus.Posted)) throw new DomainException("في السنة قيود غير مرحّلة.");
        var accounts = await books.AccountsAsync();
        var pl = await Acct.Posted(db).Where(l => l.Date >= y.Start && l.Date <= y.End).GroupBy(l => l.AccountId).Select(g => new { g.Key, d = g.Sum(x => x.Debit), c = g.Sum(x => x.Credit) }).ToListAsync();
        var lines = new List<LineInput>();
        foreach (var x in pl.Where(x => accounts[x.Key].Type is AccountType.Revenue or AccountType.Expense && x.d != x.c))
            lines.Add(x.d > x.c ? new LineInput(x.Key, 0, x.d - x.c, "إقفال") : new LineInput(x.Key, x.c - x.d, 0, "إقفال"));
        var net = lines.Sum(l => l.Debit) - lines.Sum(l => l.Credit);
        var re = await books.MapAsync("retained_earnings");
        if (net != 0) lines.Add(net > 0 ? new LineInput(re, 0, net, "صافي ربح السنة") : new LineInput(re, -net, 0, "صافي خسارة السنة"));
        var journal = new JournalService(db, books, audit);
        if (lines.Count >= 2)
        {
            var periods = await db.FiscalPeriods.Where(p => p.YearId == y.Id).ToListAsync();
            var last = periods.OrderBy(p => p.End).Last();
            var e = await journal.NewAsync(a, y.End, $"إقفال {y.Name}", lines, JournalKind.Closing);
            (e.SourceType, e.SourceId, e.SourceEvent, e.SourceNo) = ("closing", y.Id, "close", y.Name);
            var was = last.Status; last.Status = PeriodStatus.Open;   // the closing entry itself goes into the last period
            await journal.PostAsync(a, e, true);
            last.Status = was;
            db.JournalEntries.Add(e);
            y.ClosingEntryId = e.Id;
        }
        foreach (var p in await db.FiscalPeriods.Where(p => p.YearId == y.Id).ToListAsync()) (p.Status, p.ChangedAt, p.ChangedBy) = (PeriodStatus.Closed, DateTimeOffset.UtcNow, a.UserId);
        (y.Status, y.ClosedAt, y.ClosedBy) = (FiscalYearStatus.Closed, DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "fiscalYear", y.Id, "إقفال السنة المالية", $"{y.Name} · صافي النتيجة {net:#,0.00}");
        await db.SaveChangesAsync();
        return Ok(new { y.Id, net, closingEntryId = y.ClosingEntryId });
    }
}

[ApiController, Route("api/accounting/journal"), Module(Modules.Accounting)]
public class JournalController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    private JournalService Svc => new(db, new AcctBooks(db), audit);

    /// <summary>«اليومية العامة»: entries by date, status, kind, source and text, with their totals.</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] JournalStatus? status, [FromQuery] JournalKind? kind, [FromQuery] string? q,
        [FromQuery] string? sourceType, [FromQuery] Guid? sourceId, [FromQuery] Guid? tripId)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.JournalEntries.AsQueryable();
        if (from is { } f) set = set.Where(e => e.Date >= f);
        if (to is { } t) set = set.Where(e => e.Date <= t);
        if (status is { } s) set = set.Where(e => e.Status == s);
        if (kind is { } k) set = set.Where(e => e.Kind == k);
        if (!string.IsNullOrWhiteSpace(sourceType)) set = set.Where(e => e.SourceType == sourceType);
        if (sourceId is { } sid) set = set.Where(e => e.SourceId == sid || e.Lines.Any(l => l.DocId == sid));
        if (tripId is { } tid) set = set.Where(e => e.Lines.Any(l => l.TripId == tid));
        if (!string.IsNullOrWhiteSpace(q)) { var x = q.Trim(); set = set.Where(e => e.No.Contains(x) || e.Memo.Contains(x) || (e.SourceNo != null && e.SourceNo.Contains(x))); }
        var rows = await set.OrderByDescending(e => e.Date).ThenByDescending(e => e.No).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var names = await Acct.NamesAsync(db, rows.Select(r => (Guid?)r.CreatedBy));
        var all = await set.GroupBy(e => e.Status).Select(g => new { g.Key, n = g.Count() }).ToListAsync();
        return Ok(new
        {
            rows = rows.Select(e => new
            {
                e.Id, e.No, e.Date, kind = e.Kind, kindLabel = JournalRules.Label(e.Kind), status = e.Status, statusLabel = JournalRules.Label(e.Status), e.Memo, e.TotalDebit, e.TotalCredit,
                e.SourceType, sourceLabel = Acct.SourceLabel(e.SourceType), e.SourceId, e.SourceNo, e.ReversalOfId, createdBy = names.GetValueOrDefault(e.CreatedBy), e.CreatedAt, e.PostedAt,
            }),
            tabs = all.ToDictionary(x => x.Key.ToString(), x => x.n),
        });
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var e = await db.JournalEntries.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("القيد");
        var accounts = await new AcctBooks(db).AccountsAsync();
        var party = await Acct.PartyNamesAsync(db, e.Lines.Select(l => (l.CustomerId, l.CarrierId, l.DriverId)));
        var tids = e.Lines.Where(l => l.TripId != null).Select(l => l.TripId!.Value).Distinct().ToList();
        var trips = await db.Trips.Where(t => tids.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.No);
        var vids = e.Lines.Where(l => l.VehicleId != null).Select(l => l.VehicleId!.Value).Distinct().ToList();
        var plates = await db.Vehicles.Where(v => vids.Contains(v.Id)).ToDictionaryAsync(v => v.Id, v => v.Plate);
        var kids = e.Lines.Where(l => l.ContractId != null).Select(l => l.ContractId!.Value).Distinct().ToList();
        var contracts = await db.Contracts.Where(c => kids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.No + " · " + c.Title);
        var names = await Acct.NamesAsync(db, [e.CreatedBy, e.SubmittedBy, e.ReviewedBy, e.ApprovedBy, e.PostedBy]);
        var reversedBy = await db.JournalEntries.Where(x => x.ReversalOfId == e.Id).Select(x => new { x.Id, x.No }).FirstOrDefaultAsync();
        var reversalOf = e.ReversalOfId is { } rid ? await db.JournalEntries.Where(x => x.Id == rid).Select(x => new { x.Id, x.No }).FirstOrDefaultAsync() : null;
        var period = await db.FiscalPeriods.Where(p => p.Id == e.PeriodId).Select(p => new { p.Name, status = p.Status }).FirstOrDefaultAsync();
        var auditRows = await db.Audit.Where(x => x.Entity == "journal" && x.EntityId == e.Id).OrderBy(x => x.At).ToListAsync();
        var anames = await Acct.NamesAsync(db, auditRows.Select(x => x.UserId));
        Guid? srcTrip = e.Lines.FirstOrDefault(l => l.TripId != null)?.TripId;
        return Ok(new
        {
            entry = new
            {
                e.Id, e.No, e.Date, kind = e.Kind, kindLabel = JournalRules.Label(e.Kind), status = e.Status, statusLabel = JournalRules.Label(e.Status), e.Memo, e.Currency, e.Rate, e.TotalDebit, e.TotalCredit,
                e.SourceType, sourceLabel = Acct.SourceLabel(e.SourceType), e.SourceId, e.SourceNo, e.SourceEvent, link = Acct.Link(e.SourceType, e.SourceId, srcTrip), period,
                createdBy = names.GetValueOrDefault(e.CreatedBy), e.CreatedAt, submittedBy = e.SubmittedBy is { } s1 ? names.GetValueOrDefault(s1) : null, e.SubmittedAt,
                reviewedBy = e.ReviewedBy is { } s2 ? names.GetValueOrDefault(s2) : null, e.ReviewedAt, approvedBy = e.ApprovedBy is { } s3 ? names.GetValueOrDefault(s3) : null, e.ApprovedAt,
                postedBy = e.PostedBy is { } s4 ? names.GetValueOrDefault(s4) : null, e.PostedAt, reversedBy, reversalOf,
            },
            lines = e.Lines.OrderBy(l => l.LineNo).Select(l => new
            {
                l.Id, l.LineNo, l.AccountId, code = accounts.GetValueOrDefault(l.AccountId)?.Code, account = accounts.GetValueOrDefault(l.AccountId)?.Name, l.Debit, l.Credit, l.Memo,
                party = party(l.CustomerId, l.CarrierId, l.DriverId, l.PartyName), l.CustomerId, l.CarrierId, l.DriverId, l.PartyName,
                l.TripId, tripNo = l.TripId is { } t ? trips.GetValueOrDefault(t) : null, l.VehicleId, plate = l.VehicleId is { } v ? plates.GetValueOrDefault(v) : null,
                l.ContractId, project = l.ContractId is { } k ? contracts.GetValueOrDefault(k) : null, l.DocType, l.DocId, l.DocNo, docLink = Acct.Link(l.DocType, l.DocId, l.TripId), l.TaxCode, l.Currency, l.FcAmount,
                l.Department, l.Branch,
            }),
            audit = auditRows.Select(x => new { x.At, x.Action, x.Detail, by = x.UserId is { } u ? anames.GetValueOrDefault(u) : null }),
        });
    }

    /// <summary>The entry's lines in SAR: foreign-currency amounts converted (the rounding rest on the largest line), split lines expanded.</summary>
    private async Task<(List<LineInput> Lines, string Currency, decimal Rate)> LinesAsync(JournalInput i)
    {
        var cur = string.IsNullOrWhiteSpace(i.Currency) ? "SAR" : i.Currency.Trim().ToUpperInvariant();
        decimal rate = 1;
        if (cur != "SAR")
        {
            rate = i.Rate is > 0 ? i.Rate.Value : await db.CurrencyRates.Where(r => r.Code == cur && r.From <= i.Date).OrderByDescending(r => r.From).Select(r => (decimal?)r.Rate).FirstOrDefaultAsync()
                ?? throw new DomainException($"لا سعر صرف للعملة {cur} في {i.Date:yyyy-MM-dd}: أدخل السعر أو أضفه في «العملات».");
        }
        var res = new List<LineInput>();
        foreach (var l in i.Lines)
        {
            var dr = cur == "SAR" ? l.Debit : JournalRules.R(l.Debit * rate);
            var cr = cur == "SAR" ? l.Credit : JournalRules.R(l.Credit * rate);
            var baseLine = new LineInput(l.AccountId, dr, cr, l.Memo, l.CustomerId, l.CarrierId, l.DriverId, l.PartyName, l.VehicleId, l.TripId, l.ContractId, l.EquipmentId,
                TaxCode: string.IsNullOrWhiteSpace(l.TaxCode) ? null : l.TaxCode, Currency: cur == "SAR" ? null : cur, FcAmount: cur == "SAR" ? null : l.Debit - l.Credit);
            if (l.Split is not { Count: > 0 } split) { res.Add(baseLine); continue; }
            if (split.Sum(x => x.Pct) != 100) throw new DomainException("نسب التوزيع على مراكز التكلفة مجموعها 100٪.");
            if (split.Any(x => x.ContractId is null && x.VehicleId is null)) throw new DomainException("كل جزء من التوزيع على مشروع أو شاحنة.");
            decimal doneD = 0, doneC = 0, doneF = 0;
            for (var k = 0; k < split.Count; k++)
            {
                var last = k == split.Count - 1;
                var pd = last ? dr - doneD : JournalRules.R(dr * split[k].Pct / 100); var pc = last ? cr - doneC : JournalRules.R(cr * split[k].Pct / 100);
                var pf = baseLine.FcAmount is { } fc ? (last ? fc - doneF : JournalRules.R(fc * split[k].Pct / 100)) : (decimal?)null;
                doneD += pd; doneC += pc; doneF += pf ?? 0;
                res.Add(baseLine with { Debit = pd, Credit = pc, FcAmount = pf, ContractId = split[k].ContractId ?? l.ContractId, VehicleId = split[k].VehicleId ?? l.VehicleId,
                    Memo = $"{l.Memo} ({split[k].Pct:0.##}٪)".Trim() });
            }
        }
        if (cur != "SAR")
        {
            var diff = res.Sum(x => x.Debit) - res.Sum(x => x.Credit);
            if (diff != 0 && Math.Abs(diff) <= 0.05m * res.Count)
            {
                var big = res.OrderByDescending(x => x.Debit + x.Credit).First(); var idx = res.IndexOf(big);
                res[idx] = big.Debit > 0 ? big with { Debit = big.Debit - diff } : big with { Credit = big.Credit + diff };
            }
        }
        return (res, cur, rate);
    }

    /// <summary>A manual entry as a draft (Accounting: Edit). It is checked (balanced, postable accounts, parties) already as a draft.</summary>
    [HttpPost]
    public async Task<IActionResult> Add(JournalInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var (lines, cur, rate) = await LinesAsync(i);
        var e = await Svc.NewAsync(a, i.Date, i.Memo, lines, JournalKind.Manual);
        (e.Currency, e.Rate) = (cur, rate);
        db.JournalEntries.Add(e);
        audit.Write(a, "journal", e.Id, "إنشاء قيد يدوي", $"{e.No} · {e.TotalDebit:#,0.00} · {e.Memo}");
        await db.SaveChangesAsync();
        return Ok(new { e.Id, e.No, status = e.Status });
    }

    /// <summary>Edits a draft (lines replaced). Submitted / reviewed entries go back to draft first («إعادة»).</summary>
    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Edit(Guid id, JournalInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var e = await db.JournalEntries.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("القيد");
        if (e.Status != JournalStatus.Draft || e.Kind != JournalKind.Manual) throw new DomainException("تُعدَّل مسودة القيد اليدوي فقط.");
        var (lines, cur, rate) = await LinesAsync(i);
        var fresh = await Svc.NewAsync(a, i.Date, i.Memo, lines, JournalKind.Manual);
        (e.Currency, e.Rate) = (cur, rate);
        db.JournalLines.RemoveRange(e.Lines);
        await db.SaveChangesAsync();
        e.Lines.Clear();
        foreach (var l in fresh.Lines) { l.EntryId = e.Id; e.Lines.Add(l); db.JournalLines.Add(l); }
        (e.Date, e.PeriodId, e.Memo, e.TotalDebit, e.TotalCredit) = (fresh.Date, fresh.PeriodId, fresh.Memo, fresh.TotalDebit, fresh.TotalCredit);
        audit.Write(a, "journal", e.Id, "تعديل القيد", $"{e.No} · {e.TotalDebit:#,0.00}");
        await db.SaveChangesAsync();
        return Ok(new { e.Id, e.No, status = e.Status });
    }

    [HttpPost("{id:guid}/submit")] public Task<IActionResult> Submit(Guid id, MoveInput i) => Move(id, "submit", i.Note);
    [HttpPost("{id:guid}/review")] public Task<IActionResult> Review(Guid id, MoveInput i) => Move(id, "review", i.Note);
    [HttpPost("{id:guid}/approve")] public Task<IActionResult> Approve(Guid id, MoveInput i) => Move(id, "approve", i.Note);
    [HttpPost("{id:guid}/post")] public Task<IActionResult> Post(Guid id, MoveInput i) => Move(id, "post", i.Note);
    [HttpPost("{id:guid}/return")] public Task<IActionResult> Return(Guid id, MoveInput i) => Move(id, "return", i.Note);

    private async Task<IActionResult> Move(Guid id, string action, string? note)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.Accounting)) throw new ForbiddenException();
        var e = await Svc.MoveAsync(a, id, action, note);
        await db.SaveChangesAsync();
        return Ok(new { e.Id, e.No, status = e.Status, statusLabel = JournalRules.Label(e.Status) });
    }

    [HttpPost("{id:guid}/reverse")]
    public async Task<IActionResult> Reverse(Guid id, ReverseInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var r = await Svc.ReverseAsync(a, id, i.Date, i.Reason);
        await db.SaveChangesAsync();
        return Ok(new { r.Id, r.No });
    }
}

[ApiController, Route("api/accounting/mappings"), Module(Modules.Accounting)]
public class MappingsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    /// <summary>«ربط الحسابات»: each posting rule's account (what the engine debits / credits).</summary>
    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var map = await db.AcctMappings.ToDictionaryAsync(m => m.Key, m => m.AccountId);
        var acc = await db.Accounts.ToDictionaryAsync(x => x.Id);
        return Ok(AcctDefaults.Mappings.Select(m => new
        {
            m.Key, m.Label, accountId = map.GetValueOrDefault(m.Key), code = map.TryGetValue(m.Key, out var id) ? acc.GetValueOrDefault(id)?.Code : null,
            name = map.TryGetValue(m.Key, out var id2) ? acc.GetValueOrDefault(id2)?.Name : null,
        }));
    }

    [HttpPut]
    public async Task<IActionResult> Save(MappingInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        await new AcctBooks(db).RequireAsync();
        var acc = await db.Accounts.ToDictionaryAsync(x => x.Id);
        var rows = await db.AcctMappings.ToDictionaryAsync(m => m.Key);
        var changed = new List<string>();
        foreach (var (key, id) in i.Map)
        {
            if (!AcctDefaults.Mappings.Any(m => m.Key == key)) throw new DomainException($"قاعدة غير معروفة: {key}.");
            var x = acc.GetValueOrDefault(id) ?? throw new NotFoundException("الحساب");
            if (!x.IsPostable || !x.IsActive) throw new DomainException($"الحساب {x.Code} ليس حسابًا فرعيًا نشطًا.");
            if (rows.TryGetValue(key, out var r)) { if (r.AccountId == id) continue; r.AccountId = id; }
            else db.AcctMappings.Add(new AcctMapping { Key = key, AccountId = id });
            changed.Add($"{AcctDefaults.Mappings.First(m => m.Key == key).Label} ← {x.Code}");
        }
        if (changed.Count > 0) audit.Write(a, "accounting", Guid.Empty, "تعديل ربط الحسابات", string.Join("، ", changed));
        await db.SaveChangesAsync();
        return Ok(new { changed = changed.Count });
    }
}

[ApiController, Route("api/accounting/posting"), Module(Modules.Accounting)]
public class PostingController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine engine) : ControllerBase
{
    /// <summary>«المستندات والترحيل»: every approved document of the period with the entry it makes (or made); history before «بداية الترحيل» is listed, not posted.</summary>
    [HttpGet("pending")]
    public async Task<IActionResult> Pending([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] bool all = false)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var (f, t) = Acct.Range(from ?? ContractsController.Today().AddMonths(-3), to);
        var rows = await engine.PendingAsync(f, t);
        var list = new List<object>();
        foreach (var r in rows.Where(r => all || !r.Posted))
        {
            var v = await engine.ViewAsync(r.Draft);
            list.Add(new { kind = r.Kind, posted = r.Posted, history = r.History, state = r.Posted ? "posted" : r.History ? "history" : r.Draft.Problems.Count > 0 ? "problem" : "ready", draft = v });
        }
        return Ok(new { from = f, to = t, rows = list, counts = new { total = rows.Count, posted = rows.Count(r => r.Posted), history = rows.Count(r => !r.Posted && r.History), ready = rows.Count(r => !r.Posted && !r.History) } });
    }

    [HttpGet("preview")]
    public async Task<IActionResult> Preview([FromQuery] string type, [FromQuery] Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        await engine.Books.RequireAsync();
        var d = await engine.BuildAsync(type, id);
        var done = await engine.ExistingAsync(d.SourceType, d.SourceId, d.Event);
        return Ok(new { draft = await engine.ViewAsync(d), entry = done is null ? null : new { done.Id, done.No } });
    }

    /// <summary>Posts chosen documents by hand (AcctPost: Edit): those missed while auto-posting was off. An event already posted is skipped (idempotent).</summary>
    [HttpPost("post")]
    public async Task<IActionResult> Post(PostItemsInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var done = new List<object>();
        foreach (var it in i.Items.DistinctBy(x => (x.Type, x.Id)))
        {
            if (it.Type == "cost") throw new DomainException("تكاليف التشغيل تُعتمد من «اعتماد المصروفات» (صلاحية الاعتماد).");
            var d = await engine.BuildAsync(it.Type, it.Id);
            var before = await engine.ExistingAsync(d.SourceType, d.SourceId, d.Event);
            var e = await engine.PostAsync(a, d, false);
            if (before is null && e != null) audit.Write(a, "journal", e.Id, "ترحيل مستند يدويًا", $"{e.No} · {Acct.SourceLabel(d.SourceType)} {d.SourceNo}");
            done.Add(new { it.Type, it.Id, entryId = e?.Id, entryNo = e?.No, already = before != null });
        }
        await db.SaveChangesAsync();
        return Ok(new { rows = done });
    }

    /// <summary>«اعتماد المصروفات»: finance approves an operating cost (AcctApprove: Edit), which posts it (Dr the cost / Cr accrued expenses).</summary>
    [HttpPost("costs/{id:guid}/approve")]
    public async Task<IActionResult> ApproveCost(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctApprove, PermissionLevel.Edit);
        var c = await db.OperatingCosts.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("التكلفة");
        var d = await engine.CostAsync(c);
        var before = await engine.ExistingAsync("cost", c.Id, "approve");
        var e = await engine.PostAsync(a, d, false);
        if (before is null) audit.Write(a, c.TripId is { } t ? "trip" : "vehicle", c.TripId ?? c.VehicleId, "اعتماد المصروف وترحيله", $"{LogisticsLabels.Cost(c.Kind)} · {c.Amount:#,0.00} · القيد {e?.No}");
        await db.SaveChangesAsync();
        return Ok(new { entryId = e?.Id, entryNo = e?.No, already = before != null });
    }

    /// <summary>Operating costs with their approval / posting state (the expense approval queue).</summary>
    [HttpGet("costs")]
    public async Task<IActionResult> Costs([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] bool pending = false)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var (f, t) = Acct.Range(from ?? ContractsController.Today().AddMonths(-3), to);
        var (fs, te) = KsaPeriod.Bounds(f, t);
        var rows = await db.OperatingCosts.Where(x => x.At >= fs && x.At < te).OrderByDescending(x => x.At).Take(ExportMode.Cap(HttpContext, 2000)).ToListAsync();
        var ids = rows.Select(r => r.Id).ToList();
        var posted = await db.JournalEntries.Where(e => e.SourceType == "cost" && e.SourceId != null && ids.Contains(e.SourceId.Value)).ToDictionaryAsync(e => e.SourceId!.Value, e => new { e.Id, e.No });
        var list = rows.Select(x => new
        {
            x.Id, kind = x.Kind, kindLabel = LogisticsLabels.Cost(x.Kind), x.Plate, x.VehicleId, x.TripId, x.TripNo, x.At, x.Liters, x.Amount, x.Vendor, x.ExternalRef, x.Note,
            state = posted.ContainsKey(x.Id) ? "posted" : "recorded", stateLabel = posted.ContainsKey(x.Id) ? "معتمد ومرحّل" : "مسجّل — بانتظار اعتماد المالية",
            entryId = posted.GetValueOrDefault(x.Id)?.Id, entryNo = posted.GetValueOrDefault(x.Id)?.No,
        }).Where(x => !pending || x.state == "recorded").ToList();
        return Ok(list);
    }
}

[ApiController, Route("api/accounting/opening"), Module(Modules.Accounting)]
public class OpeningController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    private const int MaxFile = 2 * 1024 * 1024;

    /// <summary>The Excel template: sheet «الأرصدة» (account code, debit, credit) and sheet «الذمم» (party type, party, account code, debit, credit).</summary>
    [HttpGet("template")]
    public async Task<IActionResult> Template()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("الأرصدة"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["رمز الحساب", "اسم الحساب (للقراءة)", "مدين", "دائن", "ملاحظة"]);
        var r = 2;
        foreach (var x in await db.Accounts.Where(x => x.IsPostable && x.IsActive).OrderBy(x => x.Code).ToListAsync()) InvoiceBook.Put(ws, r++, [x.Code, x.Name, null, null, null]);
        InvoiceBook.Finish(ws);
        var ps = wb.AddWorksheet("الذمم"); ps.RightToLeft = true;
        InvoiceBook.Head(ps, ["نوع الطرف (عميل / ناقل / سائق / مورد)", "اسم الطرف كما في المنصة", "رمز حساب المراقبة", "مدين", "دائن", "رقم المستند (اختياري)"]);
        InvoiceBook.Put(ps, 2, ["عميل", "اسم العميل", "1110", 0m, null, "INV-..."]);
        InvoiceBook.Finish(ps);
        ReportGlossary.AddNotesSheet(wb, "قالب الأرصدة الافتتاحية",
            [("الأرصدة", "رصيد كل حساب فرعي في تاريخ بداية الترحيل، مدين أو دائن."),
             ("الذمم", "تفصيل أرصدة حسابات المراقبة (ذمم العملاء والناقلين والموردين ومستحقات السائقين والدفعات المقدمة) لكل طرف؛ مجموعها يجب أن يساوي رصيد الحساب في ورقة «الأرصدة»."),
             ("التوازن", "مجموع المدين = مجموع الدائن؛ يمكن ترك الفرق ليذهب إلى «حساب الأرصدة الافتتاحية» بتأكيد صريح.")], 0, [], "تاريخ بداية الترحيل");
        return Acct.Xlsx(this, wb, "opening-balances-template");
    }

    private record Row(int Line, string Code, decimal Debit, decimal Credit, string? Note);
    private record PartyRow(int Line, string Kind, string Party, string Code, decimal Debit, decimal Credit, string? DocNo);

    private async Task<(List<Row>, List<PartyRow>)> ReadAsync(IFormFile file)
    {
        if (file is null || file.Length == 0) throw new DomainException("اختر ملف Excel.");
        if (file.Length > MaxFile) throw new DomainException("حجم الملف أكبر من 2 ميجابايت.");
        try
        {
            await using var s = file.OpenReadStream(); using var ms = new MemoryStream(); await s.CopyToAsync(ms); ms.Position = 0;
            using var wb = new XLWorkbook(ms);
            static decimal N(IXLCell c) => c.IsEmpty() ? 0 : c.TryGetValue<decimal>(out var v) ? v : decimal.TryParse(c.GetString(), NumberStyles.Any, CultureInfo.InvariantCulture, out var p) ? p : throw new DomainException($"قيمة غير رقمية في الخلية {c.Address}.");
            var rows = new List<Row>(); var parties = new List<PartyRow>();
            var ws = wb.Worksheets.FirstOrDefault(w => w.Name == "الأرصدة") ?? wb.Worksheets.First();
            foreach (var r in ws.RowsUsed().Skip(1))
            {
                var code = r.Cell(1).GetString().Trim(); if (code == "") continue;
                var d = N(r.Cell(3)); var c = N(r.Cell(4));
                if (d == 0 && c == 0) continue;
                rows.Add(new Row(r.RowNumber(), code, d, c, r.Cell(5).GetString()));
            }
            if (wb.Worksheets.FirstOrDefault(w => w.Name == "الذمم") is { } ps)
                foreach (var r in ps.RowsUsed().Skip(1))
                {
                    var party = r.Cell(2).GetString().Trim(); if (party == "" || party == "اسم العميل") continue;
                    var d = N(r.Cell(4)); var c = N(r.Cell(5)); if (d == 0 && c == 0) continue;
                    parties.Add(new PartyRow(r.RowNumber(), r.Cell(1).GetString().Trim(), party, r.Cell(3).GetString().Trim(), d, c, r.Cell(6).GetString().Trim()));
                }
            return (rows, parties);
        }
        catch (DomainException) { throw; }
        catch (Exception) { throw new DomainException("تعذّرت قراءة الملف. استخدم القالب بصيغة ‎.xlsx."); }
    }

    /// <summary>Checks the file and builds the opening entry: accounts exist and are postable, parties exist, each control account's party detail equals its balance, balanced.</summary>
    private async Task<(List<LineInput> Lines, List<object> Errors, object Summary)> BuildAsync(IFormFile file, bool balanceToEquity)
    {
        var (rows, parties) = await ReadAsync(file);
        var books = new AcctBooks(db); await books.RequireAsync();
        var acc = (await books.AccountsAsync()).Values.ToDictionary(x => x.Code);
        var customers = await db.Customers.ToListAsync(); var carriers = await db.Carriers.ToListAsync(); var drivers = await db.Drivers.ToListAsync();
        var errors = new List<object>(); var lines = new List<LineInput>();
        foreach (var g in rows.GroupBy(r => r.Code).Where(g => g.Count() > 1)) errors.Add(new { line = g.First().Line, error = $"الحساب {g.Key} مكرر في الملف." });
        foreach (var r in rows)
        {
            if (!acc.TryGetValue(r.Code, out var x)) { errors.Add(new { line = r.Line, error = $"الحساب {r.Code} غير موجود في الدليل." }); continue; }
            if (!x.IsPostable) { errors.Add(new { line = r.Line, error = $"الحساب {r.Code} رئيسي؛ ضع الرصيد على حساباته الفرعية." }); continue; }
            if (r.Debit < 0 || r.Credit < 0) { errors.Add(new { line = r.Line, error = "مبلغ سالب." }); continue; }
            if (AcctDefaults.NeedsParty(x.Control))
            {
                var detail = parties.Where(p => p.Code == r.Code).ToList();
                var bal = r.Debit - r.Credit; var det = detail.Sum(p => p.Debit - p.Credit);
                if (bal != det) errors.Add(new { line = r.Line, error = $"رصيد حساب المراقبة {r.Code} ({bal:#,0.00}) لا يساوي مجموع تفصيل أطرافه في ورقة «الذمم» ({det:#,0.00})." });
                continue;   // its lines come from the party detail
            }
            lines.Add(new LineInput(x.Id, r.Debit, r.Credit, string.IsNullOrWhiteSpace(r.Note) ? "رصيد افتتاحي" : r.Note));
        }
        foreach (var p in parties)
        {
            if (!acc.TryGetValue(p.Code, out var x) || !AcctDefaults.NeedsParty(x.Control)) { errors.Add(new { line = p.Line, sheet = "الذمم", error = $"الحساب {p.Code} ليس حساب مراقبة للأطراف." }); continue; }
            if (!rows.Any(r => r.Code == p.Code)) { errors.Add(new { line = p.Line, sheet = "الذمم", error = $"لا رصيد للحساب {p.Code} في ورقة «الأرصدة»." }); continue; }
            Guid? cu = null, ca = null, dr = null; string? name = null;
            switch (p.Kind)
            {
                case "عميل": cu = customers.FirstOrDefault(c => c.Name == p.Party)?.Id; if (cu is null) errors.Add(new { line = p.Line, sheet = "الذمم", error = $"العميل «{p.Party}» غير موجود." }); break;
                case "ناقل": ca = carriers.FirstOrDefault(c => c.Name == p.Party)?.Id; if (ca is null) errors.Add(new { line = p.Line, sheet = "الذمم", error = $"الناقل «{p.Party}» غير موجود." }); break;
                case "سائق": dr = drivers.FirstOrDefault(c => c.Name == p.Party)?.Id; if (dr is null) errors.Add(new { line = p.Line, sheet = "الذمم", error = $"السائق «{p.Party}» غير موجود." }); break;
                case "مورد": name = p.Party; break;
                default: errors.Add(new { line = p.Line, sheet = "الذمم", error = $"نوع الطرف «{p.Kind}»: عميل أو ناقل أو سائق أو مورد." }); continue;
            }
            lines.Add(new LineInput(x.Id, p.Debit, p.Credit, $"رصيد افتتاحي · {p.Party}", cu, ca, dr, name, DocType: string.IsNullOrEmpty(p.DocNo) ? null : "opening", DocNo: string.IsNullOrEmpty(p.DocNo) ? null : p.DocNo));
        }
        var d = lines.Sum(l => l.Debit); var c = lines.Sum(l => l.Credit);
        if (d != c)
        {
            if (balanceToEquity) { var eq = await books.MapAsync("opening_equity"); lines.Add(d > c ? new LineInput(eq, 0, d - c, "فرق الأرصدة الافتتاحية") : new LineInput(eq, c - d, 0, "فرق الأرصدة الافتتاحية")); }
            else errors.Add(new { line = 0, error = $"الأرصدة غير متوازنة: المدين {d:#,0.00} والدائن {c:#,0.00} (الفرق {d - c:#,0.00}). صحّح الملف أو اختر ترحيل الفرق إلى «حساب الأرصدة الافتتاحية»." });
        }
        var summary = new { accounts = rows.Count, parties = parties.Count, debit = lines.Sum(l => l.Debit), credit = lines.Sum(l => l.Credit), difference = d - c };
        return (lines, errors, summary);
    }

    /// <summary>Preview before posting: every line with its account and the errors (Accounting: Edit).</summary>
    [HttpPost("preview"), RequestSizeLimit(MaxFile + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = MaxFile + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Preview([FromForm] IFormFile file, [FromForm] bool balanceToEquity = false)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var (lines, errors, summary) = await BuildAsync(file, balanceToEquity);
        var acc = await new AcctBooks(db).AccountsAsync();
        return Ok(new { ok = errors.Count == 0, errors, summary, lines = lines.Select(l => new { code = acc[l.AccountId].Code, name = acc[l.AccountId].Name, l.Debit, l.Credit, l.Memo }),
            already = await db.JournalEntries.AnyAsync(e => e.Kind == JournalKind.Opening) });
    }

    /// <summary>Posts the opening entry dated the day before «بداية الترحيل» (AcctPost: Edit). Once: a second file is refused (reverse the first to replace it).</summary>
    [HttpPost("post"), RequestSizeLimit(MaxFile + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = MaxFile + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Post([FromForm] IFormFile file, [FromForm] bool balanceToEquity = false)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var books = new AcctBooks(db); var s = await books.RequireAsync();
        var prior = await db.JournalEntries.Where(e => e.Kind == JournalKind.Opening).Select(e => e.Id).ToListAsync();
        if (prior.Any(p => !db.JournalEntries.Any(r => r.ReversalOfId == p))) throw new DomainException("الأرصدة الافتتاحية مرحّلة من قبل؛ اعكس قيدها أولًا لاستبدالها.");
        var (lines, errors, _) = await BuildAsync(file, balanceToEquity);
        if (errors.Count > 0) throw new DomainException($"في الملف {errors.Count} خطأ؛ راجع المعاينة.");
        var journal = new JournalService(db, books, audit);
        var e = await journal.NewAsync(a, s.PostingFrom.AddDays(-1), "الأرصدة الافتتاحية", lines, JournalKind.Opening);
        (e.SourceType, e.SourceId, e.SourceEvent, e.SourceNo) = ("opening", Guid.NewGuid(), "post", file.FileName);
        await journal.PostAsync(a, e, true);
        db.JournalEntries.Add(e);
        await db.SaveChangesAsync();
        return Ok(new { e.Id, e.No, e.TotalDebit });
    }
}
