using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace FuelUp.Api.Hr;

// ───────────── the accounting seam of the HR module (docs/HR.md «واجهة الترحيل المحاسبي») ─────────────
//
// The payroll does NOT keep a general ledger. When a run is approved or paid, a loan is disbursed or an end-of-service settlement is approved or
// paid, it raises ONE accounting event through IPayrollPosting: the source (type, id, number), the event name, the date and balanced lines by
// account ROLE (not account number) with analysis dimensions (department, branch, project, vehicle, employee). The general ledger module maps
// each role to an account of its chart and posts the journal. HrEventOutbox keeps each event once in hr_accounting_events («pending-gl»);
// with the accounting module, HrGlPosting (AccountingPayroll.cs) is the registered IPayrollPosting: it records the event here, then posts it
// through the posting engine with the same key and marks it «posted» with the entry number (or leaves it pending for the ledger's backlog).
//
// Idempotency: the event key is «sourceType:sourceId:event:version»; posting the same key twice returns the first result and changes nothing.

/// <summary>Account roles the HR events use. The GL maps each to an account (e.g. SalariesExpense → 5101 «رواتب وأجور»).</summary>
public static class PayrollRoles
{
    public const string SalariesExpense = "SalariesExpense";             // basic salary and overtime (after attendance deductions)
    public const string AllowancesExpense = "AllowancesExpense";         // housing, transport, fixed allowances, trip allowances, bonuses
    public const string GosiEmployerExpense = "GosiEmployerExpense";     // employer's GOSI share
    public const string GosiPayable = "GosiPayable";                     // employee + employer GOSI owed to GOSI
    public const string SalariesPayable = "SalariesPayable";             // net salaries owed to employees
    public const string AdvancesReceivable = "AdvancesReceivable";       // advances and loans to employees
    public const string PayrollDeductions = "PayrollDeductions";         // fines and fixed deductions withheld (income or other liability per policy)
    public const string EosExpense = "EosExpense";                       // end-of-service gratuity
    public const string LeaveEncashmentExpense = "LeaveEncashmentExpense";
    public const string EosPayable = "EosPayable";                       // final settlement owed
    public const string CashOrBank = "CashOrBank";                       // the paying bank / cash account (chosen by the GL)
}

public sealed record AccountingEvent(string SourceType, Guid SourceId, string SourceNo, string Event, int Version, DateOnly Date, string Memo, IReadOnlyList<PostingLine> Lines)
{
    public string Key => $"{SourceType}:{SourceId:N}:{Event}:{Version}";
    public decimal Debit => Lines.Sum(l => l.Debit);
    public decimal Credit => Lines.Sum(l => l.Credit);
}

public sealed record PostingResult(string Key, bool Created, string Status, string? ExternalRef);

/// <summary>The seam to the general ledger. Implementations must be idempotent on <see cref="AccountingEvent.Key"/>.</summary>
public interface IPayrollPosting
{
    Task<PostingResult> PostAsync(Actor a, AccountingEvent e, CancellationToken ct = default);
}

/// <summary>Default: records the event once (unique key per company) for the GL to take later; saved with the caller's transaction.</summary>
public sealed class HrEventOutbox(FuelUpDb db) : IPayrollPosting
{
    public async Task<PostingResult> PostAsync(Actor a, AccountingEvent e, CancellationToken ct = default)
    {
        if (e.Lines.Count == 0) throw new DomainException("لا بنود للقيد.");
        if (Math.Abs(e.Debit - e.Credit) > 0.01m) throw new DomainException($"القيد غير متوازن ({e.Debit:0.00} مدين مقابل {e.Credit:0.00} دائن).");
        var key = e.Key;
        var have = db.HrAccountingEvents.Local.FirstOrDefault(x => x.Key == key) ?? await db.HrAccountingEvents.AsNoTracking().FirstOrDefaultAsync(x => x.Key == key, ct);
        if (have != null) return new(key, false, have.Status, have.ExternalRef);
        db.HrAccountingEvents.Add(new HrAccountingEvent
        {
            Key = key, SourceType = e.SourceType, SourceId = e.SourceId, SourceNo = e.SourceNo, Event = e.Event, Date = e.Date, Memo = e.Memo,
            Lines = e.Lines.Where(l => l.Debit != 0 || l.Credit != 0).ToList(), Total = HrRules.R(e.Debit), CreatedBy = a.UserId,
        });
        return new(key, true, "pending-gl", null);
    }

    /// <summary>True when the save failed only because the same event was recorded at the same moment by another request.
    /// (Also the ledger's one-entry-per-event index when the accounting module posts the event in the same save.)</summary>
    public static bool IsDuplicate(DbUpdateException e) => e.InnerException is PostgresException { SqlState: "23505", ConstraintName: var c } && (c?.Contains("hr_accounting_events") == true || c == "ux_journal_entries_source");
}

/// <summary>Builds the balanced events of the payroll, loans and end of service.</summary>
public static class HrEvents
{
    private static PostingLine L(string role, decimal dr, decimal cr, (string? Dep, string? Br, string? Prj, string? Veh) k, string? memo = null) =>
        new(role, HrRules.R(dr), HrRules.R(cr), k.Dep, k.Br, k.Prj, k.Veh, null, memo);

    /// <summary>Accrual at approval: expenses by cost centre (department, branch, project, vehicle) against the payables and recoveries.</summary>
    public static AccountingEvent PayrollApproved(PayrollRun run, IEnumerable<PayrollLine> lines, DateOnly date)
    {
        var list = new List<PostingLine>();
        foreach (var g in lines.Where(l => !l.Excluded).GroupBy(l => (l.Department, l.Branch, l.Project, l.Vehicle)))
        {
            var basic = g.Sum(l => l.Basic + l.Overtime - l.AttendanceDeductions);
            var allow = g.Sum(l => l.Housing + l.Transport + l.OtherAllowances + l.TripAllowances + l.Bonuses);
            list.Add(L(PayrollRoles.SalariesExpense, basic, 0, g.Key));
            list.Add(L(PayrollRoles.AllowancesExpense, allow, 0, g.Key));
            list.Add(L(PayrollRoles.GosiEmployerExpense, g.Sum(l => l.GosiEmployer), 0, g.Key));
        }
        var ls = lines.Where(l => !l.Excluded).ToList();
        (string?, string?, string?, string?) none = (null, null, null, null);
        list.Add(L(PayrollRoles.SalariesPayable, 0, ls.Sum(l => l.Net), none, "صافي الرواتب المستحقة"));
        list.Add(L(PayrollRoles.GosiPayable, 0, ls.Sum(l => l.GosiEmployee + l.GosiEmployer), none, "التأمينات الاجتماعية (الموظف + صاحب العمل)"));
        list.Add(L(PayrollRoles.AdvancesReceivable, 0, ls.Sum(l => l.LoanDeductions), none, "أقساط السلف والقروض المستردة"));
        list.Add(L(PayrollRoles.PayrollDeductions, 0, ls.Sum(l => l.Penalties + l.FixedDeductions), none, "الجزاءات والاستقطاعات الثابتة"));
        // a sub-cent rounding difference (sums of rounded lines) goes to the salaries expense of the first group
        var diff = list.Sum(x => x.Credit) - list.Sum(x => x.Debit);
        if (diff != 0 && list.Count > 0) list[0] = list[0] with { Debit = list[0].Debit + diff };
        return new("payroll", run.Id, run.No, "approved", run.Version, date, $"استحقاق رواتب {HrRules.MonthName(run.Year, run.Month)} ({run.No})", list);
    }

    public static AccountingEvent PayrollPaid(PayrollRun run, decimal net, DateOnly date, string? reference) =>
        new("payroll", run.Id, run.No, "paid", run.Version, date, $"صرف رواتب {HrRules.MonthName(run.Year, run.Month)} ({run.No})" + (reference is null ? "" : $" · مرجع {reference}"),
            [new(PayrollRoles.SalariesPayable, net, 0), new(PayrollRoles.CashOrBank, 0, net)]);

    public static AccountingEvent LoanDisbursed(EmployeeLoan l, string employee, DateOnly date) =>
        new("loan", l.Id, l.No, "disbursed", 1, date, $"{(l.Kind == LoanKind.Advance ? "صرف سلفة" : "صرف قرض")} {l.No} — {employee}",
            [new(PayrollRoles.AdvancesReceivable, l.Amount, 0, Employee: employee), new(PayrollRoles.CashOrBank, 0, l.Amount)]);

    public static AccountingEvent EosApproved(EosSettlement s, string employee, DateOnly date)
    {
        var lines = new List<PostingLine>
        {
            new(PayrollRoles.EosExpense, s.Gratuity, 0, Employee: employee, Memo: "مكافأة نهاية الخدمة"),
            new(PayrollRoles.LeaveEncashmentExpense, s.LeaveAmount, 0, Employee: employee, Memo: "بدل رصيد الإجازات"),
            new(PayrollRoles.AllowancesExpense, s.OtherAdditions, 0, Employee: employee, Memo: "إضافات أخرى"),
            new(PayrollRoles.EosPayable, 0, s.Net, Employee: employee, Memo: "صافي المخالصة"),
            new(PayrollRoles.AdvancesReceivable, 0, s.LoanBalance, Employee: employee, Memo: "رصيد السلف والقروض"),
            new(PayrollRoles.PayrollDeductions, 0, s.OtherDeductions, Employee: employee, Memo: "خصومات أخرى"),
        };
        return new("eos", s.Id, s.No, "approved", 1, date, $"مخالصة نهاية خدمة {s.No} — {employee}", lines);
    }

    public static AccountingEvent EosPaid(EosSettlement s, string employee, DateOnly date) =>
        new("eos", s.Id, s.No, "paid", 1, date, $"صرف مخالصة {s.No} — {employee}", [new(PayrollRoles.EosPayable, s.Net, 0, Employee: employee), new(PayrollRoles.CashOrBank, 0, s.Net)]);
}
