using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>Trip classification (رحلة جارية / حجز قادم / بانتظار الاعتماد / رحلة قديمة تحتاج إغلاقًا) and the time windows used for conflicts.</summary>
public class ReadinessRulesTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 16, 9, 0, 0, TimeSpan.Zero);
    private static readonly StaleLimits L = StaleLimits.Default;   // 48 h waiting, 72 h running, 3 days approval, 8 h slot

    private static Trip T(TripStatus s, double createdHoursAgo, double? etaHoursFromNow = null, double? loadedHoursAgo = null)
    {
        var t = new Trip { Status = s, CreatedAt = Now.AddHours(-createdHoursAgo), Eta = etaHoursFromNow is { } e ? Now.AddHours(e) : null };
        if (loadedHoursAgo is { } l) t.Loading = new TripLoading { At = Now.AddHours(-l), Qty = 1000, DocNo = "D" };
        return t;
    }

    [Fact]
    public void Waiting_booking_is_upcoming_until_48h_after_its_time_then_stale()
    {
        Assert.Equal(TripPhases.Upcoming, TripPhases.Of(T(TripStatus.WaitingLoad, 2), Now, L).Phase);
        Assert.Equal(TripPhases.Upcoming, TripPhases.Of(T(TripStatus.WaitingLoad, 47), Now, L).Phase);
        var stale = TripPhases.Of(T(TripStatus.WaitingLoad, 49), Now, L);
        Assert.Equal(TripPhases.Stale, stale.Phase);
        Assert.Equal("رحلة قديمة تحتاج إغلاقًا", stale.Label);
        Assert.Equal("بانتظار التحميل منذ يومين دون تحميل", stale.StaleReason);
        Assert.Equal("بانتظار التحميل منذ 5 أيام بعد موعدها المجدول", TripPhases.Of(T(TripStatus.WaitingLoad, 200, etaHoursFromNow: -125), Now, L).StaleReason);
        // created long ago but scheduled for tomorrow: still a booking
        Assert.Equal(TripPhases.Upcoming, TripPhases.Of(T(TripStatus.WaitingLoad, 200, etaHoursFromNow: 24), Now, L).Phase);
        // scheduled 3 days ago and never loaded: stale
        Assert.Equal(TripPhases.Stale, TripPhases.Of(T(TripStatus.WaitingLoad, 100, etaHoursFromNow: -72), Now, L).Phase);
    }

    [Fact]
    public void Running_trip_is_running_until_72h_without_activity()
    {
        foreach (var s in new[] { TripStatus.Loaded, TripStatus.EnRoute, TripStatus.Arrived, TripStatus.Unloading })
            Assert.Equal(TripPhases.Running, TripPhases.Of(T(s, 5, loadedHoursAgo: 4), Now, L).Phase);
        var stale = TripPhases.Of(T(TripStatus.EnRoute, 100, loadedHoursAgo: 80), Now, L);
        Assert.Equal(TripPhases.Stale, stale.Phase);
        Assert.Contains("«في الطريق» دون أي حركة منذ 3 أيام", stale.StaleReason);
    }

    [Fact]
    public void Unloaded_trip_awaits_approval_and_is_stale_after_3_days()
    {
        var t = T(TripStatus.AwaitingApproval, 30, loadedHoursAgo: 28);
        t.Deliveries.Add(new TripDelivery { ArrivedAt = Now.AddHours(-26), SubmittedAt = Now.AddHours(-25) });
        Assert.Equal(TripPhases.Awaiting, TripPhases.Of(t, Now, L).Phase);
        t.Deliveries[0].SubmittedAt = Now.AddDays(-4);
        var p = TripPhases.Of(t, Now, L);
        Assert.Equal(TripPhases.Stale, p.Phase);
        Assert.Contains("سُلّمت ولم تُعتمد منذ 4 أيام", p.StaleReason);
        Assert.Equal(TripPhases.Closed, TripPhases.Of(T(TripStatus.Approved, 500), Now, L).Phase);
        Assert.Equal(TripPhases.Closed, TripPhases.Of(T(TripStatus.Cancelled, 500), Now, L).Phase);
    }

    [Fact]
    public void Windows_overlap_only_for_scheduled_times()
    {
        Assert.Null(TripPhases.NewWindow(null, L));
        var booking = TripPhases.Of(T(TripStatus.WaitingLoad, 1, etaHoursFromNow: 10), Now, L);
        Assert.Equal(Now.AddHours(2), booking.WindowStart);
        Assert.Equal(Now.AddHours(10), booking.WindowEnd);
        var same = TripPhases.NewWindow(Now.AddHours(12), L)!.Value;      // 04:00 → 12:00 after now overlaps 02:00 → 10:00
        Assert.True(TripPhases.Overlaps(same.Start, same.End, booking.WindowStart!.Value, booking.WindowEnd!.Value));
        var later = TripPhases.NewWindow(Now.AddHours(19), L)!.Value;     // 11:00 → 19:00: after the booking
        Assert.False(TripPhases.Overlaps(later.Start, later.End, booking.WindowStart!.Value, booking.WindowEnd!.Value));
        // a running trip holds the truck at least until now, even past its planned end
        var run = TripPhases.Of(T(TripStatus.EnRoute, 20, loadedHoursAgo: 20), Now, L);
        Assert.Equal(Now, run.WindowEnd);
    }

    [Fact]
    public void Only_workshop_documents_and_booking_conflicts_are_overridable()
    {
        Assert.True(ReadinessRules.Overridable(ReadinessRules.Maintenance));
        Assert.True(ReadinessRules.Overridable(ReadinessRules.DocExpired));
        Assert.True(ReadinessRules.Overridable(ReadinessRules.BookingConflict));
        Assert.False(ReadinessRules.Overridable(ReadinessRules.RunningConflict));
        Assert.False(ReadinessRules.Overridable(ReadinessRules.DriverLeave));
        Assert.False(ReadinessRules.Overridable(ReadinessRules.VehicleStatusCode));
    }

    [Fact]
    public void Stale_close_of_a_loaded_trip_goes_to_review_not_cancel()
    {
        var t = T(TripStatus.EnRoute, 100, loadedHoursAgo: 90);
        TripWorkflow.ForceReview(t, "إغلاق إداري");
        Assert.Equal(TripStatus.UnderReview, t.Status);
        Assert.Throws<DomainException>(() => TripWorkflow.ForceReview(T(TripStatus.Approved, 1), "x"));
        Assert.Throws<DomainException>(() => TripWorkflow.ForceReview(T(TripStatus.AwaitingApproval, 1), "x"));
    }
}
