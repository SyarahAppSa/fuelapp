using System.Globalization;
using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// One thing a user can do from the board: open a page (<c>link</c>), call an endpoint (<c>post</c>, with a written reason when
/// <see cref="NeedsReason"/>) or upload a file (<c>upload</c>, the document code in <see cref="Param"/>). Only actions the caller's
/// permissions allow are returned; the endpoint checks them again.
/// </summary>
public record WorkAction(string Key, string Label, string Kind, string Href, bool NeedsReason = false, string? ReasonField = null, string? Param = null);

/// <summary>
/// An action item («يحتاج إجراء»), computed from live records on each request. <see cref="Relation"/> is «act» for the person who
/// must do the step and «follow» for the one waiting on it (e.g. the storekeeper waiting for the employee to accept a hand-over).
/// </summary>
public record WorkItem(string Id, string Kind, string KindLabel, string Title, string Reason, string RecordType, Guid RecordId, string RecordNo, string Link,
    string Owner, string? OwnerUser, string NextOwner, DateTimeOffset? DueAt, bool Overdue, string Severity, string Relation, string? FollowNote,
    List<WorkAction> Actions, DateTimeOffset At);

/// <summary>One cause that keeps a truck or a driver out of dispatch, with the record to fix it, who fixes it and whether the caller can.</summary>
public record FleetBlock(string Code, string Text, bool Overridable, string? Ref, Guid? RefId, string Fixer, string? FixLink, string FixLabel, bool Blocking);

/// <summary>
/// «لوحة عملي»: derives the action items of the caller from orders, trips, fill reports, documents, fleet readiness, work orders and
/// custody hand-overs. Ownership is decided by permissions (who may do the step), never by role names; items tied to one person
/// (the driver who must accept a hand-over or fix a returned report) go to that person.
/// </summary>
public class WorkService(FuelUpDb db, ReadinessService readiness, DocumentService docs, TripService trips, DisruptionService disruptions, SiteOverviewBuilder sites)
{
    private sealed class Cand
    {
        public string Kind = "", Title = "", Reason = "", RecordType = "", RecordNo = "", Link = "", Owner = "", Next = "", Severity = WorkRules.Medium;
        public Guid RecordId; public string? OwnerUser, FollowNote; public DateTimeOffset? Due; public bool Overdue; public DateTimeOffset At;
        public string? Key;
        public Func<Actor, bool> Acts = _ => false;
        public Func<Actor, bool> Follows = _ => false;
        public List<(WorkAction Action, Func<Actor, bool> Allowed)> Actions = [];
        public Cand Act(WorkAction w, Func<Actor, bool> allowed) { Actions.Add((w, allowed)); return this; }
    }

    private static WorkAction Open(string link, string label = "فتح السجل") => new("open", label, "link", link);
    private static string N(decimal v) => v.ToString("#,0", CultureInfo.InvariantCulture);
    private static string D(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    // who may do what (the same rules as the endpoints that perform the step)
    private static bool OpsEdit(Actor a) => a.Can(Section.Ops, PermissionLevel.Edit);
    private static bool Approver(Actor a) => a.Can(Section.Approve, PermissionLevel.Edit);
    private static bool FrEdit(Actor a) => a.Can(Section.FillReports, PermissionLevel.Edit);
    private static bool DocsEdit(Actor a) => a.Can(Section.Documents, PermissionLevel.Edit);
    private static bool AssignEdit(Actor a) => a.Can(Section.Assign, PermissionLevel.Edit);
    private static bool CustodyEdit(Actor a) => a.Can(Section.Custody, PermissionLevel.Edit);
    private static bool MetersEdit(Actor a) => a.Can(Section.Meters, PermissionLevel.Edit);
    private static bool IsDriver(Actor a, Guid driverId) => a.DriverId == driverId && a.Can(Section.Driver, PermissionLevel.Edit);

    // ── fleet readiness (shared by the inbox and the readiness list) ───────────────────────────────────────────────
    private record ExpiredDoc(Guid Id, Guid OwnerId, string? Number, DateOnly Expiry, string Name, int SortOrder);
    public record FleetRow(string Kind, Guid Id, string Name, string? Sub, Guid? PairId, string? PairName, List<FleetBlock> Blocks, List<string> Info);

    /// <summary>
    /// Every truck and driver with what keeps it out of dispatch now (same codes and wording as <see cref="ReadinessService"/>):
    /// status, open work order, expired mandatory document (with its number), leave today, running trip. Computed in a few queries.
    /// </summary>
    public async Task<(List<FleetRow> Trucks, List<FleetRow> Drivers)> FleetAsync(CancellationToken ct = default)
    {
        var now = DateTimeOffset.UtcNow;
        var today = Ksa.Day(now);
        var vehicles = await db.Vehicles.AsNoTracking().OrderBy(v => v.Plate).ToListAsync(ct);
        var drivers = await db.Drivers.AsNoTracking().OrderBy(d => d.Name).ToListAsync(ct);
        var assigned = await db.VehicleAssignments.AsNoTracking().Where(x => x.To == null && x.DriverId != null).Select(x => new { x.VehicleId, DriverId = x.DriverId!.Value }).ToListAsync(ct);
        var wos = (await db.WorkOrders.AsNoTracking().Where(w => !w.Closed).OrderBy(w => w.OpenedAt).ToListAsync(ct)).ToLookup(w => w.VehicleId);
        var leaves = (await db.DriverLeaves.AsNoTracking().Where(x => x.CancelledAt == null && x.From <= today && x.To >= today).ToListAsync(ct)).ToLookup(x => x.DriverId);
        var docRows = await db.Documents.AsNoTracking().Where(d => d.Expiry != null && d.Expiry < today)
            .Join(db.DocumentTypes.Where(t => t.IsActive && t.MandatoryForDispatch), d => d.TypeId, t => t.Id, (d, t) => new ExpiredDoc(d.Id, d.OwnerId, d.Number, d.Expiry!.Value, t.Name, t.SortOrder))
            .ToListAsync(ct);
        var expired = docRows.OrderBy(x => x.SortOrder).ToLookup(x => x.OwnerId);
        var limits = await readiness.LimitsAsync(ct);
        var running = (await db.Trips.AsNoTracking().Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers)
                .Where(t => t.Status == TripStatus.Loaded || t.Status == TripStatus.EnRoute || t.Status == TripStatus.Arrived || t.Status == TripStatus.Unloading).ToListAsync(ct))
            .Select(t => (t, p: TripPhases.Of(t, now, limits))).Where(x => x.p.Phase != TripPhases.Stale).ToList();
        var dname = drivers.ToDictionary(d => d.Id, d => d.Name);
        var plate = vehicles.ToDictionary(v => v.Id, v => v.Plate);

        static FleetBlock DocBlock(string ownerKind, string ownerName, ExpiredDoc x) => new(ReadinessRules.DocExpired,
            $"وثيقة «{x.Name}»{(string.IsNullOrEmpty(x.Number) ? "" : $" رقم {x.Number}")} {(ownerKind == "driver" ? "للسائق" : "للمركبة")} {ownerName} منتهية بتاريخ {D(x.Expiry)}",
            ReadinessRules.Overridable(ReadinessRules.DocExpired), x.Number ?? x.Name, x.Id, WorkRules.DocsOwner, $"/documents/{x.Id}", "تجديد الوثيقة", true);

        var trucks = vehicles.Select(v =>
        {
            var blocks = new List<FleetBlock>(); var info = new List<string>();
            if (v.Status != VehicleStatus.Active)
                blocks.Add(new(ReadinessRules.VehicleStatusCode,
                    $"المركبة {v.Plate} «{ReadinessRules.StatusLabel(v.Status)}»" + (v.StatusSince is { } since ? $" منذ {ReadinessRules.Day(Ksa.Day(since))}" : "") + (string.IsNullOrWhiteSpace(v.StatusReason) ? "" : $" ({v.StatusReason})"),
                    false, ReadinessRules.StatusLabel(v.Status), v.Id, WorkRules.AssignOwner, $"/custody/truck/{v.Id}?tab=ready", "إعادة المركبة للخدمة", true));
            foreach (var w in wos[v.Id])
                blocks.Add(new(ReadinessRules.Maintenance, $"المركبة {v.Plate} في الصيانة: أمر الصيانة {w.No} ({w.Type}) مفتوح منذ {ReadinessRules.Day(Ksa.Day(w.OpenedAt))}", true, w.No, w.Id,
                    WorkRules.Workshop, $"/custody/truck/{v.Id}", "إغلاق أمر الصيانة", true));
            foreach (var x in expired[v.Id]) blocks.Add(DocBlock("vehicle", v.Plate, x));
            var run = running.FirstOrDefault(r => r.t.VehicleId == v.Id);
            if (run.t != null)
                blocks.Add(new(ReadinessRules.RunningConflict, $"المركبة {v.Plate} في رحلة جارية {run.t.No} («{TripWorkflow.Label(run.t.Status)}») حتى {ReadinessService.When(run.p.WindowEnd!.Value)} تقريبًا",
                    false, run.t.No, run.t.Id, WorkRules.DriverRole, $"/trips/{run.t.Id}", "متابعة الرحلة", false));
            var drv = assigned.FirstOrDefault(x => x.VehicleId == v.Id)?.DriverId;
            if (drv is null) info.Add("لا يوجد سائق مسند لها");
            return new FleetRow("vehicle", v.Id, v.Plate, v.InternalNo, drv, drv is { } d ? dname.GetValueOrDefault(d) : null, blocks, info);
        }).ToList();

        var people = drivers.Select(d =>
        {
            var blocks = new List<FleetBlock>(); var info = new List<string>();
            foreach (var x in leaves[d.Id])
                blocks.Add(new(ReadinessRules.DriverLeave, $"السائق {d.Name} في {x.Kind} من {ReadinessRules.Day(x.From)} إلى {ReadinessRules.Day(x.To)}", false, x.Kind, x.Id,
                    WorkRules.AssignOwner, "/assign", "إدارة الإجازات", true));
            foreach (var x in expired[d.Id]) blocks.Add(DocBlock("driver", d.Name, x));
            var run = running.FirstOrDefault(r => r.t.DriverId == d.Id);
            if (run.t != null)
                blocks.Add(new(ReadinessRules.RunningConflict, $"السائق {d.Name} في رحلة جارية {run.t.No} («{TripWorkflow.Label(run.t.Status)}») حتى {ReadinessService.When(run.p.WindowEnd!.Value)} تقريبًا",
                    false, run.t.No, run.t.Id, WorkRules.DriverRole, $"/trips/{run.t.Id}", "متابعة الرحلة", false));
            var veh = assigned.FirstOrDefault(x => x.DriverId == d.Id)?.VehicleId;
            if (veh is null) info.Add("لا توجد مركبة مسندة له");
            return new FleetRow("driver", d.Id, d.Name, d.EmpNo, veh, veh is { } v ? plate.GetValueOrDefault(v) : null, blocks, info);
        }).ToList();
        return (trucks, people);
    }

    /// <summary>Who may fix a readiness block (the endpoint that removes it): documents → Documents:Edit, work order → workshop, status / leave → Assign:Edit.</summary>
    public static bool CanFix(Actor a, string code) => code switch
    {
        ReadinessRules.DocExpired => DocsEdit(a),
        ReadinessRules.Maintenance => CustodyController.EditsWorkOrders(a),
        ReadinessRules.VehicleStatusCode or ReadinessRules.DriverLeave => AssignEdit(a),
        _ => false,
    };

    // ── the inbox ─────────────────────────────────────────────────────────────────────────────────────────────────
    public async Task<List<WorkItem>> InboxAsync(Actor a, CancellationToken ct = default)
    {
        var now = DateTimeOffset.UtcNow;
        var list = new List<Cand>();
        var limits = await readiness.LimitsAsync(ct);

        // customer orders: missing document → ready to dispatch → late → ready to close
        if (OpsEdit(a))
        {
            var open = await db.Orders.AsNoTracking().Where(o => o.Status == OrderStatus.New || o.Status == OrderStatus.Planned || o.Status == OrderStatus.InProgress || o.Status == OrderStatus.Delivered).ToListAsync(ct);
            var ids = open.Select(o => o.Id).ToList();
            var tripsBy = (await db.Trips.AsNoTracking().Include(x => x.Loading).Include(x => x.Deliveries).Where(x => x.OrderId != null && ids.Contains(x.OrderId.Value)).ToListAsync(ct)).ToLookup(x => x.OrderId!.Value);
            var tol = await trips.ToleranceAsync(ct);
            var policy = await OrderDocs.PolicyAsync(db, ct);
            var codes = (await db.Attachments.AsNoTracking().Where(x => x.OwnerType == OrderDocs.OwnerType && ids.Contains(x.OwnerId)).Select(x => new { x.OwnerId, x.Kind }).ToListAsync(ct)).ToLookup(x => x.OwnerId, x => x.Kind);
            foreach (var o in open)
            {
                var t = OrderService.Totals(o, tripsBy[o.Id], tol);
                var missing = policy.Missing(o.Type, o.CreatedAt, codes[o.Id]);
                var active = tripsBy[o.Id].Where(x => x.Status != TripStatus.Cancelled).ToList();
                var step = WorkRules.OrderStep(o.Status, t.ToDispatch, missing.Count, t.Late, active.Count > 0 && active.All(x => x.Status == TripStatus.Approved));
                if (step is null) continue;
                var link = $"/orders/{o.Id}";
                var who = $"العميل {o.CustomerName}، {N(o.QtyRequested)} لتر {o.Product}";
                var c = new Cand { Kind = step, RecordType = "order", RecordId = o.Id, RecordNo = o.No, Link = link, At = o.CreatedAt, Acts = OpsEdit };
                switch (step)
                {
                    case WorkRules.OrderDocMissing:
                        c.Title = $"الطلب {o.No} ناقص مستند";
                        c.Reason = $"ناقص مستند: {OrderDocPolicy.MissingText(missing)} — لا يمكن إسناد الطلب {o.No} ({who}) قبل إرفاقه";
                        c.Owner = WorkRules.OrderOwner; c.Next = $"{WorkRules.Dispatcher}: إسناد الرحلات بعد إرفاق المستند";
                        c.Due = o.RequestedFrom ?? o.CreatedAt.AddHours(24); c.Overdue = now > c.Due; c.Severity = o.Priority == OrderPriority.Urgent || c.Overdue ? WorkRules.High : WorkRules.Medium;
                        foreach (var m in missing) c.Act(new WorkAction("upload", $"إرفاق «{m.Name}»", "upload", $"/api/orders/{o.Id}/documents", Param: m.Code), OpsEdit);
                        break;
                    case WorkRules.OrderDispatch:
                        c.Title = $"الطلب {o.No} جاهز للإسناد";
                        c.Reason = $"متبقٍ للإسناد {N(t.ToDispatch)} لتر من {N(o.QtyRequested)} ({who}، {o.Site})" + (o.RequestedFrom is { } rf ? $"؛ موعد التسليم من {Ksa.Text(rf)}" : "") + (t.Late ? " — تجاوز موعد التسليم" : "");
                        c.Owner = WorkRules.Dispatcher; c.Next = $"{WorkRules.DriverRole}: التحميل والتسليم";
                        c.Due = o.RequestedFrom ?? o.RequestedTo ?? o.CreatedAt.AddHours(24); c.Overdue = t.Late || now > c.Due; c.Severity = o.Priority == OrderPriority.Urgent || c.Overdue ? WorkRules.High : WorkRules.Medium;
                        c.Act(new WorkAction("dispatch", "إسناد شاحنة", "link", $"/dispatch?order={o.Id}"), OpsEdit);
                        break;
                    case WorkRules.OrderLate:
                        c.Title = $"الطلب {o.No} متأخر";
                        c.Reason = $"انتهى موعد التسليم {Ksa.Text(o.RequestedTo)} والمتبقي {N(t.Remaining)} لتر لم يُسلَّم ({who})";
                        c.Owner = WorkRules.Dispatcher; c.Next = $"{WorkRules.DriverRole}: إكمال التسليم";
                        c.Due = o.RequestedTo; c.Overdue = true; c.Severity = WorkRules.High;
                        break;
                    case WorkRules.OrderClose:
                        c.Title = $"الطلب {o.No} جاهز للإغلاق";
                        c.Reason = $"سُلّم {N(t.Delivered)} لتر من {N(o.QtyRequested)} واعتُمدت كل رحلاته ({active.Count})؛ راجع الكميات وأغلق الطلب";
                        c.Owner = WorkRules.OrderOwner; c.Next = "لا خطوات بعد الإغلاق";
                        var last = active.Max(x => x.ApprovedAt) ?? o.CreatedAt;
                        c.Due = last.AddDays(limits.ApprovalDays); c.Overdue = now > c.Due; c.Severity = WorkRules.Low;
                        break;
                }
                c.Act(Open(link, "فتح الطلب"), _ => true);
                list.Add(c);
            }
        }

        // trips: stale ones to close, unloaded ones to approve (when no fill report carries the approval), hand-overs, corrections
        var seesTrips = OpsEdit(a) || Approver(a) || FrEdit(a);
        if (seesTrips || a.DriverId != null)
        {
            var q = db.Trips.AsNoTracking().Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers)
                .Where(t => t.Status != TripStatus.Approved && t.Status != TripStatus.Cancelled);
            if (!seesTrips) q = q.Where(t => t.DriverId == a.DriverId || t.Handovers.Any(h => h.ToDriverId == a.DriverId && h.Ack == AckState.Pending));
            var openTrips = await q.ToListAsync(ct);
            var tids = openTrips.Select(t => t.Id).ToList();
            var reports = await db.FillReports.AsNoTracking().Where(r => tids.Contains(r.TripId)).ToDictionaryAsync(r => r.TripId, ct);
            foreach (var t in openTrips)
            {
                var p = TripPhases.Of(t, now, limits);
                var rep = reports.GetValueOrDefault(t.Id);
                var step = WorkRules.TripStep(t.Status, p.Phase, rep?.Status);
                var link = $"/trips/{t.Id}";
                var who = $"{t.Snapshot?.DriverName} · {t.Snapshot?.Plate} · {t.Snapshot?.CustomerName}";
                if (step == WorkRules.TripStale && seesTrips)
                    list.Add(new Cand
                    {
                        Kind = step, Title = $"الرحلة {t.No} قديمة تحتاج إغلاقًا", Reason = $"{p.StaleReason} — الرحلة {t.No} ({who})", RecordType = "trip", RecordId = t.Id, RecordNo = t.No,
                        Link = link, Owner = WorkRules.Dispatcher, Next = t.Loading is null ? "تُلغى الرحلة وتُحرَّر الشاحنة" : $"{WorkRules.Approver}: قرار المراجعة", Overdue = true, Severity = WorkRules.High,
                        Due = TripPhases.LastActivity(t), At = t.CreatedAt, Acts = OpsEdit,
                    }.Act(new WorkAction("close-stale", "إغلاق الرحلة القديمة", "post", $"/api/trips/{t.Id}/close-stale", true, "reason"), OpsEdit).Act(Open(link, "فتح الرحلة"), _ => true));
                else if (step == WorkRules.TripApproval && seesTrips)
                {
                    var done = TripPhases.UnloadedAt(t) ?? TripPhases.LastActivity(t);
                    list.Add(new Cand
                    {
                        Kind = step, Title = t.Status == TripStatus.UnderReview ? $"الرحلة {t.No} تحت المراجعة" : $"الرحلة {t.No} بانتظار الاعتماد",
                        Reason = (t.Status == TripStatus.UnderReview ? $"تحتاج قرارًا: {t.ReviewReason}" : "اكتمل التفريغ والمطابقة سليمة") + $" — {who}",
                        RecordType = "trip", RecordId = t.Id, RecordNo = t.No, Link = link, Owner = WorkRules.Approver, Next = t.OrderId != null ? $"{WorkRules.OrderOwner}: متابعة الطلب حتى الإغلاق" : "لا خطوات بعد الاعتماد",
                        Due = done.AddDays(limits.ApprovalDays), Overdue = now > done.AddDays(limits.ApprovalDays), Severity = t.Status == TripStatus.UnderReview ? WorkRules.High : WorkRules.Medium,
                        At = done, Acts = Approver,
                    }.Act(Open(link, "فتح الرحلة للاعتماد"), _ => true));
                }
                foreach (var h in t.Handovers.Where(h => h.Ack == AckState.Pending && h.Kind == HandoverKind.Driver && h.ToDriverId != null))
                {
                    var toName = await db.Drivers.Where(d => d.Id == h.ToDriverId).Select(d => d.Name).FirstOrDefaultAsync(ct);
                    list.Add(new Cand
                    {
                        Kind = WorkRules.HandoverAck, Key = h.Id.ToString(), Title = $"تأكيد استلام الرحلة {t.No}", Reason = $"نُقلت مسؤولية الرحلة {t.No} إلى السائق {toName} ({h.Note}) ولم يؤكدها بعد",
                        RecordType = "trip", RecordId = t.Id, RecordNo = t.No, Link = link, Owner = WorkRules.DriverRole, OwnerUser = toName, Next = $"{WorkRules.DriverRole}: متابعة تنفيذ الرحلة",
                        Due = h.At.AddHours(12), Overdue = now > h.At.AddHours(12), Severity = WorkRules.Medium, At = h.At,
                        Acts = x => IsDriver(x, h.ToDriverId!.Value), Follows = OpsEdit, FollowNote = $"بانتظار تأكيد السائق {toName}",
                    }.Act(Open(link, "فتح الرحلة"), x => x.Can(Section.Ops) || IsDriver(x, h.ToDriverId!.Value)));
                }
            }
        }
        if (Approver(a))
        {
            var corr = await db.TripCorrections.AsNoTracking().Where(c => c.State == ApprovalState.Pending).Join(db.Trips, c => c.TripId, t => t.Id, (c, t) => new { c, t.No }).ToListAsync(ct);
            foreach (var x in corr)
                list.Add(new Cand
                {
                    Kind = WorkRules.Correction, Key = x.c.Id.ToString(), Title = $"طلب تصحيح «{x.c.Field}» في الرحلة {x.No}", Reason = $"من {x.c.OldValue ?? "—"} إلى {x.c.NewValue}: {x.c.Reason}",
                    RecordType = "trip", RecordId = x.c.TripId, RecordNo = x.No, Link = $"/trips/{x.c.TripId}", Owner = WorkRules.Approver, Next = "تُحدَّث الرحلة بعد القرار",
                    Due = x.c.At.AddDays(2), Overdue = now > x.c.At.AddDays(2), At = x.c.At, Acts = Approver,
                }.Act(Open($"/trips/{x.c.TripId}", "فتح الرحلة"), _ => true));
        }
        if (MetersEdit(a))
        {
            var pending = await db.MeterBaselines.AsNoTracking().Where(b => b.State == ApprovalState.Pending).Join(db.Meters, b => b.MeterId, m => m.Id, (b, m) => new { b, m.Serial }).ToListAsync(ct);
            foreach (var x in pending)
                list.Add(new Cand
                {
                    Kind = WorkRules.Baseline, Key = x.b.Id.ToString(), Title = $"قراءة تأسيسية للعداد {x.Serial}", Reason = $"قراءة {N(x.b.Reading)} بانتظار الاعتماد؛ رحلات العداد تذهب للمراجعة حتى تُعتمد",
                    RecordType = "meter", RecordId = x.b.MeterId, RecordNo = x.Serial, Link = "/meters", Owner = WorkRules.MetersOwner, Next = "تُعتمد رحلات العداد بعدها",
                    Due = x.b.At.AddDays(2), Overdue = now > x.b.At.AddDays(2), At = x.b.At, Acts = MetersEdit,
                }.Act(Open("/meters", "فتح العدادات"), _ => true));
        }

        // fill reports: to review (reviewers), returned to the driver and retakes (the driver acts, reviewers follow)
        if (FrEdit(a) || Approver(a) || a.DriverId != null)
        {
            var rq = db.FillReports.AsNoTracking().Where(r => r.Status == FillReportStatus.Submitted || r.Status == FillReportStatus.NeedsReview || r.Status == FillReportStatus.Returned);
            if (!(FrEdit(a) || Approver(a))) rq = rq.Where(r => r.DriverId == a.DriverId);
            foreach (var r in await rq.ToListAsync(ct))
            {
                var link = $"/fill-reports/{r.Id}";
                if (r.Status == FillReportStatus.Returned)
                {
                    var since = r.ReviewedAt ?? r.SubmittedAt ?? r.StartedAt;
                    list.Add(new Cand
                    {
                        Kind = WorkRules.FillReportReturned, Title = $"تقرير التعبئة {r.No} أعيد للسائق", Reason = $"أعيد للسائق {r.DriverName}: {r.ReviewNote} (الرحلة {r.TripNo}، {r.Plate})",
                        RecordType = "fillreport", RecordId = r.Id, RecordNo = r.No, Link = link, Owner = WorkRules.DriverRole, OwnerUser = r.DriverName, Next = $"{WorkRules.Reviewer}: مراجعة التقرير بعد إعادة إرساله",
                        Due = since.AddHours(24), Overdue = now > since.AddHours(24), At = since, Acts = x => IsDriver(x, r.DriverId), Follows = FrEdit, FollowNote = $"بانتظار تصحيح السائق {r.DriverName}",
                    }.Act(Open(link, "فتح التقرير"), x => x.Can(Section.FillReports)));
                }
                else if (FrEdit(a) || Approver(a))
                {
                    var since = r.SubmittedAt ?? r.StartedAt;
                    list.Add(new Cand
                    {
                        Kind = WorkRules.FillReportReview, Title = $"تقرير التعبئة {r.No} بانتظار المراجعة",
                        Reason = (r.Status == FillReportStatus.NeedsReview ? $"بحاجة إلى مراجعة: {r.ReviewReasons}" : "أرسله السائق كاملًا ومتطابقًا") + $" — {r.DriverName} · {r.Plate} · الرحلة {r.TripNo}",
                        RecordType = "fillreport", RecordId = r.Id, RecordNo = r.No, Link = link, Owner = WorkRules.Reviewer, Next = "اعتماد واحد يعتمد التقرير والرحلة",
                        Due = since.AddDays(limits.ApprovalDays), Overdue = now > since.AddDays(limits.ApprovalDays), Severity = r.Status == FillReportStatus.NeedsReview ? WorkRules.High : WorkRules.Medium,
                        At = since, Acts = FrEdit,
                    }.Act(Open(link, "فتح التقرير للمراجعة"), x => x.Can(Section.FillReports)));
                }
            }
            var retq = db.RetakeRequests.AsNoTracking().Where(x => x.ResolvedAt == null).Join(db.FillReports, x => x.ReportId, r => r.Id, (x, r) => new { x, r.No, r.DriverId, r.DriverName, r.TripNo });
            if (!FrEdit(a)) retq = retq.Where(x => x.DriverId == a.DriverId);
            foreach (var x in await retq.ToListAsync(ct))
            {
                var slot = FillReportsController.Slots.Where(s => s.Kind == x.x.Kind).Select(s => s.Label).FirstOrDefault() ?? x.x.Kind;
                list.Add(new Cand
                {
                    Kind = WorkRules.Retake, Key = x.x.Id.ToString(), Title = $"إعادة تصوير «{slot}» — {x.No}", Reason = $"طلب المشرف من السائق {x.DriverName} إعادة تصوير «{slot}»: {x.x.Note} (الرحلة {x.TripNo})",
                    RecordType = "fillreport", RecordId = x.x.ReportId, RecordNo = x.No, Link = $"/loading-docs/{x.x.ReportId}", Owner = WorkRules.DriverRole, OwnerUser = x.DriverName,
                    Next = $"{WorkRules.Reviewer}: مراجعة الصورة الجديدة", Due = x.x.RequestedAt.AddHours(24), Overdue = now > x.x.RequestedAt.AddHours(24), At = x.x.RequestedAt,
                    Acts = y => IsDriver(y, x.DriverId), Follows = FrEdit, FollowNote = $"بانتظار السائق {x.DriverName}",
                }.Act(Open($"/loading-docs/{x.x.ReportId}", "فتح توثيق التعبئة"), y => y.Can(Section.FillReports)));
            }
        }

        // fleet: a truck / driver out of dispatch → whoever can remove the cause acts, the dispatcher follows
        var workshop = CustodyController.EditsWorkOrders(a);
        if (DocsEdit(a) || AssignEdit(a) || workshop || OpsEdit(a))
        {
            var (trucks, people) = await FleetAsync(ct);
            foreach (var row in trucks.Concat(people))
                foreach (var b in row.Blocks.Where(b => b.Blocking))
                {
                    var truck = row.Kind == "vehicle";
                    var code = b.Code;
                    Func<Actor, bool> fix = x => CanFix(x, code);
                    var c = new Cand
                    {
                        Kind = code == ReadinessRules.Maintenance ? WorkRules.WorkOrderOpen : truck ? WorkRules.TruckNotReady : WorkRules.DriverNotReady, Key = $"{code}:{b.RefId}",
                        Title = code == ReadinessRules.Maintenance ? $"أمر الصيانة {b.Ref} — المركبة {row.Name}" : truck ? $"المركبة {row.Name} غير جاهزة للإسناد" : $"السائق {row.Name} غير جاهز للإسناد",
                        Reason = b.Text, RecordType = truck ? "vehicle" : "driver", RecordId = row.Id, RecordNo = row.Name, Link = b.FixLink ?? "", Owner = b.Fixer,
                        Next = $"{WorkRules.Dispatcher}: {(truck ? "تصبح المركبة متاحة للإسناد" : "يصبح السائق متاحًا للإسناد")}", Severity = code == ReadinessRules.DriverLeave ? WorkRules.Low : WorkRules.High,
                        Acts = fix, Follows = OpsEdit, FollowNote = $"{(truck ? "المركبة" : "السائق")} خارج الإسناد حتى {b.FixLabel}", At = now,
                    };
                    if (code == ReadinessRules.DocExpired)
                    {
                        var d = await db.Documents.AsNoTracking().Where(x => x.Id == b.RefId).Select(x => new { x.Expiry, x.UpdatedAt }).FirstAsync(ct);
                        c.Due = d.Expiry is { } e ? new DateTimeOffset(e.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)) : null; c.Overdue = true; c.At = d.UpdatedAt;
                        c.Act(new WorkAction("renew", "تجديد الوثيقة", "link", b.FixLink!), DocsEdit);
                    }
                    else if (code == ReadinessRules.Maintenance)
                    {
                        var w = await db.WorkOrders.AsNoTracking().Where(x => x.Id == b.RefId).Select(x => new { x.OpenedAt }).FirstAsync(ct);
                        c.At = w.OpenedAt; c.Due = w.OpenedAt.AddDays(3); c.Overdue = now > c.Due; c.Severity = c.Overdue ? WorkRules.High : WorkRules.Medium;
                        c.Act(new WorkAction("workorder", "فتح ملف الشاحنة وأوامر الصيانة", "link", b.FixLink!), x => CustodyController.SeesTruckFile(x));
                    }
                    else c.Act(new WorkAction("fix", b.FixLabel, "link", b.FixLink!), fix);
                    list.Add(c);
                }
        }

        // documents close to expiry (or expired but not mandatory): the documents owner renews them before they block anything
        if (DocsEdit(a))
        {
            var today = Ksa.Day(now);
            var warn = await docs.WarnDaysAsync(ct);
            var names = await docs.OwnerNamesAsync(ct);
            var rows = await db.Documents.AsNoTracking().Where(d => d.Expiry != null && d.Expiry <= today.AddDays(warn))
                .Join(db.DocumentTypes.Where(t => t.IsActive), d => d.TypeId, t => t.Id, (d, t) => new { d, t.Name, t.MandatoryForDispatch }).ToListAsync(ct);
            foreach (var x in rows.Where(x => !(x.MandatoryForDispatch && x.d.Expiry < today)))
            {
                var left = x.d.Expiry!.Value.DayNumber - today.DayNumber;
                var owner = DocumentService.OwnerLabel(x.d.OwnerKind, names.GetValueOrDefault(x.d.OwnerId) ?? "");
                var link = $"/documents/{x.d.Id}";
                list.Add(new Cand
                {
                    Kind = WorkRules.DocExpiring, Title = $"«{x.Name}» — {owner}",
                    Reason = $"وثيقة «{x.Name}»{(string.IsNullOrEmpty(x.d.Number) ? "" : $" رقم {x.d.Number}")} {owner} " + (left < 0 ? $"منتهية بتاريخ {D(x.d.Expiry.Value)}" : left == 0 ? "تنتهي اليوم" : $"تنتهي بتاريخ {D(x.d.Expiry.Value)} (بعد {DocumentService.Days(left)})")
                             + (x.MandatoryForDispatch ? "؛ إلزامية للتشغيل وستمنع الإسناد عند انتهائها" : ""),
                    RecordType = "document", RecordId = x.d.Id, RecordNo = x.d.Number ?? x.Name, Link = link, Owner = WorkRules.DocsOwner, Next = "يستمر التشغيل دون انقطاع",
                    Due = new DateTimeOffset(x.d.Expiry.Value.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)), Overdue = left < 0, Severity = x.MandatoryForDispatch && left <= 7 ? WorkRules.High : WorkRules.Low,
                    At = x.d.UpdatedAt, Acts = DocsEdit,
                }.Act(new WorkAction("renew", "تجديد الوثيقة", "link", link), DocsEdit));
            }
        }

        // custody hand-overs waiting for the receiver; parts overdue back from repair
        if (CustodyEdit(a) || a.DriverId != null)
        {
            var tq = db.CustodyTransfers.AsNoTracking().Where(t => t.Status == "Pending");
            if (!CustodyEdit(a)) tq = tq.Where(t => t.ToKind == "driver" && t.ToId == a.DriverId);
            var pending = await tq.OrderBy(t => t.RequestedAt).ToListAsync(ct);
            var driverIds = pending.Where(t => t.ToKind == "driver").Select(t => t.ToId).Distinct().ToList();
            var withAccount = (await db.Users.AsNoTracking().Where(u => u.IsActive && u.DriverId != null && driverIds.Contains(u.DriverId.Value)).Select(u => u.DriverId!.Value).ToListAsync(ct)).ToHashSet();
            var items = (await db.PartCatalog.AsNoTracking().ToDictionaryAsync(x => x.Id, x => x.Name, ct));
            var pids = pending.Where(t => t.PartId != null).Select(t => t.PartId!.Value).ToList();
            var rids = pending.Select(t => t.RequestedBy).Distinct().ToList();
            var partNos = await db.Parts.AsNoTracking().Where(p => pids.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => p.InternalNo, ct);
            var requesters = await db.Users.AsNoTracking().Where(u => rids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, ct);
            foreach (var t in pending)
            {
                var what = $"{items.GetValueOrDefault(t.CatalogId)} " + (t.PartId is { } pid ? partNos.GetValueOrDefault(pid) : $"× {t.Qty.ToString("#,0.##", CultureInfo.InvariantCulture)}");
                var receiverActs = t.ToKind == "driver" && withAccount.Contains(t.ToId);
                var toId = t.ToId;
                Func<Actor, bool> acts = receiverActs ? x => IsDriver(x, toId) : CustodyEdit;
                list.Add(new Cand
                {
                    Kind = WorkRules.CustodyAccept, Title = $"تسليم عهدة {t.No} بانتظار قبول {t.ToName}",
                    Reason = $"{what} من {t.FromName} إلى {t.ToName}" + (t.Reason is null ? "" : $" ({t.Reason})") + (receiverActs ? " — بانتظار تأكيد المستلم من حسابه" : " — المستلم بلا حساب: يقبل أمين المستودع بعد توقيعه"),
                    RecordType = "custodytransfer", RecordId = t.Id, RecordNo = t.No, Link = receiverActs ? "/my-custody" : "/custody?tab=moves",
                    Owner = receiverActs ? $"{WorkRules.ReceiverRole}" : WorkRules.Storekeeper, OwnerUser = t.ToName, Next = $"{WorkRules.Storekeeper}: تُسجَّل العهدة باسم المستلم",
                    Due = t.RequestedAt.AddHours(24), Overdue = now > t.RequestedAt.AddHours(24), At = t.RequestedAt, Acts = acts,
                    Follows = x => CustodyEdit(x) || x.UserId == t.RequestedBy, FollowNote = $"بانتظار قبول الموظف {t.ToName} (سلّمها {requesters.GetValueOrDefault(t.RequestedBy) ?? "أمين المستودع"})",
                }.Act(new WorkAction("accept", receiverActs ? "استلمت" : "قبول بعد توقيع المستلم", "post", $"/api/custody/transfers/{t.Id}/accept", false, "note"), acts)
                 .Act(new WorkAction("reject", "رفض الاستلام", "post", $"/api/custody/transfers/{t.Id}/reject", true, "reason"), acts)
                 // the receiver opens their own custody page; the storekeeper who follows opens the transfer log
                 .Act(Open("/my-custody", "فتح عهدتي"), x => receiverActs && acts(x))
                 .Act(Open("/custody?tab=moves", "فتح حركات العهد"), x => !(receiverActs && acts(x))));
            }
            if (CustodyEdit(a))
            {
                var today = Ksa.Day(now);
                var late = await db.Parts.AsNoTracking().Where(p => p.Status == PartStatus.Repair && p.RepairExpectedAt != null && p.RepairExpectedAt < today).ToListAsync(ct);
                foreach (var p in late)
                    list.Add(new Cand
                    {
                        Kind = WorkRules.PartRepairOverdue, Title = $"القطعة {p.InternalNo} متأخرة في الإصلاح", Reason = $"{items.GetValueOrDefault(p.CatalogId)} {p.InternalNo} لدى {p.RepairVendor}، كان موعد عودتها {D(p.RepairExpectedAt!.Value)}",
                        RecordType = "part", RecordId = p.Id, RecordNo = p.InternalNo, Link = $"/custody/part/{p.Id}", Owner = WorkRules.Storekeeper, Next = "تعود للمستودع أو تُسجَّل نتيجة الإصلاح",
                        Due = new DateTimeOffset(p.RepairExpectedAt.Value.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)), Overdue = true, Severity = WorkRules.Medium, At = p.RepairSentAt ?? p.CreatedAt, Acts = CustodyEdit,
                    }.Act(Open($"/custody/part/{p.Id}", "فتح القطعة"), _ => true));
            }
        }

        await OpsCycleAsync(a, list, now, ct);

        return list
            .Select(c => (c, act: c.Acts(a), follow: c.Follows(a)))
            .Where(x => x.act || x.follow)
            .Select(x => new WorkItem($"{x.c.Kind}:{x.c.RecordId}" + (x.c.Key is null ? "" : $":{x.c.Key}"), x.c.Kind, WorkRules.Label(x.c.Kind), x.c.Title, x.c.Reason, x.c.RecordType, x.c.RecordId, x.c.RecordNo,
                x.c.Actions.Where(y => y.Action.Key == "open" && y.Allowed(a)).Select(y => y.Action.Href).FirstOrDefault() ?? x.c.Link, x.c.Owner, x.c.OwnerUser, x.c.Next, x.c.Due, x.c.Overdue, x.c.Severity, x.act ? "act" : "follow", x.act ? null : x.c.FollowNote,
                x.c.Actions.Where(y => y.Allowed(a)).Select(y => y.Action).ToList(), x.c.At))
            .OrderBy(i => i.Relation == "act" ? 0 : 1).ThenBy(i => WorkRules.Rank(i.Overdue, i.Severity)).ThenBy(i => i.DueAt ?? DateTimeOffset.MaxValue).ThenBy(i => i.At)
            .ToList();
    }

    private static bool SitesEdit(Actor a) => a.Can(Section.Sites, PermissionLevel.Edit);
    private static bool CostsEdit(Actor a) => a.Can(Section.Costs, PermissionLevel.Edit);

    /// <summary>
    /// Operations-cycle items (docs/OPS-CYCLE.md): open disruptions (the assigner decides, the dispatcher follows), site tanks projected
    /// under the safety level before the next arrival (same rule as «تشغيل الموقع»), trip charges waiting for approval (the approver
    /// decides, whoever added them follows) and invoice drafts waiting to be issued (Costs: Edit).
    /// </summary>
    private async Task OpsCycleAsync(Actor a, List<Cand> list, DateTimeOffset now, CancellationToken ct)
    {
        var company = await CompanySettings.GetAsync(db, ct);
        var clock = new OpsClock(CompanySettings.Zone(company));
        if (AssignEdit(a) || OpsEdit(a))
        {
            foreach (var d in await disruptions.DetectAsync(a, clock, ct: ct))
            {
                if (d.Accepted != null) continue;   // the delay was accepted with a written reason: no step left until something new happens
                var t = d.Trip;
                var link = $"/disruptions?trip={t.Id}";
                var late = d.Reasons.Any(r => r.Type == "late");
                var where = $"{t.Snapshot?.CustomerName}" + (d.Order is { } o ? $"، الطلب {o.No}" : "") + $"، {t.Snapshot?.Plate} / {t.Snapshot?.DriverName}";
                var impact = d.Impact is { BelowSafetyBeforeArrival: true } && d.Tank is { } tk ? $"؛ «{tk.Name}» سينخفض تحت حد الأمان قبل الوصول" : "";
                list.Add(new Cand
                {
                    Kind = WorkRules.Disruption, Key = d.Key, Title = $"الرحلة {t.No} متعثرة" + (d.Severity == "critical" ? " — أثر حرج على خزان الموقع" : ""),
                    Reason = string.Join("؛ ", d.Reasons.Select(r => r.Text)) + $" ({where})" + impact,
                    RecordType = "trip", RecordId = t.Id, RecordNo = t.No, Link = link, Owner = WorkRules.AssignOwner,
                    Next = $"{WorkRules.DriverRole}: تنفيذ الرحلة بالخطة المعتمدة (إسناد بديل، موعد جديد أو قبول التأخير)",
                    Due = t.Eta, Overdue = late, Severity = d.Severity is "critical" or "high" ? WorkRules.High : WorkRules.Medium, At = t.Eta ?? t.CreatedAt,
                    Acts = AssignEdit, Follows = OpsEdit, FollowNote = "بانتظار قرار مسؤول الإسناد في «مركز معالجة التعثر»",
                }.Act(new WorkAction("resolve", "معالجة التعثر", "link", link), x => x.Can(Section.Ops) || x.Can(Section.Assign)));
            }
        }
        if (a.Can(Section.Sites) && (SitesEdit(a) || OpsEdit(a)))
        {
            foreach (var r in await sites.RisksAsync(a, ct))
            {
                var tk = r.Tank;
                var link = $"/sites/{r.Site.Id}";
                var c = r.Clock;
                var (title, why) = r.Code switch
                {
                    SiteOverviewBuilder.BelowSafety => ($"«{tk.Name}» في {r.Site.Site ?? r.Site.Name} تحت حد الأمان الآن",
                        $"الرصيد الدفتري {OpsClock.Qty(tk.Balance)} {r.Unit} وحد الأمان {OpsClock.Qty(tk.SafetyLevel)}" + (r.NextTripNo is { } n0 ? $"؛ أقرب وصول {n0} {c.When(r.NextAt)}" : "؛ لا توجد شحنة قادمة")),
                    SiteOverviewBuilder.BelowBeforeArrival => ($"«{tk.Name}» في {r.Site.Site ?? r.Site.Name} سينخفض تحت حد الأمان قبل وصول {r.NextTripNo}",
                        $"تحت حد الأمان {c.When(r.BelowAt)} والوصول المتوقع للرحلة {r.NextTripNo} {c.When(r.NextAt)} ({r.NextBasis})؛ الرصيد {OpsClock.Qty(tk.Balance)} {r.Unit}، حد الأمان {OpsClock.Qty(tk.SafetyLevel)}، الاستهلاك {OpsClock.Qty(r.RatePerDay)}/يوم ({r.RateBasis})"),
                    _ => ($"«{tk.Name}» في {r.Site.Site ?? r.Site.Name} بلا شحنة مؤكدة قبل حد الأمان",
                        $"تحت حد الأمان {c.When(r.BelowAt)} ولا يوجد وصول متوقع قبله" + (r.NextTripNo is { } nf ? $" (الرحلة {nf}: {r.NextBasis})" : "") + $"؛ الرصيد {OpsClock.Qty(tk.Balance)} {r.Unit}، الاستهلاك {OpsClock.Qty(r.RatePerDay)}/يوم"),
                };
                var cand = new Cand
                {
                    Kind = WorkRules.TankLow, Key = r.Code, Title = title, Reason = why, RecordType = "tank", RecordId = tk.Id, RecordNo = tk.Name, Link = link, Owner = WorkRules.SitesOwner,
                    Next = $"{WorkRules.Dispatcher}: تقديم الشحنة أو إسناد شحنة إضافية", Due = r.BelowAt, Overdue = r.Code == SiteOverviewBuilder.BelowSafety,
                    Severity = r.Level == "critical" ? WorkRules.High : WorkRules.Medium, At = now,
                    Acts = SitesEdit, Follows = x => OpsEdit(x) && x.Can(Section.Sites), FollowNote = "الموقع معرض لنفاد الوقود قبل وصول الشحنة",
                };
                cand.Act(Open(link, "فتح تشغيل الموقع"), x => x.Can(Section.Sites));
                if (r.NextDisrupted && r.NextTripId is { } dt) cand.Act(new WorkAction("disruption", $"فتح {r.NextTripNo} في مركز معالجة التعثر", "link", $"/disruptions?trip={dt}"), x => x.Can(Section.Ops) || x.Can(Section.Assign));
                list.Add(cand);
            }
        }
        if (Approver(a) || OpsEdit(a))
        {
            var pending = await db.TripCharges.AsNoTracking().Where(x => x.Status == ApprovalState.Pending).OrderBy(x => x.CreatedAt).Take(200).ToListAsync(ct);
            var tids = pending.Select(x => x.TripId).Distinct().ToList();
            var tr = (await db.Trips.AsNoTracking().Where(t => tids.Contains(t.Id)).ToListAsync(ct)).ToDictionary(t => t.Id, t => new { t.No, t.OrderId, Customer = t.Snapshot?.CustomerName });
            var money = a.Can(Section.Costs);
            foreach (var x in pending)
            {
                var t = tr.GetValueOrDefault(x.TripId);
                var link = t?.OrderId is { } oid ? $"/orders/{oid}/reconciliation" : $"/trips/{x.TripId}";
                var by = x.CreatedBy;
                list.Add(new Cand
                {
                    Kind = WorkRules.ChargeApproval, Key = x.Id.ToString(), Title = $"{CompanySettings.ChargeLabel(x.Kind)} على الرحلة {t?.No} بانتظار الاعتماد",
                    Reason = x.Note + (money ? $" · {x.Amount.ToString("#,0.00", CultureInfo.InvariantCulture)} {company.Currency}" : "") + (t?.Customer is { } cn ? $" ({cn})" : "") + "؛ لا تدخل التكلفة ولا الفاتورة قبل اعتمادها",
                    RecordType = "trip", RecordId = x.TripId, RecordNo = t?.No ?? "", Link = link, Owner = WorkRules.Approver, Next = $"{WorkRules.CostsOwner}: تدخل الفاتورة بعد الاعتماد",
                    Due = x.CreatedAt.AddDays(2), Overdue = now > x.CreatedAt.AddDays(2), Severity = WorkRules.Medium, At = x.CreatedAt,
                    Acts = Approver, Follows = y => y.UserId == by && OpsEdit(y), FollowNote = "بانتظار قرار المعتمد",
                }.Act(new WorkAction("approve", "اعتماد الرسوم", "post", $"/api/charges/{x.Id}/approve"), Approver)
                 .Act(new WorkAction("reject", "رفض الرسوم", "post", $"/api/charges/{x.Id}/reject", true, "note"), Approver)
                 .Act(Open(link, "فتح مطابقة الشحنة"), y => y.Can(Section.Ops)));
            }
        }
        if (CostsEdit(a))
        {
            var drafts = await db.Invoices.AsNoTracking().Include(i => i.Lines).Where(i => i.Status == InvoiceStatus.Draft).OrderBy(i => i.CreatedAt).Take(200).ToListAsync(ct);
            var oids = drafts.Where(i => i.OrderId != null).Select(i => i.OrderId!.Value).Distinct().ToList();
            var nos = await db.Orders.AsNoTracking().Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No, ct);
            var cids = drafts.Where(i => i.CertificateId != null).Select(i => i.CertificateId!.Value).ToList();
            var cnos = await db.Certificates.AsNoTracking().Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.No, ct);
            foreach (var i in drafts)
            {
                var link = i.CertificateId is { } ci ? $"/projects/certificates/{ci}" : $"/orders/{i.OrderId}/reconciliation";
                var source = i.CertificateId is { } c2 ? $"المستخلص {cnos.GetValueOrDefault(c2)}" : $"الطلب {(i.OrderId is { } oi ? nos.GetValueOrDefault(oi) : null)}";
                list.Add(new Cand
                {
                    Kind = WorkRules.InvoiceDraft, Title = $"الفاتورة {i.No} مسودة بانتظار الإصدار",
                    Reason = $"{i.CustomerName}، {source}: {i.Lines.Count(l => l.Kind == "Trip")} رحلة" + (i.Lines.Any(l => l.Kind != "Trip") ? $" و{i.Lines.Count(l => l.Kind != "Trip")} {(i.CertificateId is null ? "رسوم" : "بنود أخرى")}" : "")
                             + $"، الإجمالي {i.Total.ToString("#,0.00", CultureInfo.InvariantCulture)} {i.Currency} شامل الضريبة؛ راجع المطابقة ثم أصدرها (الفاتورة الصادرة لا تتغير)",
                    RecordType = "invoice", RecordId = i.Id, RecordNo = i.No, Link = link, Owner = WorkRules.CostsOwner, Next = "تُرسل الفاتورة الصادرة للعميل",
                    Due = i.CreatedAt.AddDays(3), Overdue = now > i.CreatedAt.AddDays(3), Severity = WorkRules.Low, At = i.CreatedAt, Acts = CostsEdit,
                }.Act(Open(link, "مراجعة الفاتورة وإصدارها"), _ => true));
            }
        }
    }

    /// <summary>The next-step owner of one order (for the order hub): same rule as the board.</summary>
    public async Task<NextActor?> NextForOrderAsync(CustomerOrder o, IReadOnlyList<Trip> list, OrderTotals totals, CancellationToken ct = default)
    {
        var missing = await OrderDocs.MissingAsync(db, o, ct);
        return WorkRules.ForOrder(o.Status, totals.ToDispatch, missing.Select(m => m.Name).ToList(), list.Select(t => (t.No, t.Status, t.Snapshot?.DriverName)).ToList(), totals.Late);
    }

    public async Task<NextActor?> NextForTripAsync(Trip t, CancellationToken ct = default)
    {
        var rep = await db.FillReports.AsNoTracking().Where(r => r.TripId == t.Id).Select(r => (FillReportStatus?)r.Status).FirstOrDefaultAsync(ct);
        return WorkRules.ForTrip(t.Status, t.Snapshot?.DriverName, rep, t.Handovers.Any(h => h.Ack == AckState.Pending));
    }
}

/// <summary>Notifications to the next owner when a step is done (the item moves from one board to the other at the same moment).</summary>
public static class WorkNotify
{
    /// <summary>Active users of this company holding <paramref name="section"/> at Edit (the people who can act), except the one who did the step.</summary>
    public static async Task<List<Guid>> EditorsAsync(FuelUpDb db, Section section, Guid? except, CancellationToken ct = default) =>
        await db.UserPermissions.Where(p => p.Section == section && p.Level == PermissionLevel.Edit)
            .Join(db.Users.Where(u => u.IsActive), p => p.UserId, u => u.Id, (p, u) => u.Id).Where(id => id != except).Distinct().ToListAsync(ct);

    public static async Task ToEditorsAsync(FuelUpDb db, Section section, Guid? except, string text, string link, CancellationToken ct = default)
    {
        foreach (var u in await EditorsAsync(db, section, except, ct))
            db.Notifications.Add(new Notification { UserId = u, Text = text, Ref = link, At = DateTimeOffset.UtcNow });
    }

    /// <summary>
    /// After a document renewal / correction: if the old expiry made a mandatory document expired and the new one does not, the truck
    /// (or driver) is checked again and, when nothing else keeps it out, the dispatchers are told it is ready for dispatch.
    /// </summary>
    public static async Task AfterDocumentAsync(FuelUpDb db, Actor a, FleetDocument d, DateOnly? oldExpiry, CancellationToken ct = default)
    {
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        var type = await db.DocumentTypes.AsNoTracking().FirstAsync(t => t.Id == d.TypeId, ct);
        if (!type.MandatoryForDispatch || !(oldExpiry is { } o && o < today) || (d.Expiry is { } n && n < today)) return;
        var stillExpired = await db.Documents.Where(x => x.OwnerId == d.OwnerId && x.Id != d.Id && x.Expiry != null && x.Expiry < today)
            .Join(db.DocumentTypes.Where(t => t.IsActive && t.MandatoryForDispatch), x => x.TypeId, t => t.Id, (x, t) => t.Name).ToListAsync(ct);
        string name, text, link;
        if (d.OwnerKind == "driver")
        {
            name = await db.Drivers.Where(x => x.Id == d.OwnerId).Select(x => x.Name).FirstAsync(ct);
            var leave = await db.DriverLeaves.AnyAsync(x => x.DriverId == d.OwnerId && x.CancelledAt == null && x.From <= today && x.To >= today, ct);
            if (stillExpired.Count > 0 || leave) return;
            text = $"السائق {name} أصبح جاهزًا للإسناد: جُدّدت «{type.Name}»{(d.Number is null ? "" : $" رقم {d.Number}")}";
            link = "/dispatch";
        }
        else
        {
            var v = await db.Vehicles.FirstAsync(x => x.Id == d.OwnerId, ct);
            name = v.Plate;
            var wo = await db.WorkOrders.AnyAsync(w => w.VehicleId == v.Id && !w.Closed, ct);
            if (stillExpired.Count > 0 || wo || v.Status != VehicleStatus.Active) return;
            text = $"المركبة {name} أصبحت جاهزة للإسناد: جُدّدت «{type.Name}»{(d.Number is null ? "" : $" رقم {d.Number}")}";
            link = "/dispatch";
        }
        await ToEditorsAsync(db, Section.Ops, a.UserId, text, link, ct);
        db.Audit.Add(new AuditEntry { At = DateTimeOffset.UtcNow, UserId = a.UserId, Entity = d.OwnerKind, EntityId = d.OwnerId, Action = "جاهز للإسناد", Detail = text });
        await db.SaveChangesAsync(ct);
    }

    /// <summary>After a work order is closed: the truck is ready again when nothing else keeps it out → dispatchers are told.</summary>
    public static async Task AfterWorkOrderClosedAsync(FuelUpDb db, Actor a, WorkOrder w, CancellationToken ct = default)
    {
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        var v = await db.Vehicles.FirstAsync(x => x.Id == w.VehicleId, ct);
        if (v.Status != VehicleStatus.Active || await db.WorkOrders.AnyAsync(x => x.VehicleId == v.Id && !x.Closed && x.Id != w.Id, ct)) return;
        var docs = await db.Documents.Where(x => x.OwnerId == v.Id && x.Expiry != null && x.Expiry < today)
            .Join(db.DocumentTypes.Where(t => t.IsActive && t.MandatoryForDispatch), x => x.TypeId, t => t.Id, (x, t) => t.Name).AnyAsync(ct);
        if (docs) return;
        await ToEditorsAsync(db, Section.Ops, a.UserId, $"المركبة {v.Plate} أصبحت جاهزة للإسناد: أُغلق أمر الصيانة {w.No}", "/dispatch", ct);
        await db.SaveChangesAsync(ct);
    }

    /// <summary>After the receiver decides a hand-over: the storekeeper who handed it over is told (his follow-up item is cleared).</summary>
    public static async Task AfterCustodyDecidedAsync(FuelUpDb db, Actor a, CustodyTransfer t, CancellationToken ct = default)
    {
        if (t.RequestedBy == a.UserId) return;
        var text = t.Status == "Accepted" ? $"قبل {t.ToName} استلام العهدة {t.No}؛ سُجّلت باسمه" : $"رفض {t.ToName} استلام العهدة {t.No}: {t.DecisionNote}";
        db.Notifications.Add(new Notification { UserId = t.RequestedBy, Text = text, Ref = "/custody?tab=moves", At = DateTimeOffset.UtcNow });
        await db.SaveChangesAsync(ct);
    }
}
