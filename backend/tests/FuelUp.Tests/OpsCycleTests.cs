using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace FuelUp.Tests;

/// <summary>«دورة التشغيل الموحّدة»: tank balance arithmetic, invoice arithmetic, the shipment stage chain, company settings validation,
/// and the automatic tank receipt on approval (EF in-memory provider).</summary>
public class OpsCycleTests
{
    // ── tank balance ───────────────────────────────────────────────────────────────────────────────────────────────────
    [Fact]
    public void Tank_movements_sign_and_balance()
    {
        Assert.Equal((10000m, 15000m), TankMath.Apply(5000, TankMovementKind.Receipt, 10000));
        Assert.Equal((800m, 5800m), TankMath.Apply(5000, TankMovementKind.TransferIn, 800));
        Assert.Equal((-1200m, 3800m), TankMath.Apply(5000, TankMovementKind.Issue, 1200));
        Assert.Equal((-5000m, 0m), TankMath.Apply(5000, TankMovementKind.TransferOut, 5000));      // down to exactly zero is allowed
        Assert.Equal((-50m, 2950m), TankMath.Apply(3000, TankMovementKind.Count, 2950));           // count: actual − book
        Assert.Equal((120m, 3120m), TankMath.Apply(3000, TankMovementKind.Count, 3120));
        Assert.Equal((0m, 3000m), TankMath.Apply(3000, TankMovementKind.Count, 3000));
    }

    [Fact]
    public void Tank_balance_never_goes_below_zero_and_quantities_are_positive()
    {
        Assert.Throws<DomainException>(() => TankMath.Apply(1000, TankMovementKind.Issue, 1000.01m));
        Assert.Throws<DomainException>(() => TankMath.Apply(0, TankMovementKind.TransferOut, 1));
        Assert.Throws<DomainException>(() => TankMath.Apply(1000, TankMovementKind.Receipt, 0));
        Assert.Throws<DomainException>(() => TankMath.Apply(1000, TankMovementKind.Issue, -5));
        Assert.Throws<DomainException>(() => TankMath.Apply(1000, TankMovementKind.Count, -1));
    }

    [Fact]
    public void Tank_ledger_replays_to_the_book_balance()
    {
        var b = 0m; var rows = new List<(TankMovementKind, decimal, decimal?)>();
        foreach (var (k, q) in new[] { (TankMovementKind.Count, 5000m), (TankMovementKind.Issue, 1200m), (TankMovementKind.TransferOut, 800m), (TankMovementKind.Count, 2950m), (TankMovementKind.Receipt, 9900m), (TankMovementKind.Issue, 100m) })
        {
            var (signed, after) = TankMath.Apply(b, k, q);
            rows.Add((k, signed, k == TankMovementKind.Count ? q : null));
            b = after;
        }
        Assert.Equal(12750m, b);
        Assert.Equal(b, TankMath.Replay(rows));
    }

    [Fact]
    public void Days_of_cover_above_the_safety_level()
    {
        Assert.Equal(2.5m, TankMath.DaysOfCover(14000, 4000, 4000));
        Assert.Equal(0m, TankMath.DaysOfCover(3000, 4000, 4000));      // below safety: none left
        Assert.Null(TankMath.DaysOfCover(3000, 0, 0));                  // no planned usage
    }

    // ── invoices ──────────────────────────────────────────────────────────────────────────────────────────────────────
    [Fact]
    public void Invoice_unit_price_depends_on_the_order_type()
    {
        Assert.Equal(1.82m, InvoiceMath.UnitPrice(OrderType.TransportAndSupply, 0.12m, 1.70m));
        Assert.Equal(0.12m, InvoiceMath.UnitPrice(OrderType.Transport, 0.12m, 1.70m));
        Assert.Equal(0m, InvoiceMath.UnitPrice(OrderType.Transport, null, null));
    }

    [Fact]
    public void Invoice_lines_and_totals_with_vat_and_charges()
    {
        var lines = new[] { InvoiceMath.LineAmount(9900, 1.82m), InvoiceMath.LineAmount(9990, 1.82m), 150m };
        Assert.Equal(18018m, lines[0]);
        Assert.Equal(18181.80m, lines[1]);
        var (sub, vat, total) = InvoiceMath.Totals(lines, 0.15m);
        Assert.Equal(36349.80m, sub);
        Assert.Equal(5452.47m, vat);
        Assert.Equal(41802.27m, total);
        Assert.Equal(sub + vat, total);
    }

    [Fact]
    public void Invoice_amounts_round_half_away_from_zero_to_two_decimals()
    {
        Assert.Equal(0.13m, InvoiceMath.Round(0.125m));
        Assert.Equal(-0.13m, InvoiceMath.Round(-0.125m));
        Assert.Equal(1198.80m, InvoiceMath.LineAmount(9990, 0.12m));
        Assert.Equal(0.01m, InvoiceMath.LineAmount(1, 0.005m));
        var (sub, vat, total) = InvoiceMath.Totals([10.005m, 0m], 0.15m);   // subtotal rounded before VAT
        Assert.Equal((10.01m, 1.50m, 11.51m), (sub, vat, total));
        Assert.Equal((0m, 0m, 0m), InvoiceMath.Totals([], 0.15m));
        Assert.Equal((100m, 0m, 100m), InvoiceMath.Totals([100m], 0m));
    }

    // ── shipment chain ────────────────────────────────────────────────────────────────────────────────────────────────
    [Fact]
    public void Chain_differences_and_the_first_stage_where_they_appear()
    {
        decimal?[] q = [10000, 10000, 10000, 9900, 9900, null];
        var d = ShipmentChain.Diffs(q, 30);
        Assert.Equal([null, 0m, 0m, -100m, 0m, null], d.Select(x => x.Diff));
        Assert.False(d[3].Within);
        Assert.Equal(3, ShipmentChain.FirstDiff(d));
        Assert.Equal("receipt", ShipmentChain.Stages[3].Key);
    }

    [Fact]
    public void Chain_skips_missing_stages_and_reports_differences_within_tolerance()
    {
        decimal?[] q = [10000, 10000, null, 9990, null, null];   // no meter reading: receipt compared with the loaded quantity
        var d = ShipmentChain.Diffs(q, 30);
        Assert.Null(d[2].Diff);
        Assert.Equal(-10m, d[3].Diff);
        Assert.True(d[3].Within);
        Assert.Equal(3, ShipmentChain.FirstDiff(d));
        Assert.Null(ShipmentChain.FirstDiff(ShipmentChain.Diffs([10000, 10000, 10000, 10000, 10000, 10000], 30)));
        Assert.Equal(6, ShipmentChain.Stages.Length);
    }

    // ── company settings ──────────────────────────────────────────────────────────────────────────────────────────────
    [Fact]
    public void Company_settings_validation()
    {
        CompanySettingsRules.Validate("Asia/Riyadh", "SAR", "ar-SA", "L", 0.15m);
        CompanySettingsRules.Validate("Asia/Dubai", "AED", "en", "gal", 0m);
        Assert.Throws<DomainException>(() => CompanySettingsRules.Validate("Mars/Olympus", "SAR", "ar-SA", "L", 0.15m));
        Assert.Throws<DomainException>(() => CompanySettingsRules.Validate("Asia/Riyadh", "sar", "ar-SA", "L", 0.15m));
        Assert.Throws<DomainException>(() => CompanySettingsRules.Validate("Asia/Riyadh", "SAR", "arabic", "L", 0.15m));
        Assert.Throws<DomainException>(() => CompanySettingsRules.Validate("Asia/Riyadh", "SAR", "ar-SA", "barrel", 0.15m));
        Assert.Throws<DomainException>(() => CompanySettingsRules.Validate("Asia/Riyadh", "SAR", "ar-SA", "L", 1.5m));
        Assert.Throws<DomainException>(() => CompanySettingsRules.Validate("Asia/Riyadh", "SAR", "ar-SA", "L", -0.01m));
    }

    // ── automatic tank receipt on approval ────────────────────────────────────────────────────────────────────────────
    private static readonly Dictionary<Section, PermissionLevel> All = Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit);

    private sealed record World(FuelUpDb Db, TripService Svc, Actor Boss, Actor Driver, Trip Trip, Vehicle Vehicle, Customer Customer);

    private static async Task<World> SetupAsync()
    {
        var tenant = new TenantContext(); tenant.Set(Guid.NewGuid());
        var db = new FuelUpDb(new DbContextOptionsBuilder<FuelUpDb>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options, tenant);
        var audit = new AuditWriter(db);
        var svc = new TripService(db, new MeterLedger(db), new AssignmentService(db, audit), audit);
        var customer = new Customer { Name = "عميل", Site = "موقع العميل" };
        var station = new Station { Name = "أرامكو", Type = StationType.Aramco };
        var driver = new Driver { Name = "سائق" };
        var m = new Meter { Serial = "M-1" };
        var vehicle = new Vehicle { Plate = "أ ب ج 1", MeterId = m.Id };
        db.AddRange(customer, station, driver, m, vehicle);
        db.VehicleAssignments.Add(new VehicleAssignment { VehicleId = vehicle.Id, DriverId = driver.Id, From = DateTimeOffset.UtcNow.AddDays(-1) });
        await db.SaveChangesAsync();
        var boss = new Actor(Guid.NewGuid(), null, All);
        var drv = new Actor(Guid.NewGuid(), driver.Id, new Dictionary<Section, PermissionLevel> { [Section.Driver] = PermissionLevel.Edit });
        var t = await svc.CreateAsync(boss, new CreateTrip(customer.Id, driver.Id, vehicle.Id, station.Id, "LO-1", "ديزل", 10000, null, null));
        return new(db, svc, boss, drv, t, vehicle, customer);
    }

    private static async Task DeliverAsync(World w, decimal received)
    {
        await w.Svc.LoadAsync(w.Driver, w.Trip.Id, new LoadInput(w.Vehicle.Id, 10000, "DOC-1", null, null, null, null, null, "أرامكو", 26.9, 49.5, null), fromReport: "FR-1");
        await w.Svc.DepartAsync(w.Driver, w.Trip.Id);
        await w.Svc.ArriveAsync(w.Driver, w.Trip.Id, new ArriveInput("", null, null), fromReport: "FR-1");
        await w.Svc.UnloadAsync(w.Driver, w.Trip.Id, new UnloadInput(true, null), fromReport: "FR-1");
        await w.Svc.DeliverAsync(w.Driver, w.Trip.Id, new DeliverInput(50000, 60000, null, received, 0, 0, "RC-1", false, null), fromReport: "FR-1");
    }

    private static async Task<SiteTank> TankAsync(World w, string name, decimal balance = 0)
    {
        var t = new SiteTank { CustomerId = w.Customer.Id, Name = name, Product = "ديزل", Capacity = 30000, Balance = balance };
        w.Db.SiteTanks.Add(t);
        await w.Db.SaveChangesAsync();
        return t;
    }

    [Fact]
    public async Task Approval_adds_the_receipt_to_the_only_site_tank_once()
    {
        var w = await SetupAsync();
        var tank = await TankAsync(w, "الرئيسي", 1000);
        await DeliverAsync(w, 9990);
        await w.Svc.ApproveAsync(w.Boss, w.Trip.Id, "مطابق");
        var m = Assert.Single(await w.Db.TankMovements.ToListAsync());
        Assert.Equal((TankMovementKind.Receipt, 9990m, 10990m, w.Trip.Id, 1), (m.Kind, m.Qty, m.BalanceAfter, m.TripId, m.Seq));
        Assert.Equal(10990m, (await w.Db.SiteTanks.SingleAsync()).Balance);
        await Assert.ThrowsAsync<DomainException>(() => w.Svc.ApproveAsync(w.Boss, w.Trip.Id, "مرة ثانية"));
        Assert.Single(await w.Db.TankMovements.ToListAsync());
        Assert.True(await w.Db.Audit.AnyAsync(x => x.EntityId == w.Trip.Id && x.Action == "إضافة الكمية لرصيد خزان الموقع"));
        // posting again directly (a retry) returns the existing receipt and adds nothing
        var ledger = new TankLedger(w.Db, new AuditWriter(w.Db));
        Assert.Equal(m.Id, (await ledger.ReceiveTripAsync(w.Boss, (await w.Svc.FindAsync(w.Trip.Id))!))!.Id);   // the existing receipt, not a new one
        await w.Db.SaveChangesAsync();
        Assert.Single(await w.Db.TankMovements.ToListAsync());
        Assert.Equal(tank.Id, m.TankId);
    }

    [Fact]
    public async Task Resolving_a_reviewed_trip_adds_the_receipt_to_the_order_tank()
    {
        var w = await SetupAsync();
        await TankAsync(w, "الرئيسي");
        var gen = await TankAsync(w, "المولدات", 500);
        w.Trip.TankId = gen.Id;
        await w.Db.SaveChangesAsync();
        await DeliverAsync(w, 9900);                         // −100 against the meter: under review
        Assert.Equal(TripStatus.UnderReview, (await w.Svc.FindAsync(w.Trip.Id))!.Status);
        await w.Svc.ResolveAsync(w.Boss, w.Trip.Id, "يُحسم من المورد");
        var m = Assert.Single(await w.Db.TankMovements.ToListAsync());
        Assert.Equal((gen.Id, 9900m, 10400m), (m.TankId, m.Qty, m.BalanceAfter));
    }

    [Fact]
    public async Task Without_a_resolvable_tank_the_trip_is_approved_but_not_added()
    {
        var w = await SetupAsync();
        await TankAsync(w, "الرئيسي"); await TankAsync(w, "المولدات");
        await DeliverAsync(w, 10000);
        await w.Svc.ApproveAsync(w.Boss, w.Trip.Id, "مطابق");
        Assert.Equal(TripStatus.Approved, (await w.Svc.FindAsync(w.Trip.Id))!.Status);
        Assert.Empty(await w.Db.TankMovements.ToListAsync());
        var ledger = new TankLedger(w.Db, new AuditWriter(w.Db));
        var (tankId, reason) = await ledger.ResolveAsync((await w.Svc.FindAsync(w.Trip.Id))!);
        Assert.Null(tankId);
        Assert.Contains("أكثر من خزان", reason);
    }
}
