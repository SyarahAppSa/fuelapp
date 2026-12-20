using System.Text.Json;
using System.Text.Json.Serialization;
using ClosedXML.Excel;
using FuelUp.Api.Controllers;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// Finance accounts for trying «المحاسبة والمالية» (only when the host sets their passwords, never in the code):
/// Demo__AccountantUsername / Demo__AccountantPassword («محاسب»), Demo__ReviewerUsername / Demo__ReviewerPassword («مراجع»),
/// Demo__ApproverUsername / Demo__ApproverPassword («معتمد»). An account without a password is skipped.
/// Custom role with the finance template's levels; passwords set at creation only (Demo__ResetPasswords=true sets them again). First company.
/// </summary>
public static class FinanceKit
{
    public static readonly (string Key, string Config, string DefaultUser, string Name)[] Accounts =
    [
        ("accountant", "Accountant", "fuelup_accountant_demo", "المحاسب (تجريبي)"),
        ("reviewer", "Reviewer", "fuelup_reviewer_demo", "المراجع المالي (تجريبي)"),
        ("approver", "Approver", "fuelup_approver_demo", "المعتمد المالي (تجريبي)"),
    ];

    public static async Task RunAsync(FuelUpDb db, TenantContext tenant, IConfiguration cfg, ILogger log)
    {
        if (Accounts.All(x => string.IsNullOrEmpty(cfg[$"Demo:{x.Config}Password"]))) return;
        var company = await db.Companies.IgnoreQueryFilters().OrderBy(c => c.CreatedAt).FirstOrDefaultAsync();
        if (company is null) return;
        tenant.Set(company.Id);
        try
        {
            var reset = cfg.GetValue<bool>("Demo:ResetPasswords");
            foreach (var (key, conf, def, name) in Accounts)
            {
                var pass = cfg[$"Demo:{conf}Password"];
                if (string.IsNullOrEmpty(pass)) continue;
                var username = (cfg[$"Demo:{conf}Username"] ?? def).Trim().ToLowerInvariant();
                if (Passwords.Problem(pass, username) is { } problem) { log.LogWarning("Finance kit: {User} skipped, password refused ({Problem})", username, problem); continue; }
                var levels = Permissions.FinanceTemplates[key].Levels;
                var user = await db.Users.Include(u => u.Permissions).FirstOrDefaultAsync(u => u.Username == username);
                if (user is null)
                {
                    user = new User { Username = username, DisplayName = name, Role = Role.Custom, PasswordHash = Passwords.Hash(pass) };
                    user.Permissions = levels.Select(kv => new UserPermission { UserId = user.Id, Section = kv.Key, Level = kv.Value }).ToList();
                    db.Users.Add(user);
                    log.LogWarning("Finance kit: account {User} («{Role}») created", username, Permissions.FinanceTemplates[key].Label);
                }
                else if (reset) { user.PasswordHash = Passwords.Hash(pass); user.IsActive = true; }
            }
            await db.SaveChangesAsync();
        }
        finally { tenant.Clear(); }
    }
}

/// <summary>
/// «المحاسبة والمالية» ready to review (Seed__AccountingScenario=true; refused in production like the other scenarios; once per company):
/// the default chart from the first day of last month, opening balances, the company's approved documents posted, operating costs approved,
/// one partial receipt and a bank statement (one line matched, one pending), a credit note, a draft VAT return, a truck as a fixed asset
/// with last month's depreciation. Best loaded after Seed__LogisticsScenario (it posts that story's invoices, bills and collections).
/// </summary>
public static class AccountingScenario
{
    private const string Marker = "accounting_scenario";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new JsonStringEnumConverter() }, ReferenceHandler = ReferenceHandler.IgnoreCycles };
    private static JsonElement J(IActionResult r) => JsonSerializer.SerializeToElement(((ObjectResult)r).Value, Json);
    private static T Ctl<T>(T c) where T : ControllerBase { c.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }; return c; }

    public static async Task RunAsync(FuelUpDb db, TenantContext tenant, IConfiguration cfg, IHostEnvironment env, ILogger log)
    {
        if (!OpsScenario.Allowed(cfg, env)) { log.LogError("Seed__AccountingScenario is ignored: the demo scenario is never loaded in production (App__Environment)."); return; }
        var company = await db.Companies.IgnoreQueryFilters().OrderBy(c => c.CreatedAt).FirstOrDefaultAsync();
        if (company is null) { log.LogWarning("Accounting scenario skipped: no company yet"); return; }
        tenant.Set(company.Id);
        try
        {
            if (await db.Settings.AnyAsync(s => s.Key == Marker)) { log.LogWarning("Accounting scenario already loaded in company {Company}. Nothing changed.", company.Name); return; }
            if (await db.AcctSettings.AnyAsync()) { log.LogWarning("Accounting scenario skipped: accounting is already set up in company {Company}.", company.Name); return; }
            await CreateAsync(db, tenant, company, log);
        }
        finally { tenant.Clear(); }
    }

    private static async Task CreateAsync(FuelUpDb db, TenantContext tenant, Company company, ILogger log)
    {
        var admin = await db.Users.Where(u => u.Role == Role.Admin).OrderBy(u => u.CreatedAt).FirstAsync();
        var boss = new Actor(admin.Id, null, Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit), company.Id, Role.Admin);
        var actor = ActorAccessor.Fixed(boss, db, tenant);
        var audit = new AuditWriter(db);
        var engine = new PostingEngine(db, audit);
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        var lastMonth = new DateOnly(today.Year, today.Month, 1).AddMonths(-1);

        // ── set-up: chart, periods, mappings, tax codes, cash box and bank, from the first day of last month ───────────────
        await Ctl(new AccountingSetupController(db, actor, audit)).Setup(new AcctSetupInput(lastMonth));
        var settings = await db.AcctSettings.FirstAsync();
        settings.SeparateDuties = false;   // one seeding actor; restored below
        await db.SaveChangesAsync();
        var acc = await db.Accounts.ToDictionaryAsync(a => a.Code, a => a.Id);
        var bank = await db.BankAccounts.FirstAsync(b => b.Kind == "Bank" && b.IsDefault);

        // ── opening balances (the template's Excel, as the finance team would upload it) ────────────────────────────────────
        using (var wb = new XLWorkbook())
        {
            var ws = wb.AddWorksheet("الأرصدة");
            object[][] rows =
            [
                ["رمز الحساب", "الاسم", "مدين", "دائن"],
                ["1102", "البنك", 350000m, ""], ["1101", "الصندوق", 20000m, ""], ["1210", "الشاحنات والصهاريج", 720000m, ""],
                ["1290", "مجمع الإهلاك", "", 144000m], ["2210", "قروض طويلة الأجل", "", 200000m], ["3100", "رأس المال", "", 746000m],
            ];
            for (var r = 0; r < rows.Length; r++) for (var c = 0; c < rows[r].Length; c++) ws.Cell(r + 1, c + 1).Value = XLCellValue.FromObject(rows[r][c]);
            using var ms = new MemoryStream(); wb.SaveAs(ms); ms.Position = 0;
            var file = new FormFile(ms, 0, ms.Length, "file", "opening.xlsx");
            var res = await Ctl(new OpeningController(db, actor, audit)).Post(file);
            if (res is not OkObjectResult) log.LogWarning("Accounting scenario: opening balances not posted ({Result})", JsonSerializer.Serialize((res as ObjectResult)?.Value, Json));
        }

        // ── the company's approved documents since last month: posted (idempotent); operating costs approved by finance ──────
        var posting = Ctl(new PostingController(db, actor, audit, engine));
        var pending = J(await posting.Pending(lastMonth, today));
        var items = new List<PostItem>(); var costs = new List<Guid>();
        foreach (var row in pending.GetProperty("rows").EnumerateArray())
        {
            if (row.GetProperty("state").GetString() != "ready") continue;
            var d = row.GetProperty("draft");
            var (type, id) = (d.GetProperty("sourceType").GetString()!, d.GetProperty("sourceId").GetGuid());
            if (type == "cost") costs.Add(id); else items.Add(new PostItem(type, id));
        }
        if (items.Count > 0) await posting.Post(new PostItemsInput(items));
        foreach (var c in costs) await posting.ApproveCost(c);

        // ── a partial receipt on an open invoice, and the bank statement: the receipt matched, the bank charge pending ───────
        var open = await db.Invoices.Where(i => i.Status == InvoiceStatus.Issued).OrderBy(i => i.No).ToListAsync();
        var vouchers = Ctl(new VouchersController(db, actor, audit, engine));
        string? receiptNo = null; decimal receiptAmt = 0;
        foreach (var inv in open)
        {
            var notes = await InvoiceBook.NotesAsync(db, [inv.Id]);
            var collected = await db.Payments.Where(p => p.Kind == "invoice" && p.DocId == inv.Id).SumAsync(p => (decimal?)p.Amount) ?? 0;
            var outstanding = inv.Total + notes.GetValueOrDefault(inv.Id) - collected;
            if (outstanding < 200) continue;
            receiptAmt = Math.Round(outstanding * 0.5m, 0);
            var v = J(await vouchers.Receipt(new VoucherInput(VoucherKind.Receipt, today, bank.Id, null, PartyKind.Customer, inv.CustomerId, null, receiptAmt,
                [new AllocInput("invoice", inv.Id, receiptAmt)], Method: "تحويل بنكي", Ref: $"TRX-{inv.No}", Memo: "دفعة جزئية (العرض)", ClientId: Guid.NewGuid())));
            receiptNo = v.GetProperty("no").GetString();
            break;
        }
        if (receiptNo != null)
        {
            var csv = $"Date,Description,Reference,Amount\n{today:yyyy-MM-dd},Incoming transfer {receiptNo},{receiptNo},{receiptAmt:0.00}\n{today:yyyy-MM-dd},Bank charges,FEE-DEMO,-23.00\n";
            using var ms = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(csv));
            var file = new FormFile(ms, 0, ms.Length, "file", "statement.csv");
            await Ctl(new BankReconciliationController(db, actor, audit)).Import(bank.Id, file, JsonSerializer.Serialize(new ColumnMap(1, 1, 2, 3, 4, Opening: 350000m), Json));
        }

        // ── a credit note (sales return) on an invoice ─────────────────────────────────────────────────────────────────────
        var target = open.LastOrDefault();
        if (target != null && target.Subtotal > 400)
        {
            var notesApi = Ctl(new CustomerNotesController(db, actor, audit, engine));
            var n = J(await notesApi.Add(new NoteInput(NoteKind.Credit, target.Id, today, "خصم كمية مرتجعة (العرض)", 200m, IsReturn: true)));
            await notesApi.Issue(n.GetProperty("id").GetGuid());
        }

        // ── a truck as a fixed asset with last month's depreciation; the month's VAT return as a draft ───────────────────────
        var truck = await db.Vehicles.OrderBy(v => v.Plate).FirstOrDefaultAsync();
        var assets = Ctl(new FixedAssetsController(db, actor, audit, engine));
        await assets.Add(new AssetInput("TRK-001", truck is null ? "شاحنة صهريج 32 ألف لتر" : $"شاحنة {truck.Plate}", AssetCategory.Truck, truck?.Id, null, null, 720000m, 72000m, 60,
            lastMonth.AddMonths(-12), 0, null, "شاحنة الأسطول (العرض)"));
        await assets.Depreciate(new DepreciationInput(lastMonth));
        await Ctl(new VatController(db, actor, audit, engine)).Save(new VatReturnInput(new DateOnly(today.Year, today.Month, 1), today, Notes: "إقرار الشهر (العرض) — مسودة"));

        settings.SeparateDuties = true;
        db.Settings.Add(new Setting { Key = Marker, Value = DateTimeOffset.UtcNow.ToString("o") });
        await db.SaveChangesAsync();
        log.LogWarning("Accounting scenario loaded in company {Company}: chart from {From}, {Docs} documents posted, {Costs} costs approved, receipt {Receipt}.",
            company.Name, lastMonth, items.Count, costs.Count, receiptNo ?? "—");
    }
}
