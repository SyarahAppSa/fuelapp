using System.ComponentModel.DataAnnotations;
using System.Security.Cryptography;
using System.Text;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «المحاسبة والمالية» — planning and periodic work: estimated budgets per account and project / truck with actual vs budget and overrun alerts,
// overhead distribution to projects, currencies with rates and the revaluation of foreign-currency balances, and fixed assets (register, monthly
// straight-line depreciation, maintenance, disposal with gain / loss).

public record BudgetLineInput(Guid AccountId, Guid? ContractId, Guid? VehicleId, decimal[]? Months, decimal? Annual);
public record BudgetInput([Required, StringLength(100, MinimumLength = 2)] string Name, Guid YearId, [Range(typeof(decimal), "0.1", "2")] decimal AlertPct, [StringLength(500)] string? Notes,
    [Required] List<BudgetLineInput> Lines);
public record OverheadShare(Guid ContractId, [Range(typeof(decimal), "0.01", "100")] decimal Pct);
public record OverheadInput(DateOnly From, DateOnly To, List<Guid>? AccountIds, [Required] string Basis, List<OverheadShare>? Manual, List<Guid>? ContractIds);
public record RateInput([Required, StringLength(3, MinimumLength = 3)] string Code, [Required, StringLength(60)] string Name, [Range(typeof(decimal), "0.000001", "100000")] decimal Rate, DateOnly From);
public record RevalueInput(DateOnly Date);
public record AssetInput([Required, StringLength(30, MinimumLength = 1)] string Code, [Required, StringLength(150, MinimumLength = 2)] string Name, AssetCategory Category, Guid? VehicleId, Guid? EquipmentId,
    Guid? MeterId, [Range(typeof(decimal), "0.01", "1000000000")] decimal Cost, [Range(typeof(decimal), "0", "1000000000")] decimal Salvage, [Range(1, 600)] int LifeMonths, DateOnly InService,
    [Range(typeof(decimal), "0", "1000000000")] decimal Depreciated = 0, DateOnly? DepreciatedTo = null, [StringLength(500)] string? Notes = null,
    /// <summary>How the purchase is posted: none (already in the opening balances), bank (paid from <see cref="BankAccountId"/>), supplier (owed to <see cref="Supplier"/>).</summary>
    string Funding = "none", Guid? BankAccountId = null, [StringLength(150)] string? Supplier = null);
public record DepreciationInput(DateOnly Month);
public record MaintenanceInput(DateOnly? Date, [Range(typeof(decimal), "0.01", "100000000")] decimal Amount, [Required, StringLength(300, MinimumLength = 3)] string Note, Guid? BankAccountId, [StringLength(150)] string? Supplier,
    [Range(typeof(decimal), "0", "100000000")] decimal Vat = 0);
public record DisposeInput(DateOnly? Date, [Range(typeof(decimal), "0", "1000000000")] decimal Proceeds, Guid? BankAccountId, [StringLength(300)] string? Note);

internal static class Keys
{
    /// <summary>A stable id for a periodic run (depreciation of a month, overhead of a period): the idempotency key of its entry.</summary>
    public static Guid Of(string s) => new(MD5.HashData(Encoding.UTF8.GetBytes(s)));
}

[ApiController, Route("api/accounting/budgets"), Module(Modules.Accounting)]
public class BudgetsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var years = await db.FiscalYears.ToDictionaryAsync(y => y.Id, y => y.Name);
        var rows = await db.Budgets.Include(b => b.Lines).OrderByDescending(b => b.CreatedAt).ToListAsync();
        return Ok(rows.Select(b => new { b.Id, b.Name, b.YearId, year = years.GetValueOrDefault(b.YearId), b.AlertPct, b.Notes, lines = b.Lines.Count, total = b.Lines.Sum(l => l.Months.Sum()) }));
    }

    private async Task Fill(Budget b, BudgetInput i)
    {
        _ = await db.FiscalYears.FirstOrDefaultAsync(y => y.Id == i.YearId) ?? throw new NotFoundException("السنة المالية");
        var acc = await db.Accounts.Where(x => i.Lines.Select(l => l.AccountId).Contains(x.Id)).ToDictionaryAsync(x => x.Id);
        if (i.Lines.Any(l => !acc.TryGetValue(l.AccountId, out var x) || !x.IsPostable || x.Type is not (AccountType.Revenue or AccountType.Expense)))
            throw new DomainException("بنود الموازنة على حسابات إيرادات أو مصروفات فرعية.");
        if (i.Lines.GroupBy(l => (l.AccountId, l.ContractId, l.VehicleId)).Any(g => g.Count() > 1)) throw new DomainException("بند مكرر في الموازنة (الحساب والمركز).");
        (b.Name, b.YearId, b.AlertPct, b.Notes) = (i.Name.Trim(), i.YearId, i.AlertPct, i.Notes?.Trim());
        db.BudgetLines.RemoveRange(b.Lines); b.Lines.Clear();
        foreach (var l in i.Lines)
        {
            var months = l.Months is { Length: 12 } m ? m.Select(JournalRules.R).ToArray()
                : l.Annual is { } an ? Enumerable.Range(0, 12).Select(k => k < 11 ? JournalRules.R(an / 12) : an - 11 * JournalRules.R(an / 12)).ToArray()
                : throw new DomainException("أدخل المبلغ السنوي أو 12 مبلغًا شهريًا.");
            var line = new BudgetLine { BudgetId = b.Id, AccountId = l.AccountId, ContractId = l.ContractId, VehicleId = l.VehicleId, Months = months };
            b.Lines.Add(line); db.BudgetLines.Add(line);
        }
    }

    [HttpPost]
    public async Task<IActionResult> Add(BudgetInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var b = new Budget { CreatedBy = a.UserId };
        await Fill(b, i);
        db.Budgets.Add(b);
        audit.Write(a, "accounting", b.Id, "إنشاء موازنة", $"{b.Name} · {b.Lines.Count} بند · {b.Lines.Sum(l => l.Months.Sum()):#,0.00}");
        await db.SaveChangesAsync();
        return Ok(new { b.Id });
    }

    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Edit(Guid id, BudgetInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var b = await db.Budgets.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الموازنة");
        var before = b.Lines.Sum(l => l.Months.Sum());
        await Fill(b, i);
        audit.Write(a, "accounting", b.Id, "تعديل موازنة", b.Name, $"{before:#,0.00}", $"{b.Lines.Sum(l => l.Months.Sum()):#,0.00}");
        await db.SaveChangesAsync();
        return Ok(new { b.Id });
    }

    /// <summary>«الفعلي مقابل الموازنة» up to a date: per line the budget to date, the actual (posted lines of the account and its project / truck), the variance,
    /// the use % and the alert (warning at the budget's alert %, over above 100 %).</summary>
    [HttpGet("{id:guid}/report")]
    public async Task<IActionResult> Report(Guid id, [FromQuery] DateOnly? to, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        if (format == "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        var b = await db.Budgets.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الموازنة");
        var y = await db.FiscalYears.FirstAsync(x => x.Id == b.YearId);
        var t = to ?? (ContractsController.Today() < y.End ? ContractsController.Today() : y.End);
        var monthsIn = Math.Clamp((t.Year - y.Start.Year) * 12 + t.Month - y.Start.Month + 1, 0, 12);
        var accIds = b.Lines.Select(l => l.AccountId).Distinct().ToList();
        var lines = await Acct.Posted(db).Where(l => accIds.Contains(l.AccountId) && l.Date >= y.Start && l.Date <= t)
            .Select(l => new { l.AccountId, l.ContractId, l.VehicleId, l.Debit, l.Credit }).ToListAsync();
        var acc = await db.Accounts.Where(x => accIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id);
        var cids = b.Lines.Where(l => l.ContractId != null).Select(l => l.ContractId!.Value).ToList();
        var projects = await db.Contracts.Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.No + " · " + c.Title);
        var vids = b.Lines.Where(l => l.VehicleId != null).Select(l => l.VehicleId!.Value).ToList();
        var plates = await db.Vehicles.Where(v => vids.Contains(v.Id)).ToDictionaryAsync(v => v.Id, v => v.Plate);
        var rows = b.Lines.Select(l =>
        {
            var x = acc[l.AccountId];
            var mine = lines.Where(m => m.AccountId == l.AccountId && (l.ContractId == null || m.ContractId == l.ContractId) && (l.VehicleId == null || m.VehicleId == l.VehicleId));
            var actual = x.Type == AccountType.Revenue ? mine.Sum(m => m.Credit - m.Debit) : mine.Sum(m => m.Debit - m.Credit);
            var budget = l.Months.Take(monthsIn).Sum(); var annual = l.Months.Sum();
            var use = budget == 0 ? (decimal?)null : Math.Round(actual / budget * 100, 1);
            var alert = x.Type == AccountType.Expense && budget > 0 ? (actual > budget ? "over" : actual >= budget * b.AlertPct ? "warning" : null) : null;
            return new { l.Id, l.AccountId, code = x.Code, account = x.Name, type = x.Type, l.ContractId, project = l.ContractId is { } c ? projects.GetValueOrDefault(c) : null, l.VehicleId,
                plate = l.VehicleId is { } v ? plates.GetValueOrDefault(v) : null, annual, budget, actual, variance = budget - actual, use, alert, months = l.Months };
        }).OrderBy(r => r.code).ToList();
        var res = new { budget = new { b.Id, b.Name, year = y.Name, b.AlertPct }, to = t, monthsIn, rows, totals = new { budget = rows.Sum(r => r.budget), actual = rows.Sum(r => r.actual) },
            alerts = rows.Count(r => r.alert != null) };
        if (format != "xlsx") return Ok(res);
        using var wb = new XLWorkbook(); var ws = wb.AddWorksheet("الفعلي مقابل الموازنة"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["الحساب", "المشروع", "الشاحنة", "الموازنة السنوية", "الموازنة حتى التاريخ", "الفعلي", "الفرق", "نسبة الاستخدام %", "التنبيه"]);
        var r = 2; foreach (var x in rows) InvoiceBook.Put(ws, r++, [$"{x.code} {x.account}", x.project, x.plate, x.annual, x.budget, x.actual, x.variance, x.use, x.alert == "over" ? "تجاوز" : x.alert == "warning" ? "قارب الحد" : ""]);
        InvoiceBook.Finish(ws);
        return Acct.Xlsx(this, wb, "budget-vs-actual");
    }
}

[ApiController, Route("api/accounting/overhead"), Module(Modules.Accounting)]
public class OverheadController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine engine) : ControllerBase
{
    /// <summary>The distribution: the period's balance of the shared accounts (lines without a project) split over projects by revenue, trips or fixed shares.</summary>
    private async Task<(List<PostingLine> Lines, object View)> BuildAsync(OverheadInput i)
    {
        await engine.Books.RequireAsync();
        var accIds = i.AccountIds is { Count: > 0 } l ? l : [await engine.Books.MapAsync("overhead")];
        var acc = await db.Accounts.Where(x => accIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id);
        if (acc.Count != accIds.Count || acc.Values.Any(x => x.Type != AccountType.Expense || !x.IsPostable)) throw new DomainException("التوزيع من حسابات مصروفات فرعية.");
        var pool = await Acct.Posted(db).Where(x => accIds.Contains(x.AccountId) && x.Date >= i.From && x.Date <= i.To && x.ContractId == null && x.SourceType != "overhead")
            .GroupBy(x => x.AccountId).Select(g => new { g.Key, amount = g.Sum(x => x.Debit - x.Credit) }).ToListAsync();
        Dictionary<Guid, decimal> weights;
        switch (i.Basis)
        {
            case "manual":
                if (i.Manual is not { Count: > 0 } m || m.Sum(x => x.Pct) != 100) throw new DomainException("النسب اليدوية مجموعها 100٪.");
                weights = m.ToDictionary(x => x.ContractId, x => x.Pct);
                break;
            case "revenue":
                var types = await db.Accounts.Where(x => x.Type == AccountType.Revenue).Select(x => x.Id).ToListAsync();
                weights = await Acct.Posted(db).Where(x => types.Contains(x.AccountId) && x.ContractId != null && x.Date >= i.From && x.Date <= i.To)
                    .GroupBy(x => x.ContractId!.Value).Select(g => new { g.Key, w = g.Sum(x => x.Credit - x.Debit) }).Where(x => x.w > 0).ToDictionaryAsync(x => x.Key, x => x.w);
                break;
            case "trips":
                weights = (await Acct.Posted(db).Where(x => x.ContractId != null && x.TripId != null && x.Date >= i.From && x.Date <= i.To).Select(x => new { x.ContractId, x.TripId }).Distinct().ToListAsync())
                    .GroupBy(x => x.ContractId!.Value).ToDictionary(g => g.Key, g => (decimal)g.Count());
                break;
            default: throw new DomainException("أساس التوزيع: revenue أو trips أو manual.");
        }
        if (i.ContractIds is { Count: > 0 } only) weights = weights.Where(w => only.Contains(w.Key)).ToDictionary(w => w.Key, w => w.Value);
        if (weights.Count == 0) throw new DomainException("لا مشاريع لها أساس توزيع في الفترة.");
        var total = weights.Values.Sum();
        var names = await db.Contracts.Where(c => weights.Keys.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.No + " · " + c.Title);
        var lines = new List<PostingLine>(); var shares = new List<object>();
        foreach (var p in pool.Where(p => p.amount != 0))
        {
            var code = acc[p.Key].Code; decimal done = 0; var k = 0;
            foreach (var (cid, w) in weights.OrderBy(x => x.Key))
            {
                var part = ++k == weights.Count ? p.amount - done : JournalRules.R(p.amount * w / total); done += part;
                lines.Add(new PostingLine(null, code, Math.Max(part, 0), Math.Max(-part, 0), $"توزيع {acc[p.Key].Name} على {names.GetValueOrDefault(cid)}", ContractId: cid));
                shares.Add(new { account = $"{code} {acc[p.Key].Name}", contractId = cid, project = names.GetValueOrDefault(cid), pct = Math.Round(w / total * 100, 2), amount = part });
            }
            lines.Add(new PostingLine(null, code, Math.Max(-p.amount, 0), Math.Max(p.amount, 0), $"إقفال {acc[p.Key].Name} المشتركة للتوزيع"));
        }
        return (lines, new { from = i.From, to = i.To, basis = i.Basis, pool = pool.Sum(p => p.amount), shares });
    }

    [HttpPost("preview")]
    public async Task<IActionResult> Preview(OverheadInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        return Ok((await BuildAsync(i)).View);
    }

    /// <summary>Posts the distribution (AcctPost: Edit) once per period: the shared accounts are credited and debited again on each project.</summary>
    [HttpPost("post")]
    public async Task<IActionResult> Post(OverheadInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var (lines, view) = await BuildAsync(i);
        if (lines.Count < 2) throw new DomainException("لا رصيد مشترك للتوزيع في الفترة.");
        var res = await ((IPostingService)engine).PostAsync(a, new PostingRequest("overhead", Keys.Of($"overhead:{i.From:yyyyMMdd}:{i.To:yyyyMMdd}"), "post", $"{i.From:yyyy-MM-dd}→{i.To:yyyy-MM-dd}", i.To,
            $"توزيع المصروفات المشتركة على المشاريع ({i.Basis}) {i.From:yyyy-MM-dd} → {i.To:yyyy-MM-dd}", lines, Auto: false));
        if (res.Outcome == PostingOutcome.AlreadyPosted) throw new DomainException($"وُزّعت مصروفات هذه الفترة من قبل بالقيد {res.EntryNo}؛ اعكسه لإعادة التوزيع.");
        audit.Write(a, "accounting", res.EntryId ?? Guid.Empty, "توزيع المصروفات المشتركة", $"{i.From:yyyy-MM-dd} → {i.To:yyyy-MM-dd} · القيد {res.EntryNo}");
        await db.SaveChangesAsync();
        return Ok(new { res.EntryId, res.EntryNo, view });
    }
}

[ApiController, Route("api/accounting/currencies"), Module(Modules.Accounting)]
public class CurrenciesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine engine) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var rows = await db.CurrencyRates.OrderBy(r => r.Code).ThenByDescending(r => r.From).ToListAsync();
        return Ok(new { @base = "SAR", rates = rows.Select(r => new { r.Id, r.Code, r.Name, r.Rate, r.From }), current = rows.GroupBy(r => r.Code).Select(g => g.First()).Select(r => new { r.Code, r.Name, r.Rate, r.From }) });
    }

    [HttpPost]
    public async Task<IActionResult> Add(RateInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        var code = i.Code.Trim().ToUpperInvariant();
        if (code == "SAR") throw new DomainException("الريال السعودي عملة الأساس.");
        var r = await db.CurrencyRates.FirstOrDefaultAsync(x => x.Code == code && x.From == i.From);
        if (r is null) { r = new CurrencyRate { Code = code, From = i.From }; db.CurrencyRates.Add(r); }
        (r.Name, r.Rate) = (i.Name.Trim(), i.Rate);
        audit.Write(a, "accounting", r.Id, "سعر صرف", $"{code} = {i.Rate} ر.س من {i.From:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok(new { r.Id });
    }

    /// <summary>Foreign-currency balances (from the lines' currency amounts) revalued at the rate of a date: the SAR difference per account to FX gain / loss.</summary>
    private async Task<(List<PostingLine> Lines, List<object> Rows)> RevalueAsync(DateOnly d)
    {
        await engine.Books.RequireAsync();
        var fc = await Acct.Posted(db).Where(l => l.Date <= d).Join(db.JournalLines.Where(x => x.Currency != null), p => p.Id, x => x.Id, (p, x) => new { p.AccountId, x.Currency, x.FcAmount, p.Debit, p.Credit, p.CustomerId, p.CarrierId, p.DriverId, p.PartyName })
            .ToListAsync();
        var rates = await db.CurrencyRates.Where(r => r.From <= d).ToListAsync();
        var acc = await db.Accounts.ToDictionaryAsync(x => x.Id);
        var lines = new List<PostingLine>(); var rows = new List<object>();
        foreach (var g in fc.GroupBy(x => new { x.AccountId, x.Currency, x.CustomerId, x.CarrierId, x.DriverId, x.PartyName }))
        {
            var a = acc[g.Key.AccountId];
            if (a.Type is AccountType.Revenue or AccountType.Expense) continue;   // only monetary balances are revalued
            var rate = rates.Where(r => r.Code == g.Key.Currency).OrderByDescending(r => r.From).FirstOrDefault()?.Rate ?? throw new DomainException($"لا سعر صرف للعملة {g.Key.Currency} في {d:yyyy-MM-dd}.");
            var fcBal = g.Sum(x => x.FcAmount ?? 0); var sar = g.Sum(x => x.Debit - x.Credit);
            var target = JournalRules.R(fcBal * rate); var diff = target - sar;
            rows.Add(new { account = $"{a.Code} {a.Name}", currency = g.Key.Currency, fcBalance = fcBal, rate, bookSar = sar, revalued = target, difference = diff });
            if (diff == 0) continue;
            lines.Add(new PostingLine(null, a.Code, Math.Max(diff, 0), Math.Max(-diff, 0), $"إعادة تقييم {g.Key.Currency} بسعر {rate}", g.Key.CustomerId, g.Key.CarrierId, g.Key.DriverId, g.Key.PartyName));
            lines.Add(new PostingLine(diff > 0 ? "fx_gain" : "fx_loss", null, Math.Max(-diff, 0), Math.Max(diff, 0), $"فروق عملة {g.Key.Currency} · {a.Code}"));
        }
        return (lines, rows);
    }

    [HttpGet("revaluation")]
    public async Task<IActionResult> Preview([FromQuery] DateOnly date)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var (_, rows) = await RevalueAsync(date);
        return Ok(new { date, rows });
    }

    /// <summary>Posts the revaluation of a date (AcctPost: Edit), once per date.</summary>
    [HttpPost("revaluation")]
    public async Task<IActionResult> Post(RevalueInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var (lines, rows) = await RevalueAsync(i.Date);
        if (lines.Count == 0) throw new DomainException("لا فروق عملة في هذا التاريخ.");
        var res = await ((IPostingService)engine).PostAsync(a, new PostingRequest("revaluation", Keys.Of($"reval:{i.Date:yyyyMMdd}"), "post", $"{i.Date:yyyy-MM-dd}", i.Date,
            $"إعادة تقييم أرصدة العملات الأجنبية في {i.Date:yyyy-MM-dd}", lines, Auto: false));
        audit.Write(a, "accounting", res.EntryId ?? Guid.Empty, "إعادة تقييم العملات", $"{i.Date:yyyy-MM-dd} · القيد {res.EntryNo}");
        await db.SaveChangesAsync();
        return Ok(new { res.EntryId, res.EntryNo, already = res.Outcome == PostingOutcome.AlreadyPosted, rows });
    }
}

[ApiController, Route("api/accounting/assets"), Module(Modules.Accounting)]
public class FixedAssetsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine engine) : ControllerBase
{
    public static string Label(AssetCategory c) => c switch
    {
        AssetCategory.Truck => "شاحنة", AssetCategory.Tanker => "صهريج", AssetCategory.Equipment => "معدة", AssetCategory.Meter => "عداد", _ => "أخرى",
    };

    private static string AccountCode(AssetCategory c) => c switch { AssetCategory.Truck or AssetCategory.Tanker => "1210", AssetCategory.Equipment or AssetCategory.Meter => "1220", _ => "1230" };

    private async Task<string> CodeAsync(AssetCategory c)
    {
        // the category's account, unless the company re-pointed «الأصول الثابتة (الافتراضي)» away from the default chart
        var code = AccountCode(c);
        return await db.Accounts.AnyAsync(x => x.Code == code && x.IsPostable) ? code : (await db.Accounts.FirstAsync(x => x.Id == db.AcctMappings.Where(m => m.Key == "fixed_assets").Select(m => m.AccountId).First())).Code;
    }

    private static object View(FixedAsset x, Dictionary<Guid, string> plates, DateOnly today) => new
    {
        x.Id, x.Code, x.Name, category = x.Category, categoryLabel = Label(x.Category), x.VehicleId, plate = x.VehicleId is { } v ? plates.GetValueOrDefault(v) : null, x.EquipmentId, x.MeterId,
        x.Cost, x.Salvage, x.LifeMonths, x.InService, status = x.Status, statusLabel = x.Status == AssetStatus.Active ? "قيد التشغيل" : "مستبعد", x.Depreciated, x.DepreciatedTo, netBook = x.Cost - x.Depreciated,
        monthly = DepreciationRules.Monthly(x.Cost, x.Salvage, x.LifeMonths), x.DisposedOn, x.Proceeds, x.Notes,
        ageMonths = (today.Year - x.InService.Year) * 12 + today.Month - x.InService.Month,
    };

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] AssetCategory? category, [FromQuery] AssetStatus? status)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.FixedAssets.AsQueryable();
        if (category is { } c) set = set.Where(x => x.Category == c);
        if (status is { } s) set = set.Where(x => x.Status == s);
        var rows = await set.OrderBy(x => x.Code).Take(ExportMode.Cap(HttpContext, 2000)).ToListAsync();
        var plates = await db.Vehicles.ToDictionaryAsync(v => v.Id, v => v.Plate);
        var today = ContractsController.Today();
        return Ok(new { rows = rows.Select(x => View(x, plates, today)), totals = new { cost = rows.Where(x => x.Status == AssetStatus.Active).Sum(x => x.Cost),
            depreciated = rows.Where(x => x.Status == AssetStatus.Active).Sum(x => x.Depreciated), netBook = rows.Where(x => x.Status == AssetStatus.Active).Sum(x => x.Cost - x.Depreciated) } });
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var x = await db.FixedAssets.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("الأصل");
        var events = await db.AssetEvents.Where(e => e.AssetId == id).OrderBy(e => e.Date).ThenBy(e => e.At).ToListAsync();
        var eids = events.Where(e => e.EntryId != null).Select(e => e.EntryId!.Value).ToList();
        var entries = await db.JournalEntries.Where(e => eids.Contains(e.Id)).ToDictionaryAsync(e => e.Id, e => e.No);
        var plates = await db.Vehicles.ToDictionaryAsync(v => v.Id, v => v.Plate);
        return Ok(new { asset = View(x, plates, ContractsController.Today()), events = events.Select(e => new { e.Id, e.Kind, kindLabel = e.Kind switch { "acquire" => "اقتناء", "maintenance" => "صيانة",
            "depreciation" => "إهلاك", "dispose" => "استبعاد", _ => e.Kind }, e.Date, e.Amount, e.Note, e.EntryId, entryNo = e.EntryId is { } en ? entries.GetValueOrDefault(en) : null }) });
    }

    /// <summary>Registers an asset (Accounting: Edit). Funding bank / supplier posts the purchase (Dr the asset / Cr the bank or the supplier); none = already in the opening balances.</summary>
    [HttpPost]
    public async Task<IActionResult> Add(AssetInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        await engine.Books.RequireAsync();
        if (await db.FixedAssets.AnyAsync(x => x.Code == i.Code.Trim())) throw new DomainException($"رمز الأصل {i.Code} مستخدم.");
        if (i.Salvage >= i.Cost) throw new DomainException("القيمة التخريدية أقل من التكلفة.");
        if (i.Depreciated > i.Cost - i.Salvage) throw new DomainException("الإهلاك المتراكم أكبر من القيمة القابلة للإهلاك.");
        if (i.VehicleId is { } vid && await db.FixedAssets.AnyAsync(x => x.VehicleId == vid && x.Status == AssetStatus.Active)) throw new DomainException("الشاحنة مسجلة كأصل من قبل.");
        var x = new FixedAsset { Code = i.Code.Trim(), Name = i.Name.Trim(), Category = i.Category, VehicleId = i.VehicleId, EquipmentId = i.EquipmentId, MeterId = i.MeterId, Cost = i.Cost, Salvage = i.Salvage,
            LifeMonths = i.LifeMonths, InService = i.InService, Depreciated = i.Depreciated, DepreciatedTo = i.Depreciated > 0 ? i.DepreciatedTo ?? i.InService : null, Notes = i.Notes?.Trim(), CreatedBy = a.UserId };
        db.FixedAssets.Add(x);
        PostingResult? res = null;
        if (i.Funding is "bank" or "supplier")
        {
            var code = await CodeAsync(x.Category);
            var credit = i.Funding == "bank"
                ? new PostingLine(null, (await db.Accounts.FirstAsync(c => c.Id == db.BankAccounts.Where(b => b.Id == i.BankAccountId).Select(b => b.AccountId).First())).Code, 0, x.Cost, $"شراء الأصل {x.Code}")
                : new PostingLine("ap_suppliers", null, 0, x.Cost, $"شراء الأصل {x.Code}", PartyName: string.IsNullOrWhiteSpace(i.Supplier) ? throw new DomainException("اكتب اسم المورد.") : i.Supplier.Trim());
            if (i.Funding == "bank" && i.BankAccountId is null) throw new DomainException("اختر البنك الذي دُفع منه.");
            res = await ((IPostingService)engine).PostAsync(a, new PostingRequest("asset", x.Id, "acquire", x.Code, x.InService, $"اقتناء الأصل {x.Code} {x.Name}",
                [new PostingLine(null, code, x.Cost, 0, $"اقتناء {x.Name}", VehicleId: x.VehicleId, EquipmentId: x.EquipmentId), credit], Auto: false));
        }
        else if (i.Funding != "none") throw new DomainException("طريقة التمويل: none أو bank أو supplier.");
        db.AssetEvents.Add(new AssetEvent { AssetId = x.Id, Kind = "acquire", Date = x.InService, Amount = x.Cost, Note = i.Funding == "none" ? "مسجل ضمن الأرصدة الافتتاحية" : null, EntryId = res?.EntryId, ByUserId = a.UserId });
        audit.Write(a, "asset", x.Id, "تسجيل أصل ثابت", $"{x.Code} {x.Name} · {x.Cost:#,0.00} · {x.LifeMonths} شهرًا");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.Code, entryNo = res?.EntryNo });
    }

    /// <summary>The month's depreciation for every active asset (preview): straight line, capped at the depreciable amount, from the month after the last run.</summary>
    private async Task<List<(FixedAsset A, decimal Charge, int Months)>> RunAsync(DateOnly month)
    {
        var end = new DateOnly(month.Year, month.Month, 1).AddMonths(1).AddDays(-1);
        var assets = await db.FixedAssets.Where(x => x.Status == AssetStatus.Active && x.InService <= end).ToListAsync();
        var res = new List<(FixedAsset, decimal, int)>();
        foreach (var x in assets)
        {
            var from = x.DepreciatedTo is { } d ? new DateOnly(d.Year, d.Month, 1).AddMonths(1) : new DateOnly(x.InService.Year, x.InService.Month, 1);
            var months = (end.Year - from.Year) * 12 + end.Month - from.Month + 1;
            if (months <= 0) continue;
            decimal charge = 0, done = x.Depreciated;
            for (var k = 0; k < months; k++) { var c = DepreciationRules.Charge(x.Cost, x.Salvage, x.LifeMonths, done); charge += c; done += c; }
            if (charge > 0) res.Add((x, charge, months));
        }
        return res;
    }

    [HttpGet("depreciation")]
    public async Task<IActionResult> DepreciationPreview([FromQuery] DateOnly month)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var run = await RunAsync(month);
        return Ok(new { month = new DateOnly(month.Year, month.Month, 1), rows = run.Select(r => new { r.A.Id, r.A.Code, r.A.Name, r.Charge, r.Months, netBookAfter = r.A.Cost - r.A.Depreciated - r.Charge }), total = run.Sum(r => r.Charge) });
    }

    /// <summary>Posts the month's depreciation (AcctPost: Edit), once per month: Dr depreciation expense (per truck) / Cr accumulated depreciation.</summary>
    [HttpPost("depreciation")]
    public async Task<IActionResult> Depreciate(DepreciationInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var run = await RunAsync(i.Month);
        if (run.Count == 0) throw new DomainException("لا إهلاك مستحق حتى هذا الشهر.");
        var end = new DateOnly(i.Month.Year, i.Month.Month, 1).AddMonths(1).AddDays(-1);
        var lines = new List<PostingLine>();
        foreach (var (x, charge, _) in run)
            lines.Add(new PostingLine("depreciation_expense", null, charge, 0, $"إهلاك {x.Code} {x.Name}", VehicleId: x.VehicleId, EquipmentId: x.EquipmentId, DocType: "asset", DocId: x.Id, DocNo: x.Code));
        lines.Add(new PostingLine("accumulated_depreciation", null, 0, run.Sum(r => r.Charge), $"مجمع الإهلاك حتى {end:yyyy-MM-dd}"));
        var res = await ((IPostingService)engine).PostAsync(a, new PostingRequest("depreciation", Keys.Of($"dep:{end:yyyyMM}"), "post", $"{end:yyyy-MM}", end, $"إهلاك الأصول الثابتة حتى {end:yyyy-MM-dd}", lines, Auto: false));
        if (res.Outcome == PostingOutcome.AlreadyPosted) throw new DomainException($"إهلاك {end:yyyy-MM} مرحّل من قبل بالقيد {res.EntryNo}.");
        foreach (var (x, charge, _) in run)
        {
            x.Depreciated += charge; x.DepreciatedTo = end;
            db.AssetEvents.Add(new AssetEvent { AssetId = x.Id, Kind = "depreciation", Date = end, Amount = charge, EntryId = res.EntryId, ByUserId = a.UserId });
        }
        audit.Write(a, "accounting", res.EntryId ?? Guid.Empty, "ترحيل الإهلاك", $"{end:yyyy-MM} · {run.Count} أصل · {run.Sum(r => r.Charge):#,0.00} · القيد {res.EntryNo}");
        await db.SaveChangesAsync();
        return Ok(new { res.EntryId, res.EntryNo, assets = run.Count, total = run.Sum(r => r.Charge) });
    }

    /// <summary>Maintenance of an asset (Accounting: Edit + AcctPay for a bank payment): Dr maintenance (the truck) / Cr the bank or the supplier.</summary>
    [HttpPost("{id:guid}/maintenance")]
    public async Task<IActionResult> Maintenance(Guid id, MaintenanceInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        if (i.BankAccountId != null) a.Require(Section.AcctPay, PermissionLevel.Edit);
        var x = await db.FixedAssets.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("الأصل");
        if (x.Status != AssetStatus.Active) throw new DomainException("الأصل مستبعد.");
        var on = i.Date ?? ContractsController.Today();
        var ev = new AssetEvent { AssetId = x.Id, Kind = "maintenance", Date = on, Amount = i.Amount, Note = i.Note.Trim(), ByUserId = a.UserId };
        var total = i.Amount + i.Vat;
        var credit = i.BankAccountId is { } bid
            ? new PostingLine(null, (await db.Accounts.FirstAsync(c => c.Id == db.BankAccounts.Where(b => b.Id == bid).Select(b => b.AccountId).First())).Code, 0, total, $"صيانة {x.Code}")
            : new PostingLine("ap_suppliers", null, 0, total, $"صيانة {x.Code}", PartyName: string.IsNullOrWhiteSpace(i.Supplier) ? throw new DomainException("حدّد البنك المدفوع منه أو اسم المورد.") : i.Supplier.Trim(),
                TaxCode: i.Vat > 0 ? "P15" : null);
        var lines = new List<PostingLine> { new("cost_maintenance", null, i.Amount, 0, $"صيانة {x.Code} {x.Name}: {i.Note}", VehicleId: x.VehicleId, EquipmentId: x.EquipmentId, TaxCode: i.Vat > 0 ? "P15" : "PE0") };
        if (i.Vat > 0) lines.Add(new PostingLine("vat_input", null, i.Vat, 0, $"ضريبة صيانة {x.Code}", TaxCode: "P15"));
        lines.Add(credit with { TaxCode = null });
        var res = await ((IPostingService)engine).PostAsync(a, new PostingRequest("asset", ev.Id, "maintenance", x.Code, on, $"صيانة الأصل {x.Code}: {i.Note}", lines, Auto: false));
        ev.EntryId = res.EntryId;
        db.AssetEvents.Add(ev);
        audit.Write(a, "asset", x.Id, "صيانة أصل", $"{x.Code} · {total:#,0.00} · {i.Note} · القيد {res.EntryNo}");
        await db.SaveChangesAsync();
        return Ok(new { ev.Id, res.EntryNo });
    }

    /// <summary>«استبعاد الأصل» (AcctPost: Edit): proceeds to the bank, the cost and accumulated depreciation removed, the gain or loss posted.</summary>
    [HttpPost("{id:guid}/dispose")]
    public async Task<IActionResult> Dispose(Guid id, DisposeInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var x = await db.FixedAssets.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("الأصل");
        if (x.Status != AssetStatus.Active) throw new DomainException("الأصل مستبعد من قبل.");
        var on = i.Date ?? ContractsController.Today();
        if (x.DepreciatedTo is { } dt && dt < new DateOnly(on.Year, on.Month, 1).AddDays(-1) && DepreciationRules.Charge(x.Cost, x.Salvage, x.LifeMonths, x.Depreciated) > 0)
            throw new DomainException($"رحّل الإهلاك حتى الشهر السابق للاستبعاد أولًا (آخر إهلاك {dt:yyyy-MM}).");
        if (i.Proceeds > 0 && i.BankAccountId is null) throw new DomainException("اختر البنك الذي استُلم فيه ثمن البيع.");
        var gain = DepreciationRules.GainLoss(x.Cost, x.Depreciated, i.Proceeds);
        var lines = new List<PostingLine>();
        if (i.Proceeds > 0) lines.Add(new PostingLine(null, (await db.Accounts.FirstAsync(c => c.Id == db.BankAccounts.Where(b => b.Id == i.BankAccountId).Select(b => b.AccountId).First())).Code, i.Proceeds, 0, $"ثمن بيع {x.Code}"));
        if (x.Depreciated > 0) lines.Add(new PostingLine("accumulated_depreciation", null, x.Depreciated, 0, $"إقفال مجمع إهلاك {x.Code}", DocType: "asset", DocId: x.Id, DocNo: x.Code));
        lines.Add(new PostingLine(null, await CodeAsync(x.Category), 0, x.Cost, $"استبعاد {x.Code} {x.Name}", VehicleId: x.VehicleId));
        if (gain > 0) lines.Add(new PostingLine("gain_disposal", null, 0, gain, $"ربح استبعاد {x.Code}"));
        if (gain < 0) lines.Add(new PostingLine("loss_disposal", null, -gain, 0, $"خسارة استبعاد {x.Code}"));
        var res = await ((IPostingService)engine).PostAsync(a, new PostingRequest("asset", x.Id, "dispose", x.Code, on, $"استبعاد الأصل {x.Code} {x.Name}" + (i.Note is null ? "" : $" — {i.Note}"), lines, Auto: false));
        (x.Status, x.DisposedOn, x.Proceeds) = (AssetStatus.Disposed, on, i.Proceeds);
        db.AssetEvents.Add(new AssetEvent { AssetId = x.Id, Kind = "dispose", Date = on, Amount = i.Proceeds, Note = $"{(gain >= 0 ? "ربح" : "خسارة")} {Math.Abs(gain):#,0.00}" + (i.Note is null ? "" : $" · {i.Note}"), EntryId = res.EntryId, ByUserId = a.UserId });
        audit.Write(a, "asset", x.Id, "استبعاد أصل", $"{x.Code} · ثمن {i.Proceeds:#,0.00} · {(gain >= 0 ? "ربح" : "خسارة")} {Math.Abs(gain):#,0.00} · القيد {res.EntryNo}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, gain, res.EntryNo });
    }
}
