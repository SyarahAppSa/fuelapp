using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>«مستخلص إنجاز النقل» and «أوامر التغيير»: totals, remaining quantity, line decisions, no double inclusion and the effect of a change order.</summary>
public class ProjectRulesTests
{
    private static CertificateLine Line(string r, decimal qty, decimal price, CertLineKind kind = CertLineKind.Trip, CertLineStatus st = CertLineStatus.Submitted) =>
        new() { Ref = r, Kind = kind, Qty = qty, UnitPrice = price, Amount = ProjectRules.Amount(qty, price), Status = st };

    [Fact]
    public void Customer_scenario_eight_trips_seven_approved_one_returned_then_change_order()
    {
        // 8 trips × 1,500 per trip; the consultant approves 7 and returns 1 (the unloading site changed)
        var lines = Enumerable.Range(1, 8).Select(n => Line($"TR-{n}", 1, 1500)).ToList();
        foreach (var l in lines.Take(7)) ProjectRules.Decide(l, true, null, null);
        ProjectRules.Decide(lines[7], false, null, "تغيّر موقع التفريغ؛ أرفق أمر التغيير");
        var t = ProjectRules.Sum(lines);
        Assert.Equal(12000m, t.Claimed);
        Assert.Equal(10500m, t.Approved);
        Assert.Equal(1500m, t.Pending);
        Assert.Equal(1500m, t.Returned);
        Assert.Equal(CertificateStatus.PartiallyApproved, ProjectRules.State(lines, true));

        // the contractor adds the approved change order (+350) and resubmits the returned trip with it
        var co = Line("CO-1", 1, 350, CertLineKind.ChangeOrder, CertLineStatus.Draft);
        lines.Add(co);
        var coId = Guid.NewGuid();
        ProjectRules.Resubmit(lines[7], "أُرفق أمر التغيير المعتمد", coId);
        Assert.Equal(CertLineStatus.Submitted, lines[7].Status);
        Assert.Equal(coId, lines[7].LinkedChangeOrderId);
        Assert.Equal(1, lines[7].Round);
        co.Status = CertLineStatus.Submitted;
        t = ProjectRules.Sum(lines);
        Assert.Equal(12000m, t.BeforeChanges);
        Assert.Equal(12350m, t.AfterChanges);
        Assert.Equal(1850m, t.UnderReview);

        ProjectRules.Decide(lines[7], true, null, null);
        ProjectRules.Decide(co, true, null, null);
        t = ProjectRules.Sum(lines);
        Assert.Equal(12350m, t.Approved);
        Assert.Equal(0m, t.Pending);
        Assert.Equal(350m, t.ApprovedChangeOrders);
        Assert.Equal(CertificateStatus.Approved, ProjectRules.State(lines, true));
    }

    [Fact]
    public void State_follows_the_lines()
    {
        Assert.Equal(CertificateStatus.Draft, ProjectRules.State([Line("a", 1, 1, st: CertLineStatus.Draft)], false));
        Assert.Equal(CertificateStatus.Submitted, ProjectRules.State([Line("a", 1, 1), Line("b", 1, 1, st: CertLineStatus.Returned)], true));
        Assert.Equal(CertificateStatus.Returned, ProjectRules.State([Line("a", 1, 1, st: CertLineStatus.Returned)], true));
        Assert.Equal(CertificateStatus.PartiallyApproved, ProjectRules.State([Line("a", 1, 1, st: CertLineStatus.Approved), Line("b", 1, 1, st: CertLineStatus.Draft)], true));
        Assert.Equal(CertificateStatus.Approved, ProjectRules.State([Line("a", 1, 1, st: CertLineStatus.Approved)], true));
    }

    [Fact]
    public void Partial_approval_needs_a_reason_and_cannot_exceed_the_claim()
    {
        var l = Line("TR-9", 5000, 0.12m);
        Assert.Throws<DomainException>(() => ProjectRules.Decide(l, true, 6000, "x"));
        Assert.Throws<DomainException>(() => ProjectRules.Decide(l, true, 4000, null));
        Assert.Throws<DomainException>(() => ProjectRules.Decide(l, true, 0, "x"));
        ProjectRules.Decide(l, true, 4000, "سند الاستلام 4,000 لتر");
        Assert.Equal(480m, l.ApprovedAmount);
        Assert.Equal(600m, l.Amount);
        // a decided line is not decided again; a return needs a reason
        Assert.Throws<DomainException>(() => ProjectRules.Decide(l, false, null, "x"));
        Assert.Throws<DomainException>(() => ProjectRules.Decide(Line("TR-10", 1, 1), false, null, " "));
        // only a returned line is resubmitted, with a correction or a change order
        Assert.Throws<DomainException>(() => ProjectRules.Resubmit(Line("TR-11", 1, 1), "x", null));
        var r = Line("TR-12", 1, 1, st: CertLineStatus.Returned);
        Assert.Throws<DomainException>(() => ProjectRules.Resubmit(r, "", null));
    }

    [Fact]
    public void Remaining_quantity_is_contract_minus_approved()
    {
        Assert.Equal((13m, 0m), ProjectRules.Remaining(20, 7));
        Assert.Equal((0m, 2m), ProjectRules.Remaining(20, 22));
    }

    [Fact]
    public void An_execution_is_certified_once()
    {
        ProjectRules.EnsureNotCertified("الرحلة TR-1", null);
        var e = Assert.Throws<DomainException>(() => ProjectRules.EnsureNotCertified("الرحلة TR-1", "PC-2612-0001"));
        Assert.Contains("PC-2612-0001", e.Message);
    }

    [Fact]
    public void Trip_quantity_and_item_matching()
    {
        Assert.Equal(1m, ProjectRules.TripQty(ItemUnit.Trip, null));
        Assert.Equal(4990m, ProjectRules.TripQty(ItemUnit.Liter, 4990));
        Assert.Null(ProjectRules.TripQty(ItemUnit.Liter, null));
        Assert.Null(ProjectRules.TripQty(ItemUnit.Lump, 100));

        Guid siteA = Guid.NewGuid(), siteB = Guid.NewGuid();
        var any = new ContractItem { Code = "1", Unit = ItemUnit.Trip };
        var a = new ContractItem { Code = "2", Unit = ItemUnit.Trip, SiteId = siteA };
        var aDiesel = new ContractItem { Code = "3", Unit = ItemUnit.Liter, SiteId = siteA, Product = "ديزل" };
        var lump = new ContractItem { Code = "4", Unit = ItemUnit.Lump };
        IReadOnlyList<ContractItem> items = [any, a, aDiesel, lump];
        Assert.Same(aDiesel, ProjectRules.ItemFor(items, null, siteA, "ديزل"));
        Assert.Same(a, ProjectRules.ItemFor(items, null, siteA, "بنزين"));
        Assert.Same(any, ProjectRules.ItemFor(items, null, siteB, "ديزل"));
        Assert.Same(lump, ProjectRules.ItemFor(items, lump.Id, siteB, "ديزل"));   // the order's item wins
        // two equally specific items: ambiguous → none
        Assert.Null(ProjectRules.ItemFor([any, new ContractItem { Code = "5", Unit = ItemUnit.Trip }], null, siteB, "ديزل"));
        a.IsActive = false;
        Assert.Same(any, ProjectRules.ItemFor([any, a], null, siteA, "x"));
    }

    [Fact]
    public void Change_order_moves_a_trip_only_before_delivery()
    {
        Assert.True(ProjectRules.AppliesToTrip(ChangeOrderKind.Site, TripStatus.WaitingLoad));
        Assert.True(ProjectRules.AppliesToTrip(ChangeOrderKind.Site, TripStatus.EnRoute));
        Assert.False(ProjectRules.AppliesToTrip(ChangeOrderKind.Site, TripStatus.Approved));
        Assert.False(ProjectRules.AppliesToTrip(ChangeOrderKind.Site, TripStatus.AwaitingApproval));
        Assert.True(ProjectRules.AppliesToTrip(ChangeOrderKind.Quantity, TripStatus.WaitingLoad));
        Assert.False(ProjectRules.AppliesToTrip(ChangeOrderKind.Quantity, TripStatus.Loaded));
        Assert.False(ProjectRules.AppliesToTrip(ChangeOrderKind.Scope, TripStatus.WaitingLoad));

        ProjectRules.EnsureTransition(ChangeOrderStatus.Draft, ChangeOrderStatus.Submitted);
        ProjectRules.EnsureTransition(ChangeOrderStatus.Submitted, ChangeOrderStatus.Approved);
        Assert.Throws<DomainException>(() => ProjectRules.EnsureTransition(ChangeOrderStatus.Draft, ChangeOrderStatus.Approved));
        Assert.Throws<DomainException>(() => ProjectRules.EnsureTransition(ChangeOrderStatus.Approved, ChangeOrderStatus.Rejected));
    }

    [Fact]
    public void Negative_change_order_reduces_the_total()
    {
        var lines = new List<CertificateLine> { Line("TR-1", 1, 1500), Line("CO-2", 1, -200, CertLineKind.ChangeOrder) };
        var t = ProjectRules.Sum(lines);
        Assert.Equal(1500m, t.BeforeChanges);
        Assert.Equal(1300m, t.AfterChanges);
    }
}
