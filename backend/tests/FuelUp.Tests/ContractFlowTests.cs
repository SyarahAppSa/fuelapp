using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>Contract versions (flow, separation of duties, diff), contracting modes (bundle, weekly reservation) and receivables aging.</summary>
public class ContractFlowTests
{
    private static ContractTerms Terms(int days = 30) => new() { Title = "عقد", From = new DateOnly(2026, 1, 1), PaymentDays = days };

    [Fact]
    public void Flow_moves_only_forward_step_by_step_and_returns_from_any_open_state()
    {
        Assert.Null(ContractRules.CanMove(ContractVersionStatus.Draft, "submit"));
        Assert.NotNull(ContractRules.CanMove(ContractVersionStatus.Draft, "approve"));
        Assert.Null(ContractRules.CanMove(ContractVersionStatus.Submitted, "approve"));
        Assert.NotNull(ContractRules.CanMove(ContractVersionStatus.Submitted, "send"));
        Assert.Null(ContractRules.CanMove(ContractVersionStatus.Approved, "send"));
        Assert.NotNull(ContractRules.CanMove(ContractVersionStatus.Approved, "sign"));
        Assert.Null(ContractRules.CanMove(ContractVersionStatus.Sent, "sign"));
        foreach (var s in new[] { ContractVersionStatus.Submitted, ContractVersionStatus.Approved, ContractVersionStatus.Sent })
            Assert.Null(ContractRules.CanMove(s, "return"));
        Assert.NotNull(ContractRules.CanMove(ContractVersionStatus.Draft, "return"));
        Assert.NotNull(ContractRules.CanMove(ContractVersionStatus.Submitted, "edit"));   // terms frozen once submitted
        Assert.NotNull(ContractRules.CanMove(ContractVersionStatus.Signed, "edit"));
        Assert.False(ContractRules.IsOpen(ContractVersionStatus.Signed));
        Assert.False(ContractRules.IsOpen(ContractVersionStatus.Superseded));
    }

    [Fact]
    public void Approver_must_be_neither_the_creator_nor_the_last_editor()
    {
        Guid author = Guid.NewGuid(), editor = Guid.NewGuid(), other = Guid.NewGuid();
        var v = new ContractVersion { CreatedBy = author, LastEditedBy = editor };
        Assert.True(ContractRules.SameAuthor(v, author));
        Assert.True(ContractRules.SameAuthor(v, editor));
        Assert.False(ContractRules.SameAuthor(v, other));
    }

    [Fact]
    public void Diff_lists_changed_terms_in_words()
    {
        var a = Terms(); var b = Terms(45);
        b.BundleUnit = BundleUnit.Trips; b.BundleQty = 100; b.BundlePrice = 150000; b.BundleFrom = a.From; b.BundleTo = a.From.AddMonths(3);
        var d = ContractRules.Diff(a, b);
        Assert.Contains(d, x => x.Contains("مهلة السداد") && x.Contains("45"));
        Assert.Contains(d, x => x.Contains("الباقة") && x.Contains("100 رحلة"));
        Assert.Empty(ContractRules.Diff(a, Terms()));
        Assert.Equal(["الإصدار الأول"], ContractRules.Diff(null, a));
    }

    [Fact]
    public void Terms_validation_of_bundles_and_weekly_reservations()
    {
        var t = Terms();
        t.BundleUnit = BundleUnit.Liters;
        Assert.NotNull(ContractRules.Validate(t));   // no quantity
        t.BundleQty = 500000; t.BundleFrom = t.From; t.BundleTo = t.From.AddDays(-1);
        Assert.NotNull(ContractRules.Validate(t));   // period backwards
        t.BundleTo = t.From.AddMonths(6);
        Assert.Null(ContractRules.Validate(t));
        Guid s1 = Guid.NewGuid(), s2 = Guid.NewGuid();
        t.WeeklyTrips = 10;
        t.Allocations = [new() { SiteId = s1, TripsPerWeek = 6 }, new() { SiteId = s2, TripsPerWeek = 5 }];
        Assert.Contains("أكبر من السعة", ContractRules.Validate(t));
        t.Allocations[1].TripsPerWeek = 4;
        Assert.Null(ContractRules.Validate(t));
        t.Allocations.Add(new() { SiteId = s1, TripsPerWeek = 0 });
        Assert.NotNull(ContractRules.Validate(t));
    }

    [Fact]
    public void Bundle_balance_and_the_exceed_warning()
    {
        var b = ContractUsage.Of(20, 7, 3);
        Assert.Equal(10m, b.Remaining);
        Assert.Equal(35m, b.Percent);
        Assert.False(b.Over);
        Assert.True(ContractUsage.Of(20, 18, 4).Over);
        Assert.Equal(0m, ContractUsage.Of(20, 18, 4).Remaining);
        Assert.Null(ContractUsage.Exceeds(BundleUnit.Trips, 20, 7, 3, 10));          // exactly fills it
        var w = ContractUsage.Exceeds(BundleUnit.Trips, 20, 7, 3, 12);
        Assert.NotNull(w);
        Assert.Contains("المتبقي 10 رحلة", w);
        Assert.Contains("الزيادة 2 رحلة", w);
    }

    [Fact]
    public void Saudi_week_starts_on_sunday()
    {
        Assert.Equal(new DateOnly(2026, 12, 13), ContractUsage.WeekStart(new DateOnly(2026, 12, 19)));   // Saturday → previous Sunday
        Assert.Equal(new DateOnly(2026, 12, 20), ContractUsage.WeekStart(new DateOnly(2026, 12, 20)));   // Sunday
    }

    [Fact]
    public void Aging_buckets_by_days_past_due()
    {
        var asOf = new DateOnly(2026, 12, 19);
        Assert.Equal(0, Aging.Bucket(asOf, asOf));                 // due today = current
        Assert.Equal(0, Aging.Bucket(asOf.AddDays(5), asOf));
        Assert.Equal(1, Aging.Bucket(asOf.AddDays(-1), asOf));
        Assert.Equal(1, Aging.Bucket(asOf.AddDays(-30), asOf));
        Assert.Equal(2, Aging.Bucket(asOf.AddDays(-31), asOf));
        Assert.Equal(3, Aging.Bucket(asOf.AddDays(-90), asOf));
        Assert.Equal(4, Aging.Bucket(asOf.AddDays(-91), asOf));
        Assert.Equal(asOf, Aging.Due(asOf, 0));                    // no payment days: due on issue
        Assert.Equal(asOf.AddDays(45), Aging.Due(asOf, 45));
    }

    [Fact]
    public void Terms_round_trip_to_the_live_contract()
    {
        var c = new Contract { Title = "قديم" };
        var t = Terms(60); t.WeeklyTrips = 5; t.Allocations = [new() { SiteId = Guid.NewGuid(), SiteName = "أ", TripsPerWeek = 3 }];
        t.ApplyTo(c);
        Assert.Equal(60, c.PaymentDays);
        Assert.Equal(5, c.WeeklyTrips);
        Assert.Empty(ContractRules.Diff(t, ContractTerms.Of(c)));
        t.Allocations[0].TripsPerWeek = 1;   // a copy, not the same list
        Assert.Equal(3, c.Allocations[0].TripsPerWeek);
    }
}
