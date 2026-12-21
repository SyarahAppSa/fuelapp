using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record AgreementLineInput(Guid? ChargeTypeId, [StringLength(150)] string? Name, AgreementBasis Basis, [Range(typeof(decimal), "0", "100000000")] decimal Rate, bool Vatable = true);
public record AgreementInput(AgreementKind Kind, Guid CustomerId, [Required, StringLength(150, MinimumLength = 3)] string Title, DateOnly From, DateOnly? To,
    [Range(0, 365)] int PaymentDays, [MinLength(1), MaxLength(40)] List<AgreementLineInput> Lines, [StringLength(1000)] string? Note);
public record AgreementStatusInput(AgreementStatus Status);
public record ClearanceTxnInput(Guid CustomerId, [StringLength(150)] string? Importer, ClearanceDirection Direction, ClearanceMode Mode, TransportDocType DocType,
    [Required, StringLength(60, MinimumLength = 2)] string DocNo, Guid? PortId, Guid? OfficeId, Guid? AgentId, Guid? AgreementId, Guid? HsCodeId, DateOnly? ArrivalDate,
    [MaxLength(200)] List<CargoUnit>? Containers, [Range(0, 1000000)] int Packages, [Range(typeof(decimal), "0", "100000000")] decimal? WeightKg,
    [Range(typeof(decimal), "0", "10000000000")] decimal? GoodsValue, [StringLength(500)] string? Goods, [StringLength(40)] string? DeclarationNo, DateOnly? DeclarationDate, [StringLength(1000)] string? Note);
public record ClearanceStageInput(ClearanceStage Stage, [StringLength(500)] string? Note, DateTimeOffset? At);
public record ClearanceDocInput(ClearanceDocType Type, [StringLength(80)] string? Ref, bool Original, DateTimeOffset? ReceivedAt, [StringLength(500)] string? Note);
public record ClearanceLinksInput([MaxLength(50)] List<Guid>? TripIds, Guid? ShipmentId);
public record ClearanceInvoiceInput([MinLength(1), MaxLength(50)] List<Guid> TxnIds, [StringLength(500)] string? Note);
public record PaymentLineInput(Guid? ChargeTypeId, [StringLength(150)] string? Name, [Range(typeof(decimal), "0.01", "100000000")] decimal Amount);
public record PaymentRequestInput(Guid TxnId, [Required, StringLength(150, MinimumLength = 2)] string Payee, [MinLength(1), MaxLength(20)] List<PaymentLineInput> Lines, [StringLength(500)] string? Note);
public record PayReqDecideInput(bool Approve, [StringLength(500)] string? Note);
public record PayReqPayInput([Required, StringLength(80, MinimumLength = 2)] string Ref, DateTimeOffset? PaidAt);

/// <summary>
/// «التخليص الجمركي» (docs/TRADE.md): customer quotes and contracts for clearance, clearance transactions through their stages (documents received →
/// declaration filed → inspection → duties paid → released → delivered), documents received from the customer, the transaction's financials
/// (our services with VAT, disbursements recovered at cost, agent costs), payment requests for duties and fees paid on the customer's behalf
/// (approved, then paid), single or combined clearance invoices, links to the shipment and inland trucking trips, and the reports.
/// Customs: View reads, Edit records; approving a payment request, accepting an agreement and issuing an invoice need «الاعتماد: تعديل» too.
/// </summary>
[ApiController, Route("api/customs"), Module(Modules.Customs)]
public class CustomsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, TradeChargeService charges, TradeInvoiceService invoices, TradeEvents events, IFasahGateway fasah) : ControllerBase
{
    private async Task<Actor> Need(PermissionLevel l) { var a = await actor.GetAsync(); a.Require(Section.Customs, l); return a; }
    private static string? C(string? s, int max = 500) => TradeNames.Clean(s, max);

    // ── agreements (quotes and contracts) ───────────────────────────────────────────────────────────────────────

    private static object AgreementView(ClearanceAgreement x) => new
    {
        x.Id, x.No, x.Kind, kindLabel = x.Kind == AgreementKind.Quote ? "عرض سعر" : "عقد", x.CustomerId, x.CustomerName, x.Title, x.From, x.To, x.PaymentDays, x.Status,
        statusLabel = x.Status switch { AgreementStatus.Draft => "مسودة", AgreementStatus.Sent => "مرسل", AgreementStatus.Accepted => "مقبول", AgreementStatus.Rejected => "مرفوض", AgreementStatus.Active => "ساري", _ => "منتهٍ" },
        lines = x.Lines.Select(l => new { l.ChargeTypeId, l.Name, l.Basis, basisLabel = l.Basis switch { AgreementBasis.PerContainer => "للحاوية", AgreementBasis.PerPackage => "للطرد", _ => "للمعاملة" }, l.Rate, l.Vatable }),
        x.Note, x.CreatedAt, x.DecidedAt,
    };

    [HttpGet("agreements")]
    public async Task<IActionResult> Agreements([FromQuery] AgreementKind? kind, [FromQuery] Guid? customerId, [FromQuery] AgreementStatus? status)
    {
        await Need(PermissionLevel.View);
        var q = db.Set<ClearanceAgreement>().AsQueryable();
        if (kind is { } k) q = q.Where(x => x.Kind == k);
        if (customerId is { } c) q = q.Where(x => x.CustomerId == c);
        if (status is { } s) q = q.Where(x => x.Status == s);
        var rows = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        return Ok(rows.Select(AgreementView));
    }

    [HttpGet("agreements/{id:guid}")]
    public async Task<IActionResult> Agreement(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var x = await db.Set<ClearanceAgreement>().FirstOrDefaultAsync(z => z.Id == id) ?? throw new NotFoundException("الاتفاقية");
        var txns = await db.Set<ClearanceTxn>().Where(t => t.AgreementId == id).OrderByDescending(t => t.CreatedAt).Select(t => new { t.Id, t.No, t.DocNo, t.Stage }).ToListAsync();
        return Ok(new { agreement = AgreementView(x), txns, can = new { edit = a.Can(Section.Customs, PermissionLevel.Edit) && x.Status == AgreementStatus.Draft, approve = TradeAccess.CanApprove(a, Section.Customs) } });
    }

    [HttpPost("agreements")]
    public Task<IActionResult> AddAgreement(AgreementInput i) => SaveAgreement(null, i);

    [HttpPut("agreements/{id:guid}")]
    public Task<IActionResult> EditAgreement(Guid id, AgreementInput i) => SaveAgreement(id, i);

    private async Task<IActionResult> SaveAgreement(Guid? id, AgreementInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var cust = await db.Customers.FirstOrDefaultAsync(c => c.Id == i.CustomerId) ?? throw new NotFoundException("العميل");
        if (i.To is { } to && to < i.From) throw new DomainException("نهاية الفترة قبل بدايتها.");
        var lines = new List<AgreementLine>();
        foreach (var l in i.Lines)
        {
            var t = await TradeNames.EnsureAsync(db, l.ChargeTypeId, "customs.charge", "البند");
            lines.Add(new AgreementLine { ChargeTypeId = t?.Id, Name = C(l.Name, 150) ?? t?.Name ?? throw new DomainException("اكتب اسم البند."), Basis = l.Basis, Rate = l.Rate, Vatable = l.Vatable });
        }
        var x = id is { } v ? await db.Set<ClearanceAgreement>().FirstOrDefaultAsync(z => z.Id == v) ?? throw new NotFoundException("الاتفاقية")
            : new ClearanceAgreement { Kind = i.Kind, No = await DocNumbers.NextAsync(db, i.Kind == AgreementKind.Quote ? "CQ" : "CC"), CreatedBy = a.UserId };
        if (x.Status != AgreementStatus.Draft) throw new DomainException($"{(x.Kind == AgreementKind.Quote ? "العرض" : "العقد")} {x.No} ليس مسودة ولا يُعدّل.");
        x.CustomerId = cust.Id; x.CustomerName = cust.Name; x.Title = i.Title.Trim(); x.From = i.From; x.To = i.To; x.PaymentDays = i.PaymentDays; x.Lines = lines; x.Note = C(i.Note, 1000);
        if (id is null) db.Set<ClearanceAgreement>().Add(x);
        audit.Write(a, "clearanceagreement", x.Id, id is null ? "اتفاقية تخليص جديدة" : "تعديل اتفاقية تخليص", $"{x.No} · {cust.Name} · {lines.Count} بند");
        await db.SaveChangesAsync();
        return Ok(AgreementView(x));
    }

    /// <summary>Draft → Sent → Accepted / Rejected (quotes); a contract becomes Active (Customs: Edit + «الاعتماد: تعديل» to accept or activate); Expired ends it.</summary>
    [HttpPost("agreements/{id:guid}/status")]
    public async Task<IActionResult> SetAgreementStatus(Guid id, AgreementStatusInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var x = await db.Set<ClearanceAgreement>().FirstOrDefaultAsync(z => z.Id == id) ?? throw new NotFoundException("الاتفاقية");
        var ok = (x.Status, i.Status) switch
        {
            (AgreementStatus.Draft, AgreementStatus.Sent) => true,
            (AgreementStatus.Sent or AgreementStatus.Draft, AgreementStatus.Accepted or AgreementStatus.Rejected) => x.Kind == AgreementKind.Quote,
            (AgreementStatus.Draft or AgreementStatus.Sent, AgreementStatus.Active) => x.Kind == AgreementKind.Contract,
            (AgreementStatus.Active or AgreementStatus.Accepted, AgreementStatus.Expired) => true,
            _ => false,
        };
        if (!ok) throw new DomainException("لا يمكن الانتقال إلى هذه الحالة.");
        if (i.Status is AgreementStatus.Accepted or AgreementStatus.Active) TradeAccess.Approve(a, Section.Customs);
        var from = x.Status;
        x.Status = i.Status; if (i.Status is not AgreementStatus.Sent) { x.DecidedAt = DateTimeOffset.UtcNow; x.DecidedBy = a.UserId; }
        audit.Write(a, "clearanceagreement", x.Id, "حالة الاتفاقية", $"{x.No} · {from} → {x.Status}");
        await db.SaveChangesAsync();
        return Ok(AgreementView(x));
    }

    // ── transactions ────────────────────────────────────────────────────────────────────────────────────────────

    private async Task<List<object>> TxnViews(List<ClearanceTxn> rows, bool money)
    {
        var lk = await TradeNames.LookupsAsync(db, rows.SelectMany(t => new[] { t.PortId, t.OfficeId, t.AgentId, t.HsCodeId }));
        var ids = rows.Select(t => t.Id).ToList();
        var chs = money ? await db.Set<TradeCharge>().Where(c => c.OwnerType == "clearance" && ids.Contains(c.OwnerId)).ToListAsync() : [];
        var docs = await db.Set<ClearanceDoc>().Where(d => ids.Contains(d.TxnId)).GroupBy(d => d.TxnId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var shipIds = rows.Where(t => t.ShipmentId != null).Select(t => t.ShipmentId!.Value).ToList();
        var ships = await db.Set<Shipment>().Where(s => shipIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.No);
        var today = DateOnly.FromDateTime(Ksa.Of(DateTimeOffset.UtcNow));
        return rows.Select(t =>
        {
            var p = money ? TradeMath.Profit(chs.Where(c => c.OwnerId == t.Id)) : null;
            return (object)new
            {
                t.Id, t.No, t.CustomerId, t.CustomerName, t.Importer, t.Direction, directionLabel = t.Direction == ClearanceDirection.Import ? "استيراد" : "تصدير",
                t.Mode, modeLabel = t.Mode switch { ClearanceMode.Sea => "بحري", ClearanceMode.Air => "جوي", _ => "بري" }, t.DocType, t.DocNo,
                t.PortId, port = TradeNames.Of(lk, t.PortId), t.OfficeId, office = TradeNames.Of(lk, t.OfficeId), t.AgentId, agent = TradeNames.Of(lk, t.AgentId),
                t.HsCodeId, hsCode = TradeNames.Of(lk, t.HsCodeId), t.AgreementId, t.ShipmentId, shipmentNo = t.ShipmentId is { } si ? ships.GetValueOrDefault(si) : null,
                t.ArrivalDate, daysSinceArrival = t.ArrivalDate is { } ad && t.Stage is not (ClearanceStage.Delivered or ClearanceStage.Cancelled) ? today.DayNumber - ad.DayNumber : (int?)null,
                t.Containers, containerCount = t.Containers.Count, teu = ShippingRules.Teu(t.Containers), t.Packages, t.WeightKg, t.GoodsValue, t.Goods, t.DeclarationNo, t.DeclarationDate,
                t.Stage, stageLabel = ClearanceRules.Label(t.Stage), stageIndex = Array.IndexOf(ClearanceRules.Flow, t.Stage), t.StageAt, t.TripIds, t.Note, t.CreatedAt,
                docs = docs.GetValueOrDefault(t.Id), profit = p,
                invoiced = p is not null && p.Revenue > 0 && p.Uninvoiced == 0 && p.Unrecovered == 0,
            };
        }).ToList();
    }

    /// <summary>Transactions by stage, customer, arrival period, «لم تُفوتر» (open revenue or disbursements), search by number / B/L / declaration.</summary>
    [HttpGet("txns")]
    public async Task<IActionResult> Txns([FromQuery] ClearanceStage? stage, [FromQuery] Guid? customerId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to,
        [FromQuery] bool uninvoiced = false, [FromQuery] bool open = false, [FromQuery] string? q = null)
    {
        var a = await Need(PermissionLevel.View);
        var qq = db.Set<ClearanceTxn>().AsQueryable();
        if (stage is { } s) qq = qq.Where(t => t.Stage == s);
        if (open) qq = qq.Where(t => t.Stage != ClearanceStage.Delivered && t.Stage != ClearanceStage.Cancelled);
        if (customerId is { } c) qq = qq.Where(t => t.CustomerId == c);
        if (from is { } f) qq = qq.Where(t => t.ArrivalDate >= f);
        if (to is { } tt) qq = qq.Where(t => t.ArrivalDate <= tt);
        if (!string.IsNullOrWhiteSpace(q)) { var x = q.Trim(); qq = qq.Where(t => t.No.Contains(x) || t.DocNo.Contains(x) || (t.DeclarationNo ?? "").Contains(x) || t.CustomerName.Contains(x)); }
        if (uninvoiced)
        {
            var open2 = db.Set<TradeCharge>().Where(ch => ch.OwnerType == "clearance" && ch.Status == ChargeStatus.Open && ch.Side != ChargeSide.Cost).Select(ch => ch.OwnerId);
            qq = qq.Where(t => open2.Contains(t.Id) && t.Stage != ClearanceStage.Cancelled);
        }
        var rows = await qq.OrderByDescending(t => t.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var counts = await db.Set<ClearanceTxn>().GroupBy(t => t.Stage).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key.ToString(), x => x.n);
        return Ok(new { counts, rows = await TxnViews(rows, a.Can(Section.Customs)) });
    }

    [HttpGet("txns/{id:guid}")]
    public async Task<IActionResult> Txn(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعاملة");
        return Ok(await DetailAsync(a, t));
    }

    private async Task<object> DetailAsync(Actor a, ClearanceTxn t)
    {
        var view = (await TxnViews([t], true))[0];
        var chs = await db.Set<TradeCharge>().Where(c => c.OwnerType == "clearance" && c.OwnerId == t.Id).OrderBy(c => c.CreatedAt).ToListAsync();
        var invIds = chs.Where(c => c.InvoiceId != null).Select(c => c.InvoiceId!.Value).Distinct().ToList();
        var invs = await db.Set<TradeInvoice>().Where(i => invIds.Contains(i.Id) || i.SourceIds.Contains(t.Id)).ToListAsync();
        var invNos = invs.ToDictionary(i => i.Id, i => i.No);
        var docs = await db.Set<ClearanceDoc>().Where(d => d.TxnId == t.Id).OrderBy(d => d.ReceivedAt).ToListAsync();
        var evs = await db.Set<ClearanceEvent>().Where(e => e.TxnId == t.Id).OrderBy(e => e.At).ToListAsync();
        var prs = await db.Set<ClearancePaymentRequest>().Where(p => p.TxnId == t.Id).OrderBy(p => p.RequestedAt).ToListAsync();
        var users = await TradeNames.UsersAsync(db, evs.Select(e => (Guid?)e.ByUserId).Concat(docs.Select(d => (Guid?)d.ByUserId)));
        var trips = await db.Trips.Where(x => t.TripIds.Contains(x.Id)).Select(x => new { x.Id, x.No, x.Status, x.QtyRequested, x.CreatedAt }).ToListAsync();
        var agreement = t.AgreementId is { } ag ? await db.Set<ClearanceAgreement>().Where(x => x.Id == ag).Select(x => new { x.Id, x.No, x.Title }).FirstOrDefaultAsync() : null;
        var yard = await db.Set<YardItem>().Where(y => y.ClearanceTxnId == t.Id).Select(y => new { y.Id, y.No, y.Ref, y.Status }).ToListAsync();
        var final = t.Stage is ClearanceStage.Delivered or ClearanceStage.Cancelled;
        return new
        {
            txn = view, agreement, trips, yardItems = yard,
            charges = chs.Select(c => TradeChargeService.View(c, invNos)),
            documents = docs.Select(d => new { d.Id, d.Type, typeLabel = ClearanceRules.DocLabel(d.Type), d.Ref, d.Original, d.ReceivedAt, d.Note, by = TradeNames.Of(users, d.ByUserId) }),
            stages = ClearanceRules.Flow.Select(s => new { stage = s, label = ClearanceRules.Label(s), at = evs.LastOrDefault(e => e.Stage == s)?.At, done = Array.IndexOf(ClearanceRules.Flow, s) <= Array.IndexOf(ClearanceRules.Flow, t.Stage) && t.Stage != ClearanceStage.Cancelled }),
            events = evs.Select(e => new { e.Stage, label = ClearanceRules.Label(e.Stage), e.At, e.Note, by = TradeNames.Of(users, e.ByUserId) }),
            paymentRequests = prs.Select(PrView),
            invoices = invs.Select(i => new { i.Id, i.No, i.Status, statusLabel = TradeInvoiceService.StatusLabel(i.Status), i.Total, i.Paid }),
            files = await TradeController.FilesAsync(db, "clearance", [t.Id]),
            fasah = await fasah.StatusAsync(t),
            can = new
            {
                edit = a.Can(Section.Customs, PermissionLevel.Edit) && !final, charge = a.Can(Section.Customs, PermissionLevel.Edit) && t.Stage != ClearanceStage.Cancelled,
                invoice = a.Can(Section.Customs, PermissionLevel.Edit) && chs.Any(c => c.Status == ChargeStatus.Open && c.Side != ChargeSide.Cost), approve = TradeAccess.CanApprove(a, Section.Customs),
            },
        };
    }

    [HttpPost("txns")]
    public Task<IActionResult> AddTxn(ClearanceTxnInput i) => SaveTxn(null, i);

    [HttpPut("txns/{id:guid}")]
    public Task<IActionResult> EditTxn(Guid id, ClearanceTxnInput i) => SaveTxn(id, i);

    private async Task<IActionResult> SaveTxn(Guid? id, ClearanceTxnInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var cust = await db.Customers.FirstOrDefaultAsync(c => c.Id == i.CustomerId) ?? throw new NotFoundException("العميل");
        await TradeNames.EnsureAsync(db, i.PortId, "trade.port", "الميناء"); await TradeNames.EnsureAsync(db, i.OfficeId, "customs.office", "المكتب الجمركي");
        await TradeNames.EnsureAsync(db, i.AgentId, "trade.agent", "الوكيل"); await TradeNames.EnsureAsync(db, i.HsCodeId, "customs.hs", "رمز النظام المنسق");
        if (i.AgreementId is { } ag && !await db.Set<ClearanceAgreement>().AnyAsync(x => x.Id == ag && x.CustomerId == cust.Id)) throw new DomainException("الاتفاقية ليست لهذا العميل.");
        var docNo = i.DocNo.Trim().ToUpperInvariant();
        var t = id is { } v ? await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("المعاملة")
            : new ClearanceTxn { No = await DocNumbers.NextAsync(db, "CL"), CreatedBy = a.UserId };
        if (t.Stage is ClearanceStage.Delivered or ClearanceStage.Cancelled) throw new DomainException($"المعاملة {t.No} {ClearanceRules.Label(t.Stage)} ولا تُعدّل.");
        if (await db.Set<ClearanceTxn>().AnyAsync(x => x.Id != t.Id && x.DocNo == docNo && x.CustomerId == cust.Id && x.Stage != ClearanceStage.Cancelled))
            throw new DomainException($"البوليصة {docNo} مسجّلة في معاملة أخرى لهذا العميل.");
        var units = (i.Containers ?? []).Where(u => !string.IsNullOrWhiteSpace(u.No)).Select(u => new CargoUnit { No = u.No.Trim().ToUpperInvariant(), Size = u.Size is "20" or "40" or "45" or "LCL" ? u.Size : "20", Type = C(u.Type, 20), Seal = C(u.Seal, 30), WeightKg = u.WeightKg }).ToList();
        if (units.GroupBy(u => u.No).Any(g => g.Count() > 1)) throw new DomainException("رقم حاوية مكرر.");
        t.CustomerId = cust.Id; t.CustomerName = cust.Name; t.Importer = C(i.Importer, 150); t.Direction = i.Direction; t.Mode = i.Mode; t.DocType = i.DocType; t.DocNo = docNo;
        t.PortId = i.PortId; t.OfficeId = i.OfficeId; t.AgentId = i.AgentId; t.AgreementId = i.AgreementId; t.HsCodeId = i.HsCodeId; t.ArrivalDate = i.ArrivalDate;
        t.Containers = units; t.Packages = i.Packages; t.WeightKg = i.WeightKg; t.GoodsValue = i.GoodsValue; t.Goods = C(i.Goods); t.DeclarationNo = C(i.DeclarationNo, 40); t.DeclarationDate = i.DeclarationDate;
        t.Note = C(i.Note, 1000);
        if (id is null)
        {
            db.Set<ClearanceTxn>().Add(t);
            db.Set<ClearanceEvent>().Add(new ClearanceEvent { TxnId = t.Id, Stage = ClearanceStage.DocsReceived, At = DateTimeOffset.UtcNow, Note = "فتح المعاملة", ByUserId = a.UserId });
        }
        audit.Write(a, "clearance", t.Id, id is null ? "معاملة تخليص جديدة" : "تعديل المعاملة", $"{t.No} · {cust.Name} · {t.DocType} {t.DocNo} · {units.Count} حاوية");
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, t));
    }

    /// <summary>Moves the transaction forward through its stages (never back; final when delivered or cancelled), with the conditions of each stage.</summary>
    [HttpPost("txns/{id:guid}/stage")]
    public async Task<IActionResult> Stage(Guid id, ClearanceStageInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعاملة");
        if (ClearanceRules.CanMove(t.Stage, i.Stage) is { } why) throw new DomainException(why);
        if (ClearanceRules.Requires(i.Stage, t, await db.Set<ClearanceDoc>().AnyAsync(d => d.TxnId == id)) is { } need) throw new DomainException(need);
        if (i.Stage == ClearanceStage.Cancelled)
        {
            if (string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب الإلغاء.");
            if (await db.Set<TradeCharge>().AnyAsync(c => c.OwnerType == "clearance" && c.OwnerId == id && c.Status == ChargeStatus.Invoiced)) throw new DomainException("للمعاملة بنود مفوترة؛ ألغِ الفاتورة أولًا.");
        }
        var at = i.At is { } x && x <= DateTimeOffset.UtcNow.AddMinutes(5) ? x : DateTimeOffset.UtcNow;
        var from = t.Stage;
        t.Stage = i.Stage; t.StageAt = at;
        db.Set<ClearanceEvent>().Add(new ClearanceEvent { TxnId = t.Id, Stage = i.Stage, At = at, Note = C(i.Note), ByUserId = a.UserId });
        audit.Write(a, "clearance", t.Id, "مرحلة التخليص", $"{t.No} · {ClearanceRules.Label(from)} → {ClearanceRules.Label(t.Stage)}" + (i.Note is null ? "" : $" — {i.Note.Trim()}"));
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, t));
    }

    /// <summary>«استلام مستندات من العميل»: which document, original or copy, when.</summary>
    [HttpPost("txns/{id:guid}/documents")]
    public async Task<IActionResult> Document(Guid id, ClearanceDocInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعاملة");
        if (t.Stage == ClearanceStage.Cancelled) throw new DomainException("المعاملة ملغاة.");
        var d = new ClearanceDoc { TxnId = id, Type = i.Type, Ref = C(i.Ref, 80), Original = i.Original, ReceivedAt = i.ReceivedAt ?? DateTimeOffset.UtcNow, Note = C(i.Note), ByUserId = a.UserId };
        db.Set<ClearanceDoc>().Add(d);
        audit.Write(a, "clearance", t.Id, "استلام مستند", $"{t.No} · {ClearanceRules.DocLabel(d.Type)} {(d.Original ? "أصل" : "صورة")}" + (d.Ref is null ? "" : $" {d.Ref}"));
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, t));
    }

    [HttpPost("txns/{id:guid}/charges")]
    public async Task<IActionResult> AddCharge(Guid id, TradeChargeInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعاملة");
        if (t.Stage == ClearanceStage.Cancelled) throw new DomainException("المعاملة ملغاة.");
        await charges.AddAsync(a, Modules.Customs, "clearance", t.Id, t.No, t.CustomerId, i);
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, t));
    }

    /// <summary>Adds the service lines of the transaction's agreement (per transaction / container / package), once per agreement line.</summary>
    [HttpPost("txns/{id:guid}/charges/from-agreement")]
    public async Task<IActionResult> FromAgreement(Guid id)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعاملة");
        var ag = t.AgreementId is { } aid ? await db.Set<ClearanceAgreement>().FirstOrDefaultAsync(x => x.Id == aid) : null;
        if (ag is null) throw new DomainException("المعاملة غير مربوطة باتفاقية.");
        if (ag.Status is not (AgreementStatus.Accepted or AgreementStatus.Active)) throw new DomainException($"الاتفاقية {ag.No} غير معتمدة.");
        var existing = await db.Set<TradeCharge>().Where(c => c.OwnerType == "clearance" && c.OwnerId == id && c.Status != ChargeStatus.Void).Select(c => c.Name).ToListAsync();
        var added = 0;
        foreach (var l in ag.Lines.Where(l => !existing.Contains(l.Name)))
        {
            await charges.AddAsync(a, Modules.Customs, "clearance", t.Id, t.No, t.CustomerId, new TradeChargeInput(ChargeSide.Revenue, l.ChargeTypeId, l.Name, ClearanceRules.QtyFor(l.Basis, t), l.Rate, null, null, l.Vatable, null, ag.No));
            added++;
        }
        if (added == 0) throw new DomainException("بنود الاتفاقية مضافة من قبل.");
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, t));
    }

    [HttpPost("txns/{id:guid}/charges/{chargeId:guid}/void")]
    public async Task<IActionResult> VoidCharge(Guid id, Guid chargeId, VoidInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعاملة");
        var ch = await db.Set<TradeCharge>().FirstOrDefaultAsync(c => c.Id == chargeId && c.OwnerType == "clearance" && c.OwnerId == id) ?? throw new NotFoundException("البند");
        await charges.VoidAsync(a, ch, t.No, i.Reason);
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, t));
    }

    /// <summary>Links the shipment and the inland trucking trips (existing trips of the same customer) that moved the goods.</summary>
    [HttpPost("txns/{id:guid}/links")]
    public async Task<IActionResult> Links(Guid id, ClearanceLinksInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعاملة");
        var trips = (i.TripIds ?? []).Distinct().ToList();
        if (trips.Count > 0 && await db.Trips.CountAsync(x => trips.Contains(x.Id)) != trips.Count) throw new NotFoundException("الرحلة");
        if (i.ShipmentId is { } sid)
        {
            var s = await db.Set<Shipment>().FirstOrDefaultAsync(x => x.Id == sid) ?? throw new NotFoundException("الشحنة");
            if (s.CustomerId != t.CustomerId) throw new DomainException("الشحنة ليست لعميل المعاملة.");
            s.ClearanceTxnId = t.Id;
        }
        t.TripIds = trips; t.ShipmentId = i.ShipmentId;
        audit.Write(a, "clearance", t.Id, "ربط الشحنة والرحلات", $"{t.No} · {trips.Count} رحلة" + (i.ShipmentId is null ? "" : " · شحنة"));
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, t));
    }

    /// <summary>«فسح»: submits the declaration through the gateway (placeholder: no external call, answers «غير مربوط»).</summary>
    [HttpPost("txns/{id:guid}/fasah")]
    public async Task<IActionResult> Fasah(Guid id)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعاملة");
        var r = await fasah.SubmitDeclarationAsync(t);
        audit.Write(a, "clearance", t.Id, "فسح", $"{t.No} · {r.Status} — {r.Message}");
        await db.SaveChangesAsync();
        return Ok(r);
    }

    /// <summary>
    /// «فاتورة تخليص» for one transaction or several of the same customer («فاتورة مجمعة»): every open service line (with VAT) and disbursement
    /// (recovered at cost, no VAT) becomes a line of one draft; the lines are reserved, so nothing is invoiced twice.
    /// </summary>
    [HttpPost("invoices")]
    public async Task<IActionResult> Invoice(ClearanceInvoiceInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var ids = i.TxnIds.Distinct().ToList();
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) foreach (var tid in ids) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM clearance_txns WHERE id = {tid} FOR UPDATE");
        var txns = await db.Set<ClearanceTxn>().Where(x => ids.Contains(x.Id)).ToListAsync();
        if (txns.Count != ids.Count) throw new NotFoundException("المعاملة");
        if (txns.Select(x => x.CustomerId).Distinct().Count() > 1) throw new DomainException("الفاتورة المجمعة لمعاملات عميل واحد.");
        if (txns.FirstOrDefault(x => x.Stage == ClearanceStage.Cancelled) is { } cx) throw new DomainException($"المعاملة {cx.No} ملغاة.");
        var chs = await db.Set<TradeCharge>().Where(c => c.OwnerType == "clearance" && ids.Contains(c.OwnerId) && c.Status == ChargeStatus.Open && c.Side != ChargeSide.Cost).OrderBy(c => c.CreatedAt).ToListAsync();
        var nos = txns.ToDictionary(x => x.Id, x => x.No);
        var c = await CompanySettings.GetAsync(db);
        var lines = TradeChargeService.Lines(chs.Select(ch => (ch, nos[ch.OwnerId])), c.VatRate);
        var cust = await db.Customers.FirstAsync(x => x.Id == txns[0].CustomerId);
        var days = txns[0].AgreementId is { } ag ? await db.Set<ClearanceAgreement>().Where(x => x.Id == ag).Select(x => x.PaymentDays).FirstOrDefaultAsync() : 30;
        var inv = await invoices.DraftAsync(a, Modules.Customs, cust, lines, "clearance", ids, string.Join("، ", txns.Select(x => x.No)), days, note: C(i.Note));
        foreach (var ch in chs) { ch.InvoiceId = inv.Id; ch.Status = ChargeStatus.Invoiced; }
        foreach (var t in txns) audit.Write(a, "clearance", t.Id, "فاتورة تخليص", $"{t.No} · {inv.No}");
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(new { inv.Id, inv.No, inv.Total, inv.Net, inv.Vat, inv.PassThrough });
    }

    // ── payment requests ────────────────────────────────────────────────────────────────────────────────────────

    private static object PrView(ClearancePaymentRequest p) => new
    {
        p.Id, p.No, p.TxnId, p.CustomerId, p.Payee, p.Lines, p.Amount, p.Status,
        statusLabel = p.Status switch { PaymentRequestStatus.Requested => "بانتظار الاعتماد", PaymentRequestStatus.Approved => "معتمد للصرف", PaymentRequestStatus.Rejected => "مرفوض", _ => "مصروف" },
        p.Note, p.RequestedAt, p.DecidedAt, p.DecisionNote, p.PaidAt, p.PaidRef,
    };

    [HttpGet("payment-requests")]
    public async Task<IActionResult> PaymentRequests([FromQuery] PaymentRequestStatus? status, [FromQuery] Guid? txnId)
    {
        var a = await Need(PermissionLevel.View);
        var q = db.Set<ClearancePaymentRequest>().AsQueryable();
        if (status is { } s) q = q.Where(p => p.Status == s);
        if (txnId is { } t) q = q.Where(p => p.TxnId == t);
        var rows = await q.OrderByDescending(p => p.RequestedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var tids = rows.Select(r => r.TxnId).Distinct().ToList();
        var txns = await db.Set<ClearanceTxn>().Where(x => tids.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => new { x.No, x.CustomerName, x.DocNo });
        var users = await TradeNames.UsersAsync(db, rows.Select(r => (Guid?)r.RequestedBy).Concat(rows.Select(r => r.DecidedBy)));
        return Ok(new
        {
            can = new { approve = TradeAccess.CanApprove(a, Section.Customs), pay = a.Can(Section.Customs, PermissionLevel.Edit) },
            rows = rows.Select(p => new { request = PrView(p), txnNo = txns.GetValueOrDefault(p.TxnId)?.No, customer = txns.GetValueOrDefault(p.TxnId)?.CustomerName, docNo = txns.GetValueOrDefault(p.TxnId)?.DocNo,
                requestedBy = TradeNames.Of(users, p.RequestedBy), decidedBy = TradeNames.Of(users, p.DecidedBy) }),
        });
    }

    [HttpPost("payment-requests")]
    public async Task<IActionResult> AddPaymentRequest(PaymentRequestInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == i.TxnId) ?? throw new NotFoundException("المعاملة");
        if (t.Stage is ClearanceStage.Cancelled or ClearanceStage.Delivered) throw new DomainException($"المعاملة {t.No} {ClearanceRules.Label(t.Stage)}.");
        var lines = new List<PaymentLine>();
        foreach (var l in i.Lines)
        {
            var ty = await TradeNames.EnsureAsync(db, l.ChargeTypeId, "customs.charge", "البند");
            lines.Add(new PaymentLine { ChargeTypeId = ty?.Id, Name = C(l.Name, 150) ?? ty?.Name ?? throw new DomainException("اكتب اسم البند."), Amount = TradeMath.Round(l.Amount) });
        }
        var p = new ClearancePaymentRequest { No = await DocNumbers.NextAsync(db, "PR"), TxnId = t.Id, CustomerId = t.CustomerId, Payee = i.Payee.Trim(), Lines = lines, Amount = TradeMath.Round(lines.Sum(l => l.Amount)), Note = C(i.Note), RequestedBy = a.UserId };
        db.Set<ClearancePaymentRequest>().Add(p);
        audit.Write(a, "clearance", t.Id, "طلب صرف", $"{t.No} · {p.No} · {p.Payee} · {p.Amount:0.00}");
        await db.SaveChangesAsync();
        return Ok(PrView(p));
    }

    /// <summary>Approves or rejects a payment request (Customs: Edit + «الاعتماد: تعديل»; not by the person who requested it).</summary>
    [HttpPost("payment-requests/{id:guid}/decide")]
    public async Task<IActionResult> Decide(Guid id, PayReqDecideInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        TradeAccess.Approve(a, Section.Customs);
        var p = await db.Set<ClearancePaymentRequest>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب الصرف");
        if (p.Status != PaymentRequestStatus.Requested) throw new DomainException($"طلب الصرف {p.No} ليس بانتظار الاعتماد.");
        if (!i.Approve && string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب الرفض.");
        p.Status = i.Approve ? PaymentRequestStatus.Approved : PaymentRequestStatus.Rejected; p.DecidedAt = DateTimeOffset.UtcNow; p.DecidedBy = a.UserId; p.DecisionNote = C(i.Note);
        audit.Write(a, "clearance", p.TxnId, i.Approve ? "اعتماد طلب صرف" : "رفض طلب صرف", $"{p.No} · {p.Amount:0.00}" + (p.DecisionNote is null ? "" : $" — {p.DecisionNote}"));
        await db.SaveChangesAsync();
        return Ok(PrView(p));
    }

    /// <summary>
    /// Records the payment of an approved request (once; the row is locked): each line becomes a disbursement of the transaction (recovered in the
    /// clearance invoice at cost) and a «Disbursement» accounting event is raised (paid on the customer's behalf).
    /// </summary>
    [HttpPost("payment-requests/{id:guid}/pay")]
    public async Task<IActionResult> Pay(Guid id, PayReqPayInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM clearance_payment_requests WHERE id = {id} FOR UPDATE");
        var p = await db.Set<ClearancePaymentRequest>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب الصرف");
        if (p.Status == PaymentRequestStatus.Paid) throw new DomainException($"طلب الصرف {p.No} مصروف من قبل ({p.PaidRef}).");
        if (p.Status != PaymentRequestStatus.Approved) throw new DomainException($"طلب الصرف {p.No} غير معتمد.");
        var t = await db.Set<ClearanceTxn>().FirstAsync(x => x.Id == p.TxnId);
        var c = await CompanySettings.GetAsync(db);
        p.Status = PaymentRequestStatus.Paid; p.PaidAt = i.PaidAt is { } pa && pa <= DateTimeOffset.UtcNow.AddMinutes(5) ? pa : DateTimeOffset.UtcNow; p.PaidBy = a.UserId; p.PaidRef = i.Ref.Trim();
        var evLines = new List<TradeAccountingLine>();
        foreach (var l in p.Lines)
        {
            var ch = new TradeCharge
            {
                Module = Modules.Customs, OwnerType = "clearance", OwnerId = t.Id, ChargeTypeId = l.ChargeTypeId, Name = l.Name, Side = ChargeSide.Disbursement, Qty = 1, Rate = l.Amount,
                Currency = c.Currency, Amount = l.Amount, Ref = $"{p.No} / {p.PaidRef}", PaymentRequestId = p.Id, CreatedBy = a.UserId,
            };
            db.Set<TradeCharge>().Add(ch);
            evLines.Add(new TradeAccountingLine { ServiceType = "customs.disbursement", Description = $"{l.Name} — {t.No} ({p.Payee})", Net = l.Amount, PassThrough = true, RefType = "charge", RefId = ch.Id });
        }
        await events.RaiseAsync(a, new TradeAccountingEvent
        {
            Key = $"payreq:{p.Id}:paid", Module = Modules.Customs, Kind = "Disbursement", SourceType = "paymentrequest", SourceId = p.Id, SourceNo = p.No, Date = DateOnly.FromDateTime(Ksa.Of(p.PaidAt.Value)),
            CustomerId = t.CustomerId, Party = p.Payee, Currency = c.Currency, Lines = evLines,
        });
        audit.Write(a, "clearance", t.Id, "صرف طلب", $"{p.No} · {p.Amount:0.00} · {p.PaidRef}");
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(PrView(p));
    }

    // ── reports ─────────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// Clearance reports by name: profit (per transaction), profit-total (per customer and month), uninvoiced, outstanding (invoices not collected),
    /// status (transactions by stage and by arrival date), bl (B/L / AWB / manifest register). Period by arrival date (from / to).
    /// Customer statement and balances: /api/trade/statement and /api/trade/balances?module=customs.
    /// </summary>
    [HttpGet("reports")]
    public async Task<IActionResult> Reports([FromQuery, Required, RegularExpression("^(profit|profit-total|uninvoiced|outstanding|status|bl)$")] string name,
        [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? customerId)
    {
        await Need(PermissionLevel.View);
        var q = db.Set<ClearanceTxn>().Where(t => t.Stage != ClearanceStage.Cancelled || name == "status" || name == "bl");
        if (from is { } f) q = q.Where(t => (t.ArrivalDate ?? DateOnly.FromDateTime(t.CreatedAt.UtcDateTime)) >= f);
        if (to is { } tt) q = q.Where(t => (t.ArrivalDate ?? DateOnly.FromDateTime(t.CreatedAt.UtcDateTime)) <= tt);
        if (customerId is { } c) q = q.Where(t => t.CustomerId == c);
        var txns = await q.OrderBy(t => t.ArrivalDate).ThenBy(t => t.No).ToListAsync();
        var ids = txns.Select(t => t.Id).ToList();
        var chs = await db.Set<TradeCharge>().Where(ch => ch.OwnerType == "clearance" && ids.Contains(ch.OwnerId)).ToListAsync();
        var lk = await TradeNames.LookupsAsync(db, txns.SelectMany(t => new[] { t.PortId, t.AgentId }));
        switch (name)
        {
            case "profit":
            {
                var rows = txns.Select(t => new { t.Id, t.No, t.CustomerName, t.DocNo, t.ArrivalDate, stageLabel = ClearanceRules.Label(t.Stage), p = TradeMath.Profit(chs.Where(ch => ch.OwnerId == t.Id)) })
                    .Select(x => new { x.Id, x.No, x.CustomerName, x.DocNo, x.ArrivalDate, x.stageLabel, x.p.Revenue, x.p.Cost, x.p.Profit, x.p.MarginPct, x.p.Disbursements, x.p.Recovered, x.p.Unrecovered, x.p.Invoiced, x.p.Uninvoiced,
                        lines = chs.Where(ch => ch.OwnerId == x.Id && ch.Status != ChargeStatus.Void).Select(ch => new { ch.Name, ch.Side, sideLabel = TradeChargeService.SideLabel(ch.Side, Modules.Customs), ch.Amount, ch.VendorName, ch.Status }) }).ToList();
                var all = TradeMath.Profit(chs);
                return Ok(new { rows, total = all });
            }
            case "profit-total":
            {
                var byCustomer = txns.GroupBy(t => new { t.CustomerId, t.CustomerName }).Select(g => { var p = TradeMath.Profit(chs.Where(ch => g.Select(t => t.Id).Contains(ch.OwnerId))); return new { g.Key.CustomerId, customer = g.Key.CustomerName, txns = g.Count(), p.Revenue, p.Cost, p.Profit, p.MarginPct, p.Disbursements }; }).OrderByDescending(r => r.Profit).ToList();
                var byMonth = txns.GroupBy(t => (t.ArrivalDate ?? DateOnly.FromDateTime(t.CreatedAt.UtcDateTime)).ToString("yyyy-MM")).OrderBy(g => g.Key)
                    .Select(g => { var p = TradeMath.Profit(chs.Where(ch => g.Select(t => t.Id).Contains(ch.OwnerId))); return new { month = g.Key, txns = g.Count(), p.Revenue, p.Cost, p.Profit, p.MarginPct }; }).ToList();
                return Ok(new { byCustomer, byMonth, total = TradeMath.Profit(chs) });
            }
            case "uninvoiced":
            {
                var open = chs.Where(ch => ch.Status == ChargeStatus.Open && ch.Side != ChargeSide.Cost).ToList();
                var rows = txns.Where(t => t.Stage != ClearanceStage.Cancelled && open.Any(ch => ch.OwnerId == t.Id)).Select(t => new
                {
                    t.Id, t.No, t.CustomerName, t.DocNo, t.ArrivalDate, stageLabel = ClearanceRules.Label(t.Stage),
                    revenue = open.Where(ch => ch.OwnerId == t.Id && ch.Side == ChargeSide.Revenue).Sum(ch => ch.Amount), disbursements = open.Where(ch => ch.OwnerId == t.Id && ch.Side == ChargeSide.Disbursement).Sum(ch => ch.Amount),
                }).ToList();
                return Ok(new { rows, total = new { revenue = rows.Sum(r => r.revenue), disbursements = rows.Sum(r => r.disbursements) } });
            }
            case "outstanding":
            {
                var today = TradeNames.Today(await CompanySettings.GetAsync(db));
                var invs = await db.Set<TradeInvoice>().Where(i => i.Module == Modules.Customs && i.Status == TradeInvoiceStatus.Issued && i.Total > i.Paid && (customerId == null || i.CustomerId == customerId)).OrderBy(i => i.DueDate).ToListAsync();
                var rows = invs.Select(i => TradeInvoiceService.View(i, today)).ToList();
                return Ok(new { rows, total = invs.Sum(i => i.Total - i.Paid) });
            }
            case "status":
            {
                var byStage = ClearanceRules.Flow.Append(ClearanceStage.Cancelled).Select(s => new { stage = s, label = ClearanceRules.Label(s), count = txns.Count(t => t.Stage == s), containers = txns.Where(t => t.Stage == s).Sum(t => t.Containers.Count) });
                var byArrival = txns.GroupBy(t => t.ArrivalDate).OrderBy(g => g.Key).Select(g => new { date = g.Key, count = g.Count(), open = g.Count(t => t.Stage is not (ClearanceStage.Delivered or ClearanceStage.Cancelled)), containers = g.Sum(t => t.Containers.Count) });
                return Ok(new { byStage, byArrival, rows = await TxnViews(txns, false) });
            }
            default:
            {
                var rows = txns.Select(t => new
                {
                    t.Id, t.No, t.DocType, t.DocNo, t.CustomerName, t.Importer, port = TradeNames.Of(lk, t.PortId), agent = TradeNames.Of(lk, t.AgentId), t.ArrivalDate, containers = t.Containers.Count,
                    containerNos = string.Join("، ", t.Containers.Select(x => $"{x.No} ({x.Size})")), t.Packages, t.WeightKg, t.DeclarationNo, stageLabel = ClearanceRules.Label(t.Stage),
                });
                return Ok(new { rows });
            }
        }
    }
}
