using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using FuelUp.Api.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record GateTimeInput(DateTimeOffset? At);
public record TimeEditInput([Required, StringLength(20)] string Point, [Range(1, 50)] int? Seq, DateTimeOffset At, TimeSource Source, [Required, StringLength(500)] string Reason);
public record RecipientInput([Required, StringLength(100, MinimumLength = 2)] string Name, [StringLength(20)] string? Phone, ConfirmMethod Method, [StringLength(10)] string? Code,
    [StringLength(700_000)] string? Signature);
public record StopEquipmentInput([StringLength(80)] string? Equipment, [Range(typeof(decimal), "0", "99999999")] decimal? EquipmentMeter, [StringLength(80)] string? Operator);
public record TripStageInput(Guid? CarrierId, Guid? VehicleId, Guid? DriverId, [Required, StringLength(150)] string From, [Required, StringLength(150)] string To,
    [Range(typeof(decimal), "0", "10000000")] decimal? Cost, [StringLength(500)] string? Note);
public record StageHandoverInput([Range(typeof(decimal), "0", "200000")] decimal? Qty, DateTimeOffset? At, [StringLength(150)] string? Holder, [Required, StringLength(1000, MinimumLength = 3)] string Note);
public record HandoverAckInput(bool Confirmed, [Range(typeof(decimal), "0", "200000")] decimal? ReceivedQty, [StringLength(1000)] string? Note);

/// <summary>
/// «صفحة الرحلة» and the operations around one trip that are not steps of the driver's flow: gate times with their source and the waiting
/// charges they propose, the recipient's confirmation (signature or one-time code), direct fueling of equipment, and the stages of a trip
/// carried by several carriers with the documented hand-overs between them.
/// </summary>
[ApiController, Route("api/trips"), Authorize]
public class TripOpsController(FuelUpDb db, ActorAccessor actor, TripService svc, ReadinessService readiness, WorkService work, ProfitService profit, AuditWriter audit,
    FileStore store, TripStageService stages) : ControllerBase
{
    // ───────────── the trip page ─────────────

    /// <summary>
    /// Everything about one trip for its page: the timeline (loading, departure, arrival, unloading, delivery, hand-overs, approval), the gates
    /// with their waiting, the stops (recipient, direct fueling), photos and documents, charges, and the links to the order, invoice, driver
    /// allowance and carrier bills. Money (charges amounts, costs, profit, stage costs, invoice / allowance / bills) only with Costs: View.
    /// </summary>
    [HttpGet("{id:guid}/detail")]
    public async Task<IActionResult> Detail(Guid id)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.Ops) && a.DriverId is null) throw new ForbiddenException();
        var t = await db.Trips.Include(x => x.Loading).Include(x => x.Deliveries).Include(x => x.Handovers).Include(x => x.Corrections).Include(x => x.Stages)
            .FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الرحلة");
        if (!a.Can(Section.Ops) && a.DriverId != t.DriverId) throw new ForbiddenException();
        var money = a.Can(Section.Costs);
        var tol = await svc.ToleranceAsync();
        var phase = TripPhases.Of(t, DateTimeOffset.UtcNow, await readiness.LimitsAsync());
        var order = t.OrderId is { } oid ? await db.Orders.FirstOrDefaultAsync(o => o.Id == oid) : null;
        var view = new TripView(t, Reconciliation.Of(t, tol), TripWorkflow.Label(t.Status), order?.No, order?.CustomerRef, phase.Phase, phase.Label, phase.StaleReason);

        var audits = await db.Audit.Where(x => x.Entity == "trip" && x.EntityId == id).OrderBy(x => x.At).ToListAsync();
        var report = await db.FillReports.FirstOrDefaultAsync(r => r.TripId == id);
        var handoverIds = t.Handovers.Select(h => h.Id).ToList();
        var atts = await db.Attachments.Where(x => (x.OwnerType == "trip" && x.OwnerId == id) || (report != null && x.OwnerType == "fillreport" && x.OwnerId == report.Id)
            || (x.OwnerType == "handover" && handoverIds.Contains(x.OwnerId))).OrderBy(x => x.UploadedAt).ToListAsync();
        var uids = audits.Select(x => x.UserId).Concat(t.Deliveries.Select(d => d.RecipientBy)).Concat(t.Handovers.Select(h => (Guid?)h.ByUserId)).Concat(t.Handovers.Select(h => h.AckBy))
            .Append(t.ApprovedBy).Append(t.CreatedBy).Append(t.Loading?.ByUserId).Concat(atts.Select(x => (Guid?)x.ByUserId)).Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        var users = await db.Users.Where(u => uids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        string? U(Guid? u) => u is { } x ? users.GetValueOrDefault(x) : null;
        var driverIds = t.Handovers.SelectMany(h => new[] { h.FromDriverId, h.ToDriverId }).Append(t.DriverId).Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        var drivers = await db.Drivers.Where(d => driverIds.Contains(d.Id)).ToDictionaryAsync(d => d.Id, d => d.Name);
        var carriers = await db.Carriers.ToDictionaryAsync(c => c.Id, c => c.Name);
        string? D(Guid? d) => d is { } x ? drivers.GetValueOrDefault(x) : null;

        // gates and waiting
        var (contract, gates) = await svc.WaitingAsync(t);
        var charges = await db.TripCharges.Where(c => c.TripId == id).OrderBy(c => c.CreatedAt).ToListAsync();

        // links
        var invLine = await db.InvoiceLines.Where(l => l.TripId == id && l.Kind == "Trip").Join(db.Invoices, l => l.InvoiceId, i => i.Id, (l, i) => new { i.Id, i.No, i.Status, l.Amount }).FirstOrDefaultAsync();
        var allowance = await db.DriverAllowances.FirstOrDefaultAsync(x => x.TripId == id);
        var bills = await db.CarrierBillLines.Where(l => l.TripId == id).Join(db.CarrierBills, l => l.BillId, b => b.Id, (l, b) => new { b.Id, b.No, b.Status, b.PartyName, l.StageId, l.Amount }).ToListAsync();
        var costs = money ? await db.OperatingCosts.Where(c => c.TripId == id).OrderBy(c => c.At).ToListAsync() : [];
        TripProfit? pr = money ? (await profit.BuildAsync(new ProfitFilter(null, null, null, null, null, null, TripId: id))).Trips.FirstOrDefault() : null;
        var tank = t.TankId is { } tk ? await db.SiteTanks.Where(x => x.Id == tk).Select(x => new { x.Id, x.Name }).FirstOrDefaultAsync() : null;
        var receipt = await db.TankMovements.Where(m => m.TripId == id && m.Kind == TankMovementKind.Receipt).Select(m => new { m.Id, m.TankId, m.Qty, m.Seq, m.At }).FirstOrDefaultAsync();

        var photos = atts.Select(x => new
        {
            x.Id, x.Kind, label = x.OwnerType == "fillreport" ? FillReportsController.SlotLabel(x.Kind) : TripPhotoLabel(x.Kind), source = x.OwnerType, ownerId = x.OwnerId,
            at = x.CapturedAt ?? x.UploadedAt, by = U(x.ByUserId), x.ContentType,
            canOpen = x.OwnerType == "fillreport" ? a.Can(Section.FillReports) || a.DriverId == report?.DriverId : true,
        }).ToList();

        var stageViews = t.Stages.OrderBy(s => s.Seq).Select(s => new
        {
            s.Id, s.Seq, s.CarrierId, s.CarrierName, s.VehicleId, s.Plate, s.DriverId, s.DriverName, s.From, s.To, cost = money ? s.Cost : null, costSource = money ? s.CostSource : null,
            status = StageCost.Effective(s, t.Status), statusLabel = StageCost.Label(StageCost.Effective(s, t.Status)), s.StartedAt, s.EndedAt, s.Note,
            bill = money ? bills.Where(b => b.StageId == s.Id).Select(b => new { b.Id, b.No, b.Status, b.Amount }).FirstOrDefault() : null,
        }).ToList();
        var handovers = t.Handovers.OrderBy(h => h.At).Select(h => new
        {
            h.Id, kind = h.Kind, h.At, from = h.Kind == HandoverKind.Stage ? StageName(t, h.FromStageId) : D(h.FromDriverId), to = h.Kind == HandoverKind.Stage ? StageName(t, h.ToStageId) : D(h.ToDriverId),
            fromDriver = D(h.FromDriverId), toDriver = D(h.ToDriverId), h.FromStageId, h.ToStageId, h.Holder, h.Qty, h.ReceivedQty, h.Remaining, h.MeterReading, h.Note,
            ack = h.Ack, h.AckAt, h.AckNote, ackBy = U(h.AckBy), by = U(h.ByUserId), photos = atts.Count(x => x.OwnerType == "handover" && x.OwnerId == h.Id),
        }).ToList();
        var stops = t.Deliveries.OrderBy(d => d.Seq).Select(d => new
        {
            d.Id, d.Seq, d.Site, d.ArrivedAt, d.ArrivedSource, d.UnloadStartAt, d.UnloadStartSource, d.DepartedAt, d.DepartedSource, d.SubmittedAt,
            d.MeterBefore, d.MeterAfter, meterQty = d.MeterQty, d.Received, d.ReceiptNo, d.TicketNo, d.SealsBroken, d.SealNotes, d.HasMoreStops,
            target = DirectFuel.IsEquipment(d) ? "equipment" : "tank", d.Equipment, d.EquipmentMeter, d.Operator,
            recipient = d.RecipientAt is null ? null : new { name = d.RecipientName, phone = d.RecipientPhone, method = d.RecipientMethod, at = d.RecipientAt, by = U(d.RecipientBy), signatureId = d.SignatureId },
            codePending = d.RecipientAt is null && d.CodeHash != null && d.CodeExpiresAt > DateTimeOffset.UtcNow, d.CodeExpiresAt,
        }).ToList();

        return Ok(new
        {
            view, nextActor = await work.NextForTripAsync(t),
            order = order is null ? null : new { order.Id, order.No, order.CustomerRef, status = order.Status, statusLabel = OrderRules.StatusLabel(order.Status) },
            timeline = Timeline(t, U, D, report),
            gates = gates.Select(g => new
            {
                g.Gate.Key, label = WaitingRules.GateLabel(g.Gate.Key), g.Gate.Point, g.Gate.Seq, arrived = g.Gate.Arrived, arrivedSource = g.Gate.ArrivedSource, start = g.Gate.Start, startSource = g.Gate.StartSource,
                departed = g.Gate.Departed, departedSource = g.Gate.DepartedSource, minutes = g.Minutes, onSiteMinutes = g.Gate.OnSiteMinutes, free = g.Free, g.Billable,
                amount = money ? g.Amount : null, carrierAmount = money ? g.CarrierAmount : null, chargeId = g.Charge?.Id, chargeStatus = g.Charge?.Status,
            }),
            contract = contract is null ? null : new { contract.Id, contract.No, contract.Title, contract.WaitFreeMinutes, waitRatePerHour = money ? contract.WaitRatePerHour : null,
                waitCarrierRatePerHour = money ? contract.WaitCarrierRatePerHour : null, hasWaitingTariff = contract.WaitRatePerHour != null },
            stops, photos,
            fillReport = report is null ? null : new { report.Id, report.No, status = report.Status },
            charges = charges.Select(c => new { c.Id, c.Kind, kindLabel = CompanySettings.ChargeLabel(c.Kind), amount = money ? c.Amount : (decimal?)null, carrierAmount = money ? c.CarrierAmount : null,
                c.Note, status = c.Status, c.Source, c.Gate, c.Minutes, c.FreeMinutes, c.CreatedAt, c.DecidedAt, c.DecisionNote }),
            costs = costs.Select(c => new { c.Id, kind = c.Kind, kindLabel = LogisticsLabels.Cost(c.Kind), c.At, c.Liters, c.Amount, c.Vendor, c.Note }),
            profit = pr is null ? null : new { revenue = pr.Revenue, fuel = pr.Fuel, allowance = pr.Allowance, carrierCost = pr.CarrierCost, toll = pr.Toll, waiting = pr.Waiting, other = pr.Other,
                costs = pr.Costs, profit = pr.Profit, margin = pr.Margin, estimated = pr.Estimated },
            invoice = money && invLine != null ? new { invLine.Id, invLine.No, invLine.Status, invLine.Amount } : null,
            allowance = money && allowance != null ? new { allowance.Id, allowance.Amount, allowance.Status, allowance.Paid } : null,
            carrierBills = money ? bills.Select(b => new { b.Id, b.No, b.Status, b.PartyName, b.StageId, b.Amount }) : null,
            carrier = t.CarrierId is { } cid ? new { id = cid, name = carriers.GetValueOrDefault(cid), cost = money ? t.CarrierCost : null, source = money ? t.CarrierCostSource : null } : null,
            tank, receipt, directQty = DirectFuel.Direct(t),
            stages = stageViews, handovers,
            audit = audits.Select(x => new { x.At, x.Action, x.Detail, by = U(x.UserId), x.OldValue, x.NewValue }),
            can = new { ops = a.Can(Section.Ops, PermissionLevel.Edit), approve = a.Can(Section.Approve, PermissionLevel.Edit), costs = money, driver = a.DriverId == t.DriverId && a.Can(Section.Driver, PermissionLevel.Edit),
                sales = a.Can(Section.Sales), fillReports = a.Can(Section.FillReports) },
        });
    }

    private static string? StageName(Trip t, Guid? stageId) => t.Stages.FirstOrDefault(s => s.Id == stageId) is { } s ? $"المرحلة {s.Seq} · {s.CarrierName}" : null;

    private static string TripPhotoLabel(string kind) => kind switch
    {
        "load-doc" => "صورة سند التحميل", "meter-start" => "عداد بداية التعبئة", "meter-end" => "عداد نهاية التعبئة", "seals" => "الأختام",
        "unload-meter-before" => "العداد قبل التفريغ", "unload-meter-after" => "العداد بعد التفريغ", "receipt" => "صورة سند الاستلام", "signature" => "توقيع المستلم",
        "handover" => "صورة التسليم", "baseline" => "القراءة التأسيسية", "equipment-meter" => "عداد المعدة (تزويد مباشر)", _ => "مرفق",
    };

    private static List<object> Timeline(Trip t, Func<Guid?, string?> user, Func<Guid?, string?> driver, FillReport? report)
    {
        var ev = new List<(DateTimeOffset? At, int Order, object Item)>();
        void Add(string key, string label, DateTimeOffset? at, int order, string? detail = null, TimeSource? source = null, string? by = null, string? tone = null) =>
            ev.Add((at, order, new { key, label, at, done = at != null, detail, source, sourceLabel = source is null ? null : WaitingRules.SourceLabel(source), by, tone }));
        Add("created", "إنشاء طلب النقل", t.CreatedAt, 0, $"{t.QtyRequested:#,0} لتر {t.Product}", by: user(t.CreatedBy));
        if (t.StationArrivedAt != null) Add("stationArrival", "الوصول لموقع التحميل", t.StationArrivedAt, 1, t.Snapshot?.StationName, t.StationArrivedSource);
        if (t.LoadStartAt != null) Add("loadStart", "بدء التحميل", t.LoadStartAt, 2, null, t.LoadStartSource);
        Add("loaded", "التحميل", t.Loading?.At, 3, t.Loading is { } l ? $"{l.Qty:#,0} لتر · سند {l.DocNo}" : null, t.Loading is null ? null : TimeSource.App, user(t.Loading?.ByUserId));
        Add("departure", "بدء الرحلة", t.DepartedAt, 4, null, t.DepartedAt is null ? null : t.DepartedSource ?? TimeSource.App);
        if (t.Deliveries.Count == 0)
        {
            Add("arrival", "الوصول لموقع العميل", null, 5);
            Add("delivered", "التفريغ والتسليم", null, 7);
        }
        foreach (var d in t.Deliveries.OrderBy(x => x.Seq))
        {
            var n = t.Deliveries.Count > 1 ? $" (المحطة {d.Seq})" : "";
            Add($"arrival:{d.Seq}", "الوصول لموقع العميل" + n, d.ArrivedAt, 5, d.ArrivalLocation, d.ArrivedSource ?? TimeSource.App, tone: d.SiteMismatch ? "warn" : null);
            Add($"unload:{d.Seq}", "بدء التفريغ" + n, d.UnloadStartAt, 6, d.SealsBroken ? "أختام مختلفة: " + d.SealNotes : null, d.UnloadStartAt is null ? null : d.UnloadStartSource ?? TimeSource.App, tone: d.SealsBroken ? "crit" : null);
            Add($"delivered:{d.Seq}", "التسليم" + n, d.SubmittedAt, 7, d.SubmittedAt is null ? null : $"سند {d.ReceiptNo} · {d.Received:#,0} لتر" + (d.Equipment is null ? "" : $" · تزويد مباشر للمعدة «{d.Equipment}»"));
            if (d.RecipientAt != null) Add($"recipient:{d.Seq}", "تأكيد المستلم" + n, d.RecipientAt, 8, $"{d.RecipientName} · {(d.RecipientMethod == ConfirmMethod.Code ? "رمز لمرة واحدة" : "توقيع")}", by: user(d.RecipientBy), tone: "ok");
            if (d.DepartedAt != null) Add($"siteDeparture:{d.Seq}", "المغادرة من موقع العميل" + n, d.DepartedAt, 9, null, d.DepartedSource ?? TimeSource.App);
        }
        foreach (var h in t.Handovers)
        {
            var label = h.Kind == HandoverKind.Stage ? $"تسليم بين المراحل: {StageName(t, h.FromStageId)} ← {StageName(t, h.ToStageId)}" : $"نقل الرحلة: {driver(h.FromDriverId)} ← {driver(h.ToDriverId)}";
            var ack = h.Ack switch { AckState.Confirmed => "أكّد المستلم", AckState.Disputed => "اعترض المستلم: " + h.AckNote, _ => "بانتظار تأكيد المستلم" };
            Add($"handover:{h.Id}", label, h.At, 4, ((h.Qty ?? h.Remaining) is { } q ? $"{q:#,0} لتر · " : "") + (h.Holder is null ? "" : $"في عهدة {h.Holder} · ") + ack, by: user(h.ByUserId),
                tone: h.Ack == AckState.Disputed ? "crit" : h.Ack == AckState.Pending ? "warn" : null);
        }
        if (report is { SubmittedAt: { } rs }) Add("report", $"إرسال تقرير التعبئة {report.No}", rs, 10);
        if (t.Status == TripStatus.Cancelled) Add("cancelled", "إلغاء الرحلة", t.ClosedAt, 11, tone: "crit");
        else Add("approved", "اعتماد العملية", t.ApprovedAt, 11, t.Resolution is { } r ? "قرار المراجعة: " + r : t.ApprovalNote, by: user(t.ApprovedBy), tone: t.ApprovedAt is null ? null : "ok");
        // done events by time; what is still to come in its natural order after them
        return ev.Where(x => x.At != null).OrderBy(x => x.At).ThenBy(x => x.Order).Concat(ev.Where(x => x.At == null).OrderBy(x => x.Order)).Select(x => x.Item).ToList();
    }

    // ───────────── gate times and waiting ─────────────

    /// <summary>«وصلت لموقع التحميل» by the driver (source: app) or the office on his behalf (source: manual).</summary>
    [HttpPost("{id:guid}/station-arrival")]
    public async Task<IActionResult> StationArrival(Guid id, GateTimeInput i) { await svc.StationArrivalAsync(await actor.GetAsync(), id, i.At); return Ok(new { ok = true }); }

    /// <summary>«غادرت موقع العميل» for the current stop.</summary>
    [HttpPost("{id:guid}/site-departure")]
    public async Task<IActionResult> SiteDeparture(Guid id, GateTimeInput i) { await svc.SiteDepartureAsync(await actor.GetAsync(), id, i.At); return Ok(new { ok = true }); }

    /// <summary>Record or correct a gate time (Ops: Edit) with its source (manual or GPS) and a reason.</summary>
    [HttpPut("{id:guid}/times")]
    public async Task<IActionResult> Times(Guid id, TimeEditInput i)
    {
        var (_, gates) = await svc.SetTimeAsync(await actor.GetAsync(), id, i.Point, i.Seq, i.At, i.Source, i.Reason);
        return Ok(new { gates = gates.Select(g => new { g.Gate.Key, g.Minutes, g.Billable, chargeId = g.Charge?.Id }) });
    }

    /// <summary>Recompute the automatic waiting charges of the trip from its times and the contract tariff (Ops: Edit).</summary>
    [HttpPost("{id:guid}/waiting/propose")]
    public async Task<IActionResult> ProposeWaiting(Guid id)
    {
        var a = await actor.GetAsync();
        var gates = await svc.ProposeWaitingAsync(a, id);
        var money = a.Can(Section.Costs);
        return Ok(gates.Select(g => new { g.Gate.Key, label = WaitingRules.GateLabel(g.Gate.Key), g.Minutes, g.Free, g.Billable, amount = money ? g.Amount : null, chargeId = g.Charge?.Id, chargeStatus = g.Charge?.Status }));
    }

    // ───────────── recipient confirmation ─────────────

    /// <summary>
    /// «رمز التسليم»: a 6-digit one-time code for the current stop, valid 12 hours (stored hashed). It is delivered to the site, never to the
    /// driver: the site's contractor accounts see it in their portal and get a notification (SMS to the recipient's phone needs a provider).
    /// </summary>
    [HttpPost("{id:guid}/recipient/code")]
    public async Task<IActionResult> RecipientCode(Guid id)
    {
        var a = await actor.GetAsync();
        var t = await svc.GetTripAsync(id); TripService.RequireDriverOf(a, t);
        var d = CurrentStop(t);
        var code = DeliveryCode.New();
        (d.CodeHash, d.CodeExpiresAt, d.CodeAttempts) = (DeliveryCode.Hash(d.Id, code), DateTimeOffset.UtcNow.Add(DeliveryCode.Valid), 0);
        var contractors = (await db.Users.Where(u => u.Role == Role.Contractor && u.IsActive).ToListAsync()).Where(u => u.SiteIds.Contains(t.CustomerId)).ToList();
        foreach (var u in contractors)
            db.Notifications.Add(new Notification { UserId = u.Id, At = DateTimeOffset.UtcNow, Ref = $"delivery-code:{t.Id}:{d.Seq}", Text = DeliveryCodeText.Format(t.No, d.Site, code) });
        audit.Write(a, "trip", t.Id, "إرسال رمز تأكيد الاستلام", $"{d.Site} (المحطة {d.Seq}) · إلى {contractors.Count} حساب للموقع");
        await db.SaveChangesAsync();
        return Ok(new { d.Seq, expiresAt = d.CodeExpiresAt, sentTo = contractors.Count });
    }

    /// <summary>«تأكيد المستلم»: the recipient's name and phone, with a signature image (PNG/JPEG data URL) or the one-time code. Once per stop.</summary>
    [HttpPost("{id:guid}/recipient")]
    public async Task<IActionResult> Recipient(Guid id, RecipientInput i)
    {
        var a = await actor.GetAsync();
        var t = await svc.GetTripAsync(id); TripService.RequireDriverOf(a, t);
        var d = CurrentStop(t);
        if (i.Method == ConfirmMethod.Code)
        {
            if (string.IsNullOrWhiteSpace(i.Code)) throw new DomainException("أدخل رمز التسليم.");
            if (d.CodeHash is null || d.CodeExpiresAt is not { } exp || exp < DateTimeOffset.UtcNow) throw new DomainException("لا يوجد رمز ساري لهذه المحطة؛ أرسل رمزًا جديدًا.");
            if (d.CodeAttempts >= DeliveryCode.MaxAttempts) throw new DomainException("تجاوزت المحاولات المسموحة؛ أرسل رمزًا جديدًا.");
            if (!DeliveryCode.Matches(d.Id, d.CodeHash, i.Code))
            {
                d.CodeAttempts++;
                audit.Write(a, "trip", t.Id, "رمز تسليم غير صحيح", $"المحاولة {d.CodeAttempts} من {DeliveryCode.MaxAttempts}");
                await db.SaveChangesAsync();
                throw new DomainException("رمز التسليم غير صحيح.");
            }
            (d.CodeHash, d.CodeExpiresAt) = (null, null);
        }
        else
        {
            var bytes = DecodeImage(i.Signature) ?? throw new DomainException("أرفق توقيع المستلم.");
            if (FileSignatures.Detect(bytes) is not ("image/png" or "image/jpeg", var ext) || bytes.Length > 512 * 1024) throw new DomainException("التوقيع يجب أن يكون صورة PNG أو JPEG لا تتجاوز 512 كيلوبايت.");
            var (path, sha) = await store.SaveAsync(bytes, ext, HttpContext.RequestAborted);
            var att = new Attachment { OwnerType = "trip", OwnerId = t.Id, Kind = "signature", FileName = $"signature-{t.No}-{d.Seq}{ext}", ContentType = ext == ".png" ? "image/png" : "image/jpeg",
                Size = bytes.Length, Sha256 = sha, StoragePath = path, CapturedAt = DateTimeOffset.UtcNow, UploadedAt = DateTimeOffset.UtcNow, ByUserId = a.UserId };
            db.Attachments.Add(att);
            d.SignatureId = att.Id;
        }
        (d.RecipientName, d.RecipientPhone, d.RecipientMethod, d.RecipientAt, d.RecipientBy) = (i.Name.Trim(), string.IsNullOrWhiteSpace(i.Phone) ? null : i.Phone.Trim(), i.Method, DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "trip", t.Id, "تأكيد المستلم", $"{d.RecipientName} · {(i.Method == ConfirmMethod.Code ? "رمز لمرة واحدة" : "توقيع")} · {d.Site} (المحطة {d.Seq})");
        await db.SaveChangesAsync();
        return Ok(new { d.Seq, d.RecipientName, d.RecipientMethod, d.RecipientAt, d.SignatureId });
    }

    private static TripDelivery CurrentStop(Trip t)
    {
        if (t.Status is TripStatus.Approved or TripStatus.Cancelled) throw new DomainException($"الرحلة {t.No} «{TripWorkflow.Label(t.Status)}».");
        var d = t.Deliveries.OrderBy(x => x.Seq).LastOrDefault() ?? throw new DomainException("سجّل الوصول لموقع العميل أولًا.");
        if (d.RecipientAt != null) throw new DomainException($"أُكّد استلام المحطة {d.Seq} من قبل ({d.RecipientName}).");
        return d;
    }

    private static byte[]? DecodeImage(string? dataUrl)
    {
        if (string.IsNullOrWhiteSpace(dataUrl)) return null;
        var b64 = dataUrl.Contains(',') ? dataUrl[(dataUrl.IndexOf(',') + 1)..] : dataUrl;
        try { return Convert.FromBase64String(b64.Trim()); } catch (FormatException) { throw new DomainException("صورة التوقيع غير صالحة."); }
    }

    // ───────────── direct fueling of equipment ─────────────

    /// <summary>
    /// «تزويد مباشر لمعدة»: a stop fuels equipment from the tanker (name / number, hour or km meter, operator) instead of a site tank; empty equipment
    /// sets it back to the tank. Not after approval (the tank receipt is posted then).
    /// </summary>
    [HttpPut("{id:guid}/stops/{seq}/equipment")]
    public async Task<IActionResult> Equipment(Guid id, int seq, StopEquipmentInput i)
    {
        var a = await actor.GetAsync();
        var t = await svc.GetTripAsync(id); TripService.RequireDriverOf(a, t);
        if (t.Status is TripStatus.Approved or TripStatus.Cancelled) throw new DomainException($"الرحلة {t.No} «{TripWorkflow.Label(t.Status)}»: وجهة التسليم لا تتغير.");
        var d = t.Deliveries.FirstOrDefault(x => x.Seq == seq) ?? throw new NotFoundException("محطة التفريغ");
        var eq = string.IsNullOrWhiteSpace(i.Equipment) ? null : await EquipmentMeterRules.ResolveAsync(db, i.Equipment);
        if (eq is null && i.EquipmentMeter != null) throw new DomainException("اكتب المعدة التي قُرئ عدادها.");
        if (eq != null) await EquipmentMeterRules.CheckMeterAsync(db, eq, i.EquipmentMeter, d.SubmittedAt ?? DateTimeOffset.UtcNow, d.Id);
        var before = d.Equipment ?? "خزان الموقع";
        (d.Equipment, d.EquipmentMeter, d.Operator) = (eq, eq is null ? null : i.EquipmentMeter, eq is null || string.IsNullOrWhiteSpace(i.Operator) ? null : i.Operator.Trim());
        audit.Write(a, "trip", t.Id, eq is null ? "التسليم لخزان الموقع" : "تزويد مباشر لمعدة", eq is null ? $"المحطة {seq}" : $"المحطة {seq} · «{eq}»" + (d.EquipmentMeter is { } m ? $" · العداد {m:#,0.##}" : "") + (d.Operator is null ? "" : $" · المشغّل {d.Operator}"),
            before, d.Equipment ?? "خزان الموقع");
        await db.SaveChangesAsync();
        return Ok(new { d.Seq, d.Equipment, d.EquipmentMeter, d.Operator });
    }

    // ───────────── stages and hand-overs ─────────────

    [HttpPost("{id:guid}/stages"), Module(Modules.Logistics)]
    public async Task<IActionResult> AddStage(Guid id, TripStageInput i) => Ok(await stages.AddAsync(await actor.GetAsync(), id, i));

    [HttpPut("{id:guid}/stages/{sid:guid}"), Module(Modules.Logistics)]
    public async Task<IActionResult> UpdateStage(Guid id, Guid sid, TripStageInput i) => Ok(await stages.UpdateAsync(await actor.GetAsync(), id, sid, i));

    [HttpDelete("{id:guid}/stages/{sid:guid}"), Module(Modules.Logistics)]
    public async Task<IActionResult> DeleteStage(Guid id, Guid sid) { await stages.DeleteAsync(await actor.GetAsync(), id, sid); return NoContent(); }

    /// <summary>The load passes from the previous stage to this one: who holds it, when, quantity, note (photos: attachments of owner «handover»).
    /// Operations, or the trip's current driver (the one handing the load over, from the driver app).</summary>
    [HttpPost("{id:guid}/stages/{sid:guid}/handover"), Module(Modules.Logistics)]
    public async Task<IActionResult> StageHandover(Guid id, Guid sid, StageHandoverInput i) => Ok(await stages.HandoverAsync(await actor.GetAsync(), id, sid, i));

    /// <summary>The receiving driver confirms (or disputes) a hand-over; operations may record it on the receiver's behalf.</summary>
    [HttpPost("{id:guid}/handovers/{hid:guid}/ack")]
    public async Task<IActionResult> AckHandover(Guid id, Guid hid, HandoverAckInput i)
    {
        var a = await actor.GetAsync();
        if (!a.Can(Section.Ops, PermissionLevel.Edit) && !a.Can(Section.Driver, PermissionLevel.Edit)) throw new ForbiddenException();
        var h = await db.TripHandovers.FirstOrDefaultAsync(x => x.Id == hid && x.TripId == id) ?? throw new NotFoundException("التسليم");
        var mine = a.DriverId != null && a.DriverId == h.ToDriverId;
        if (!mine && !a.Can(Section.Ops, PermissionLevel.Edit)) throw new ForbiddenException();
        await stages.AckAsync(a, h, i.Confirmed, i.ReceivedQty, i.Note, mine ? null : "التشغيل نيابة عن المستلم");
        await db.SaveChangesAsync();
        return Ok(new { h.Id, ack = h.Ack, h.AckAt, h.ReceivedQty });
    }
}

/// <summary>
/// «الرحلة متعددة المراحل»: legs carried by different carriers (or our fleet) with a documented hand-over between consecutive stages.
/// The first stage is taken over from the trip itself (its truck, driver, carrier and agreed price) when the second is added. Once a trip has
/// stages its cost is the sum of the stages, each carrier bills only its own stage and sees only it in its portal.
/// </summary>
public class TripStageService(FuelUpDb db, AuditWriter audit)
{
    private static object View(TripStage s) => new
    {
        s.Id, s.TripId, s.Seq, s.CarrierId, s.CarrierName, s.VehicleId, s.Plate, s.DriverId, s.DriverName, s.From, s.To, s.Cost, s.CostSource, status = s.Status, s.StartedAt, s.EndedAt, s.Note,
    };

    /// <param name="driverOfTrip">The hand-over may also be recorded by the trip's current driver (he holds the load at the stage point), from the driver app.</param>
    private async Task<Trip> TripAsync(Actor a, Guid id, bool driverOfTrip = false)
    {
        if (!driverOfTrip) a.Require(Section.Ops, PermissionLevel.Edit);
        else if (!a.Can(Section.Ops, PermissionLevel.Edit)) a.Require(Section.Driver, PermissionLevel.Edit);
        var t = await db.Trips.Include(x => x.Loading).Include(x => x.Stages).Include(x => x.Handovers).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الرحلة");
        if (driverOfTrip && !a.Can(Section.Ops, PermissionLevel.Edit)) TripService.RequireDriverOf(a, t);
        if (t.Status is TripStatus.Approved or TripStatus.Cancelled) throw new DomainException($"الرحلة {t.No} «{TripWorkflow.Label(t.Status)}»: مراحلها لا تتغير.");
        return t;
    }

    private async Task<(Guid? CarrierId, string CarrierName, Vehicle? V, Driver? D)> PartiesAsync(TripStageInput i)
    {
        var v = i.VehicleId is { } vid ? await db.Vehicles.FirstOrDefaultAsync(x => x.Id == vid) ?? throw new NotFoundException("المركبة") : null;
        var d = i.DriverId is { } did ? await db.Drivers.FirstOrDefaultAsync(x => x.Id == did) ?? throw new NotFoundException("السائق") : null;
        var carrierId = i.CarrierId ?? v?.CarrierId ?? d?.CarrierId;
        var c = carrierId is { } cid ? await db.Carriers.FirstOrDefaultAsync(x => x.Id == cid) ?? throw new NotFoundException("الناقل") : null;
        if (v != null && v.CarrierId != carrierId) throw new DomainException($"الشاحنة {v.Plate} ليست من {(c is null ? "أسطول الشركة" : "شاحنات " + c.Name)}.");
        if (d != null && d.CarrierId != carrierId) throw new DomainException($"السائق {d.Name} ليس من {(c is null ? "سائقي الشركة" : "سائقي " + c.Name)}.");
        if (c is { IsActive: false }) throw new DomainException($"الناقل {c.Name} موقوف.");
        return (carrierId, c?.Name ?? "أسطول الشركة", v, d);
    }

    private async Task<(decimal? Cost, string? Source)> PriceAsync(Trip t, TripStageInput i, Guid? carrierId, Vehicle? v)
    {
        if (i.Cost is { } c) return (InvoiceMath.Round(c), "manual");
        if (carrierId is not { } cid) return (null, null);
        var lines = await db.Tariffs.Where(x => x.Side == TariffSide.Buy && x.IsActive && (x.CarrierId == null || x.CarrierId == cid)).ToListAsync();
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(3));
        var hit = TariffMatch.Find(lines, new Lane(TariffSide.Buy, today, t.CustomerId, cid, null, t.Product, v?.Kind));
        return hit is null ? (null, null) : (TariffMatch.Price(hit.Basis, hit.Rate, OrderRules.Planned(t), 1, hit.MinCharge), "tariff");
    }

    public async Task<object> AddAsync(Actor a, Guid id, TripStageInput i)
    {
        var t = await TripAsync(a, id);
        if (await db.CarrierBillLines.AnyAsync(l => l.TripId == id && l.StageId == null))
            throw new DomainException($"الرحلة {t.No} مفوترة كاملة على فاتورة ناقل؛ لا تُقسَّم إلى مراحل.");
        var (carrierId, carrierName, v, d) = await PartiesAsync(i);
        if (t.Stages.Count == 0)
        {
            // the trip as it runs now becomes stage 1 (its carrier and agreed price move to the stage)
            var tv = t.VehicleId is { } vid ? await db.Vehicles.FirstOrDefaultAsync(x => x.Id == vid) : null;
            var td = await db.Drivers.FirstOrDefaultAsync(x => x.Id == t.DriverId);
            var first = new TripStage
            {
                TripId = t.Id, Seq = 1, CarrierId = t.CarrierId, CarrierName = t.CarrierId is { } tc ? await db.Carriers.Where(x => x.Id == tc).Select(x => x.Name).FirstAsync() : "أسطول الشركة",
                VehicleId = tv?.Id, Plate = tv?.Plate, DriverId = td?.Id, DriverName = td?.Name, From = t.Snapshot?.StationName ?? "موقع التحميل", To = i.From.Trim(),
                Cost = t.CarrierCost, CostSource = t.CarrierCost is null ? null : "trip", Status = t.Loading is null ? StageStatus.Planned : StageStatus.Active, StartedAt = t.Loading?.At, CreatedBy = a.UserId,
            };
            db.TripStages.Add(first); t.Stages.Add(first);
            audit.Write(a, "trip", t.Id, "تقسيم الرحلة إلى مراحل", $"المرحلة 1: {first.CarrierName} · {first.From} ← {first.To}");
        }
        var (cost, source) = await PriceAsync(t, i, carrierId, v);
        var s = new TripStage
        {
            TripId = t.Id, Seq = t.Stages.Max(x => x.Seq) + 1, CarrierId = carrierId, CarrierName = carrierName, VehicleId = v?.Id, Plate = v?.Plate, DriverId = d?.Id, DriverName = d?.Name,
            From = i.From.Trim(), To = i.To.Trim(), Cost = cost, CostSource = source, Note = i.Note?.Trim(), CreatedBy = a.UserId,
        };
        db.TripStages.Add(s);
        audit.Write(a, "trip", t.Id, "إضافة مرحلة", $"المرحلة {s.Seq}: {s.CarrierName} · {s.From} ← {s.To}" + (s.Cost is { } c ? $" · {c:#,0.00}" : ""));
        if (t.OrderId is { } oid) audit.Write(a, "order", oid, "إضافة مرحلة للرحلة", $"{t.No} · المرحلة {s.Seq}: {s.CarrierName}");
        await db.SaveChangesAsync();
        return View(s);
    }

    public async Task<object> UpdateAsync(Actor a, Guid id, Guid sid, TripStageInput i)
    {
        var t = await TripAsync(a, id);
        var s = t.Stages.FirstOrDefault(x => x.Id == sid) ?? throw new NotFoundException("المرحلة");
        if (await db.CarrierBillLines.AnyAsync(l => l.StageId == sid)) throw new DomainException($"المرحلة {s.Seq} مفوترة؛ لا تُعدَّل.");
        var (carrierId, carrierName, v, d) = await PartiesAsync(i);
        if (carrierId != s.CarrierId && t.Handovers.Any(h => h.ToStageId == sid || h.FromStageId == sid)) throw new DomainException($"سُلّمت حمولة المرحلة {s.Seq}؛ لا يتغير ناقلها.");
        var before = $"{s.CarrierName} | {s.From} ← {s.To} | {s.Cost}";
        var (cost, source) = i.Cost is null && carrierId == s.CarrierId ? (s.Cost, s.CostSource) : await PriceAsync(t, i, carrierId, v);
        (s.CarrierId, s.CarrierName, s.VehicleId, s.Plate, s.DriverId, s.DriverName, s.From, s.To, s.Cost, s.CostSource, s.Note) =
            (carrierId, carrierName, v?.Id, v?.Plate, d?.Id, d?.Name, i.From.Trim(), i.To.Trim(), cost, source, i.Note?.Trim());
        audit.Write(a, "trip", t.Id, "تعديل مرحلة", $"المرحلة {s.Seq}", before, $"{s.CarrierName} | {s.From} ← {s.To} | {s.Cost}");
        await db.SaveChangesAsync();
        return View(s);
    }

    public async Task DeleteAsync(Actor a, Guid id, Guid sid)
    {
        var t = await TripAsync(a, id);
        var s = t.Stages.FirstOrDefault(x => x.Id == sid) ?? throw new NotFoundException("المرحلة");
        if (s.Seq != t.Stages.Max(x => x.Seq)) throw new DomainException("تُحذف آخر مرحلة فقط.");
        if (await db.CarrierBillLines.AnyAsync(l => l.StageId == sid)) throw new DomainException($"المرحلة {s.Seq} مفوترة؛ لا تُحذف.");
        if (t.Handovers.Any(h => h.ToStageId == sid || h.FromStageId == sid)) throw new DomainException($"سُلّمت حمولة المرحلة {s.Seq}؛ لا تُحذف.");
        db.TripStages.Remove(s);
        audit.Write(a, "trip", t.Id, "حذف مرحلة", $"المرحلة {s.Seq}: {s.CarrierName} · {s.From} ← {s.To}");
        // a single stage left is the trip itself again: its price goes back to the trip
        if (t.Stages.Count == 2 && t.Stages.First(x => x.Id != sid) is { Seq: 1 } first && !await db.CarrierBillLines.AnyAsync(l => l.StageId == first.Id))
        {
            db.TripStages.Remove(first);
            audit.Write(a, "trip", t.Id, "إلغاء تقسيم الرحلة إلى مراحل", "بقيت مرحلة واحدة: الرحلة نفسها");
        }
        await db.SaveChangesAsync();
    }

    public async Task<object> HandoverAsync(Actor a, Guid id, Guid sid, StageHandoverInput i)
    {
        var t = await TripAsync(a, id, driverOfTrip: true);
        var to = t.Stages.FirstOrDefault(x => x.Id == sid) ?? throw new NotFoundException("المرحلة");
        var from = t.Stages.Where(x => x.Seq < to.Seq).OrderByDescending(x => x.Seq).FirstOrDefault() ?? throw new DomainException("المرحلة الأولى تبدأ بالتحميل، لا بالتسليم.");
        if (t.Loading is null) throw new DomainException("لم تُحمَّل الرحلة بعد؛ التسليم بين المراحل بعد التحميل.");
        if (t.Handovers.Any(h => h.ToStageId == sid)) throw new DomainException($"سُلّمت الحمولة للمرحلة {to.Seq} من قبل.");
        if (t.Stages.Any(x => x.Seq < from.Seq) && !t.Handovers.Any(h => h.ToStageId == from.Id)) throw new DomainException($"سجّل تسليم المرحلة {from.Seq} أولًا.");
        var at = i.At is { } x && x <= DateTimeOffset.UtcNow.AddMinutes(5) ? x : DateTimeOffset.UtcNow;
        var h = new TripHandover
        {
            TripId = t.Id, Kind = HandoverKind.Stage, At = at, FromStageId = from.Id, ToStageId = to.Id, FromCarrierId = from.CarrierId, ToCarrierId = to.CarrierId,
            FromDriverId = from.DriverId, ToDriverId = to.DriverId, VehicleFrom = from.VehicleId, VehicleTo = to.VehicleId, Qty = i.Qty,
            Holder = string.IsNullOrWhiteSpace(i.Holder) ? to.CarrierName + (to.DriverName is null ? "" : $" — {to.DriverName}") : i.Holder.Trim(), Note = i.Note.Trim(), ByUserId = a.UserId,
        };
        db.TripHandovers.Add(h);
        (from.Status, from.EndedAt) = (StageStatus.Done, at);
        (to.Status, to.StartedAt) = (StageStatus.Active, at);
        // the receiving stage's truck and driver now run the trip (the driver's app continues with arrival and unloading)
        if (to.DriverId is { } nd && nd != t.DriverId) t.DriverId = nd;
        if (to.VehicleId is { } nv && nv != t.VehicleId) { t.VehicleId = nv; t.MeterId = await db.Vehicles.Where(v => v.Id == nv).Select(v => v.MeterId).FirstOrDefaultAsync(); }
        audit.Write(a, "trip", t.Id, "تسليم الحمولة بين المراحل", $"المرحلة {from.Seq} ({from.CarrierName}) ← المرحلة {to.Seq} ({to.CarrierName})" + (i.Qty is { } q ? $" · {q:#,0} لتر" : "") + $" · في عهدة {h.Holder} — {h.Note}");
        audit.Notify(to.DriverId, $"استلمت حمولة الرحلة {t.No} (المرحلة {to.Seq}). أكّد الاستلام.", t.No);
        await db.SaveChangesAsync();
        return new { h.Id, h.Kind, h.At, h.Holder, h.Qty, ack = h.Ack, fromStage = from.Seq, toStage = to.Seq };
    }

    /// <summary>Confirms or disputes a pending hand-over (receiving driver, receiving carrier from its portal, or operations on its behalf). Saved by the caller.</summary>
    public async Task AckAsync(Actor a, TripHandover h, bool confirmed, decimal? receivedQty, string? note, string? onBehalf)
    {
        if (h.Ack != AckState.Pending) throw new DomainException("تم الرد على هذا التسليم مسبقًا.");
        if (!confirmed && string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب سبب عدم المطابقة.");
        (h.Ack, h.AckAt, h.AckNote, h.AckBy, h.ReceivedQty) = (confirmed ? AckState.Confirmed : AckState.Disputed, DateTimeOffset.UtcNow, note?.Trim(), a.UserId, receivedQty);
        var t = await db.Trips.Where(x => x.Id == h.TripId).Select(x => new { x.Id, x.No }).FirstAsync();
        audit.Write(a, "trip", t.Id, confirmed ? "تأكيد استلام الحمولة" : "اعتراض على التسليم",
            string.Join(" · ", new[] { h.Kind == HandoverKind.Stage ? "بين المراحل" : "بين السائقين", receivedQty is { } r ? $"المستلم {r:#,0} لتر" : null, onBehalf, note?.Trim() }.Where(x => !string.IsNullOrEmpty(x))));
    }
}

/// <summary>The text of the notification that carries a delivery code to the site's accounts (the only place the code exists in clear).</summary>
public static class DeliveryCodeText
{
    public static string Format(string tripNo, string site, string code) => $"رمز تأكيد استلام الرحلة {tripNo} في {site}: {code} — أعطه للسائق بعد التحقق من الكمية فقط. صالح 12 ساعة.";
    public static string? Extract(string text) => System.Text.RegularExpressions.Regex.Match(text, @":\s(\d{6})\s—") is { Success: true } m ? m.Groups[1].Value : null;
}
