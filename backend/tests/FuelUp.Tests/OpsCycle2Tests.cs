using FuelUp.Domain;
using Xunit;

namespace FuelUp.Tests;

/// <summary>«دورة التشغيل الموحّدة» part 2: the tank projection (usage rate, safety / empty times, impact of an arrival) and the road time estimate.</summary>
public class OpsCycle2Tests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 17, 8, 0, 0, TimeSpan.Zero);

    [Fact]
    public void Actual_daily_usage_is_the_issues_of_the_last_14_days_over_the_days_covered()
    {
        var issues = Enumerable.Range(1, 14).Select(d => (Now.AddDays(-d).AddHours(2), 5000m)).Append((Now.AddDays(-20), 99999m)).ToList();
        var (perDay, days) = TankProjection.ActualDaily(issues, Now.AddDays(-30), Now);
        Assert.Equal(5000m, perDay);            // the old issue (20 days ago) is outside the window
        Assert.Equal(14m, days);
        // a tank 4 days old: its 4 days, not 14
        var young = TankProjection.ActualDaily([(Now.AddDays(-3), 3000m), (Now.AddDays(-1), 5000m)], Now.AddDays(-4), Now);
        Assert.Equal(2000m, young.PerDay);
        Assert.Equal(4m, young.Days);
        // issues are stored signed (−); the magnitude counts
        Assert.Equal(1200m, TankProjection.ActualDaily([(Now.AddHours(-2), -1200m)], Now.AddDays(-1), Now).PerDay);
        Assert.Null(TankProjection.ActualDaily([], Now, Now).PerDay);
    }

    [Fact]
    public void Projection_uses_the_higher_of_planned_and_actual_only_with_enough_history()
    {
        var r = TankProjection.Rate(4800, 5040, 14);
        Assert.Equal((5040m, "actual"), (r.PerDay, r.Basis));
        r = TankProjection.Rate(5000, 4200, 14);
        Assert.Equal((5000m, "planned"), (r.PerDay, r.Basis));
        r = TankProjection.Rate(4800, 9000, 2);           // two days of history: not enough, the plan counts
        Assert.Equal((4800m, "planned"), (r.PerDay, r.Basis));
        r = TankProjection.Rate(0, null, 0);
        Assert.Equal(0m, r.PerDay);
    }

    [Fact]
    public void Safety_and_empty_times_are_linear_from_the_book_balance()
    {
        // scenario numbers: 3,400 L, safety 2,500, 5,040 L/day = 210 L/h → 900 / 210 = 4.2857 h; empty after 3,400 / 210 = 16.19 h
        var below = TankProjection.WhenReaches(3400, 2500, 5040, Now)!.Value;
        Assert.Equal(4.2857, Math.Round((below - Now).TotalHours, 4));
        var empty = TankProjection.WhenReaches(3400, 0, 5040, Now)!.Value;
        Assert.Equal(16.1905, Math.Round((empty - Now).TotalHours, 4));
        Assert.Equal(Now, TankProjection.WhenReaches(2000, 2500, 5040, Now));    // already under: now
        Assert.Null(TankProjection.WhenReaches(3000, 2500, 0, Now));               // nothing consumed: never
        Assert.Equal(2140m, TankProjection.BalanceAt(3400, 5040, Now, Now.AddHours(6)));
        Assert.Equal(0m, TankProjection.BalanceAt(3400, 5040, Now, Now.AddDays(2)));   // never below zero
        Assert.Equal(3400m, TankProjection.BalanceAt(3400, 5040, Now, Now.AddHours(-3)));
        Assert.Equal(0.18m, TankProjection.DaysOfCover(3400, 2500, 5040));
    }

    [Fact]
    public void Impact_of_a_late_arrival_on_the_tank()
    {
        // arrival 5 h 40 min from now: below safety 1.38 h before it, 2,210 L at arrival (290 under the safety level)
        var late = TankProjection.Impact(3400, 2500, 5040, Now, Now.AddMinutes(340));
        Assert.True(late.BelowSafetyBeforeArrival);
        Assert.False(late.EmptyBeforeArrival);
        Assert.Equal(2210m, late.BalanceAtArrival);
        Assert.Equal(290m, late.ShortBelowSafety);
        Assert.Equal(1.38, late.HoursBelowSafety);
        // an alternative arriving in 2 h 24 min: above safety
        var alt = TankProjection.Impact(3400, 2500, 5040, Now, Now.AddMinutes(144));
        Assert.False(alt.BelowSafetyBeforeArrival);
        Assert.Null(alt.ShortBelowSafety);
        Assert.Equal(2896m, alt.BalanceAtArrival);
        // no arrival at all: the tank keeps falling
        var none = TankProjection.Impact(3400, 2500, 5040, Now, null);
        Assert.True(none.BelowSafetyBeforeArrival);
        Assert.True(none.EmptyBeforeArrival);
        Assert.Null(none.BalanceAtArrival);
        // after it has run dry
        var dry = TankProjection.Impact(3400, 2500, 5040, Now, Now.AddHours(20));
        Assert.True(dry.EmptyBeforeArrival);
        Assert.Equal(0m, dry.BalanceAtArrival);
        Assert.Equal(2500m, dry.ShortBelowSafety);
    }

    [Fact]
    public void Road_time_from_distance()
    {
        // Ras Tanura → Jubail site ≈ 64 km great-circle → × 1.3 at 60 km/h ≈ 1.39 h
        var km = Travel.Km(26.64, 50.16, 27.0112, 49.6583);
        Assert.InRange(km, 62, 66);
        Assert.Equal(Math.Round(km * 1.3 / 60, 2), Travel.DriveHours(km));
        Assert.Equal(0, Travel.Km(26.64, 50.16, 26.64, 50.16));
        Assert.InRange(Travel.Km(24.7136, 46.6753, 21.4858, 39.1925), 840, 860);   // Riyadh → Jeddah
    }
}
