using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>Tariff lookup: validity window, the most specific line wins, mismatching dimensions exclude a line, minimum charge.</summary>
public class TariffMatchTests
{
    private static readonly Guid Cust = Guid.NewGuid(), Other = Guid.NewGuid(), Contract = Guid.NewGuid(), Station = Guid.NewGuid(), Carrier = Guid.NewGuid();
    private static readonly DateOnly D = new(2026, 12, 19);
    private static Tariff T(decimal rate, Guid? customer = null, Guid? contract = null, Guid? station = null, string? product = null, TariffSide side = TariffSide.Sell,
        DateOnly? from = null, DateOnly? to = null, bool active = true, Guid? carrier = null) =>
        new() { Side = side, Rate = rate, CustomerId = customer, ContractId = contract, StationId = station, Product = product, CarrierId = carrier,
            Basis = RateBasis.PerLiter, From = from ?? new(2026, 1, 1), To = to, IsActive = active };
    private static Lane L(Guid? customer = null, Guid? contract = null, Guid? station = null, string? product = "ديزل", TariffSide side = TariffSide.Sell, Guid? carrier = null) =>
        new(side, D, customer, carrier, station, product, null, contract);

    [Fact]
    public void Most_specific_line_wins()
    {
        var general = T(0.10m); var customer = T(0.11m, Cust); var contract = T(0.12m, Cust, Contract); var station = T(0.115m, Cust, null, Station);
        var lines = new[] { general, customer, contract, station };
        Assert.Same(contract, TariffMatch.Find(lines, L(Cust, Contract, Station)));
        Assert.Same(station, TariffMatch.Find(lines, L(Cust, null, Station)));
        Assert.Same(customer, TariffMatch.Find(lines, L(Cust)));
        Assert.Same(general, TariffMatch.Find(lines, L(Other)));
    }

    [Fact]
    public void Line_for_another_customer_or_product_never_applies()
    {
        var lines = new[] { T(0.2m, Other), T(0.3m, null, null, null, "بنزين") };
        Assert.Null(TariffMatch.Find(lines, L(Cust)));
    }

    [Fact]
    public void Product_match_ignores_case_and_spaces()
    {
        var line = T(0.2m, null, null, null, " Diesel ");
        Assert.Same(line, TariffMatch.Find([line], L(product: "diesel")));
    }

    [Fact]
    public void Expired_future_and_inactive_lines_are_ignored()
    {
        var lines = new[] { T(1m, to: new(2026, 12, 18)), T(2m, from: new(2026, 12, 20)), T(3m, active: false) };
        Assert.Null(TariffMatch.Find(lines, L()));
        var edge = T(4m, from: D, to: D);
        Assert.Same(edge, TariffMatch.Find([edge], L()));
    }

    [Fact]
    public void Newest_line_wins_between_equally_specific()
    {
        var old = T(0.1m, Cust, from: new(2026, 1, 1)); var newer = T(0.2m, Cust, from: new(2026, 6, 1));
        Assert.Same(newer, TariffMatch.Find([old, newer], L(Cust)));
    }

    [Fact]
    public void Sides_never_mix()
    {
        var buy = T(0.07m, side: TariffSide.Buy, carrier: Carrier);
        Assert.Null(TariffMatch.Find([buy], L()));
        Assert.Same(buy, TariffMatch.Find([buy], L(side: TariffSide.Buy, carrier: Carrier)));
        Assert.Null(TariffMatch.Find([buy], L(side: TariffSide.Buy, carrier: Guid.NewGuid())));
    }

    [Theory]
    [InlineData(RateBasis.PerLiter, 0.12, 20000, 2, null, 2400)]
    [InlineData(RateBasis.PerTrip, 1200, 20000, 2, null, 2400)]
    [InlineData(RateBasis.PerTrip, 1200, 20000, 0, null, 1200)]
    [InlineData(RateBasis.PerLiter, 0.05, 1000, 1, 300.0, 300)]
    [InlineData(RateBasis.PerLiter, 0.05, 1000, 2, 300.0, 600)]
    [InlineData(RateBasis.PerLiter, 0.12345, 1000, 1, null, 123.45)]
    [InlineData(RateBasis.PerLiter, 0.0333, 1500, 1, null, 49.95)]
    public void Price_by_basis_with_minimum_charge(RateBasis b, double rate, double qty, int trips, double? min, double expected) =>
        Assert.Equal((decimal)expected, TariffMatch.Price(b, (decimal)rate, (decimal)qty, trips, (decimal?)min));
}
