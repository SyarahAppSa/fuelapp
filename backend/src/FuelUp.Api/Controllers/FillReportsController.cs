using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace FuelUp.Api.Controllers;

public record StartFillReport(Guid TripId);
public record StageInput(
    [Range(typeof(decimal), "0", "200000")] decimal? LoadedQty, [StringLength(50)] string? MeterSerial,
    [Range(typeof(decimal), "0", "999999999")] decimal? MeterBefore, [Range(typeof(decimal), "0", "999999999")] decimal? MeterAfter,
    [StringLength(60)] string? TankState, UnloadOutcome? Outcome, [StringLength(1000)] string? OutcomeReason, DateTimeOffset? At, [StringLength(60)] string? LoadingDocNo = null,
    // «التقرير يحرّك الرحلة»: optional loading meter readings (post-fill) and the customer's receipt (post-unload), used to record the trip's loading / delivery
    [Range(typeof(decimal), "0", "999999999")] decimal? LoadMeterStart = null, [Range(typeof(decimal), "0", "999999999")] decimal? LoadMeterEnd = null,
    [StringLength(60)] string? ReceiptNo = null, [Range(typeof(decimal), "0", "200000")] decimal? Received = null, [Range(typeof(decimal), "0", "200000")] decimal? LeftInTank = null);
public record ReviewInput([StringLength(1000)] string? Note);
public record RetakeInput([Required, StringLength(40)] string Kind, [Required, StringLength(500, MinimumLength = 3)] string Note);
public record FieldEdit([Required, RegularExpression("^(loadedQty|meterBefore|meterAfter|secretMeterSerial|tankState)$")] string Field,
    [Required, StringLength(60)] string Value, [Required, StringLength(500, MinimumLength = 3)] string Reason);

/// <summary>
/// «تقرير التعبئة»: the driver documents a tanker trip in four stages with six photos and the secret meter readings;
/// operations review, approve or return it. All rules are enforced here; the app and the dashboard only guide.
/// </summary>
[ApiController, Route("api/fill-reports")]
public class FillReportsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, FileStore store, TripService trips, SecurityEvents events) : ControllerBase
{
    /// <summary>Photo slots in report order: (kind, stage, label, message shown when missing).</summary>
    public static readonly (string Kind, string Stage, string Label, string Missing)[] Slots =
    [
        ("tank-pre-fill", "pre-fill", "الصهريج قبل التعبئة", "صوّر الصهريج قبل التعبئة"),
        ("tank-post-fill", "post-fill", "الصهريج بعد التعبئة", "صوّر الصهريج بعد التعبئة"),
        ("tank-arrival", "arrival", "الصهريج ممتلئ عند العميل", "صوّر الصهريج ممتلئًا عند العميل قبل التفريغ"),
        ("meter-before", "arrival", "العداد السري قبل التفريغ", "صوّر قراءة العداد قبل التفريغ"),
        ("tank-post-unload", "post-unload", "الصهريج بعد التفريغ", "صوّر الصهريج بعد التفريغ"),
        ("meter-after", "post-unload", "العداد السري بعد التفريغ", "صوّر قراءة العداد بعد التفريغ"),
    ];
    /// <summary>Optional photo slots: never required, never in the missing list. «سند التحميل»: the Aramco loading document or the station invoice.</summary>
    public static readonly (string Kind, string Stage, string Label, string Missing)[] OptionalSlots =
    [
        (LoadingDocRules.LoadingDoc, "post-fill", "سند التحميل", "صوّر سند التحميل أو فاتورة المحطة"),
    ];
    public static IEnumerable<(string Kind, string Stage, string Label, string Missing)> AllSlots => Slots.Concat(OptionalSlots);
    public static string SlotLabel(string kind) => AllSlots.FirstOrDefault(s => s.Kind == kind).Label ?? kind;
    private static readonly string[] Stages = ["pre-fill", "post-fill", "arrival", "post-unload"];
    private const long MaxBytes = 10 * 1024 * 1024;

    // ── driver side ───────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>Trips assigned to me (open ones and the last 14 days) with the state of their report.</summary>
    [HttpGet("mine")]
    public async Task<IActionResult> Mine()
    {
        var a = await actor.GetAsync();
        if (a.DriverId is not { } did) throw new ForbiddenException();
        var since = DateTimeOffset.UtcNow.AddDays(-14);
        var list = await db.Trips.Where(t => t.DriverId == did && t.Status != TripStatus.Cancelled && (t.CreatedAt > since || (t.Status != TripStatus.Approved)))
            .OrderByDescending(t => t.CreatedAt).Take(50).ToListAsync();
        var ids = list.Select(t => t.Id).ToList();
        var reports = await db.FillReports.Where(r => ids.Contains(r.TripId)).ToDictionaryAsync(r => r.TripId);
        var oids = list.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).Distinct().ToList();
        var orders = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => new { o.No, o.CustomerRef });
        var rids = reports.Values.Select(r => r.Id).ToList();
        var open = (await db.RetakeRequests.Where(x => rids.Contains(x.ReportId) && x.ResolvedAt == null).OrderBy(x => x.RequestedAt).ToListAsync()).ToLookup(x => x.ReportId);
        return Ok(list.Select(t =>
        {
            var r = reports.GetValueOrDefault(t.Id);
            var o = t.OrderId is { } oid ? orders.GetValueOrDefault(oid) : null;
            return new
            {
                tripId = t.Id, tripNo = t.No, orderNo = o?.No, customerRef = o?.CustomerRef, plate = t.Snapshot?.Plate, customer = t.Snapshot?.CustomerName, site = t.Snapshot?.Site, qtyRequested = t.QtyRequested,
                product = t.Product, loadingSite = t.Snapshot?.StationName, tripStatus = t.Status.ToString(),
                report = r is null ? null : new
                {
                    r.Id, r.No, status = r.Status, stagesDone = StagesDone(r), r.ReviewNote,
                    retakes = open[r.Id].Select(x => new { x.Id, x.Kind, label = SlotLabel(x.Kind), x.Note, x.RequestedAt }),
                },
            };
        }));
    }

    /// <summary>«ابدأ التوثيق»: creates the report for a trip (or returns it if it already exists — safe to retry offline).</summary>
    [HttpPost("start")]
    public async Task<IActionResult> Start(StartFillReport r)
    {
        var a = await actor.GetAsync();
        var existing = await db.FillReports.FirstOrDefaultAsync(x => x.TripId == r.TripId);
        if (existing != null) { await RequireAccess(a, existing, write: true); return Ok(await Detail(a, existing)); }
        var t = await trips.FindAsync(r.TripId) ?? throw new NotFoundException("الرحلة");
        if (!(a.Can(Section.Driver, PermissionLevel.Edit) && a.DriverId == t.DriverId)) throw new ForbiddenException();
        if (t.Status == TripStatus.Cancelled) throw new DomainException("هذه الرحلة ملغاة.");
        var vehicleId = t.VehicleId ?? await db.VehicleAssignments.Where(x => x.DriverId == t.DriverId && x.To == null).Select(x => (Guid?)x.VehicleId).FirstOrDefaultAsync();
        var vehicle = vehicleId is { } vid ? await db.Vehicles.FirstOrDefaultAsync(v => v.Id == vid) : null;
        var meter = vehicle?.MeterId is { } mid ? await db.Meters.FirstOrDefaultAsync(m => m.Id == mid) : null;
        var s = t.Snapshot;
        var rep = new FillReport
        {
            No = "FR-" + (t.No.StartsWith("FU-") ? t.No[3..] : t.No), TripId = t.Id, DriverId = t.DriverId, StartedBy = a.UserId,
            TripNo = t.No, Plate = vehicle?.Plate ?? s?.Plate ?? "", TrailerPlate = vehicle?.TrailerPlate, DriverName = s?.DriverName ?? "",
            CustomerName = s?.CustomerName ?? "", DeliverySite = s?.Site ?? "", LoadingSite = s?.StationName ?? "", Product = t.Product, QtyRequested = t.QtyRequested,
            SecretMeterSerial = meter?.Serial, LoadedQty = t.Loading?.Qty, LoadedFromTrip = t.Loading != null,
        };
        db.FillReports.Add(rep);
        audit.Write(a, "fillreport", rep.Id, "بدء توثيق تقرير التعبئة", $"{rep.No} · {rep.TripNo}");
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" })   // two taps / retry at the same instant
        {
            db.ChangeTracker.Clear();
            rep = await db.FillReports.FirstAsync(x => x.TripId == r.TripId);
        }
        return Ok(await Detail(a, rep));
    }

    /// <summary>One photo for a slot. Retrying with the same clientId (after a network loss) returns the stored photo: no duplicates.</summary>
    [HttpPost("{id:guid}/photos"), RequestSizeLimit(MaxBytes + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = MaxBytes + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Photo(Guid id, [FromForm] IFormFile file, [FromForm, Required] string kind, [FromForm] Guid clientId,
        [FromForm] DateTimeOffset? capturedAt, [FromForm, Range(-90, 90)] double? lat, [FromForm, Range(-180, 180)] double? lng, [FromForm, StringLength(200)] string? locationNote)
    {
        var a = await actor.GetAsync();
        var rep = await Get(id);
        await RequireAccess(a, rep, write: true, driverOnly: true);
        if (clientId == Guid.Empty) throw new DomainException("معرّف الصورة مطلوب.");
        var dup = await db.Attachments.FirstOrDefaultAsync(x => x.OwnerId == id && x.ClientId == clientId);
        if (dup != null) return Ok(new { dup.Id, dup.Kind, duplicate = true });
        // an open «طلب إعادة التصوير» unlocks that one slot, whatever the report's status; everything else stays locked after sending
        var retakes = await db.RetakeRequests.Where(x => x.ReportId == id && x.Kind == kind && x.ResolvedAt == null).ToListAsync();
        if (rep.Status is not (FillReportStatus.Draft or FillReportStatus.Returned) && retakes.Count == 0)
            throw new DomainException("أُرسل التقرير؛ لا يمكن تغيير صوره إلا إذا أعاده فريق العمليات أو طلب إعادة تصوير هذه الصورة.");
        var slot = AllSlots.FirstOrDefault(s => s.Kind == kind);
        if (slot.Kind is null) throw new DomainException("خانة الصورة غير معروفة.");
        if (file.Length == 0 || file.Length > MaxBytes) throw new DomainException("حجم الصورة يجب ألا يتجاوز 10 ميجابايت.");
        await using var ms = new MemoryStream(); await file.CopyToAsync(ms, HttpContext.RequestAborted);
        var bytes = ms.ToArray();
        if (FileSignatures.Detect(bytes) is not var (contentType, ext) || !contentType.StartsWith("image/"))
        {
            await events.RecordAsync("upload.rejected", Severity.Medium, "رُفض ملف في تقرير التعبئة لأن محتواه ليس صورة.", a.CompanyId, a.UserId);
            throw new DomainException("الملف ليس صورة. صوّر من كاميرا التطبيق.");
        }
        var (path, sha) = await store.SaveAsync(bytes, ext, HttpContext.RequestAborted);
        var att = new Attachment
        {
            OwnerType = "fillreport", OwnerId = id, Kind = kind, FileName = slot.Label, ContentType = contentType, Size = bytes.Length, Sha256 = sha, StoragePath = path,
            CapturedAt = capturedAt, UploadedAt = DateTimeOffset.UtcNow, FromGallery = capturedAt is not { } c || DateTimeOffset.UtcNow - c > TimeSpan.FromHours(48),
            Lat = lat, Lng = lng, LocationNote = lat is null ? (string.IsNullOrWhiteSpace(locationNote) ? "لم يُرسل الموقع" : locationNote.Trim()) : null,
            ByUserId = a.UserId, ClientId = clientId,
        };
        db.Attachments.Add(att);
        foreach (var rq in retakes)
        {
            (rq.ResolvedAt, rq.ResolvedAttachmentId) = (att.UploadedAt, att.Id);
            audit.Write(a, "fillreport", rep.Id, "إعادة تصوير بطلب المشرف", $"{slot.Label} — {rq.Note}");
            db.Notifications.Add(new Notification { UserId = rq.RequestedBy, Text = $"أعاد السائق {rep.DriverName} تصوير «{slot.Label}» في التقرير {rep.No} (الرحلة {rep.TripNo})", Ref = $"/loading-docs/{rep.Id}", At = att.UploadedAt });
        }
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" })
        {
            db.ChangeTracker.Clear();
            var again = await db.Attachments.FirstAsync(x => x.OwnerId == id && x.ClientId == clientId);
            return Ok(new { again.Id, again.Kind, duplicate = true });
        }
        return Ok(new { att.Id, att.Kind, duplicate = false });
    }

    /// <summary>
    /// Confirms a stage. Checks the order of stages, the required photos and the readings, with the exact missing item in the answer.
    /// «التقرير يحرّك الرحلة»: the stage also advances the trip through the same domain path as the trip workflow (see <see cref="DriveTripAsync"/>),
    /// in the same transaction. Safe to re-send: the trip is only advanced from the state it is in, never loaded or delivered twice.
    /// </summary>
    [HttpPost("{id:guid}/stages/{stage}")]
    public async Task<IActionResult> Stage(Guid id, string stage, StageInput i)
    {
        var a = await actor.GetAsync();
        var idx = Array.IndexOf(Stages, stage);
        if (idx < 0) throw new NotFoundException("المرحلة");
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM fill_reports WHERE id = {id} FOR UPDATE");   // one stage of a report at a time (offline queue + a tap)
        var rep = await Get(id);
        await RequireAccess(a, rep, write: true, driverOnly: true);
        if (rep.Status is not (FillReportStatus.Draft or FillReportStatus.Returned))
        {
            if (Done(rep, stage)) return Ok(await Detail(a, rep));   // re-sent by the offline queue after the report was sent: nothing changes
            throw new DomainException("أُرسل التقرير بالفعل.");
        }
        if (idx > 0 && !Done(rep, Stages[idx - 1])) throw new DomainException("أكمل المرحلة السابقة أولًا.");
        var photos = await Kinds(id);
        var at = i.At is { } t && t > rep.StartedAt.AddHours(-1) && t < DateTimeOffset.UtcNow.AddMinutes(5) ? t : DateTimeOffset.UtcNow;   // offline: time of the tap, if plausible
        void Need(string kind) { if (!photos.Contains(kind)) throw new DomainException(Slots.First(s => s.Kind == kind).Missing + "."); }

        switch (stage)
        {
            case "pre-fill":
                Need("tank-pre-fill"); rep.PreFillAt = at; break;
            case "post-fill":
                Need("tank-post-fill");
                // not typed: the loading record of the trip, when the driver loaded through the trip first
                var qty = i.LoadedQty ?? rep.LoadedQty ?? (await db.TripLoadings.Where(l => l.TripId == rep.TripId).Select(l => (decimal?)l.Qty).FirstOrDefaultAsync());
                if (i.LoadedQty is null && rep.LoadedQty is null && qty is > 0) (rep.LoadedQty, rep.LoadedFromTrip) = (qty, true);
                if (qty is not > 0) throw new DomainException("أدخل الكمية المحمّلة باللتر.");
                if (i.LoadedQty is { } q && q != rep.LoadedQty) { rep.LoadedQty = q; rep.LoadedFromTrip = false; }
                if (!string.IsNullOrWhiteSpace(i.LoadingDocNo)) rep.LoadingDocNo = i.LoadingDocNo.Trim();
                rep.PostFillAt = at; break;
            case "arrival":
                Need("tank-arrival"); Need("meter-before");
                if (i.MeterBefore is null) throw new DomainException("أدخل قراءة العداد قبل التفريغ.");
                rep.MeterBefore = i.MeterBefore;
                if (!string.IsNullOrWhiteSpace(i.MeterSerial)) rep.SecretMeterSerial = i.MeterSerial.Trim();
                rep.ArrivedAt = at; break;
            case "post-unload":
                var outcome = i.Outcome ?? UnloadOutcome.Full;
                if (outcome != UnloadOutcome.Full && string.IsNullOrWhiteSpace(i.OutcomeReason)) throw new DomainException(outcome == UnloadOutcome.Partial ? "اكتب سبب التفريغ الجزئي." : "اكتب سبب تعذّر التفريغ.");
                if (outcome != UnloadOutcome.Failed)
                {
                    Need("tank-post-unload"); Need("meter-after");
                    if (i.MeterAfter is null) throw new DomainException("أدخل قراءة العداد بعد التفريغ.");
                }
                if (string.IsNullOrWhiteSpace(i.TankState)) throw new DomainException("حدّد حالة الصهريج بعد التفريغ.");
                (rep.Outcome, rep.OutcomeReason, rep.MeterAfter, rep.TankState, rep.UnloadedAt) = (outcome, i.OutcomeReason?.Trim(), i.MeterAfter, i.TankState.Trim(), at);
                break;
        }
        await DriveTripAsync(a, rep, stage, i, at);
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(await Detail(a, rep));
    }

    /// <summary>
    /// «التقرير يحرّك الرحلة»: what the stage documents is recorded in the trip through <see cref="TripService"/> (same validations, audit, order sync)
    /// — post-fill: the loading (quantity, loading document, time, location of the photo); arrival: departure and arrival at the customer;
    /// post-unload with the meter readings and the customer's receipt: start of unloading and the delivery (reconciliation → awaiting approval or review);
    /// a failed unloading sends the trip to review. A trip already past that point (advanced through the trip workflow, or by an earlier send of the
    /// same stage) is not touched: the report is compared with it when sent (<see cref="ReviewReasons"/>).
    /// </summary>
    private async Task DriveTripAsync(Actor a, FillReport rep, string stage, StageInput i, DateTimeOffset at)
    {
        await trips.LockAsync(rep.TripId);
        var t = await trips.FindAsync(rep.TripId);
        if (t is null || !TripWorkflow.IsOpen(t.Status) || t.DriverId != rep.DriverId) return;   // cancelled, closed, or handed over to another driver
        async Task<(double? Lat, double? Lng)> Where(string kind) =>
            await db.Attachments.Where(x => x.OwnerType == "fillreport" && x.OwnerId == rep.Id && x.Kind == kind).OrderByDescending(x => x.UploadedAt)
                .Select(x => new ValueTuple<double?, double?>(x.Lat, x.Lng)).FirstOrDefaultAsync();
        switch (stage)
        {
            case "post-fill" when t.Status == TripStatus.WaitingLoad && t.Loading is null && rep.LoadedQty is > 0:
            {
                var mine = await db.VehicleAssignments.Where(x => x.DriverId == t.DriverId && x.To == null).Select(x => x.VehicleId).ToListAsync();
                var vehicle = t.VehicleId is { } v && mine.Contains(v) ? v : t.VehicleId ?? mine.FirstOrDefault();
                if (vehicle == Guid.Empty) throw new DomainException("لا توجد مركبة مسندة لك لتسجيل التحميل. تواصل مع المشرف.");
                var docNo = !string.IsNullOrWhiteSpace(rep.LoadingDocNo) ? rep.LoadingDocNo! : !string.IsNullOrWhiteSpace(t.SourceRef) ? t.SourceRef : rep.No;
                var (lat, lng) = await Where(LoadingDocRules.PostFill);
                await trips.LoadAsync(a, t.Id, new LoadInput(vehicle, rep.LoadedQty.Value, docNo, null, null, i.LoadMeterStart, i.LoadMeterEnd, null, rep.LoadingSite, lat, lng, at),
                    at: at, fromReport: rep.No);
                break;
            }
            case "arrival" when t.Status is TripStatus.Loaded or TripStatus.EnRoute:
            {
                if (t.Status == TripStatus.Loaded) await trips.DepartAsync(a, t.Id, at: at, fromReport: rep.No);
                var (lat, lng) = await Where(LoadingDocRules.Arrival);
                await trips.ArriveAsync(a, t.Id, new ArriveInput("", lat, lng), at: at, fromReport: rep.No);
                break;
            }
            case "post-unload" when rep.Outcome == UnloadOutcome.Failed:
                await trips.ReviewFailedUnloadingAsync(a, t, rep.No, rep.OutcomeReason);
                break;
            case "post-unload" when TripPhases.IsRunningStatus(t.Status) && !string.IsNullOrWhiteSpace(i.ReceiptNo) && i.Received is { } received:
            {
                if (t.Status == TripStatus.Loaded) await trips.DepartAsync(a, t.Id, at: at, fromReport: rep.No);
                if (t.Status == TripStatus.EnRoute) await trips.ArriveAsync(a, t.Id, new ArriveInput("", null, null), at: at, fromReport: rep.No);
                if (t.Status == TripStatus.Arrived) await trips.UnloadAsync(a, t.Id, new UnloadInput(true, null), at: at, fromReport: rep.No);
                var metered = t.MeterId != null;
                // a partial unloading: what the meter did not deliver stayed in the tank, unless the driver says otherwise
                var left = i.LeftInTank ?? (rep.Outcome == UnloadOutcome.Partial && t.Loading?.Qty is { } lq && rep.DeliveredQty is { } dq && lq > dq ? lq - dq : 0);
                await trips.DeliverAsync(a, t.Id, new DeliverInput(metered ? rep.MeterBefore : null, metered ? rep.MeterAfter : null, null, received, left, 0, i.ReceiptNo.Trim(), false, at),
                    at: at, fromReport: rep.No);
                break;
            }
        }
    }

    /// <summary>Sends the report. Anything that needs a human look sends it to operations as «بحاجة إلى مراجعة». Safe to retry.</summary>
    [HttpPost("{id:guid}/submit")]
    public async Task<IActionResult> Submit(Guid id)
    {
        var a = await actor.GetAsync();
        var rep = await Get(id);
        await RequireAccess(a, rep, write: true, driverOnly: true);
        if (rep.Status is FillReportStatus.Submitted or FillReportStatus.NeedsReview or FillReportStatus.Approved) return Ok(await Detail(a, rep));   // retried after a network loss
        foreach (var s in Stages) if (!Done(rep, s)) throw new DomainException(s switch
        {
            "pre-fill" => "وثّق مرحلة ما قبل التعبئة.", "post-fill" => "وثّق مرحلة ما بعد التعبئة.", "arrival" => "وثّق الوصول وقراءة العداد قبل التفريغ.", _ => "وثّق مرحلة ما بعد التفريغ.",
        });
        var reasons = await ReviewReasons(rep);
        rep.ReviewReasons = reasons.Count == 0 ? null : string.Join("؛ ", reasons);
        rep.Status = reasons.Count == 0 ? FillReportStatus.Submitted : FillReportStatus.NeedsReview;
        rep.SubmittedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "fillreport", rep.Id, "إرسال تقرير التعبئة", rep.ReviewReasons ?? "مكتمل ومطابق");
        var reviewers = await db.Users.Where(u => u.IsActive && u.Permissions.Any(p => p.Section == Section.FillReports && p.Level == PermissionLevel.Edit)).Select(u => u.Id).ToListAsync();
        foreach (var u in reviewers)
            db.Notifications.Add(new Notification { UserId = u, Text = $"تقرير تعبئة {rep.No} من {rep.DriverName}" + (rep.Status == FillReportStatus.NeedsReview ? " — بحاجة إلى مراجعة" : ""), Ref = rep.No, At = DateTimeOffset.UtcNow });
        await db.SaveChangesAsync();
        return Ok(await Detail(a, rep));
    }

    // ── operations side ───────────────────────────────────────────────────────────────────────────────────────────

    [HttpGet]
    public async Task<IActionResult> List([FromQuery, StringLength(60)] string? q, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] FillReportStatus? status, [FromQuery] int page = 1, [FromQuery] bool insights = false)
    {
        var a = await actor.GetAsync(); a.Require(Section.FillReports, PermissionLevel.View);
        var query = db.FillReports.AsQueryable();
        if (from is { } f) { var fs = new DateTimeOffset(f.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)).ToUniversalTime(); query = query.Where(x => x.StartedAt >= fs); }
        if (to is { } t2) { var te = new DateTimeOffset(t2.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)).AddDays(1).ToUniversalTime(); query = query.Where(x => x.StartedAt < te); }
        if (!string.IsNullOrWhiteSpace(q))
        {
            var like = "%" + q.Trim().Replace("%", "").Replace("_", "") + "%";
            query = query.Where(x => EF.Functions.ILike(x.No, like) || EF.Functions.ILike(x.TripNo, like) || EF.Functions.ILike(x.Plate, like) || EF.Functions.ILike(x.DriverName, like) || EF.Functions.ILike(x.CustomerName, like));
        }
        var tol = await trips.ToleranceAsync();
        var band = insights ? await Insights(query, from, to, tol) : null;   // every filter but the status
        if (status is { } st) query = query.Where(x => x.Status == st);
        var total = await query.CountAsync();
        var (pg, size) = ExportMode.Paging(HttpContext, page, 30, 30);
        var rows = await query.OrderByDescending(x => x.StartedAt).Skip((pg - 1) * size).Take(size).ToListAsync();
        return Ok(new
        {
            total, page, insights = band,
            items = rows.Select(r => new
            {
                r.Id, r.No, r.TripNo, r.Plate, r.DriverName, r.CustomerName, r.DeliverySite, status = r.Status, r.StartedAt, r.SubmittedAt, r.QtyRequested, r.LoadedQty,
                deliveredQty = r.DeliveredQty, difference = Diff(r), flagged = r.Status == FillReportStatus.NeedsReview || (Diff(r) is { } d && Math.Abs(d) > tol.For(r.LoadedQty ?? 0)), stagesDone = StagesDone(r),
            }),
        });
    }

    /// <summary>The list's summary band: reports by status, the photo problems (a mandatory photo missing on a sent report, a photo without GPS,
    /// an untrusted capture time), differences outside the tolerance (the list's «flagged» rule), reports started per KSA day.</summary>
    private async Task<object> Insights(IQueryable<FillReport> query, DateOnly? from, DateOnly? to, Tolerance tol)
    {
        var all = await query.ToListAsync();
        var ids = all.Select(r => r.Id).ToList();
        var kinds = LoadingDocRules.Kinds;
        var photos = (await db.Attachments.Where(x => x.OwnerType == "fillreport" && ids.Contains(x.OwnerId) && kinds.Contains(x.Kind))
            .Select(x => new { x.OwnerId, x.Kind, x.UploadedAt, x.Lat, x.FromGallery }).ToListAsync())
            .GroupBy(x => (x.OwnerId, x.Kind)).Select(g => g.OrderBy(x => x.UploadedAt).Last()).ToLookup(x => x.OwnerId);   // the current version of each slot
        bool Missing(FillReport r) => r.Status != FillReportStatus.Draft && LoadingDocRules.Required.Any(k => photos[r.Id].All(p => p.Kind != k.Kind));
        bool NoGps(FillReport r) => photos[r.Id].Any(p => p.Lat == null);
        bool Gallery(FillReport r) => photos[r.Id].Any(p => p.FromGallery);
        bool Flag(FillReport r) => Diff(r) is { } d && Math.Abs(d) > tol.For(r.LoadedQty ?? 0);
        var w = ListInsights.DaysOf(from, to);
        return new
        {
            total = all.Count,
            byStatus = Enum.GetValues<FillReportStatus>().ToDictionary(x => x.ToString(), x => all.Count(r => r.Status == x)),
            missingPhotos = all.Count(Missing), noGps = all.Count(NoGps), gallery = all.Count(Gallery), flagged = all.Count(Flag),
            issues = new[]
            {
                new ListInsights.Ranked("missing", "صور ناقصة في تقرير مُرسل", all.Count(Missing)), new ListInsights.Ranked("nogps", "صورة بلا موقع GPS", all.Count(NoGps)),
                new ListInsights.Ranked("gallery", "وقت التقاط غير موثوق", all.Count(Gallery)), new ListInsights.Ranked("diff", "فرق كمية خارج السماحية", all.Count(Flag)),
                new ListInsights.Ranked("returned", "أُعيد للسائق", all.Count(r => r.Status == FillReportStatus.Returned)),
            }.Where(x => x.Value > 0).OrderByDescending(x => x.Value),
            days = new { from = w.From, to = w.To, points = ListInsights.Daily(all, r => r.StartedAt, w, g => g.Count()) },
        };
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get_(Guid id)
    {
        var a = await actor.GetAsync();
        var rep = await Get(id);
        await RequireAccess(a, rep, write: false);
        return Ok(await Detail(a, rep));
    }

    /// <summary>
    /// «اعتماد العملية»: approves the report and, in the same transaction, its trip when the trip is ready for approval and the user may approve
    /// operations (Approve: Edit) — awaiting approval: approved; under review: closed with the written decision (required, as on the trip).
    /// A reviewer without the operations approval approves the report only. Approving an approved report again changes nothing.
    /// </summary>
    [HttpPost("{id:guid}/approve")]
    public async Task<IActionResult> Approve(Guid id, ReviewInput r)
    {
        var a = await actor.GetAsync(); a.Require(Section.FillReports, PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        var rep = await Get(id);
        if (rep.Status == FillReportStatus.Approved) return Ok(await Detail(a, rep));   // a retry, or approved with its trip
        if (rep.Status is not (FillReportStatus.Submitted or FillReportStatus.NeedsReview)) throw new DomainException("لا يُعتمد إلا تقرير مُرسل.");
        if (rep.Status == FillReportStatus.NeedsReview && string.IsNullOrWhiteSpace(r.Note)) throw new DomainException("اكتب قرار المراجعة قبل الاعتماد.");
        await trips.LockAsync(rep.TripId);
        var t = await trips.FindAsync(rep.TripId);
        if (t is { Status: TripStatus.AwaitingApproval or TripStatus.UnderReview } && a.Can(Section.Approve, PermissionLevel.Edit))
        {
            if (t.Status == TripStatus.UnderReview)
            {
                if (string.IsNullOrWhiteSpace(r.Note)) throw new DomainException($"الرحلة {t.No} تحت المراجعة: اكتب قرار المراجعة قبل الاعتماد.");
                await trips.ResolveAsync(a, t.Id, r.Note.Trim(), withReport: false);
            }
            else await trips.ApproveAsync(a, t.Id, r.Note?.Trim(), withReport: false);
        }
        (rep.Status, rep.ReviewedBy, rep.ReviewedAt, rep.ReviewNote) = (FillReportStatus.Approved, a.UserId, DateTimeOffset.UtcNow, r.Note?.Trim());
        audit.Write(a, "fillreport", rep.Id, "اعتماد تقرير التعبئة", (t is { Status: TripStatus.Approved } ? $"مع اعتماد الرحلة {t.No}" : $"الرحلة {t?.No} «{(t is null ? "" : TripWorkflow.Label(t.Status))}» لم تُعتمد معه")
            + (string.IsNullOrWhiteSpace(r.Note) ? "" : $" — {r.Note.Trim()}"));
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(await Detail(a, rep));
    }

    /// <summary>Back to the driver with a precise note; he can retake photos and correct readings, then send again.</summary>
    [HttpPost("{id:guid}/return")]
    public async Task<IActionResult> Return(Guid id, ReviewInput r)
    {
        var a = await actor.GetAsync(); a.Require(Section.FillReports, PermissionLevel.Edit);
        if (string.IsNullOrWhiteSpace(r.Note)) throw new DomainException("اكتب ما المطلوب من السائق تحديدًا.");
        var rep = await Get(id);
        if (rep.Status is not (FillReportStatus.Submitted or FillReportStatus.NeedsReview)) throw new DomainException("لا يُعاد إلا تقرير مُرسل.");
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        (rep.Status, rep.ReviewedBy, rep.ReviewedAt, rep.ReviewNote) = (FillReportStatus.Returned, a.UserId, DateTimeOffset.UtcNow, r.Note.Trim());
        audit.Write(a, "fillreport", rep.Id, "إعادة التقرير للسائق", r.Note);
        audit.Notify(rep.DriverId, $"أُعيد تقرير التعبئة {rep.No}: {r.Note.Trim()}", rep.No);
        // the operation is no longer ready to approve: its trip goes to «تحت المراجعة» (approved again with a written decision once re-sent)
        await trips.LockAsync(rep.TripId);
        if (await trips.FindAsync(rep.TripId) is { } t) await trips.ReviewForReturnedReportAsync(a, t, rep.No, r.Note);
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(await Detail(a, rep));
    }

    /// <summary>Correction after sending: field, original value, new value, who, when and why are kept in the audit log.</summary>
    [HttpPut("{id:guid}/fields")]
    public async Task<IActionResult> Edit(Guid id, FieldEdit e)
    {
        var a = await actor.GetAsync(); a.Require(Section.FillReports, PermissionLevel.Edit);
        var rep = await Get(id);
        if (rep.Status is not (FillReportStatus.Submitted or FillReportStatus.NeedsReview)) throw new DomainException("التعديل متاح للتقارير المرسلة قبل اعتمادها.");
        decimal Num() => decimal.TryParse(e.Value, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var v) && v >= 0 && v < 1_000_000_000 ? v : throw new DomainException("القيمة يجب أن تكون رقمًا صحيحًا.");
        string? old;
        static string? N(decimal? v) => v?.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        switch (e.Field)
        {
            case "loadedQty": old = N(rep.LoadedQty); rep.LoadedQty = Num(); break;
            case "meterBefore": old = N(rep.MeterBefore); rep.MeterBefore = Num(); break;
            case "meterAfter": old = N(rep.MeterAfter); rep.MeterAfter = Num(); break;
            case "secretMeterSerial": old = rep.SecretMeterSerial; rep.SecretMeterSerial = e.Value.Trim(); break;
            default: old = rep.TankState; rep.TankState = e.Value.Trim(); break;
        }
        audit.Write(a, "fillreport", rep.Id, $"تعديل {FieldName(e.Field)}", e.Reason.Trim(), old, e.Field is "secretMeterSerial" or "tankState" ? e.Value.Trim() : N(Num()));
        var reasons = await ReviewReasons(rep);
        rep.ReviewReasons = reasons.Count == 0 ? null : string.Join("؛ ", reasons);
        await db.SaveChangesAsync();
        return Ok(await Detail(a, rep));
    }

    /// <summary>«طلب إعادة التصوير» on one photo slot, with a note the driver sees on that slot in the app.</summary>
    [HttpPost("{id:guid}/retakes")]
    public async Task<IActionResult> RequestRetake(Guid id, RetakeInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.FillReports, PermissionLevel.Edit);
        var rep = await Get(id);
        var slot = AllSlots.FirstOrDefault(s => s.Kind == i.Kind);
        if (slot.Kind is null) throw new DomainException("خانة الصورة غير معروفة.");
        if (string.IsNullOrWhiteSpace(i.Note) || i.Note.Trim().Length < 3) throw new DomainException("اكتب ما المطلوب في الصورة الجديدة.");
        if (await db.RetakeRequests.AnyAsync(x => x.ReportId == id && x.Kind == i.Kind && x.ResolvedAt == null)) throw new DomainException("يوجد طلب إعادة تصوير مفتوح لهذه الصورة.");
        var rq = new RetakeRequest { ReportId = id, Kind = i.Kind, Note = i.Note.Trim(), RequestedBy = a.UserId, RequestedAt = DateTimeOffset.UtcNow };
        db.RetakeRequests.Add(rq);
        audit.Write(a, "fillreport", rep.Id, "طلب إعادة التصوير", $"{slot.Label} — {rq.Note}");
        audit.Notify(rep.DriverId, $"طلب إعادة تصوير «{slot.Label}» في تقرير التعبئة {rep.No} (الرحلة {rep.TripNo}): {rq.Note}", rep.No);
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" }) { throw new DomainException("يوجد طلب إعادة تصوير مفتوح لهذه الصورة."); }
        return Ok(new { rq.Id, rq.Kind, label = slot.Label, rq.Note, rq.RequestedAt });
    }

    // ── helpers ───────────────────────────────────────────────────────────────────────────────────────────────────

    private async Task<FillReport> Get(Guid id) => await db.FillReports.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("التقرير");

    /// <summary>The driver of the report, or operations staff with the Fill Reports permission (read; edit for staff actions).</summary>
    private Task RequireAccess(Actor a, FillReport r, bool write, bool driverOnly = false)
    {
        var isDriver = a.Can(Section.Driver, PermissionLevel.Edit) && a.DriverId == r.DriverId;
        if (isDriver) return Task.CompletedTask;
        if (!driverOnly && a.Can(Section.FillReports, write ? PermissionLevel.Edit : PermissionLevel.View)) return Task.CompletedTask;
        throw new ForbiddenException();
    }

    private async Task<HashSet<string>> Kinds(Guid id) => (await db.Attachments.Where(x => x.OwnerType == "fillreport" && x.OwnerId == id).Select(x => x.Kind).ToListAsync()).ToHashSet();

    private static bool Done(FillReport r, string stage) => stage switch
    {
        "pre-fill" => r.PreFillAt != null, "post-fill" => r.PostFillAt != null, "arrival" => r.ArrivedAt != null, _ => r.UnloadedAt != null,
    };
    private static int StagesDone(FillReport r) => Stages.Count(s => Done(r, s));
    private static decimal? Diff(FillReport r) => r.DeliveredQty is { } d && r.LoadedQty is { } l ? d - l : null;
    private static string FieldName(string f) => f switch
    {
        "loadedQty" => "الكمية المحمّلة", "meterBefore" => "قراءة العداد قبل التفريغ", "meterAfter" => "قراءة العداد بعد التفريغ", "secretMeterSerial" => "الرقم التسلسلي للعداد", _ => "حالة الصهريج",
    };

    private async Task<List<string>> ReviewReasons(FillReport r)
    {
        var reasons = new List<string>();
        if (r.Outcome == UnloadOutcome.Partial) reasons.Add("تفريغ جزئي: " + r.OutcomeReason);
        if (r.Outcome == UnloadOutcome.Failed) reasons.Add("تعذّر التفريغ: " + r.OutcomeReason);
        if (r.MeterBefore is { } b && r.MeterAfter is { } af && af < b) reasons.Add("قراءة العداد بعد التفريغ أقل من قراءته قبل التفريغ");
        if (r.Outcome == UnloadOutcome.Full && r.TankState != "فارغ") reasons.Add($"حالة الصهريج بعد التفريغ: {r.TankState}");
        var tol = await trips.ToleranceAsync();
        if (r.Outcome == UnloadOutcome.Full && Diff(r) is { } d && Math.Abs(d) > tol.For(r.LoadedQty ?? 0))
            reasons.Add($"الفرق بين المحمّل والمسلّم {d:+#,0;-#,0} لتر (المسموح {tol.For(r.LoadedQty ?? 0):#,0})");
        // the same truck run is also recorded in the trip (loading document, unloading meter): the report must tell the same story,
        // otherwise the order hub / trip and the report show two different quantities for one order
        var t = await trips.FindAsync(r.TripId);
        if (t != null)
        {
            var c = Reconciliation.Of(t, tol);
            if (c.Loaded is { } tl && r.LoadedQty is { } rl && Math.Abs(rl - tl) > tol.For(tl))
                reasons.Add($"الكمية المحمّلة في التقرير ({rl:#,0}) تختلف عن سند التحميل في الرحلة ({tl:#,0})");
            if (c.Delivered is { } td && r.DeliveredQty is { } rd && Math.Abs(rd - td) > tol.For(c.Loaded ?? td))
                reasons.Add($"الكمية المسلّمة حسب قراءتي العداد في التقرير ({rd:#,0}) تختلف عن تسليم الرحلة ({td:#,0})");
        }
        return reasons;
    }

    private async Task<object> Detail(Actor a, FillReport r)
    {
        var photos = await db.Attachments.Where(x => x.OwnerType == "fillreport" && x.OwnerId == r.Id).OrderBy(x => x.UploadedAt).ToListAsync();
        var latest = photos.GroupBy(p => p.Kind).ToDictionary(g => g.Key, g => g.Last());
        var driver = await db.Drivers.FirstOrDefaultAsync(d => d.Id == r.DriverId);
        // full identity and phone only for the driver himself and for users allowed to manage users or approve reports
        var seeAll = a.DriverId == r.DriverId || a.Can(Section.Users, PermissionLevel.Edit) || a.Can(Section.FillReports, PermissionLevel.Edit);
        static string? Mask(string? v) => string.IsNullOrEmpty(v) ? v : (v.Length <= 4 ? "••••" : new string('•', v.Length - 4) + v[^4..]);
        var tol = await trips.ToleranceAsync();
        var history = a.Can(Section.FillReports) ? await db.Audit.Where(x => x.Entity == "fillreport" && x.EntityId == r.Id).OrderBy(x => x.Id).ToListAsync() : [];
        var names = history.Count > 0 ? await db.Users.Select(u => new { u.Id, u.DisplayName }).ToDictionaryAsync(u => u.Id, u => u.DisplayName) : [];
        var order = await db.Trips.Where(t => t.Id == r.TripId && t.OrderId != null).Join(db.Orders, t => t.OrderId, o => o.Id, (t, o) => new { o.Id, o.No, o.CustomerRef }).FirstOrDefaultAsync();
        var open = await db.RetakeRequests.Where(x => x.ReportId == r.Id && x.ResolvedAt == null).OrderBy(x => x.RequestedAt).ToListAsync();
        var trip = await trips.FindAsync(r.TripId);
        var rec = trip is null ? null : Reconciliation.Of(trip, tol);
        object PhotoOf((string Kind, string Stage, string Label, string Missing) s) => latest.TryGetValue(s.Kind, out var p)
            ? new { kind = s.Kind, stage = s.Stage, label = s.Label, id = (Guid?)p.Id, p.CapturedAt, p.UploadedAt, p.Lat, p.Lng, p.LocationNote, p.FromGallery, retakes = photos.Count(x => x.Kind == s.Kind) - 1 }
            : new { kind = s.Kind, stage = s.Stage, label = s.Label, id = (Guid?)null, CapturedAt = (DateTimeOffset?)null, UploadedAt = DateTimeOffset.MinValue, Lat = (double?)null, Lng = (double?)null, LocationNote = (string?)null, FromGallery = false, retakes = 0 };
        return new
        {
            r.Id, r.No, r.TripId, r.TripNo, orderId = order?.Id, orderNo = order?.No, customerRef = order?.CustomerRef, status = r.Status, r.StartedAt, r.SubmittedAt,
            r.Plate, r.TrailerPlate, r.CustomerName, r.DeliverySite, r.LoadingSite, r.Product,
            driver = new { name = r.DriverName, nationalId = seeAll ? driver?.NationalId : Mask(driver?.NationalId), phone = seeAll ? driver?.Phone : Mask(driver?.Phone), masked = !seeAll },
            stages = new
            {
                preFill = new { done = r.PreFillAt != null, at = r.PreFillAt },
                postFill = new { done = r.PostFillAt != null, at = r.PostFillAt, r.LoadedQty, r.LoadedFromTrip },
                arrival = new { done = r.ArrivedAt != null, at = r.ArrivedAt, r.MeterBefore, r.SecretMeterSerial },
                postUnload = new { done = r.UnloadedAt != null, at = r.UnloadedAt, r.MeterAfter, outcome = r.Outcome, r.OutcomeReason, r.TankState },
            },
            quantities = new { requested = r.QtyRequested, loaded = r.LoadedQty, delivered = r.DeliveredQty, difference = Diff(r), allowed = tol.For(r.LoadedQty ?? 0) },
            photos = Slots.Select(PhotoOf),
            optionalPhotos = OptionalSlots.Select(PhotoOf),
            r.LoadingDocNo,
            retakeRequests = open.Select(x => new { x.Id, x.Kind, label = SlotLabel(x.Kind), x.Note, x.RequestedAt }),
            missing = Slots.Where(s => !latest.ContainsKey(s.Kind) && !(s.Stage == "post-unload" && r.Outcome == UnloadOutcome.Failed)).Select(s => s.Missing),
            // the trip this report drives («التقرير يحرّك الرحلة»): its status and quantities as the order hub shows them
            trip = trip is null ? null : new
            {
                status = trip.Status, statusLabel = TripWorkflow.Label(trip.Status), loaded = rec!.Loaded, delivered = rec.Delivered, receipt = rec.Receipt,
                receiptNo = trip.Deliveries.Where(d => d.SubmittedAt != null).Select(d => d.ReceiptNo).LastOrDefault(), loadingDocNo = trip.Loading?.DocNo, approvedAt = trip.ApprovedAt,
            },
            r.ReviewReasons, r.ReviewNote, r.ReviewedAt, reviewedBy = r.ReviewedBy is { } rb ? names.GetValueOrDefault(rb) : null,
            history = history.Select(h => new { h.At, h.Action, h.Detail, h.OldValue, h.NewValue, by = h.UserId is { } u ? names.GetValueOrDefault(u) : null }),
        };
    }
}
