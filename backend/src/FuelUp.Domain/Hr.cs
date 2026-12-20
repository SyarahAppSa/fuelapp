using System.Globalization;

namespace FuelUp.Domain;

// «الموارد البشرية والرواتب» (docs/HR.md): employee files, departments and positions, HR documents with expiry, leaves with balances,
// shifts and daily attendance, salary structures, the monthly payroll (review → approve → lock → pay), loans and advances, end of service,
// training and evaluations. A driver is an employee too: the employee file links the existing Driver (and the user account) instead of copying it.
// Labour-law figures (leave days, sick-leave tiers, overtime, GOSI, gratuity) live in HrRules and HrPolicy and are flagged for HR/legal review.

public enum EmploymentStatus { Active, Suspended, Terminated }
/// <summary>«غير محدد المدة» / «محدد المدة».</summary>
public enum HrContractType { Indefinite, Fixed }
public enum LeaveStatus { Pending, Approved, Rejected, Cancelled }
public enum HrDayStatus { Present, Late, Absent, Leave, Off }
/// <summary>Draft (prepared, recalculable) → Reviewed → Approved (accrual raised) → Locked (payslips published, bank file) → Paid (payment raised).</summary>
public enum PayrollStatus { Draft, Reviewed, Approved, Locked, Paid }
public enum AdjustmentKind { Bonus, Incentive, Deduction, Fine }
public enum LoanKind { Advance, Loan }
public enum LoanStatus { Pending, Active, Rejected, Settled }
public enum InstalmentStatus { Due, Deducted, Deferred }
/// <summary>Why the service ends (Saudi Labour Law articles 74–87), which decides the gratuity share.</summary>
public enum EosReason { Resignation, EmployerTermination, ContractEnd, Article80, Article81, ForceMajeure, Retirement, Death }
public enum EosStatus { Draft, Approved, Paid }

public record SalaryItem(string Name, decimal Amount);
/// <summary>One line of a payslip: earning, deduction, employer cost (not paid to the employee) or info.</summary>
public record PayItem(string Code, string Label, string Kind, decimal Amount, string? Ref = null, Guid? RefId = null, decimal? Qty = null);
public record EvalScore(string Criterion, int Score);
/// <summary>One line of an accounting event: an account ROLE (not an account number: the GL maps roles to its chart) and analysis dimensions.</summary>
public record PostingLine(string Role, decimal Debit, decimal Credit, string? Department = null, string? Branch = null, string? Project = null, string? Vehicle = null, string? Employee = null, string? Memo = null);
public record HrHoliday(DateOnly Date, string Name);

public class Department : Entity
{
    public string? Code { get; set; }
    public string Name { get; set; } = "";
    public Guid? ParentId { get; set; }
    public Guid? ManagerEmployeeId { get; set; }
    public string? CostCenter { get; set; }
    public bool IsActive { get; set; } = true;
}

public class JobPosition : Entity
{
    public string Title { get; set; } = "";
    public Guid? DepartmentId { get; set; }
    /// <summary>The position it reports to (the positions tree).</summary>
    public Guid? ParentId { get; set; }
    public string? Grade { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>
/// «ملف الموظف». A driver's file links the existing <see cref="Driver"/> (DriverId) so trips, allowances, licence and leaves stay where they are;
/// the sign-in account (UserId) gives the employee the self-service page. Salary amounts live in <see cref="SalaryStructure"/> (payroll rights only).
/// </summary>
public class HrEmployee : Entity
{
    public string EmpNo { get; set; } = "";
    public string Name { get; set; } = "";
    public string? NameEn { get; set; }
    public bool IsSaudi { get; set; }
    public string Nationality { get; set; } = "";
    public string? Gender { get; set; }              // M | F
    public DateOnly? BirthDate { get; set; }
    public string? MaritalStatus { get; set; }
    /// <summary>National ID (Saudi) or iqama number (expat).</summary>
    public string? IdNumber { get; set; }
    public DateOnly? IdExpiry { get; set; }
    public string? PassportNo { get; set; }
    public DateOnly? PassportExpiry { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? Address { get; set; }
    public Guid? DepartmentId { get; set; }
    public Guid? PositionId { get; set; }
    public string? JobTitle { get; set; }
    public string? Branch { get; set; }
    /// <summary>«الكفيل» / the establishment the iqama is on.</summary>
    public string? Sponsor { get; set; }
    public DateOnly HireDate { get; set; }
    public HrContractType ContractType { get; set; }
    public DateOnly? ContractEnd { get; set; }
    public int ProbationDays { get; set; } = 90;
    public string? BankName { get; set; }
    public string? Iban { get; set; }
    public string? GosiNo { get; set; }
    public string? Qualification { get; set; }
    public decimal? ExperienceYears { get; set; }
    public string? Experience { get; set; }
    public Guid? ManagerId { get; set; }
    public Guid? ShiftId { get; set; }
    /// <summary>Cost allocation: the project contract the employee's cost is charged to (optional).</summary>
    public Guid? ProjectId { get; set; }
    public Guid? DriverId { get; set; }
    public Guid? UserId { get; set; }
    /// <summary>The custody holder «موظف» of the same person, if any (العهد).</summary>
    public Guid? CustodyEmployeeId { get; set; }
    public EmploymentStatus Status { get; set; } = EmploymentStatus.Active;
    public DateOnly? LastDay { get; set; }
    /// <summary>Annual leave balance carried in when the file was opened (days), counted from <see cref="LeaveOpeningDate"/>.</summary>
    public decimal LeaveOpening { get; set; }
    public DateOnly? LeaveOpeningDate { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>Salary from a date (history kept: a raise adds a row). Fixed allowances and fixed monthly deductions are named lines.</summary>
public class SalaryStructure : Entity
{
    public Guid EmployeeId { get; set; }
    public DateOnly EffectiveFrom { get; set; }
    public decimal Basic { get; set; }
    public decimal Housing { get; set; }
    public decimal Transport { get; set; }
    public List<SalaryItem> Allowances { get; set; } = new();
    public List<SalaryItem> Deductions { get; set; } = new();
    public string PayMethod { get; set; } = "bank";   // bank | cash
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public decimal Fixed => Basic + Housing + Transport + Allowances.Sum(x => x.Amount);
}

public class HrDocument : Entity
{
    public Guid EmployeeId { get; set; }
    /// <summary>iqama | passport | nationalId | contract | workPermit | medical | license | certificate | other</summary>
    public string Kind { get; set; } = "other";
    public string? Title { get; set; }
    public string? Number { get; set; }
    public DateOnly? IssueDate { get; set; }
    public DateOnly? Expiry { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class LeaveType : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public bool Paid { get; set; } = true;
    /// <summary>Days allowed per year (annual: from the policy by service) or per occurrence (marriage 5, bereavement 5…). Null = no fixed limit.</summary>
    public int? Days { get; set; }
    public bool PerOccurrence { get; set; }
    public bool OncePerService { get; set; }
    public bool NeedsDocument { get; set; }
    public string? Gender { get; set; }
    public int SortOrder { get; set; }
    public bool IsActive { get; set; } = true;
    public string? Note { get; set; }
}

public class LeaveRequest : Entity
{
    public string No { get; set; } = "";
    public Guid EmployeeId { get; set; }
    public Guid TypeId { get; set; }
    public string TypeCode { get; set; } = "";
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public decimal Days { get; set; }
    public string? Reason { get; set; }
    public LeaveStatus Status { get; set; } = LeaveStatus.Pending;
    /// <summary>hr (entered by HR) | self (the employee) | driver-leave (imported from the fleet's «إجازة سائق»).</summary>
    public string Source { get; set; } = "hr";
    public Guid RequestedBy { get; set; }
    public DateTimeOffset RequestedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid? DecidedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }
    /// <summary>The fleet's driver leave kept in step (readiness refuses trips on those days).</summary>
    public Guid? DriverLeaveId { get; set; }
}

public class LeaveAdjustment : Entity
{
    public Guid EmployeeId { get; set; }
    public string TypeCode { get; set; } = "annual";
    public decimal Days { get; set; }
    public string Reason { get; set; } = "";
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public Guid By { get; set; }
}

public class WorkShift : Entity
{
    public string Name { get; set; } = "";
    public TimeOnly Start { get; set; } = new(8, 0);
    public TimeOnly End { get; set; } = new(17, 0);
    public int BreakMinutes { get; set; } = 60;
    public int GraceMinutes { get; set; } = 15;
    /// <summary>Working days, 0 = Sunday … 6 = Saturday.</summary>
    public List<int> WorkDays { get; set; } = new() { 0, 1, 2, 3, 4 };
    public bool IsDefault { get; set; }
    public bool IsActive { get; set; } = true;
    public int PlannedMinutes => Math.Max(0, (int)(End - Start).TotalMinutes - BreakMinutes);
}

/// <summary>One employee-day: times, status (present / late / absent), late and overtime minutes, and where it came from.</summary>
public class HrAttendance : Entity
{
    public Guid EmployeeId { get; set; }
    public DateOnly Day { get; set; }
    public DateTimeOffset? InAt { get; set; }
    public DateTimeOffset? OutAt { get; set; }
    public HrDayStatus Status { get; set; }
    public int WorkedMinutes { get; set; }
    public int LateMinutes { get; set; }
    public int OvertimeMinutes { get; set; }
    public bool OvertimeApproved { get; set; }
    /// <summary>manual | device | trip | app | absence</summary>
    public string Source { get; set; } = "manual";
    public string? Note { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid UpdatedBy { get; set; }
}

public class PayrollRun : Entity
{
    public string No { get; set; } = "";
    public int Year { get; set; }
    public int Month { get; set; }
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public PayrollStatus Status { get; set; } = PayrollStatus.Draft;
    public int Employees { get; set; }
    public decimal Gross { get; set; }
    public decimal Deductions { get; set; }
    public decimal Net { get; set; }
    public decimal EmployerCost { get; set; }
    /// <summary>Raised by each «إرجاع للإعداد» after approval: accounting events carry it so a re-approval is a new event.</summary>
    public int Version { get; set; } = 1;
    public Guid PreparedBy { get; set; }
    public DateTimeOffset PreparedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? CalculatedAt { get; set; }
    public Guid? ReviewedBy { get; set; }
    public DateTimeOffset? ReviewedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public Guid? LockedBy { get; set; }
    public DateTimeOffset? LockedAt { get; set; }
    public Guid? PaidBy { get; set; }
    public DateTimeOffset? PaidAt { get; set; }
    public DateOnly? PaidDate { get; set; }
    public string? PaymentRef { get; set; }
    public string? Note { get; set; }
}

public class PayrollLine : Entity
{
    public Guid RunId { get; set; }
    public Guid EmployeeId { get; set; }
    public bool Excluded { get; set; }
    // snapshot at calculation (the payslip never changes when the file changes later)
    public string EmpNo { get; set; } = "";
    public string Name { get; set; } = "";
    public bool IsSaudi { get; set; }
    public string? IdNumber { get; set; }
    public string? Department { get; set; }
    public string? Branch { get; set; }
    public string? Project { get; set; }
    public string? Vehicle { get; set; }
    public string? JobTitle { get; set; }
    public string? Iban { get; set; }
    public string? BankName { get; set; }
    public string PayMethod { get; set; } = "bank";
    public int PaidDays { get; set; }
    public decimal AbsentDays { get; set; }
    public decimal UnpaidLeaveDays { get; set; }
    public decimal SickDays { get; set; }
    public int LateMinutes { get; set; }
    public int OvertimeMinutes { get; set; }
    public decimal Basic { get; set; }
    public decimal Housing { get; set; }
    public decimal Transport { get; set; }
    public decimal OtherAllowances { get; set; }
    public decimal Overtime { get; set; }
    public decimal TripAllowances { get; set; }
    public decimal Bonuses { get; set; }
    public decimal Gross { get; set; }
    public decimal AttendanceDeductions { get; set; }
    public decimal GosiEmployee { get; set; }
    public decimal FixedDeductions { get; set; }
    public decimal Penalties { get; set; }
    public decimal LoanDeductions { get; set; }
    public decimal TotalDeductions { get; set; }
    public decimal Net { get; set; }
    public decimal GosiBase { get; set; }
    public decimal GosiEmployer { get; set; }
    public List<PayItem> Items { get; set; } = new();
    public string? Note { get; set; }
}

/// <summary>A driver allowance («رد السائق») paid through a payroll run: one row per allowance ever, so it is never paid twice.</summary>
public class PayrollAllowanceLink : Entity
{
    public Guid AllowanceId { get; set; }
    public Guid RunId { get; set; }
    public Guid EmployeeId { get; set; }
    public decimal Amount { get; set; }
    public bool Active { get; set; } = true;
}

/// <summary>A bonus / incentive or a deduction / fine for one month, with a reason, approved before it reaches the payroll.</summary>
public class PayrollAdjustment : Entity
{
    public Guid EmployeeId { get; set; }
    public int Year { get; set; }
    public int Month { get; set; }
    public AdjustmentKind Kind { get; set; }
    public decimal Amount { get; set; }
    public string Reason { get; set; } = "";
    public ApprovalState Status { get; set; } = ApprovalState.Pending;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public Guid? DecidedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }
    public Guid? RunId { get; set; }
}

public class EmployeeLoan : Entity
{
    public string No { get; set; } = "";
    public Guid EmployeeId { get; set; }
    public LoanKind Kind { get; set; }
    public decimal Amount { get; set; }
    public int Instalments { get; set; } = 1;
    public int StartYear { get; set; }
    public int StartMonth { get; set; }
    public LoanStatus Status { get; set; } = LoanStatus.Pending;
    public string Reason { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public Guid? DecidedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }
}

public class LoanInstalment : Entity
{
    public Guid LoanId { get; set; }
    public Guid EmployeeId { get; set; }
    public int Seq { get; set; }
    public int Year { get; set; }
    public int Month { get; set; }
    public decimal Amount { get; set; }
    public decimal Deducted { get; set; }
    public InstalmentStatus Status { get; set; } = InstalmentStatus.Due;
    public Guid? RunId { get; set; }
}

/// <summary>«مخالصة نهاية الخدمة»: gratuity, leave encashment, open loans and other items, approved then paid.</summary>
public class EosSettlement : Entity
{
    public string No { get; set; } = "";
    public Guid EmployeeId { get; set; }
    public EosReason Reason { get; set; }
    public DateOnly HireDate { get; set; }
    public DateOnly LastDay { get; set; }
    public int ServiceDays { get; set; }
    public decimal ServiceYears { get; set; }
    public decimal MonthlyWage { get; set; }
    public decimal GratuityFull { get; set; }
    public decimal Factor { get; set; }
    public decimal Gratuity { get; set; }
    public decimal LeaveDays { get; set; }
    public decimal LeaveAmount { get; set; }
    public decimal LoanBalance { get; set; }
    public decimal OtherAdditions { get; set; }
    public decimal OtherDeductions { get; set; }
    public decimal Net { get; set; }
    public EosStatus Status { get; set; } = EosStatus.Draft;
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public Guid? ApprovedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public Guid? PaidBy { get; set; }
    public DateTimeOffset? PaidAt { get; set; }
    public string? PaymentRef { get; set; }
}

public class TrainingRecord : Entity
{
    public Guid EmployeeId { get; set; }
    public string Title { get; set; } = "";
    public string? Provider { get; set; }
    public DateOnly From { get; set; }
    public DateOnly? To { get; set; }
    public decimal? Hours { get; set; }
    public decimal? Cost { get; set; }
    public string? Result { get; set; }
    public string? CertificateNo { get; set; }
    public DateOnly? Expiry { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

public class Evaluation : Entity
{
    public Guid EmployeeId { get; set; }
    public string Period { get; set; } = "";
    public DateOnly Date { get; set; }
    public List<EvalScore> Scores { get; set; } = new();
    public decimal Overall { get; set; }
    public string? Comment { get; set; }
    public Guid ReviewerId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>
/// Accounting events raised by the payroll (approval, payment), loans (disbursement) and end of service, kept here once each (unique key) so a retry
/// never raises an event twice. <see cref="Status"/> is «pending-gl» until the general ledger's posting service takes the event (docs/HR.md).
/// </summary>
public class HrAccountingEvent : Entity
{
    public string Key { get; set; } = "";
    public string SourceType { get; set; } = "";
    public Guid SourceId { get; set; }
    public string SourceNo { get; set; } = "";
    public string Event { get; set; } = "";
    public DateOnly Date { get; set; }
    public string Memo { get; set; } = "";
    public List<PostingLine> Lines { get; set; } = new();
    public decimal Total { get; set; }
    public string Status { get; set; } = "pending-gl";
    public string? ExternalRef { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>
/// Company HR / payroll policy (stored as JSON in the company settings, key «hr.policy»). Every figure is a default taken from the Saudi Labour Law
/// and GOSI rules as understood when this was written — FOR HR / LEGAL REVIEW before production (docs/HR.md «افتراضات للمراجعة»).
/// </summary>
public record HrPolicy
{
    /// <summary>GOSI annuities 9% + SANED 0.75% (employee share, Saudi).</summary>
    public decimal GosiEmployeeSaudi { get; init; } = 0.0975m;
    /// <summary>Annuities 9% + occupational hazards 2% + SANED 0.75% (employer share, Saudi).</summary>
    public decimal GosiEmployerSaudi { get; init; } = 0.1175m;
    public decimal GosiEmployeeNonSaudi { get; init; } = 0m;
    /// <summary>Occupational hazards 2% (employer share, non-Saudi).</summary>
    public decimal GosiEmployerNonSaudi { get; init; } = 0.02m;
    public decimal GosiMaxBase { get; init; } = 45000m;
    public decimal GosiMinBase { get; init; } = 1500m;
    /// <summary>The contribution wage: basic + housing (true) or basic only.</summary>
    public bool GosiIncludesHousing { get; init; } = true;
    public int DaysPerMonth { get; init; } = 30;
    public int HoursPerDay { get; init; } = 8;
    /// <summary>«law»: hourly wage + 50% of the basic hourly wage (Art. 107); «basic150»: 1.5 × basic hourly wage.</summary>
    public string OvertimeMethod { get; init; } = "law";
    public bool DeductLateness { get; init; } = true;
    /// <summary>Debts, fines and loan instalments may not take more than this share of the wage due in a month (Art. 92).</summary>
    public decimal MaxDeductionShare { get; init; } = 0.5m;
    public int AnnualLeaveDays { get; init; } = 21;
    public int AnnualLeaveSeniorDays { get; init; } = 30;
    public int SeniorAfterYears { get; init; } = 5;
    /// <summary>Leave days are calendar days (true) or working days of the employee's shift without holidays (false).</summary>
    public bool LeaveCalendarDays { get; init; } = true;
    /// <summary>The wage of gratuity and leave encashment: «total» (basic + all fixed allowances, Art. 2) or «basicHousing».</summary>
    public string GratuityWage { get; init; } = "total";
    public List<HrHoliday> Holidays { get; init; } = new();
    // bank / WPS file
    public string EmployerName { get; init; } = "";
    public string EmployerId { get; init; } = "";
    public string EstablishmentId { get; init; } = "";
    public string BankCode { get; init; } = "";
    public string EmployerIban { get; init; } = "";
    public string BankFormat { get; init; } = "wps";
}

/// <summary>Pure labour-law and payroll arithmetic (unit-tested in HrRulesTests). No database, no clock.</summary>
public static class HrRules
{
    public static decimal R(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);
    public static int Days(DateOnly from, DateOnly to) => to < from ? 0 : to.DayNumber - from.DayNumber + 1;

    // ───────────── service and annual leave (Art. 109) ─────────────

    /// <summary>Whole years by anniversary (so leap days do not add to the service), plus the remaining days / 365. The last day counts as worked.</summary>
    public static decimal ServiceYears(DateOnly hire, DateOnly end)
    {
        if (end < hire) return 0m;
        var stop = end.AddDays(1);
        var years = stop.Year - hire.Year;
        if (hire.AddYears(years) > stop) years--;
        return years + (stop.DayNumber - hire.AddYears(years).DayNumber) / 365m;
    }

    /// <summary>Annual leave entitlement per year at a date: 21 days, 30 after five years of service (policy values).</summary>
    public static int AnnualEntitlement(DateOnly hire, DateOnly at, HrPolicy p) => at >= hire.AddYears(p.SeniorAfterYears) ? p.AnnualLeaveSeniorDays : p.AnnualLeaveDays;

    /// <summary>Annual leave earned day by day from <paramref name="from"/> to <paramref name="asOf"/> (inclusive): 21/365 a day, 30/365 from the fifth anniversary.</summary>
    public static decimal AccruedAnnual(DateOnly hire, DateOnly from, DateOnly asOf, HrPolicy p)
    {
        if (from < hire) from = hire;
        if (asOf < from) return 0m;
        var senior = hire.AddYears(p.SeniorAfterYears);
        var d1 = Days(from, asOf < senior ? asOf : senior.AddDays(-1));
        var d2 = Days(from > senior ? from : senior, asOf);
        return Math.Round(d1 * p.AnnualLeaveDays / 365m + d2 * p.AnnualLeaveSeniorDays / 365m, 2, MidpointRounding.AwayFromZero);
    }

    /// <summary>Leave days of a request: calendar days, or the shift's working days without public holidays.</summary>
    public static decimal LeaveDays(DateOnly from, DateOnly to, HrPolicy p, IReadOnlyCollection<int>? workDays = null)
    {
        if (to < from) return 0;
        if (p.LeaveCalendarDays || workDays is null || workDays.Count == 0) return Days(from, to);
        var hol = p.Holidays.Select(h => h.Date).ToHashSet();
        var n = 0;
        for (var d = from; d <= to; d = d.AddDays(1)) if (workDays.Contains((int)d.DayOfWeek) && !hol.Contains(d)) n++;
        return n;
    }

    // ───────────── sick leave (Art. 117) ─────────────

    /// <summary>Pay share of one sick day given the sick days already taken in the preceding 12 months: first 30 full, next 60 at 75%, next 30 unpaid.</summary>
    public static decimal SickPayShare(int priorDays) => priorDays < 30 ? 1m : priorDays < 90 ? 0.75m : 0m;

    /// <summary>Splits <paramref name="days"/> sick days into (full, three-quarter, unpaid) given the days already taken in the year.</summary>
    public static (int Full, int ThreeQuarter, int Unpaid) SickSplit(int priorDays, int days)
    {
        int f = 0, t = 0, u = 0;
        for (var i = 0; i < days; i++) { var s = SickPayShare(priorDays + i); if (s == 1m) f++; else if (s > 0) t++; else u++; }
        return (f, t, u);
    }

    // ───────────── GOSI ─────────────

    public static (decimal Base, decimal Employee, decimal Employer) Gosi(decimal basic, decimal housing, bool saudi, HrPolicy p)
    {
        var b = basic + (p.GosiIncludesHousing ? housing : 0);
        if (b <= 0) return (0, 0, 0);
        b = Math.Min(b, p.GosiMaxBase);
        if (saudi) b = Math.Max(b, p.GosiMinBase);
        return (R(b), R(b * (saudi ? p.GosiEmployeeSaudi : p.GosiEmployeeNonSaudi)), R(b * (saudi ? p.GosiEmployerSaudi : p.GosiEmployerNonSaudi)));
    }

    // ───────────── overtime (Art. 107) ─────────────

    /// <summary>Pay of one overtime hour: «law» = hourly wage + 50% of the basic hourly wage; «basic150» = 1.5 × basic hourly wage.</summary>
    public static decimal OvertimeHourRate(decimal basic, decimal fixedTotal, HrPolicy p)
    {
        var hours = (decimal)p.DaysPerMonth * p.HoursPerDay;
        return p.OvertimeMethod == "basic150" ? basic / hours * 1.5m : fixedTotal / hours + basic / hours * 0.5m;
    }

    // ───────────── loans ─────────────

    /// <summary>Equal monthly instalments from the start month; the last one takes the rounding difference.</summary>
    public static List<(int Seq, int Year, int Month, decimal Amount)> Schedule(decimal amount, int count, int year, int month)
    {
        count = Math.Max(1, count);
        var each = Math.Floor(amount / count * 100) / 100;
        var list = new List<(int, int, int, decimal)>();
        for (var i = 0; i < count; i++)
        {
            var d = new DateOnly(year, month, 1).AddMonths(i);
            list.Add((i + 1, d.Year, d.Month, i == count - 1 ? R(amount - each * (count - 1)) : each));
        }
        return list;
    }

    // ───────────── end of service (Art. 84, 85, 87) ─────────────

    /// <summary>Gratuity: half a month's wage for each of the first five years, a full month for each year after, fractions pro rata; resignation pays
    /// nothing under two years, a third from two to five, two thirds from five to ten, all from ten (Art. 85); Art. 80 dismissal pays nothing.</summary>
    public static (decimal Years, decimal Full, decimal Factor, decimal Amount) Gratuity(DateOnly hire, DateOnly lastDay, decimal monthlyWage, EosReason reason)
    {
        var years = ServiceYears(hire, lastDay);
        var full = monthlyWage * (0.5m * Math.Min(years, 5m) + Math.Max(0m, years - 5m));
        var factor = reason switch
        {
            EosReason.Article80 => 0m,
            EosReason.Resignation => years < 2 ? 0m : years < 5 ? 1m / 3 : years < 10 ? 2m / 3 : 1m,
            _ => 1m,
        };
        return (Math.Round(years, 4), R(full), Math.Round(factor, 4), R(full * factor));
    }

    public static string ReasonLabel(EosReason r) => r switch
    {
        EosReason.Resignation => "استقالة (المادة 85)",
        EosReason.EmployerTermination => "إنهاء من صاحب العمل (المادة 84)",
        EosReason.ContractEnd => "انتهاء مدة العقد (المادة 84)",
        EosReason.Article80 => "فصل وفق المادة 80 (بدون مكافأة)",
        EosReason.Article81 => "ترك العمل وفق المادة 81 (مكافأة كاملة)",
        EosReason.ForceMajeure => "قوة قاهرة / حالات المادة 87",
        EosReason.Retirement => "التقاعد",
        EosReason.Death => "الوفاة أو العجز",
        _ => r.ToString(),
    };

    // ───────────── attendance ─────────────

    /// <summary>Status and minutes of a day from the times and the shift: late after the grace, overtime beyond the planned minutes.</summary>
    public static (HrDayStatus Status, int Worked, int Late, int Overtime) Day(DateTime? inLocal, DateTime? outLocal, WorkShift? shift, bool workDay)
    {
        if (inLocal is null) return (workDay ? HrDayStatus.Absent : HrDayStatus.Off, 0, 0, 0);
        var worked = outLocal is { } o && o > inLocal ? (int)(o - inLocal.Value).TotalMinutes : 0;
        if (shift is null) return (HrDayStatus.Present, worked, 0, 0);
        var start = inLocal.Value.Date + shift.Start.ToTimeSpan();
        var late = workDay ? Math.Max(0, (int)(inLocal.Value - start).TotalMinutes - shift.GraceMinutes) : 0;
        if (late > 0) late += shift.GraceMinutes;   // once beyond the grace, the whole delay counts
        var planned = workDay ? shift.PlannedMinutes + shift.BreakMinutes : 0;
        var ot = Math.Max(0, worked - planned);
        if (ot < 15) ot = 0;   // under a quarter of an hour is not overtime
        return (late > 0 ? HrDayStatus.Late : HrDayStatus.Present, worked, late, ot);
    }

    // ───────────── payroll ─────────────

    /// <summary>Everything the monthly calculation of one employee needs (gathered from the database by the API).</summary>
    public record PayInput
    {
        public required DateOnly PeriodFrom { get; init; }
        public required DateOnly PeriodTo { get; init; }
        public required DateOnly Hire { get; init; }
        public DateOnly? LastDay { get; init; }
        public bool IsSaudi { get; init; }
        public required SalaryStructure Salary { get; init; }
        public decimal AbsentDays { get; init; }
        public decimal UnpaidLeaveDays { get; init; }
        public int SickFullDays { get; init; }
        public int SickThreeQuarterDays { get; init; }
        public int SickUnpaidDays { get; init; }
        public int LateMinutes { get; init; }
        public int OvertimeMinutes { get; init; }
        public List<(Guid Id, string Ref, decimal Amount)> TripAllowances { get; init; } = new();
        public List<(Guid Id, AdjustmentKind Kind, decimal Amount, string Reason)> Adjustments { get; init; } = new();
        public List<(Guid Id, string Ref, decimal Amount)> Instalments { get; init; } = new();
    }

    public record PayResult
    {
        public int PaidDays { get; init; }
        public decimal Basic { get; init; }
        public decimal Housing { get; init; }
        public decimal Transport { get; init; }
        public decimal OtherAllowances { get; init; }
        public decimal Overtime { get; init; }
        public decimal TripAllowances { get; init; }
        public decimal Bonuses { get; init; }
        public decimal Gross { get; init; }
        public decimal AttendanceDeductions { get; init; }
        public decimal GosiEmployee { get; init; }
        public decimal FixedDeductions { get; init; }
        public decimal Penalties { get; init; }
        public decimal LoanDeductions { get; init; }
        public decimal TotalDeductions { get; init; }
        public decimal Net { get; init; }
        public decimal GosiBase { get; init; }
        public decimal GosiEmployer { get; init; }
        /// <summary>Per instalment id: the amount actually deducted (less than due when the 50% limit applied).</summary>
        public Dictionary<Guid, decimal> InstalmentTaken { get; init; } = new();
        public List<PayItem> Items { get; init; } = new();
        public List<string> Notes { get; init; } = new();
    }

    /// <summary>
    /// One employee's month: fixed pay pro rata to the days employed (30-day month), overtime, approved trip allowances and bonuses; deductions for
    /// absence, unpaid leave, the unpaid part of sick leave and lateness; GOSI; fixed deductions, approved fines and loan instalments limited to
    /// <see cref="HrPolicy.MaxDeductionShare"/> of the wage due (loans give way first, then fines).
    /// </summary>
    public static PayResult Calculate(PayInput i, HrPolicy p)
    {
        var s = i.Salary;
        var start = i.Hire > i.PeriodFrom ? i.Hire : i.PeriodFrom;
        var end = i.LastDay is { } ld && ld < i.PeriodTo ? ld : i.PeriodTo;
        var employed = Days(start, end);
        var monthDays = Days(i.PeriodFrom, i.PeriodTo);
        var paidDays = employed >= monthDays ? p.DaysPerMonth : Math.Min(employed, p.DaysPerMonth);
        var f = (decimal)paidDays / p.DaysPerMonth;
        var items = new List<PayItem>();
        var notes = new List<string>();
        void E(string code, string label, decimal v, string? r = null, Guid? id = null, decimal? q = null) { if (v != 0) items.Add(new(code, label, "earning", R(v), r, id, q)); }
        void D(string code, string label, decimal v, string? r = null, Guid? id = null, decimal? q = null) { if (v != 0) items.Add(new(code, label, "deduction", R(v), r, id, q)); }

        var basic = R(s.Basic * f); var housing = R(s.Housing * f); var transport = R(s.Transport * f);
        var other = 0m;
        E("basic", "الراتب الأساسي", basic, null, null, paidDays); E("housing", "بدل السكن", housing); E("transport", "بدل النقل", transport);
        foreach (var a in s.Allowances.Where(a => a.Amount != 0)) { var v = R(a.Amount * f); other += v; E("allowance", a.Name, v); }
        if (paidDays < p.DaysPerMonth) notes.Add($"راتب جزئي عن {paidDays} يومًا من {p.DaysPerMonth}.");

        var fixedMonthly = s.Fixed;
        var daily = fixedMonthly / p.DaysPerMonth;
        var ot = i.OvertimeMinutes > 0 ? R(OvertimeHourRate(s.Basic, fixedMonthly, p) * i.OvertimeMinutes / 60m) : 0m;
        E("overtime", "العمل الإضافي", ot, null, null, Math.Round(i.OvertimeMinutes / 60m, 2));
        var trips = 0m;
        foreach (var t in i.TripAllowances) { trips += t.Amount; E("trip", "رد رحلة", t.Amount, t.Ref, t.Id); }
        var bonus = 0m;
        foreach (var a in i.Adjustments.Where(a => a.Kind is AdjustmentKind.Bonus or AdjustmentKind.Incentive))
        { bonus += a.Amount; E(a.Kind == AdjustmentKind.Bonus ? "bonus" : "incentive", (a.Kind == AdjustmentKind.Bonus ? "مكافأة: " : "حافز: ") + a.Reason, a.Amount, null, a.Id); }
        var gross = R(basic + housing + transport + other + ot + trips + bonus);

        var absence = R(daily * i.AbsentDays); D("absence", "غياب بدون عذر", absence, null, null, i.AbsentDays);
        var unpaid = R(daily * i.UnpaidLeaveDays); D("unpaid", "إجازة بدون راتب", unpaid, null, null, i.UnpaidLeaveDays);
        var sick = R(daily * (0.25m * i.SickThreeQuarterDays + i.SickUnpaidDays));
        D("sick", "الجزء غير المدفوع من الإجازة المرضية", sick, null, null, i.SickThreeQuarterDays + i.SickUnpaidDays);
        var late = p.DeductLateness && i.LateMinutes > 0 ? R(daily / p.HoursPerDay / 60m * i.LateMinutes) : 0m;
        D("late", "التأخير", late, null, null, i.LateMinutes);
        var attendance = Math.Min(gross, absence + unpaid + sick + late);

        var (gb, ge, gr) = Gosi(basic, housing, i.IsSaudi, p);
        D("gosi", "التأمينات الاجتماعية (حصة الموظف)", ge);
        if (gr != 0) items.Add(new("gosi-employer", "التأمينات الاجتماعية (حصة صاحب العمل)", "employer", gr));

        // debts and fines within the legal share of the wage due
        var due = Math.Max(0, gross - attendance - ge);
        var room = R(due * p.MaxDeductionShare);
        var fixedDed = 0m;
        foreach (var d in s.Deductions.Where(d => d.Amount > 0)) { var v = Math.Min(R(d.Amount), room); room -= v; fixedDed += v; D("fixed", d.Name, v); }
        var fines = 0m;
        foreach (var a in i.Adjustments.Where(a => a.Kind is AdjustmentKind.Deduction or AdjustmentKind.Fine))
        {
            var v = Math.Min(R(a.Amount), room); room -= v; fines += v;
            D(a.Kind == AdjustmentKind.Fine ? "fine" : "deduction", (a.Kind == AdjustmentKind.Fine ? "جزاء: " : "خصم: ") + a.Reason, v, null, a.Id);
            if (v < a.Amount) notes.Add($"خُصم {v:0.##} من {a.Amount:0.##} ({a.Reason}) لبلوغ حد الاستقطاع النظامي.");
        }
        var loans = 0m; var taken = new Dictionary<Guid, decimal>();
        foreach (var l in i.Instalments)
        {
            var v = Math.Min(R(l.Amount), room); room -= v; loans += v; taken[l.Id] = v;
            D("loan", "قسط سلفة / قرض " + l.Ref, v, l.Ref, l.Id);
            if (v < l.Amount) notes.Add($"أُجّل {R(l.Amount - v):0.##} من قسط {l.Ref} للشهر التالي لبلوغ حد الاستقطاع النظامي.");
        }
        var total = R(attendance + ge + fixedDed + fines + loans);
        var net = Math.Max(0, R(gross - total));
        return new PayResult
        {
            PaidDays = paidDays, Basic = basic, Housing = housing, Transport = transport, OtherAllowances = R(other), Overtime = ot, TripAllowances = R(trips), Bonuses = R(bonus),
            Gross = gross, AttendanceDeductions = R(attendance), GosiEmployee = ge, FixedDeductions = R(fixedDed), Penalties = R(fines), LoanDeductions = R(loans),
            TotalDeductions = total, Net = net, GosiBase = gb, GosiEmployer = gr, InstalmentTaken = taken, Items = items, Notes = notes,
        };
    }

    public static string Period(int year, int month) => $"{year:0000}-{month:00}";
    public static (DateOnly From, DateOnly To) Bounds(int year, int month) { var f = new DateOnly(year, month, 1); return (f, f.AddMonths(1).AddDays(-1)); }
    /// <summary>«نوفمبر 2026» (Gregorian month names, Western digits).</summary>
    public static string MonthName(int year, int month) => $"{Months[month - 1]} {year}";
    private static readonly string[] Months = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
    public static string StatusLabel(PayrollStatus s) => s switch
    {
        PayrollStatus.Draft => "قيد الإعداد", PayrollStatus.Reviewed => "تمت المراجعة", PayrollStatus.Approved => "معتمد", PayrollStatus.Locked => "مقفل", PayrollStatus.Paid => "مدفوع", _ => s.ToString(),
    };
    public static string LeaveLabel(LeaveStatus s) => s switch
    {
        LeaveStatus.Pending => "بانتظار الموافقة", LeaveStatus.Approved => "معتمدة", LeaveStatus.Rejected => "مرفوضة", LeaveStatus.Cancelled => "ملغاة", _ => s.ToString(),
    };

    /// <summary>Saudi IBAN: SA + 22 digits (24 characters), ISO 13616 mod-97 check.</summary>
    public static bool ValidIban(string iban)
    {
        var t = iban.Replace(" ", "").ToUpperInvariant();
        if (!System.Text.RegularExpressions.Regex.IsMatch(t, "^SA[0-9]{22}$")) return false;
        var r = t[4..] + t[..4];
        var rem = 0;
        foreach (var ch in r) { var v = char.IsDigit(ch) ? ch - '0' : ch - 'A' + 10; rem = v > 9 ? (rem * 100 + v) % 97 : (rem * 10 + v) % 97; }
        return rem == 1;
    }
}
