using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Text;
using System.Text.Json;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «المحاسبة والمالية» — banks, cash boxes and cards: accounts linked to the ledger, statement import (CSV / Excel with mapped columns), reconciliation
// (auto by amount / date / reference, manual, differences with reasons, booking bank-only items, locking); and VAT: the return by KSA boxes from the
// posted lines with drill-down, reconciliation to the VAT accounts, the Excel working file, approved snapshots and the filing reference.

public record BankAccountInput([Required, StringLength(100, MinimumLength = 2)] string Name, [Required] string Kind, [StringLength(100)] string? BankName, [StringLength(34)] string? Iban,
    Guid AccountId, [StringLength(3)] string? Currency, bool IsActive = true, bool IsDefault = false);
public record ColumnMap(int HeaderRow = 1, int DateCol = 1, int DescriptionCol = 2, int? RefCol = 3, int? AmountCol = 4, int? DebitCol = null, int? CreditCol = null, [StringLength(20)] string? DateFormat = null,
    decimal? Opening = null, decimal? Closing = null);
public record MatchInput([Required, MinLength(1)] List<Guid> JournalLineIds, [StringLength(300)] string? DiffReason);
public record BookLineInput(Guid AccountId, [Required, StringLength(300, MinimumLength = 3)] string Memo, [StringLength(10)] string? TaxCode);
public record LockInput(DateOnly To);
public record VatReturnInput(DateOnly From, DateOnly To, decimal Corrections = 0, decimal CarriedForward = 0, [StringLength(1000)] string? Notes = null);
public record FileInput([Required, StringLength(80, MinimumLength = 3)] string FilingRef, DateOnly? FiledOn);

[ApiController, Route("api/accounting/banks"), Module(Modules.Accounting)]
public class BankAccountsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    public static readonly string[] Kinds = ["Bank", "Cash", "Card", "Cheques"];
    public static string KindLabel(string k) => k switch { "Bank" => "حساب بنكي", "Cash" => "صندوق نقدي", "Card" => "بطاقة ائتمان", "Cheques" => "حافظة شيكات", _ => k };

    /// <summary>«البنوك والصناديق»: each account with its ledger balance, the last statement and what is not reconciled.</summary>
    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var banks = await db.BankAccounts.OrderByDescending(b => b.IsActive).ThenBy(b => b.Name).ToListAsync();
        var ids = banks.Select(b => b.AccountId).ToList();
        var bal = await Acct.Posted(db).Where(l => ids.Contains(l.AccountId)).GroupBy(l => l.AccountId).Select(g => new { g.Key, b = g.Sum(x => x.Debit - x.Credit) }).ToDictionaryAsync(x => x.Key, x => x.b);
        var acc = await db.Accounts.Where(x => ids.Contains(x.Id)).ToDictionaryAsync(x => x.Id);
        var pending = await db.BankStatementLines.Where(l => l.State == BankLineState.Pending).GroupBy(l => l.BankAccountId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var last = await db.BankStatements.GroupBy(s => s.BankAccountId).Select(g => new { g.Key, to = g.Max(s => s.To) }).ToDictionaryAsync(x => x.Key, x => x.to);
        return Ok(banks.Select(b => new
        {
            b.Id, b.Name, b.Kind, kindLabel = KindLabel(b.Kind), b.BankName, b.Iban, b.AccountId, code = acc.GetValueOrDefault(b.AccountId)?.Code, account = acc.GetValueOrDefault(b.AccountId)?.Name,
            b.Currency, b.IsActive, b.IsDefault, balance = bal.GetValueOrDefault(b.AccountId) * (acc.GetValueOrDefault(b.AccountId)?.Type == AccountType.Liability ? -1 : 1),
            pendingLines = pending.GetValueOrDefault(b.Id), lastStatementTo = last.TryGetValue(b.Id, out var d) ? d : (DateOnly?)null,
        }));
    }

    private async Task Check(BankAccountInput i, Guid? self)
    {
        if (!Kinds.Contains(i.Kind)) throw new DomainException("النوع: حساب بنكي أو صندوق أو بطاقة ائتمان أو حافظة شيكات.");
        var acc = await db.Accounts.FirstOrDefaultAsync(x => x.Id == i.AccountId) ?? throw new NotFoundException("حساب الأستاذ");
        if (!acc.IsPostable) throw new DomainException("اربط الحساب بحساب فرعي في الدليل.");
        if (i.Kind == "Card" ? acc.Type != AccountType.Liability : i.Kind == "Cheques" ? acc.Type is not (AccountType.Asset or AccountType.Liability) : acc.Type != AccountType.Asset) throw new DomainException(i.Kind == "Card" ? "بطاقة الائتمان تُربط بحساب التزام." : "الحساب البنكي أو الصندوق يُربط بحساب أصل.");
        if (await db.BankAccounts.AnyAsync(b => b.AccountId == i.AccountId && b.Id != self)) throw new DomainException($"الحساب {acc.Code} مربوط بحساب بنكي آخر.");
    }

    [HttpPost]
    public async Task<IActionResult> Add(BankAccountInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        await new AcctBooks(db).RequireAsync();
        await Check(i, null);
        var b = new BankAccount { Name = i.Name.Trim(), Kind = i.Kind, BankName = i.BankName?.Trim(), Iban = i.Iban?.Trim(), AccountId = i.AccountId, Currency = (i.Currency ?? "SAR").ToUpperInvariant(), IsActive = i.IsActive };
        if (i.IsDefault) { foreach (var x in await db.BankAccounts.Where(x => x.IsDefault).ToListAsync()) x.IsDefault = false; b.IsDefault = true; }
        db.BankAccounts.Add(b);
        audit.Write(a, "accounting", b.Id, "إضافة حساب بنكي", $"{b.Name} · {KindLabel(b.Kind)}");
        await db.SaveChangesAsync();
        return Ok(new { b.Id, b.Name });
    }

    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Edit(Guid id, BankAccountInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctClose, PermissionLevel.Edit);
        var b = await db.BankAccounts.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الحساب البنكي");
        await Check(i, id);
        if (b.AccountId != i.AccountId && await db.JournalLines.AnyAsync(l => l.AccountId == b.AccountId)) throw new DomainException("للحساب حركات: لا يتغير حساب الأستاذ المربوط.");
        (b.Name, b.Kind, b.BankName, b.Iban, b.AccountId, b.Currency, b.IsActive) = (i.Name.Trim(), i.Kind, i.BankName?.Trim(), i.Iban?.Trim(), i.AccountId, (i.Currency ?? "SAR").ToUpperInvariant(), i.IsActive);
        if (i.IsDefault && !b.IsDefault) { foreach (var x in await db.BankAccounts.Where(x => x.IsDefault).ToListAsync()) x.IsDefault = false; b.IsDefault = true; }
        audit.Write(a, "accounting", b.Id, "تعديل حساب بنكي", b.Name);
        await db.SaveChangesAsync();
        return Ok(new { b.Id, b.Name });
    }
}

[ApiController, Route("api/accounting/reconciliation"), Module(Modules.Accounting)]
public class BankReconciliationController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    private const int MaxFile = 3 * 1024 * 1024;

    private record Parsed(int Row, DateOnly Date, string Description, string? Ref, decimal Amount);

    private static List<string[]> ReadRows(IFormFile file, byte[] bytes)
    {
        var name = file.FileName.ToLowerInvariant();
        if (name.EndsWith(".xlsx"))
        {
            using var wb = new XLWorkbook(new MemoryStream(bytes));
            var ws = wb.Worksheets.First();
            var last = ws.LastColumnUsed()?.ColumnNumber() ?? 0;
            return ws.RowsUsed().Select(r => Enumerable.Range(1, last).Select(c =>
            {
                var cell = r.Cell(c);
                return cell.DataType == XLDataType.DateTime ? cell.GetDateTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                    : cell.DataType == XLDataType.Number ? cell.GetDouble().ToString(CultureInfo.InvariantCulture) : cell.GetString();
            }).ToArray()).ToList();
        }
        if (!name.EndsWith(".csv") && !name.EndsWith(".txt")) throw new DomainException("الملف ‎.csv أو ‎.xlsx.");
        var text = Encoding.UTF8.GetString(bytes).TrimStart('\uFEFF');
        var sep = text.Split('\n').FirstOrDefault()?.Count(c => c == ';') > text.Split('\n').FirstOrDefault()?.Count(c => c == ',') ? ';' : ',';
        return text.Split('\n').Select(l => l.TrimEnd('\r')).Where(l => l.Trim() != "").Select(l => Csv(l, sep)).ToList();
    }

    private static string[] Csv(string line, char sep)
    {
        var res = new List<string>(); var sb = new StringBuilder(); var q = false;
        for (var i = 0; i < line.Length; i++)
        {
            var c = line[i];
            if (q) { if (c == '"' && i + 1 < line.Length && line[i + 1] == '"') { sb.Append('"'); i++; } else if (c == '"') q = false; else sb.Append(c); }
            else if (c == '"') q = true;
            else if (c == sep) { res.Add(sb.ToString()); sb.Clear(); }
            else sb.Append(c);
        }
        res.Add(sb.ToString());
        return res.ToArray();
    }

    private static decimal? Num(string? s)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        var t = s.Trim().Replace(",", "").Replace(" ", "").Replace("SAR", "").Replace("ر.س", "");
        var neg = t.StartsWith('(') && t.EndsWith(')');
        t = t.Trim('(', ')');
        return decimal.TryParse(t, NumberStyles.Any, CultureInfo.InvariantCulture, out var v) ? (neg ? -v : v) : throw new DomainException($"قيمة غير رقمية: «{s}».");
    }

    private static DateOnly ParseDate(string s, string? fmt)
    {
        s = s.Trim();
        if (fmt != null && DateOnly.TryParseExact(s, fmt, CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) return d;
        foreach (var f in new[] { "yyyy-MM-dd", "dd/MM/yyyy", "d/M/yyyy", "dd-MM-yyyy", "yyyy/MM/dd", "MM/dd/yyyy" })
            if (DateOnly.TryParseExact(s, f, CultureInfo.InvariantCulture, DateTimeStyles.None, out d)) return d;
        if (DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.None, out var dt)) return DateOnly.FromDateTime(dt);
        throw new DomainException($"تاريخ غير مفهوم: «{s}» (حدّد صيغة التاريخ).");
    }

    private async Task<(List<Parsed> Lines, List<object> Errors, string[] Headers)> ParseAsync(IFormFile file, ColumnMap m)
    {
        if (file is null || file.Length == 0) throw new DomainException("اختر ملف كشف البنك.");
        if (file.Length > MaxFile) throw new DomainException("حجم الملف أكبر من 3 ميجابايت.");
        await using var s = file.OpenReadStream(); using var ms = new MemoryStream(); await s.CopyToAsync(ms);
        List<string[]> rows;
        try { rows = ReadRows(file, ms.ToArray()); } catch (DomainException) { throw; } catch (Exception) { throw new DomainException("تعذّرت قراءة الملف."); }
        if (rows.Count < m.HeaderRow) throw new DomainException("الملف فارغ.");
        var headers = m.HeaderRow > 0 ? rows[m.HeaderRow - 1] : [];
        var lines = new List<Parsed>(); var errors = new List<object>();
        string? Cell(string[] r, int? c) => c is { } i && i >= 1 && i <= r.Length ? r[i - 1] : null;
        for (var i = m.HeaderRow; i < rows.Count; i++)
        {
            var r = rows[i];
            try
            {
                var ds = Cell(r, m.DateCol);
                if (string.IsNullOrWhiteSpace(ds)) continue;
                var amount = m.AmountCol is { } ? Num(Cell(r, m.AmountCol)) ?? 0 : (Num(Cell(r, m.CreditCol)) ?? 0) - (Num(Cell(r, m.DebitCol)) ?? 0);
                if (amount == 0) continue;
                lines.Add(new Parsed(i + 1, ParseDate(ds, m.DateFormat), (Cell(r, m.DescriptionCol) ?? "").Trim(), Cell(r, m.RefCol)?.Trim() is { Length: > 0 } rf ? rf : null, JournalRules.R(amount)));
            }
            catch (DomainException e) { errors.Add(new { row = i + 1, error = e.Message }); }
        }
        return (lines, errors, headers);
    }

    /// <summary>Reads a bank statement with the given column mapping and shows the lines, the errors and those already imported (Accounting: Edit).</summary>
    [HttpPost("{bankId:guid}/preview"), RequestSizeLimit(MaxFile + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = MaxFile + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Preview(Guid bankId, [FromForm] IFormFile file, [FromForm] string? map)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        _ = await db.BankAccounts.FirstOrDefaultAsync(b => b.Id == bankId) ?? throw new NotFoundException("الحساب البنكي");
        var m = Map(map);
        var (lines, errors, headers) = await ParseAsync(file, m);
        var dup = await DuplicatesAsync(bankId, lines);
        return Ok(new { headers, map = m, lines = lines.Select(l => new { l.Row, l.Date, l.Description, l.Ref, l.Amount, duplicate = dup.Contains(l) }), errors,
            totals = new { count = lines.Count, deposits = lines.Where(l => l.Amount > 0).Sum(l => l.Amount), withdrawals = lines.Where(l => l.Amount < 0).Sum(l => -l.Amount), duplicates = dup.Count } });
    }

    private static ColumnMap Map(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new ColumnMap();
        try { return JsonSerializer.Deserialize<ColumnMap>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web)) ?? new ColumnMap(); }
        catch (JsonException) { throw new DomainException("ربط الأعمدة غير صالح."); }
    }

    private async Task<HashSet<Parsed>> DuplicatesAsync(Guid bankId, List<Parsed> lines)
    {
        if (lines.Count == 0) return [];
        var from = lines.Min(l => l.Date); var to = lines.Max(l => l.Date);
        var have = (await db.BankStatementLines.Where(l => l.BankAccountId == bankId && l.Date >= from && l.Date <= to).Select(l => new { l.Date, l.Amount, l.Ref, l.Description }).ToListAsync())
            .Select(x => (x.Date, x.Amount, x.Ref, x.Description)).ToHashSet();
        return lines.Where(l => have.Contains((l.Date, l.Amount, l.Ref, l.Description))).ToHashSet();
    }

    /// <summary>Imports the statement (lines already imported are skipped) and auto-matches it (Accounting: Edit).</summary>
    [HttpPost("{bankId:guid}/import"), RequestSizeLimit(MaxFile + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = MaxFile + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Import(Guid bankId, [FromForm] IFormFile file, [FromForm] string? map)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var bank = await db.BankAccounts.FirstOrDefaultAsync(b => b.Id == bankId) ?? throw new NotFoundException("الحساب البنكي");
        var m = Map(map);
        var (lines, errors, _) = await ParseAsync(file, m);
        if (errors.Count > 0) throw new DomainException($"في الملف {errors.Count} خطأ؛ راجع المعاينة.");
        var dup = await DuplicatesAsync(bankId, lines);
        var fresh = lines.Where(l => !dup.Contains(l)).ToList();
        if (fresh.Count == 0) throw new DomainException("كل حركات الملف مستوردة من قبل.");
        // without an opening balance in the file, the statement continues the previous one of the bank
        var opening = m.Opening ?? await db.BankStatements.Where(s => s.BankAccountId == bankId).OrderByDescending(s => s.To).ThenByDescending(s => s.ImportedAt).Select(s => (decimal?)s.Closing).FirstOrDefaultAsync() ?? 0;
        var st = new BankStatement { No = await DocNumbers.NextAsync(db, "BS"), BankAccountId = bankId, From = fresh.Min(l => l.Date), To = fresh.Max(l => l.Date), FileName = Path.GetFileName(file.FileName),
            ImportedBy = a.UserId, Opening = opening, Closing = m.Closing ?? opening + fresh.Sum(l => l.Amount) };
        var seq = 0;
        foreach (var l in fresh) st.Lines.Add(new BankStatementLine { StatementId = st.Id, BankAccountId = bankId, Seq = ++seq, Date = l.Date, Description = l.Description, Ref = l.Ref, Amount = l.Amount });
        db.BankStatements.Add(st);
        await db.SaveChangesAsync();
        var matched = await AutoAsync(a, bank);
        audit.Write(a, "accounting", st.Id, "استيراد كشف بنك", $"{bank.Name} · {st.No} · {fresh.Count} حركة · مطابقة آلية {matched} · مكرر {dup.Count}");
        await db.SaveChangesAsync();
        return Ok(new { st.Id, st.No, lines = fresh.Count, skipped = dup.Count, matched });
    }

    /// <summary>Posted lines of the bank's ledger account (signed: + into the bank), with whether each is matched.</summary>
    private IQueryable<Acct.PL> Book(BankAccount b) => Acct.Posted(db).Where(l => l.AccountId == b.AccountId);

    private async Task<int> AutoAsync(Actor a, BankAccount bank)
    {
        var matchedBook = db.BankMatches.Select(m => m.JournalLineId);
        var book = await Book(bank).Where(l => !matchedBook.Contains(l.Id)).Select(l => new { l.Id, l.Date, l.Debit, l.Credit, l.DocNo, l.SourceNo, l.No }).ToListAsync();
        var bankLines = await db.BankStatementLines.Where(l => l.BankAccountId == bank.Id && l.State == BankLineState.Pending).ToListAsync();
        var pairs = BankMatchRules.Auto(bankLines.Select(l => new BankMatchRules.StatementLine(l.Id, l.Date, l.Amount, l.Ref, l.Description)),
            book.Select(l => new BankMatchRules.BookLine(l.Id, l.Date, l.Debit - l.Credit, l.DocNo ?? l.SourceNo)));
        foreach (var (sid, bid) in pairs)
        {
            var s = bankLines.First(x => x.Id == sid);
            db.BankMatches.Add(new BankMatch { StatementLineId = sid, JournalLineId = bid, Amount = s.Amount });
            (s.State, s.MatchKind, s.MatchedAt, s.MatchedBy, s.Difference) = (BankLineState.Matched, "auto", DateTimeOffset.UtcNow, a.UserId, 0);
        }
        return pairs.Count;
    }

    [HttpPost("{bankId:guid}/auto-match")]
    public async Task<IActionResult> AutoMatch(Guid bankId)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var bank = await db.BankAccounts.FirstOrDefaultAsync(b => b.Id == bankId) ?? throw new NotFoundException("الحساب البنكي");
        var n = await AutoAsync(a, bank);
        if (n > 0) audit.Write(a, "accounting", bank.Id, "مطابقة آلية", $"{bank.Name} · {n} حركة");
        await db.SaveChangesAsync();
        return Ok(new { matched = n });
    }

    /// <summary>«المطابقة البنكية»: statement lines (matched with their book lines, pending) and the book lines not in the statement, with the reconciliation
    /// of the bank's closing balance to the book balance (outstanding deposits / payments, bank items not booked, differences with reasons).</summary>
    [HttpGet("{bankId:guid}")]
    public async Task<IActionResult> View(Guid bankId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        if (format == "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        var bank = await db.BankAccounts.FirstOrDefaultAsync(b => b.Id == bankId) ?? throw new NotFoundException("الحساب البنكي");
        var (f, t) = Acct.Range(from ?? ContractsController.Today().AddMonths(-2), to);
        var lines = await db.BankStatementLines.Where(l => l.BankAccountId == bankId && l.Date >= f && l.Date <= t).OrderBy(l => l.Date).ThenBy(l => l.Seq).ToListAsync();
        var lids = lines.Select(l => l.Id).ToList();
        var matches = await db.BankMatches.Where(m => lids.Contains(m.StatementLineId)).ToListAsync();
        var allMatched = db.BankMatches.Select(m => m.JournalLineId);
        // the opening balance is the statement's opening balance, never an item in transit
        var book = await Book(bank).Where(l => l.Kind != JournalKind.Opening && l.Date <= t && (l.Date >= f || !allMatched.Contains(l.Id))).OrderBy(l => l.Date).ToListAsync();
        var matchedIds = (await db.BankMatches.Select(m => m.JournalLineId).ToListAsync()).ToHashSet();
        var bookById = book.ToDictionary(l => l.Id);
        var extraIds = matches.Select(m => m.JournalLineId).Where(id => !bookById.ContainsKey(id)).ToList();
        foreach (var l in await Acct.Posted(db).Where(l => extraIds.Contains(l.Id)).ToListAsync()) bookById[l.Id] = l;
        var bookBalance = await Book(bank).Where(l => l.Date <= t).SumAsync(l => (decimal?)(l.Debit - l.Credit)) ?? 0;
        var lastSt = await db.BankStatements.Where(s => s.BankAccountId == bankId && s.To <= t).OrderByDescending(s => s.To).ThenByDescending(s => s.ImportedAt).FirstOrDefaultAsync();
        var bankBalance = lastSt?.Closing;
        var unmatchedBook = book.Where(l => !matchedIds.Contains(l.Id)).ToList();
        var pendingBank = lines.Where(l => l.State == BankLineState.Pending).ToList();
        var rows = lines.Select(l => new
        {
            l.Id, l.Date, l.Description, l.Ref, l.Amount, state = l.State, stateLabel = l.State == BankLineState.Matched ? (l.Reconciled ? "مطابق ومقفل" : "مطابق") : "معلق", l.MatchKind, l.Difference, l.DiffReason, l.Reconciled,
            book = matches.Where(m => m.StatementLineId == l.Id).Select(m => bookById.TryGetValue(m.JournalLineId, out var b) ? new { b.Id, b.EntryId, entryNo = b.No, b.Date, amount = b.Debit - b.Credit, memo = b.LineMemo ?? b.Memo, docNo = b.DocNo ?? b.SourceNo } : null),
        }).ToList();
        var res = new
        {
            bank = new { bank.Id, bank.Name, bank.Kind }, from = f, to = t, rows,
            book = unmatchedBook.Select(b => new { b.Id, b.EntryId, entryNo = b.No, b.Date, amount = b.Debit - b.Credit, memo = b.LineMemo ?? b.Memo, docNo = b.DocNo ?? b.SourceNo, link = Acct.Link(b.SourceType, b.SourceId) }),
            summary = new
            {
                bankBalance, bookBalance, statementNo = lastSt?.No,
                outstandingDeposits = unmatchedBook.Where(b => b.Debit > 0).Sum(b => b.Debit - b.Credit), unpresentedPayments = unmatchedBook.Where(b => b.Credit > 0).Sum(b => b.Credit - b.Debit),
                bankNotBooked = pendingBank.Sum(l => l.Amount), differences = lines.Sum(l => l.Difference), matched = lines.Count(l => l.State == BankLineState.Matched), pending = pendingBank.Count,
                // bank balance + deposits in transit − unpresented payments − bank items not booked − differences = book balance
                adjusted = bankBalance is { } bb ? bb + unmatchedBook.Sum(b => b.Debit - b.Credit) - pendingBank.Sum(l => l.Amount) - lines.Sum(l => l.Difference) : (decimal?)null,
            },
        };
        if (format != "xlsx") return Ok(res);
        using var wb = new XLWorkbook(); var ws = wb.AddWorksheet("كشف البنك"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["التاريخ", "البيان", "المرجع", "المبلغ", "الحالة", "المطابقة", "الفرق", "سبب الفرق", "القيود المطابقة"]);
        var r = 2;
        foreach (var x in rows) InvoiceBook.Put(ws, r++, [x.Date.ToString("yyyy-MM-dd"), x.Description, x.Ref, x.Amount, x.stateLabel, x.MatchKind == "auto" ? "آلية" : x.MatchKind == "manual" ? "يدوية" : "", x.Difference, x.DiffReason,
            string.Join("، ", x.book.Where(b => b != null).Select(b => b!.entryNo))]);
        InvoiceBook.Finish(ws);
        var bs = wb.AddWorksheet("دفتر غير مطابق"); bs.RightToLeft = true;
        InvoiceBook.Head(bs, ["التاريخ", "القيد", "البيان", "المستند", "المبلغ"]);
        r = 2; foreach (var b in unmatchedBook) InvoiceBook.Put(bs, r++, [b.Date.ToString("yyyy-MM-dd"), b.No, b.LineMemo ?? b.Memo, b.DocNo ?? b.SourceNo, b.Debit - b.Credit]);
        InvoiceBook.Finish(bs);
        return Acct.Xlsx(this, wb, "bank-reconciliation");
    }

    /// <summary>Manual match of a statement line with one or more book lines; a different total needs a reason (Accounting: Edit).</summary>
    [HttpPost("lines/{lineId:guid}/match")]
    public async Task<IActionResult> Match(Guid lineId, MatchInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var l = await db.BankStatementLines.FirstOrDefaultAsync(x => x.Id == lineId) ?? throw new NotFoundException("حركة الكشف");
        if (l.State == BankLineState.Matched) throw new DomainException("الحركة مطابقة؛ ألغِ المطابقة أولًا.");
        var bank = await db.BankAccounts.FirstAsync(b => b.Id == l.BankAccountId);
        var ids = i.JournalLineIds.Distinct().ToList();
        var book = await Book(bank).Where(x => ids.Contains(x.Id)).ToListAsync();
        if (book.Count != ids.Count) throw new DomainException("سطر القيد ليس من حركات هذا الحساب المرحّلة.");
        if (await db.BankMatches.AnyAsync(m => ids.Contains(m.JournalLineId))) throw new DomainException("أحد سطور القيد مطابق مع حركة أخرى.");
        var sum = book.Sum(b => b.Debit - b.Credit);
        var diff = l.Amount - sum;
        if (diff != 0 && string.IsNullOrWhiteSpace(i.DiffReason)) throw new DomainException($"المبلغ يختلف بـ {diff:#,0.00}: اكتب سبب الفرق (مثل عمولة بنكية) أو سجّل قيدًا للفرق.");
        foreach (var b in book) db.BankMatches.Add(new BankMatch { StatementLineId = l.Id, JournalLineId = b.Id, Amount = b.Debit - b.Credit });
        (l.State, l.MatchKind, l.MatchedAt, l.MatchedBy, l.Difference, l.DiffReason) = (BankLineState.Matched, "manual", DateTimeOffset.UtcNow, a.UserId, diff, diff == 0 ? null : i.DiffReason!.Trim());
        audit.Write(a, "accounting", l.Id, "مطابقة يدوية", $"{l.Date:yyyy-MM-dd} · {l.Amount:#,0.00} ← {string.Join("، ", book.Select(b => b.No))}" + (diff == 0 ? "" : $" · فرق {diff:#,0.00}: {i.DiffReason}"));
        await db.SaveChangesAsync();
        return Ok(new { l.Id, state = l.State, l.Difference });
    }

    [HttpPost("lines/{lineId:guid}/unmatch")]
    public async Task<IActionResult> Unmatch(Guid lineId)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        var l = await db.BankStatementLines.FirstOrDefaultAsync(x => x.Id == lineId) ?? throw new NotFoundException("حركة الكشف");
        if (l.Reconciled) throw new DomainException("الحركة في فترة مطابقة مقفلة.");
        db.BankMatches.RemoveRange(await db.BankMatches.Where(m => m.StatementLineId == l.Id).ToListAsync());
        (l.State, l.MatchKind, l.MatchedAt, l.MatchedBy, l.Difference, l.DiffReason) = (BankLineState.Pending, null, null, null, 0, null);
        audit.Write(a, "accounting", l.Id, "إلغاء المطابقة", $"{l.Date:yyyy-MM-dd} · {l.Amount:#,0.00}");
        await db.SaveChangesAsync();
        return Ok(new { l.Id, state = l.State });
    }

    /// <summary>A bank-only item (fee, interest, direct debit) booked from the statement line: a posted entry bank ↔ the chosen account, matched to the line (AcctPost: Edit).</summary>
    [HttpPost("lines/{lineId:guid}/book")]
    public async Task<IActionResult> BookLine(Guid lineId, BookLineInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var l = await db.BankStatementLines.FirstOrDefaultAsync(x => x.Id == lineId) ?? throw new NotFoundException("حركة الكشف");
        if (l.State == BankLineState.Matched) throw new DomainException("الحركة مطابقة.");
        var bank = await db.BankAccounts.FirstAsync(b => b.Id == l.BankAccountId);
        var books = new AcctBooks(db);
        var memo = $"{i.Memo.Trim()} · كشف {bank.Name} {l.Date:yyyy-MM-dd}" + (l.Ref is null ? "" : $" · {l.Ref}");
        var amt = Math.Abs(l.Amount);
        var lines = l.Amount > 0
            ? new List<LineInput> { new(bank.AccountId, amt, 0, memo), new(i.AccountId, 0, amt, memo, TaxCode: i.TaxCode) }
            : [new(i.AccountId, amt, 0, memo, TaxCode: i.TaxCode), new(bank.AccountId, 0, amt, memo)];
        var journal = new JournalService(db, books, audit);
        var e = await journal.NewAsync(a, l.Date, memo, lines, JournalKind.System);
        (e.SourceType, e.SourceId, e.SourceEvent, e.SourceNo) = ("bankline", l.Id, "book", l.Ref ?? l.Description);
        await journal.PostAsync(a, e, false);
        db.JournalEntries.Add(e);
        var bankLine = e.Lines.First(x => x.AccountId == bank.AccountId);
        db.BankMatches.Add(new BankMatch { StatementLineId = l.Id, JournalLineId = bankLine.Id, Amount = l.Amount });
        (l.State, l.MatchKind, l.MatchedAt, l.MatchedBy, l.Difference) = (BankLineState.Matched, "booked", DateTimeOffset.UtcNow, a.UserId, 0);
        audit.Write(a, "journal", e.Id, "قيد من كشف البنك", $"{e.No} · {l.Amount:#,0.00} · {i.Memo}");
        await db.SaveChangesAsync();
        return Ok(new { e.Id, e.No });
    }

    /// <summary>Locks the matched lines up to a date (AcctPost: Edit): reconciled lines and their matches no longer change (database trigger).</summary>
    [HttpPost("{bankId:guid}/lock")]
    public async Task<IActionResult> Lock(Guid bankId, LockInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var bank = await db.BankAccounts.FirstOrDefaultAsync(b => b.Id == bankId) ?? throw new NotFoundException("الحساب البنكي");
        var lines = await db.BankStatementLines.Where(l => l.BankAccountId == bankId && l.Date <= i.To && l.State == BankLineState.Matched && !l.Reconciled).ToListAsync();
        foreach (var l in lines) (l.Reconciled, l.ReconciledAt, l.ReconciledBy) = (true, DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "accounting", bank.Id, "إقفال المطابقة البنكية", $"{bank.Name} حتى {i.To:yyyy-MM-dd} · {lines.Count} حركة");
        await db.SaveChangesAsync();
        return Ok(new { locked = lines.Count, pending = await db.BankStatementLines.CountAsync(l => l.BankAccountId == bankId && l.Date <= i.To && l.State == BankLineState.Pending) });
    }
}

/// <summary>The VAT return computed from posted lines carrying a tax code.</summary>
public class VatBook(FuelUpDb db)
{
    public record VatLine(Guid LineId, Guid EntryId, string EntryNo, DateOnly Date, string? SourceType, Guid? SourceId, string? DocNo, string? Party, string TaxCode, int Box, bool Sales, decimal Base, decimal Vat, bool Adjustment, Guid? TripId);

    public async Task<(List<VatLine> Lines, Guid OutputAcc, Guid InputAcc)> LinesAsync(DateOnly from, DateOnly to)
    {
        var books = new AcctBooks(db);
        var outAcc = await books.MapAsync("vat_output"); var inAcc = await books.MapAsync("vat_input");
        var codes = await db.TaxCodes.ToDictionaryAsync(t => t.Code);
        var types = await db.Accounts.ToDictionaryAsync(a => a.Id, a => a.Type);
        var raw = await Acct.Posted(db).Where(l => l.Date >= from && l.Date <= to && l.TaxCode != null).ToListAsync();
        var party = await Acct.PartyNamesAsync(db, raw.Select(l => (l.CustomerId, l.CarrierId, l.DriverId)));
        var res = new List<VatLine>();
        foreach (var l in raw)
        {
            if (!codes.TryGetValue(l.TaxCode!, out var tc) || tc.Box == 0) continue;
            var sales = tc.Direction == "Sales";
            var adj = l.SourceType == "note" || (l.SourceType != null && l.Kind == JournalKind.Reversal);
            decimal bas = 0, vat = 0;
            if (l.AccountId == outAcc) vat = sales ? l.Credit - l.Debit : 0;
            else if (l.AccountId == inAcc) vat = sales ? 0 : l.Debit - l.Credit;
            else if (types.GetValueOrDefault(l.AccountId) is AccountType.Revenue or AccountType.Expense or AccountType.Asset) bas = sales ? l.Credit - l.Debit : l.Debit - l.Credit;
            else continue;
            res.Add(new VatLine(l.Id, l.EntryId, l.No, l.Date, l.SourceType, l.SourceId, l.DocNo ?? l.SourceNo, party(l.CustomerId, l.CarrierId, l.DriverId, l.PartyName), tc.Code, tc.Box, sales, bas, vat, adj, l.TripId));
        }
        return (res, outAcc, inAcc);
    }

    public static List<VatRules.Box> Boxes(List<VatLine> lines, decimal corrections, decimal carried)
    {
        var dict = lines.GroupBy(l => l.Box).ToDictionary(g => g.Key, g => (g.Where(x => !x.Adjustment).Sum(x => x.Base), g.Where(x => x.Adjustment).Sum(x => x.Base), g.Sum(x => x.Vat)));
        return VatRules.Compute(dict, corrections, carried);
    }
}

[ApiController, Route("api/accounting/vat"), Module(Modules.Accounting)]
public class VatController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine engine) : ControllerBase
{
    /// <summary>«إقرار ضريبة القيمة المضافة»: boxes 1–16 for a period (sales and purchases by tax treatment, notes as adjustments, output / input VAT, net),
    /// the reconciliation to the VAT ledger accounts, and the saved return of the period if any. ?format=xlsx = the working file of the return.</summary>
    [HttpGet("report")]
    public async Task<IActionResult> Report([FromQuery] DateOnly from, [FromQuery] DateOnly to, [FromQuery] decimal corrections = 0, [FromQuery] decimal carriedForward = 0, [FromQuery] string? format = null)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        if (format == "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        var saved = await db.VatReturns.FirstOrDefaultAsync(r => r.From == from && r.To == to);
        if (saved != null && corrections == 0 && carriedForward == 0) (corrections, carriedForward) = (saved.Corrections, saved.CarriedForward);
        var vb = new VatBook(db);
        var (lines, outAcc, inAcc) = await vb.LinesAsync(from, to);
        var boxes = VatBook.Boxes(lines, corrections, carriedForward);
        var gl = await Acct.Posted(db).Where(l => l.Date >= from && l.Date <= to && (l.AccountId == outAcc || l.AccountId == inAcc) && l.SourceType != "vat").ToListAsync();
        var glOut = gl.Where(l => l.AccountId == outAcc).Sum(l => l.Credit - l.Debit); var glIn = gl.Where(l => l.AccountId == inAcc).Sum(l => l.Debit - l.Credit);
        var repOut = lines.Where(l => l.Sales).Sum(l => l.Vat) + lines.Where(l => l.Box == 9).Sum(l => l.Vat); var repIn = lines.Where(l => !l.Sales).Sum(l => l.Vat);
        var untagged = gl.Where(l => l.TaxCode == null).Select(l => new { l.Id, l.EntryId, entryNo = l.No, l.Date, memo = l.LineMemo ?? l.Memo, amount = l.AccountId == outAcc ? l.Credit - l.Debit : l.Debit - l.Credit,
            side = l.AccountId == outAcc ? "مخرجات" : "مدخلات" }).ToList();
        var recon = new { ledgerOutput = glOut, reportOutput = repOut - lines.Where(l => l.Box == 9).Sum(l => l.Vat), ledgerInput = glIn, reportInput = repIn,
            differenceOutput = glOut - (repOut - lines.Where(l => l.Box == 9).Sum(l => l.Vat)), differenceInput = glIn - repIn, untagged };
        if (format == "xlsx") return Acct.Xlsx(this, Workbook(from, to, boxes, lines, recon.ledgerOutput, recon.ledgerInput, untagged.Count, saved), $"vat-return-{from:yyyyMM}");
        return Ok(new
        {
            from, to, boxes, recon, net = boxes.First(b => b.No == 16).Vat,
            saved = saved is null ? null : new { saved.Id, status = saved.Status, statusLabel = Label(saved.Status), saved.NetVat, saved.FilingRef, saved.FiledOn, saved.ApprovedAt, saved.Notes },
        });
    }

    public static string Label(VatReturnStatus s) => s switch { VatReturnStatus.Draft => "مسودة", VatReturnStatus.Approved => "معتمد", VatReturnStatus.Filed => "مُقدَّم", _ => s.ToString() };

    private static XLWorkbook Workbook(DateOnly from, DateOnly to, List<VatRules.Box> boxes, List<VatBook.VatLine> lines, decimal glOut, decimal glIn, int untagged, VatReturn? saved)
    {
        var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("الإقرار"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["البند", "الوصف", "المبلغ (ريال)", "مبلغ التعديل (ريال)", "مبلغ ضريبة القيمة المضافة (ريال)"]);
        var r = 2; foreach (var b in boxes) InvoiceBook.Put(ws, r++, [b.No, b.Label, b.Amount, b.Adjustment, b.Vat]);
        InvoiceBook.Finish(ws);
        var ds = wb.AddWorksheet("التفاصيل"); ds.RightToLeft = true;
        InvoiceBook.Head(ds, ["البند", "رمز الضريبة", "التاريخ", "القيد", "المستند", "الطرف", "المبلغ الخاضع", "الضريبة", "تعديل؟"]);
        r = 2; foreach (var l in lines.OrderBy(x => x.Box).ThenBy(x => x.Date)) InvoiceBook.Put(ds, r++, [l.Box, l.TaxCode, l.Date.ToString("yyyy-MM-dd"), l.EntryNo, l.DocNo, l.Party, l.Base, l.Vat, l.Adjustment ? "نعم" : ""]);
        InvoiceBook.Finish(ds);
        var rc = wb.AddWorksheet("المطابقة مع الأستاذ"); rc.RightToLeft = true;
        InvoiceBook.Head(rc, ["البند", "دفتر الأستاذ", "التقرير", "الفرق"]);
        var outRep = lines.Where(l => l.Sales).Sum(l => l.Vat); var inRep = lines.Where(l => !l.Sales).Sum(l => l.Vat);
        InvoiceBook.Put(rc, 2, ["ضريبة المخرجات", glOut, outRep, glOut - outRep]);
        InvoiceBook.Put(rc, 3, ["ضريبة المدخلات", glIn, inRep, glIn - inRep]);
        InvoiceBook.Put(rc, 4, ["سطور على حسابات الضريبة بلا رمز ضريبي", untagged, null, null]);
        InvoiceBook.Finish(rc);
        ReportGlossary.AddNotesSheet(wb, "ملف عمل إقرار ضريبة القيمة المضافة",
            [("المصدر", "القيود المرحّلة التي تحمل رمزًا ضريبيًا في الفترة؛ الإشعارات الدائنة والمدينة والقيود العكسية في عمود التعديل."),
             ("البند 9", "الاستيراد بالاحتساب العكسي: ضريبته تُحسب مخرجات ومدخلات معًا."),
             ("الحالة", saved is null ? "غير محفوظ" : $"{Label(saved.Status)}" + (saved.FilingRef is null ? "" : $" · مرجع التقديم {saved.FilingRef}"))], lines.Count, [], $"{from:yyyy-MM-dd} → {to:yyyy-MM-dd}");
        return wb;
    }

    /// <summary>Drill-down: the posted lines behind one box (or every box), each opening its entry and document.</summary>
    [HttpGet("lines")]
    public async Task<IActionResult> Lines([FromQuery] DateOnly from, [FromQuery] DateOnly to, [FromQuery] int? box)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var (lines, _, _) = await new VatBook(db).LinesAsync(from, to);
        var pick = box switch { null => lines, 6 => lines.Where(l => l.Box <= 5).ToList(), 12 => lines.Where(l => l.Box is >= 7 and <= 11).ToList(), 13 => lines, _ => lines.Where(l => l.Box == box).ToList() };
        return Ok(pick.OrderBy(l => l.Date).Select(l => new { l.LineId, l.EntryId, l.EntryNo, l.Date, l.SourceType, sourceLabel = Acct.SourceLabel(l.SourceType), l.DocNo, l.Party, l.TaxCode, l.Box, l.Base, l.Vat, l.Adjustment,
            link = Acct.Link(l.SourceType, l.SourceId, l.TripId) }));
    }

    [HttpGet("returns")]
    public async Task<IActionResult> Returns()
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var rows = await db.VatReturns.OrderByDescending(r => r.From).ToListAsync();
        return Ok(rows.Select(r => new { r.Id, r.From, r.To, status = r.Status, statusLabel = Label(r.Status), r.NetVat, r.Corrections, r.CarriedForward, r.FilingRef, r.FiledOn, r.ApprovedAt, r.Notes }));
    }

    [HttpGet("returns/{id:guid}")]
    public async Task<IActionResult> Return(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var r = await db.VatReturns.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الإقرار");
        return Ok(new { r.Id, r.From, r.To, status = r.Status, statusLabel = Label(r.Status), r.NetVat, r.Corrections, r.CarriedForward, r.FilingRef, r.FiledOn, r.Notes,
            snapshot = r.SnapshotJson is null ? (JsonElement?)null : JsonDocument.Parse(r.SnapshotJson).RootElement });
    }

    /// <summary>Saves the return of a period as a draft with its corrections (box 14) and carried credit (box 15) (Accounting: Edit).</summary>
    [HttpPost("returns")]
    public async Task<IActionResult> Save(VatReturnInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.Edit);
        await engine.Books.RequireAsync();
        if (i.To < i.From) throw new DomainException("نهاية الفترة قبل بدايتها.");
        var r = await db.VatReturns.FirstOrDefaultAsync(x => x.From == i.From && x.To == i.To);
        if (r is { Status: not VatReturnStatus.Draft }) throw new DomainException("إقرار الفترة معتمد؛ لا يتغير.");
        if (await db.VatReturns.AnyAsync(x => x.From <= i.To && x.To >= i.From && !(x.From == i.From && x.To == i.To))) throw new DomainException("الفترة تتداخل مع إقرار آخر.");
        if (r is null) { r = new VatReturn { From = i.From, To = i.To, CreatedBy = a.UserId }; db.VatReturns.Add(r); }
        (r.Corrections, r.CarriedForward, r.Notes) = (JournalRules.R(i.Corrections), JournalRules.R(i.CarriedForward), i.Notes?.Trim());
        var (lines, _, _) = await new VatBook(db).LinesAsync(i.From, i.To);
        r.NetVat = VatBook.Boxes(lines, r.Corrections, r.CarriedForward).First(b => b.No == 16).Vat;
        audit.Write(a, "accounting", r.Id, "حفظ إقرار الضريبة", $"{i.From:yyyy-MM-dd} → {i.To:yyyy-MM-dd} · الصافي {r.NetVat:#,0.00}");
        await db.SaveChangesAsync();
        return Ok(new { r.Id, status = r.Status, r.NetVat });
    }

    /// <summary>Approves the return (AcctApprove: Edit): the boxes and the detail are frozen as the approved copy of the period, and the VAT accounts are
    /// settled into «ضريبة القيمة المضافة — التسوية والسداد» (one posted entry).</summary>
    [HttpPost("returns/{id:guid}/approve")]
    public async Task<IActionResult> Approve(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctApprove, PermissionLevel.Edit);
        var r = await db.VatReturns.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الإقرار");
        if (r.Status != VatReturnStatus.Draft) throw new DomainException("الإقرار معتمد من قبل.");
        var (lines, outAcc, inAcc) = await new VatBook(db).LinesAsync(r.From, r.To);
        var boxes = VatBook.Boxes(lines, r.Corrections, r.CarriedForward);
        r.NetVat = boxes.First(b => b.No == 16).Vat;
        r.SnapshotJson = JsonSerializer.Serialize(new { boxes, lines = lines.Select(l => new { l.EntryNo, l.Date, l.DocNo, l.Party, l.TaxCode, l.Box, l.Base, l.Vat, l.Adjustment }), approvedAt = DateTimeOffset.UtcNow },
            new JsonSerializerOptions(JsonSerializerDefaults.Web));
        (r.Status, r.ApprovedAt, r.ApprovedBy) = (VatReturnStatus.Approved, DateTimeOffset.UtcNow, a.UserId);
        // settle what the VAT accounts hold for the period (the ledger, so the accounts are emptied exactly)
        var gl = await Acct.Posted(db).Where(l => l.Date >= r.From && l.Date <= r.To && (l.AccountId == outAcc || l.AccountId == inAcc) && l.SourceType != "vat").ToListAsync();
        var outVat = gl.Where(l => l.AccountId == outAcc).Sum(l => l.Credit - l.Debit);
        var inVat = gl.Where(l => l.AccountId == inAcc).Sum(l => l.Debit - l.Credit);
        var settle = new List<PostingLine>();
        if (outVat != 0) settle.Add(new PostingLine("vat_output", null, Math.Max(outVat, 0), Math.Max(-outVat, 0), "تسوية ضريبة المخرجات"));
        if (inVat != 0) settle.Add(new PostingLine("vat_input", null, Math.Max(-inVat, 0), Math.Max(inVat, 0), "تسوية ضريبة المدخلات"));
        var net = outVat - inVat;
        if (net != 0) settle.Add(new PostingLine(null, "2165", Math.Max(-net, 0), Math.Max(net, 0), net > 0 ? "ضريبة مستحقة السداد" : "ضريبة مستردة"));
        JournalEntry? e = null;
        if (settle.Count >= 2)
        {
            var res = await ((IPostingService)engine).PostAsync(a, new PostingRequest("vat", r.Id, "settle", $"{r.From:yyyy-MM}", r.To, $"تسوية إقرار الضريبة {r.From:yyyy-MM-dd} → {r.To:yyyy-MM-dd}", settle, Auto: false));
            e = res.EntryId is { } eid ? db.JournalEntries.Local.FirstOrDefault(x => x.Id == eid) : null;
        }
        audit.Write(a, "accounting", r.Id, "اعتماد إقرار الضريبة", $"{r.From:yyyy-MM-dd} → {r.To:yyyy-MM-dd} · الصافي {r.NetVat:#,0.00}" + (e is null ? "" : $" · قيد التسوية {e.No}"));
        await db.SaveChangesAsync();
        return Ok(new { r.Id, status = r.Status, r.NetVat, settlementEntry = e?.No });
    }

    /// <summary>Records the filing on the authority's portal (AcctApprove: Edit): its reference and date. A filed return is locked (database trigger).</summary>
    [HttpPost("returns/{id:guid}/file")]
    public async Task<IActionResult> FileReturn(Guid id, FileInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctApprove, PermissionLevel.Edit);
        var r = await db.VatReturns.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الإقرار");
        if (r.Status != VatReturnStatus.Approved) throw new DomainException("اعتمد الإقرار قبل تسجيل تقديمه.");
        (r.Status, r.FilingRef, r.FiledOn, r.FiledBy) = (VatReturnStatus.Filed, i.FilingRef.Trim(), i.FiledOn ?? ContractsController.Today(), a.UserId);
        audit.Write(a, "accounting", r.Id, "تسجيل تقديم الإقرار", $"{r.From:yyyy-MM-dd} → {r.To:yyyy-MM-dd} · المرجع {r.FilingRef}");
        await db.SaveChangesAsync();
        return Ok(new { r.Id, status = r.Status, r.FilingRef });
    }
}
