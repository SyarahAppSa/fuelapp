using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>«الموارد البشرية والرواتب»: leave accrual, sick pay tiers, GOSI, overtime, lateness, payroll month, deduction limit, loans, gratuity, IBAN.</summary>
public class HrRulesTests
{
    private static readonly HrPolicy P = new();
    private static DateOnly D(int y, int m, int d) => new(y, m, d);
    private static SalaryStructure Sal(decimal basic, decimal housing = 0, decimal transport = 0, params SalaryItem[] allowances) =>
        new() { Basic = basic, Housing = housing, Transport = transport, Allowances = allowances.ToList() };

    // ── leave ──

    [Fact]
    public void Annual_leave_accrues_21_days_a_year_then_30_after_five_years()
    {
        var hire = D(2020, 1, 1);
        Assert.Equal(21m, HrRules.AnnualEntitlement(hire, D(2024, 12, 31), P));
        Assert.Equal(30m, HrRules.AnnualEntitlement(hire, D(2025, 1, 1), P));
        Assert.Equal(21.00m, HrRules.AccruedAnnual(hire, hire, D(2020, 12, 30), P));          // 365 days
        Assert.Equal(0m, HrRules.AccruedAnnual(hire, hire, D(2019, 12, 31), P));
        Assert.Equal(Math.Round(31 * 21m / 365, 2), HrRules.AccruedAnnual(hire, hire, D(2020, 1, 31), P));
        // the year that crosses the fifth anniversary mixes both rates
        var y5 = HrRules.AccruedAnnual(hire, D(2024, 7, 1), D(2025, 6, 30), P);
        Assert.Equal(Math.Round(184 * 21m / 365 + 181 * 30m / 365, 2), y5);
    }

    [Fact]
    public void Accrual_starts_at_hire_even_if_the_opening_date_is_earlier()
    {
        var hire = D(2026, 3, 1);
        Assert.Equal(HrRules.AccruedAnnual(hire, hire, D(2026, 3, 31), P), HrRules.AccruedAnnual(hire, D(2025, 1, 1), D(2026, 3, 31), P));
    }

    [Fact]
    public void Sick_leave_full_pay_for_30_days_three_quarters_for_60_then_unpaid()
    {
        Assert.Equal(1m, HrRules.SickPayShare(0));
        Assert.Equal(1m, HrRules.SickPayShare(29));
        Assert.Equal(0.75m, HrRules.SickPayShare(30));
        Assert.Equal(0.75m, HrRules.SickPayShare(89));
        Assert.Equal(0m, HrRules.SickPayShare(90));
        Assert.Equal((5, 10, 0), HrRules.SickSplit(25, 15));
        Assert.Equal((0, 5, 3), HrRules.SickSplit(85, 8));
    }

    // ── GOSI and overtime ──

    [Fact]
    public void Gosi_saudi_on_basic_plus_housing_with_ceiling_and_floor()
    {
        var (b, e, r) = HrRules.Gosi(8000, 2000, true, P);
        Assert.Equal(10000m, b); Assert.Equal(975m, e); Assert.Equal(1175m, r);
        var (b2, e2, _) = HrRules.Gosi(50000, 10000, true, P);
        Assert.Equal(45000m, b2); Assert.Equal(4387.5m, e2);
        Assert.Equal(1500m, HrRules.Gosi(1000, 0, true, P).Base);
    }

    [Fact]
    public void Gosi_non_saudi_employer_hazards_only()
    {
        var (b, e, r) = HrRules.Gosi(3000, 750, false, P);
        Assert.Equal(3750m, b); Assert.Equal(0m, e); Assert.Equal(75m, r);
        var basicOnly = P with { GosiIncludesHousing = false };
        Assert.Equal(3000m, HrRules.Gosi(3000, 750, false, basicOnly).Base);
    }

    [Fact]
    public void Overtime_rate_is_hourly_wage_plus_half_basic_hourly()
    {
        // fixed 4800 / 240 h = 20; basic 3000 / 240 = 12.5 → 20 + 6.25 = 26.25
        Assert.Equal(26.25m, HrRules.OvertimeHourRate(3000, 4800, P));
        Assert.Equal(18.75m, HrRules.OvertimeHourRate(3000, 4800, P with { OvertimeMethod = "basic150" }));
    }

    [Fact]
    public void Day_lateness_beyond_grace_counts_fully_and_short_overtime_is_ignored()
    {
        var shift = new WorkShift { Start = new(8, 0), End = new(17, 0), BreakMinutes = 60, GraceMinutes = 15 };
        var day = new DateTime(2026, 12, 17);
        Assert.Equal((HrDayStatus.Present, 530, 0, 0), HrRules.Day(day.AddHours(8).AddMinutes(10), day.AddHours(17), shift, true));
        Assert.Equal((HrDayStatus.Late, 510, 30, 0), HrRules.Day(day.AddHours(8).AddMinutes(30), day.AddHours(17), shift, true));
        Assert.Equal(0, HrRules.Day(day.AddHours(8), day.AddHours(17).AddMinutes(10), shift, true).Overtime);
        Assert.Equal(60, HrRules.Day(day.AddHours(8), day.AddHours(18), shift, true).Overtime);
        Assert.Equal(HrDayStatus.Absent, HrRules.Day(null, null, shift, true).Status);
        Assert.Equal(HrDayStatus.Off, HrRules.Day(null, null, shift, false).Status);
        Assert.Equal(240, HrRules.Day(day.AddHours(8), day.AddHours(12), shift, false).Overtime);   // rest day: all overtime
    }

    // ── payroll month ──

    private static HrRules.PayInput Month(SalaryStructure s, bool saudi = true, DateOnly? hire = null, DateOnly? last = null) => new()
    {
        PeriodFrom = D(2026, 11, 1), PeriodTo = D(2026, 11, 30), Hire = hire ?? D(2020, 1, 1), LastDay = last, IsSaudi = saudi, Salary = s,
    };

    [Fact]
    public void Full_month_gross_gosi_and_net()
    {
        var r = HrRules.Calculate(Month(Sal(8000, 2000, 800, new SalaryItem("بدل اتصال", 200))), P);
        Assert.Equal(30, r.PaidDays);
        Assert.Equal(11000m, r.Gross);
        Assert.Equal(975m, r.GosiEmployee);
        Assert.Equal(1175m, r.GosiEmployer);
        Assert.Equal(10025m, r.Net);
        Assert.Equal(r.Gross - r.TotalDeductions, r.Net);
    }

    [Fact]
    public void Joiner_mid_month_is_paid_pro_rata_on_30_days()
    {
        var r = HrRules.Calculate(Month(Sal(6000), hire: D(2026, 11, 16)), P);
        Assert.Equal(15, r.PaidDays);
        Assert.Equal(3000m, r.Basic);
        Assert.Contains(r.Notes, n => n.Contains("جزئي"));
    }

    [Fact]
    public void Absence_unpaid_leave_sick_quarter_and_lateness_are_deducted_on_the_daily_wage()
    {
        var s = Sal(3000, 750, 250);   // fixed 4000 → daily 133.33
        var r = HrRules.Calculate(Month(s, saudi: false) with { AbsentDays = 1, UnpaidLeaveDays = 2, SickThreeQuarterDays = 4, LateMinutes = 120 }, P);
        var daily = 4000m / 30;
        var expected = HrRules.R(daily) + HrRules.R(daily * 2) + HrRules.R(daily * 1) + HrRules.R(daily / 8 / 60 * 120);
        Assert.Equal(expected, r.AttendanceDeductions);
        var noLate = HrRules.Calculate(Month(s, saudi: false) with { LateMinutes = 120 }, P with { DeductLateness = false });
        Assert.Equal(0m, noLate.AttendanceDeductions);
    }

    [Fact]
    public void Overtime_trip_allowances_and_bonuses_are_earnings()
    {
        var r = HrRules.Calculate(Month(Sal(3000, 1000, 800), saudi: false) with
        {
            OvertimeMinutes = 600,
            TripAllowances = [(Guid.NewGuid(), "TR-1", 150), (Guid.NewGuid(), "TR-2", 100)],
            Adjustments = [(Guid.NewGuid(), AdjustmentKind.Bonus, 500, "إنجاز")],
        }, P);
        Assert.Equal(262.5m, r.Overtime);          // (4800/240 + 3000/240/2) × 10 h
        Assert.Equal(250m, r.TripAllowances);
        Assert.Equal(500m, r.Bonuses);
        Assert.Equal(4800m + 262.5m + 250m + 500m, r.Gross);
    }

    [Fact]
    public void Fines_and_loan_instalments_stop_at_half_of_the_wage_due_and_loans_give_way_first()
    {
        var loan = Guid.NewGuid();
        var r = HrRules.Calculate(Month(Sal(2000), saudi: false) with
        {
            Adjustments = [(Guid.NewGuid(), AdjustmentKind.Fine, 600, "مخالفة")],
            Instalments = [(loan, "LN-1/1", 1000)],
        }, P);
        Assert.Equal(600m, r.Penalties);
        Assert.Equal(400m, r.LoanDeductions);       // 50% of 2000 = 1000 − fine 600
        Assert.Equal(400m, r.InstalmentTaken[loan]);
        Assert.Equal(1000m, r.Net);
        Assert.Contains(r.Notes, n => n.Contains("أُجّل"));
    }

    [Fact]
    public void Deductions_never_make_net_negative()
    {
        var r = HrRules.Calculate(Month(Sal(3000), saudi: false) with { AbsentDays = 40 }, P);
        Assert.Equal(r.Gross, r.AttendanceDeductions);
        Assert.Equal(0m, r.Net);
    }

    [Fact]
    public void Loan_schedule_spreads_rounding_to_the_last_instalment_and_rolls_the_year()
    {
        var s = HrRules.Schedule(1000, 3, 2026, 11);
        Assert.Equal(3, s.Count);
        Assert.Equal(1000m, s.Sum(x => x.Amount));
        Assert.Equal((2, 2026, 12), (s[1].Seq, s[1].Year, s[1].Month));
        Assert.Equal((3, 2027, 1), (s[2].Seq, s[2].Year, s[2].Month));
        Assert.Equal(333.33m, s[0].Amount);
        Assert.Equal(333.34m, s[2].Amount);
    }

    // ── end of service ──

    [Fact]
    public void Gratuity_half_month_for_first_five_years_then_full_month()
    {
        var g = HrRules.Gratuity(D(2016, 1, 1), D(2025, 12, 31), 10000, EosReason.EmployerTermination);
        Assert.Equal(10m, g.Years);
        Assert.Equal(1m, g.Factor);
        Assert.Equal(75000m, g.Amount);   // 5 × ½ month + 5 × 1 month
    }

    [Theory]
    [InlineData(1.5, 0)]
    [InlineData(3, 0.3333)]
    [InlineData(7, 0.6667)]
    [InlineData(11, 1)]
    public void Resignation_share_by_years(double years, double factor)
    {
        var hire = D(2010, 1, 1);
        var whole = (int)years; var last = hire.AddYears(whole).AddDays((int)Math.Round((years - whole) * 365) - 1);
        var g = HrRules.Gratuity(hire, last, 6000, EosReason.Resignation);
        Assert.Equal((decimal)factor, g.Factor);
        Assert.Equal((decimal)years, Math.Round(g.Years, 2));
        Assert.True(Math.Abs(g.Full * g.Factor - g.Amount) < 1m);
    }

    [Fact]
    public void Article_80_dismissal_has_no_gratuity_and_contract_end_is_full()
    {
        Assert.Equal(0m, HrRules.Gratuity(D(2015, 1, 1), D(2025, 1, 1), 8000, EosReason.Article80).Amount);
        var full = HrRules.Gratuity(D(2024, 1, 1), D(2024, 12, 31), 8000, EosReason.ContractEnd);
        Assert.Equal(4000m, full.Amount);
    }

    // ── IBAN ──

    [Theory]
    [InlineData("SA0380000000608010167519", true)]
    [InlineData("SA03 8000 0000 6080 1016 7519", true)]
    [InlineData("SA0000000000000000000000", false)]
    [InlineData("AE070331234567890123456", false)]
    [InlineData("SA038000000060801016751", false)]
    public void Saudi_iban_format_and_check_digits(string iban, bool valid) => Assert.Equal(valid, HrRules.ValidIban(iban));
}
