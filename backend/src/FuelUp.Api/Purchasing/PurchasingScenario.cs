using System.Text.Json;
using System.Text.Json.Serialization;
using FuelUp.Api.Controllers;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// «عرض المشتريات والمستودعات» (Seed__PurchasingScenario=true): a full trial story of purchasing, warehouses and the workshop in the first company,
/// run through the very controllers a user clicks (fixed acting users), so every document, movement, average cost and accounting event is real.
/// Never in production (same rule as <see cref="OpsScenario"/>). Idempotent: nothing is done when the demo supplier exists.
///   • item tree (filters, oils, batteries, services), units and conversions (carton of 12, drum of 208 L), a kit «طقم صيانة 10,000 كم»;
///   • two warehouses (main with bins, project site), opening stock by an approved adjustment;
///   • PR → approval → RFQ to three suppliers → three quotations → award to the lowest → PO needing two approvals → partial GRN with lots and
///     battery serials → landed freight by value → a purchase return → the supplier invoice three-way matched; the rest of the PO stays open;
///   • a transfer main → site received with one filter short (shortage adjustment waiting for approval);
///   • a stocktake of the main warehouse with an oil variance, submitted and approved (the warehouse frozen meanwhile);
///   • a preventive plan every 10,000 km and a job card with diagnosis, technician time, the kit issued from the warehouse and external work.
/// Acting users (created here, sign-in disabled unless Demo__PurchasingPassword is set — then they can sign in with it):
///   pur.buyer «مسؤول المشتريات (العرض)», pur.approver «معتمد المشتريات (العرض)», pur.manager «المدير المالي — اعتماد ثانٍ (العرض)»,
///   pur.store «أمين المستودع (العرض)».
/// </summary>
public static class PurchasingScenario
{
    public const string SupplierName = "مؤسسة قطع الشرق (العرض)";
    private const string Marker = "purchasing_scenario";
    private const string OpeningReason = "رصيد افتتاحي";

    public static async Task RunAsync(FuelUpDb db, TenantContext tenant, IConfiguration cfg, IHostEnvironment env, ILogger log)
    {
        if (!OpsScenario.Allowed(cfg, env)) { log.LogError("Seed__PurchasingScenario is ignored: the demo scenario is never loaded in production (App__Environment)."); return; }
        var company = await db.Companies.IgnoreQueryFilters().OrderBy(c => c.CreatedAt).FirstOrDefaultAsync();
        if (company is null) { log.LogWarning("Purchasing scenario skipped: no company yet"); return; }
        tenant.Set(company.Id);
        try
        {
            if (await db.Suppliers.AnyAsync(s => s.Name == SupplierName))
            {
                var done = await db.Settings.AnyAsync(s => s.Key == Marker);
                // An earlier run that stopped after the master data (categories, suppliers, items, warehouses) or the opening adjustment
                // (still awaiting approval) resumes: they are reused. Anything further along is left as it is.
                var resumable = !done && !await db.PurchaseRequests.AnyAsync()
                    && !await db.StockAdjustments.AnyAsync(x => x.Reason != OpeningReason || x.Status != StockDocStatus.PendingApproval);
                if (!resumable)
                {
                    log.LogWarning("Purchasing scenario already present in company {Company}{Partial}. Nothing changed.", company.Name, done ? "" : " — INCOMPLETE (an earlier run failed part way)");
                    return;
                }
                log.LogWarning("Purchasing scenario: an earlier run stopped after the master data in company {Company}; resuming.", company.Name);
            }
            await CreateAsync(db, tenant, company, cfg, log);
        }
        finally { tenant.Clear(); }
    }

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new JsonStringEnumConverter() }, ReferenceHandler = ReferenceHandler.IgnoreCycles };
    // Master data is looked up by code first, so a run that failed after creating it can resume (see RunAsync).
    private static async Task<Guid> Once<T>(IQueryable<T> existing, Func<Task<IActionResult>> create) where T : Entity =>
        await existing.Select(x => (Guid?)x.Id).FirstOrDefaultAsync() ?? Id(await create());
    private static JsonElement J(IActionResult r) => JsonSerializer.SerializeToElement(((ObjectResult)r).Value, Json);
    private static Guid Id(IActionResult r, string name = "id") => J(r).GetProperty(name).GetGuid();
    private static T Ctl<T>(T c) where T : ControllerBase { c.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }; return c; }

    private static async Task<User> UserAsync(FuelUpDb db, string username, string name, Role role, Dictionary<Section, PermissionLevel> perms, string? password)
    {
        var u = await db.Users.IgnoreQueryFilters().Include(x => x.Permissions).FirstOrDefaultAsync(x => x.Username == username);
        if (u is not null && u.CompanyId == db.CurrentCompanyId) return u;
        if (u is not null) username += "." + Guid.NewGuid().ToString("N")[..4];
        u = new User
        {
            Username = username, DisplayName = name, Role = role, IsActive = password is not null,
            PasswordHash = Passwords.Hash(password ?? Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(24))),
        };
        u.Permissions = perms.Select(kv => new UserPermission { UserId = u.Id, Section = kv.Key, Level = kv.Value }).ToList();
        db.Users.Add(u);
        await db.SaveChangesAsync();
        return u;
    }

    private sealed class Ctx(FuelUpDb db, TenantContext tenant, User u)
    {
        public readonly Actor A = new(u.Id, null, u.Permissions.ToDictionary(p => p.Section, p => p.Level), db.CurrentCompanyId ?? default, u.Role);
        public InventoryController Inv => Ctl(new InventoryController(db, Accessor, new AuditWriter(db), Service, Custody));
        public PurchasingController Pur => Ctl(new PurchasingController(db, Accessor, new AuditWriter(db), Service, new NoRfqSender()));
        public MaintenanceController Mnt => Ctl(new MaintenanceController(db, Accessor, new AuditWriter(db), Custody));
        public WorkshopController Ws => Ctl(new WorkshopController(db, Accessor, new AuditWriter(db), Service, null!, null!));   // no photos in the scenario
        private ActorAccessor Accessor => ActorAccessor.Fixed(A, db, tenant);
        private CustodyService Custody { get; } = new(db);
        private InventoryService Service => new(db, Custody, new TankLedger(db, new AuditWriter(db)), new AuditWriter(db),
            // the same ledger seam as a signed-in user: with «المحاسبة» set up the scenario's events are posted, else they wait as «pending-gl»
            new InventoryGlPosting(db, new PostingEngine(db, new AuditWriter(db)), Accessor, Microsoft.Extensions.Logging.Abstractions.NullLogger<InventoryGlPosting>.Instance));
    }

    private static async Task CreateAsync(FuelUpDb db, TenantContext tenant, Company company, IConfiguration cfg, ILogger log)
    {
        var pwd = cfg["Demo:PurchasingPassword"] is { Length: > 0 } p && Passwords.Problem(p, "pur.buyer") is null ? p : null;
        var E = PermissionLevel.Edit; var V = PermissionLevel.View;
        var buyerU = await UserAsync(db, "pur.buyer", "مسؤول المشتريات (العرض)", Role.Custom,
            new() { [Section.PurchaseRequest] = E, [Section.Purchasing] = E, [Section.Receiving] = V, [Section.Warehouses] = V }, pwd);
        var approverU = await UserAsync(db, "pur.approver", "معتمد المشتريات (العرض)", Role.Custom,
            new() { [Section.PurchaseRequest] = V, [Section.PurchaseApprove] = E, [Section.StockApprove] = E, [Section.Purchasing] = V, [Section.Warehouses] = V }, pwd);
        var managerU = await UserAsync(db, "pur.manager", "المدير المالي — اعتماد ثانٍ (العرض)", Role.Custom,
            new() { [Section.PurchaseApprove] = E, [Section.Purchasing] = V, [Section.Costs] = V, [Section.Warehouses] = V }, pwd);
        var storeU = await UserAsync(db, "pur.store", "أمين المستودع (العرض)", Role.Storekeeper, new(Permissions.Presets[Role.Storekeeper]), pwd);
        var admin = await db.Users.Where(u => u.Role == Role.Admin).OrderBy(u => u.CreatedAt).FirstAsync();
        var boss = new Ctx(db, tenant, new User { Id = admin.Id, Role = Role.Admin, Permissions = Enum.GetValues<Section>().Select(s => new UserPermission { Section = s, Level = E }).ToList() });
        var buyer = new Ctx(db, tenant, buyerU); var approver = new Ctx(db, tenant, approverU); var manager = new Ctx(db, tenant, managerU); var store = new Ctx(db, tenant, storeU);

        // ── item tree and items ──
        var parts = await Once(db.ItemCategories.Where(x => x.Code == "D-SP"), async () => await boss.Inv.AddCategory(new("D-SP", "قطع غيار (العرض)", null)));
        var filters = await Once(db.ItemCategories.Where(x => x.Code == "D-FLT"), async () => await boss.Inv.AddCategory(new("D-FLT", "فلاتر", parts)));
        var elec = await Once(db.ItemCategories.Where(x => x.Code == "D-ELC"), async () => await boss.Inv.AddCategory(new("D-ELC", "كهرباء وبطاريات", parts)));
        var oils = await Once(db.ItemCategories.Where(x => x.Code == "D-OIL"), async () => await boss.Inv.AddCategory(new("D-OIL", "زيوت ومواد تشحيم (العرض)", null)));
        var svc = await Once(db.ItemCategories.Where(x => x.Code == "D-SRV"), async () => await boss.Inv.AddCategory(new("D-SRV", "خدمات (العرض)", null)));

        var s1 = await Once(db.Suppliers.Where(x => x.Code == "D-S1"), async () => await buyer.Pur.AddSupplier(new("D-S1", SupplierName, "300000000000003", "2050000001", "أبو فيصل", "0550000001", "east@example.com", "الدمام — الصناعية الثانية", 30, "30 يوم من الفاتورة", ["قطع غيار", "زيوت"])));
        var s2 = await Once(db.Suppliers.Where(x => x.Code == "D-S2"), async () => await buyer.Pur.AddSupplier(new("D-S2", "شركة الزيوت المتحدة (العرض)", "300000000000103", null, "م. خالد", "0550000002", null, "الجبيل", 45, null, ["زيوت"])));
        var s3 = await Once(db.Suppliers.Where(x => x.Code == "D-S3"), async () => await buyer.Pur.AddSupplier(new("D-S3", "مركز البطاريات الحديثة (العرض)", "300000000000203", null, null, "0550000003", null, "الخبر", 15, null, ["كهرباء"])));

        ItemInput Item(string code, string name, ItemType t, PartTracking tr, Guid cat, string unit, decimal? min, decimal? reorder, List<UnitInput>? units = null, List<KitInput>? kit = null, decimal? w = null, decimal? cost = null, string? brand = null) =>
            new(code, name, t, tr, cat, null, brand, null, null, unit, null, min, reorder, units, kit, [s1], w, 7, null, null, cost);
        var oilF = await Once(db.PartCatalog.Where(x => x.Code == "D-FLT-OIL"), async () => await store.Inv.AddItem(Item("D-FLT-OIL", "فلتر زيت محرك (العرض)", ItemType.SparePart, PartTracking.Quantity, filters, "حبة", 10, 24, [new("كرتون", 12, "6281000000011")], w: 0.6m) with { Barcode = "6281000000004" }));
        var fuelF = await Once(db.PartCatalog.Where(x => x.Code == "D-FLT-FUEL"), async () => await store.Inv.AddItem(Item("D-FLT-FUEL", "فلتر ديزل (العرض)", ItemType.SparePart, PartTracking.Quantity, filters, "حبة", 10, 24, [new("كرتون", 12, null)], w: 0.8m)));
        var oil = await Once(db.PartCatalog.Where(x => x.Code == "D-OIL-15W40"), async () => await store.Inv.AddItem(Item("D-OIL-15W40", "زيت محرك 15W-40 (العرض)", ItemType.Consumable, PartTracking.Quantity, oils, "لتر", 100, 416, [new("برميل", 208, null), new("جالون", 20, null)], w: 0.9m)));
        var batt = await Once(db.PartCatalog.Where(x => x.Code == "D-BAT-200"), async () => await store.Inv.AddItem(Item("D-BAT-200", "بطارية 200 أمبير (العرض)", ItemType.SparePart, PartTracking.Individual, elec, "حبة", 2, 4, w: 55, brand: "VARTA")));
        var diag = await Once(db.PartCatalog.Where(x => x.Code == "D-SRV-DIAG"), async () => await store.Inv.AddItem(Item("D-SRV-DIAG", "فحص كمبيوتر (خدمة)", ItemType.Service, PartTracking.Quantity, svc, "خدمة", null, null)));
        var kit = await Once(db.PartCatalog.Where(x => x.Code == "D-KIT-10K"), async () => await store.Inv.AddItem(Item("D-KIT-10K", "طقم صيانة 10,000 كم (العرض)", ItemType.SparePart, PartTracking.Quantity, parts, "طقم", null, null, kit: [new(oilF, 1), new(fuelF, 1), new(oil, 20)])));

        // ── warehouses ──
        var main = await Once(db.Warehouses.Where(x => x.Code == "D-MAIN"), async () => await store.Inv.AddWarehouse(new("المستودع الرئيسي (العرض)", "D-MAIN", WarehouseKind.General, "الدمام — الورشة", "أمين المستودع", storeU.Id, "الدمام", null, null, null, ["A-01", "A-02", "B-01", "OIL"])));
        var site = await Once(db.Warehouses.Where(x => x.Code == "D-SITE"), async () => await store.Inv.AddWarehouse(new("مستودع موقع المشروع (العرض)", "D-SITE", WarehouseKind.General, "موقع المشروع — الجبيل", null, null, "الجبيل", null, null, null, [])));

        // ── opening stock (approved adjustment) ──
        var open = await Once(db.StockAdjustments.Where(x => x.WarehouseId == main && x.Reason == OpeningReason && x.Status == StockDocStatus.PendingApproval), async () => await store.Inv.CreateAdjustment(new(main, OpeningReason, "أرصدة افتتاحية للعرض",
            [new(oilF, 30, null, null, null, 34, null), new(fuelF, 20, null, null, null, 42, null), new(oil, 300, null, null, null, 17.5m, null)])));
        await approver.Inv.ApproveAdjustment(open, new("مطابق لكشف الجرد الافتتاحي"));

        // ── PR → approval ──
        var pr = Id(await store.Pur.AddRequest(new("الصيانة", "تعزيز مخزون الصيانة الدورية للأسطول", PurText.Today.AddDays(10), main, null, "الورشة", null, null, "عاجل",
            [new(oilF, null, "كرتون", 4, null, null), new(fuelF, null, "حبة", 24, null, null), new(oil, null, "برميل", 2, null, null), new(batt, null, null, 4, null, null)])));
        await store.Pur.SubmitRequest(pr);
        await approver.Pur.ApproveRequest(pr, new("معتمد ضمن ميزانية الصيانة"));

        // ── RFQ → quotations → award ──
        var rfq = Id(await buyer.Pur.AddRfq(new("قطع وزيوت الصيانة الدورية", [pr], [s1, s2, s3], null, PurText.Today.AddDays(3), "التسليم في المستودع الرئيسي بالدمام")));
        await buyer.Pur.SendRfq(rfq);
        await buyer.Pur.AddQuote(rfq, new(s1, "Q-1177", null, null, 5, 30, null, null, [new(1, 4, 396, null), new(2, 24, 41, null), new(3, 2, 3640, null), new(4, 4, 690, null)], "شامل التوصيل"));
        await buyer.Pur.AddQuote(rfq, new(s2, "UO-55", null, null, 7, 45, null, null, [new(1, 4, 420, null), new(2, 24, 44, null), new(3, 2, 3500, null), new(4, 4, 760, null)], null));
        await buyer.Pur.AddQuote(rfq, new(s3, null, null, null, 3, 15, null, null, [new(1, 4, 450, null), new(2, 24, 45, null), new(3, 2, 3900, null), new(4, 4, 640, null)], "البطاريات بضمان سنة"));
        var cmp = J(await buyer.Pur.RfqOne(rfq));
        var lowest = cmp.GetProperty("lowestQuoteId").GetGuid();
        var po = Id(await buyer.Pur.Award(rfq, new(lowest, main, null, "حسب عرض المورد")));
        await buyer.Pur.SubmitOrder(po);
        await approver.Pur.ApproveOrder(po, new("المستوى الأول"));
        var poJ = J(await buyer.Pur.Order(po)).GetProperty("order");
        if (poJ.GetProperty("status").GetString() != "Approved") await manager.Pur.ApproveOrder(po, new("المستوى الثاني — المبلغ يتجاوز حد الاعتماد الأول"));

        // ── partial GRN with lots and serials ──
        var lines = poJ.GetProperty("lines").EnumerateArray().ToList();
        int LineOf(Guid cat) => lines.First(l => l.GetProperty("catalogId").ValueKind == JsonValueKind.String && l.GetProperty("catalogId").GetGuid() == cat).GetProperty("lineNo").GetInt32();
        var grn = Id(await store.Pur.AddReceipt(new(po, main, null, "DN-88231",
        [
            new(LineOf(oilF), 3, 0, null, "A-01", "LOT-2612", null, null),
            new(LineOf(fuelF), 22, 2, "علبتان مكسورتان عند التسليم", "A-02", null, null, null),
            new(LineOf(oil), 1, 0, null, "OIL", "LOT-OIL-77", PurText.Today.AddYears(2), null),
            new(LineOf(batt), 2, 0, null, "B-01", null, null, ["VB2001-A", "VB2001-B"]),
        ], "التسليم الأول", Guid.NewGuid())));
        await store.Pur.PostReceipt(grn);
        var lc = Id(await buyer.Pur.AddLanded(new([grn], LandedCostMethod.Value, [new("شحن", "ناقل الدمام", "FR-102", 350)], null, "شحن من المورد")));
        await buyer.Pur.PostLanded(lc);
        var grnJ = J(await store.Pur.ReceiptOne(grn)).GetProperty("receipt");
        var fuelLine = grnJ.GetProperty("lines").EnumerateArray().First(l => l.GetProperty("catalogId").GetGuid() == fuelF).GetProperty("lineNo").GetInt32();
        await store.Pur.AddReturn(new(grn, "عيب تصنيع في فلترين", [new(fuelLine, 2, null, "تسريب في الجوان")]));
        await buyer.Pur.RecordMatch(new(po, "INV-EAST-5521", PurText.Today, null,
            [new(LineOf(oilF), 3, 396), new(LineOf(fuelF), 20, 41), new(LineOf(oil), 1, 3640), new(LineOf(batt), 2, 690)], null, null));

        // ── transfer main → site, one filter short ──
        var trf = Id(await store.Inv.CreateTransfer(new(main, site, [new(oilF, 6, null, null, null, null, null), new(oil, 50, null, null, null, null, null)], "تموين ورشة الموقع")));
        await store.Inv.Ship(trf);
        await store.Inv.ReceiveTransfer(trf, new([new(1, 5, "حبة مفقودة من الكرتون"), new(2, 50, null)], "استلمها مشرف الموقع"));

        // ── stocktake of the main warehouse with an oil variance ──
        var stk = Id(await store.Inv.CreateStocktake(new(main, null, null, true, "جرد نهاية الشهر")));
        var sheet = J(await boss.Inv.StocktakeOne(stk));
        await store.Inv.Freeze(stk);
        sheet = J(await boss.Inv.StocktakeOne(stk)).GetProperty("stocktake");
        var counts = sheet.GetProperty("lines").EnumerateArray().Select(l =>
        {
            var cid = l.GetProperty("catalogId").GetGuid(); var book = l.GetProperty("bookQty").GetDecimal();
            return new CountEntry(cid, cid == oil ? book - 3 : book, cid == oil ? "تسرب من برميل مفتوح" : null);
        }).ToList();
        await store.Inv.Counts(stk, new(counts));
        await store.Inv.SubmitStocktake(stk);
        await approver.Inv.ApproveStocktake(stk, new("الفرق ضمن حد الفاقد"));

        // ── workshop: preventive plan and a job card ──
        var vehicle = await db.Vehicles.Where(v => v.CarrierId == null).OrderBy(v => v.Plate).FirstOrDefaultAsync();
        if (vehicle is not null)
        {
            var km = await new CustodyService(db).LastKmAsync(vehicle.Id) ?? 120_000;
            var plan = Id(await boss.Mnt.AddPlan(new("صيانة 10,000 كم (العرض)", vehicle.Id, null, 10_000, null, 180, 500, null, 7, PurText.Today.AddDays(-170), km - 9_700, null,
                [new(kit, 1)], "تغيير زيت المحرك والفلاتر، فحص السيور والفرامل")));
            var wo = Id(await boss.Mnt.OpenJob(new(vehicle.Id, "صيانة دورية", "صيانة 10,000 كم + صوت في الفرامل الأمامية", "عاجل", plan, km + 50, "سعيد الفني", "ورشة الدمام", true)));
            await boss.Mnt.UpdateJob(wo, new(null, "تآكل فحمات الفرامل الأمامية؛ الصيانة الدورية مستحقة", "سعيد الفني", null, "InProgress", null, null));
            await store.Inv.CreateIssue(new(main, IssueTarget.WorkOrder, wo, null, wo, null, null, "سعيد الفني", km + 50, [new(kit, 1, null, null, null, null, null)], Guid.NewGuid()));
            await boss.Mnt.AddLabour(wo, new("سعيد الفني", 2.5m, 85, null, "تغيير الزيت والفلاتر"));
            await boss.Mnt.AddExternal(wo, new("مركز الفرامل المتقدم", "خرط هوبات أمامية", 420, "BR-3381"));
        }
        await WorkshopAsync(boss, main, oilF, oil, batt);

        db.Settings.Add(new Setting { Key = Marker, Value = DateTimeOffset.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
        log.LogWarning("Purchasing scenario loaded in company {Company}: suppliers, items, 2 warehouses, PR→RFQ→PO→GRN cycle, transfer, stocktake, job card, service-center jobs. Accounts pur.buyer / pur.approver / pur.manager / pur.store {Login}.",
            company.Name, pwd is null ? "(sign-in disabled: set Demo__PurchasingPassword)" : "(sign-in with Demo__PurchasingPassword)");
    }

    /// <summary>
    /// «مركز الخدمة»: brands/models/colours/fault codes/locations, two technicians, three service types, two external customers; one job taken all
    /// the way (check-in → diagnosis → estimate → customer approval → work with time, parts and external work → QC failing once then passing →
    /// delivery with invoice WSI-…), one waiting for the customer's approval, and a returning vehicle with the same fault code (repeat-fault report).
    /// </summary>
    private static async Task WorkshopAsync(Ctx boss, Guid main, Guid oilF, Guid oil, Guid batt)
    {
        var ws = boss.Ws;
        async Task<Guid> M(WsMasterKind k, string code, string name, Guid? parent = null) => Id(await ws.AddMaster(new(k, code, name, parent, null)));
        var toyota = await M(WsMasterKind.Brand, "TOY", "تويوتا"); var hyundai = await M(WsMasterKind.Brand, "HYU", "هيونداي");
        var hilux = await M(WsMasterKind.Model, "HILUX", "هايلكس", toyota); await M(WsMasterKind.Model, "CAMRY", "كامري", toyota); var accent = await M(WsMasterKind.Model, "ACCENT", "أكسنت", hyundai);
        var white = await M(WsMasterKind.Color, "WHT", "أبيض"); var silver = await M(WsMasterKind.Color, "SLV", "فضي");
        var noStart = await M(WsMasterKind.FaultCode, "E-01", "تعذّر التشغيل / ضعف البطارية"); var oilLeak = await M(WsMasterKind.FaultCode, "M-04", "تسريب زيت المحرك");
        var service = await M(WsMasterKind.FaultCode, "S-10", "صيانة دورية"); await M(WsMasterKind.FaultCode, "B-02", "صوت في الفرامل");
        var dammam = await M(WsMasterKind.Location, "DMM", "مركز خدمة الدمام"); await M(WsMasterKind.Location, "JUB", "مركز خدمة الجبيل");
        var t1 = Id(await ws.AddTech(new("ماجد الفني (العرض)", "0551000001", "ميكانيكا", 45, dammam)));
        var t2 = Id(await ws.AddTech(new("أنور الكهربائي (العرض)", "0551000002", "كهرباء", 40, dammam)));
        var oilSvc = Id(await ws.AddService(new("OIL-CHG", "تغيير زيت وفلتر", 120, 0.5m)));
        var elecSvc = Id(await ws.AddService(new("ELEC", "فحص وإصلاح كهرباء", 150, 1)));
        var gasket = Id(await ws.AddService(new("GASKET", "تغيير جوان غطاء المحرك", 180, 2)));

        // 1 ─ a full job: oil leak + service, QC fails once, delivered and invoiced
        var j1 = Id(await ws.CheckIn(new(dammam, null, new("مؤسسة الريان للمقاولات (العرض)", "0559000001", "310000000000003", null), null,
            new("ر ي ن 4521", toyota, hilux, white, 2021, null), 84_300, "نصف", "تسريب زيت تحت المحرك + موعد الصيانة الدورية", [oilLeak, service], t1, PurText.Today.AddDays(1), null)));
        await ws.Diagnose(j1, new("تلف جوان غطاء الصمامات؛ الزيت والفلتر مستحقان", [oilLeak, service], t1, null));
        await ws.Estimate(j1, new([new(WsLineKind.Labour, gasket, null, null, 2, null), new(WsLineKind.Labour, oilSvc, null, null, 1, null),
            new(WsLineKind.Part, null, oilF, null, 1, 55), new(WsLineKind.Part, null, oil, null, 7, 28), new(WsLineKind.External, null, null, "تنظيف المحرك بالبخار", 1, 90)]));
        await ws.SendEstimate(j1);
        await ws.Approval(j1, new(true, "أبو ريان", "هاتفي", null));
        await ws.Start(j1);
        await boss.Ws.Parts(j1, new(main, [new(oilF, 1, null), new(oil, 7, null)], Guid.NewGuid()));
        await ws.Time(j1, new(t1, 2.75m, null, "تغيير الجوان"));
        await ws.Time(j1, new(t2, 0.5m, null, "فحص الحساسات"));
        await ws.External(j1, new("مغسلة الخليج", "تنظيف المحرك بالبخار", 50, "GW-118"));
        await ws.Qc(j1, new(false, "رشح خفيف من زاوية الغطاء"));
        await ws.Time(j1, new(t1, 0.5m, null, "إعادة شد الجوان"));
        await ws.Qc(j1, new(true, "لا تسريب بعد تشغيل 15 دقيقة"));
        await ws.Deliver(j1, new("أبو ريان", 84_310, null));

        // 2 ─ waiting for the customer: a battery
        var j2 = Id(await ws.CheckIn(new(dammam, null, new("خالد العتيبي (العرض)", "0559000002", null, null), null,
            new("س ع د 7781", hyundai, accent, silver, 2018, null), 132_000, "ربع", "السيارة لا تشتغل صباحًا", [noStart], t2, null, null)));
        await ws.Estimate(j2, new([new(WsLineKind.Labour, elecSvc, null, null, 1, null), new(WsLineKind.Part, null, batt, "بطارية 200 أمبير", 1, 520)]));
        await ws.SendEstimate(j2);

        // 3 ─ the first customer's vehicle comes back with the same leak (repeat fault)
        var c1 = (await ws.Jobs(null, null, null, null, null, null) is ObjectResult o ? J(o) : default).EnumerateArray().First(x => x.GetProperty("id").GetGuid() == j1);
        await ws.CheckIn(new(dammam, c1.GetProperty("customerId").GetGuid(), null, c1.GetProperty("vehicleId").GetGuid(), null, 85_100, "نصف", "رجع تسريب الزيت", [oilLeak], t1, null, null));
    }
}
