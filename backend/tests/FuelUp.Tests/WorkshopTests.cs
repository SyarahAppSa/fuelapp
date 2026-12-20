using FuelUp.Domain;
using Xunit;

namespace FuelUp.Tests;

public class WorkshopTests
{
    [Theory]
    [InlineData(WsStage.CheckedIn, WsStage.Estimated, true)]
    [InlineData(WsStage.Estimated, WsStage.AwaitingApproval, true)]
    [InlineData(WsStage.AwaitingApproval, WsStage.Approved, true)]
    [InlineData(WsStage.AwaitingApproval, WsStage.Declined, true)]
    [InlineData(WsStage.Approved, WsStage.InProgress, true)]
    [InlineData(WsStage.InProgress, WsStage.QualityCheck, true)]
    [InlineData(WsStage.QualityCheck, WsStage.InProgress, true)]
    [InlineData(WsStage.QualityCheck, WsStage.Ready, true)]
    [InlineData(WsStage.Ready, WsStage.Delivered, true)]
    [InlineData(WsStage.Declined, WsStage.Delivered, true)]
    [InlineData(WsStage.CheckedIn, WsStage.InProgress, false)]       // no work before the customer approves
    [InlineData(WsStage.Estimated, WsStage.Approved, false)]         // the estimate must be sent first
    [InlineData(WsStage.InProgress, WsStage.Ready, false)]           // no delivery without quality check
    [InlineData(WsStage.InProgress, WsStage.Delivered, false)]
    [InlineData(WsStage.Delivered, WsStage.Cancelled, false)]
    [InlineData(WsStage.Ready, WsStage.Cancelled, true)]
    public void Stage_transitions(WsStage from, WsStage to, bool ok) => Assert.Equal(ok, WorkshopRules.CanMove(from, to));

    [Fact]
    public void Totals_round_lines_then_vat_per_document()
    {
        var lines = new List<WsLine> { new() { Qty = 1.5m, UnitPrice = 133.33m }, new() { Qty = 3, UnitPrice = 0.335m } };
        var (sub, vat, total) = WorkshopRules.Totals(lines, 0.15m);
        Assert.Equal(200.00m, lines[0].Amount);    // 199.995 → 200.00
        Assert.Equal(1.01m, lines[1].Amount);      // 1.005 → 1.01
        Assert.Equal(201.01m, sub);
        Assert.Equal(30.15m, vat);
        Assert.Equal(231.16m, total);
    }

    [Fact]
    public void Margin_counts_revenue_only_when_invoiced()
    {
        var j = new WsJob { Subtotal = 1000, Stage = WsStage.Ready };
        j.Parts = [new WsPartUse { Cost = 300 }]; j.Time = [new WsTime { Cost = 150 }]; j.External = [new WsExternal { Cost = 50 }];
        Assert.Equal((0m, 500m, -500m, (decimal?)null), WorkshopRules.Margin(j));
        j.Stage = WsStage.Delivered; j.InvoiceNo = "WSI-2612-0001";
        Assert.Equal((1000m, 500m, 500m, (decimal?)50.0m), WorkshopRules.Margin(j));
    }
}
