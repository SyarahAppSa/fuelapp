using FuelUp.Domain;

namespace FuelUp.Api;

/// <summary>
/// Read-only aggregations of the dashboard board (لوحة التحكم) on the period's fill operations (trips loaded in the period, cancelled excluded,
/// KSA days), so every series adds up to the period cards and opens the same records in the fill-operations report.
/// </summary>
public static class DashboardBoard
{
    public record SeriesPoint(string Key, decimal Loaded, decimal Delivered, int Operations);
    public record DriverStatusRow(Guid Id, int Running, int AwaitingApproval, int UnderReview, int Approved, int Total);

    /// <summary>Periods up to this many days are drawn day by day; longer ones month by month.</summary>
    public const int MaxDailyDays = 62;

    /// <summary>
    /// Loaded and delivered litres per KSA day (or per month for long periods) on the loading date, every day / month of the period present
    /// (zero when nothing was loaded), so the line has no gaps. Delivered is counted on the loading date of its trip, like the period cards.
    /// </summary>
    public static (string By, List<SeriesPoint> Points) Series(IEnumerable<(Trip t, Reconciliation c)> ops, DateOnly from, DateOnly to)
    {
        var daily = to.DayNumber - from.DayNumber + 1 <= MaxDailyDays;
        string Key(DateOnly d) => daily ? d.ToString("yyyy-MM-dd") : d.ToString("yyyy-MM");
        var by = ops.Where(x => x.t.Loading != null).GroupBy(x => Key(Ksa.Day(x.t.Loading!.At)))
            .ToDictionary(g => g.Key, g => (loaded: g.Sum(x => x.t.Loading!.Qty), delivered: g.Sum(x => x.c.Delivered ?? 0), n: g.Count()));
        var keys = new List<string>();
        if (from <= to)
            for (var d = daily ? from : new DateOnly(from.Year, from.Month, 1); d <= to; d = daily ? d.AddDays(1) : d.AddMonths(1)) keys.Add(Key(d));
        return (daily ? "day" : "month", keys.Select(k => by.TryGetValue(k, out var v) ? new SeriesPoint(k, v.loaded, v.delivered, v.n) : new SeriesPoint(k, 0, 0, 0)).ToList());
    }

    /// <summary>
    /// Drivers × trip status of the period's operations (cross-tab with totals): running (loaded → unloading), awaiting approval, under review,
    /// approved. Each row is the driver's operations in the fill-operations report filtered by that driver.
    /// </summary>
    public static List<DriverStatusRow> DriverStatus(IEnumerable<Trip> ops) =>
        ops.GroupBy(t => t.DriverId).Select(g => new DriverStatusRow(g.Key,
            g.Count(t => TripPhases.IsRunningStatus(t.Status)), g.Count(t => t.Status == TripStatus.AwaitingApproval),
            g.Count(t => t.Status == TripStatus.UnderReview), g.Count(t => t.Status == TripStatus.Approved), g.Count())).ToList();
}
