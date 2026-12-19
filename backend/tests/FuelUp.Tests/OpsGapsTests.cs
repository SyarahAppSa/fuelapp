using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>Gate waiting and its charge, direct fueling of equipment, one-time delivery codes and the cost of a trip in stages.</summary>
public class OpsGapsTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 19, 6, 0, 0, TimeSpan.Zero);

    [Theory]
    [InlineData(95, 60, 120, 35, 70.00)]     // 35 billable minutes × 120/h
    [InlineData(60, 60, 120, 0, 0)]          // exactly the free minutes
    [InlineData(30, 60, 120, 0, 0)]          // within the free minutes
    [InlineData(61, 60, 100, 1, 1.67)]       // 100/60 = 1.666… → 1.67 (half away from zero)
    [InlineData(150, 0, 75.5, 150, 188.75)]
    public void Waiting_charge_is_billable_minutes_after_free_at_the_hourly_rate(int minutes, int free, double rate, int billable, double amount)
    {
        var (b, a) = WaitingRules.Charge(minutes, free, (decimal)rate);
        Assert.Equal(billable, b);
        Assert.Equal((decimal)amount, a);
    }

    [Fact]
    public void Negative_waiting_values_are_refused() =>
        Assert.Throws<DomainException>(() => WaitingRules.Charge(-1, 0, 10));

    [Fact]
    public void Minutes_need_both_times_in_order()
    {
        Assert.Equal(45, WaitingRules.Minutes(T0, T0.AddMinutes(45).AddSeconds(59)));
        Assert.Null(WaitingRules.Minutes(T0, null));
        Assert.Null(WaitingRules.Minutes(null, T0));
        Assert.Null(WaitingRules.Minutes(T0.AddMinutes(5), T0));
    }

    [Fact]
    public void Gates_are_loading_then_each_stop()
    {
        var t = new Trip
        {
            StationArrivedAt = T0, StationArrivedSource = TimeSource.Gps, LoadStartAt = T0.AddMinutes(80), LoadStartSource = TimeSource.Manual,
            Loading = new TripLoading { At = T0.AddMinutes(120), Qty = 20000 }, DepartedAt = T0.AddMinutes(130),
            Deliveries =
            [
                new TripDelivery { Seq = 2, ArrivedAt = T0.AddHours(5), UnloadStartAt = T0.AddHours(5).AddMinutes(20), DepartedAt = T0.AddHours(6) },
                new TripDelivery { Seq = 1, ArrivedAt = T0.AddHours(3), UnloadStartAt = T0.AddHours(4) },
            ],
        };
        var g = WaitingRules.Gates(t);
        Assert.Equal(["loading", "unloading:1", "unloading:2"], g.Select(x => x.Key));
        Assert.Equal(80, g[0].Minutes);                  // the recorded load start, not the loading record
        Assert.Equal(TimeSource.Gps, g[0].ArrivedSource);
        Assert.Equal(TimeSource.Manual, g[0].StartSource);
        Assert.Equal(60, g[1].Minutes);
        Assert.Equal(20, g[2].Minutes);
        Assert.Equal(60, g[2].OnSiteMinutes);
        Assert.True(g[0].IsLoading); Assert.False(g[1].IsLoading);

        t.LoadStartAt = null;                            // without a recorded load start the loading record is the start
        Assert.Equal(120, WaitingRules.Gates(t)[0].Minutes);
        Assert.Equal("الانتظار عند التفريغ (المحطة 2)", WaitingRules.GateLabel("unloading:2"));
    }

    [Fact]
    public void Waiting_tariff_is_validated()
    {
        WaitingRules.ValidateTariff(null, null, null);
        WaitingRules.ValidateTariff(60, 100, 70);
        Assert.Throws<DomainException>(() => WaitingRules.ValidateTariff(60, null, 70));   // carrier side without the customer side
        Assert.Throws<DomainException>(() => WaitingRules.ValidateTariff(null, 100, null)); // free minutes required
        Assert.Throws<DomainException>(() => WaitingRules.ValidateTariff(-5, 100, null));
        Assert.Throws<DomainException>(() => WaitingRules.ValidateTariff(30, -1, null));
    }

    [Fact]
    public void Equipment_stops_are_consumption_not_tank_stock()
    {
        var t = new Trip
        {
            Deliveries =
            [
                new TripDelivery { Seq = 1, SubmittedAt = T0, Received = 12000 },
                new TripDelivery { Seq = 2, SubmittedAt = T0, Received = 3000, Equipment = "حفار 7" },
                new TripDelivery { Seq = 3, SubmittedAt = T0, MeterBefore = 100, MeterAfter = 600, Equipment = "مولد 2" },   // no receipt qty: the meter
                new TripDelivery { Seq = 4, Received = 999, Equipment = "مولد 3" },                                           // not submitted
            ],
        };
        Assert.Equal(12000, DirectFuel.TankReceipt(t));
        Assert.Equal(3500, DirectFuel.Direct(t));
        Assert.True(DirectFuel.IsEquipment(t.Deliveries[1]));
        Assert.False(DirectFuel.IsEquipment(new TripDelivery { Equipment = "  " }));

        var allDirect = new Trip { Deliveries = [new TripDelivery { Seq = 1, SubmittedAt = T0, Received = 5000, Equipment = "حفار 7" }] };
        Assert.Null(DirectFuel.TankReceipt(allDirect));     // nothing goes to a tank
        Assert.Equal(5000, DirectFuel.Direct(allDirect));
    }

    [Fact]
    public void Delivery_code_is_six_digits_and_bound_to_its_delivery()
    {
        var d = Guid.NewGuid();
        var code = DeliveryCode.New();
        Assert.Matches("^[0-9]{6}$", code);
        var hash = DeliveryCode.Hash(d, code);
        Assert.DoesNotContain(code, hash);
        Assert.True(DeliveryCode.Matches(d, hash, code));
        Assert.True(DeliveryCode.Matches(d, hash, $" {code} "));
        Assert.False(DeliveryCode.Matches(Guid.NewGuid(), hash, code));   // the same code for another delivery
        Assert.False(DeliveryCode.Matches(d, hash, code == "000000" ? "000001" : "000000"));
        Assert.False(DeliveryCode.Matches(d, null, code));
    }

    [Fact]
    public void Staged_trip_cost_is_the_sum_of_its_stages_billed_or_agreed()
    {
        Guid c1 = Guid.NewGuid(), c2 = Guid.NewGuid();
        var s1 = new TripStage { Seq = 1, CarrierId = c1, Cost = 1500, CostSource = "trip" };
        var s2 = new TripStage { Seq = 2, CarrierId = c2, Cost = 900, CostSource = "tariff" };
        var s3 = new TripStage { Seq = 3, CarrierId = null, Cost = null };   // own fleet, no price
        var none = StageCost.Parts([s2, s1, s3], new Dictionary<Guid, (decimal, bool, string)>());
        Assert.Equal([1, 2, 3], none.Select(p => p.Seq));
        Assert.Equal(2400, none.Sum(p => p.Amount));
        Assert.All(none, p => Assert.False(p.Recorded));

        var billed = StageCost.Parts([s1, s2, s3], new Dictionary<Guid, (decimal, bool, string)> { [s2.Id] = (950m, true, "CB-7") });
        Assert.Equal(2450, billed.Sum(p => p.Amount));
        Assert.True(billed[1].Recorded);
        Assert.Equal("فاتورة CB-7", billed[1].Source);
        Assert.Equal(c2, billed[1].CarrierId);
    }
}
