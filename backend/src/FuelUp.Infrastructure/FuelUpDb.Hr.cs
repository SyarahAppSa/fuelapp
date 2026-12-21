using FuelUp.Domain;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Infrastructure;

// «الموارد البشرية والرواتب» tables (docs/HR.md). Every table has company_id, so DbHardening gives it FORCE row-level security and the
// tenant policy like every other company table; the EF tenant filter is added by the main OnModelCreating loop.
public partial class FuelUpDb
{
    public DbSet<Department> Departments => Set<Department>();
    public DbSet<JobPosition> JobPositions => Set<JobPosition>();
    public DbSet<HrEmployee> HrEmployees => Set<HrEmployee>();
    public DbSet<SalaryStructure> SalaryStructures => Set<SalaryStructure>();
    public DbSet<HrDocument> HrDocuments => Set<HrDocument>();
    public DbSet<LeaveType> LeaveTypes => Set<LeaveType>();
    public DbSet<LeaveRequest> LeaveRequests => Set<LeaveRequest>();
    public DbSet<LeaveAdjustment> LeaveAdjustments => Set<LeaveAdjustment>();
    public DbSet<WorkShift> WorkShifts => Set<WorkShift>();
    public DbSet<HrAttendance> HrAttendance => Set<HrAttendance>();
    public DbSet<PayrollRun> PayrollRuns => Set<PayrollRun>();
    public DbSet<PayrollLine> PayrollLines => Set<PayrollLine>();
    public DbSet<PayrollAllowanceLink> PayrollAllowanceLinks => Set<PayrollAllowanceLink>();
    public DbSet<PayrollAdjustment> PayrollAdjustments => Set<PayrollAdjustment>();
    public DbSet<EmployeeLoan> EmployeeLoans => Set<EmployeeLoan>();
    public DbSet<LoanInstalment> LoanInstalments => Set<LoanInstalment>();
    public DbSet<EosSettlement> EosSettlements => Set<EosSettlement>();
    public DbSet<TrainingRecord> TrainingRecords => Set<TrainingRecord>();
    public DbSet<Evaluation> Evaluations => Set<Evaluation>();
    public DbSet<HrAccountingEvent> HrAccountingEvents => Set<HrAccountingEvent>();

    private static void ConfigureHr(ModelBuilder b)
    {
        b.Entity<Department>(e => { e.ToTable("hr_departments"); e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique(); });
        b.Entity<JobPosition>(e => { e.ToTable("hr_positions"); e.HasIndex(x => x.DepartmentId); });
        b.Entity<HrEmployee>(e =>
        {
            e.ToTable("hr_employees");
            e.HasIndex(x => new { x.CompanyId, x.EmpNo }).IsUnique();
            // one employee file per driver and per sign-in account
            e.HasIndex(x => new { x.CompanyId, x.DriverId }).IsUnique().HasFilter("driver_id IS NOT NULL");
            e.HasIndex(x => new { x.CompanyId, x.UserId }).IsUnique().HasFilter("user_id IS NOT NULL");
            e.HasIndex(x => x.DepartmentId);
            e.Property(x => x.Status).HasConversion<string>(); e.Property(x => x.ContractType).HasConversion<string>();
            e.Property(x => x.ExperienceYears).HasColumnType("numeric(5,1)");
        });
        b.Entity<SalaryStructure>(e =>
        {
            e.ToTable("hr_salary_structures"); e.HasIndex(x => new { x.EmployeeId, x.EffectiveFrom }).IsUnique();
            Json(e.Property(x => x.Allowances)); Json(e.Property(x => x.Deductions)); e.Ignore(x => x.Fixed);
        });
        b.Entity<HrDocument>(e => { e.ToTable("hr_documents"); e.HasIndex(x => x.EmployeeId); e.HasIndex(x => x.Expiry); });
        b.Entity<LeaveType>(e => { e.ToTable("hr_leave_types"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); });
        b.Entity<LeaveRequest>(e =>
        {
            e.ToTable("hr_leave_requests"); e.HasIndex(x => new { x.EmployeeId, x.From }); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique();
            // a fleet driver leave is imported once
            e.HasIndex(x => new { x.CompanyId, x.DriverLeaveId }).IsUnique().HasFilter("driver_leave_id IS NOT NULL");
            e.Property(x => x.Status).HasConversion<string>(); e.Property(x => x.Days).HasColumnType("numeric(6,1)");
        });
        b.Entity<LeaveAdjustment>(e => { e.ToTable("hr_leave_adjustments"); e.HasIndex(x => x.EmployeeId); e.Property(x => x.Days).HasColumnType("numeric(6,2)"); });
        b.Entity<WorkShift>(e => { e.ToTable("hr_shifts"); e.Ignore(x => x.PlannedMinutes); });
        b.Entity<HrAttendance>(e =>
        {
            e.ToTable("hr_attendance"); e.HasIndex(x => new { x.CompanyId, x.EmployeeId, x.Day }).IsUnique(); e.HasIndex(x => x.Day);
            e.Property(x => x.Status).HasConversion<string>();
        });
        b.Entity<PayrollRun>(e => { e.ToTable("hr_payroll_runs"); e.HasIndex(x => new { x.CompanyId, x.Year, x.Month }).IsUnique(); e.Property(x => x.Status).HasConversion<string>(); });
        b.Entity<PayrollLine>(e =>
        {
            e.ToTable("hr_payroll_lines"); e.HasIndex(x => new { x.RunId, x.EmployeeId }).IsUnique(); e.HasIndex(x => x.EmployeeId);
            Json(e.Property(x => x.Items));
            foreach (var n in new[] { nameof(PayrollLine.AbsentDays), nameof(PayrollLine.UnpaidLeaveDays), nameof(PayrollLine.SickDays) }) e.Property(n).HasColumnType("numeric(6,2)");
        });
        b.Entity<PayrollAllowanceLink>(e => { e.ToTable("hr_payroll_allowances"); e.HasIndex(x => new { x.CompanyId, x.AllowanceId }).IsUnique(); e.HasIndex(x => x.RunId); });
        b.Entity<PayrollAdjustment>(e =>
        {
            e.ToTable("hr_payroll_adjustments"); e.HasIndex(x => new { x.EmployeeId, x.Year, x.Month });
            e.Property(x => x.Kind).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
        });
        b.Entity<EmployeeLoan>(e =>
        {
            e.ToTable("hr_loans"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.EmployeeId);
            e.Property(x => x.Kind).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
        });
        b.Entity<LoanInstalment>(e =>
        {
            e.ToTable("hr_loan_instalments"); e.HasIndex(x => new { x.LoanId, x.Seq }).IsUnique(); e.HasIndex(x => new { x.EmployeeId, x.Year, x.Month });
            e.Property(x => x.Status).HasConversion<string>();
        });
        b.Entity<EosSettlement>(e =>
        {
            e.ToTable("hr_eos"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.EmployeeId);
            e.Property(x => x.Reason).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
            e.Property(x => x.ServiceYears).HasColumnType("numeric(8,4)"); e.Property(x => x.Factor).HasColumnType("numeric(6,4)"); e.Property(x => x.LeaveDays).HasColumnType("numeric(7,2)");
        });
        b.Entity<TrainingRecord>(e => { e.ToTable("hr_training"); e.HasIndex(x => x.EmployeeId); });
        b.Entity<Evaluation>(e => { e.ToTable("hr_evaluations"); e.HasIndex(x => x.EmployeeId); Json(e.Property(x => x.Scores)); e.Property(x => x.Overall).HasColumnType("numeric(4,2)"); });
        b.Entity<HrAccountingEvent>(e =>
        {
            e.ToTable("hr_accounting_events"); e.HasIndex(x => new { x.CompanyId, x.Key }).IsUnique(); e.HasIndex(x => new { x.SourceType, x.SourceId });
            Json(e.Property(x => x.Lines));
        });

        // money: numeric(14,2) like the rest of the schema (the global loop ran before these entities were configured here: set it explicitly)
        var hr = new[] { typeof(Department), typeof(JobPosition), typeof(HrEmployee), typeof(SalaryStructure), typeof(HrDocument), typeof(LeaveType), typeof(LeaveRequest), typeof(LeaveAdjustment),
            typeof(WorkShift), typeof(HrAttendance), typeof(PayrollRun), typeof(PayrollLine), typeof(PayrollAllowanceLink), typeof(PayrollAdjustment), typeof(EmployeeLoan), typeof(LoanInstalment),
            typeof(EosSettlement), typeof(TrainingRecord), typeof(Evaluation), typeof(HrAccountingEvent) };
        foreach (var t in hr)
            foreach (var p in b.Entity(t).Metadata.GetProperties().Where(p => (p.ClrType == typeof(decimal) || p.ClrType == typeof(decimal?)) && p.GetColumnType() is null))
                p.SetColumnType("numeric(14,2)");
    }
}
