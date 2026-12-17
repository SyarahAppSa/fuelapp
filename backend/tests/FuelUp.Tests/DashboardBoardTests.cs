using FuelUp.Api;
using FuelUp.Domain;
using Xunit;

namespace FuelUp.Tests;

/// <summary>The dashboard board aggregations: the daily / monthly series and the drivers × status cross-tab add up to the period cards.</summary>
public class DashboardBoardTests
{
    private static readonly Guid D1 = Guid.NewGuid(), D2 = Guid.NewGuid();

    // a trip loaded at the given KSA local time; delivered by receipt when given
    private static (Trip t, Reconciliation c) Op(Guid driver, TripStatus status, string ksaLocal, decimal loaded, decimal? delivered = null)
    {
        var at = new DateTimeOffset(DateTime.Parse(ksaLocal), TimeSpan.FromHours(3));
        var t = new Trip { DriverId = driver, Status = status, Loading = new TripLoading { Qty = loaded, At = at } };
        if (delivered is { } d) t.Deliveries.Add(new TripDelivery { Seq = 1, ArrivedAt = at.AddHours(2), SubmittedAt = at.AddHours(3), Received = d });
        return (t, Reconciliation.Of(t, Tolerance.Default));
    }

    private static readonly List<(Trip t, Reconciliation c)> Ops =
    [
        Op(D1, TripStatus.Approved, "2026-11-01 08:00", 10000, 9990),
        Op(D1, TripStatus.UnderReview, "2026-11-01 23:30", 8000, 7700),   // 23:30 KSA = 20:30 UTC, still 1 November in KSA
        Op(D2, TripStatus.AwaitingApproval, "2026-11-03 10:00", 5000, 5000),
        Op(D2, TripStatus.EnRoute, "2026-11-03 12:00", 6000),
    ];

    [Fact]
    public void Daily_series_has_every_ksa_day_and_adds_up_to_the_period()
    {
        var (by, pts) = DashboardBoard.Series(Ops, new DateOnly(2026, 11, 1), new DateOnly(2026, 11, 30));
        Assert.Equal("day", by);
        Assert.Equal(30, pts.Count);
        Assert.Equal("2026-11-01", pts[0].Key);
        Assert.Equal(18000, pts[0].Loaded);
        Assert.Equal(17690, pts[0].Delivered);
        Assert.Equal(2, pts[0].Operations);
        Assert.Equal(0, pts[1].Loaded);                                           // no gap: an empty day is a zero
        Assert.Equal(11000, pts[2].Loaded);
        Assert.Equal(5000, pts[2].Delivered);                                     // the trip still on its way counts nothing delivered
        Assert.Equal(Ops.Sum(x => x.t.Loading!.Qty), pts.Sum(p => p.Loaded));
        Assert.Equal(Ops.Sum(x => x.c.Delivered ?? 0), pts.Sum(p => p.Delivered));
    }

    [Fact]
    public void Long_periods_are_drawn_month_by_month()
    {
        var (by, pts) = DashboardBoard.Series(Ops, new DateOnly(2026, 9, 15), new DateOnly(2026, 12, 2));
        Assert.Equal("month", by);
        Assert.Equal(["2026-09", "2026-10", "2026-11", "2026-12"], pts.Select(p => p.Key));
        Assert.Equal(29000, pts[2].Loaded);
    }

    [Fact]
    public void Drivers_by_status_cross_tab_adds_up_per_driver()
    {
        var rows = DashboardBoard.DriverStatus(Ops.Select(x => x.t)).ToDictionary(r => r.Id);
        Assert.Equal(new DashboardBoard.DriverStatusRow(D1, 0, 0, 1, 1, 2), rows[D1]);
        Assert.Equal(new DashboardBoard.DriverStatusRow(D2, 1, 1, 0, 0, 2), rows[D2]);
        Assert.All(rows.Values, r => Assert.Equal(r.Total, r.Running + r.AwaitingApproval + r.UnderReview + r.Approved));
    }
}
