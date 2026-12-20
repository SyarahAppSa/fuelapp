using System.Globalization;
using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace FuelUp.Api.Hr;

/// <summary>
/// Expiry alerts of HR documents and of the dates in the employee file (ID / iqama, passport, fixed-term contract end, end of probation), with the
/// same offsets and the same «sent once» marker table as the fleet documents (<see cref="DocumentService"/>: document_alerts, unique per item,
/// expiry and offset). Recipients: active administrators and accounts with Hr: Edit. The notification links to the employee file.
/// </summary>
public class HrAlerts(FuelUpDb db)
{
    public async Task<List<object>> RunAsync(DateOnly today, CancellationToken ct = default)
    {
        if (!await ModuleGate.IsOnAsync(db, Modules.Hr, ct)) return [];
        var offsets = await new DocumentService(db).OffsetsAsync(ct);
        var emps = await db.HrEmployees.Where(e => e.Status != EmploymentStatus.Terminated).ToDictionaryAsync(e => e.Id, ct);
        if (emps.Count == 0) return [];
        var items = new List<(Guid Key, Guid Emp, string What, DateOnly Expiry)>();
        foreach (var d in await db.HrDocuments.Where(d => d.Expiry != null).ToListAsync(ct))
            if (emps.ContainsKey(d.EmployeeId)) items.Add((d.Id, d.EmployeeId, Controllers.HrController.DocKinds.GetValueOrDefault(d.Kind, d.Kind) + (d.Number is { } n ? $" {n}" : ""), d.Expiry!.Value));
        foreach (var e in emps.Values)
        {
            if (e.IdExpiry is { } i) items.Add((PayrollEngine.DeterministicId($"hr:{e.Id}:id"), e.Id, e.IsSaudi ? "الهوية الوطنية" : "الإقامة", i));
            if (e.PassportExpiry is { } p) items.Add((PayrollEngine.DeterministicId($"hr:{e.Id}:passport"), e.Id, "جواز السفر", p));
            if (e.ContractEnd is { } c) items.Add((PayrollEngine.DeterministicId($"hr:{e.Id}:contract"), e.Id, "عقد العمل (محدد المدة)", c));
            var probation = e.HireDate.AddDays(e.ProbationDays - 1);
            if (e.ProbationDays > 0 && probation >= today.AddDays(-1)) items.Add((PayrollEngine.DeterministicId($"hr:{e.Id}:probation"), e.Id, "فترة التجربة", probation));
        }
        var keys = items.Select(x => x.Key).ToList();
        var sent = (await db.DocumentAlerts.Where(x => keys.Contains(x.DocumentId)).Select(x => new { x.DocumentId, x.Expiry, x.OffsetDays }).ToListAsync(ct)).Select(x => (x.DocumentId, x.Expiry, x.OffsetDays)).ToHashSet();
        var recipients = await new HrService(db, new AuditWriter(db)).HrEditorsAsync(ct);
        var made = new List<object>();
        foreach (var x in items)
        {
            if (DocRules.DueOffset(x.Expiry, today, offsets) is not { } off || sent.Contains((x.Key, x.Expiry, off))) continue;
            var left = x.Expiry.DayNumber - today.DayNumber;
            var date = x.Expiry.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var when = left > 1 ? $"ينتهي بتاريخ {date} (بعد {DocumentService.Days(left)})" : left == 1 ? $"ينتهي غدًا {date}" : left == 0 ? $"ينتهي اليوم {date}" : $"انتهى بتاريخ {date}";
            var emp = emps[x.Emp];
            var text = $"تنبيه موارد بشرية: «{x.What}» — {emp.Name} ({emp.EmpNo}) {when}";
            var link = $"/hr/employees/{emp.Id}";
            foreach (var u in recipients) db.Notifications.Add(new Notification { UserId = u, Text = text, Ref = link, At = DateTimeOffset.UtcNow });
            db.DocumentAlerts.Add(new DocumentAlert { DocumentId = x.Key, Expiry = x.Expiry, OffsetDays = off, SentAt = DateTimeOffset.UtcNow, Recipients = recipients.Count });
            made.Add(new { employeeId = emp.Id, what = x.What, offset = off, text, link, recipients = recipients.Count });
        }
        if (made.Count == 0) return made;
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" }) { db.ChangeTracker.Clear(); return []; }
        return made;
    }
}

/// <summary>Runs the HR expiry check at start-up and daily at 06:05 Saudi time for every company (Documents:AlertsEnabled switches it off too).</summary>
public class HrAlertWorker(OwnerDb owner, ILogger<HrAlertWorker> log, IConfiguration cfg) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        if (!cfg.GetValue("Documents:AlertsEnabled", true) || !cfg.GetValue("Hr:AlertsEnabled", true)) return;
        try { await Task.Delay(TimeSpan.FromSeconds(20), stop); } catch (OperationCanceledException) { return; }
        while (!stop.IsCancellationRequested)
        {
            try
            {
                var tenant = new TenantContext();
                await using var db = owner.Create(tenant);
                var total = 0;
                foreach (var company in await db.Companies.IgnoreQueryFilters().Where(c => c.IsActive).Select(c => c.Id).ToListAsync(stop))
                {
                    tenant.Set(company);
                    total += (await new HrAlerts(db).RunAsync(Ksa.Day(DateTimeOffset.UtcNow), stop)).Count;
                    db.ChangeTracker.Clear();
                }
                if (total > 0) log.LogInformation("HR expiry check: {Count} alert(s) sent", total);
            }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogError(e, "HR expiry check failed"); }
            var now = Ksa.Of(DateTimeOffset.UtcNow);
            var next = now.Date.AddHours(6).AddMinutes(5);
            if (next <= now) next = next.AddDays(1);
            try { await Task.Delay(next - now, stop); } catch (OperationCanceledException) { return; }
        }
    }
}
