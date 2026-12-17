using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

/// <summary>
/// «مركز معالجة التعثر» (docs/OPS-CYCLE.md): late trips, trucks out of service or in the workshop, readiness blocks on scheduled trips — with the
/// affected order and site, the impact on the site tank and eligible alternatives. Reading needs Ops: View or Assign: View; the decision
/// (reassign / reschedule / accept the delay) needs Assign: Edit, goes through the readiness checks and the trip hand-over, is written to the
/// audit log of the trip and the order, and the order owner is notified. Nothing is decided automatically.
/// </summary>
[ApiController, Route("api/disruptions")]
public class DisruptionsController(FuelUpDb db, ActorAccessor actor, DisruptionService svc, ReadinessService readiness, TripService trips, AuditWriter audit) : ControllerBase
{
    private async Task<Actor> Reader()
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.Ops) && !a.Can(Section.Assign)) throw new ForbiddenException();
        return a;
    }

    private async Task<OpsClock> ClockAsync() => new(CompanySettings.Zone(await CompanySettings.GetAsync(db)));

    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await Reader();
        var clock = await ClockAsync();
        var list = await svc.DetectAsync(a, clock, alternatives: true);
        return Ok(new
        {
            now = DateTimeOffset.UtcNow, nowText = clock.When(DateTimeOffset.UtcNow),
            open = list.Count(d => d.Accepted is null), critical = list.Count(d => d.Accepted is null && d.Severity == "critical"), accepted = list.Count(d => d.Accepted != null),
            items = list.Select(d => svc.View(d, a, clock)),
            rules = new
            {
                grace = DisruptionService.Grace.TotalMinutes, roadFactor = Travel.RoadFactor, avgKmh = Travel.AvgKmh, loadHours = Travel.LoadHours,
                text = $"متأخرة: لم تُحمَّل وقد حان وقت التحميل (موعد الوصول − مدة الرحلة) أو مضى موعد الوصول، أو محمّلة وتجاوزت موعد الوصول؛ بعد مهلة {DisruptionService.Grace.TotalMinutes:0} دقيقة. "
                       + $"مدة الرحلة = تحميل {Travel.LoadHours:0} ساعة + المسافة × {Travel.RoadFactor} بسرعة {Travel.AvgKmh:0} كم/س. الرحلات القديمة التي تحتاج إغلاقًا لها إجراء الإغلاق في صفحة الرحلات.",
            },
        });
    }

    /// <summary>Badge of the side menu: disruptions not accepted yet (no alternatives computed).</summary>
    [HttpGet("count")]
    public async Task<IActionResult> Count()
    {
        var a = await Reader();
        var list = await svc.DetectAsync(a, await ClockAsync());
        return Ok(new { open = list.Count(d => d.Accepted is null), critical = list.Count(d => d.Accepted is null && d.Severity == "critical") });
    }

    [HttpPost("{tripId:guid}/resolve")]
    public async Task<IActionResult> Resolve(Guid tripId, ResolveInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Assign, PermissionLevel.Edit);
        var clock = await ClockAsync();
        var now = DateTimeOffset.UtcNow;
        var note = i.Note.Trim();
        var limits = await readiness.LimitsAsync();
        List<string> warnings = [];
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        await trips.LockAsync(tripId);
        var d = (await svc.DetectAsync(a, clock, tripId: tripId)).FirstOrDefault();
        if (d is null)
        {
            if (!await db.Trips.AnyAsync(t => t.Id == tripId)) throw new NotFoundException("الرحلة");
            throw new DomainException("الرحلة ليست في مركز معالجة التعثر الآن: لا تأخر ولا مانع عليها.");
        }
        var t = d.Trip;
        var why = string.Join("، ", d.Reasons.Select(r => r.Text));
        string action, detail;
        switch (i.Action)
        {
            case "reassign":
            {
                if (t.Status != TripStatus.WaitingLoad) throw new DomainException($"الحمولة على الشاحنة في الرحلة {t.No}؛ انقلها من «نقل الطلب» في صفحة الرحلة بقراءة العداد.");
                if (i.VehicleId is not { } vid) throw new DomainException("اختر الشاحنة البديلة.");
                if (vid == t.VehicleId) throw new DomainException("اختر شاحنة غير الشاحنة الحالية.");
                var v = await db.Vehicles.FirstOrDefaultAsync(x => x.Id == vid) ?? throw new NotFoundException("المركبة");
                var assigned = await db.VehicleAssignments.Where(x => x.VehicleId == vid && x.To == null).Select(x => x.DriverId).FirstOrDefaultAsync();
                var driverId = i.DriverId ?? assigned ?? throw new DomainException($"الشاحنة {v.Plate} غير مسندة لسائق؛ أسندها أولًا أو اختر السائق.");
                if (driverId != assigned) throw new DomainException($"الشاحنة {v.Plate} ليست مسندة لهذا السائق؛ لا يستطيع التحميل بها. أسندها له من «الإسناد» أولًا.");
                var newDriver = await db.Drivers.Where(x => x.Id == driverId).Select(x => x.Name).FirstOrDefaultAsync() ?? throw new NotFoundException("السائق");
                var est = (await svc.EstimateAsync(vid, d, now, clock)).Arrival;
                var newEta = i.Eta ?? est;
                if (newEta <= now) throw new DomainException("موعد الوصول الجديد يجب أن يكون في المستقبل.");
                await readiness.LockAsync(vid, driverId);
                var check = await readiness.CheckAsync(vid, driverId, TripPhases.NewWindow(newEta, limits), t.Id);
                var overridden = ReadinessService.Enforce(a, check, i.OverrideReason, $"لا يمكن إسناد الرحلة {t.No} إلى {v.Plate}");
                warnings.AddRange(check.Warnings);
                var (oldPlate, oldDriver, oldEta) = (t.Snapshot?.Plate, t.Snapshot?.DriverName, t.Eta);
                if (t.Eta != newEta) { audit.Write(a, "trip", t.Id, "تعديل موعد وصول الرحلة", $"{clock.When(oldEta)} ← {clock.When(newEta)} — {note}", oldEta?.ToString("o"), newEta.ToString("o")); t.Eta = newEta; }
                await trips.HandoverAsync(a, t.Id, new HandoverInput(driverId, vid, null, null, $"معالجة تعثر: {note}", false));
                if (overridden.Count > 0) readiness.AuditOverride(a, "trip", t.Id, i.OverrideReason!, overridden);
                action = "معالجة تعثر: إسناد بديل";
                detail = $"{oldPlate} / {oldDriver} ← {v.Plate} / {newDriver}؛ الوصول المتوقع {clock.When(newEta)} (الخطة السابقة {clock.When(d.RevisedEta)}) — السبب: {why} — {note}";
                break;
            }
            case "reschedule":
            {
                if (i.Eta is not { } eta || eta <= now) throw new DomainException("حدّد موعد وصول جديدًا في المستقبل.");
                if (eta > now.AddDays(30)) throw new DomainException("الموعد الجديد أبعد من 30 يومًا؛ ألغِ الرحلة وأنشئ حجزًا جديدًا.");
                var old = t.Eta;
                t.Eta = eta;
                if (t.Status == TripStatus.WaitingLoad)
                {
                    var check = await readiness.CheckAsync(t.VehicleId, t.DriverId, TripPhases.NewWindow(eta, limits), t.Id);
                    warnings.AddRange(check.Blocks.Select(b => "ما زال قائمًا: " + b.Text));
                    warnings.AddRange(check.Warnings);
                }
                audit.Write(a, "trip", t.Id, "تعديل موعد وصول الرحلة", $"{clock.When(old)} ← {clock.When(eta)} — {note}", old?.ToString("o"), eta.ToString("o"));
                audit.Notify(t.DriverId, $"تغيّر موعد الطلب {t.No}: الوصول {clock.When(eta)}", t.No);
                action = "معالجة تعثر: موعد جديد";
                detail = $"الوصول {clock.When(old)} ← {clock.When(eta)} — السبب: {why} — {note}";
                break;
            }
            default:   // accept-delay
                action = DisruptionService.AcceptAction;
                detail = $"{note} — السبب: {why}" + (d.RevisedEta is { } re ? $"؛ الوصول المتوقع {clock.When(re)}" : "؛ بلا وصول متوقع");
                break;
        }
        // the accept entry carries the disruption key, so the same disruption stays acknowledged until something changes
        audit.Write(a, "trip", t.Id, action, detail, null, i.Action == "accept-delay" ? d.Key : null);
        CustomerOrder? order = t.OrderId is { } oid ? await db.Orders.FirstOrDefaultAsync(o => o.Id == oid) : null;
        if (order != null) audit.Write(a, "order", order.Id, action, $"{t.No} · {detail}");
        var owner = order?.CreatedBy ?? t.CreatedBy;
        db.Notifications.Add(new Notification
        {
            UserId = owner, At = now, Ref = order != null ? $"/orders/{order.Id}" : $"/trips?open={t.Id}",
            Text = $"{action} — الرحلة {t.No}" + (order != null ? $" في الطلب {order.No}" : "") + $": {note}",
        });
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();

        var after = (await svc.DetectAsync(a, clock, tripId: t.Id, alternatives: true)).FirstOrDefault();
        var fresh = await trips.FindAsync(t.Id);
        return Ok(new
        {
            action = i.Action, label = action, warnings,
            trip = new { fresh!.Id, fresh.No, fresh.Eta, etaText = clock.When(fresh.Eta), fresh.VehicleId, plate = fresh.Snapshot?.Plate, fresh.DriverId, driver = fresh.Snapshot?.DriverName, status = fresh.Status },
            disruption = after is null ? null : svc.View(after, a, clock),
        });
    }
}
