using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>«لوحة عملي»: Arabic folding of the unified search, the order-documents rule and the derivation of the next step / owner.</summary>
public class WorkRulesTests
{
    [Theory]
    [InlineData("أحمد", "احمد")]
    [InlineData("إبراهيم", "ابراهيم")]
    [InlineData("آل سعود", "السعود")]
    [InlineData("مؤسسة", "مؤسسه")]
    [InlineData("مصطفى", "مصطفي")]
    [InlineData("الجـــبيل", "الجبيل")]
    [InlineData("مُحَمَّد", "محمد")]
    [InlineData("SO-٢٦١٢-٠٠٠١", "so-2612-0001")]
    [InlineData("۱۲۳۴", "1234")]
    [InlineData("ر ط أ 4821", "رطا4821")]
    [InlineData("PO-Wb-0001", "po-wb-0001")]
    public void Normalize_folds_letters_digits_tatweel_diacritics_and_spaces(string input, string expected) => Assert.Equal(expected, ArabicText.Normalize(input));

    [Fact]
    public void Same_folding_both_ways_and_sql_arguments_line_up()
    {
        Assert.Equal(ArabicText.Normalize("أمر الشراء"), ArabicText.Normalize("امر الشراء"));
        Assert.Equal(ArabicText.Normalize("الدمام"), ArabicText.Normalize("الـدمام"));
        // translate(): every mapped character has its counterpart at the same position; the rest of From is deleted
        Assert.True(ArabicText.SqlFrom.Length > ArabicText.SqlTo.Length);
        for (var i = 0; i < ArabicText.SqlTo.Length; i++)
            Assert.Equal(ArabicText.SqlTo[i].ToString(), ArabicText.Normalize(ArabicText.SqlFrom[i].ToString()));
        foreach (var ch in ArabicText.SqlFrom[ArabicText.SqlTo.Length..]) Assert.Equal("", ArabicText.Normalize(ch.ToString()));
        Assert.Equal("%ab%", ArabicText.Contains("a%b_"));
        Assert.True(ArabicText.IsPhoneSuffix(ArabicText.Normalize("٤٥٦٧")));
        Assert.False(ArabicText.IsPhoneSuffix("456"));
    }

    private static readonly DateTimeOffset Since = new(2026, 12, 17, 0, 0, 0, TimeSpan.Zero);

    [Fact]
    public void Default_policy_requires_the_purchase_order_for_both_types_from_its_start()
    {
        var p = OrderDocPolicy.Default(Since);
        foreach (var type in new[] { OrderType.Transport, OrderType.TransportAndSupply })
        {
            var miss = p.Missing(type, Since.AddHours(1), []);
            Assert.Single(miss);
            Assert.Equal("أمر الشراء من العميل", miss[0].Name);
            Assert.Empty(p.Missing(type, Since.AddHours(1), [OrderDocPolicy.PurchaseOrder]));
            Assert.Empty(p.Missing(type, Since.AddHours(-1), []));   // orders created before the rule are never blocked
        }
        Assert.Equal("«أمر الشراء من العميل»", OrderDocPolicy.MissingText(p.Missing(OrderType.Transport, Since, ["other"])));
        Assert.False(p.Overridable);
    }

    [Fact]
    public void Policy_round_trips_and_bad_values_fall_back_or_are_refused()
    {
        var p = OrderDocPolicy.Default(Since) with { Overridable = true };
        var back = OrderDocPolicy.Parse(p.ToJson());
        Assert.Equal(p.Since, back.Since);
        Assert.True(back.Overridable);
        Assert.Equal(p.Required[0].Types, back.Required[0].Types);
        Assert.Single(OrderDocPolicy.Parse("{not json").Required);
        Assert.Null(OrderDocPolicy.Problem(p));
        Assert.NotNull(OrderDocPolicy.Problem(p with { Required = [new("PO X", "أمر", [OrderType.Transport])] }));
        Assert.NotNull(OrderDocPolicy.Problem(p with { Required = [new("po", "أمر الشراء", [])] }));
        Assert.NotNull(OrderDocPolicy.Problem(p with { Required = [new("po", "أمر الشراء", [OrderType.Transport]), new("po", "مكرر", [OrderType.Transport])] }));
    }

    [Fact]
    public void Order_step_moves_from_missing_document_to_dispatch_to_close()
    {
        Assert.Equal(WorkRules.OrderDocMissing, WorkRules.OrderStep(OrderStatus.New, 20000, 1, false, false));
        Assert.Equal(WorkRules.OrderDispatch, WorkRules.OrderStep(OrderStatus.New, 20000, 0, false, false));          // document attached → dispatcher
        Assert.Equal(WorkRules.OrderDispatch, WorkRules.OrderStep(OrderStatus.InProgress, 10000, 0, true, false));    // second truck still to dispatch
        Assert.Null(WorkRules.OrderStep(OrderStatus.InProgress, 0, 0, false, false));                                  // waiting for its trips
        Assert.Equal(WorkRules.OrderLate, WorkRules.OrderStep(OrderStatus.InProgress, 0, 0, true, false));
        Assert.Null(WorkRules.OrderStep(OrderStatus.Delivered, 0, 0, false, false));                                   // trips not approved yet
        Assert.Equal(WorkRules.OrderClose, WorkRules.OrderStep(OrderStatus.Delivered, 0, 0, false, true));
        Assert.Null(WorkRules.OrderStep(OrderStatus.Closed, 20000, 1, true, false));
        Assert.Null(WorkRules.OrderStep(OrderStatus.Cancelled, 20000, 1, true, false));
    }

    [Fact]
    public void Trip_step_leaves_approval_to_the_fill_report_when_it_carries_it()
    {
        Assert.Equal(WorkRules.TripApproval, WorkRules.TripStep(TripStatus.AwaitingApproval, TripPhases.Awaiting, null));
        Assert.Null(WorkRules.TripStep(TripStatus.AwaitingApproval, TripPhases.Awaiting, FillReportStatus.Submitted));
        Assert.Null(WorkRules.TripStep(TripStatus.UnderReview, TripPhases.Awaiting, FillReportStatus.NeedsReview));
        Assert.Equal(WorkRules.TripApproval, WorkRules.TripStep(TripStatus.UnderReview, TripPhases.Stale, FillReportStatus.Returned));
        Assert.Equal(WorkRules.TripStale, WorkRules.TripStep(TripStatus.WaitingLoad, TripPhases.Stale, null));
        Assert.Null(WorkRules.TripStep(TripStatus.EnRoute, TripPhases.Running, null));
    }

    [Fact]
    public void Next_actor_of_an_order_names_the_role_and_the_step()
    {
        var none = new List<(string, TripStatus, string?)>();
        Assert.Equal(WorkRules.OrderOwner, WorkRules.ForOrder(OrderStatus.New, 20000, ["أمر الشراء من العميل"], none, false)!.Role);
        Assert.Contains("«أمر الشراء من العميل»", WorkRules.ForOrder(OrderStatus.New, 20000, ["أمر الشراء من العميل"], none, false)!.Action);
        Assert.Equal("مسؤول التوزيع والإسناد: إسناد 20,000 لتر", WorkRules.ForOrder(OrderStatus.New, 20000, [], none, false)!.ToString());
        var running = new List<(string, TripStatus, string?)> { ("FU-2612-0007", TripStatus.EnRoute, "سالم العتيبي") };
        var n = WorkRules.ForOrder(OrderStatus.InProgress, 10000, [], running, false)!;
        Assert.Equal((WorkRules.DriverRole, "سالم العتيبي"), (n.Role, n.User));
        Assert.Contains("FU-2612-0007", n.Action);
        var review = new List<(string, TripStatus, string?)> { ("FU-1", TripStatus.UnderReview, "x") };
        Assert.Equal(WorkRules.Approver, WorkRules.ForOrder(OrderStatus.InProgress, 0, [], review, false)!.Role);
        Assert.Equal(WorkRules.OrderOwner, WorkRules.ForOrder(OrderStatus.Delivered, 0, [], [("FU-1", TripStatus.Approved, "x")], false)!.Role);
        Assert.Null(WorkRules.ForOrder(OrderStatus.Closed, 0, [], none, false));
    }

    [Fact]
    public void Next_actor_of_a_trip()
    {
        Assert.Equal((WorkRules.DriverRole, "سالم"), (WorkRules.ForTrip(TripStatus.WaitingLoad, "سالم", null, false)!.Role, WorkRules.ForTrip(TripStatus.WaitingLoad, "سالم", null, false)!.User));
        Assert.Equal(WorkRules.Approver, WorkRules.ForTrip(TripStatus.AwaitingApproval, "سالم", FillReportStatus.Submitted, false)!.Role);
        Assert.Contains("تقرير التعبئة", WorkRules.ForTrip(TripStatus.UnderReview, "سالم", FillReportStatus.Returned, false)!.Action);
        Assert.Contains("تأكيد", WorkRules.ForTrip(TripStatus.EnRoute, "سالم", null, true)!.Action);
        Assert.Null(WorkRules.ForTrip(TripStatus.Approved, "سالم", FillReportStatus.Approved, false));
    }

    [Fact]
    public void Every_kind_has_an_arabic_label_and_overdue_high_items_come_first()
    {
        foreach (var k in new[] { WorkRules.OrderDocMissing, WorkRules.OrderDispatch, WorkRules.TruckNotReady, WorkRules.CustodyAccept, WorkRules.DocExpiring, WorkRules.WorkOrderOpen })
            Assert.NotEqual(k, WorkRules.Label(k));
        Assert.True(WorkRules.Rank(true, WorkRules.Low) < WorkRules.Rank(false, WorkRules.High));
        Assert.True(WorkRules.Rank(false, WorkRules.High) < WorkRules.Rank(false, WorkRules.Medium));
    }
}
