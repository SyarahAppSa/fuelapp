using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

/// <summary>
/// «إعدادات الشركة»: time zone, currency, locale, volume unit and VAT rate used by the operations-cycle screens.
/// Any office account reads them; administrators (Users: Edit) change them, audited.
/// </summary>
[ApiController, Route("api/settings")]
public class CompanySettingsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    [HttpGet("company")]
    public async Task<IActionResult> Get()
    {
        var a = await actor.GetAsync();
        if (!CompanySettings.IsOffice(a)) throw new ForbiddenException();
        var c = await CompanySettings.GetAsync(db);
        return Ok(new { name = c.Name, settings = CompanySettings.View(c), canEdit = a.Can(Section.Users, PermissionLevel.Edit), units = CompanySettingsRules.Units });
    }

    [HttpPut("company")]
    public async Task<IActionResult> Put(CompanySettingsInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Users, PermissionLevel.Edit);
        var (tz, cur, loc, unit) = (i.TimeZone.Trim(), i.Currency.Trim().ToUpperInvariant(), i.Locale.Trim(), i.VolumeUnit.Trim());
        CompanySettingsRules.Validate(tz, cur, loc, unit, i.VatRate);
        var c = await CompanySettings.GetAsync(db);
        var before = $"{c.TimeZone} | {c.Currency} | {c.Locale} | {c.VolumeUnit} | {c.VatRate}";
        (c.TimeZone, c.Currency, c.Locale, c.VolumeUnit, c.VatRate) = (tz, cur, loc, unit, i.VatRate);
        var after = $"{c.TimeZone} | {c.Currency} | {c.Locale} | {c.VolumeUnit} | {c.VatRate}";
        if (before != after) audit.Write(a, "company", c.Id, "تعديل إعدادات الشركة", "المنطقة الزمنية | العملة | اللغة | الوحدة | الضريبة", before, after);
        await db.SaveChangesAsync();
        return Ok(new { name = c.Name, settings = CompanySettings.View(c), canEdit = true, units = CompanySettingsRules.Units });
    }
}

/// <summary>
/// «المواقع والخزانات»: tanks at a customer site (a customer record is a delivery site) and their append-only ledger.
/// Sites: View reads; Sites: Edit adds and edits tanks and records issues, transfers and counts. Receipts come only from approved trips.
/// </summary>
[ApiController, Route("api/sites")]
public class SitesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, TankLedger ledger, SiteOverviewBuilder overview) : ControllerBase
{
    private async Task<Actor> Need(PermissionLevel l) { var a = await actor.GetAsync(); a.Require(Section.Sites, l); return a; }

    private static object TankView(SiteTank t) => new
    {
        t.Id, t.CustomerId, t.Name, t.Product, t.Capacity, t.SafetyLevel, t.DailyUsage, t.SensorId, t.SensorReading, t.SensorAt, t.Balance, t.IsActive, t.CreatedAt,
        daysOfCover = TankMath.DaysOfCover(t.Balance, t.SafetyLevel, t.DailyUsage), belowSafety = t.Balance < t.SafetyLevel,
    };

    /// <summary>Sites (customers) with their tanks.</summary>
    [HttpGet]
    public async Task<IActionResult> List()
    {
        await Need(PermissionLevel.View);
        var tanks = (await db.SiteTanks.OrderBy(t => t.Name).ToListAsync()).ToLookup(t => t.CustomerId);
        var customers = await db.Customers.OrderBy(c => c.Name).ToListAsync();
        // trips on their way to each site now (waiting to load → unloading), for the «شحنات قادمة» number of the list
        var incoming = (await db.Trips.Where(t => t.Status == TripStatus.WaitingLoad || t.Status == TripStatus.Loaded || t.Status == TripStatus.EnRoute
                || t.Status == TripStatus.Arrived || t.Status == TripStatus.Unloading).GroupBy(t => t.CustomerId).Select(g => new { g.Key, n = g.Count() }).ToListAsync())
            .ToDictionary(x => x.Key, x => x.n);
        return Ok(customers.Select(c => new { c.Id, c.Name, c.Project, c.Site, incoming = incoming.GetValueOrDefault(c.Id), tanks = tanks[c.Id].Select(TankView) }));
    }

    /// <summary>«تشغيل الموقع»: tanks with projection against the next arrival, alerts with reason and action, shipments, approvals, ledgers, cost per unit.</summary>
    [HttpGet("{customerId:guid}/overview")]
    public async Task<IActionResult> Overview(Guid customerId)
    {
        var a = await Need(PermissionLevel.View);
        var c = await db.Customers.FirstOrDefaultAsync(x => x.Id == customerId) ?? throw new NotFoundException("الموقع");
        return Ok(await overview.BuildAsync(a, c));
    }

    [HttpGet("{customerId:guid}/tanks")]
    public async Task<IActionResult> Tanks(Guid customerId)
    {
        await Need(PermissionLevel.View);
        await Refs.EnsureAsync<Customer>(db, customerId, "الموقع");
        return Ok((await db.SiteTanks.Where(t => t.CustomerId == customerId).OrderBy(t => t.Name).ToListAsync()).Select(TankView));
    }

    [HttpPost("{customerId:guid}/tanks")]
    public async Task<IActionResult> Add(Guid customerId, TankInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        await Refs.EnsureAsync<Customer>(db, customerId, "الموقع");
        Check(i);
        if (await db.SiteTanks.AnyAsync(t => t.CustomerId == customerId && t.Name == i.Name.Trim())) throw new DomainException("يوجد خزان بهذا الاسم في الموقع.");
        var t = new SiteTank
        {
            CustomerId = customerId, Name = i.Name.Trim(), Product = i.Product.Trim(), Capacity = i.Capacity, SafetyLevel = i.SafetyLevel, DailyUsage = i.DailyUsage,
            SensorId = Clean(i.SensorId), SensorReading = i.SensorReading, SensorAt = i.SensorReading is null ? null : i.SensorAt ?? DateTimeOffset.UtcNow, IsActive = i.IsActive, CreatedBy = a.UserId,
        };
        db.SiteTanks.Add(t);
        audit.Write(a, "tank", t.Id, "إضافة خزان", $"{t.Name} · السعة {t.Capacity:#,0} · حد الأمان {t.SafetyLevel:#,0} · الاستهلاك اليومي {t.DailyUsage:#,0}");
        await db.SaveChangesAsync();
        return Ok(TankView(t));
    }

    [HttpPut("{customerId:guid}/tanks/{tankId:guid}")]
    public async Task<IActionResult> Update(Guid customerId, Guid tankId, TankInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.SiteTanks.FirstOrDefaultAsync(x => x.Id == tankId && x.CustomerId == customerId) ?? throw new NotFoundException("الخزان");
        Check(i);
        if (await db.SiteTanks.AnyAsync(x => x.CustomerId == customerId && x.Name == i.Name.Trim() && x.Id != tankId)) throw new DomainException("يوجد خزان بهذا الاسم في الموقع.");
        var before = $"{t.Name} | {t.Product} | {t.Capacity} | {t.SafetyLevel} | {t.DailyUsage} | {t.SensorId} | {t.SensorReading} | {t.IsActive}";
        (t.Name, t.Product, t.Capacity, t.SafetyLevel, t.DailyUsage, t.SensorId, t.IsActive) = (i.Name.Trim(), i.Product.Trim(), i.Capacity, i.SafetyLevel, i.DailyUsage, Clean(i.SensorId), i.IsActive);
        if (i.SensorReading is { } r && (r != t.SensorReading || i.SensorAt != null)) (t.SensorReading, t.SensorAt) = (r, i.SensorAt ?? DateTimeOffset.UtcNow);
        var after = $"{t.Name} | {t.Product} | {t.Capacity} | {t.SafetyLevel} | {t.DailyUsage} | {t.SensorId} | {t.SensorReading} | {t.IsActive}";
        if (before != after) audit.Write(a, "tank", t.Id, "تعديل الخزان", "الاسم | المنتج | السعة | حد الأمان | الاستهلاك اليومي | الحساس | قراءة الحساس | نشط", before, after);
        await db.SaveChangesAsync();
        return Ok(TankView(t));
    }

    [HttpGet("{customerId:guid}/tanks/{tankId:guid}/movements")]
    public async Task<IActionResult> Movements(Guid customerId, Guid tankId, [FromQuery] int take = 200)
    {
        await Need(PermissionLevel.View);
        var t = await db.SiteTanks.FirstOrDefaultAsync(x => x.Id == tankId && x.CustomerId == customerId) ?? throw new NotFoundException("الخزان");
        var rows = await db.TankMovements.Where(m => m.TankId == tankId).OrderByDescending(m => m.Seq).Take(Math.Clamp(take, 1, 1000)).ToListAsync();
        var uids = rows.Select(m => m.ByUserId).Distinct().ToList();
        var names = await db.Users.Where(u => uids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var tripIds = rows.Where(m => m.TripId != null).Select(m => m.TripId!.Value).ToList();
        var tripNos = await db.Trips.Where(x => tripIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.No);
        var others = rows.Where(m => m.OtherTankId != null).Select(m => m.OtherTankId!.Value).ToList();
        var otherNames = await db.SiteTanks.Where(x => others.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.Name);
        return Ok(new
        {
            tank = TankView(t),
            movements = rows.Select(m => new
            {
                m.Id, m.Seq, kind = m.Kind, kindLabel = TankMath.Label(m.Kind), m.Qty, m.BalanceAfter, m.BookBefore, m.Actual, m.TripId,
                tripNo = m.TripId is { } x ? tripNos.GetValueOrDefault(x) : null, m.OrderId, m.OtherTankId, otherTank = m.OtherTankId is { } o ? otherNames.GetValueOrDefault(o) : null,
                m.Ref, m.Note, m.At, m.RecordedAt, by = names.GetValueOrDefault(m.ByUserId),
            }),
        });
    }

    /// <summary>Issue (صرف), transfer to another tank (تحويل: two movements, both tanks locked in a fixed order) or count (جرد: book vs measured).</summary>
    [HttpPost("{customerId:guid}/tanks/{tankId:guid}/movements")]
    public async Task<IActionResult> Post(Guid customerId, Guid tankId, MovementInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        var t = await db.SiteTanks.FirstOrDefaultAsync(x => x.Id == tankId && x.CustomerId == customerId) ?? throw new NotFoundException("الخزان");
        var at = i.At is { } x && x <= DateTimeOffset.UtcNow.AddMinutes(5) && x > DateTimeOffset.UtcNow.AddDays(-31) ? x : DateTimeOffset.UtcNow;
        var note = Clean(i.Note); var reference = Clean(i.Ref);
        List<TankMovement> made = [];
        switch (i.Kind)
        {
            case "Issue":
                made.Add(await ledger.PostAsync(a, t.Id, TankMovementKind.Issue, i.Qty, at, reference: reference, note: note));
                break;
            case "Count":
                if (string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب ملاحظة الجرد (من قاس ومتى).");
                made.Add(await ledger.PostAsync(a, t.Id, TankMovementKind.Count, i.Qty, at, reference: reference, note: note));
                break;
            case "Transfer":
                if (i.ToTankId is not { } to || to == t.Id) throw new DomainException("اختر الخزان المحوَّل إليه.");
                var target = await db.SiteTanks.FirstOrDefaultAsync(x => x.Id == to) ?? throw new NotFoundException("الخزان المحوَّل إليه");
                foreach (var id in new[] { t.Id, target.Id }.Order()) await ledger.LockAsync(id);   // fixed order: two opposite transfers never deadlock
                made.Add(await ledger.PostAsync(a, t.Id, TankMovementKind.TransferOut, i.Qty, at, otherTankId: target.Id, reference: reference, note: note));
                made.Add(await ledger.PostAsync(a, target.Id, TankMovementKind.TransferIn, i.Qty, at, otherTankId: t.Id, reference: reference, note: note));
                break;
        }
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(made.Select(m => new { m.Id, m.TankId, m.Seq, kind = m.Kind, kindLabel = TankMath.Label(m.Kind), m.Qty, m.BalanceAfter, m.BookBefore, m.Actual, m.At }));
    }

    private static void Check(TankInput i)
    {
        if (i.SafetyLevel > i.Capacity) throw new DomainException("حد الأمان أكبر من سعة الخزان.");
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}

/// <summary>«رسوم الرحلة»: added by operations (Ops: Edit), approved or rejected by an approver (Approve: Edit). Amounts shown with Costs: View.</summary>
[ApiController, Route("api/charges")]
public class ChargesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? orderId, [FromQuery] Guid? tripId, [FromQuery] ApprovalState? status)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.View);
        var q = db.TripCharges.AsQueryable();
        if (orderId is { } o) q = q.Where(c => c.OrderId == o);
        if (tripId is { } t) q = q.Where(c => c.TripId == t);
        if (status is { } s) q = q.Where(c => c.Status == s);
        var rows = await q.OrderByDescending(c => c.CreatedAt).Take(500).ToListAsync();
        var trips = rows.Select(c => c.TripId).Distinct().ToList();
        var nos = await db.Trips.Where(x => trips.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.No);
        var money = a.Can(Section.Costs);
        return Ok(rows.Select(c => View(c, nos.GetValueOrDefault(c.TripId), money)));
    }

    private static object View(TripCharge c, string? tripNo, bool money) => new
    {
        c.Id, c.TripId, tripNo, c.OrderId, c.Kind, kindLabel = CompanySettings.ChargeLabel(c.Kind), amount = money ? c.Amount : (decimal?)null, c.Note, status = c.Status,
        c.CreatedAt, c.DecidedAt, c.DecisionNote,
    };

    [HttpPost]
    public async Task<IActionResult> Add(ChargeInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.Edit);
        var t = await db.Trips.FirstOrDefaultAsync(x => x.Id == i.TripId) ?? throw new NotFoundException("الرحلة");
        if (t.Status == TripStatus.Cancelled) throw new DomainException("لا تُضاف رسوم على رحلة ملغاة.");
        var c = new TripCharge { TripId = t.Id, OrderId = t.OrderId, Kind = i.Kind, Amount = InvoiceMath.Round(i.Amount), Note = i.Note.Trim(), CreatedBy = a.UserId };
        db.TripCharges.Add(c);
        audit.Write(a, "trip", t.Id, "إضافة رسوم على الرحلة", $"{CompanySettings.ChargeLabel(c.Kind)} {c.Amount:0.00} — {c.Note}");
        if (t.OrderId is { } oid) audit.Write(a, "order", oid, "إضافة رسوم على الرحلة", $"{t.No} · {CompanySettings.ChargeLabel(c.Kind)} {c.Amount:0.00} — {c.Note}");
        await db.SaveChangesAsync();
        return Ok(View(c, t.No, a.Can(Section.Costs)));
    }

    [HttpPost("{id:guid}/approve")] public Task<IActionResult> Approve(Guid id, DecisionInput i) => Decide(id, true, i.Note);
    [HttpPost("{id:guid}/reject")] public Task<IActionResult> Reject(Guid id, DecisionInput i) => Decide(id, false, i.Note);

    private async Task<IActionResult> Decide(Guid id, bool approve, string? note)
    {
        var a = await actor.GetAsync(); a.Require(Section.Approve, PermissionLevel.Edit);
        var c = await db.TripCharges.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الرسوم");
        if (c.Status != ApprovalState.Pending) throw new DomainException("تم البت في هذه الرسوم.");
        if (!approve && string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب سبب رفض الرسوم.");
        (c.Status, c.DecidedBy, c.DecidedAt, c.DecisionNote) = (approve ? ApprovalState.Approved : ApprovalState.Rejected, a.UserId, DateTimeOffset.UtcNow, note?.Trim());
        var tripNo = await db.Trips.Where(x => x.Id == c.TripId).Select(x => x.No).FirstAsync();
        var text = $"{CompanySettings.ChargeLabel(c.Kind)} {c.Amount:0.00}" + (string.IsNullOrWhiteSpace(note) ? "" : $" — {note.Trim()}");
        audit.Write(a, "trip", c.TripId, approve ? "اعتماد رسوم الرحلة" : "رفض رسوم الرحلة", text);
        if (c.OrderId is { } oid) audit.Write(a, "order", oid, approve ? "اعتماد رسوم الرحلة" : "رفض رسوم الرحلة", $"{tripNo} · {text}");
        await db.SaveChangesAsync();
        return Ok(View(c, tripNo, a.Can(Section.Costs)));
    }
}

/// <summary>«الفواتير»: list and detail (Costs: View), issue a draft (Costs: Edit). Drafts are made from an order: POST /api/orders/{id}/invoice.</summary>
[ApiController, Route("api/invoices")]
public class InvoicesController(FuelUpDb db, ActorAccessor actor, InvoiceService svc) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? orderId, [FromQuery] InvoiceStatus? status)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var q = db.Invoices.Include(i => i.Lines).AsQueryable();
        if (orderId is { } o) q = q.Where(i => i.OrderId == o);
        if (status is { } s) q = q.Where(i => i.Status == s);
        var rows = await q.OrderByDescending(i => i.CreatedAt).Take(200).ToListAsync();
        return Ok(await Views(rows));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var inv = await db.Invoices.Include(i => i.Lines).FirstOrDefaultAsync(i => i.Id == id) ?? throw new NotFoundException("الفاتورة");
        return Ok((await Views([inv]))[0]);
    }

    [HttpPost("{id:guid}/issue")]
    public async Task<IActionResult> Issue(Guid id)
    {
        var inv = await svc.IssueAsync(await actor.GetAsync(), id);
        return Ok((await Views([inv]))[0]);
    }

    private async Task<List<object>> Views(List<Invoice> rows)
    {
        var uids = rows.SelectMany(i => new[] { (Guid?)i.CreatedBy, i.IssuedBy }).Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        var names = await db.Users.Where(u => uids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var oids = rows.Select(i => i.OrderId).Distinct().ToList();
        var nos = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
        return rows.Select(i => InvoiceService.View(i, names, nos.GetValueOrDefault(i.OrderId))).ToList();
    }
}

/// <summary>Operations-cycle endpoints on an order and a trip: «مطابقة الشحنة», the invoice draft and the destination tank.</summary>
[ApiController, Route("api/orders")]
public class OrderCycleController(FuelUpDb db, ActorAccessor actor, InvoiceService invoices, ReconciliationBuilder recon, AuditWriter audit) : ControllerBase
{
    [HttpGet("{id:guid}/reconciliation")]
    public async Task<IActionResult> Reconciliation(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.View);
        var o = await db.Orders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب العميل");
        return Ok(await recon.BuildAsync(a, o));
    }

    [HttpPost("{id:guid}/invoice")]
    public async Task<IActionResult> Invoice(Guid id)
    {
        var a = await actor.GetAsync();
        var inv = await invoices.DraftAsync(a, id);
        var names = await db.Users.Where(u => u.Id == inv.CreatedBy).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        return Ok(InvoiceService.View(inv, names));
    }

    /// <summary>Default destination tank of the order's trips (Sites: Edit). Null clears it.</summary>
    [HttpPut("{id:guid}/tank")]
    public async Task<IActionResult> SetTank(Guid id, SetTankInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sites, PermissionLevel.Edit);
        var o = await db.Orders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("طلب العميل");
        string? name = null;
        if (i.TankId is { } tid)
            name = await db.SiteTanks.Where(t => t.Id == tid && t.CustomerId == o.CustomerId).Select(t => t.Name).FirstOrDefaultAsync() ?? throw new DomainException("الخزان ليس في موقع عميل هذا الطلب.");
        if (o.TankId == i.TankId) return Ok(new { o.Id, o.TankId });
        o.TankId = i.TankId;
        audit.Write(a, "order", o.Id, "تحديد خزان الطلب", name ?? "بدون خزان");
        await db.SaveChangesAsync();
        return Ok(new { o.Id, o.TankId });
    }
}

[ApiController, Route("api/trips")]
public class TripTankController(FuelUpDb db, ActorAccessor actor, TripService trips, TankLedger ledger, AuditWriter audit) : ControllerBase
{
    /// <summary>
    /// «خزان الرحلة» (Sites: Edit): sets the trip's destination tank. An approved trip that was not added to a tank yet (no tank was known when it was
    /// approved) is added now, once. A trip already added to a tank keeps it (the ledger is append-only).
    /// </summary>
    [HttpPut("{id:guid}/tank")]
    public async Task<IActionResult> SetTank(Guid id, SetTankInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sites, PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        await trips.LockAsync(id);
        var t = await trips.FindAsync(id) ?? throw new NotFoundException("الرحلة");
        if (await db.TankMovements.AnyAsync(m => m.TripId == id && m.Kind == TankMovementKind.Receipt))
            throw new DomainException($"أُضيفت كمية الرحلة {t.No} إلى خزان بالفعل؛ لا يتغيّر خزانها (السجل لا يُعدَّل، صحّحه بحركة تحويل).");
        string? name = null;
        if (i.TankId is { } tid)
            name = await db.SiteTanks.Where(x => x.Id == tid && x.CustomerId == t.CustomerId).Select(x => x.Name).FirstOrDefaultAsync() ?? throw new DomainException("الخزان ليس في موقع عميل هذه الرحلة.");
        if (t.TankId != i.TankId)
        {
            t.TankId = i.TankId;
            audit.Write(a, "trip", t.Id, "تحديد خزان الرحلة", name ?? "بدون خزان");
        }
        var m = await ledger.ReceiveTripAsync(a, t);
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(new { t.Id, t.TankId, receipt = m is null ? null : new { m.Id, m.TankId, m.Qty, m.BalanceAfter, m.Seq } });
    }
}
