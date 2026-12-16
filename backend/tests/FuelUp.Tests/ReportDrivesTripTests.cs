using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace FuelUp.Tests;

/// <summary>
/// «التقرير يحرّك الرحلة»: the trip path used by the fill report (loading / delivery recorded from the report's stages) and the single approval
/// of the operation (trip ⇄ fill report), on the EF in-memory provider.
/// </summary>
public class ReportDrivesTripTests
{
    private static readonly Dictionary<Section, PermissionLevel> All = Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit);

    private sealed record World(FuelUpDb Db, TripService Svc, Actor Boss, Actor Driver, Trip Trip, Vehicle Vehicle);

    private static async Task<World> SetupAsync(bool meter = true)
    {
        var tenant = new TenantContext(); tenant.Set(Guid.NewGuid());
        var db = new FuelUpDb(new DbContextOptionsBuilder<FuelUpDb>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options, tenant);
        var audit = new AuditWriter(db);
        var svc = new TripService(db, new MeterLedger(db), new AssignmentService(db, audit), audit);
        var customer = new Customer { Name = "عميل", Site = "موقع العميل" };
        var station = new Station { Name = "أرامكو", Type = StationType.Aramco };
        var driver = new Driver { Name = "سائق" };
        var m = new Meter { Serial = "M-1" };
        var vehicle = new Vehicle { Plate = "أ ب ج 1", MeterId = meter ? m.Id : null };
        db.AddRange(customer, station, driver, m, vehicle);
        db.VehicleAssignments.Add(new VehicleAssignment { VehicleId = vehicle.Id, DriverId = driver.Id, From = DateTimeOffset.UtcNow.AddDays(-1) });
        await db.SaveChangesAsync();
        var boss = new Actor(Guid.NewGuid(), null, All);
        var drv = new Actor(Guid.NewGuid(), driver.Id, new Dictionary<Section, PermissionLevel> { [Section.Driver] = PermissionLevel.Edit });
        var t = await svc.CreateAsync(boss, new CreateTrip(customer.Id, driver.Id, vehicle.Id, station.Id, "LO-1", "ديزل", 10000, null, null));
        return new(db, svc, boss, drv, t, vehicle);
    }

    private static LoadInput Load(Vehicle v, decimal qty, decimal? start = null, decimal? end = null) => new(v.Id, qty, "DOC-1", null, null, start, end, null, "أرامكو", 26.9, 49.5, null);

    [Fact]
    public async Task Loading_from_the_report_needs_no_loading_meter_readings_and_keeps_the_stage_time()
    {
        var w = await SetupAsync();
        var at = DateTimeOffset.UtcNow.AddMinutes(-20);
        await Assert.ThrowsAsync<DomainException>(() => w.Svc.LoadAsync(w.Driver, w.Trip.Id, Load(w.Vehicle, 10000)));   // the trip workflow still requires them
        var t = await w.Svc.LoadAsync(w.Driver, w.Trip.Id, Load(w.Vehicle, 10000), at: at, fromReport: "FR-1");
        Assert.Equal(TripStatus.Loaded, t.Status);
        Assert.Equal(10000, t.Loading!.Qty);
        Assert.Equal(at, t.Loading.At);
        Assert.Null(t.Loading.Odometer);
        Assert.Empty(await w.Db.MeterReadings.ToListAsync());
        Assert.Contains(await w.Db.Audit.Where(x => x.EntityId == t.Id).Select(x => x.Detail).ToListAsync(), d => d != null && d.Contains("من تقرير التعبئة FR-1"));
        // a second loading of the same trip is refused by the workflow (the report only drives a trip that is still waiting)
        await Assert.ThrowsAsync<DomainException>(() => w.Svc.LoadAsync(w.Driver, w.Trip.Id, Load(w.Vehicle, 10000), fromReport: "FR-1"));
    }

    [Fact]
    public async Task Loading_meter_readings_given_by_the_report_are_validated_and_appended()
    {
        var w = await SetupAsync();
        // first use of the meter: the same rule as the trip workflow (a baseline reading first)
        await Assert.ThrowsAsync<DomainException>(() => w.Svc.LoadAsync(w.Driver, w.Trip.Id, Load(w.Vehicle, 10000, 1000, 11000), fromReport: "FR-1"));
        w.Db.ChangeTracker.Clear();
        w.Db.MeterReadings.Add(new MeterReading { MeterId = w.Vehicle.MeterId!.Value, Seq = 1, Reading = 1200, Kind = "قراءة تأسيسية", At = DateTimeOffset.UtcNow });
        await w.Db.SaveChangesAsync();
        await Assert.ThrowsAsync<DomainException>(() => w.Svc.LoadAsync(w.Driver, w.Trip.Id, Load(w.Vehicle, 10000, 1000, 11000), fromReport: "FR-1"));   // below the last reading
        w.Db.ChangeTracker.Clear();
        var t = await w.Svc.LoadAsync(w.Driver, w.Trip.Id, Load(w.Vehicle, 10000, 1200, 11200), fromReport: "FR-1");
        Assert.Equal(TripStatus.Loaded, t.Status);
        Assert.Equal([1200m, 1200m, 11200m], await w.Db.MeterReadings.OrderBy(r => r.Seq).Select(r => r.Reading).ToListAsync());
    }

    [Fact]
    public async Task Delivery_recorded_from_the_report_reconciles_like_the_trip_workflow()
    {
        var w = await SetupAsync();
        var at = DateTimeOffset.UtcNow.AddMinutes(-5);
        await w.Svc.LoadAsync(w.Driver, w.Trip.Id, Load(w.Vehicle, 10000), at: at, fromReport: "FR-1");
        await w.Svc.DepartAsync(w.Driver, w.Trip.Id, at: at, fromReport: "FR-1");
        var t = await w.Svc.ArriveAsync(w.Driver, w.Trip.Id, new ArriveInput("", null, null), at: at, fromReport: "FR-1");
        Assert.False(t.Deliveries[0].SiteMismatch);                    // the report's arrival is at the destination site
        await w.Svc.UnloadAsync(w.Driver, w.Trip.Id, new UnloadInput(true, null), at: at, fromReport: "FR-1");
        t = await w.Svc.DeliverAsync(w.Driver, w.Trip.Id, new DeliverInput(50000, 59990, null, 9990, 0, 0, "RC-1", false, at), at: at, fromReport: "FR-1");
        Assert.Equal(TripStatus.AwaitingApproval, t.Status);
        var c = Reconciliation.Of(t, Tolerance.Default);
        Assert.Equal(9990, c.Delivered); Assert.Equal(9990, c.Receipt); Assert.Equal(-10, c.Difference);
        Assert.Equal(at, t.Deliveries[0].SubmittedAt);
    }

    [Fact]
    public async Task Partial_unloading_from_the_report_goes_to_review()
    {
        var w = await SetupAsync();
        await w.Svc.LoadAsync(w.Driver, w.Trip.Id, Load(w.Vehicle, 10000), fromReport: "FR-1");
        await w.Svc.DepartAsync(w.Driver, w.Trip.Id);
        await w.Svc.ArriveAsync(w.Driver, w.Trip.Id, new ArriveInput("", null, null), fromReport: "FR-1");
        await w.Svc.UnloadAsync(w.Driver, w.Trip.Id, new UnloadInput(true, null), fromReport: "FR-1");
        var t = await w.Svc.DeliverAsync(w.Driver, w.Trip.Id, new DeliverInput(50000, 56000, null, 6000, 4000, 0, "RC-1", false, null), fromReport: "FR-1");
        Assert.Equal(TripStatus.UnderReview, t.Status);
        Assert.Contains("تفريغ جزئي", t.ReviewReason);
    }

    private static async Task<FillReport> ReportAsync(World w, FillReportStatus status, TripStatus tripStatus)
    {
        w.Trip.Status = tripStatus;
        var r = new FillReport { No = "FR-1", TripId = w.Trip.Id, DriverId = w.Trip.DriverId, TripNo = w.Trip.No, Status = status };
        w.Db.FillReports.Add(r);
        await w.Db.SaveChangesAsync();
        return r;
    }

    [Fact]
    public async Task Approving_the_trip_approves_its_sent_report_with_audit_on_both()
    {
        var w = await SetupAsync();
        var r = await ReportAsync(w, FillReportStatus.Submitted, TripStatus.AwaitingApproval);
        await w.Svc.ApproveAsync(w.Boss, w.Trip.Id, "مطابق");
        Assert.Equal(FillReportStatus.Approved, r.Status);
        Assert.Equal(w.Boss.UserId, r.ReviewedBy);
        Assert.True(await w.Db.Audit.AnyAsync(x => x.Entity == "fillreport" && x.EntityId == r.Id));
        Assert.True(await w.Db.Audit.AnyAsync(x => x.Entity == "trip" && x.EntityId == w.Trip.Id && x.Action == "اعتماد العملية"));
    }

    [Fact]
    public async Task A_report_back_with_the_driver_blocks_the_trip_approval()
    {
        var w = await SetupAsync();
        await ReportAsync(w, FillReportStatus.Returned, TripStatus.AwaitingApproval);
        await Assert.ThrowsAsync<DomainException>(() => w.Svc.ApproveAsync(w.Boss, w.Trip.Id, "مطابق"));
        Assert.Equal(TripStatus.AwaitingApproval, w.Trip.Status);
    }

    [Fact]
    public async Task A_report_needing_review_needs_the_written_decision_on_the_trip_too()
    {
        var w = await SetupAsync();
        var r = await ReportAsync(w, FillReportStatus.NeedsReview, TripStatus.AwaitingApproval);
        await Assert.ThrowsAsync<DomainException>(() => w.Svc.ApproveAsync(w.Boss, w.Trip.Id, null));
        await w.Svc.ApproveAsync(w.Boss, w.Trip.Id, "صورة بلا موقع مقبولة");
        Assert.Equal(FillReportStatus.Approved, r.Status);
        Assert.Equal("صورة بلا موقع مقبولة", r.ReviewNote);
    }

    [Fact]
    public async Task An_approver_without_the_fill_report_permission_leaves_the_report_and_a_draft_is_left_alone()
    {
        var w = await SetupAsync();
        var r = await ReportAsync(w, FillReportStatus.Submitted, TripStatus.AwaitingApproval);
        var approverOnly = new Actor(Guid.NewGuid(), null, new Dictionary<Section, PermissionLevel> { [Section.Approve] = PermissionLevel.Edit });
        await w.Svc.ApproveAsync(approverOnly, w.Trip.Id, null);
        Assert.Equal(TripStatus.Approved, w.Trip.Status);
        Assert.Equal(FillReportStatus.Submitted, r.Status);

        var w2 = await SetupAsync();
        var draft = await ReportAsync(w2, FillReportStatus.Draft, TripStatus.UnderReview);
        await w2.Svc.ResolveAsync(w2.Boss, w2.Trip.Id, "قرار");
        Assert.Equal(FillReportStatus.Draft, draft.Status);
    }

    [Fact]
    public async Task Returning_the_report_puts_a_trip_awaiting_approval_under_review()
    {
        var w = await SetupAsync();
        await ReportAsync(w, FillReportStatus.Submitted, TripStatus.AwaitingApproval);
        await w.Svc.ReviewForReturnedReportAsync(w.Boss, w.Trip, "FR-1", "صورة العداد غير واضحة");
        Assert.Equal(TripStatus.UnderReview, w.Trip.Status);
        Assert.Contains("أُعيد تقرير التعبئة FR-1", w.Trip.ReviewReason);

        var w2 = await SetupAsync();   // a running trip is not touched
        await w2.Svc.ReviewForReturnedReportAsync(w2.Boss, w2.Trip, "FR-1", "x");
        Assert.Equal(TripStatus.WaitingLoad, w2.Trip.Status);
    }

    [Fact]
    public async Task A_failed_unloading_in_the_report_sends_the_running_trip_to_review()
    {
        var w = await SetupAsync();
        var t = await w.Svc.LoadAsync(w.Driver, w.Trip.Id, Load(w.Vehicle, 10000), fromReport: "FR-1");
        await w.Svc.ReviewFailedUnloadingAsync(w.Driver, t, "FR-1", "الموقع مغلق");
        Assert.Equal(TripStatus.UnderReview, t.Status);
        Assert.Contains("الموقع مغلق", t.ReviewReason);
    }
}
