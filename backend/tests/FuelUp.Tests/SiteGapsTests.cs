using FuelUp.Domain;
using Xunit;

namespace FuelUp.Tests;

/// <summary>«نواقص المواقع»: equipment consumption rate and anomalies, returnables balance and suggested charge, module flags, import helpers.</summary>
public class SiteGapsTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 1, 8, 0, 0, TimeSpan.FromHours(3));
    private static EquipmentRules.Reading R(int hour, decimal liters, decimal? meter) => new(Guid.NewGuid(), T0.AddHours(hour), liters, meter, Guid.Empty, null, null, null);

    [Fact]
    public void Rate_is_litres_over_meter_advance_since_the_previous_reading()
    {
        var a = EquipmentRules.Analyse([R(0, 200, 100), R(24, 300, 110), R(48, 150, 115)], 30);
        Assert.Equal(650, a.Liters);
        Assert.Equal(3, a.Times);
        Assert.Equal(100, a.MeterFrom); Assert.Equal(115, a.MeterTo); Assert.Equal(15, a.Span);
        Assert.Equal(30, a.Intervals[1].Rate);           // 300 L over 10 h
        Assert.Equal(30, a.Intervals[2].Rate);           // 150 L over 5 h
        Assert.Equal(30, a.Rate);                         // (300 + 150) / 15; the first fill has no previous reading
        Assert.Null(a.Intervals[0].Rate);
        Assert.Equal(0, a.Anomalies);
    }

    [Fact]
    public void Anomalies_meter_back_meter_still_and_above_norm()
    {
        var a = EquipmentRules.Analyse([R(0, 100, 100), R(1, 50, 100), R(2, 400, 105), R(3, 20, 90), R(4, 60, 107)], 30);
        Assert.Equal("meter-still", a.Intervals[1].AnomalyCode);
        Assert.Equal("above-norm", a.Intervals[2].AnomalyCode);   // 80 L/h > 30 × 1.15
        Assert.Equal("meter-back", a.Intervals[3].AnomalyCode);
        Assert.Equal(105, a.Intervals[4].MeterFrom);               // a reading that went back is not the new base
        Assert.Equal(30, a.Intervals[4].Rate);
        Assert.Equal(3, a.Anomalies);
    }

    [Fact]
    public void Within_tolerance_is_not_an_anomaly_and_no_norm_never_flags()
    {
        Assert.Equal(0, EquipmentRules.Analyse([R(0, 10, 0), R(1, 34, 1)], 30).Anomalies);   // 34 ≤ 34.5
        Assert.Equal(1, EquipmentRules.Analyse([R(0, 10, 0), R(1, 35, 1)], 30).Anomalies);
        Assert.Equal(0, EquipmentRules.Analyse([R(0, 10, 0), R(1, 999, 1)], null).Anomalies);
        Assert.Equal(30m, EquipmentRules.TypeNorm("مولد", MeterType.Hours));
        Assert.Null(EquipmentRules.TypeNorm("مولد", MeterType.Km));
        Assert.Equal(0.45m, EquipmentRules.TypeNorm("شاحنة", MeterType.Km));
    }

    [Fact]
    public void Returnables_outstanding_days_late_and_suggested_charge()
    {
        var c = new ReturnableRules.Counts(10, 6, 1, 1);
        Assert.Equal(2, c.Outstanding);
        var today = new DateOnly(2026, 12, 19);
        Assert.Equal(5, ReturnableRules.DaysLate(new DateOnly(2026, 12, 14), 2, today));
        Assert.Equal(0, ReturnableRules.DaysLate(new DateOnly(2026, 12, 14), 0, today));   // all back: not late
        Assert.Equal(0, ReturnableRules.DaysLate(null, 2, today));
        var b = new ReturnableBatch { UnitValue = 450, LateFeePerDay = 2, DueBack = new DateOnly(2026, 12, 14) };
        Assert.Equal(450 * 2 + 2 * 2 * 5, ReturnableRules.SuggestedCharge(b, c, today));
        var moves = new[] { (ReturnableMoveType.Delivered, 10), (ReturnableMoveType.Returned, 4), (ReturnableMoveType.Returned, 2), (ReturnableMoveType.Lost, 1) }
            .Select(x => new ReturnableMovement { Type = x.Item1, Qty = x.Item2 });
        Assert.Equal(new ReturnableRules.Counts(10, 6, 1, 0), ReturnableRules.Of(moves));
    }

    [Fact]
    public void Modules_default_on_and_unknown_keys()
    {
        var c = new Company();
        Assert.All(Modules.All, m => Assert.True(Modules.IsOn(c, m.Key)));
        c.DisabledModules.Add(Modules.Returnables);
        Assert.False(Modules.IsOn(c, Modules.Returnables));
        Assert.True(Modules.IsOn(c, Modules.Logistics));
        Assert.Null(Modules.Find("teleport"));
        Assert.Contains("غير مفعّلة", new ModuleDisabledException(Modules.Returnables).Message);
    }

    [Fact]
    public void Import_dates_and_keys()
    {
        Assert.Equal(new DateOnly(2026, 12, 21), OrderImportRules.ParseDate("21/12/2026"));
        Assert.Equal(new DateOnly(2026, 12, 21), OrderImportRules.ParseDate("2026-12-21"));
        Assert.Null(OrderImportRules.ParseDate("غدًا"));
        Assert.Equal(OrderImportRules.Key("  مصنع   الدمام "), OrderImportRules.Key("مصنع الدمام"));
    }
}
