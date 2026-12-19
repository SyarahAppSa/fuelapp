using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// Sample site tanks (Seed__Sample, once: marker "sample_tanks"): every customer site of the sample company gets a tank sized to its deliveries,
/// an opening count, the receipts of its approved trips (through the same ledger as a live approval) and a daily issue at the planned usage,
/// so balances, days of cover and the tank ledger look like a site that has been running for weeks.
/// </summary>
public static class SampleTanks
{
    private const string Marker = "sample_tanks";

    public static async Task RunAsync(FuelUpDb db, ILogger log)
    {
        if (await db.Settings.AnyAsync(s => s.Key == Marker)) return;
        var admin = await db.Users.Where(u => u.Role == Role.Admin).OrderBy(u => u.CreatedAt).FirstAsync();
        var boss = new Actor(admin.Id, null, Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit), admin.CompanyId, Role.Admin);
        var ledger = new TankLedger(db, new AuditWriter(db));
        var rnd = new Random(4242);
        var withTanks = await db.SiteTanks.Select(t => t.CustomerId).Distinct().ToListAsync();
        var customers = await db.Customers.Where(c => !withTanks.Contains(c.Id)).OrderBy(c => c.Name).ToListAsync();
        var now = DateTimeOffset.UtcNow;
        int tanks = 0, receipts = 0, issues = 0;
        foreach (var c in customers)
        {
            var trips = await db.Trips.Include(t => t.Deliveries)
                .Where(t => t.CustomerId == c.Id && t.Status == TripStatus.Approved && !db.TankMovements.Any(m => m.TripId == t.Id && m.Kind == TankMovementKind.Receipt)).ToListAsync();
            trips = trips.Where(t => OrderRules.Receipt(t) is > 0)
                .OrderBy(t => t.Deliveries.Where(d => d.SubmittedAt != null).Max(d => d.SubmittedAt)).ToList();
            var start = trips.Count > 0 ? trips.Min(t => t.Deliveries.Where(d => d.SubmittedAt != null).Min(d => d.SubmittedAt)!.Value).AddDays(-1) : now.AddDays(-14);
            var days = Math.Max(1, (decimal)(now - start).TotalDays);
            var total = trips.Sum(t => OrderRules.Receipt(t) ?? 0);
            var daily = Math.Round(Math.Max(600, total / days) / 50) * 50;
            var capacity = Math.Max(20000, Math.Ceiling(daily * 6 / 5000) * 5000);
            var tank = new SiteTank
            {
                CustomerId = c.Id, Name = "الخزان الرئيسي", Product = "ديزل", Capacity = capacity, SafetyLevel = Math.Round(capacity * 0.15m / 100) * 100, DailyUsage = daily, CreatedBy = admin.Id,
                CreatedAt = start, SensorId = rnd.Next(3) == 0 ? $"LVL-{rnd.Next(1000, 9999)}" : null,
            };
            db.SiteTanks.Add(tank);
            await db.SaveChangesAsync();
            tanks++;
            await ledger.PostAsync(boss, tank.Id, TankMovementKind.Count, Math.Round(capacity * 0.45m / 100) * 100, start, reference: "جرد افتتاحي", note: "رصيد افتتاحي (بيانات تجريبية)");
            // receipts and end-of-day issues in time order
            var queue = new Queue<Trip>(trips);
            for (var day = start.AddHours(18); day < now; day = day.AddDays(1))
            {
                while (queue.Count > 0 && queue.Peek().Deliveries.Where(d => d.SubmittedAt != null).Max(d => d.SubmittedAt) <= day)
                    if (await ledger.ReceiveTripAsync(boss, queue.Dequeue()) is not null) receipts++;
                var want = Math.Round(daily * (decimal)(0.75 + rnd.NextDouble() * 0.5) / 10) * 10;
                var qty = Math.Min(want, tank.Balance);
                if (qty > 0) { await ledger.PostAsync(boss, tank.Id, TankMovementKind.Issue, qty, day, reference: $"صرف يومي {day:MM-dd}", note: "مولدات ومعدات الموقع"); issues++; }
                await db.SaveChangesAsync();
            }
            while (queue.Count > 0) if (await ledger.ReceiveTripAsync(boss, queue.Dequeue()) is not null) receipts++;
            if (tank.SensorId != null) { tank.SensorReading = Math.Max(0, tank.Balance - rnd.Next(0, 120)); tank.SensorAt = now.AddMinutes(-rnd.Next(5, 90)); }
            await db.SaveChangesAsync();
        }
        db.Settings.Add(new Setting { Key = Marker, Value = now.ToString("o") });
        await db.SaveChangesAsync();
        log.LogWarning("Sample site tanks loaded: {Tanks} tanks, {Receipts} receipts from approved trips, {Issues} daily issues", tanks, receipts, issues);
    }
}

/// <summary>
/// «عرض دورة التشغيل» (Seed__OpsScenario=true): a demo of the operations cycle for a large customer, in the first company. Never in production.
/// Creates the site «موقع مشروع الجبيل — العرض» with two tanks (the generators' tank low), a 20,000 L «نقل وتوريد» order on two trips:
/// trip 1 documented by the fill report with its photos, receipt 9,990 L, approved → added to the main tank → invoice draft with an approved
/// 150 waiting charge; trip 2 assigned to the low tank but delayed (its expected arrival passed hours ago and it is still waiting to load),
/// so the low tank is projected to fall below its safety level before trip 2 can arrive. Each tank gets a 14-day usage profile (opening count,
/// daily issues, earlier receipts, a periodic count). Three demo trucks («ع ر ض 1103/1104/1105», the last out of service) and GPS points make
/// the disruption center show eligible alternatives and an excluded one. Idempotent: skipped when the site exists (the trucks are added once).
/// </summary>
public static class OpsScenario
{
    public const string SiteName = "موقع مشروع الجبيل — العرض";

    /// <summary>Refused when App__Environment is production; with no App__Environment only a Development host may load it.</summary>
    public static bool Allowed(IConfiguration cfg, IHostEnvironment env)
    {
        var appEnv = cfg["App:Environment"];
        if (string.Equals(appEnv, "production", StringComparison.OrdinalIgnoreCase)) return false;
        return !string.IsNullOrWhiteSpace(appEnv) || env.IsDevelopment();
    }

    public static async Task RunAsync(FuelUpDb db, TenantContext tenant, IConfiguration cfg, IHostEnvironment env, ILogger log)
    {
        if (!Allowed(cfg, env)) { log.LogError("Seed__OpsScenario is ignored: the demo scenario is never loaded in production (App__Environment)."); return; }
        var company = await db.Companies.IgnoreQueryFilters().OrderBy(c => c.CreatedAt).FirstOrDefaultAsync();
        if (company is null) { log.LogWarning("Ops scenario skipped: no company yet"); return; }
        tenant.Set(company.Id);
        try
        {
            var existing = await db.Customers.FirstOrDefaultAsync(c => c.Site == SiteName);
            if (existing is not null)
            {
                var no = await db.Orders.Where(o => o.CustomerId == existing.Id).OrderBy(o => o.CreatedAt).Select(o => o.No).FirstOrDefaultAsync();
                var added = await EnsureFleetAsync(db, cfg, existing, DateTimeOffset.UtcNow, gps: false);
                log.LogWarning("Ops scenario already present in company {Company}: site «{Site}», order {Order}. {Changed}", company.Name, SiteName, no,
                    added ? "Added the disruption-center trucks (part 2)." : "Nothing changed.");
                return;
            }
            await CreateAsync(db, company, cfg, log);
        }
        finally { tenant.Clear(); }
    }

    private static async Task CreateAsync(FuelUpDb db, Company company, IConfiguration cfg, ILogger log)
    {
        var admin = await db.Users.Where(u => u.Role == Role.Admin).OrderBy(u => u.CreatedAt).FirstAsync();
        var boss = new Actor(admin.Id, null, Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit), company.Id, Role.Admin);
        var audit = new AuditWriter(db); var meters = new MeterLedger(db); var assign = new AssignmentService(db, audit);
        var trips = new TripService(db, meters, assign, audit);
        var orders = new OrderService(db, trips, audit, new ReadinessService(db, new DocumentService(db), audit));
        var ledger = new TankLedger(db, audit);
        var store = new FileStore(cfg);
        var now = DateTimeOffset.UtcNow;

        // ── master data of the demo (own trucks and drivers, so the scenario never collides with real work) ─────────────
        var station = await db.Stations.Where(s => s.Type == StationType.Aramco).OrderBy(s => s.Name).FirstOrDefaultAsync()
                      ?? db.Stations.Add(new Station { Name = "أرامكو رأس تنورة (العرض)", Type = StationType.Aramco, City = "رأس تنورة", Lat = 26.64, Lng = 50.16 }).Entity;
        var site = new Customer { Name = "شركة الجبيل للمقاولات (عرض)", Project = "مشروع الجبيل الصناعي", Site = SiteName, Recipient = "م. فيصل — مدير المشروع", RecipientPhone = "0500000000", Lat = 27.0112, Lng = 49.6583 };
        db.Customers.Add(site);
        (Vehicle V, Driver D) Truck(string plate, string serial, string name, decimal capacity)
        {
            var m = db.Meters.Local.FirstOrDefault(x => x.Serial == serial) ?? new Meter { Serial = serial, Kind = "عداد سري (العرض)" };
            var v = new Vehicle { Plate = plate, InternalNo = "OPS-" + serial[^1], Make = "مرسيدس-بنز", Model = "أكتروس (العرض)", Year = 2023, Capacity = capacity, Compartments = [new(1, capacity / 2), new(2, capacity / 2)], MeterId = m.Id };
            m.VehicleId = v.Id;
            var d = new Driver { Name = name, EmpNo = "OPS-" + serial[^1], Phone = "0500000001", Type = DriverType.Aramco };
            db.Meters.Add(m); db.Vehicles.Add(v); db.Drivers.Add(d);
            return (v, d);
        }
        var plate1 = await FreePlate(db, "ع ر ض 1101"); var plate2 = await FreePlate(db, "ع ر ض 1102");
        var (v1, d1) = Truck(plate1, await FreeSerial(db, "OPS-DEMO-M1"), "فيصل الحربي (العرض)", 32000);
        var (v2, d2) = Truck(plate2, await FreeSerial(db, "OPS-DEMO-M2"), "مازن العنزي (العرض)", 20000);
        await db.SaveChangesAsync();
        await assign.AssignVehicleAsync(boss, v1.Id, d1.Id, "عرض دورة التشغيل");
        await assign.AssignVehicleAsync(boss, v2.Id, d2.Id, "عرض دورة التشغيل");
        await meters.SetBaselineAsync(boss, v1.MeterId!.Value, 120000);
        await meters.SetBaselineAsync(boss, v2.MeterId!.Value, 80000);
        await db.SaveChangesAsync();

        // ── the site's two tanks: the main tank, and the generators' tank already low ────────────────────────────────
        var main = new SiteTank { CustomerId = site.Id, Name = "الخزان الرئيسي", Product = "ديزل", Capacity = 30000, SafetyLevel = 4000, DailyUsage = 5000, SensorId = "LVL-JB-01", CreatedBy = admin.Id, CreatedAt = now.AddDays(-15) };
        var gen = new SiteTank { CustomerId = site.Id, Name = "خزان المولدات", Product = "ديزل", Capacity = 12000, SafetyLevel = 2500, DailyUsage = 4800, SensorId = "LVL-JB-02", CreatedBy = admin.Id, CreatedAt = now.AddDays(-15) };
        db.SiteTanks.AddRange(main, gen);
        await db.SaveChangesAsync();
        // «ملف الاستهلاك اليومي»: two weeks of daily issues (and the deliveries received before the site was run on the platform), so the actual
        // 14-day average is meaningful: the generators burn ~5,040 L/day (planned 4,800), the main tank ~5,100 L/day (planned 5,000).
        await UsageHistory(ledger, boss, main.Id, now, opening: 23000, refillBelow: 12000, refillTo: 26000, total: 5100m * 14 - 5100 - 2600, target: 12050,
            profile: [1.02, 0.98, 1.05, 0.80, 1.04, 1.07, 1.03, 0.99, 1.01, 1.06, 0.97, 0.98], "الكسارات والمعدات الثقيلة");
        await UsageHistory(ledger, boss, gen.Id, now, opening: 10000, refillBelow: 6500, refillTo: 11500, total: 5040m * 14 - 4700 - 900, target: 9040,
            profile: [1.03, 0.99, 1.06, 0.78, 1.02, 1.08, 1.04, 0.98, 1.00, 1.07, 0.96, 0.99], "مولدات الموقع");
        await db.SaveChangesAsync();
        await ledger.PostAsync(boss, main.Id, TankMovementKind.Count, 12000, now.AddDays(-2).AddHours(-6), reference: "جرد دوري", note: "قياس بالعصا قبل بدء التشغيل على المنصة");
        await ledger.PostAsync(boss, gen.Id, TankMovementKind.Count, 9000, now.AddDays(-2).AddHours(-6), reference: "جرد دوري", note: "قياس بالعصا قبل بدء التشغيل على المنصة");
        await ledger.PostAsync(boss, main.Id, TankMovementKind.Issue, 5100, now.AddDays(-1).AddHours(-4), reference: "صرف يومي", note: "الكسارات والمعدات الثقيلة");
        await ledger.PostAsync(boss, gen.Id, TankMovementKind.Issue, 4700, now.AddDays(-1).AddHours(-4), reference: "صرف يومي", note: "مولدات الموقع");
        await ledger.PostAsync(boss, main.Id, TankMovementKind.Issue, 2600, now.AddHours(-11), reference: "صرف صباحي", note: "الكسارات والمعدات الثقيلة");
        await ledger.PostAsync(boss, gen.Id, TankMovementKind.Issue, 900, now.AddHours(-6), reference: "صرف صباحي", note: "مولدات الموقع");
        await db.SaveChangesAsync();

        // ── the order: 20,000 L «نقل وتوريد», urgent, due tonight ─────────────────────────────────────────────────────
        var order = await orders.CreateAsync(boss, new CreateOrderInput(site.Id, OrderType.TransportAndSupply, "ديزل", 20000, OrderPriority.Urgent, now.AddHours(-14), now.AddHours(8),
            "PO-JB-DEMO-001", "عرض دورة التشغيل: رحلتان، الثانية متأخرة وخزان المولدات منخفض.", 0.12m, 1.66m));
        order.TankId = main.Id;
        // «مستندات الطلب»: the customer's purchase order is attached (the PO policy blocks dispatch of new orders without it)
        await Paper(db, store, OrderDocs.OwnerType, order.Id, OrderDocPolicy.PurchaseOrder, "أمر الشراء PO-JB-DEMO-001", 20000, now.AddHours(-14), admin.Id, null, null);
        audit.Write(boss, "order", order.Id, "إرفاق مستند", "«أمر الشراء من العميل» · أمر الشراء PO-JB-DEMO-001");
        await db.SaveChangesAsync();

        // trip 1: documented in «تقرير التعبئة» (four tank photos, meter photos, loading document), receipt 9,990 L
        var t1 = await trips.CreateAsync(boss, new CreateTrip(site.Id, d1.Id, v1.Id, station.Id, "AR-JB-55120", "ديزل", 10000, now.AddHours(-7), 0.12m), order.Id);
        t1.TankId = main.Id;
        await db.SaveChangesAsync();
        var report = "FR-" + t1.No[3..];
        var drv1 = boss with { DriverId = d1.Id };
        var loadAt = now.AddHours(-10);
        await trips.LoadAsync(drv1, t1.Id, new LoadInput(v1.Id, 10000, "ARM-JB-55120", 214800, null, 120000, 130000, "S7781-2290", station.Name, station.Lat, station.Lng, loadAt), at: loadAt, fromReport: report);
        await trips.DepartAsync(drv1, t1.Id, at: loadAt.AddMinutes(20), fromReport: report);
        await trips.ArriveAsync(drv1, t1.Id, new ArriveInput("", site.Lat, site.Lng), at: now.AddHours(-7), fromReport: report);
        await trips.UnloadAsync(drv1, t1.Id, new UnloadInput(true, null), at: now.AddHours(-6.8), fromReport: report);
        await trips.DeliverAsync(drv1, t1.Id, new DeliverInput(130000, 139995, null, 9990, 0, 0, "RC-JB-7781", false, now.AddHours(-6.2)), at: now.AddHours(-6.2), fromReport: report);
        await SampleData.Backdate(db, t1.Id, loadAt.AddMinutes(-35), 3);
        var tl = await db.TripLoadings.FirstAsync(l => l.TripId == t1.Id); tl.At = loadAt;
        var td = await db.TripDeliveries.Where(d => d.TripId == t1.Id).ToListAsync();
        foreach (var d in td) { d.ArrivedAt = now.AddHours(-7); d.UnloadStartAt = now.AddHours(-6.8); d.SubmittedAt = now.AddHours(-6.2); }
        await db.SaveChangesAsync();
        await SampleFillReports.AddReport(db, store, new Random(55120), t1.Id, admin.Id, admin.Id, FillReportStatus.Submitted, false, 4);
        var rep = await db.FillReports.FirstAsync(r => r.TripId == t1.Id);
        rep.LoadingDocNo = "ARM-JB-55120";
        await Paper(db, store, "fillreport", rep.Id, LoadingDocRules.LoadingDoc, "سند التحميل", 10000, loadAt.AddMinutes(3), admin.Id, station.Lat, station.Lng);
        await Paper(db, store, "trip", t1.Id, "receipt", "سند الاستلام", 9990, now.AddHours(-6.25), admin.Id, site.Lat, site.Lng);
        await db.SaveChangesAsync();
        await trips.ApproveAsync(boss, t1.Id, "مطابق: سند الاستلام 9,990 لتر، الفرق 10 لتر ضمن المسموح");   // approves the report too → receipt into the main tank
        var receipt = await db.TankMovements.FirstOrDefaultAsync(m => m.TripId == t1.Id && m.Kind == TankMovementKind.Receipt);

        // approved waiting charge, then the invoice draft
        var charge = new TripCharge { TripId = t1.Id, OrderId = order.Id, Kind = "Waiting", Amount = 150, Note = "انتظار ساعتين عند بوابة الموقع بانتظار تصريح الدخول", CreatedBy = admin.Id, CreatedAt = now.AddHours(-6),
            Status = ApprovalState.Approved, DecidedBy = admin.Id, DecidedAt = now.AddHours(-5), DecisionNote = "مثبت في سجل البوابة" };
        db.TripCharges.Add(charge);
        audit.Write(boss, "order", order.Id, "إضافة رسوم على الرحلة", $"{t1.No} · رسوم انتظار 150.00 — {charge.Note}");
        audit.Write(boss, "order", order.Id, "اعتماد رسوم الرحلة", $"{t1.No} · رسوم انتظار 150.00 — {charge.DecisionNote}");
        await db.SaveChangesAsync();
        var invoice = await new InvoiceService(db, audit).DraftAsync(boss, order.Id);

        // trip 2: dispatched to the generators' tank, expected 2 hours ago, still waiting to load
        var t2 = await trips.CreateAsync(boss, new CreateTrip(site.Id, d2.Id, v2.Id, station.Id, "AR-JB-55121", "ديزل", 10000, now.AddHours(-2), 0.12m), order.Id);
        t2.TankId = gen.Id; t2.CreatedAt = now.AddHours(-9);
        await db.SaveChangesAsync();

        // «مركز معالجة التعثر»: trip 2's truck is still in Al-Ahsa (GPS), ready trucks near the filling station, one truck out of service
        await EnsureFleetAsync(db, cfg, site, now, gps: true, v1.Id, v2.Id);

        if (gen.SensorId != null) { gen.SensorReading = gen.Balance - 40; gen.SensorAt = now.AddMinutes(-20); }
        main.SensorReading = main.Balance - 60; main.SensorAt = now.AddMinutes(-15);
        await db.SaveChangesAsync();
        var hoursToSafety = gen.DailyUsage > 0 ? (gen.Balance - gen.SafetyLevel) / gen.DailyUsage * 24 : 0;   // at the planned rate; the projection uses the higher actual rate
        log.LogWarning("Ops scenario loaded into {Company}: site «{Site}», order {Order} (20,000 L نقل وتوريد); trip {T1} delivered via fill report {Report}, receipt 9,990 → «{Main}» movement #{Seq} (balance {Bal}); "
            + "invoice draft {Inv} total {Total} {Cur} incl. 150 waiting charge; trip {T2} delayed (ETA {Eta:HH:mm} UTC passed, waiting to load) for «{Gen}» balance {GenBal} / safety {Safety} → below safety in ~{Hours:0.0} h",
            company.Name, SiteName, order.No, t1.No, rep.No, main.Name, receipt?.Seq, main.Balance, invoice.No, invoice.Total, invoice.Currency, t2.No, t2.Eta, gen.Name, gen.Balance, gen.SafetyLevel, hoursToSafety);
    }

    /// <summary>
    /// Daily issues over the 14 days before the opening count (the profile scales <paramref name="total"/>), with the deliveries received before
    /// the platform (receipts without a trip, ref «RC-HIST») whenever the tank ran under <paramref name="refillBelow"/>, ending at <paramref name="target"/>.
    /// </summary>
    private static async Task UsageHistory(TankLedger ledger, Actor boss, Guid tankId, DateTimeOffset now, decimal opening, decimal refillBelow, decimal refillTo,
        decimal total, decimal target, double[] profile, string use)
    {
        var start = now.AddDays(-14).AddHours(-1);
        var balance = (await ledger.PostAsync(boss, tankId, TankMovementKind.Count, opening, start, reference: "جرد افتتاحي", note: "قياس بالعصا عند استلام الموقع")).BalanceAfter;
        var sum = profile.Sum();
        decimal issued = 0; var n = 0;
        for (var k = 0; k < profile.Length; k++)
        {
            var day = now.AddDays(-14 + k);
            var qty = k == profile.Length - 1 ? total - issued : Math.Round(total * (decimal)(profile[k] / sum) / 10) * 10;
            if (balance - qty < 300 || balance < refillBelow)
            {
                var add = Math.Floor((refillTo - balance) / 100) * 100;
                balance = (await ledger.PostAsync(boss, tankId, TankMovementKind.Receipt, add, day.AddHours(6), reference: $"RC-HIST-{++n:00}", note: "شحنة استُلمت قبل تشغيل الموقع على المنصة")).BalanceAfter;
            }
            balance = (await ledger.PostAsync(boss, tankId, TankMovementKind.Issue, qty, day.AddHours(12), reference: $"صرف يومي {k + 1}", note: use)).BalanceAfter;
            issued += qty;
        }
        if (balance < target)
            await ledger.PostAsync(boss, tankId, TankMovementKind.Receipt, target - balance, now.AddDays(-2).AddHours(-10), reference: $"RC-HIST-{++n:00}", note: "شحنة استُلمت قبل تشغيل الموقع على المنصة");
    }

    /// <summary>
    /// The trucks the disruption center offers for trip 2 (idempotent: skipped when «OPS-3» exists): two ready trucks with their drivers near the
    /// filling station (Ras Tanura, Dammam yard) and one «خارج الخدمة». With <paramref name="gps"/>, last positions: trip 2's truck still in Al-Ahsa,
    /// trip 1's truck at the site, the ready trucks at Ras Tanura and Dammam.
    /// </summary>
    private static async Task<bool> EnsureFleetAsync(FuelUpDb db, IConfiguration cfg, Customer site, DateTimeOffset now, bool gps, Guid? v1 = null, Guid? v2 = null)
    {
        if (await db.Vehicles.AnyAsync(v => v.InternalNo == "OPS-3")) return false;
        var admin = await db.Users.Where(u => u.Role == Role.Admin).OrderBy(u => u.CreatedAt).FirstAsync();
        var boss = new Actor(admin.Id, null, Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit), admin.CompanyId, Role.Admin);
        var audit = new AuditWriter(db); var meters = new MeterLedger(db); var assign = new AssignmentService(db, audit);
        async Task<Vehicle> Add(string plate, string serial, string no, string driver, decimal capacity, decimal baseline)
        {
            var m = new Meter { Serial = await FreeSerial(db, serial), Kind = "عداد سري (العرض)" };
            var v = new Vehicle { Plate = await FreePlate(db, plate), InternalNo = no, Make = "مرسيدس-بنز", Model = "أكتروس (العرض)", Year = 2024, Capacity = capacity, Compartments = [new(1, capacity / 2), new(2, capacity / 2)], MeterId = m.Id };
            m.VehicleId = v.Id;
            var d = new Driver { Name = driver, EmpNo = no, Phone = "0500000002", Type = DriverType.Aramco };
            db.Meters.Add(m); db.Vehicles.Add(v); db.Drivers.Add(d);
            await db.SaveChangesAsync();
            await assign.AssignVehicleAsync(boss, v.Id, d.Id, "عرض مركز معالجة التعثر");
            await meters.SetBaselineAsync(boss, m.Id, baseline);
            await db.SaveChangesAsync();
            return v;
        }
        var v3 = await Add("ع ر ض 1103", "OPS-DEMO-M3", "OPS-3", "سلمان القحطاني (العرض)", 20000, 60000);
        var v4 = await Add("ع ر ض 1104", "OPS-DEMO-M4", "OPS-4", "عبدالله الشهري (العرض)", 32000, 90000);
        var v5 = await Add("ع ر ض 1105", "OPS-DEMO-M5", "OPS-5", "خالد السبيعي (العرض)", 32000, 150000);
        (v5.Status, v5.StatusReason, v5.StatusSince) = (VehicleStatus.OutOfService, "عطل في ناقل الحركة — بانتظار قطعة", now.AddDays(-1));
        audit.Write(boss, "vehicle", v5.Id, "تغيير حالة المركبة", v5.StatusReason, VehicleStatus.Active.ToString(), VehicleStatus.OutOfService.ToString());
        if (gps)
        {
            void At(Guid? v, double lat, double lng, int minutesAgo, string address)
            {
                if (v is { } id) db.GpsPoints.Add(new GpsPoint { VehicleId = id, At = now.AddMinutes(-minutesAgo), Lat = lat, Lng = lng, Speed = 0, Address = address });
            }
            At(v2, 25.3833, 49.5866, 20, "الهفوف — الأحساء");
            At(v1, site.Lat ?? 27.0112, site.Lng ?? 49.6583, 35, "موقع مشروع الجبيل");
            At(v3.Id, 26.6440, 50.1580, 10, "أرامكو رأس تنورة");
            At(v4.Id, 26.4200, 50.0800, 15, "حوش ميسان — الدمام");
        }
        await db.SaveChangesAsync();
        return true;
    }

    internal static async Task<string> FreePlate(FuelUpDb db, string plate)
    {
        var p = plate; var n = 1;
        while (await db.Vehicles.AnyAsync(v => v.Plate == p)) p = $"{plate}-{++n}";
        return p;
    }

    internal static async Task<string> FreeSerial(FuelUpDb db, string serial)
    {
        var s = serial; var n = 1;
        while (await db.Meters.AnyAsync(m => m.Serial == s)) s = $"{serial}-{++n}";
        return s;
    }

    /// <summary>A photo of a paper voucher (loading document or receipt) showing its quantity, as evidence attached like the driver app does.</summary>
    internal static async Task Paper(FuelUpDb db, FileStore store, string ownerType, Guid ownerId, string kind, string label, decimal qty, DateTimeOffset at, Guid by, double? lat, double? lng)
    {
        var bytes = MeterPicture.Png(qty, paper: true);
        var (path, sha) = await store.SaveAsync(bytes, ".png", CancellationToken.None);
        db.Attachments.Add(new Attachment
        {
            OwnerType = ownerType, OwnerId = ownerId, Kind = kind, FileName = label, ContentType = "image/png", Size = bytes.Length, Sha256 = sha, StoragePath = path,
            CapturedAt = at, UploadedAt = at.AddSeconds(30), ByUserId = by, ClientId = Guid.NewGuid(), Lat = lat, Lng = lng,
        });
    }
}
