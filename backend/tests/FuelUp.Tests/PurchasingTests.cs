using FuelUp.Domain;
using Xunit;

namespace FuelUp.Tests;

/// <summary>«المشتريات والمستودعات»: the pure rules behind stock value, units, landed costs, the three-way match, approvals, stocktakes and maintenance.</summary>
public class PurchasingTests
{
    // ── weighted average ──
    [Fact]
    public void Weighted_average_moves_with_each_receipt()
    {
        var avg = InventoryMath.WeightedAverage(0, 0, 10, 20);          // empty stock takes the receipt cost
        Assert.Equal(20m, avg);
        avg = InventoryMath.WeightedAverage(10, avg, 30, 24);           // (10×20 + 30×24) / 40 = 23
        Assert.Equal(23m, avg);
        avg = InventoryMath.WeightedAverage(40, avg, 3, 10);            // (920 + 30) / 43 = 22.093
        Assert.Equal(22.093m, avg);
    }

    [Fact]
    public void Weighted_average_after_a_return_and_when_stock_empties()
    {
        Assert.Equal(25m, InventoryMath.WeightedAverage(20, 25, -20, 30));   // stock empties: the average stays
        Assert.Equal(20m, InventoryMath.WeightedAverage(20, 25, -10, 30));   // (500 − 300) / 10
        Assert.Equal(25m, InventoryMath.WeightedAverage(10, 25, -9, 100));   // the value would go negative: the average stays
        Assert.Throws<DomainException>(() => InventoryMath.WeightedAverage(-1, 10, 5, 10));
    }

    [Fact]
    public void Landed_value_raises_the_average_of_what_is_on_hand()
    {
        Assert.Equal(12.5m, InventoryMath.AddValue(40, 10, 100));
        Assert.Equal(10m, InventoryMath.AddValue(0, 10, 100));
    }

    // ── units ──
    [Fact]
    public void Unit_conversion_goes_through_the_base_unit()
    {
        var units = new List<UnitConversion> { new() { Unit = "كرتون", Factor = 12 }, new() { Unit = "برميل", Factor = 208 } };
        Assert.Equal(1m, InventoryMath.Factor("حبة", units, "حبة"));
        Assert.Equal(1m, InventoryMath.Factor("حبة", units, null));
        Assert.Equal(12m, InventoryMath.Factor("حبة", units, "كرتون"));
        Assert.Equal(36m, InventoryMath.Convert(3, "حبة", units, "كرتون", "حبة"));
        Assert.Equal(0.5m, InventoryMath.Convert(6, "حبة", units, "حبة", "كرتون"));
        Assert.Throws<DomainException>(() => InventoryMath.Factor("حبة", units, "صندوق"));
    }

    [Fact]
    public void Unit_list_rules()
    {
        InventoryMath.ValidateUnits("حبة", [new() { Unit = "كرتون", Factor = 12 }]);
        Assert.Throws<DomainException>(() => InventoryMath.ValidateUnits("حبة", [new() { Unit = "حبة", Factor = 2 }]));
        Assert.Throws<DomainException>(() => InventoryMath.ValidateUnits("حبة", [new() { Unit = "كرتون", Factor = 12 }, new() { Unit = "كرتون", Factor = 6 }]));
        Assert.Throws<DomainException>(() => InventoryMath.ValidateUnits("حبة", [new() { Unit = "كرتون", Factor = 0 }]));
    }

    // ── stock never negative, kits ──
    [Fact]
    public void Stock_never_goes_below_zero()
    {
        Assert.Equal(2m, InventoryMath.Take(5, 3));
        Assert.Equal(0m, InventoryMath.Take(5, 5));
        var e = Assert.Throws<DomainException>(() => InventoryMath.Take(5, 5.01m, "زيت", "لتر"));
        Assert.Contains("5", e.Message);
        Assert.Throws<DomainException>(() => InventoryMath.Take(5, 0));
        Assert.Throws<DomainException>(() => InventoryMath.Take(5, -1));
    }

    [Fact]
    public void Kit_explodes_into_its_components()
    {
        Guid kit = Guid.NewGuid(), a = Guid.NewGuid(), b = Guid.NewGuid();
        var x = InventoryMath.Explode(kit, 2, [new() { CatalogId = a, Qty = 1 }, new() { CatalogId = b, Qty = 20 }]);
        Assert.Equal([(a, 2m, (Guid?)kit), (b, 40m, (Guid?)kit)], x);
        Assert.Equal([(a, 3m, (Guid?)null)], InventoryMath.Explode(a, 3, []));
    }

    // ── landed cost ──
    [Fact]
    public void Landed_cost_is_distributed_to_the_halala_by_value_qty_or_weight()
    {
        var byValue = InventoryMath.Distribute(350, [1188, 902, 3640, 1380]);
        Assert.Equal(350m, byValue.Sum());
        Assert.Equal([58.48m, 44.40m, 179.19m, 67.93m], byValue);
        var thirds = InventoryMath.Distribute(100, [1, 1, 1]);
        Assert.Equal(100m, thirds.Sum());
        Assert.Equal(33.34m, thirds.Max());                     // the remainder goes to one line
        Assert.Equal([10m, 0m], InventoryMath.Distribute(10, [5, 0]));
        Assert.Throws<DomainException>(() => InventoryMath.Distribute(10, [0, 0]));     // weights missing
        Assert.Throws<DomainException>(() => InventoryMath.Distribute(-1, [1]));
    }

    [Fact]
    public void Landed_cost_of_goods_already_issued_goes_to_cost()
    {
        Assert.Equal((100m, 0m), InventoryMath.SplitLanded(100, 10, 10));
        Assert.Equal((40m, 60m), InventoryMath.SplitLanded(100, 10, 4));
        Assert.Equal((0m, 100m), InventoryMath.SplitLanded(100, 10, 0));
        Assert.Equal((100m, 0m), InventoryMath.SplitLanded(100, 10, 50));   // more on hand than the line: all to stock
    }

    [Fact]
    public void Fifo_option_takes_the_oldest_layers_first()
    {
        var (cost, left) = InventoryMath.Fifo([(10, 5), (10, 7)], 15);
        Assert.Equal(85m, cost);
        Assert.Equal([(5m, 7m)], left);
        Assert.Throws<DomainException>(() => InventoryMath.Fifo([(1, 1)], 2));
    }

    // ── three-way match ──
    private static ThreeWayMatch.Input In(decimal ordered, decimal price, decimal received, decimal returned, decimal invoiced, decimal invQty, decimal invPrice) =>
        new(1, "فلتر", ordered, price, received, returned, invoiced, invQty, invPrice);

    [Fact]
    public void Three_way_match_within_tolerance()
    {
        var t = new MatchTolerance();
        Assert.Equal(MatchLineState.Matched, ThreeWayMatch.Line(In(10, 100, 10, 0, 0, 10, 100), t).State);
        Assert.Equal(MatchLineState.Matched, ThreeWayMatch.Line(In(10, 100, 10, 0, 0, 10, 101.9m), t).State);     // 2 %
        Assert.Equal(MatchLineState.PriceVariance, ThreeWayMatch.Line(In(10, 100, 10, 0, 0, 10, 102.5m), t).State);
        Assert.Equal(MatchLineState.Matched, ThreeWayMatch.Line(In(10, 10, 10, 0, 0, 10, 10.45m), t).State);      // small price: 0.50 absolute
        Assert.Equal(MatchLineState.Matched, ThreeWayMatch.Line(In(10, 100, 6, 0, 0, 6, 100), t).State);          // partial receipt, partial invoice
    }

    [Fact]
    public void Three_way_match_refuses_what_was_not_received()
    {
        var t = new MatchTolerance();
        var over = ThreeWayMatch.Line(In(10, 100, 6, 0, 0, 8, 100), t);
        Assert.Equal(MatchLineState.QtyOverInvoiced, over.State);
        Assert.Equal(2m, over.QtyVariance);
        Assert.Equal(MatchLineState.QtyOverInvoiced, ThreeWayMatch.Line(In(10, 100, 10, 2, 0, 10, 100), t).State);   // returns reduce what can be invoiced
        Assert.Equal(MatchLineState.NotReceived, ThreeWayMatch.Line(In(10, 100, 0, 0, 0, 1, 100), t).State);
        Assert.Equal(MatchLineState.NotReceived, ThreeWayMatch.Line(In(10, 100, 10, 0, 10, 1, 100), t).State);       // already invoiced
        Assert.Equal(MatchLineState.Matched, ThreeWayMatch.Line(In(10, 100, 10, 0, 0, 10.5m, 100), new MatchTolerance(QtyPct: 0.05m)).State);
        var (lines, ok) = ThreeWayMatch.Evaluate([In(10, 100, 10, 0, 0, 10, 100), In(5, 50, 5, 0, 0, 6, 50)], t);
        Assert.False(ok);
        Assert.Equal(2, lines.Count);
        Assert.Equal(1300m, lines.Sum(l => l.Amount));
    }

    // ── approvals ──
    [Fact]
    public void Purchase_order_approval_levels_by_amount()
    {
        var t = PurchaseApprovalRules.DefaultThresholds;
        Assert.Equal(1, PurchaseApprovalRules.Required(10_000, t));
        Assert.Equal(2, PurchaseApprovalRules.Required(10_000.01m, t));
        Assert.Equal(3, PurchaseApprovalRules.Required(250_000, t));
        Assert.Equal([5000m, 50000m], PurchaseApprovalRules.Parse("50000, 5000"));
        Assert.Equal(t, PurchaseApprovalRules.Parse(""));
        Assert.Throws<DomainException>(() => PurchaseApprovalRules.Parse("abc"));
        Assert.Throws<DomainException>(() => PurchaseApprovalRules.Parse("-5"));
    }

    // ── stocktake ──
    [Fact]
    public void Stocktake_variance_and_value()
    {
        Assert.Equal((-3m, -53.56m), InventoryMath.Variance(435, 432, 17.8527m));
        Assert.Equal((2m, 50m), InventoryMath.Variance(10, 12, 25));
        Assert.Equal((0m, 0m), InventoryMath.Variance(10, 10, 25));
    }

    [Fact]
    public void Totals_round_each_line_then_vat()
    {
        var (sub, vat, total) = InventoryMath.Totals([(3, 33.333m), (1, 0.005m)], 0.15m);
        Assert.Equal(100.01m, sub);
        Assert.Equal(15.00m, vat);
        Assert.Equal(115.01m, total);
    }

    // ── preventive maintenance ──
    [Fact]
    public void Maintenance_is_due_by_km_hours_or_days_whichever_first()
    {
        var today = new DateOnly(2026, 12, 20);
        var p = new MaintenancePlan { EveryKm = 10_000, LastKm = 100_000, EveryDays = 180, LastDate = today.AddDays(-100) };
        var ok = MaintenanceRules.Evaluate(p, 105_000, null, today);
        Assert.Equal(MaintenanceRules.Due.Ok, ok.Status);
        Assert.Equal(110_000m, ok.NextKm);
        Assert.Equal(80, ok.DaysLeft);
        Assert.Equal(MaintenanceRules.Due.Soon, MaintenanceRules.Evaluate(p, 109_600, null, today).Status);
        var due = MaintenanceRules.Evaluate(p, 110_200, null, today);
        Assert.Equal(MaintenanceRules.Due.Due, due.Status);
        Assert.Contains("تجاوز 200 كم", due.Label);
        Assert.Equal(MaintenanceRules.Due.Due, MaintenanceRules.Evaluate(p, 101_000, null, today.AddDays(81)).Status);   // the date comes first
        var hours = new MaintenancePlan { EveryHours = 250, LastHours = 1000, AlertHours = 20 };
        Assert.Equal(MaintenanceRules.Due.Soon, MaintenanceRules.Evaluate(hours, null, 1235, today).Status);
        Assert.Equal(MaintenanceRules.Due.Ok, MaintenanceRules.Evaluate(hours, null, null, today).Status);            // no reading yet
    }
}
