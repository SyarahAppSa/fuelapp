namespace FuelUp.Api;

/// <summary>
/// The «ملخص» band above the main lists (orders, trips, fill reports, loading documentation): aggregates of the SAME records the list
/// filters select (the status / phase filter left out, so the status split stays whole), returned only when the list is asked with
/// <c>insights=true</c>. Read-only, computed with the list's own rules so every number equals the records its filter opens.
/// </summary>
public static class ListInsights
{
    public record Point(string Key, decimal Value, decimal Value2 = 0);
    public record Ranked(string Id, string Label, decimal Value);
    public record Window(DateOnly From, DateOnly To);

    /// <summary>Longest daily series drawn in a band card.</summary>
    public const int MaxDays = 62;
    /// <summary>Days shown when the list has no period: the last two weeks.</summary>
    public const int DefaultDays = 14;

    /// <summary>The days of the daily card: the list's period (its last <see cref="MaxDays"/> days, never past today), or the last two weeks.</summary>
    public static Window DaysOf(DateOnly? from, DateOnly? to)
    {
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        var t = to is { } x && x < today ? x : today;
        var f = from ?? t.AddDays(1 - DefaultDays);
        if (f > t) f = t;
        if (t.DayNumber - f.DayNumber + 1 > MaxDays) f = t.AddDays(1 - MaxDays);
        return new(f, t);
    }

    /// <summary>One point per KSA day of the window (zero when nothing happened), so the chart has no gaps.</summary>
    public static List<Point> Daily<T>(IEnumerable<T> items, Func<T, DateTimeOffset?> at, Window w, Func<IEnumerable<T>, decimal> value, Func<IEnumerable<T>, decimal>? value2 = null)
    {
        var by = items.Select(i => (i, d: at(i))).Where(x => x.d != null).Select(x => (x.i, day: Ksa.Day(x.d!.Value)))
            .Where(x => x.day >= w.From && x.day <= w.To).GroupBy(x => x.day).ToDictionary(g => g.Key, g => g.Select(x => x.i).ToList());
        var list = new List<Point>();
        for (var d = w.From; d <= w.To; d = d.AddDays(1))
            list.Add(by.TryGetValue(d, out var g) ? new Point(d.ToString("yyyy-MM-dd"), value(g), value2?.Invoke(g) ?? 0) : new Point(d.ToString("yyyy-MM-dd"), 0));
        return list;
    }
}
