using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record ShipmentInput(ShipmentMode Mode, ShipmentDirection Direction, Guid CustomerId, [StringLength(150)] string? Shipper, [StringLength(150)] string? Consignee,
    Guid? OriginPortId, Guid? DestPortId, Guid? LineId, Guid? AgentId, [StringLength(40)] string? BookingNo, DateOnly? BookingDate, [StringLength(40)] string? MblNo,
    [StringLength(40)] string? HblNo, [StringLength(80)] string? Vessel, [StringLength(30)] string? Voyage, [RegularExpression("^(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)$")] string? Incoterm,
    DateOnly? Etd, DateOnly? Eta, [MaxLength(200)] List<CargoUnit>? Containers, [MaxLength(100)] List<CargoLine>? Cargo, [MaxLength(30)] List<ShipDoc>? Documents, [StringLength(1000)] string? Note);
public record MilestoneInput(MilestoneCode Code, DateTimeOffset? Planned, DateTimeOffset? Actual, [StringLength(120)] string? Location, [StringLength(500)] string? Note);
public record ShipmentLinksInput(Guid? ClearanceTxnId, [MaxLength(50)] List<Guid>? TripIds);
public record ShipmentStatusInput([RegularExpression("^(Closed|Cancelled)$")] string Status, [StringLength(500)] string? Note);
public record ShipmentInvoiceInput([StringLength(500)] string? Note);

/// <summary>
/// «الشحن الدولي» (docs/TRADE.md): shipments by sea (FCL / LCL), air or land — booking with a line through an agent, the route between ports,
/// containers, cargo lines and document numbers (B/L, invoice, packing list, certificate of origin) with their files; milestones (planned and
/// actual) that move the status; buy and sell charges per shipment and its profitability; links to the clearance transaction and to the inland
/// trucking trips; the shipping invoice. Shipping: View reads, Edit records; issuing the invoice needs «الاعتماد: تعديل» too.
/// </summary>
[ApiController, Route("api/shipping"), Module(Modules.Shipping)]
public class ShippingController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, TradeChargeService charges, TradeInvoiceService invoices) : ControllerBase
{
    private async Task<Actor> Need(PermissionLevel l) { var a = await actor.GetAsync(); a.Require(Section.Shipping, l); return a; }
    private static string? C(string? s, int max = 500) => TradeNames.Clean(s, max);

    private async Task<List<object>> Views(List<Shipment> rows, bool money)
    {
        var lk = await TradeNames.LookupsAsync(db, rows.SelectMany(s => new[] { s.OriginPortId, s.DestPortId, s.LineId, s.AgentId }));
        var ids = rows.Select(s => s.Id).ToList();
        var chs = money ? await db.Set<TradeCharge>().Where(c => c.OwnerType == "shipment" && ids.Contains(c.OwnerId)).ToListAsync() : [];
        var ms = await db.Set<ShipmentMilestone>().Where(m => ids.Contains(m.ShipmentId) && m.Actual != null).GroupBy(m => m.ShipmentId)
            .Select(g => new { g.Key, last = g.OrderByDescending(x => x.Actual).Select(x => x.Code).First() }).ToDictionaryAsync(x => x.Key, x => x.last);
        var clIds = rows.Where(s => s.ClearanceTxnId != null).Select(s => s.ClearanceTxnId!.Value).ToList();
        var cls = await db.Set<ClearanceTxn>().Where(t => clIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => new { t.No, t.Stage });
        var today = DateOnly.FromDateTime(Ksa.Of(DateTimeOffset.UtcNow));
        return rows.Select(s =>
        {
            var p = money ? TradeMath.Profit(chs.Where(c => c.OwnerId == s.Id)) : null;
            var origin = TradeNames.Of(lk, s.OriginPortId); var dest = TradeNames.Of(lk, s.DestPortId);
            return (object)new
            {
                s.Id, s.No, s.Mode, modeLabel = ShippingRules.ModeLabel(s.Mode), s.Direction, directionLabel = s.Direction switch { ShipmentDirection.Import => "استيراد", ShipmentDirection.Export => "تصدير", _ => "عبور" },
                s.CustomerId, s.CustomerName, s.Shipper, s.Consignee, s.OriginPortId, origin, s.DestPortId, destination = dest, lane = $"{origin ?? "—"} ← {dest ?? "—"}",
                s.LineId, line = TradeNames.Of(lk, s.LineId), s.AgentId, agent = TradeNames.Of(lk, s.AgentId), s.BookingNo, s.BookingDate, s.MblNo, s.HblNo, s.Vessel, s.Voyage, s.Incoterm,
                s.Etd, s.Eta, s.Atd, s.Ata, late = s.Ata == null && s.Eta is { } eta && eta < today && s.Status is not (ShipmentStatus.Cancelled or ShipmentStatus.Closed),
                s.Status, statusLabel = ShippingRules.StatusLabel(s.Status), lastMilestone = ms.TryGetValue(s.Id, out var lm) ? ShippingRules.MilestoneLabel(lm) : null,
                s.Containers, containerCount = s.Containers.Count, teu = ShippingRules.Teu(s.Containers), s.Cargo, packages = s.Cargo.Sum(c => c.Packages), weightKg = s.Cargo.Sum(c => c.WeightKg ?? 0),
                cbm = s.Cargo.Sum(c => c.Cbm ?? 0), s.Documents, s.ClearanceTxnId, clearanceNo = s.ClearanceTxnId is { } ci && cls.TryGetValue(ci, out var cl) ? cl.No : null,
                clearanceStage = s.ClearanceTxnId is { } cj && cls.TryGetValue(cj, out var cl2) ? ClearanceRules.Label(cl2.Stage) : null,
                s.TripIds, s.Note, s.CreatedAt, profit = p,
            };
        }).ToList();
    }

    [HttpGet("shipments")]
    public async Task<IActionResult> Shipments([FromQuery] ShipmentStatus? status, [FromQuery] ShipmentMode? mode, [FromQuery] Guid? customerId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to,
        [FromQuery] bool open = false, [FromQuery] string? q = null)
    {
        var a = await Need(PermissionLevel.View);
        var qq = db.Set<Shipment>().AsQueryable();
        if (status is { } s) qq = qq.Where(x => x.Status == s);
        if (open) qq = qq.Where(x => x.Status != ShipmentStatus.Closed && x.Status != ShipmentStatus.Cancelled && x.Status != ShipmentStatus.Delivered);
        if (mode is { } m) qq = qq.Where(x => x.Mode == m);
        if (customerId is { } c) qq = qq.Where(x => x.CustomerId == c);
        if (from is { } f) qq = qq.Where(x => (x.Etd ?? x.Eta) >= f);
        if (to is { } t) qq = qq.Where(x => (x.Etd ?? x.Eta) <= t);
        if (!string.IsNullOrWhiteSpace(q)) { var x2 = q.Trim(); qq = qq.Where(x => x.No.Contains(x2) || (x.BookingNo ?? "").Contains(x2) || (x.MblNo ?? "").Contains(x2) || (x.HblNo ?? "").Contains(x2) || x.CustomerName.Contains(x2)); }
        var rows = await qq.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var counts = await db.Set<Shipment>().GroupBy(x => x.Status).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key.ToString(), x => x.n);
        return Ok(new { counts, rows = await Views(rows, a.Can(Section.Shipping)) });
    }

    [HttpGet("shipments/{id:guid}")]
    public async Task<IActionResult> Shipment(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var s = await db.Set<Shipment>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشحنة");
        return Ok(await DetailAsync(a, s));
    }

    private async Task<object> DetailAsync(Actor a, Shipment s)
    {
        var view = (await Views([s], true))[0];
        var chs = await db.Set<TradeCharge>().Where(c => c.OwnerType == "shipment" && c.OwnerId == s.Id).OrderBy(c => c.Side).ThenBy(c => c.CreatedAt).ToListAsync();
        var invs = await db.Set<TradeInvoice>().Where(i => i.Module == Modules.Shipping && i.SourceIds.Contains(s.Id)).ToListAsync();
        var ms = await db.Set<ShipmentMilestone>().Where(m => m.ShipmentId == s.Id).OrderBy(m => m.Actual ?? m.Planned ?? m.At).ToListAsync();
        var users = await TradeNames.UsersAsync(db, ms.Select(m => (Guid?)m.ByUserId));
        var trips = await db.Trips.Where(x => s.TripIds.Contains(x.Id)).Select(x => new { x.Id, x.No, x.Status, x.QtyRequested, x.CreatedAt }).ToListAsync();
        var yard = await db.Set<YardItem>().Where(y => y.ShipmentId == s.Id).Select(y => new { y.Id, y.No, y.Ref, y.Status }).ToListAsync();
        var final = s.Status is ShipmentStatus.Closed or ShipmentStatus.Cancelled;
        return new
        {
            shipment = view, trips, yardItems = yard,
            milestones = ms.Select(m => new { m.Id, m.Code, label = ShippingRules.MilestoneLabel(m.Code), m.Planned, m.Actual, m.Location, m.Note, by = TradeNames.Of(users, m.ByUserId) }),
            charges = chs.Select(c => TradeChargeService.View(c, invs.ToDictionary(i => i.Id, i => i.No))),
            invoices = invs.Select(i => new { i.Id, i.No, i.Status, statusLabel = TradeInvoiceService.StatusLabel(i.Status), i.Total, i.Paid }),
            files = await TradeController.FilesAsync(db, "shipment", [s.Id]),
            can = new
            {
                edit = a.Can(Section.Shipping, PermissionLevel.Edit) && !final, invoice = a.Can(Section.Shipping, PermissionLevel.Edit) && chs.Any(c => c.Status == ChargeStatus.Open && c.Side != ChargeSide.Cost),
                approve = TradeAccess.CanApprove(a, Section.Shipping),
            },
        };
    }

    [HttpPost("shipments")]
    public Task<IActionResult> Add(ShipmentInput i) => Save(null, i);

    [HttpPut("shipments/{id:guid}")]
    public Task<IActionResult> Edit(Guid id, ShipmentInput i) => Save(id, i);

    private async Task<IActionResult> Save(Guid? id, ShipmentInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var cust = await db.Customers.FirstOrDefaultAsync(c => c.Id == i.CustomerId) ?? throw new NotFoundException("العميل");
        await TradeNames.EnsureAsync(db, i.OriginPortId, "trade.port", "ميناء الشحن"); await TradeNames.EnsureAsync(db, i.DestPortId, "trade.port", "ميناء الوصول");
        await TradeNames.EnsureAsync(db, i.LineId, "shipping.line", "الخط الملاحي"); await TradeNames.EnsureAsync(db, i.AgentId, "trade.agent", "الوكيل");
        if (i.OriginPortId != null && i.OriginPortId == i.DestPortId) throw new DomainException("ميناء الشحن هو ميناء الوصول.");
        if (i.Etd is { } etd && i.Eta is { } eta && eta < etd) throw new DomainException("موعد الوصول قبل موعد الإقلاع.");
        var units = (i.Containers ?? []).Where(u => !string.IsNullOrWhiteSpace(u.No)).Select(u => new CargoUnit { No = u.No.Trim().ToUpperInvariant(), Size = u.Size is "20" or "40" or "45" or "LCL" ? u.Size : "20", Type = C(u.Type, 20), Seal = C(u.Seal, 30), WeightKg = u.WeightKg }).ToList();
        if (units.GroupBy(u => u.No).Any(g => g.Count() > 1)) throw new DomainException("رقم حاوية مكرر.");
        if (i.Mode == ShipmentMode.SeaFcl && units.Count == 0) throw new DomainException("الشحن الكامل (FCL) يحتاج حاوية واحدة على الأقل.");
        var cargo = (i.Cargo ?? []).Where(c => !string.IsNullOrWhiteSpace(c.Description)).Select(c => new CargoLine { Description = c.Description.Trim(), Packages = Math.Max(0, c.Packages), PackageType = C(c.PackageType, 30), WeightKg = c.WeightKg, Cbm = c.Cbm, HsCode = C(c.HsCode, 20) }).ToList();
        var docs = (i.Documents ?? []).Where(d => !string.IsNullOrWhiteSpace(d.No)).Select(d => new ShipDoc { Type = d.Type, No = d.No.Trim(), Date = d.Date, Note = C(d.Note, 200) }).ToList();
        var s = id is { } v ? await db.Set<Shipment>().FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("الشحنة") : new Shipment { No = await DocNumbers.NextAsync(db, "SH"), CreatedBy = a.UserId };
        if (s.Status is ShipmentStatus.Closed or ShipmentStatus.Cancelled) throw new DomainException($"الشحنة {s.No} {ShippingRules.StatusLabel(s.Status)}.");
        s.Mode = i.Mode; s.Direction = i.Direction; s.CustomerId = cust.Id; s.CustomerName = cust.Name; s.Shipper = C(i.Shipper, 150); s.Consignee = C(i.Consignee, 150);
        s.OriginPortId = i.OriginPortId; s.DestPortId = i.DestPortId; s.LineId = i.LineId; s.AgentId = i.AgentId; s.BookingNo = C(i.BookingNo, 40); s.BookingDate = i.BookingDate;
        s.MblNo = C(i.MblNo, 40)?.ToUpperInvariant(); s.HblNo = C(i.HblNo, 40)?.ToUpperInvariant(); s.Vessel = C(i.Vessel, 80); s.Voyage = C(i.Voyage, 30); s.Incoterm = i.Incoterm;
        s.Etd = i.Etd; s.Eta = i.Eta; s.Containers = units; s.Cargo = cargo; s.Documents = docs; s.Note = C(i.Note, 1000);
        if (s.Status == ShipmentStatus.Draft && s.BookingNo != null) s.Status = ShipmentStatus.Booked;
        if (id is null) db.Set<Shipment>().Add(s);
        audit.Write(a, "shipment", s.Id, id is null ? "شحنة جديدة" : "تعديل الشحنة", $"{s.No} · {ShippingRules.ModeLabel(s.Mode)} · {cust.Name} · {units.Count} حاوية" + (s.BookingNo is null ? "" : $" · الحجز {s.BookingNo}"));
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, s));
    }

    /// <summary>A milestone (planned and / or actual time); the actual ones move the status (booked → in transit → arrived → delivered) and set ATD / ATA.</summary>
    [HttpPost("shipments/{id:guid}/milestones")]
    public async Task<IActionResult> Milestone(Guid id, MilestoneInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var s = await db.Set<Shipment>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشحنة");
        if (s.Status is ShipmentStatus.Closed or ShipmentStatus.Cancelled) throw new DomainException($"الشحنة {s.No} {ShippingRules.StatusLabel(s.Status)}.");
        if (i.Planned is null && i.Actual is null) throw new DomainException("اكتب الموعد المخطط أو الفعلي.");
        if (i.Actual is { } act && act > DateTimeOffset.UtcNow.AddMinutes(5)) throw new DomainException("الموعد الفعلي في المستقبل.");
        var m = await db.Set<ShipmentMilestone>().FirstOrDefaultAsync(x => x.ShipmentId == id && x.Code == i.Code && x.Code != MilestoneCode.Transshipment);
        if (m is null) db.Set<ShipmentMilestone>().Add(m = new ShipmentMilestone { ShipmentId = id, Code = i.Code });
        m.Planned = i.Planned ?? m.Planned; m.Actual = i.Actual ?? m.Actual; m.Location = C(i.Location, 120) ?? m.Location; m.Note = C(i.Note) ?? m.Note; m.ByUserId = a.UserId; m.At = DateTimeOffset.UtcNow;
        if (i.Code == MilestoneCode.Departed && i.Actual != null) s.Atd = i.Actual;
        if (i.Code == MilestoneCode.Arrived && i.Actual != null) s.Ata = i.Actual;
        var actual = await db.Set<ShipmentMilestone>().Where(x => x.ShipmentId == id && x.Actual != null).Select(x => x.Code).ToListAsync();
        if (m.Actual != null) actual.Add(m.Code);
        var before = s.Status;
        s.Status = ShippingRules.Derive(s.Status, actual);
        audit.Write(a, "shipment", s.Id, "مرحلة الشحنة", $"{s.No} · {ShippingRules.MilestoneLabel(i.Code)}" + (i.Actual is { } x ? $" فعلي {Ksa.Text(x)}" : $" مخطط {Ksa.Text(i.Planned)}") + (before != s.Status ? $" · {ShippingRules.StatusLabel(before)} → {ShippingRules.StatusLabel(s.Status)}" : ""));
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, s));
    }

    [HttpPost("shipments/{id:guid}/charges")]
    public async Task<IActionResult> AddCharge(Guid id, TradeChargeInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var s = await db.Set<Shipment>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشحنة");
        if (s.Status == ShipmentStatus.Cancelled) throw new DomainException("الشحنة ملغاة.");
        await charges.AddAsync(a, Modules.Shipping, "shipment", s.Id, s.No, s.CustomerId, i);
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, s));
    }

    [HttpPost("shipments/{id:guid}/charges/{chargeId:guid}/void")]
    public async Task<IActionResult> VoidCharge(Guid id, Guid chargeId, VoidInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var s = await db.Set<Shipment>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشحنة");
        var ch = await db.Set<TradeCharge>().FirstOrDefaultAsync(c => c.Id == chargeId && c.OwnerType == "shipment" && c.OwnerId == id) ?? throw new NotFoundException("البند");
        await charges.VoidAsync(a, ch, s.No, i.Reason);
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, s));
    }

    /// <summary>Links the clearance transaction (same customer) and the inland trucking trips of the shipment.</summary>
    [HttpPost("shipments/{id:guid}/links")]
    public async Task<IActionResult> Links(Guid id, ShipmentLinksInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var s = await db.Set<Shipment>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشحنة");
        var trips = (i.TripIds ?? []).Distinct().ToList();
        if (trips.Count > 0 && await db.Trips.CountAsync(x => trips.Contains(x.Id)) != trips.Count) throw new NotFoundException("الرحلة");
        if (i.ClearanceTxnId is { } cid)
        {
            var t = await db.Set<ClearanceTxn>().FirstOrDefaultAsync(x => x.Id == cid) ?? throw new NotFoundException("معاملة التخليص");
            if (t.CustomerId != s.CustomerId) throw new DomainException("معاملة التخليص ليست لعميل الشحنة.");
            t.ShipmentId = s.Id;
        }
        s.ClearanceTxnId = i.ClearanceTxnId; s.TripIds = trips;
        audit.Write(a, "shipment", s.Id, "ربط التخليص والرحلات", $"{s.No} · {trips.Count} رحلة" + (i.ClearanceTxnId is null ? "" : " · معاملة تخليص"));
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, s));
    }

    /// <summary>Closes a delivered shipment, or cancels one (with a reason; refused while it has invoiced charges).</summary>
    [HttpPost("shipments/{id:guid}/status")]
    public async Task<IActionResult> Status(Guid id, ShipmentStatusInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var s = await db.Set<Shipment>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشحنة");
        if (s.Status is ShipmentStatus.Closed or ShipmentStatus.Cancelled) throw new DomainException($"الشحنة {s.No} {ShippingRules.StatusLabel(s.Status)}.");
        if (i.Status == "Closed" && s.Status != ShipmentStatus.Delivered) throw new DomainException("تُغلق الشحنة بعد تسليمها.");
        if (i.Status == "Cancelled")
        {
            if (string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب الإلغاء.");
            if (await db.Set<TradeCharge>().AnyAsync(c => c.OwnerType == "shipment" && c.OwnerId == id && c.Status == ChargeStatus.Invoiced)) throw new DomainException("للشحنة بنود مفوترة؛ ألغِ الفاتورة أولًا.");
        }
        var before = s.Status;
        s.Status = Enum.Parse<ShipmentStatus>(i.Status);
        audit.Write(a, "shipment", s.Id, "حالة الشحنة", $"{s.No} · {ShippingRules.StatusLabel(before)} → {ShippingRules.StatusLabel(s.Status)}" + (i.Note is null ? "" : $" — {i.Note.Trim()}"));
        await db.SaveChangesAsync();
        return Ok(await DetailAsync(a, s));
    }

    /// <summary>«فاتورة شحن»: the shipment's open selling charges (VAT as set) and disbursements (at cost) in one draft; reserved, so never invoiced twice.</summary>
    [HttpPost("shipments/{id:guid}/invoice")]
    public async Task<IActionResult> Invoice(Guid id, ShipmentInvoiceInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM shipments WHERE id = {id} FOR UPDATE");
        var s = await db.Set<Shipment>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشحنة");
        if (s.Status == ShipmentStatus.Cancelled) throw new DomainException("الشحنة ملغاة.");
        var chs = await db.Set<TradeCharge>().Where(c => c.OwnerType == "shipment" && c.OwnerId == id && c.Status == ChargeStatus.Open && c.Side != ChargeSide.Cost).OrderBy(c => c.CreatedAt).ToListAsync();
        var c = await CompanySettings.GetAsync(db);
        var cust = await db.Customers.FirstAsync(x => x.Id == s.CustomerId);
        var inv = await invoices.DraftAsync(a, Modules.Shipping, cust, TradeChargeService.Lines(chs.Select(ch => (ch, s.No)), c.VatRate), "shipment", [s.Id], s.No, 30, note: C(i.Note));
        foreach (var ch in chs) { ch.InvoiceId = inv.Id; ch.Status = ChargeStatus.Invoiced; }
        audit.Write(a, "shipment", s.Id, "فاتورة شحن", $"{s.No} · {inv.No}");
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(new { inv.Id, inv.No, inv.Total, inv.Net, inv.Vat, inv.PassThrough });
    }

    /// <summary>Shipping reports by name: status (by status and mode), customer, lane (origin → destination), profit (per shipment). Period by ETD (or ETA).</summary>
    [HttpGet("reports")]
    public async Task<IActionResult> Reports([FromQuery, Required, RegularExpression("^(status|customer|lane|profit)$")] string name, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        await Need(PermissionLevel.View);
        var q = db.Set<Shipment>().AsQueryable();
        if (from is { } f) q = q.Where(x => (x.Etd ?? x.Eta ?? DateOnly.FromDateTime(x.CreatedAt.UtcDateTime)) >= f);
        if (to is { } t) q = q.Where(x => (x.Etd ?? x.Eta ?? DateOnly.FromDateTime(x.CreatedAt.UtcDateTime)) <= t);
        var rows = await q.OrderBy(x => x.Etd).ToListAsync();
        var ids = rows.Select(x => x.Id).ToList();
        var chs = await db.Set<TradeCharge>().Where(c => c.OwnerType == "shipment" && ids.Contains(c.OwnerId)).ToListAsync();
        var lk = await TradeNames.LookupsAsync(db, rows.SelectMany(s => new[] { s.OriginPortId, s.DestPortId }));
        TxnProfit P(IEnumerable<Shipment> g) { var set = g.Select(x => x.Id).ToHashSet(); return TradeMath.Profit(chs.Where(c => set.Contains(c.OwnerId))); }
        var live = rows.Where(r => r.Status != ShipmentStatus.Cancelled).ToList();
        return name switch
        {
            "status" => Ok(new
            {
                byStatus = Enum.GetValues<ShipmentStatus>().Select(s => new { status = s, label = ShippingRules.StatusLabel(s), count = rows.Count(r => r.Status == s), teu = ShippingRules.Teu(rows.Where(r => r.Status == s).SelectMany(r => r.Containers)) }),
                byMode = Enum.GetValues<ShipmentMode>().Select(m => new { mode = m, label = ShippingRules.ModeLabel(m), count = rows.Count(r => r.Mode == m), teu = ShippingRules.Teu(rows.Where(r => r.Mode == m).SelectMany(r => r.Containers)) }),
                rows = await Views(rows, false),
            }),
            "customer" => Ok(new { rows = live.GroupBy(r => new { r.CustomerId, r.CustomerName }).Select(g => { var p = P(g); return new { g.Key.CustomerId, customer = g.Key.CustomerName, shipments = g.Count(), teu = ShippingRules.Teu(g.SelectMany(r => r.Containers)), p.Revenue, p.Cost, p.Profit, p.MarginPct }; }).OrderByDescending(r => r.shipments) }),
            "lane" => Ok(new { rows = live.GroupBy(r => new { r.OriginPortId, r.DestPortId, r.Mode }).Select(g => { var p = P(g); return new { origin = TradeNames.Of(lk, g.Key.OriginPortId) ?? "—", destination = TradeNames.Of(lk, g.Key.DestPortId) ?? "—", mode = ShippingRules.ModeLabel(g.Key.Mode), shipments = g.Count(), teu = ShippingRules.Teu(g.SelectMany(r => r.Containers)), p.Revenue, p.Cost, p.Profit, p.MarginPct }; }).OrderByDescending(r => r.shipments) }),
            _ => Ok(new
            {
                rows = live.Select(s => { var p = P([s]); return new { s.Id, s.No, s.CustomerName, mode = ShippingRules.ModeLabel(s.Mode), lane = $"{TradeNames.Of(lk, s.OriginPortId) ?? "—"} ← {TradeNames.Of(lk, s.DestPortId) ?? "—"}", s.Etd, s.Eta, statusLabel = ShippingRules.StatusLabel(s.Status), p.Revenue, p.Cost, p.Profit, p.MarginPct, p.Uninvoiced }; }),
                total = P(live),
            }),
        };
    }
}
