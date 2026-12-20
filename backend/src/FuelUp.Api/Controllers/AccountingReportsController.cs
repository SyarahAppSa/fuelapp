using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

/// <summary>Account balances from posted lines (the trial balance and statements share it).</summary>
public class AcctBalances(FuelUpDb db)
{
    public record Bal(decimal Debit, decimal Credit);
    public record TbRow(Account Account, decimal OpenDebit, decimal OpenCredit, decimal MoveDebit, decimal MoveCredit, decimal CloseDebit, decimal CloseCredit)
    {
        public decimal Closing => CloseDebit - CloseCredit;
    }

    /// <summary>The fiscal year start of a date (the year that holds it, else 1 January).</summary>
    public async Task<DateOnly> YearStartAsync(DateOnly d) =>
        await db.FiscalYears.Where(y => y.Start <= d && y.End >= d).Select(y => (DateOnly?)y.Start).FirstOrDefaultAsync() ?? new DateOnly(d.Year, 1, 1);

    private static IQueryable<Acct.PL> Dims(IQueryable<Acct.PL> q, Guid? contractId, Guid? tripId, Guid? vehicleId, Guid? customerId)
    {
        if (contractId is { } k) q = q.Where(l => l.ContractId == k);
        if (tripId is { } t) q = q.Where(l => l.TripId == t);
        if (vehicleId is { } v) q = q.Where(l => l.VehicleId == v);
        if (customerId is { } c) q = q.Where(l => l.CustomerId == c);
        return q;
    }

    public async Task<Dictionary<Guid, Bal>> SumAsync(DateOnly? from, DateOnly? to, Guid? contractId = null, Guid? tripId = null, Guid? vehicleId = null, Guid? customerId = null)
    {
        var q = Dims(Acct.Posted(db), contractId, tripId, vehicleId, customerId);
        if (from is { } f) q = q.Where(l => l.Date >= f);
        if (to is { } t) q = q.Where(l => l.Date <= t);
        return await q.GroupBy(l => l.AccountId).Select(g => new { g.Key, d = g.Sum(x => x.Debit), c = g.Sum(x => x.Credit) }).ToDictionaryAsync(x => x.Key, x => new Bal(x.d, x.c));
    }

    /// <summary>
    /// «ميزان المراجعة»: per postable account the opening (before <paramref name="from"/>), the movement and the closing. Revenue and expense accounts open
    /// at zero each fiscal year: their result of earlier years not yet closed is shown in the opening of retained earnings (so the trial balance balances).
    /// </summary>
    public async Task<List<TbRow>> TrialAsync(DateOnly from, DateOnly to, bool withZero = false)
    {
        var accounts = await db.Accounts.OrderBy(a => a.Code).ToListAsync();
        var ys = await YearStartAsync(from);
        var before = await SumAsync(null, from.AddDays(-1));
        var priorYears = await SumAsync(null, ys.AddDays(-1));
        var move = await SumAsync(from, to);
        var re = await db.AcctMappings.Where(m => m.Key == "retained_earnings").Select(m => (Guid?)m.AccountId).FirstOrDefaultAsync();
        decimal carried = 0;   // net debit of revenue/expense lines of earlier years (a loss is a debit)
        foreach (var a in accounts.Where(a => a.Type is AccountType.Revenue or AccountType.Expense))
            if (priorYears.TryGetValue(a.Id, out var b)) carried += b.Debit - b.Credit;
        var rows = new List<TbRow>();
        foreach (var a in accounts.Where(a => a.IsPostable))
        {
            var o = before.GetValueOrDefault(a.Id) ?? new Bal(0, 0);
            var net = o.Debit - o.Credit;
            if (a.Type is AccountType.Revenue or AccountType.Expense && priorYears.TryGetValue(a.Id, out var p)) net -= p.Debit - p.Credit;
            if (a.Id == re) net += carried;
            var m = move.GetValueOrDefault(a.Id) ?? new Bal(0, 0);
            var close = net + m.Debit - m.Credit;
            if (!withZero && net == 0 && m.Debit == 0 && m.Credit == 0) continue;
            rows.Add(new TbRow(a, Math.Max(net, 0), Math.Max(-net, 0), m.Debit, m.Credit, Math.Max(close, 0), Math.Max(-close, 0)));
        }
        return rows;
    }

    /// <summary>Signed balance (in the account's normal direction) of each account over a range, rolled up to the headers.</summary>
    public static Dictionary<Guid, decimal> Rollup(List<Account> accounts, Dictionary<Guid, Bal> sums)
    {
        var res = new Dictionary<Guid, decimal>();
        var kids = accounts.ToLookup(a => a.ParentId);
        decimal Go(Account a)
        {
            var v = a.IsPostable ? (sums.TryGetValue(a.Id, out var b) ? JournalRules.Balance(a.Normal, b.Debit, b.Credit) : 0)
                : kids[a.Id].Sum(c => c.Normal == a.Normal ? Go(c) : -Go(c));
            res[a.Id] = v; return v;
        }
        foreach (var a in accounts.Where(a => a.ParentId == null)) Go(a);
        return res;
    }
}

[ApiController, Route("api/accounting/reports"), Module(Modules.Accounting)]
public class AccountingReportsController(FuelUpDb db, ActorAccessor actor) : ControllerBase
{
    private AcctBalances B => new(db);

    private async Task<Actor> ReadAsync(string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        if (format == "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        return a;
    }

    /// <summary>«دفتر الأستاذ»: the posted lines of one account (optionally one party / trip / project / truck) with the running balance; each line opens its entry and document.</summary>
    [HttpGet("ledger")]
    public async Task<IActionResult> Ledger([FromQuery] Guid accountId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? customerId, [FromQuery] Guid? carrierId,
        [FromQuery] Guid? driverId, [FromQuery] Guid? tripId, [FromQuery] Guid? contractId, [FromQuery] Guid? vehicleId, [FromQuery] string? partyName, [FromQuery] string? format)
    {
        await ReadAsync(format);
        var acc = await db.Accounts.FirstOrDefaultAsync(x => x.Id == accountId) ?? throw new NotFoundException("الحساب");
        var (f, t) = Acct.Range(from, to);
        var ids = acc.IsPostable ? [acc.Id] : await DescendantsAsync(acc.Id);
        var q = Acct.Posted(db).Where(l => ids.Contains(l.AccountId));
        if (customerId is { } c) q = q.Where(l => l.CustomerId == c);
        if (carrierId is { } k) q = q.Where(l => l.CarrierId == k);
        if (driverId is { } d) q = q.Where(l => l.DriverId == d);
        if (tripId is { } tr) q = q.Where(l => l.TripId == tr);
        if (contractId is { } ct) q = q.Where(l => l.ContractId == ct);
        if (vehicleId is { } v) q = q.Where(l => l.VehicleId == v);
        if (!string.IsNullOrWhiteSpace(partyName)) q = q.Where(l => l.PartyName == partyName);
        var pl = acc.Type is AccountType.Revenue or AccountType.Expense;
        var ys = await B.YearStartAsync(f);
        var open = await q.Where(l => l.Date < f && (!pl || l.Date >= ys)).GroupBy(_ => 1).Select(g => new { d = g.Sum(x => x.Debit), c = g.Sum(x => x.Credit) }).FirstOrDefaultAsync();
        var opening = open is null ? 0 : JournalRules.Balance(acc.Normal, open.d, open.c);
        var lines = await q.Where(l => l.Date >= f && l.Date <= t).OrderBy(l => l.Date).ThenBy(l => l.No).Take(ExportMode.Cap(HttpContext, 5000)).ToListAsync();
        var party = await Acct.PartyNamesAsync(db, lines.Select(l => (l.CustomerId, l.CarrierId, l.DriverId)));
        var tids = lines.Where(l => l.TripId != null).Select(l => l.TripId!.Value).Distinct().ToList();
        var trips = await db.Trips.Where(x => tids.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.No);
        var codes = await db.Accounts.Where(x => ids.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.Code);
        var run = opening;
        var rows = lines.Select(l =>
        {
            run += acc.Normal == NormalBalance.Debit ? l.Debit - l.Credit : l.Credit - l.Debit;
            return new
            {
                l.Id, l.EntryId, entryNo = l.No, l.Date, memo = l.LineMemo ?? l.Memo, entryMemo = l.Memo, code = codes.GetValueOrDefault(l.AccountId), l.Debit, l.Credit, balance = run,
                party = party(l.CustomerId, l.CarrierId, l.DriverId, l.PartyName), tripNo = l.TripId is { } x ? trips.GetValueOrDefault(x) : null, l.TripId,
                l.SourceType, sourceLabel = Acct.SourceLabel(l.SourceType), l.SourceNo, link = Acct.Link(l.SourceType, l.SourceId, l.TripId), docNo = l.DocNo ?? l.SourceNo,
            };
        }).ToList();
        var res = new { account = new { acc.Id, acc.Code, acc.Name, normal = acc.Normal }, from = f, to = t, opening, debit = rows.Sum(r => r.Debit), credit = rows.Sum(r => r.Credit), closing = run, rows };
        if (format != "xlsx") return Ok(res);
        using var wb = new XLWorkbook(); var ws = wb.AddWorksheet("دفتر الأستاذ"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["التاريخ", "رقم القيد", "البيان", "الطرف", "الرحلة", "المستند", "مدين", "دائن", "الرصيد"]);
        var r = 2;
        InvoiceBook.Put(ws, r++, [f.ToString("yyyy-MM-dd"), "", "رصيد أول المدة", "", "", "", null, null, opening]);
        foreach (var x in rows) InvoiceBook.Put(ws, r++, [x.Date.ToString("yyyy-MM-dd"), x.entryNo, x.memo, x.party, x.tripNo, x.docNo, x.Debit, x.Credit, x.balance]);
        InvoiceBook.Put(ws, r, ["", "", "الإجمالي / رصيد آخر المدة", "", "", "", res.debit, res.credit, run]);
        InvoiceBook.Finish(ws);
        ReportGlossary.AddNotesSheet(wb, $"دفتر الأستاذ — {acc.Code} {acc.Name}", [("الرصيد", "رصيد جارٍ باتجاه طبيعة الحساب (مدين للأصول والمصروفات، دائن للخصوم وحقوق الملكية والإيرادات).")], rows.Count, [], $"{f:yyyy-MM-dd} → {t:yyyy-MM-dd}");
        return Acct.Xlsx(this, wb, $"ledger-{acc.Code}");
    }

    private async Task<List<Guid>> DescendantsAsync(Guid id)
    {
        var all = await db.Accounts.Select(a => new { a.Id, a.ParentId, a.IsPostable }).ToListAsync();
        var res = new List<Guid>(); var stack = new Stack<Guid>([id]);
        while (stack.Count > 0) { var x = stack.Pop(); foreach (var c in all.Where(a => a.ParentId == x)) { if (c.IsPostable) res.Add(c.Id); stack.Push(c.Id); } }
        return res;
    }

    /// <summary>«ميزان المراجعة»: opening, movement and closing per account (postable rows; headers rolled up when <paramref name="level"/> is given). Excel = the same rows.</summary>
    [HttpGet("trial-balance")]
    public async Task<IActionResult> TrialBalance([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] int? level, [FromQuery] string? format)
    {
        await ReadAsync(format);
        var (f, t) = Acct.Range(from, to);
        var rows = await B.TrialAsync(f, t);
        var accounts = await db.Accounts.OrderBy(a => a.Code).ToListAsync();
        var byId = accounts.ToDictionary(a => a.Id);
        object Row(Account a, decimal od, decimal oc, decimal md, decimal mc, decimal cd, decimal cc, bool header) => new
        {
            accountId = a.Id, a.Code, a.Name, a.Level, type = a.Type, typeLabel = AcctDefaults.TypeLabel(a.Type), header, openDebit = od, openCredit = oc, moveDebit = md, moveCredit = mc, closeDebit = cd, closeCredit = cc,
        };
        var list = new List<object>();
        var flat = new List<(Account A, decimal od, decimal oc, decimal md, decimal mc, decimal cd, decimal cc, bool H)>();
        if (level is { } lv)
        {
            // roll the postable rows up to the accounts of the chosen level
            Account Up(Account a) { while (a.Level > lv && a.ParentId is { } p) a = byId[p]; return a; }
            foreach (var g in rows.GroupBy(r => Up(r.Account)).OrderBy(g => g.Key.Code))
            {
                decimal on = g.Sum(r => r.OpenDebit - r.OpenCredit), cn = g.Sum(r => r.CloseDebit - r.CloseCredit);
                flat.Add((g.Key, Math.Max(on, 0), Math.Max(-on, 0), g.Sum(r => r.MoveDebit), g.Sum(r => r.MoveCredit), Math.Max(cn, 0), Math.Max(-cn, 0), !g.Key.IsPostable));
            }
        }
        else flat.AddRange(rows.Select(r => (r.Account, r.OpenDebit, r.OpenCredit, r.MoveDebit, r.MoveCredit, r.CloseDebit, r.CloseCredit, false)));
        foreach (var x in flat) list.Add(Row(x.A, x.od, x.oc, x.md, x.mc, x.cd, x.cc, x.H));
        var tot = new
        {
            openDebit = flat.Sum(x => x.od), openCredit = flat.Sum(x => x.oc), moveDebit = flat.Sum(x => x.md), moveCredit = flat.Sum(x => x.mc), closeDebit = flat.Sum(x => x.cd), closeCredit = flat.Sum(x => x.cc),
        };
        var balanced = tot.openDebit == tot.openCredit && tot.moveDebit == tot.moveCredit && tot.closeDebit == tot.closeCredit;
        if (format != "xlsx") return Ok(new { from = f, to = t, rows = list, totals = tot, balanced });
        using var wb = new XLWorkbook(); var ws = wb.AddWorksheet("ميزان المراجعة"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["رمز الحساب", "اسم الحساب", "النوع", "رصيد أول المدة مدين", "رصيد أول المدة دائن", "حركة الفترة مدين", "حركة الفترة دائن", "رصيد آخر المدة مدين", "رصيد آخر المدة دائن"]);
        var r = 2;
        foreach (var x in flat) InvoiceBook.Put(ws, r++, [x.A.Code, x.A.Name, AcctDefaults.TypeLabel(x.A.Type), x.od, x.oc, x.md, x.mc, x.cd, x.cc]);
        InvoiceBook.Put(ws, r, ["", "الإجمالي", "", tot.openDebit, tot.openCredit, tot.moveDebit, tot.moveCredit, tot.closeDebit, tot.closeCredit]);
        InvoiceBook.Finish(ws);
        ReportGlossary.AddNotesSheet(wb, "ميزان المراجعة",
            [("رصيد أول المدة", "مجموع القيود المرحّلة قبل بداية الفترة. حسابات الإيرادات والمصروفات تبدأ كل سنة مالية من الصفر، ونتيجة السنوات السابقة غير المقفلة تظهر في الأرباح المبقاة."),
             ("حركة الفترة", "مجموع المدين والدائن للقيود المرحّلة في الفترة."), ("رصيد آخر المدة", "أول المدة + الحركة.")], flat.Count, [], $"{f:yyyy-MM-dd} → {t:yyyy-MM-dd}");
        return Acct.Xlsx(this, wb, "trial-balance");
    }

    public record StmtLine(Guid AccountId, string Code, string Name, int Level, bool Header, decimal Amount);

    private static List<StmtLine> StmtSection(List<Account> accounts, Dictionary<Guid, decimal> roll, AccountType type, int depth)
    {
        var res = new List<StmtLine>();
        foreach (var a in accounts.Where(a => a.Type == type && a.Level <= depth && roll.GetValueOrDefault(a.Id) != 0 || a.Type == type && a.ParentId == null))
            res.Add(new StmtLine(a.Id, a.Code, a.Name, a.Level, !a.IsPostable, roll.GetValueOrDefault(a.Id)));
        return res;
    }

    /// <summary>«قائمة الدخل»: revenues − costs − expenses of a period; optionally one project / trip / truck / customer (profitability). Each line drills to the ledger.</summary>
    [HttpGet("income-statement")]
    public async Task<IActionResult> Income([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? contractId, [FromQuery] Guid? tripId, [FromQuery] Guid? vehicleId,
        [FromQuery] Guid? customerId, [FromQuery] int depth = 3, [FromQuery] string? format = null)
    {
        await ReadAsync(format);
        var (f, t) = Acct.Range(from, to);
        var accounts = await db.Accounts.OrderBy(a => a.Code).ToListAsync();
        var roll = AcctBalances.Rollup(accounts, await B.SumAsync(f, t, contractId, tripId, vehicleId, customerId));
        var rev = StmtSection(accounts, roll, AccountType.Revenue, depth); var exp = StmtSection(accounts, roll, AccountType.Expense, depth);
        var revenue = accounts.Where(a => a.Type == AccountType.Revenue && a.ParentId == null).Sum(a => roll.GetValueOrDefault(a.Id));
        var expenses = accounts.Where(a => a.Type == AccountType.Expense && a.ParentId == null).Sum(a => roll.GetValueOrDefault(a.Id));
        var res = new { from = f, to = t, revenue, expenses, net = revenue - expenses, revenueLines = rev, expenseLines = exp };
        if (format != "xlsx") return Ok(res);
        using var wb = new XLWorkbook(); var ws = wb.AddWorksheet("قائمة الدخل"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["رمز الحساب", "البند", "المبلغ"]);
        var r = 2;
        foreach (var x in rev) InvoiceBook.Put(ws, r++, [x.Code, new string(' ', (x.Level - 1) * 3) + x.Name, x.Amount]);
        InvoiceBook.Put(ws, r++, ["", "إجمالي الإيرادات", revenue]);
        foreach (var x in exp) InvoiceBook.Put(ws, r++, [x.Code, new string(' ', (x.Level - 1) * 3) + x.Name, x.Amount]);
        InvoiceBook.Put(ws, r++, ["", "إجمالي التكاليف والمصروفات", expenses]);
        InvoiceBook.Put(ws, r, ["", "صافي الربح (الخسارة)", revenue - expenses]);
        InvoiceBook.Finish(ws);
        return Acct.Xlsx(this, wb, "income-statement");
    }

    /// <summary>«قائمة المركز المالي» at a date: assets = liabilities + equity (+ the year's result not yet closed).</summary>
    [HttpGet("balance-sheet")]
    public async Task<IActionResult> BalanceSheet([FromQuery] DateOnly? at, [FromQuery] int depth = 3, [FromQuery] string? format = null)
    {
        await ReadAsync(format);
        var d = at ?? ContractsController.Today();
        var accounts = await db.Accounts.OrderBy(a => a.Code).ToListAsync();
        var sums = await B.SumAsync(null, d);
        var roll = AcctBalances.Rollup(accounts, sums);
        decimal Top(AccountType ty) => accounts.Where(a => a.Type == ty && a.ParentId == null).Sum(a => roll.GetValueOrDefault(a.Id));
        var result = Top(AccountType.Revenue) - Top(AccountType.Expense);   // all unclosed results (current + earlier years not closed)
        var assets = Top(AccountType.Asset); var liabilities = Top(AccountType.Liability); var equity = Top(AccountType.Equity);
        var res = new
        {
            at = d, assets, liabilities, equity, result, liabilitiesAndEquity = liabilities + equity + result, balanced = assets == liabilities + equity + result,
            assetLines = StmtSection(accounts, roll, AccountType.Asset, depth), liabilityLines = StmtSection(accounts, roll, AccountType.Liability, depth), equityLines = StmtSection(accounts, roll, AccountType.Equity, depth),
        };
        if (format != "xlsx") return Ok(res);
        using var wb = new XLWorkbook(); var ws = wb.AddWorksheet("المركز المالي"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["رمز الحساب", "البند", "المبلغ"]);
        var r = 2;
        foreach (var x in res.assetLines) InvoiceBook.Put(ws, r++, [x.Code, new string(' ', (x.Level - 1) * 3) + x.Name, x.Amount]);
        InvoiceBook.Put(ws, r++, ["", "إجمالي الأصول", assets]);
        foreach (var x in res.liabilityLines.Concat(res.equityLines)) InvoiceBook.Put(ws, r++, [x.Code, new string(' ', (x.Level - 1) * 3) + x.Name, x.Amount]);
        InvoiceBook.Put(ws, r++, ["", "نتيجة الفترة غير المقفلة", result]);
        InvoiceBook.Put(ws, r, ["", "إجمالي الخصوم وحقوق الملكية", liabilities + equity + result]);
        InvoiceBook.Finish(ws);
        return Acct.Xlsx(this, wb, "balance-sheet");
    }

    /// <summary>«قائمة التدفقات النقدية» (indirect, basic): net result, depreciation, change in working capital, investing (fixed assets), financing (equity / loans) = change in cash.</summary>
    [HttpGet("cash-flow")]
    public async Task<IActionResult> CashFlow([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? format)
    {
        await ReadAsync(format);
        var (f, t) = Acct.Range(from, to);
        var accounts = await db.Accounts.ToListAsync();
        var cashIds = (await db.BankAccounts.Select(b => b.AccountId).ToListAsync()).ToHashSet();
        var move = await B.SumAsync(f, t);
        var opening = await B.SumAsync(null, f.AddDays(-1));
        decimal Net(Func<Account, bool> p) => accounts.Where(p).Sum(a => move.TryGetValue(a.Id, out var b) ? b.Debit - b.Credit : 0);   // net debit movement
        bool Under(Account a, string code) => a.Code.StartsWith(code);
        var result = -Net(a => a.Type is AccountType.Revenue or AccountType.Expense);
        var depMap = await db.AcctMappings.Where(m => m.Key == "accumulated_depreciation").Select(m => m.AccountId).FirstOrDefaultAsync();
        var depreciation = -Net(a => a.Id == depMap);
        var workingCapital = -Net(a => !cashIds.Contains(a.Id) && a.Id != depMap && (a.Type == AccountType.Asset && Under(a, "11") || a.Type == AccountType.Liability && Under(a, "21")));
        var investing = -Net(a => a.Type == AccountType.Asset && !Under(a, "11") && a.Id != depMap && !cashIds.Contains(a.Id));
        var financing = -Net(a => a.Type == AccountType.Equity || a.Type == AccountType.Liability && !Under(a, "21"));
        var cashChange = Net(a => cashIds.Contains(a.Id));
        var operating = result + depreciation + workingCapital;
        var cashOpen = accounts.Where(a => cashIds.Contains(a.Id)).Sum(a => opening.TryGetValue(a.Id, out var b) ? b.Debit - b.Credit : 0);
        var res = new { from = f, to = t, result, depreciation, workingCapital, operating, investing, financing, total = operating + investing + financing, cashChange, cashOpen, cashClose = cashOpen + cashChange,
            reconciles = operating + investing + financing == cashChange };
        if (format != "xlsx") return Ok(res);
        using var wb = new XLWorkbook(); var ws = wb.AddWorksheet("التدفقات النقدية"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["البند", "المبلغ"]);
        var rows = new (string, decimal)[] { ("صافي الربح (الخسارة)", result), ("يضاف: الإهلاك", depreciation), ("التغير في رأس المال العامل", workingCapital), ("صافي التدفق من الأنشطة التشغيلية", operating),
            ("صافي التدفق من الأنشطة الاستثمارية", investing), ("صافي التدفق من الأنشطة التمويلية", financing), ("صافي التغير في النقد", cashChange), ("النقد أول الفترة", cashOpen), ("النقد آخر الفترة", cashOpen + cashChange) };
        var r = 2; foreach (var (n, v) in rows) InvoiceBook.Put(ws, r++, [n, v]);
        InvoiceBook.Finish(ws);
        return Acct.Xlsx(this, wb, "cash-flow");
    }

    /// <summary>«الربحية من الدفاتر»: revenue and cost of posted lines grouped by trip, truck, project or customer, with litres delivered and cost per litre.</summary>
    [HttpGet("profitability")]
    public async Task<IActionResult> Profitability([FromQuery] string by, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? format)
    {
        await ReadAsync(format);
        if (by is not ("trip" or "vehicle" or "contract" or "customer")) throw new DomainException("التجميع: trip أو vehicle أو contract أو customer.");
        var (f, t) = Acct.Range(from, to);
        var types = await db.Accounts.ToDictionaryAsync(a => a.Id, a => a.Type);
        var lines = await Acct.Posted(db).Where(l => l.Date >= f && l.Date <= t).Select(l => new { l.AccountId, l.Debit, l.Credit, l.TripId, l.VehicleId, l.ContractId, l.CustomerId }).ToListAsync();
        lines = lines.Where(l => types.GetValueOrDefault(l.AccountId) is AccountType.Revenue or AccountType.Expense).ToList();
        // the trip dimension carries its truck / project / customer to every line of the trip
        var tripIds = lines.Where(l => l.TripId != null).Select(l => l.TripId!.Value).Distinct().ToList();
        var trips = await db.Trips.Where(x => tripIds.Contains(x.Id)).Select(x => new { x.Id, x.No, x.VehicleId, x.CustomerId, x.OrderId }).ToDictionaryAsync(x => x.Id);
        var qty = await db.TripDeliveries.Where(x => tripIds.Contains(x.TripId)).GroupBy(x => x.TripId).Select(g => new { g.Key, q = g.Sum(x => x.Received ?? 0) }).ToDictionaryAsync(x => x.Key, x => x.q);
        Guid? Key(dynamic l) => by switch
        {
            "trip" => (Guid?)l.TripId,
            "vehicle" => (Guid?)l.VehicleId ?? (l.TripId is Guid t1 && trips.TryGetValue(t1, out var a) ? a.VehicleId : null),
            "contract" => (Guid?)l.ContractId,
            _ => (Guid?)l.CustomerId ?? (l.TripId is Guid t2 && trips.TryGetValue(t2, out var b) ? b.CustomerId : (Guid?)null),
        };
        var groups = lines.GroupBy(l => Key(l)).Where(g => g.Key != null).Select(g =>
        {
            var revenue = g.Where(l => types[l.AccountId] == AccountType.Revenue).Sum(l => l.Credit - l.Debit);
            var cost = g.Where(l => types[l.AccountId] == AccountType.Expense).Sum(l => l.Debit - l.Credit);
            var litres = g.Where(l => l.TripId != null).Select(l => l.TripId!.Value).Distinct().Sum(id => qty.GetValueOrDefault(id));
            return new { id = g.Key!.Value, revenue, cost, profit = revenue - cost, margin = revenue == 0 ? (decimal?)null : Math.Round((revenue - cost) / revenue * 100, 1), litres,
                costPerLitre = litres == 0 ? (decimal?)null : Math.Round(cost / litres, 4), trips = g.Where(l => l.TripId != null).Select(l => l.TripId).Distinct().Count() };
        }).ToList();
        var ids = groups.Select(x => x.id).ToList();
        var names = by switch
        {
            "trip" => trips.Where(x => ids.Contains(x.Key)).ToDictionary(x => x.Key, x => x.Value.No),
            "vehicle" => await db.Vehicles.Where(x => ids.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.Plate),
            "contract" => await db.Contracts.Where(x => ids.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.No + " · " + x.Title),
            _ => await db.Customers.Where(x => ids.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.Name),
        };
        var rows = groups.Select(x => new { x.id, name = names.GetValueOrDefault(x.id) ?? "—", x.revenue, x.cost, x.profit, x.margin, x.litres, x.costPerLitre, x.trips }).OrderByDescending(x => x.revenue).ToList();
        var unassigned = new { revenue = lines.Where(l => Key(l) == null && types[l.AccountId] == AccountType.Revenue).Sum(l => l.Credit - l.Debit),
            cost = lines.Where(l => Key(l) == null && types[l.AccountId] == AccountType.Expense).Sum(l => l.Debit - l.Credit) };
        if (format != "xlsx") return Ok(new { by, from = f, to = t, rows, unassigned });
        using var wb = new XLWorkbook(); var ws = wb.AddWorksheet("الربحية"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, [by switch { "trip" => "الرحلة", "vehicle" => "الشاحنة", "contract" => "المشروع / العقد", _ => "العميل" }, "الإيراد", "التكلفة", "الربح", "الهامش %", "اللترات المسلّمة", "تكلفة اللتر", "الرحلات"]);
        var r = 2; foreach (var x in rows) InvoiceBook.Put(ws, r++, [x.name, x.revenue, x.cost, x.profit, x.margin, x.litres, x.costPerLitre, x.trips]);
        InvoiceBook.Finish(ws);
        return Acct.Xlsx(this, wb, $"profitability-{by}");
    }

}

[ApiController, Route("api/accounting/trips"), Module(Modules.Accounting)]
public class TripFinanceController(FuelUpDb db, ActorAccessor actor, ProfitService profit) : ControllerBase
{
    /// <summary>«مالية الرحلة»: transport / supply value, diesel, driver or carrier due, approved waiting and other costs — each estimated / recorded / approved / posted —
    /// the profit, the pre-billing match (order, approved price, delivered quantity, certificate) and the entries of the trip.</summary>
    [HttpGet("{id:guid}/finance")]
    public async Task<IActionResult> TripFinance(Guid id)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.Accounting) && !a.Can(Section.Costs)) throw new ForbiddenException();
        var trip = await db.Trips.Include(x => x.Deliveries).Include(x => x.Loading).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الرحلة");
        var p = (await profit.BuildAsync(new ProfitFilter(null, null, null, null, null, null, TripId: id))).Trips.FirstOrDefault();
        var entries = await db.JournalEntries.Where(e => e.Lines.Any(l => l.TripId == id) || (e.SourceType == "trip" && e.SourceId == id)).OrderBy(e => e.Date)
            .Select(e => new { e.Id, e.No, e.Date, e.Memo, e.SourceType, e.SourceNo, e.SourceEvent, status = e.Status, amount = e.TotalDebit }).ToListAsync();
        var tripLines = await Acct.Posted(db).Where(l => l.TripId == id).ToListAsync();
        var types = await db.Accounts.ToDictionaryAsync(x => x.Id, x => x.Type);
        var glRevenue = tripLines.Where(l => types[l.AccountId] == AccountType.Revenue).Sum(l => l.Credit - l.Debit);
        var glCost = tripLines.Where(l => types[l.AccountId] == AccountType.Expense).Sum(l => l.Debit - l.Credit);
        var postedSources = tripLines.Select(l => l.SourceType).Distinct().ToHashSet();
        string State(Figure f, string source) => f.Basis == "none" ? "none" : postedSources.Contains(source) ? "posted" : f.Basis == "recorded" ? "approved" : "estimated";
        string Label(string s) => s switch { "posted" => "مرحّل", "approved" => "معتمد", "recorded" => "مسجّل", "estimated" => "تقديري", _ => "لا يوجد" };
        object Part(string key, string label, Figure f, string source)
        {
            var st = State(f, source);
            // an operating cost is «مسجّل» until finance approves it (that approval posts it)
            if (source == "cost" && f.Basis == "recorded" && st != "posted") st = "recorded";
            return new { key, label, amount = f.Amount, basis = f.Basis, state = st, stateLabel = Label(st), source = f.Source };
        }
        var parts = p is null ? [] : new List<object>
        {
            Part("revenue", "قيمة النقل والتوريد", p.Revenue, "invoice"), Part("fuel", "تكلفة الديزل", p.Fuel, "cost"), Part("allowance", "مستحق السائق", p.Allowance, "allowance"),
            Part("carrier", "مستحق الناقل", p.CarrierCost, "bill"), Part("waiting", "الانتظار (المعتمد)", p.Waiting, "charge"), Part("toll", "رسوم الطريق", p.Toll, "cost"), Part("other", "تكاليف أخرى", p.Other, "cost"),
        };
        // pre-billing match: the order, the approved price, the delivered quantity (proof / meter) and the certificate
        var order = trip.OrderId is { } oid ? await db.Orders.Where(o => o.Id == oid).Select(o => new { o.Id, o.No, Qty = o.QtyRequested, o.Status }).FirstOrDefaultAsync() : null;
        var delivered = trip.Deliveries.Sum(d => d.Received ?? 0);
        var loaded = trip.Loading?.Qty ?? 0;
        var invLines = await db.InvoiceLines.Where(l => l.TripId == id).Join(db.Invoices, l => l.InvoiceId, i => i.Id, (l, i) => new { i.Id, i.No, i.Status, l.Qty, Rate = l.UnitPrice, l.Amount, l.Kind }).ToListAsync();
        var checks = new List<object>();
        void Check(string key, string label, bool ok, string detail, string? evidence = null) => checks.Add(new { key, label, ok, detail, evidence });
        Check("order", "طلب العميل", order != null, order is null ? "الرحلة بلا طلب" : $"الطلب {order.No} بكمية {order.Qty:#,0}", order is null ? null : $"/orders/{order.Id}");
        // the delivered quantity: received at the stations, against the loaded quantity (0.5%) and within what the order asked for (all its trips)
        var orderDelivered = order is null ? 0 : (await db.Trips.Where(x => x.OrderId == order.Id && x.Status != TripStatus.Cancelled).SelectMany(x => x.Deliveries).Select(d => d.Received ?? 0).ToListAsync()).Sum();
        Check("qty", "كمية التسليم", delivered > 0 && (loaded == 0 || Math.Abs(loaded - delivered) <= loaded * 0.005m) && (order is null || orderDelivered <= order.Qty * 1.005m),
            $"مسلّم {delivered:#,0} لتر · محمّل {loaded:#,0}" + (order is null ? "" : $" · الطلب {order.Qty:#,0} (مسلّم من كل رحلاته {orderDelivered:#,0})"),
            string.Join("، ", trip.Deliveries.Select(d => $"محطة {d.Seq}: {d.Site}" + (d.ReceiptNo is null ? "" : $" · سند {d.ReceiptNo}") + (d.TicketNo is null ? "" : $" · تذكرة {d.TicketNo}") + (d.MeterBefore is { } s && d.MeterAfter is { } e ? $" · العداد {s:#,0} → {e:#,0}" : ""))));
        Check("price", "السعر المعتمد", trip.Rate is > 0, trip.Rate is { } rt ? $"سعر الرحلة {rt:#,0.00}" : "لا سعر معتمد للرحلة");
        // a trip line bills one trip (flat price) or the delivered litres; the trip is billed once
        bool QtyOk(decimal q) => q == 1 || Math.Abs(q - delivered) < 0.5m;
        var issuedTrip = invLines.Where(l => l.Status == InvoiceStatus.Issued && l.Kind == "Trip").ToList();
        if (invLines.Count > 0)
            Check("invoice", "مطابقة الفاتورة", issuedTrip.Count <= 1 && invLines.Where(l => l.Kind == "Trip").All(l => QtyOk(l.Qty)),
                string.Join("، ", invLines.Select(l => $"{l.No}: {l.Qty:#,0.##} × {l.Rate:#,0.00} = {l.Amount:#,0.00} ({(l.Status == InvoiceStatus.Issued ? "صادرة" : "مسودة")})")), $"/invoices/{invLines[0].Id}");
        // the certificate (مستخلص) when the trip is claimed in one: approved quantity against the delivered one
        var certLine = await db.Set<CertificateLine>().Where(l => l.TripId == id).Join(db.Set<ProgressCertificate>(), l => l.CertificateId, c => c.Id, (l, c) => new { c.Id, c.No, l.Qty, l.ApprovedQty, l.Amount, l.ApprovedAmount }).FirstOrDefaultAsync();
        if (certLine != null)
            Check("certificate", "المستخلص", QtyOk(certLine.Qty) && (certLine.ApprovedQty is null || certLine.ApprovedQty == certLine.Qty),
                $"{certLine.No}: مطالب {certLine.Qty:#,0} · معتمد {(certLine.ApprovedQty is { } aq ? aq.ToString("#,0") : "—")} · {certLine.ApprovedAmount ?? certLine.Amount:#,0.00}", $"/projects/certificates/{certLine.Id}");
        var corrections = await db.Set<TripCorrection>().Where(c => c.TripId == id).Select(c => new { c.Field, c.OldValue, c.NewValue, c.Reason, c.At }).ToListAsync();
        return Ok(new
        {
            trip = new { trip.Id, trip.No, status = trip.Status, trip.Rate, delivered, loaded, trip.CarrierId, trip.VehicleId, trip.CustomerId },
            parts, profit = p is null ? (decimal?)null : p.Profit, costs = p?.Costs, margin = p?.Margin, estimated = p?.Estimated,
            gl = new { revenue = glRevenue, cost = glCost, profit = glRevenue - glCost }, entries, checks, corrections,
            invoices = invLines.Select(l => new { l.Id, l.No, status = l.Status, l.Qty, l.Rate, l.Amount }).DistinctBy(x => x.Id),
        });
    }
}
