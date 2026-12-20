using System.ComponentModel.DataAnnotations;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

/// <summary>A trip with its reconciliation, status label, order and its readiness phase (running / upcoming / awaiting / stale / closed, see <see cref="TripPhases"/>).</summary>
public record TripView(Trip Trip, Reconciliation Reconciliation, string StatusLabel, string? OrderNo = null, string? CustomerRef = null,
    string? Phase = null, string? PhaseLabel = null, string? StaleReason = null);
public record TripPage(IReadOnlyList<TripView> Items, int Total, int Page, int Size, Dictionary<string, int> Phases, object? Insights = null);
public record StaleCloseRequest([Required, StringLength(500, MinimumLength = 3)] string Reason);
public record NoteRequest([StringLength(1000)] string? Note);
public record AckRequest(bool Confirmed, [StringLength(1000)] string? Note);
public record CorrectionRequest([Required, StringLength(20)] string Field, [Required, StringLength(60)] string NewValue, [Required, StringLength(1000)] string Reason);
public record DecideRequest(bool Approve);
public record PagedResult<T>(IReadOnlyList<T> Items, int Total, int Page, int Size);

[ApiController, Route("api/trips"), Authorize]
public class TripsController(FuelUpDb db, ActorAccessor actor, TripService svc, ReadinessService readiness, AssignmentService assign, WorkService work) : ControllerBase
{
    private async Task<TripView> View(Trip t)
    {
        var o = t.OrderId is { } oid ? await db.Orders.Where(x => x.Id == oid).Select(x => new { x.No, x.CustomerRef }).FirstOrDefaultAsync() : null;
        var p = TripPhases.Of(t, DateTimeOffset.UtcNow, await readiness.LimitsAsync());
        return new(t, Reconciliation.Of(t, await svc.ToleranceAsync()), TripWorkflow.Label(t.Status), o?.No, o?.CustomerRef, p.Phase, p.Label, p.StaleReason);
    }

    /// <summary>
    /// Trips, newest first. <paramref name="phase"/> filters by the readiness classification (running / upcoming / awaiting / stale / closed);
    /// <c>phases</c> counts the open trips of the same filter (without the phase) by phase, for the filter chips.
    /// The dashboard opens this list with the same filters as its numbers: <c>scope=open</c> (open now),
    /// <c>status</c>, and a period of KSA days <c>from</c>/<c>to</c> on the loading date (default, cancelled excluded, as in the fill-operations report)
    /// or on the creation date with <c>dateBy=created</c> (as in the status donut).
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] TripStatus? status, [FromQuery] Guid? driverId, [FromQuery] Guid? vehicleId, [FromQuery, StringLength(20)] string? phase,
        [FromQuery] int page = 1, [FromQuery] int size = 20,
        [FromQuery] DateOnly? from = null, [FromQuery] DateOnly? to = null, [FromQuery, StringLength(10)] string? dateBy = null, [FromQuery, StringLength(10)] string? scope = null, [FromQuery] bool insights = false)
    {
        var a = await actor.GetAsync();
        if (phase is not null && !TripPhases.All.Contains(phase)) throw new DomainException("تصنيف الرحلة غير معروف.");
        var q = db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers).AsQueryable();
        if (!a.Can(Section.Ops)) { if (a.DriverId is null) throw new ForbiddenException(); q = q.Where(t => t.DriverId == a.DriverId); }   // drivers see only their own orders
        if (status is { } s) q = q.Where(t => t.Status == s);
        if (driverId is { } d) q = q.Where(t => t.DriverId == d);
        if (vehicleId is { } v) q = q.Where(t => t.VehicleId == v);
        if (scope == "open") q = q.Where(t => t.Status != TripStatus.Approved && t.Status != TripStatus.Cancelled);
        if (from != null || to != null)
        {
            var (fs, te) = KsaPeriod.Bounds(from, to);
            if (dateBy == "created")
            {
                if (fs != null) q = q.Where(t => t.CreatedAt >= fs);
                if (te != null) q = q.Where(t => t.CreatedAt < te);
            }
            else
            {
                q = q.Where(t => t.Loading != null);
                if (status is null) q = q.Where(t => t.Status != TripStatus.Cancelled);
                if (fs != null) q = q.Where(t => t.Loading!.At >= fs);
                if (te != null) q = q.Where(t => t.Loading!.At < te);
            }
        }
        (page, size) = ExportMode.Paging(HttpContext, page, size, 100);
        var now = DateTimeOffset.UtcNow;
        var limits = await readiness.LimitsAsync();
        // open trips are few: their phase depends on the clock, so it is computed here
        var open = await q.Where(t => t.Status != TripStatus.Approved && t.Status != TripStatus.Cancelled).OrderByDescending(t => t.CreatedAt).ToListAsync();
        var phased = open.Select(t => (t, p: TripPhases.Of(t, now, limits))).ToList();
        var counts = TripPhases.All.Where(x => x != TripPhases.Closed).ToDictionary(x => x, x => phased.Count(y => y.p.Phase == x));
        List<Trip> items; int total;
        if (phase is null)
        {
            total = await q.CountAsync();
            items = await q.OrderByDescending(t => t.CreatedAt).Skip((page - 1) * size).Take(size).ToListAsync();
        }
        else if (phase == TripPhases.Closed)
        {
            var cq = q.Where(t => t.Status == TripStatus.Approved || t.Status == TripStatus.Cancelled);
            total = await cq.CountAsync();
            items = await cq.OrderByDescending(t => t.CreatedAt).Skip((page - 1) * size).Take(size).ToListAsync();
        }
        else
        {
            var match = phased.Where(x => x.p.Phase == phase).Select(x => x.t).ToList();
            total = match.Count;
            items = match.Skip((page - 1) * size).Take(size).ToList();
        }
        var tol = await svc.ToleranceAsync();
        var oids = items.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).Distinct().ToList();
        var orders = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => new { o.No, o.CustomerRef });
        object? band = null;
        if (insights)
        {
            // the summary band: the same filter without the phase (the phase split stays whole)
            var set = await q.ToListAsync();
            var recon = set.Select(t => (t, c: Reconciliation.Of(t, tol))).ToList();
            var w = ListInsights.DaysOf(from, to);
            band = new
            {
                total = set.Count, phases = counts, closed = set.Count(t => t.Status is TripStatus.Approved or TripStatus.Cancelled),
                underReview = set.Count(t => t.Status == TripStatus.UnderReview), awaitingApproval = set.Count(t => t.Status == TripStatus.AwaitingApproval),
                flagged = recon.Count(x => x.c.DifferenceFlag),
                // the drivers with the most trips in the filter (each bar opens ?driver=…)
                topDrivers = set.GroupBy(t => t.DriverId).Select(g => new ListInsights.Ranked(g.Key.ToString(), g.First().Snapshot?.DriverName ?? "", g.Count()))
                    .OrderByDescending(x => x.Value).Take(6),
                // loaded (value) and delivered (value2) litres per KSA day of the loading, cancelled trips left out (as in the fill-operations report)
                days = new { from = w.From, to = w.To, points = ListInsights.Daily(recon.Where(x => x.t.Status != TripStatus.Cancelled), x => x.t.Loading?.At, w,
                    g => g.Sum(x => x.t.Loading!.Qty), g => g.Sum(x => x.c.Delivered ?? 0)) },
            };
        }
        return Ok(new TripPage(items.Select(t =>
        {
            var o = t.OrderId is { } oid ? orders.GetValueOrDefault(oid) : null;
            var p = TripPhases.Of(t, now, limits);
            return new TripView(t, Reconciliation.Of(t, tol), TripWorkflow.Label(t.Status), o?.No, o?.CustomerRef, p.Phase, p.Label, p.StaleReason);
        }).ToList(), total, page, size, counts, band));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync();
        var t = await svc.FindAsync(id) ?? throw new NotFoundException("الطلب");
        if (!a.Can(Section.Ops) && a.DriverId != t.DriverId) throw new ForbiddenException();
        var audit = await db.Audit.Where(x => x.Entity == "trip" && x.EntityId == id).OrderBy(x => x.At).ToListAsync();
        return Ok(new { view = await View(t), audit, nextActor = await work.NextForTripAsync(t) });
    }

    /// <summary>New transport order. The fleet readiness checks apply (truck status, driver leave, time conflicts, workshop, documents);
    /// the refusal names the cause, overridable causes pass with overrideReason (audited on the trip).</summary>
    [HttpPost]
    public async Task<IActionResult> Create(CreateTrip r)
    {
        var a = await actor.GetAsync();
        a.Require(Section.Ops, PermissionLevel.Edit);
        await Refs.EnsureAsync<Customer>(db, r.CustomerId, "العميل");
        await Refs.EnsureAsync<Driver>(db, r.DriverId, "السائق");
        await Refs.EnsureAsync<Vehicle>(db, r.VehicleId, "المركبة");
        var driverId = r.DriverId ?? await assign.DefaultDriverOfCustomerAsync(r.CustomerId);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        await readiness.LockAsync(r.VehicleId, driverId);
        var check = await readiness.CheckAsync(r.VehicleId, driverId, TripPhases.NewWindow(r.Eta, await readiness.LimitsAsync()), null);
        var overridden = ReadinessService.Enforce(a, check, r.OverrideReason, "لا يمكن إسناد الرحلة");
        var t = await svc.CreateAsync(a, r);
        if (overridden.Count > 0) { readiness.AuditOverride(a, "trip", t.Id, r.OverrideReason!, overridden); await db.SaveChangesAsync(); }
        if (tx != null) await tx.CommitAsync();
        var view = await View(t);
        return Ok(new { view.Trip, view.Reconciliation, view.StatusLabel, view.OrderNo, view.CustomerRef, view.Phase, view.PhaseLabel, view.StaleReason, warnings = check.Warnings });
    }

    /// <summary>
    /// «إغلاق رحلة قديمة»: only for a trip classified «رحلة قديمة تحتاج إغلاقًا». A booking never loaded is cancelled; a trip that carried fuel
    /// (or is documented by a sent fill report) goes to «تحت المراجعة»; a stale trip already awaiting approval / review is closed by approving it.
    /// </summary>
    [HttpPost("{id:guid}/close-stale")]
    public async Task<IActionResult> CloseStale(Guid id, StaleCloseRequest r)
    {
        var a = await actor.GetAsync();
        a.Require(Section.Ops, PermissionLevel.Edit);
        var t = await svc.FindAsync(id) ?? throw new NotFoundException("الطلب");
        var p = TripPhases.Of(t, DateTimeOffset.UtcNow, await readiness.LimitsAsync());
        if (p.Phase != TripPhases.Stale) throw new DomainException($"الرحلة {t.No} «{p.Label}» وليست رحلة قديمة تحتاج إغلاقًا.");
        if (t.Status is TripStatus.AwaitingApproval or TripStatus.UnderReview)
            throw new DomainException($"الرحلة {t.No} «{TripWorkflow.Label(t.Status)}»: تُغلق بالاعتماد{(t.Status == TripStatus.UnderReview ? " مع قرار المراجعة" : "")} من شاشة الرحلة.");
        var report = await db.FillReports.Where(x => x.TripId == id).Select(x => new { x.No, x.Status }).FirstOrDefaultAsync();
        var documented = report is { Status: FillReportStatus.Submitted or FillReportStatus.NeedsReview or FillReportStatus.Approved };
        var reason = documented ? $"{p.StaleReason}، موثقة بتقرير التعبئة {report!.No}" : p.StaleReason!;
        return Ok(await View(await svc.CloseStaleAsync(a, id, r.Reason, reason, documented)));
    }
    [HttpPost("{id:guid}/load")] public async Task<IActionResult> Load(Guid id, LoadInput r) => Ok(await View(await svc.LoadAsync(await actor.GetAsync(), id, r)));
    [HttpPost("{id:guid}/depart")] public async Task<IActionResult> Depart(Guid id) => Ok(await View(await svc.DepartAsync(await actor.GetAsync(), id)));
    [HttpPost("{id:guid}/arrive")] public async Task<IActionResult> Arrive(Guid id, ArriveInput r) => Ok(await View(await svc.ArriveAsync(await actor.GetAsync(), id, r)));
    [HttpPost("{id:guid}/unload")] public async Task<IActionResult> Unload(Guid id, UnloadInput r) => Ok(await View(await svc.UnloadAsync(await actor.GetAsync(), id, r)));
    [HttpPost("{id:guid}/deliver")] public async Task<IActionResult> Deliver(Guid id, DeliverInput r) => Ok(await View(await svc.DeliverAsync(await actor.GetAsync(), id, r)));
    [HttpPost("{id:guid}/approve")] public async Task<IActionResult> Approve(Guid id, NoteRequest r) => Ok(await View(await svc.ApproveAsync(await actor.GetAsync(), id, r.Note)));
    [HttpPost("{id:guid}/resolve")] public async Task<IActionResult> Resolve(Guid id, NoteRequest r) => Ok(await View(await svc.ResolveAsync(await actor.GetAsync(), id, r.Note ?? "")));
    [HttpPost("{id:guid}/cancel")] public async Task<IActionResult> Cancel(Guid id, NoteRequest r) => Ok(await View(await svc.CancelAsync(await actor.GetAsync(), id, r.Note ?? "")));
    /// <summary>Move a trip to another driver (and truck). The receiving driver and a new truck go through the readiness checks over the trip's time.</summary>
    [HttpPost("{id:guid}/handover")]
    public async Task<IActionResult> Handover(Guid id, HandoverInput r)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.Assign, PermissionLevel.Edit) && !a.Can(Section.Ops, PermissionLevel.Edit)) throw new ForbiddenException();
        await Refs.EnsureAsync<Driver>(db, r.ToDriverId, "السائق");
        await Refs.EnsureAsync<Vehicle>(db, r.VehicleId, "المركبة");
        var t = await svc.FindAsync(id) ?? throw new NotFoundException("الطلب");
        List<ReadinessIssue> overridden = [];
        if (TripWorkflow.IsOpen(t.Status) && r.ToDriverId != t.DriverId)
        {
            var p = TripPhases.Of(t, DateTimeOffset.UtcNow, await readiness.LimitsAsync());
            var window = p.WindowStart is { } ws && p.WindowEnd is { } we ? (ws, we) : ((DateTimeOffset, DateTimeOffset)?)null;
            var vehicleTo = r.VehicleId ?? t.VehicleId;
            var check = await readiness.CheckAsync(vehicleTo, r.ToDriverId, window, t.Id, vehicleChecks: vehicleTo != t.VehicleId);
            overridden = ReadinessService.Enforce(a, check, r.OverrideReason, $"لا يمكن نقل الرحلة {t.No}");
        }
        var done = await svc.HandoverAsync(a, id, r);
        if (overridden.Count > 0) { readiness.AuditOverride(a, "trip", done.Id, r.OverrideReason!, overridden); await db.SaveChangesAsync(); }
        return Ok(await View(done));
    }
    [HttpPost("{id:guid}/handover/ack")] public async Task<IActionResult> Ack(Guid id, AckRequest r) => Ok(await View(await svc.AckHandoverAsync(await actor.GetAsync(), id, r.Confirmed, r.Note)));
    [HttpPost("{id:guid}/corrections")] public async Task<IActionResult> Correction(Guid id, CorrectionRequest r) => Ok(await svc.RequestCorrectionAsync(await actor.GetAsync(), id, r.Field, r.NewValue, r.Reason));
    [HttpPost("{id:guid}/corrections/{cid:guid}/decide")] public async Task<IActionResult> Decide(Guid id, Guid cid, DecideRequest r) { await svc.DecideCorrectionAsync(await actor.GetAsync(), id, cid, r.Approve); return NoContent(); }
}

/// <param name="Difference">Meter − receipt («فرق العداد عن السند»).</param>
/// <param name="LoadDifference">Delivered − loaded («فرق المسلّم عن المحمّل»), the same value as the order hub and the fill report.</param>
public record FillRow(Guid Id, string No, string At, string Status, string Driver, string Plate, string Place, string Source, string LoadRef, string Customer, string? Project,
    string? Meter, decimal? MeterBefore, decimal? MeterAfter, decimal? Computed, decimal? Receipt, decimal? Difference, bool DifferenceFlag, string? ApprovedBy, string ApprovedAt, string Notes,
    decimal? Loaded = null, decimal? LoadDifference = null, string? OrderNo = null,
    decimal? Unsettled = null, Guid? DriverId = null, Guid? VehicleId = null, Guid? CustomerId = null, Guid? StationId = null);

[ApiController, Route("api/reports"), Authorize]
public class ReportsController(FuelUpDb db, ActorAccessor actor, TripService svc) : ControllerBase
{
    /// <summary>
    /// Fill operations report: every trip loaded in the period (KSA day of the loading), cancelled trips excluded, all rows (no paging), so the
    /// screen, the dashboard and the Excel file (format=xlsx, RTL, with the sheet «تعريفات») always show the same records and totals.
    /// </summary>
    [HttpGet("fill-operations")]
    public async Task<IActionResult> FillOperations([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? driverId, [FromQuery] Guid? vehicleId,
        [FromQuery] Guid? customerId, [FromQuery] Guid? stationId, [FromQuery] Guid? meterId, [FromQuery] TripStatus? status, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Moves, PermissionLevel.View);
        var q = db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Corrections).Where(t => t.Loading != null);
        if (driverId != null) q = q.Where(t => t.DriverId == driverId);
        if (vehicleId != null) q = q.Where(t => t.VehicleId == vehicleId);
        if (customerId != null) q = q.Where(t => t.CustomerId == customerId);
        if (stationId != null) q = q.Where(t => t.StationId == stationId);
        if (meterId != null) q = q.Where(t => t.MeterId == meterId);
        q = status != null ? q.Where(t => t.Status == status) : q.Where(t => t.Status != TripStatus.Cancelled);
        var (fs, te) = KsaPeriod.Bounds(from, to);
        if (fs != null) q = q.Where(t => t.Loading!.At >= fs);
        if (te != null) q = q.Where(t => t.Loading!.At < te);
        var trips = await q.OrderByDescending(t => t.Loading!.At).ToListAsync();
        var approvers = await db.Users.Where(u => trips.Select(t => t.ApprovedBy).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var oids = trips.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).Distinct().ToList();
        var orders = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
        var tol = await svc.ToleranceAsync();
        var rows = trips.Select(t =>
        {
            var c = Reconciliation.Of(t, tol);
            var ds = t.Deliveries.Where(d => d.SubmittedAt != null).OrderBy(d => d.Seq).ToList();
            var s = t.Snapshot;
            var notes = string.Join(" | ", new[] { t.ReviewReason, t.Resolution is null ? null : "القرار: " + t.Resolution, t.ApprovalNote }.Concat(t.Corrections.Select(x => $"تصحيح {x.Field}: {x.Reason}")).Where(x => !string.IsNullOrEmpty(x)));
            return new FillRow(t.Id, t.No, Ksa.Text(t.Loading!.At), TripWorkflow.Label(t.Status), s?.DriverName ?? "", s?.Plate ?? "", s?.StationName ?? "", s?.StationType.ToString() ?? "", t.SourceRef,
                s?.CustomerName ?? "", s?.Project, s?.MeterSerial, ds.FirstOrDefault()?.MeterBefore, ds.LastOrDefault()?.MeterAfter, c.Delivered, c.Receipt, c.MeterVsReceipt,
                c.DifferenceFlag, t.ApprovedBy is { } ab ? approvers.GetValueOrDefault(ab) : null, Ksa.Text(t.ApprovedAt), notes,
                c.Loaded, c.Difference, t.OrderId is { } oid ? orders.GetValueOrDefault(oid) : null,
                c.Unsettled, t.DriverId, t.VehicleId, t.CustomerId, t.StationId);
        }).ToList();
        // loadDifference (delivered − loaded) is the one difference shown everywhere; unsettled is kept in the payload for compatibility
        var summary = new { count = rows.Count, loaded = rows.Sum(r => r.Loaded ?? 0), computed = rows.Sum(r => r.Computed ?? 0), receipt = rows.Sum(r => r.Receipt ?? 0),
            difference = rows.Sum(r => r.Difference ?? 0), loadDifference = rows.Sum(r => r.LoadDifference ?? 0), unsettled = rows.Sum(r => r.Unsettled ?? 0),
            // loaded on operations with nothing delivered yet: loadDifference covers unloaded operations only, so loaded − delivered − this = −loadDifference
            loadedNotDelivered = rows.Where(r => r.Computed is null).Sum(r => r.Loaded ?? 0),
            pending = trips.Count(t => t.Status is not (TripStatus.Approved or TripStatus.Cancelled)), flagged = rows.Count(r => r.DifferenceFlag) };
        if (format != "xlsx") return Ok(new { summary, rows });

        a.Require(Section.Export, PermissionLevel.Edit);
        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("العمليات");
        ws.RightToLeft = true;
        string[] head = ["رقم العملية", "رقم الطلب", "التاريخ والوقت (السعودية)", "الحالة", "السائق", "اللوحة", "مكان التعبئة", "رقم طلب التحميل", "العميل", "المشروع", "رقم العداد",
            "قراءة العداد قبل التفريغ", "قراءة العداد بعد التفريغ", "المحمّل عند موقع التعبئة (لتر)", "المسلّم حسب العداد (لتر)", "السند: المعتمد من العميل (لتر)",
            "فرق المسلّم عن المحمّل (لتر)", "فرق قراءة العداد عن السند (لتر)", "يحتاج مراجعة", "المعتمد", "وقت الاعتماد", "الملاحظات"];
        for (var i = 0; i < head.Length; i++) ws.Cell(1, i + 1).Value = head[i];
        var r = 2;
        foreach (var x in rows)
        {
            object?[] v = [x.No, x.OrderNo, x.At, x.Status, x.Driver, x.Plate, x.Place, x.LoadRef, x.Customer, x.Project, x.Meter, x.MeterBefore, x.MeterAfter, x.Loaded, x.Computed, x.Receipt,
                x.LoadDifference, x.Difference, x.DifferenceFlag ? "نعم" : "", x.ApprovedBy, x.ApprovedAt, x.Notes];
            for (var i = 0; i < v.Length; i++) ws.Cell(r, i + 1).Value = v[i] is decimal d ? d : XLCellValue.FromObject(v[i]?.ToString() ?? "");
            if (x.DifferenceFlag) ws.Row(r).Style.Fill.BackgroundColor = XLColor.FromHtml("#FDE5E5");
            r++;
        }
        ws.Row(1).Style.Font.Bold = true; ws.Row(1).Style.Fill.BackgroundColor = XLColor.FromHtml("#EBECFC");
        ws.Columns().AdjustToContents(); ws.SheetView.FreezeRows(1);

        async Task<string> Name<T>(IQueryable<T> set, Guid? id, Func<T, string> label) where T : Entity =>
            id is null ? "" : await set.FirstOrDefaultAsync(x => x.Id == id) is { } e ? label(e) : id.ToString()!;
        ReportGlossary.AddNotesSheet(wb, "تقرير عمليات التعبئة",
        [
            ("من تاريخ", from?.ToString("yyyy-MM-dd") ?? ""), ("إلى تاريخ", to?.ToString("yyyy-MM-dd") ?? ""),
            ("السائق", await Name(db.Drivers, driverId, d => d.Name)), ("الشاحنة", await Name(db.Vehicles, vehicleId, v => v.Plate)),
            ("العميل", await Name(db.Customers, customerId, c => c.Name)), ("موقع التعبئة", await Name(db.Stations, stationId, x => x.Name)),
            ("العداد", await Name(db.Meters, meterId, m => m.Serial)), ("الحالة", status is { } st ? TripWorkflow.Label(st) : "كل الحالات عدا الملغاة"),
        ], rows.Count,
        [
            ("المحمّل عند موقع التعبئة (لتر)", summary.loaded), ("المسلّم حسب العداد (لتر)", summary.computed), ("السند: المعتمد من العميل (لتر)", summary.receipt),
            ("محمّل لم يُفرَّغ بعد (لتر)", summary.loadedNotDelivered), ("فرق المسلّم عن المحمّل (لتر)", summary.loadDifference), ("فرق قراءة العداد عن السند (لتر)", summary.difference),
            ("عمليات لم تُعتمد بعد", summary.pending), ("عمليات تحتاج مراجعة", summary.flagged),
        ], "تاريخ التحميل عند موقع التعبئة");
        using var ms = new MemoryStream(); wb.SaveAs(ms);
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"fill-operations-{DateTime.UtcNow:yyyyMMdd}.xlsx");
    }
}

[ApiController, Route("api/dashboard"), Authorize]
public class DashboardController(FuelUpDb db, ActorAccessor actor, TripService svc) : ControllerBase
{
    [HttpGet("summary")]
    /// <param name="stationId">Optional loading source (موقع التحميل): narrows the period numbers, series and lists to the operations loaded there
    /// (the fill-operations report takes the same filter); the station split itself, the status donut and the «now» counts stay company-wide.</param>
    public async Task<IActionResult> Summary([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? stationId = null)
    {
        (await actor.GetAsync()).Require(Section.Ops, PermissionLevel.View);
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        var f = from ?? new DateOnly(today.Year, today.Month, 1); var e = to ?? today;
        var tol = await svc.ToleranceAsync();
        var all = await db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers).Where(t => t.Status != TripStatus.Cancelled).ToListAsync();
        var allPeriod = all.Where(t => t.Loading != null && Ksa.Day(t.Loading.At) >= f && Ksa.Day(t.Loading.At) <= e).ToList();
        var period = stationId is { } sid ? allPeriod.Where(t => t.StationId == sid).ToList() : allPeriod;
        var recon = period.Select(t => (t, c: Reconciliation.Of(t, tol))).ToList();
        var months = Enumerable.Range(0, 12).Select(i => today.AddMonths(-i)).Select(m => new
        {
            month = $"{m.Year}-{m.Month:00}",
            liters = all.Where(t => t.Loading != null && (stationId == null || t.StationId == stationId) && Ksa.Day(t.Loading.At).Year == m.Year && Ksa.Day(t.Loading.At).Month == m.Month).Sum(t => t.Loading!.Qty),
        }).Reverse();
        var series = DashboardBoard.Series(recon, f, e > today ? today : e);   // no flat line for days still to come
        var finished = recon.Where(x => x.c.Delivered is not null).ToList();
        var net = recon.Sum(x => x.c.Difference ?? 0);
        return Ok(new
        {
            from = f, to = e, stationId,
            // which numbers describe the chosen period (loading date; the donut: creation date) and which the current state
            scopes = new
            {
                loaded = "period", delivered = "period", netDifference = "period", loadedNotDelivered = "period", operations = "period", trucks = "period", drivers = "period",
                byStation = "period", byCustomer = "period", byDriver = "period", byStatus = "period-created",
                open = "now", awaitingApproval = "now", underReview = "now", counts = "now", monthly = "last-12-months",
                series = "period", driverStatus = "period", flagged = "period",
            },
            loaded = period.Sum(t => t.Loading!.Qty),
            delivered = recon.Sum(x => x.c.Delivered ?? 0),
            // the same value and sign as the fill-operations summary «فرق المسلّم عن المحمّل» (delivered − loaded) of the period
            netDifference = net,
            // the period's net is outside the summed tolerance of its delivered operations; flagged = operations whose own difference is outside it
            netOutOfTolerance = Math.Abs(net) > finished.Sum(x => x.c.Tolerance),
            flagged = recon.Count(x => x.c.DifferenceFlag),
            loadedNotDelivered = recon.Where(x => x.c.Delivered is null).Sum(x => x.c.Loaded ?? 0),
            operations = period.Count,
            trucks = period.Select(t => t.VehicleId).Distinct().Count(),
            drivers = period.Select(t => t.DriverId).Distinct().Count(),
            open = all.Count(t => TripWorkflow.IsOpen(t.Status)),
            awaitingApproval = all.Count(t => t.Status == TripStatus.AwaitingApproval),
            underReview = all.Count(t => t.Status == TripStatus.UnderReview),
            // grouped by id (not by name) so each bar / row opens exactly its records in the fill-operations report
            byStation = allPeriod.GroupBy(t => t.StationId).Select(g => new { id = g.Key, label = g.First().Snapshot?.StationName ?? "", value = g.Sum(t => t.Loading!.Qty) }).OrderByDescending(x => x.value),
            byCustomer = recon.GroupBy(x => x.t.CustomerId).Select(g => new { id = g.Key, label = g.First().t.Snapshot?.CustomerName ?? "", value = g.Sum(x => x.c.Delivered ?? 0) }).OrderByDescending(x => x.value),
            byDriver = period.GroupBy(t => t.DriverId).Select(g => new { id = g.Key, label = g.First().Snapshot?.DriverName ?? "", value = g.Sum(t => t.Loading!.Qty) }).OrderByDescending(x => x.value).Take(6),
            monthly = months,
            // board v2: loaded / delivered per day (or month) of the period, drivers × status of the period's operations
            series = new { by = series.By, points = series.Points.Select(p => new { key = p.Key, loaded = p.Loaded, delivered = p.Delivered, operations = p.Operations }) },
            driverStatus = DashboardBoard.DriverStatus(period).Select(r => new { id = r.Id, running = r.Running, awaitingApproval = r.AwaitingApproval, underReview = r.UnderReview, approved = r.Approved, total = r.Total }),
            counts = new
            {
                customers = await db.Customers.CountAsync(), stations = await db.Stations.CountAsync(),
                vehicles = await db.Vehicles.CountAsync(), drivers = await db.Drivers.CountAsync(),
            },
            // trips created in the period, by status (for the status donut)
            byStatus = all.Concat(await db.Trips.Where(t => t.Status == TripStatus.Cancelled).ToListAsync())
                .Where(t => Ksa.Day(t.CreatedAt) >= f && Ksa.Day(t.CreatedAt) <= e)
                .GroupBy(t => t.Status).Select(g => new { status = g.Key.ToString(), label = TripWorkflow.Label(g.Key), value = g.Count() }).OrderByDescending(x => x.value),
        });
    }
}
