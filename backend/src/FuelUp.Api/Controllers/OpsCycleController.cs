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
        return Ok(new { name = c.Name, settings = CompanySettings.View(c), profile = await ProfileAsync(), canEdit = a.Can(Section.Users, PermissionLevel.Edit), units = CompanySettingsRules.Units });
    }

    /// <summary>The seller block of «PDF رسمي»: VAT registration number, address and logo (data URL), kept as company settings.</summary>
    private async Task<object> ProfileAsync()
    {
        var s = await db.Settings.Where(x => x.Key == CompanyProfile.VatKey || x.Key == CompanyProfile.AddressKey || x.Key == CompanyProfile.LogoKey).ToDictionaryAsync(x => x.Key, x => x.Value);
        string? V(string k) => s.GetValueOrDefault(k) is { Length: > 0 } v ? v : null;
        return new { vatNumber = V(CompanyProfile.VatKey), address = V(CompanyProfile.AddressKey), logo = V(CompanyProfile.LogoKey) };
    }

    private async Task<bool> SetAsync(string key, string? value)
    {
        var row = await db.Settings.FirstOrDefaultAsync(x => x.Key == key);
        // cleared = an empty value, not a deleted row: the app's database role may not DELETE from settings
        if (string.IsNullOrEmpty(value)) { if (row is null || row.Value == "") return false; row.Value = ""; return true; }
        if (row is null) { db.Settings.Add(new Setting { Key = key, Value = value }); return true; }
        if (row.Value == value) return false;
        row.Value = value; return true;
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
        // seller block of the official PDFs (validated before anything is saved)
        var vat = i.VatNumber is null ? null : i.VatNumber.Trim() == "" ? "" : CompanyProfile.ValidVat(i.VatNumber);
        var logo = i.RemoveLogo ? "" : string.IsNullOrWhiteSpace(i.Logo) ? null : CompanyProfile.ValidLogo(i.Logo);
        var oldVat = await db.Settings.Where(x => x.Key == CompanyProfile.VatKey).Select(x => x.Value).FirstOrDefaultAsync();
        var oldAddr = await db.Settings.Where(x => x.Key == CompanyProfile.AddressKey).Select(x => x.Value).FirstOrDefaultAsync();
        if (vat is not null && await SetAsync(CompanyProfile.VatKey, vat)) audit.Write(a, "company", c.Id, "تعديل الرقم الضريبي للشركة", null, oldVat, vat);
        if (i.Address is not null && await SetAsync(CompanyProfile.AddressKey, i.Address.Trim())) audit.Write(a, "company", c.Id, "تعديل عنوان الشركة", null, oldAddr, i.Address.Trim());
        if (logo is not null && await SetAsync(CompanyProfile.LogoKey, logo)) audit.Write(a, "company", c.Id, logo == "" ? "حذف شعار الشركة" : "تعديل شعار الشركة", logo == "" ? null : $"{CompanyProfile.LogoBytes(logo)?.Length ?? 0:#,0} بايت");
        await db.SaveChangesAsync();
        return Ok(new { name = c.Name, settings = CompanySettings.View(c), profile = await ProfileAsync(), canEdit = true, units = CompanySettingsRules.Units });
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
        return Ok(await overview.BuildAsync(a, c, ledgerTake: ExportMode.Cap(HttpContext, 200)));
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
        var rows = await db.TankMovements.Where(m => m.TankId == tankId).OrderByDescending(m => m.Seq).Take(ExportMode.On(HttpContext) ? ExportMode.MaxRows + 1 : Math.Clamp(take, 1, 1000)).ToListAsync();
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
                m.Ref, m.Note, m.Equipment, m.EquipmentMeter, m.ReceivedBy, m.At, m.RecordedAt, by = names.GetValueOrDefault(m.ByUserId),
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
                // «سجل المعدات»: picked by id, or a typed name / code that matches a registered equipment (the name stays the join key)
                Equipment? reg = null;
                if (i.EquipmentId is { } eid) reg = await db.EquipmentRegister.FirstOrDefaultAsync(e => e.Id == eid) ?? throw new NotFoundException("المعدة");
                else if (Clean(i.Equipment) is { } typed) reg = await db.EquipmentRegister.FirstOrDefaultAsync(e => e.Name == typed || e.Code == typed.ToUpper());
                if (reg is { IsActive: false }) throw new DomainException($"المعدة «{reg.Name}» موقوفة في السجل.");
                if (reg is { CustomerId: { } rs } && rs != customerId)
                {
                    var where = await db.Customers.Where(c => c.Id == rs).Select(c => c.Name).FirstOrDefaultAsync();
                    throw new DomainException($"المعدة «{reg.Name}» مسجّلة في موقع «{where}»؛ انقلها إلى هذا الموقع من «سجل المعدات» أولًا.");
                }
                var issue = await ledger.PostAsync(a, t.Id, TankMovementKind.Issue, i.Qty, at, reference: reference, note: note);
                (issue.Equipment, issue.EquipmentId, issue.EquipmentMeter, issue.ReceivedBy) = (reg?.Name ?? Clean(i.Equipment), reg?.Id, i.EquipmentMeter, Clean(i.ReceivedBy));
                if (issue.EquipmentMeter != null && issue.Equipment is null) throw new DomainException("اكتب المعدة التي قُرئ عدادها.");
                if (issue.Equipment is { } eq) await EquipmentMeterRules.CheckMeterAsync(db, eq, issue.EquipmentMeter, at, null);
                made.Add(issue);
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
        return Ok(made.Select(m => new { m.Id, m.TankId, m.Seq, kind = m.Kind, kindLabel = TankMath.Label(m.Kind), m.Qty, m.BalanceAfter, m.BookBefore, m.Actual, m.Equipment, m.EquipmentId, m.EquipmentMeter, m.ReceivedBy, m.At }));
    }

    /// <summary>
    /// «رصيد الموقع والاستهلاك»: for a period, per tank: opening book balance, received from trips (each with its trip, order, delivered meter
    /// reading and receipt no.), issued, transfers, count adjustments and closing balance (opening + movements = closing, checked); and the
    /// issues per equipment (litres, times, meter span and litres per meter unit when two readings exist). Issues without equipment are listed
    /// as «بدون معدة» so nothing disappears.
    /// </summary>
    [HttpGet("{customerId:guid}/consumption")]
    public async Task<IActionResult> Consumption(Guid customerId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        await Need(PermissionLevel.View);
        var site = await db.Customers.FirstOrDefaultAsync(c => c.Id == customerId) ?? throw new NotFoundException("الموقع");
        return Ok(await SiteConsumption.BuildAsync(db, site, from, to));
    }

    private static void Check(TankInput i)
    {
        if (i.SafetyLevel > i.Capacity) throw new DomainException("حد الأمان أكبر من سعة الخزان.");
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}

/// <summary>«رسوم الرحلة»: added by operations (Ops: Edit), approved or rejected by an approver (Approve: Edit). Amounts shown with Costs: View.</summary>
[ApiController, Route("api/charges")]
public class ChargesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PostingEngine? posting = null) : ControllerBase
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
        if (approve && posting != null) await posting.OnChargeApprovedAsync(a, c);   // «المحاسبة»: accrued revenue until invoiced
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
    public async Task<IActionResult> Get(Guid id, [FromQuery] bool detail = false)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var inv = await db.Invoices.Include(i => i.Lines).FirstOrDefaultAsync(i => i.Id == id) ?? throw new NotFoundException("الفاتورة");
        if (!detail) return Ok((await Views([inv]))[0]);
        // «تفاصيل الفاتورة»: the invoice with its collections, due date and outstanding — one call for the invoice page
        var row = (await InvoiceBook.RowsAsync(db, db.Invoices.Include(i => i.Lines).Where(i => i.Id == id)))[0];
        var pays = await db.Payments.Where(p => p.Kind == "invoice" && p.DocId == id).OrderBy(p => p.Date).ThenBy(p => p.CreatedAt).ToListAsync();
        var names = await db.Users.Where(u => pays.Select(p => p.CreatedBy).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var company = await CompanySettings.GetAsync(db);
        return Ok(new
        {
            invoice = (await Views([inv]))[0], money = InvoiceBook.View(row),
            collections = pays.Select(p => new { p.Id, p.Amount, p.Date, p.Method, p.Ref, p.Note, p.CreatedAt, by = names.GetValueOrDefault(p.CreatedBy) }),
            company = new { company.Name, company.Currency, company.VatRate },
        });
    }

    [HttpPost("{id:guid}/issue")]
    public async Task<IActionResult> Issue(Guid id, [FromServices] InvoiceEInvoicing einvoice)
    {
        var a = await actor.GetAsync();
        var inv = await svc.IssueAsync(a, id);
        await einvoice.OnIssuedAsync(inv, a.UserId);   // «الفوترة الإلكترونية»: stamped and sent at once when the company e-invoices automatically (never fails the issue)
        return Ok((await Views([inv]))[0]);
    }

    private async Task<List<object>> Views(List<Invoice> rows)
    {
        var uids = rows.SelectMany(i => new[] { (Guid?)i.CreatedBy, i.IssuedBy }).Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        var names = await db.Users.Where(u => uids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var oids = rows.Where(i => i.OrderId != null).Select(i => i.OrderId!.Value).Distinct().ToList();
        var nos = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
        var cids = rows.Where(i => i.CertificateId != null).Select(i => i.CertificateId!.Value).ToList();
        var cnos = await db.Certificates.Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.No);
        return rows.Select(i => InvoiceService.View(i, names, i.OrderId is { } o ? nos.GetValueOrDefault(o) : null, i.CertificateId is { } c ? cnos.GetValueOrDefault(c) : null)).ToList();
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

/// <summary>«رصيد الموقع والاستهلاك» for one site and period (used by the office site page and the contractor portal).</summary>
public static class SiteConsumption
{
    public static async Task<object> BuildAsync(FuelUpDb db, Customer site, DateOnly? from, DateOnly? to)
    {
        var customerId = site.Id;
        var (fs, te) = KsaPeriod.Bounds(from, to);
        var tanks = await db.SiteTanks.Where(x => x.CustomerId == customerId).OrderBy(x => x.Name).ToListAsync();
        var ids = tanks.Select(x => x.Id).ToList();
        var all = await db.TankMovements.Where(m => ids.Contains(m.TankId)).OrderBy(m => m.Seq).ToListAsync();
        bool In(TankMovement m) => (fs == null || m.At >= fs) && (te == null || m.At < te);
        var rows = all.Where(In).ToList();
        var tripIds = rows.Where(m => m.TripId != null).Select(m => m.TripId!.Value).Distinct().ToList();
        var trips = await db.Trips.Include(t => t.Deliveries).Where(t => tripIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id);
        var orderIds = trips.Values.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).Distinct().ToList();
        var orderNos = await db.Orders.Where(o => orderIds.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
        var perTank = tanks.Select(t =>
        {
            var mine = all.Where(m => m.TankId == t.Id).ToList();
            var period = mine.Where(In).ToList();
            var opening = mine.Where(m => fs != null && m.At < fs).Sum(m => m.Qty);
            decimal S(TankMovementKind k) => period.Where(m => m.Kind == k).Sum(m => m.Qty);
            var closing = opening + period.Sum(m => m.Qty);
            return new
            {
                t.Id, t.Name, t.Product, opening, received = S(TankMovementKind.Receipt), issued = -S(TankMovementKind.Issue),
                transfers = S(TankMovementKind.TransferIn) + S(TankMovementKind.TransferOut), counts = S(TankMovementKind.Count), closing,
                balanceNow = t.Balance, sensor = t.SensorReading,
                receipts = period.Where(m => m.Kind == TankMovementKind.Receipt).Select(m =>
                {
                    var tr = m.TripId is { } x ? trips.GetValueOrDefault(x) : null;
                    return new
                    {
                        m.At, m.Qty, m.TripId, tripNo = tr?.No, orderNo = tr?.OrderId is { } o ? orderNos.GetValueOrDefault(o) : null,
                        meterDelivered = tr is null || tr.Deliveries.Count == 0 || tr.Deliveries.Any(d => d.MeterAfter == null || d.MeterBefore == null) ? (decimal?)null : tr.Deliveries.Sum(d => d.MeterAfter!.Value - d.MeterBefore!.Value),
                        receiptQty = tr is null || tr.Deliveries.All(d => d.Received == null) ? (decimal?)null : tr.Deliveries.Sum(d => d.Received ?? 0),
                        receiptNo = tr is null ? null : string.Join("، ", tr.Deliveries.Select(d => d.ReceiptNo).Where(n => !string.IsNullOrWhiteSpace(n))),
                    };
                }),
            };
        }).ToList();
        var issues = rows.Where(m => m.Kind == TankMovementKind.Issue).ToList();
        // direct fueling from the tanker (approved trips): consumption of the equipment, never in a tank balance
        var directTrips = await db.Trips.Include(t => t.Deliveries).Where(t => t.CustomerId == customerId && t.Status == TripStatus.Approved
            && t.Deliveries.Any(d => d.Equipment != null && d.SubmittedAt != null && (fs == null || d.SubmittedAt >= fs) && (te == null || d.SubmittedAt < te))).ToListAsync();
        var direct = directTrips.SelectMany(t => t.Deliveries.Where(d => DirectFuel.IsEquipment(d) && d.SubmittedAt is { } at && (fs == null || at >= fs) && (te == null || at < te))
            .Select(d => new Fill(d.Id, "direct", null, t.Id, t.No, d.SubmittedAt!.Value, DirectFuel.Qty(d), d.EquipmentMeter, d.Operator ?? d.RecipientName, d.ReceiptNo, d.Equipment!.Trim()))).ToList();
        var fills = issues.Select(m => new Fill(m.Id, "tank", m.TankId, null, null, m.At, -m.Qty, m.EquipmentMeter, m.ReceivedBy, m.Ref, m.Equipment ?? "بدون معدة", m.Note, m.EquipmentId))
            .Concat(direct).ToList();
        // registered equipment (by id or by name: the name is the join key, for tank issues and direct fueling alike) adds its code, type, norm, rate and anomalies
        var eqNames = fills.Select(m => m.Equipment).Distinct().ToList();
        var eqIds = fills.Where(m => m.EquipmentId != null).Select(m => m.EquipmentId!.Value).Distinct().ToList();
        var register = await db.EquipmentRegister.Where(e => eqIds.Contains(e.Id) || eqNames.Contains(e.Name)).ToListAsync();
        var equipment = fills.GroupBy(m => m.Equipment).Select(g =>
        {
            var reg = register.FirstOrDefault(e => e.Name == g.Key) ?? register.FirstOrDefault(e => g.Any(m => m.EquipmentId == e.Id));
            var an = reg is null ? null : EquipmentRules.Analyse(g.Select(m => new EquipmentRules.Reading(m.Id, m.At, m.Liters, m.Meter, m.TankId, m.By, m.Ref, m.Note)), EquipmentUsage.Norm(reg));
            var metered = g.Where(m => m.Meter != null).OrderBy(m => m.At).ToList();
            decimal? span = metered.Count >= 2 ? metered[^1].Meter - metered[0].Meter : null;
            // litres after the first reading cover the span (the first fill is before the measured period)
            var spanLiters = metered.Count >= 2 ? metered.Skip(1).Sum(m => m.Liters) : 0;
            return new
            {
                equipment = g.Key, liters = g.Sum(m => m.Liters), times = g.Count(), last = g.Max(m => m.At),
                fromTank = g.Where(m => m.Source == "tank").Sum(m => m.Liters), direct = g.Where(m => m.Source == "direct").Sum(m => m.Liters),
                meterFrom = metered.FirstOrDefault()?.Meter, meterTo = metered.LastOrDefault()?.Meter, meterSpan = span,
                litersPerUnit = span is > 0 ? Math.Round(spanLiters / span.Value, 2) : (decimal?)null,
                registered = reg is null ? null : new { reg.Id, reg.Code, reg.Type, meterType = reg.MeterType, rateUnit = EquipmentRules.RateUnit(reg.MeterType), norm = an!.Norm, rate = an.Rate, anomalies = an.Anomalies,
                    anomalyList = an.Intervals.Where(x => x.Anomaly != null).Select(x => new { x.IssueId, x.At, x.Anomaly, code = x.AnomalyCode }) },
                issues = g.OrderBy(m => m.At).Select(m => new { m.Id, source = m.Source, sourceLabel = m.Source == "direct" ? "تزويد مباشر من الصهريج" : "صرف من خزان", m.TankId, m.TripId, m.TripNo,
                    m.At, liters = m.Liters, equipmentMeter = m.Meter, receivedBy = m.By, @ref = m.Ref, note = m.Note }),
            };
        }).OrderByDescending(x => x.liters).ToList();
        return new
        {
            site = new { site.Id, site.Name, site.Site }, from, to,
            totals = new { received = perTank.Sum(x => x.received), issued = perTank.Sum(x => x.issued), direct = direct.Sum(x => x.Liters), consumed = fills.Sum(x => x.Liters),
                closing = perTank.Sum(x => x.closing), withoutEquipment = issues.Where(m => m.Equipment == null).Sum(m => -m.Qty) },
            tanks = perTank, equipment,
        };
    }

    private sealed record Fill(Guid Id, string Source, Guid? TankId, Guid? TripId, string? TripNo, DateTimeOffset At, decimal Liters, decimal? Meter, string? By, string? Ref, string Equipment, string? Note = null, Guid? EquipmentId = null);
}
