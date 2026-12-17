using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// Trial accounts and the three example cases of «لوحة عملي», for trial environments only (App__Environment set and not
/// «production»; refused with a log line otherwise). Loaded into the first company, idempotent (safe at every start).
///
/// Accounts (each created when both its username and password are set; passwords are set at creation, again with Demo__ResetPasswords=true):
///   Demo__AdminUsername / Demo__AdminPassword               company administrator (Admin preset)
///   Demo__OpsUsername / Demo__OpsPassword                   operations supervisor (also made by DemoKit when the driver kit is on)
///   Demo__StorekeeperUsername / Demo__StorekeeperPassword   storekeeper (Storekeeper preset)
///   the receiving employee is the demo driver of DemoKit (Demo__DriverUsername / Demo__DriverPassword).
///
/// Seed__WorkBoardScenario=true keeps exactly one open case of each:
///   (1) a «نقل فقط» order without «أمر الشراء من العميل» → dispatch refused «ناقص مستند»;
///   (2) the truck «ع م ل 2027» not ready for dispatch: its insurance (mandatory) expired yesterday, with the policy number;
///   (3) a tyre handed over by the storekeeper to the demo driver, waiting for his acceptance.
/// A case that was completed in a trial (document attached, hand-over accepted) is created again at the next start, so the trial
/// can be repeated; the expired insurance is left renewed once renewed (renewals are permanent history).
/// </summary>
public static class WorkBoardDemo
{
    public const string ScenarioNote = "سيناريو لوحة العمل";
    public const string Plate = "ع م ل 2027", InsuranceNo = "INS-WB-2027", Warehouse = "مستودع العرض (لوحة العمل)", TyreCode = "WB-TYRE-315";

    public static bool Allowed(string? environment) => !string.IsNullOrWhiteSpace(environment) && !environment.Equals("production", StringComparison.OrdinalIgnoreCase);

    private static async Task<User?> AccountAsync(FuelUpDb db, IConfiguration cfg, string key, string displayName, Role role, bool reset, ILogger log)
    {
        var username = cfg[$"Demo:{key}Username"]?.Trim().ToLowerInvariant();
        var password = cfg[$"Demo:{key}Password"];
        if (string.IsNullOrEmpty(username) || string.IsNullOrEmpty(password)) return username is null ? null : await db.Users.FirstOrDefaultAsync(u => u.Username == username);
        if (Passwords.Problem(password, username) is { } problem) { log.LogWarning("Work board demo: {User} skipped, password refused ({Problem})", username, problem); return null; }
        var u = await db.Users.IgnoreQueryFilters().FirstOrDefaultAsync(x => x.Username == username);
        if (u is null)
        {
            u = new User { Username = username, DisplayName = displayName, Role = role, PasswordHash = Passwords.Hash(password) };
            u.Permissions = Permissions.Presets[role].Select(kv => new UserPermission { UserId = u.Id, Section = kv.Key, Level = kv.Value }).ToList();
            db.Users.Add(u);
            await db.SaveChangesAsync();
            log.LogWarning("Work board demo: account {User} ({Role}) created", username, role);
        }
        else if (u.CompanyId != db.CurrentCompanyId) { log.LogWarning("Work board demo: {User} belongs to another company, skipped", username); return null; }
        else if (reset) { u.PasswordHash = Passwords.Hash(password); u.IsActive = true; await db.SaveChangesAsync(); }
        return u;
    }

    public static async Task RunAsync(FuelUpDb db, TenantContext tenant, IConfiguration cfg, ILogger log)
    {
        var wantsAccounts = new[] { "Admin", "Ops", "Storekeeper" }.Any(k => !string.IsNullOrEmpty(cfg[$"Demo:{k}Password"]));
        var scenario = cfg.GetValue<bool>("Seed:WorkBoardScenario");
        if (!wantsAccounts && !scenario) return;
        if (!Allowed(cfg["App:Environment"])) { log.LogError("Work board demo accounts / scenario refused: only in a trial environment (App__Environment other than production)."); return; }
        var company = await db.Companies.IgnoreQueryFilters().OrderBy(c => c.CreatedAt).FirstOrDefaultAsync();
        if (company is null) return;
        tenant.Set(company.Id);
        var reset = cfg.GetValue<bool>("Demo:ResetPasswords");
        var admin = await AccountAsync(db, cfg, "Admin", "مدير الشركة (تجريبي)", Role.Admin, reset, log);
        await AccountAsync(db, cfg, "Ops", "مسؤول التشغيل (تجريبي)", Role.OpsSupervisor, reset, log);
        var store = await AccountAsync(db, cfg, "Storekeeper", "أمين المستودع (تجريبي)", Role.Storekeeper, reset, log);
        if (scenario) await ScenarioAsync(db, admin, store, cfg, log);
        tenant.Clear();
    }

    private static async Task ScenarioAsync(FuelUpDb db, User? adminUser, User? store, IConfiguration cfg, ILogger log)
    {
        adminUser ??= await db.Users.Where(u => u.Role == Role.Admin && u.IsActive).OrderBy(u => u.CreatedAt).FirstAsync();
        var boss = new Actor(adminUser.Id, null, Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit), adminUser.CompanyId, Role.Admin);
        var audit = new AuditWriter(db);
        var now = DateTimeOffset.UtcNow;

        // (1) an order missing its purchase order
        var policy = await OrderDocs.PolicyAsync(db);
        var marked = await db.Orders.Where(o => o.Notes != null && o.Notes.StartsWith(ScenarioNote) && (o.Status == OrderStatus.New || o.Status == OrderStatus.Planned)).ToListAsync();
        CustomerOrder? missing = null;
        foreach (var o in marked) if ((await OrderDocs.MissingAsync(db, o)).Count > 0) { missing = o; break; }
        if (missing is null)
        {
            // not the ops-cycle demo site (Seed__OpsScenario): its order, tanks and disruption tell their own story
            var customer = await db.Customers.OrderBy(c => c.Site == OpsScenario.SiteName).ThenBy(c => c.Name).FirstOrDefaultAsync() ?? db.Customers.Add(new Customer { Name = "مقاولات الشرقية (تجريبي)", Project = "مشروع الطريق", Site = "الدمام — موقع 4" }).Entity;
            await db.SaveChangesAsync();
            var orders = new OrderService(db, new TripService(db, new MeterLedger(db), new AssignmentService(db, audit), audit), audit, new ReadinessService(db, new DocumentService(db), audit));
            var n = await db.Orders.CountAsync(o => o.Notes != null && o.Notes.StartsWith(ScenarioNote)) + 1;
            missing = await orders.CreateAsync(boss, new CreateOrderInput(customer.Id, OrderType.Transport, "ديزل", 12000, OrderPriority.Urgent, now.AddHours(4), now.AddDays(1),
                $"PO-WB-{n:0000}", $"{ScenarioNote}: طلب نقل بلا «أمر الشراء من العميل»", 0.12m, null));
            if (!policy.Applies(missing.CreatedAt)) log.LogWarning("Work board demo: the order-documents rule starts after {Order}; it will not be blocked", missing.No);
            log.LogWarning("Work board demo (1): order {Order} for {Customer} created without «أمر الشراء من العميل» → dispatch refused «ناقص مستند»", missing.No, customer.Name);
        }
        else log.LogWarning("Work board demo (1): order {Order} still waits for «أمر الشراء من العميل»", missing.No);

        // (2) a truck not ready: expired mandatory insurance with its number
        var truck = await db.Vehicles.FirstOrDefaultAsync(v => v.Plate == Plate);
        if (truck is null)
        {
            truck = new Vehicle { Plate = Plate, InternalNo = "WB-1", Make = "فولفو", Model = "FH 460 (تجريبي)", Year = 2020, Capacity = 30000 };
            db.Vehicles.Add(truck);
            await db.SaveChangesAsync();
        }
        var insurance = await db.DocumentTypes.FirstOrDefaultAsync(t => t.Code == "insurance" && t.IsActive && t.MandatoryForDispatch)
                        ?? await db.DocumentTypes.Where(t => t.AppliesTo == "vehicle" && t.IsActive && t.MandatoryForDispatch).OrderBy(t => t.SortOrder).FirstOrDefaultAsync();
        if (insurance is null) log.LogWarning("Work board demo (2): no mandatory vehicle document type is active; case skipped");
        else
        {
            var today = Ksa.Day(now);
            var doc = await db.Documents.FirstOrDefaultAsync(d => d.OwnerId == truck.Id && d.TypeId == insurance.Id);
            if (doc is null)
            {
                doc = new FleetDocument { TypeId = insurance.Id, OwnerKind = "vehicle", OwnerId = truck.Id, Number = InsuranceNo, Issuer = "شركة التأمين (تجريبي)", IssueDate = today.AddYears(-1), Expiry = today.AddDays(-1), CreatedBy = boss.UserId };
                var v = new FleetDocumentVersion { DocumentId = doc.Id, Version = 1, Kind = "تسجيل", Number = doc.Number, Issuer = doc.Issuer, IssueDate = doc.IssueDate, Expiry = doc.Expiry, Note = ScenarioNote, ByUserId = boss.UserId };
                doc.CurrentVersionId = v.Id;
                db.Documents.Add(doc); db.DocumentVersions.Add(v);
                audit.Write(boss, "document", doc.Id, "تسجيل وثيقة", $"«{insurance.Name}» — المركبة {truck.Plate} ({ScenarioNote})");
                await db.SaveChangesAsync();
                log.LogWarning("Work board demo (2): truck {Plate} not ready, «{Type}» {No} expired {Expiry}", truck.Plate, insurance.Name, InsuranceNo, doc.Expiry);
            }
            else log.LogWarning("Work board demo (2): truck {Plate} «{Type}» {No} expires {Expiry}{State}", truck.Plate, insurance.Name, doc.Number, doc.Expiry, doc.Expiry < today ? " (expired: not ready)" : " (renewed: ready)");
            foreach (var other in await db.DocumentTypes.Where(t => t.AppliesTo == "vehicle" && t.IsActive && t.MandatoryForDispatch && t.Id != insurance.Id).ToListAsync())
                if (!await db.Documents.AnyAsync(d => d.OwnerId == truck.Id && d.TypeId == other.Id))
                {
                    var d2 = new FleetDocument { TypeId = other.Id, OwnerKind = "vehicle", OwnerId = truck.Id, Number = $"WB-{other.Code}".ToUpperInvariant(), IssueDate = today.AddMonths(-2), Expiry = today.AddYears(1), CreatedBy = boss.UserId };
                    var v2 = new FleetDocumentVersion { DocumentId = d2.Id, Version = 1, Kind = "تسجيل", Number = d2.Number, IssueDate = d2.IssueDate, Expiry = d2.Expiry, Note = ScenarioNote, ByUserId = boss.UserId };
                    d2.CurrentVersionId = v2.Id; db.Documents.Add(d2); db.DocumentVersions.Add(v2);
                    await db.SaveChangesAsync();
                }
        }

        // (3) a custody hand-over waiting for the demo driver's acceptance
        var driverUser = await db.Users.FirstOrDefaultAsync(u => u.Username == DemoKit.DriverUser(cfg) && u.DriverId != null);
        if (driverUser is null) { log.LogWarning("Work board demo (3): no demo driver account (Demo__DriverPassword): hand-over case skipped"); return; }
        var driver = await db.Drivers.FirstAsync(d => d.Id == driverUser.DriverId);
        var giver = store ?? adminUser;
        var wh = await db.Warehouses.FirstOrDefaultAsync(w => w.Name == Warehouse) ?? db.Warehouses.Add(new Warehouse { Name = Warehouse, Location = "الدمام", Keeper = giver.DisplayName }).Entity;
        var cat = await db.PartCatalog.FirstOrDefaultAsync(c => c.Code == TyreCode)
                  ?? db.PartCatalog.Add(new PartCatalog { Code = TyreCode, Name = "إطار 315/80R22.5 (تجريبي)", Tracking = PartTracking.Individual, Category = "إطار", Brand = "ميشلان", Unit = "حبة" }).Entity;
        await db.SaveChangesAsync();
        var open = await db.CustodyTransfers.Where(t => t.Status == "Pending" && t.ToKind == "driver" && t.ToId == driver.Id && t.CatalogId == cat.Id).Select(t => t.No).FirstOrDefaultAsync();
        if (open != null) { log.LogWarning("Work board demo (3): hand-over {No} still waits for {Driver}", open, driver.Name); return; }
        var svc = new CustodyService(db);
        await using var tx = await db.Database.BeginTransactionAsync();
        var part = new Part { CatalogId = cat.Id, InternalNo = await svc.NextNoAsync("PART", "P-", 6), Serial = $"WB{now:yyMMddHHmm}", SerialKey = $"ميشلان|WB{now:yyMMddHHmm}", Brand = "ميشلان", Status = PartStatus.Stock, WarehouseId = wh.Id, Condition = "جديد", Cost = 1450 };
        db.Parts.Add(part);
        db.PartMovements.Add(new PartMovement { Type = "receive", PartId = part.Id, CatalogId = cat.Id, Qty = 1, StatusAfter = "Stock", ToWarehouseId = wh.Id, Note = ScenarioNote, At = now, ByUserId = giver.Id });
        var tr = new CustodyTransfer
        {
            No = await svc.NextNoAsync("TR", "TR-", 5), Kind = "issue", PartId = part.Id, CatalogId = cat.Id, Qty = 1, FromKind = "warehouse", FromId = wh.Id, FromName = wh.Name,
            ToKind = "driver", ToId = driver.Id, ToName = driver.Name, Reason = "عهدة إطار احتياطي للشاحنة", Condition = "جديد", HandoverBy = giver.DisplayName,
            HandoverNote = ScenarioNote, RequestedAt = now, RequestedBy = giver.Id,
        };
        db.CustodyTransfers.Add(tr);
        db.PartMovements.Add(new PartMovement { Type = "handover", PartId = part.Id, CatalogId = cat.Id, Qty = 1, StatusBefore = "Stock", StatusAfter = "Stock", TransferId = tr.Id, FromWarehouseId = wh.Id, HolderKind = "driver", HolderId = driver.Id, HolderRef = driver.Name, Reason = tr.Reason, At = now, ByUserId = giver.Id });
        db.Audit.Add(new AuditEntry { At = now, UserId = giver.Id, Entity = "part", EntityId = part.Id, Action = "صرف قطعة (تسليم)", Detail = $"{part.InternalNo} → {driver.Name} · {tr.No}" });
        audit.Notify(driver.Id, $"لديك قطعة للاستلام كعهدة: {cat.Name} {part.InternalNo} ({tr.No}). أكّد الاستلام.", tr.No);
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        log.LogWarning("Work board demo (3): {Part} handed over by {Giver} to {Driver} ({No}), waiting for acceptance", part.InternalNo, giver.Username, driver.Name, tr.No);
    }
}
