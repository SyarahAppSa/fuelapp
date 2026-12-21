using FuelUp.Api.Controllers;
using FuelUp.Api.Hr;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// «المحاسبة والمالية» ← «الرواتب»: the general ledger's implementation of the HR seam <see cref="IPayrollPosting"/> (docs/HR.md, docs/ACCOUNTING.md §الرواتب).
/// Every HR event is still recorded once in hr_accounting_events (HR's own history and idempotency), then posted through the posting engine
/// with the SAME key — source type, source id and «event:version» are the engine's (source_type, source_id, source_event) — so an event is
/// journalised once, whoever repeats it. The row becomes «posted» with the entry number. When the books cannot take it yet (accounting off,
/// auto-posting off, a date before «بداية الترحيل», a closed period, an unmapped account) the HR operation still succeeds and the row stays
/// «pending-gl»; «ترحيل أحداث الرواتب المعلقة» posts the backlog in order later.
/// </summary>
public sealed class HrGlPosting(FuelUpDb db, HrEventOutbox outbox, PostingEngine engine, ILogger<HrGlPosting> log) : IPayrollPosting
{
    public const string Posted = "posted", Pending = "pending-gl";

    /// <summary>PayrollRoles → «ربط الحسابات» keys (AcctDefaults.Mappings).</summary>
    public static string MapKey(string role) => role switch
    {
        PayrollRoles.SalariesExpense => "payroll_salaries",
        PayrollRoles.AllowancesExpense => "payroll_allowances",
        PayrollRoles.GosiEmployerExpense => "payroll_gosi_expense",
        PayrollRoles.GosiPayable => "payroll_gosi_payable",
        PayrollRoles.SalariesPayable => "payroll_payable",
        PayrollRoles.AdvancesReceivable => "payroll_advances",
        PayrollRoles.PayrollDeductions => "payroll_deductions",
        PayrollRoles.EosExpense => "payroll_eos_expense",
        PayrollRoles.LeaveEncashmentExpense => "payroll_leave_expense",
        PayrollRoles.EosPayable => "payroll_eos_payable",
        PayrollRoles.CashOrBank => "payroll_bank",
        _ => role,
    };

    public async Task<Hr.PostingResult> PostAsync(Actor a, AccountingEvent e, CancellationToken ct = default)
    {
        var first = await outbox.PostAsync(a, e, ct);   // validates balance, records the event once (Added to the caller's unit of work)
        var row = db.HrAccountingEvents.Local.FirstOrDefault(x => x.Key == e.Key) ?? await db.HrAccountingEvents.FirstOrDefaultAsync(x => x.Key == e.Key, ct);
        if (row is null || row.Status == Posted) return first;
        var (ok, entryNo, _) = await TryPostAsync(a, e, ct);
        if (ok) (row.Status, row.ExternalRef) = (Posted, entryNo);
        return new(e.Key, first.Created, row.Status, row.ExternalRef);
    }

    /// <summary>Posts one event through the engine; never throws for a books problem (returns it), so payroll keeps working.</summary>
    public async Task<(bool Ok, string? EntryNo, string? Problem)> TryPostAsync(Actor a, AccountingEvent e, CancellationToken ct = default)
    {
        try
        {
            var svc = (IPostingService)engine;
            var ev = $"{e.Event}:{e.Version}";
            if (await svc.FindAsync(e.SourceType, e.SourceId, ev, ct) is { } done) return (true, done.EntryNo, null);
            // reopening an approved run: the linked reversal of the accrual entry (never an edit of it)
            if (e.Event == "approval-reversed" && await svc.FindAsync(e.SourceType, e.SourceId, $"approved:{e.Version}", ct) is not null)
            {
                var rev = await svc.ReverseAsync(a, e.SourceType, e.SourceId, $"approved:{e.Version}", e.Memo, ct);
                return (true, rev.EntryNo, null);
            }
            var r = await svc.PostAsync(a, new PostingRequest(e.SourceType, e.SourceId, ev, e.SourceNo, e.Date, e.Memo, await LinesAsync(e, ct)), ct);
            return r.Outcome is PostingOutcome.Posted or PostingOutcome.AlreadyPosted ? (true, r.EntryNo, null)
                : (false, null, r.Outcome == PostingOutcome.AccountingOff ? "المحاسبة غير مفعلة." : "الترحيل التلقائي متوقف أو التاريخ قبل بداية الترحيل.");
        }
        catch (DomainException x)
        {
            log.LogWarning("Payroll event {Key} left pending for the ledger: {Problem}", e.Key, x.Message);
            return (false, null, x.Message);
        }
    }

    /// <summary>The event's lines by «ربط الحسابات» key with their dimensions (department, branch, project → contract, vehicle → truck, employee → party).</summary>
    private async Task<List<LedgerLine>> LinesAsync(AccountingEvent e, CancellationToken ct)
    {
        var plates = e.Lines.Select(l => l.Vehicle).Where(v => !string.IsNullOrWhiteSpace(v)).Distinct().ToList();
        var vehicles = plates.Count == 0 ? [] : await db.Vehicles.Where(v => plates.Contains(v.Plate)).Select(v => new { v.Id, v.Plate }).ToListAsync(ct);
        var nos = e.Lines.Select(l => ProjectNo(l.Project)).Where(n => n != null).Distinct().ToList();
        var contracts = nos.Count == 0 ? [] : await db.Contracts.Where(c => nos.Contains(c.No)).Select(c => new { c.Id, c.No }).ToListAsync(ct);
        var lines = e.Lines.Where(l => l.Debit != 0 || l.Credit != 0).Select(l => new LedgerLine(MapKey(l.Role), null, l.Debit, l.Credit,
            Memo: l.Memo ?? (l.Employee is null ? e.Memo : $"{e.Memo} — {l.Employee}"), PartyName: l.Employee,
            VehicleId: vehicles.FirstOrDefault(v => v.Plate == l.Vehicle)?.Id, ContractId: contracts.FirstOrDefault(c => c.No == ProjectNo(l.Project))?.Id,
            DocType: e.SourceType, DocId: e.SourceId, DocNo: e.SourceNo, Department: l.Department, Branch: l.Branch)).ToList();

        // trip allowances («ردود السائقين») paid through the run were already expensed when approved (Dr 5110 · Cr driver dues): the run moves them
        // from the driver's dues to the net salary instead of expensing them twice.
        if (e.SourceType == "payroll" && e.Event == "approved")
        {
            var links = await db.PayrollAllowanceLinks.Where(x => x.RunId == e.SourceId && x.Active && x.Amount > 0).ToListAsync(ct);
            foreach (var link in links)
            {
                if (await engine.ExistingAsync("allowance", link.AllowanceId, "approve", ct) is null) continue;   // never posted: it is payroll expense here
                var al = await db.DriverAllowances.FirstOrDefaultAsync(x => x.Id == link.AllowanceId, ct);
                if (al is null) continue;
                lines.Add(new LedgerLine("driver_dues", null, link.Amount, 0, $"رد السائق {al.DriverName} · الرحلة {al.TripNo} — صُرف ضمن المسير {e.SourceNo}",
                    DriverId: al.DriverId, TripId: al.TripId, DocType: "allowance", DocId: al.Id, DocNo: al.TripNo));
                lines.Add(new LedgerLine("payroll_allowances", null, 0, link.Amount, $"رد السائق {al.TripNo} مُحمّل على التكاليف عند اعتماده"));
            }
        }
        return lines;
    }

    private static string? ProjectNo(string? project) => string.IsNullOrWhiteSpace(project) ? null : project.Split(" — ")[0].Trim();

    /// <summary>Rebuilds an outbox row as its event (the key's last part is the version).</summary>
    public static AccountingEvent FromRow(HrAccountingEvent r) =>
        new(r.SourceType, r.SourceId, r.SourceNo, r.Event, int.TryParse(r.Key.Split(':').Last(), out var v) ? v : 1, r.Date, r.Memo, r.Lines);
}

/// <summary>«أحداث الرواتب في الدفاتر»: HR events and whether each reached the ledger; the backlog is posted in order on demand.</summary>
[ApiController, Route("api/accounting/payroll-events"), Module(Modules.Accounting)]
public class PayrollEventsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, HrGlPosting gl) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? status)
    {
        var a = await actor.GetAsync(); a.Require(Section.Accounting, PermissionLevel.View);
        var set = db.HrAccountingEvents.AsQueryable();
        if (!string.IsNullOrWhiteSpace(status)) set = set.Where(x => x.Status == status);
        var rows = await set.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        var pending = await db.HrAccountingEvents.CountAsync(x => x.Status == HrGlPosting.Pending);
        return Ok(new
        {
            pending,
            rows = rows.Select(x => new { x.Id, x.Key, x.SourceType, x.SourceId, x.SourceNo, x.Event, x.Date, x.Memo, x.Total, x.Status, statusLabel = x.Status == HrGlPosting.Posted ? "مرحّل" : "بانتظار الدفاتر", entryNo = x.ExternalRef, x.CreatedAt }),
        });
    }

    /// <summary>Posts the pending events in the order they happened (AcctPost: Edit). Idempotent: an event already in the ledger is only marked.</summary>
    [HttpPost("post-pending")]
    public async Task<IActionResult> PostPending()
    {
        var a = await actor.GetAsync(); a.Require(Section.AcctPost, PermissionLevel.Edit);
        var rows = await db.HrAccountingEvents.Where(x => x.Status == HrGlPosting.Pending).OrderBy(x => x.CreatedAt).Take(200).ToListAsync();
        var posted = 0; var problems = new List<string>();
        foreach (var r in rows)
        {
            var (ok, no, problem) = await gl.TryPostAsync(a, HrGlPosting.FromRow(r));
            if (ok) { (r.Status, r.ExternalRef) = (HrGlPosting.Posted, no); posted++; await db.SaveChangesAsync(); }
            else { problems.Add($"{r.SourceNo} ({r.Event}): {problem}"); break; }   // keep the order: a later event waits for the earlier one
        }
        if (posted > 0) { audit.Write(a, "accounting", Guid.Empty, "ترحيل أحداث الرواتب المعلقة", $"{posted} حدث"); await db.SaveChangesAsync(); }
        return Ok(new { posted, remaining = await db.HrAccountingEvents.CountAsync(x => x.Status == HrGlPosting.Pending), problems });
    }
}
