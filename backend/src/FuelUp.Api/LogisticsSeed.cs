using System.Text.Json;
using System.Text.Json.Serialization;
using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// «عرض الدورة اللوجستية» (Seed__LogisticsScenario=true): the logistics, projects and portal features filled with one contractor's story, in the
/// first company, so a trial can be clicked through right after deploy. Never in production (same rule as <see cref="OpsScenario"/>).
/// Mirrors tests/logistics-e2e.mjs and tests/certificates-e2e.mjs and runs the very same code a user runs: the controllers' actions (with a fixed
/// acting user, <see cref="ActorAccessor.Fixed"/>) and the services (orders, trips load → depart → arrive → unload → deliver → approve, tank ledger,
/// invoices). Everything happens over the last ~10 days (KSA): a <see cref="ScenarioClock"/> stamps what the code stamps «now» with the step's time.
///   • «شركة الخليج للمقاولات (العرض)» with two delivery sites (site A with a 50,000 L tank, site B at the port);
///   • transport contract: sell 0.12 / L, approved carrier «ناقل الشرقية للنقل (العرض)» (its own truck and driver) buying at 0.07 / L, allowance 250 / trip;
///   • QT A 20,000 L split 12,000 / 8,000 with the carrier, approved and converted into two orders; the carrier accepted order B; both trips delivered and
///     approved (site A receipt 11,995 L into its tank, then issues to «مولد 3» 600 + 450 at hour meter 1,200 → 1,215 = 30 L/hour, and «حفار 12» 900);
///     QT B a draft own-fleet quote with its estimate lines; QT C rejected with a reason;
///   • allowance 250 generated, approved, 150 paid; diesel 180 L / 297 on the own trip; carrier bill 560 + VAT = 644 approved, 300 paid; invoices
///     issued, site A's partly collected (1,000);
///   • project contract with item 1.1 (site B, 1,500 / trip × 20): 8 trips, consultant approves 7 and returns 1 (unloading site changed), change order
///     +350 with its PDF, resubmitted, approved → certificate approved 12,350; two later trips in a second certificate «قيد المراجعة».
/// No user accounts are created: portal accounts are made by the customer's admin in the Users page.
/// Idempotent: nothing is done when the customer or the carrier exists (what is there is logged).
/// </summary>
public static class LogisticsScenario
{
    public const string CustomerName = "شركة الخليج للمقاولات (العرض)";
    public const string CarrierName = "ناقل الشرقية للنقل (العرض)";
    private const string Marker = "logistics_scenario";
    private const string Reviewer = "م. سارة — المكتب الاستشاري";

    public static async Task RunAsync(FuelUpDb db, TenantContext tenant, IConfiguration cfg, IHostEnvironment env, ILogger log)
    {
        if (!OpsScenario.Allowed(cfg, env)) { log.LogError("Seed__LogisticsScenario is ignored: the demo scenario is never loaded in production (App__Environment)."); return; }
        var company = await db.Companies.IgnoreQueryFilters().OrderBy(c => c.CreatedAt).FirstOrDefaultAsync();
        if (company is null) { log.LogWarning("Logistics scenario skipped: no company yet"); return; }
        tenant.Set(company.Id);
        try
        {
            var site = await db.Customers.FirstOrDefaultAsync(c => c.Name == CustomerName);
            if (site is not null || await db.Carriers.AnyAsync(c => c.Name == CarrierName))
            {
                var ids = await db.Customers.Where(c => c.Name.StartsWith(CustomerName)).Select(c => c.Id).ToListAsync();
                var quotes = await db.Quotes.Where(q => ids.Contains(q.CustomerId)).OrderBy(q => q.No).Select(q => q.No).ToListAsync();
                var certs = await db.Certificates.Join(db.Contracts.Where(c => ids.Contains(c.CustomerId)), x => x.ContractId, c => c.Id, (x, c) => x.No).OrderBy(x => x).ToListAsync();
                var done = await db.Settings.AnyAsync(s => s.Key == Marker);
                log.LogWarning("Logistics scenario already present in company {Company}: «{Customer}» ({Sites} sites), quotes {Quotes}, certificates {Certs}{Partial}. Nothing changed.",
                    company.Name, CustomerName, ids.Count, string.Join(", ", quotes), string.Join(", ", certs), done ? "" : " — INCOMPLETE (an earlier run failed part way; remove the demo rows to load it again)");
                return;
            }
            await CreateAsync(db, tenant, company, cfg, log);
        }
        finally { tenant.Clear(); }
    }

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new JsonStringEnumConverter() }, ReferenceHandler = ReferenceHandler.IgnoreCycles };

    /// <summary>The body an action returns, as the client would read it.</summary>
    private static JsonElement J(IActionResult r) => JsonSerializer.SerializeToElement(((ObjectResult)r).Value, Json);
    private static Guid Id(JsonElement e, string name = "id") => e.GetProperty(name).GetGuid();
    private static T Ctl<T>(T c) where T : ControllerBase { c.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }; return c; }

    private static async Task CreateAsync(FuelUpDb db, TenantContext tenant, Company company, IConfiguration cfg, ILogger log)
    {
        var admin = await db.Users.Where(u => u.Role == Role.Admin).OrderBy(u => u.CreatedAt).FirstAsync();
        var boss = new Actor(admin.Id, null, Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit), company.Id, Role.Admin);
        var actor = ActorAccessor.Fixed(boss, db, tenant);
        var audit = new AuditWriter(db); var meters = new MeterLedger(db); var assign = new AssignmentService(db, audit);
        var trips = new TripService(db, meters, assign, audit);
        var orders = new OrderService(db, trips, audit, new ReadinessService(db, new DocumentService(db), audit));
        var ledger = new TankLedger(db, audit);
        var invoices = new InvoiceService(db, audit);
        var pay = new PaymentService(db, audit);
        var store = new FileStore(cfg);

        // the controllers of the screens the story goes through (dependencies of actions not used here are left out)
        var carriersApi = Ctl(new CarriersController(db, actor, audit));
        var contractSvc = new ContractService(db, audit, new ManualContractSignature());
        var contractsApi = Ctl(new ContractsController(db, actor, contractSvc));
        var tariffsApi = Ctl(new TariffsController(db, actor, audit));
        var quotesApi = Ctl(new QuotesController(db, actor, audit, orders, contractSvc));
        var sitesApi = Ctl(new SitesController(db, actor, audit, ledger, null!));
        var orderCycle = Ctl(new OrderCycleController(db, actor, invoices, new ReconciliationBuilder(db, ledger), audit));
        var allowancesApi = Ctl(new AllowancesController(db, actor, audit, pay));
        var billsApi = Ctl(new CarrierBillsController(db, actor, audit, pay));
        var costsApi = Ctl(new OperatingCostsController(db, actor, audit));
        var collectApi = Ctl(new InvoiceCollectionsController(db, actor, pay));
        var itemsApi = Ctl(new ContractItemsController(db, actor, audit));
        var changeApi = Ctl(new ChangeOrdersController(db, actor, audit, store, null!));
        var certsApi = Ctl(new CertificatesController(db, actor, audit));

        var now = DateTimeOffset.UtcNow;
        var today = Ksa.Day(now);
        // KSA local time <paramref name="daysAgo"/> days back, never later than now
        DateTimeOffset At(int daysAgo, double hour)
        {
            var t = new DateTimeOffset(today.AddDays(-daysAgo).ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)).AddHours(hour);
            return t < now ? t : now.AddMinutes(-5);
        }
        DateOnly Day(int daysAgo) => today.AddDays(-daysAgo);
        using var clock = new ScenarioClock(db, At(11, 9));

        // ── master data: the contractor's two delivery sites, the carrier, our own demo trucks ─────────────────────────────
        var station = await db.Stations.Where(s => s.Type == StationType.Aramco).OrderBy(s => s.Name).FirstOrDefaultAsync()
                      ?? db.Stations.Add(new Station { Name = "أرامكو رأس تنورة (العرض)", Type = StationType.Aramco, City = "رأس تنورة", Lat = 26.64, Lng = 50.16 }).Entity;
        var siteA = new Customer { Name = CustomerName, Project = "مشروع توسعة ميناء الجبيل", Site = "الموقع أ — المجمع الصناعي، البوابة 3", Recipient = "م. خالد — مدير الموقع", RecipientPhone = "0500000010", Lat = 27.0046, Lng = 49.6460 };
        var siteB = new Customer { Name = CustomerName + " — موقع الميناء", Project = "مشروع توسعة ميناء الجبيل", Site = "الموقع ب — ميناء الجبيل التجاري، البوابة 4", Recipient = "مشرف موقع الميناء", RecipientPhone = "0500000011", Lat = 27.0333, Lng = 49.6667 };
        db.Customers.AddRange(siteA, siteB);
        async Task<(Vehicle V, Driver D)> Truck(string plate, string serial, string no, string driver, decimal capacity, decimal baseline)
        {
            var m = new Meter { Serial = await OpsScenario.FreeSerial(db, serial), Kind = "عداد سري (العرض)" };
            var v = new Vehicle { Plate = await OpsScenario.FreePlate(db, plate), InternalNo = no, Make = "مرسيدس-بنز", Model = "أكتروس (العرض)", Year = 2023, Capacity = capacity, Compartments = [new(1, capacity / 2), new(2, capacity / 2)], MeterId = m.Id };
            m.VehicleId = v.Id;
            var d = new Driver { Name = driver, EmpNo = no, Phone = "0500000012", Type = DriverType.Aramco };
            db.Meters.Add(m); db.Vehicles.Add(v); db.Drivers.Add(d);
            await db.SaveChangesAsync();
            await assign.AssignVehicleAsync(boss, v.Id, d.Id, "عرض الدورة اللوجستية");
            await meters.SetBaselineAsync(boss, m.Id, baseline);
            await db.SaveChangesAsync();
            return (v, d);
        }
        var (own, ownDriver) = await Truck("ع ر ض 2201", "LOG-DEMO-M1", "LOG-1", "سعد المطيري (العرض)", 32000, 120000);
        var (prj, prjDriver) = await Truck("ع ر ض 2202", "LOG-DEMO-M2", "LOG-2", "ماجد الدوسري (العرض)", 32000, 80000);
        var (crt, crtDriver) = await Truck("ع ر ض 2203", "LOG-DEMO-M3", "LOG-3", "ناصر العتيبي (ناقل الشرقية)", 20000, 50000);
        var meter = new Dictionary<Guid, decimal> { [own.Id] = 120000, [prj.Id] = 80000, [crt.Id] = 50000 };

        // ── 1. sales set-up (day −10): carrier with its fleet, transport contract, tariffs; project contract with its item ──────
        clock.Now = At(10, 9);
        var carrier = J(await carriersApi.Add(new CarrierInput(CarrierName, "2050099001", "310099900100003", "أ. فهد القحطاني", "0138000000", null, ["نقل وقود"], true, 45,
            "ناقل معتمد للعرض: شاحنة واحدة وسائقها")));
        var carrierId = Id(carrier);
        await carriersApi.Fleet(carrierId, new CarrierFleetInput([crt.Id], [crtDriver.Id]));
        // payment within 5 days (the invoices issued on day −6 are overdue in «أعمار الديون»); a 100,000 L bundle for the quarter and 6 trips a week reserved
        // (site A 4, site B 2) show the contracting modes with what is executed and remaining
        var contract = J(await contractsApi.Add(new ContractInput(siteA.Id, "عقد نقل ديزل — مشروع توسعة الميناء", Day(10), null, 5, ContractStatus.Active, "دعم فني 24 ساعة؛ إشعار قبل 48 ساعة", null,
            BundleUnit.Liters, 100000, Day(10), Day(10).AddDays(90), 11000, 6, [new AllocationInput(siteA.Id, 4), new AllocationInput(siteB.Id, 2)])));
        await tariffsApi.Add(new TariffInput(TariffSide.Sell, Id(contract), siteA.Id, null, station.Id, "ديزل", null, RateBasis.PerLiter, 0.12m, null, Day(10), null, "سعر العقد"));
        await tariffsApi.Add(new TariffInput(TariffSide.Buy, null, null, carrierId, station.Id, "ديزل", null, RateBasis.PerLiter, 0.07m, null, Day(10), null, "عرض الناقل المعتمد"));
        await tariffsApi.Add(new TariffInput(TariffSide.Allowance, null, siteA.Id, null, null, "ديزل", null, RateBasis.PerTrip, 250, null, Day(10), null, "رد السائق للرحلة (أسطول الشركة)"));
        var tank = J(await sitesApi.Add(siteA.Id, new TankInput("خزان المشروع", "ديزل", 50000, 2000, 1500, null, null, null)));

        clock.Now = At(10, 11);
        var project = J(await contractsApi.Add(new ContractInput(siteB.Id, "عقد مشروع توسعة الميناء — نقل بالرحلة", Day(10), null, 30, ContractStatus.Active, null, "يُصرف بمستخلصات إنجاز يعتمدها الاستشاري")));
        var projectId = Id(project);
        var item = J(await itemsApi.Add(projectId, new ContractItemInput("1.1", "نقل ديزل بالصهريج إلى الموقع ب (الميناء)", ItemUnit.Trip, 1500, 20, siteB.Id, "ديزل")));
        await tariffsApi.Add(new TariffInput(TariffSide.Sell, projectId, siteB.Id, null, station.Id, "ديزل", null, RateBasis.PerTrip, 1500, null, Day(10), null, "سعر بند العقد 1.1"));

        // ── 2. project quote → order (day −10), 8 trips over days −9 … −6 ──────────────────────────────────────────────────
        clock.Now = At(10, 12);
        var qp = J(await quotesApi.Add(new QuoteInput(siteB.Id, station.Id, OrderType.Transport, "ديزل", 50000, 10, At(9, 6), At(0, 1), null, null, null, null, null, null,
            "توريد المشروع: 10 رحلات × 5,000 لتر إلى الموقع ب")));
        clock.Now = At(10, 13);
        await quotesApi.Approve(Id(qp), new QuoteDecision("سعر بند العقد"));
        var convP = J(await quotesApi.Convert(Id(qp)));
        var projectOrder = Id(convP, "orderId");
        await PurchaseOrder(projectOrder, "PO-KG-PRJ-010", 50000, At(10, 13));

        async Task<Guid> Drive(Guid orderId, Vehicle v, Driver d, Customer to, decimal qty, decimal delivered, decimal received, int daysAgo, double hour, string reference, string? arriveAt = null)
        {
            clock.Now = At(daysAgo, hour - 1);
            var (t, _) = await orders.DispatchAsync(boss, orderId, new DispatchInput(v.Id, d.Id, station.Id, reference, qty, At(daysAgo, hour + 3), "شاحنة العرض؛ الوثائق قيد الرفع"));
            var drv = boss with { DriverId = d.Id };
            var load = At(daysAgo, hour);
            var ms = meter[v.Id];
            clock.Now = load;
            await trips.LoadAsync(drv, t.Id, new LoadInput(v.Id, qty, "ARM-" + reference, 1000, null, ms, ms + qty, null, station.Name, station.Lat, station.Lng, load), at: load);
            await trips.DepartAsync(drv, t.Id, at: load.AddMinutes(25));
            clock.Now = load.AddHours(2);
            await trips.ArriveAsync(drv, t.Id, new ArriveInput(arriveAt ?? to.Site, to.Lat, to.Lng), at: load.AddHours(2));
            await trips.UnloadAsync(drv, t.Id, new UnloadInput(true, null), at: load.AddHours(2.2));
            var mb = ms + qty;
            clock.Now = load.AddHours(2.7);
            var done = await trips.DeliverAsync(drv, t.Id, new DeliverInput(mb, mb + delivered, "TK-" + reference, received, 0, 0, "RC-" + reference, false, load.AddHours(2.7)), at: load.AddHours(2.7));
            meter[v.Id] = mb + delivered;
            clock.Now = load.AddHours(5);
            if (done.Status == TripStatus.AwaitingApproval) await trips.ApproveAsync(boss, t.Id, "مطابق: العداد = سند الاستلام");
            else await trips.ResolveAsync(boss, t.Id, "اعتماد بعد المراجعة: التفريغ في موقع آخر بطلب المالك، والاستلام حسب سند العميل");
            return t.Id;
        }

        var projectTrips = new List<Guid>();
        for (var n = 1; n <= 8; n++)
            projectTrips.Add(await Drive(projectOrder, prj, prjDriver, siteB, 5000, 5000, 5000, 9 - (n - 1) / 2, n % 2 == 1 ? 7 : 13, $"KG-P{n:00}", n == 8 ? siteA.Site : null));

        // ── 3. QT A (two sites, the carrier), QT B (own fleet, draft), QT C (rejected) — day −9 ─────────────────────────────
        clock.Now = At(9, 10);
        var qa = J(await quotesApi.Add(new QuoteInput(siteA.Id, station.Id, OrderType.Transport, "ديزل", 20000, 2, At(8, 6), At(7, 18), null, null, null, null, null, carrierId,
            "توريد الأسبوع: الموقع أ 12,000 لتر والموقع ب 8,000 لتر", [new QuoteSiteInput(siteA.Id, 12000), new QuoteSiteInput(siteB.Id, 8000)])));
        clock.Now = At(9, 10.5);
        var qb = J(await quotesApi.Add(new QuoteInput(siteA.Id, station.Id, OrderType.Transport, "ديزل", 20000, 2, null, null, null, null, null, null, null, null,
            "بديل بأسطول الشركة للمقارنة (مسودة)")));
        clock.Now = At(9, 11);
        var qc = J(await quotesApi.Add(new QuoteInput(siteA.Id, station.Id, OrderType.Transport, "ديزل", 15000, 2, null, null, null, null, null, null, null, null,
            "توريد إضافي لمولدات الموقع أ")));
        clock.Now = At(9, 12);
        await quotesApi.Approve(Id(qa), new QuoteDecision("هامش مقبول: 1,000 على 20,000 لتر"));
        await quotesApi.Reject(Id(qc), new QuoteDecision("طلب العميل تأجيل التوريد الإضافي للشهر القادم؛ يُعاد التسعير عند الطلب"));
        clock.Now = At(9, 13);
        var convA = J(await quotesApi.Convert(Id(qa)));
        var made = convA.GetProperty("orders").EnumerateArray().ToList();
        var orderA = Id(made.First(o => Id(o, "customerId") == siteA.Id), "orderId");
        var orderB = Id(made.First(o => Id(o, "customerId") == siteB.Id), "orderId");
        await PurchaseOrder(orderA, "PO-KG-2026-114", 12000, At(9, 13));
        await PurchaseOrder(orderB, "PO-KG-2026-115", 8000, At(9, 13));
        await orderCycle.SetTank(orderA, new SetTankInput(Id(tank)));
        clock.Now = At(9, 15);
        // the carrier's answer (its portal; recorded here for the carrier, no account is created)
        var portal = Ctl(new PortalController(db, ActorAccessor.Fixed(boss with { Role = Role.Carrier, CarrierId = carrierId, Levels = new Dictionary<Section, PermissionLevel>() }, db, tenant), audit));
        await portal.Respond(orderB, new CarrierResponseInput(true, "جاهزون — الشاحنة ع ر ض 2203 في رأس تنورة"));

        // ── 4. both trips driven and approved (day −8); the site A receipt enters «خزان المشروع» ───────────────────────────────
        var tripA = await Drive(orderA, own, ownDriver, siteA, 12000, 11995, 11995, 8, 7, "KG-A01");
        var tripB = await Drive(orderB, crt, crtDriver, siteB, 8000, 7998, 7998, 8, 9, "KG-B01");

        // ── 5. the site consumes: issues to equipment (days −7 … −5) ───────────────────────────────────────────────────────
        async Task Issue(int daysAgo, double hour, decimal qty, string equipment, decimal hourMeter, string reference, string by)
        {
            clock.Now = At(daysAgo, hour);
            await sitesApi.Post(siteA.Id, Id(tank), new MovementInput("Issue", qty, null, At(daysAgo, hour), reference, "صرف من خزان المشروع", equipment, hourMeter, by));
        }
        await Issue(7, 8, 600, "مولد 3", 1200, "SR-0141", "فني المولدات");
        await Issue(6, 8, 900, "حفار 12", 5400, "SR-0142", "مشغل الحفار");
        await Issue(5, 8, 450, "مولد 3", 1215, "SR-0143", "فني المولدات");

        // ── 6. finance (days −8 … −2) ────────────────────────────────────────────────────────────────────────────────────
        clock.Now = At(8, 18);
        await costsApi.Add(new CostInput(CostKind.Fuel, own.Id, tripA, At(8, 6.5), 180, 297, "محطة الجبيل", "FU-KG-0801", "ديزل الشاحنة لرحلة الموقع أ"));
        clock.Now = At(7, 10);
        var gen = J(await allowancesApi.Generate(new AllowanceGenerate(Day(8), Day(8))));
        var allowance = gen.GetProperty("rows").EnumerateArray().First(r => Id(r, "tripId") == tripA);
        await allowancesApi.Approve(Id(allowance), new DecisionNote("معتمد حسب تعرفة الرد"));
        clock.Now = At(6, 10);
        var invA = await invoices.DraftAsync(boss, orderA); var invB = await invoices.DraftAsync(boss, orderB);
        clock.Now = At(6, 12);
        await invoices.IssueAsync(boss, invA.Id); await invoices.IssueAsync(boss, invB.Id);
        clock.Now = At(5, 11);
        var bill = J(await billsApi.Add(new BillInput(carrierId, null, "SH-INV-7781", Day(5), null, 0.15m, [new BillLineInput(tripB, null, null, 560)], "فاتورة الناقل عن رحلة الموقع ب")));
        clock.Now = At(5, 14);
        await billsApi.Approve(Id(bill));
        clock.Now = At(3, 10);
        await allowancesApi.Pay(Id(allowance), new PayInput(150, Day(3), "تحويل", "TRF-3301", "دفعة أولى", null));
        clock.Now = At(2, 10);
        await billsApi.Pay(Id(bill), new PayInput(300, Day(2), "تحويل", "TRF-3302", "دفعة أولى للناقل", null));
        await collectApi.Collect(invA.Id, new PayInput(1000, Day(2), "تحويل", "CUST-5501", "دفعة من المقاول", null));

        // two later trips of the project (days −4, −3): outside certificate 1's period, they go into certificate 2
        projectTrips.Add(await Drive(projectOrder, prj, prjDriver, siteB, 5000, 5000, 5000, 4, 7, "KG-P09"));
        projectTrips.Add(await Drive(projectOrder, prj, prjDriver, siteB, 5000, 5000, 5000, 3, 7, "KG-P10"));

        // ── 7. certificate 1 (period days −10 … −5): 8 trips, 7 approved, 1 returned → change order +350 → approved 12,350 ───────
        clock.Now = At(4, 10);
        var cert = J(await certsApi.Create(new CertificateInput(projectId, Day(10), Day(5), null, "م. سارة", "المكتب الاستشاري", "المستخلص الأول — رحلات الموقع ب")));
        var certId = Id(cert.GetProperty("certificate"));
        cert = J(await certsApi.Submit(certId, new CertificateSend(null, null, "نرجو المراجعة والاعتماد", null)));
        clock.Now = At(3, 11);
        var lines = Lines(cert);
        var diverted = projectTrips[7];
        cert = J(await certsApi.Decide(certId, new CertificateDecide(Reviewer, lines.Select(l => Id(l, "tripId") == diverted
            ? new LineDecision(Id(l), false, null, "تغيّر موقع التفريغ إلى الموقع أ؛ يلزم أمر تغيير معتمد بتكلفة التحويل")
            : new LineDecision(Id(l), true, null, null)).ToList())));
        var returned = Lines(cert).First(l => l.GetProperty("status").GetString() == "Returned");
        clock.Now = At(3, 14);
        var co = J(await changeApi.Add(new ChangeOrderInput(ChangeOrderKind.Site, null, diverted, null, null, siteA.Id, null, null, null, 350, 1, null,
            "طلب المالك تحويل التفريغ إلى الموقع أ (المجمع الصناعي) بعد الإسناد")));
        var coId = Id(co);
        await ApprovalPdf(coId, co.GetProperty("no").GetString()!);
        await changeApi.Submit(coId, new ChangeOrderNote("مرفق موافقة المالك على تكلفة التحويل"));
        clock.Now = At(2, 11);
        await changeApi.Approve(coId, new ChangeOrderNote("التكلفة مطابقة لموافقة المالك"));
        clock.Now = At(2, 13);
        await certsApi.AddLines(certId, new CertificateAddLines(null, [coId]));
        cert = J(await certsApi.Submit(certId, new CertificateSend(null, null, "استُكمل البند المعاد بأمر التغيير", [new LineCorrection(Id(returned), $"أُرفق أمر التغيير {co.GetProperty("no").GetString()} المعتمد بتكلفة التحويل", coId)])));
        clock.Now = At(1, 10);
        cert = J(await certsApi.Decide(certId, new CertificateDecide(Reviewer, Lines(cert).Where(l => l.GetProperty("status").GetString() == "Submitted").Select(l => new LineDecision(Id(l), true, null, null)).ToList())));

        // ── 8. certificate 2 (period days −4 … −1): the two later trips, sent and «قيد المراجعة» ─────────────────────────────
        clock.Now = At(1, 12);
        var cert2 = J(await certsApi.Create(new CertificateInput(projectId, Day(4), Day(1), null, "م. سارة", "المكتب الاستشاري", "المستخلص الثاني")));
        cert2 = J(await certsApi.Submit(Id(cert2.GetProperty("certificate")), new CertificateSend(null, null, "رحلتان منفذتان", null)));

        clock.Now = now;
        db.Settings.Add(new Setting { Key = Marker, Value = now.ToString("o") });
        await db.SaveChangesAsync();
        var c1 = cert.GetProperty("certificate"); var c2 = cert2.GetProperty("certificate");
        var b = J(await billsApi.Get(Id(bill))).GetProperty("bill");
        log.LogWarning("Logistics scenario loaded into {Company}: «{Customer}» (2 sites, tank «خزان المشروع»), carrier «{Carrier}»; quotes {QA} (2 orders), {QB} (draft), {QC} (rejected), {QP} (project); "
            + "invoices {InvA} {InvATotal} / {InvB} {InvBTotal}; carrier bill {Bill} total {BillTotal} remaining {BillLeft}; certificates {C1} {C1State} approved {C1Approved}, {C2} {C2State}",
            company.Name, CustomerName, CarrierName, qa.GetProperty("no").GetString(), qb.GetProperty("no").GetString(), qc.GetProperty("no").GetString(), qp.GetProperty("no").GetString(),
            invA.No, invA.Total, invB.No, invB.Total, b.GetProperty("no").GetString(), b.GetProperty("total").GetDecimal(), b.GetProperty("remaining").GetDecimal(),
            c1.GetProperty("no").GetString(), c1.GetProperty("statusLabel").GetString(), c1.GetProperty("totals").GetProperty("approved").GetDecimal(),
            c2.GetProperty("no").GetString(), c2.GetProperty("statusLabel").GetString());

        static List<JsonElement> Lines(JsonElement detail) => detail.GetProperty("groups").EnumerateArray().SelectMany(g => g.GetProperty("lines").EnumerateArray()).ToList();

        // «مستندات الطلب»: the customer's purchase order attached to the order (the order-documents policy asks for it before dispatch)
        async Task PurchaseOrder(Guid orderId, string no, decimal qty, DateTimeOffset at)
        {
            await OpsScenario.Paper(db, store, OrderDocs.OwnerType, orderId, OrderDocPolicy.PurchaseOrder, $"أمر الشراء {no}", qty, at, admin.Id, null, null);
            audit.Write(boss, "order", orderId, "إرفاق مستند", $"«أمر الشراء من العميل» · أمر الشراء {no}");
            await db.SaveChangesAsync();
        }

        // the owner's approval of the diversion cost, a small PDF stored like any upload
        async Task ApprovalPdf(Guid id, string coNo)
        {
            var bytes = System.Text.Encoding.UTF8.GetBytes("%PDF-1.4\n% Owner approval of the diversion cost (demo)\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
            var (path, sha) = await store.SaveAsync(bytes, ".pdf", CancellationToken.None);
            db.Attachments.Add(new Attachment
            {
                OwnerType = ChangeOrdersController.OwnerType, OwnerId = id, Kind = "approval", FileName = "موافقة-المالك-تكلفة-التحويل.pdf", ContentType = "application/pdf", Size = bytes.Length,
                Sha256 = sha, StoragePath = path, UploadedAt = clock.Now, FromGallery = true, ByUserId = admin.Id,
            });
            audit.Write(boss, "changeorder", id, "إرفاق مستند بأمر التغيير", $"{coNo} · موافقة-المالك-تكلفة-التحويل.pdf");
            await db.SaveChangesAsync();
        }
    }
}

/// <summary>
/// The scenario's time: while it lives, every date-time the code under it stamps as «now» (created, decided, approved, issued, audit, events…) is saved as
/// <see cref="Now"/> instead, so a story told in one start-up reads as days of work. Values the scenario passes explicitly are left alone.
/// </summary>
public sealed class ScenarioClock : IDisposable
{
    private readonly FuelUpDb db;
    public DateTimeOffset Now { get; set; }

    public ScenarioClock(FuelUpDb db, DateTimeOffset start) { this.db = db; Now = start; db.SavingChanges += Stamp; }

    private void Stamp(object? sender, SavingChangesEventArgs e)
    {
        var real = DateTimeOffset.UtcNow;
        foreach (var entry in db.ChangeTracker.Entries().Where(x => x.State is EntityState.Added or EntityState.Modified))
            foreach (var p in entry.Properties)
            {
                if (p.Metadata.ClrType != typeof(DateTimeOffset) && p.Metadata.ClrType != typeof(DateTimeOffset?)) continue;
                if (entry.State == EntityState.Modified && !p.IsModified) continue;
                if (p.CurrentValue is DateTimeOffset v && (real - v).Duration() < TimeSpan.FromMinutes(5)) p.CurrentValue = Now;
            }
        // an invoice issued in the story: its issue day and due date follow the story's clock, as the code would have set them that day
        foreach (var inv in db.ChangeTracker.Entries<Invoice>().Where(x => x.State == EntityState.Modified && x.Entity.IssuedAt is not null && x.Entity.IssueDate is not null).Select(x => x.Entity))
            (inv.IssueDate, inv.DueDate) = (Ksa.Day(inv.IssuedAt!.Value), Aging.Due(Ksa.Day(inv.IssuedAt!.Value), inv.PaymentDays));
    }

    public void Dispose() => db.SavingChanges -= Stamp;
}
