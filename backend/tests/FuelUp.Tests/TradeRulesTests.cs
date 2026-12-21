using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>«التجارة واللوجستيات» rules: storage fees with free days, transaction profit, pipeline weighting, clearance stages, shipment status.</summary>
public class TradeRulesTests
{
    private static DateOnly D(int day) => new(2026, 12, day);

    // ── storage ──

    [Fact]
    public void Free_days_run_from_the_gate_in_day()
    {
        // in on the 1st with 5 free days → charged from the 6th; out on the 10th → 6..10 = 5 days
        Assert.Equal(5, StorageRules.ChargeableDays(D(1), D(10), 5, D(1), D(31)));
        // out within the free days → nothing
        Assert.Equal(0, StorageRules.ChargeableDays(D(1), D(5), 5, D(1), D(31)));
        // still in the yard: up to the run day
        Assert.Equal(15, StorageRules.ChargeableDays(D(1), null, 5, D(1), D(20)));
        // no free days: the gate-in day counts
        Assert.Equal(1, StorageRules.ChargeableDays(D(3), D(3), 0, D(1), D(31)));
    }

    [Fact]
    public void Periodic_billing_never_counts_a_day_twice()
    {
        // first run to the 15th, second from the 16th to the 31st; together = one run over the whole stay
        var first = StorageRules.ChargeableDays(D(1), null, 5, D(1), D(15));
        var second = StorageRules.ChargeableDays(D(1), D(25), 5, D(16), D(31));
        Assert.Equal(10, first);
        Assert.Equal(10, second);
        Assert.Equal(StorageRules.ChargeableDays(D(1), D(25), 5, D(1), D(31)), first + second);
        // a run that starts inside the free days only charges after them
        Assert.Equal(0, StorageRules.ChargeableDays(D(10), null, 7, D(10), D(16)));
        Assert.Equal(1, StorageRules.ChargeableDays(D(10), null, 7, D(10), D(17)));
    }

    [Fact]
    public void Storage_fee_is_rate_times_quantity_times_days()
    {
        var r = new StorageRate { Unit = StorageUnit.Pallet, PerDay = 4.5m, FreeDays = 7 };
        Assert.Equal(4.5m * 24 * 3, StorageRules.StayFee(r, 24, D(1), D(10)));
        Assert.Equal(0m, StorageRules.StayFee(r, 24, D(1), D(7)));
        Assert.Equal(250m, StorageRules.Fee(50, 1, 5));
        Assert.Equal(1, StorageRules.DaysStored(D(4), D(4)));
        Assert.Equal(10, StorageRules.DaysStored(D(1), D(10)));
    }

    [Fact]
    public void Capacity_slots_by_unit()
    {
        Assert.Equal(1m, StorageRules.Slots(StorageUnit.Container20, 1));
        Assert.Equal(2m, StorageRules.Slots(StorageUnit.Container40, 1));
        Assert.Equal(24m, StorageRules.Slots(StorageUnit.Pallet, 24));
        var c = new StorageContract { Rates = [new StorageRate { Unit = StorageUnit.Container40, PerDay = 50 }] };
        Assert.NotNull(StorageRules.RateFor(c, StorageUnit.Container40));
        Assert.Null(StorageRules.RateFor(c, StorageUnit.Ton));
        Assert.Null(StorageRules.RateFor(null, StorageUnit.Ton));
    }

    // ── transaction profit ──

    private static TradeCharge Ch(ChargeSide s, decimal amount, ChargeStatus st = ChargeStatus.Open) => new() { Side = s, Amount = amount, Status = st };

    [Fact]
    public void Profit_is_services_less_costs_and_disbursements_are_never_profit()
    {
        var p = TradeMath.Profit([
            Ch(ChargeSide.Revenue, 1500, ChargeStatus.Invoiced), Ch(ChargeSide.Revenue, 700, ChargeStatus.Invoiced), Ch(ChargeSide.Revenue, 300),
            Ch(ChargeSide.Cost, 900), Ch(ChargeSide.Disbursement, 4800, ChargeStatus.Invoiced), Ch(ChargeSide.Disbursement, 200),
            Ch(ChargeSide.Revenue, 9999, ChargeStatus.Void),
        ]);
        Assert.Equal(2500m, p.Revenue);
        Assert.Equal(900m, p.Cost);
        Assert.Equal(1600m, p.Profit);
        Assert.Equal(64m, p.MarginPct);
        Assert.Equal(5000m, p.Disbursements);
        Assert.Equal(4800m, p.Recovered);
        Assert.Equal(200m, p.Unrecovered);
        Assert.Equal(2200m, p.Invoiced);
        Assert.Equal(300m, p.Uninvoiced);
        Assert.Null(TradeMath.Profit([Ch(ChargeSide.Cost, 100)]).MarginPct);
    }

    [Fact]
    public void Invoice_totals_keep_vat_off_disbursements()
    {
        var lines = new List<TradeInvoiceLine>
        {
            TradeMath.Line(1, "customs.clearance", "أتعاب", 1, 1500, true, false, 0.15m),
            TradeMath.Line(2, "customs.clearance", "مناولة", 2, 350, true, false, 0.15m),
            TradeMath.Line(3, "customs.disbursement", "رسوم جمركية", 1, 4800, true, true, 0.15m),
            TradeMath.Line(4, "shipping.freight", "شحن دولي", 1, 1000, false, false, 0.15m),
        };
        var (net, vat, pass, total) = TradeMath.Totals(lines);
        Assert.Equal(3200m, net);
        Assert.Equal(330m, vat);
        Assert.Equal(4800m, pass);
        Assert.Equal(8330m, total);
        Assert.Equal(0m, lines[2].Vat);
    }

    // ── CRM ──

    [Fact]
    public void Pipeline_weighting_and_rates()
    {
        Assert.Equal(30000m, CrmRules.Weighted(120000, 25, OppStage.Qualification));
        Assert.Equal(120000m, CrmRules.Weighted(120000, 10, OppStage.Won));
        Assert.Equal(0m, CrmRules.Weighted(120000, 90, OppStage.Lost));
        Assert.Equal(100m, CrmRules.Weighted(100, 150, OppStage.Negotiation));
        Assert.Equal(33.3m, CrmRules.Rate(1, 3));
        Assert.Null(CrmRules.Rate(0, 0));
        Assert.Equal(75m, CrmRules.WinRate(3, 1));
        Assert.Null(CrmRules.WinRate(0, 0));
        Assert.Equal(50, CrmRules.DefaultProbability[OppStage.Proposal]);
    }

    [Fact]
    public void Complaint_sla_breach()
    {
        var opened = new DateTimeOffset(2026, 12, 1, 8, 0, 0, TimeSpan.Zero);
        var due = CrmRules.SlaDue(opened, 8);
        Assert.Equal(opened.AddHours(8), due);
        Assert.False(CrmRules.Breached(due, opened.AddHours(7), opened.AddDays(3)));
        Assert.True(CrmRules.Breached(due, opened.AddHours(9), opened.AddDays(3)));
        Assert.True(CrmRules.Breached(due, null, opened.AddHours(9)));
        Assert.False(CrmRules.Breached(due, null, opened.AddHours(2)));
    }

    // ── customs and shipping ──

    [Fact]
    public void Clearance_stages_move_forward_only()
    {
        Assert.Null(ClearanceRules.CanMove(ClearanceStage.DocsReceived, ClearanceStage.DeclarationFiled));
        Assert.Null(ClearanceRules.CanMove(ClearanceStage.DeclarationFiled, ClearanceStage.DutiesPaid)); // no inspection
        Assert.NotNull(ClearanceRules.CanMove(ClearanceStage.Released, ClearanceStage.Inspection));
        Assert.NotNull(ClearanceRules.CanMove(ClearanceStage.Delivered, ClearanceStage.Cancelled));
        Assert.Null(ClearanceRules.CanMove(ClearanceStage.Inspection, ClearanceStage.Cancelled));
        Assert.NotNull(ClearanceRules.CanMove(ClearanceStage.DocsReceived, ClearanceStage.Released)); // the declaration is never skipped
        Assert.NotNull(ClearanceRules.CanMove(ClearanceStage.DutiesPaid, ClearanceStage.Delivered)); // no delivery before release
        Assert.Null(ClearanceRules.CanMove(ClearanceStage.DeclarationFiled, ClearanceStage.Released)); // inspection and duties may be skipped
        var t = new ClearanceTxn();
        Assert.NotNull(ClearanceRules.Requires(ClearanceStage.DeclarationFiled, t, true));
        t.DeclarationNo = "DEC-1";
        Assert.NotNull(ClearanceRules.Requires(ClearanceStage.DeclarationFiled, t, false));
        Assert.Null(ClearanceRules.Requires(ClearanceStage.DeclarationFiled, t, true));
        t.Containers = [new CargoUnit { No = "A", Size = "40" }, new CargoUnit { No = "B", Size = "20" }];
        Assert.Equal(2m, ClearanceRules.QtyFor(AgreementBasis.PerContainer, t));
        Assert.Equal(1m, ClearanceRules.QtyFor(AgreementBasis.PerPackage, t));
    }

    [Fact]
    public void Shipment_status_follows_the_furthest_actual_milestone()
    {
        Assert.Equal(ShipmentStatus.Draft, ShippingRules.Derive(ShipmentStatus.Draft, []));
        Assert.Equal(ShipmentStatus.Booked, ShippingRules.Derive(ShipmentStatus.Draft, [MilestoneCode.BookingConfirmed]));
        Assert.Equal(ShipmentStatus.InTransit, ShippingRules.Derive(ShipmentStatus.Booked, [MilestoneCode.BookingConfirmed, MilestoneCode.Departed]));
        Assert.Equal(ShipmentStatus.Arrived, ShippingRules.Derive(ShipmentStatus.InTransit, [MilestoneCode.Departed, MilestoneCode.Discharged]));
        Assert.Equal(ShipmentStatus.Delivered, ShippingRules.Derive(ShipmentStatus.Arrived, [MilestoneCode.Delivered]));
        Assert.Equal(ShipmentStatus.Cancelled, ShippingRules.Derive(ShipmentStatus.Cancelled, [MilestoneCode.Delivered]));
        Assert.Equal(3m, ShippingRules.Teu([new CargoUnit { Size = "40" }, new CargoUnit { Size = "20" }, new CargoUnit { Size = "LCL" }]));
    }
}
