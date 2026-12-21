using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record YardInput([Required, StringLength(20)] string Code, [Required, StringLength(120)] string Name, [StringLength(80)] string? City, [StringLength(300)] string? Address, [StringLength(500)] string? Note, bool IsActive = true);
public record ZoneInput(Guid YardId, [Required, StringLength(20)] string Code, [Required, StringLength(120)] string Name, ZoneKind Kind, [Range(0, 1_000_000)] int Capacity, bool IsActive = true);
public record StorageContractInput(Guid CustomerId, Guid? YardId, DateOnly From, DateOnly? To, [Range(0, 365)] int PaymentDays, [Required, MinLength(1), MaxLength(5)] List<StorageRate> Rates,
    [Range(0, 1)] decimal? VatRate, [StringLength(1000)] string? Note);
public record ContractStatusInput([RegularExpression("^(Active|Ended)$")] string Status, [StringLength(500)] string? Note);
public record GateInInput([Required, StringLength(40)] string Ref, StorageUnit Unit, [Range(0.001, 1_000_000)] decimal Qty, [StringLength(300)] string? Description, Guid CustomerId, Guid? ContractId,
    Guid YardId, Guid? ZoneId, [StringLength(20)] string? Slot, DateTimeOffset? At, ItemCondition Condition, bool Full, [StringLength(30)] string? Seal,
    Guid? VehicleId, [StringLength(20)] string? Plate, Guid? DriverId, [StringLength(100)] string? DriverName, Guid? TripId, Guid? ShipmentId, Guid? ClearanceTxnId, [StringLength(500)] string? Note);
public record GateOutInput(DateTimeOffset? At, ItemCondition Condition, Guid? VehicleId, [StringLength(20)] string? Plate, Guid? DriverId, [StringLength(100)] string? DriverName, Guid? TripId, [StringLength(500)] string? Note);
public record YardMoveInput(Guid ZoneId, [StringLength(20)] string? Slot, [StringLength(500)] string? Note);
public record BillingRunInput(DateOnly To, Guid? CustomerId, [StringLength(500)] string? Note);

/// <summary>
/// «ساحات التخزين» (docs/TRADE.md): yards with zones and their capacity; storage contracts of customers (rate per day per unit after free days,
/// handling in / out); gate-in and gate-out with the condition, truck and driver (photos as files); transfers between zones; the inventory per
/// customer; the storage fee and the periodic billing run (draft «فاتورة تخزين» per customer that bills each item up to a day, once).
/// Yards: View reads, Edit records; activating a contract and issuing invoices need «الاعتماد: تعديل» too.
/// </summary>
[ApiController, Route("api/yards"), Module(Modules.Yards)]
public class YardsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, TradeInvoiceService invoices) : ControllerBase
{
    private async Task<Actor> Need(PermissionLevel l) { var a = await actor.GetAsync(); a.Require(Section.Yards, l); return a; }
    private static string? C(string? s, int max = 500) => TradeNames.Clean(s, max);
    private static DateOnly Day(DateTimeOffset t) => DateOnly.FromDateTime(Ksa.Of(t));

    // ───────────── yards and zones ─────────────

    [HttpGet("yards")]
    public async Task<IActionResult> Yards()
    {
        await Need(PermissionLevel.View);
        var yards = await db.Set<Yard>().OrderBy(y => y.Code).ToListAsync();
        var zones = await db.Set<YardZone>().OrderBy(z => z.Code).ToListAsync();
        var used = await UsedAsync();
        return Ok(yards.Select(y =>
        {
            var zs = zones.Where(z => z.YardId == y.Id).Select(z => ZoneView(z, used)).ToList();
            var cap = zones.Where(z => z.YardId == y.Id && z.IsActive).Sum(z => z.Capacity);
            var u = zones.Where(z => z.YardId == y.Id).Sum(z => used.GetValueOrDefault(z.Id));
            return new { y.Id, y.Code, y.Name, y.City, y.Address, y.Note, y.IsActive, capacity = cap, used = u, occupancyPct = cap == 0 ? 0 : Math.Round(u * 100 / cap, 1), zones = zs };
        }));
    }

    private async Task<Dictionary<Guid, decimal>> UsedAsync()
    {
        var items = await db.Set<YardItem>().Where(i => i.Status == YardItemStatus.InYard && i.ZoneId != null).Select(i => new { i.ZoneId, i.Unit, i.Qty }).ToListAsync();
        return items.GroupBy(i => i.ZoneId!.Value).ToDictionary(g => g.Key, g => g.Sum(i => StorageRules.Slots(i.Unit, i.Qty)));
    }

    private static object ZoneView(YardZone z, Dictionary<Guid, decimal> used)
    {
        var u = used.GetValueOrDefault(z.Id);
        return new { z.Id, z.YardId, z.Code, z.Name, z.Kind, z.Capacity, z.IsActive, used = u, free = Math.Max(0, z.Capacity - u), occupancyPct = z.Capacity == 0 ? 0 : Math.Round(u * 100 / z.Capacity, 1) };
    }

    [HttpPost("yards")]
    public Task<IActionResult> AddYard(YardInput i) => SaveYard(null, i);

    [HttpPut("yards/{id:guid}")]
    public Task<IActionResult> EditYard(Guid id, YardInput i) => SaveYard(id, i);

    private async Task<IActionResult> SaveYard(Guid? id, YardInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var code = i.Code.Trim().ToUpperInvariant();
        if (await db.Set<Yard>().AnyAsync(y => y.Code == code && y.Id != id)) throw new DomainException($"رمز الساحة {code} مستخدم.");
        var y = id is { } v ? await db.Set<Yard>().FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("الساحة") : new Yard();
        if (!i.IsActive && y.IsActive && id != null && await db.Set<YardItem>().AnyAsync(x => x.YardId == y.Id && x.Status == YardItemStatus.InYard)) throw new DomainException("في الساحة مخزون؛ أخرجه قبل إيقافها.");
        y.Code = code; y.Name = i.Name.Trim(); y.City = C(i.City, 80); y.Address = C(i.Address, 300); y.Note = C(i.Note); y.IsActive = i.IsActive;
        if (id is null) db.Set<Yard>().Add(y);
        audit.Write(a, "yard", y.Id, id is null ? "ساحة جديدة" : "تعديل الساحة", $"{y.Code} · {y.Name}");
        await db.SaveChangesAsync();
        return Ok(new { y.Id, y.Code, y.Name });
    }

    [HttpPost("zones")]
    public Task<IActionResult> AddZone(ZoneInput i) => SaveZone(null, i);

    [HttpPut("zones/{id:guid}")]
    public Task<IActionResult> EditZone(Guid id, ZoneInput i) => SaveZone(id, i);

    private async Task<IActionResult> SaveZone(Guid? id, ZoneInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var yard = await db.Set<Yard>().FirstOrDefaultAsync(y => y.Id == i.YardId) ?? throw new NotFoundException("الساحة");
        var code = i.Code.Trim().ToUpperInvariant();
        if (await db.Set<YardZone>().AnyAsync(z => z.YardId == yard.Id && z.Code == code && z.Id != id)) throw new DomainException($"رمز المنطقة {code} مستخدم في الساحة.");
        var z = id is { } v ? await db.Set<YardZone>().FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("المنطقة") : new YardZone();
        if (id != null && z.YardId != yard.Id && await db.Set<YardItem>().AnyAsync(x => x.ZoneId == z.Id && x.Status == YardItemStatus.InYard)) throw new DomainException("في المنطقة مخزون؛ لا تُنقل لساحة أخرى.");
        var used = id is null ? 0 : (await UsedAsync()).GetValueOrDefault(z.Id);
        if (i.Capacity < used) throw new DomainException($"السعة أقل من المشغول حاليًا ({used:0.##}).");
        z.YardId = yard.Id; z.Code = code; z.Name = i.Name.Trim(); z.Kind = i.Kind; z.Capacity = i.Capacity; z.IsActive = i.IsActive;
        if (id is null) db.Set<YardZone>().Add(z);
        audit.Write(a, "yard", yard.Id, id is null ? "منطقة جديدة" : "تعديل المنطقة", $"{yard.Code} · {z.Code} · السعة {z.Capacity}");
        await db.SaveChangesAsync();
        return Ok(new { z.Id, z.Code, z.Name });
    }

    // ───────────── storage contracts ─────────────

    private static object ContractView(StorageContract c, Dictionary<Guid, string> yards) => new
    {
        c.Id, c.No, c.CustomerId, c.CustomerName, c.YardId, yard = c.YardId is { } y ? yards.GetValueOrDefault(y) : null, c.From, c.To, c.PaymentDays, c.Status,
        statusLabel = c.Status switch { StorageContractStatus.Draft => "مسودة", StorageContractStatus.Active => "سارٍ", _ => "منتهٍ" },
        rates = c.Rates.Select(r => new { r.Unit, unitLabel = StorageRules.UnitLabel(r.Unit), r.PerDay, r.FreeDays, r.HandlingIn, r.HandlingOut }), c.VatRate, c.Note, c.CreatedAt, c.ActivatedAt,
    };

    private async Task<Dictionary<Guid, string>> YardNamesAsync() => await db.Set<Yard>().ToDictionaryAsync(y => y.Id, y => y.Name);

    [HttpGet("contracts")]
    public async Task<IActionResult> Contracts([FromQuery] StorageContractStatus? status, [FromQuery] Guid? customerId)
    {
        await Need(PermissionLevel.View);
        var q = db.Set<StorageContract>().AsQueryable();
        if (status is { } s) q = q.Where(x => x.Status == s);
        if (customerId is { } c) q = q.Where(x => x.CustomerId == c);
        var rows = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var yards = await YardNamesAsync();
        return Ok(rows.Select(r => ContractView(r, yards)));
    }

    [HttpGet("contracts/{id:guid}")]
    public async Task<IActionResult> Contract(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var c = await db.Set<StorageContract>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("عقد التخزين");
        var items = await db.Set<YardItem>().Where(i => i.ContractId == id).OrderByDescending(i => i.GateInAt).Take(200)
            .Select(i => new { i.Id, i.No, i.Ref, i.Unit, i.Qty, i.Status, i.GateInAt, i.GateOutAt, i.BilledThrough }).ToListAsync();
        return Ok(new
        {
            contract = ContractView(c, await YardNamesAsync()), items,
            can = new { edit = a.Can(Section.Yards, PermissionLevel.Edit) && c.Status == StorageContractStatus.Draft, approve = TradeAccess.CanApprove(a, Section.Yards), end = a.Can(Section.Yards, PermissionLevel.Edit) && c.Status == StorageContractStatus.Active },
        });
    }

    [HttpPost("contracts")]
    public Task<IActionResult> AddContract(StorageContractInput i) => SaveContract(null, i);

    [HttpPut("contracts/{id:guid}")]
    public Task<IActionResult> EditContract(Guid id, StorageContractInput i) => SaveContract(id, i);

    private async Task<IActionResult> SaveContract(Guid? id, StorageContractInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var cust = await db.Customers.FirstOrDefaultAsync(c => c.Id == i.CustomerId) ?? throw new NotFoundException("العميل");
        if (i.YardId is { } yid && !await db.Set<Yard>().AnyAsync(y => y.Id == yid)) throw new NotFoundException("الساحة");
        if (i.To is { } to && to < i.From) throw new DomainException("نهاية العقد قبل بدايته.");
        if (i.Rates.GroupBy(r => r.Unit).Any(g => g.Count() > 1)) throw new DomainException("وحدة مكررة في أسعار العقد.");
        if (i.Rates.Any(r => r.PerDay < 0 || r.HandlingIn < 0 || r.HandlingOut < 0 || r.FreeDays < 0 || r.FreeDays > 365)) throw new DomainException("سعر أو أيام سماح غير صحيحة.");
        var c = id is { } v ? await db.Set<StorageContract>().FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("عقد التخزين") : new StorageContract { No = await DocNumbers.NextAsync(db, "SC"), CreatedBy = a.UserId };
        if (c.Status != StorageContractStatus.Draft) throw new DomainException($"العقد {c.No} معتمد؛ لا يُعدّل (أنهه وأنشئ عقدًا جديدًا).");
        c.CustomerId = cust.Id; c.CustomerName = cust.Name; c.YardId = i.YardId; c.From = i.From; c.To = i.To; c.PaymentDays = i.PaymentDays;
        c.Rates = i.Rates.Select(r => new StorageRate { Unit = r.Unit, PerDay = TradeMath.Round(r.PerDay), FreeDays = r.FreeDays, HandlingIn = TradeMath.Round(r.HandlingIn), HandlingOut = TradeMath.Round(r.HandlingOut) }).ToList();
        c.VatRate = i.VatRate ?? (await CompanySettings.GetAsync(db)).VatRate; c.Note = C(i.Note, 1000);
        if (id is null) db.Set<StorageContract>().Add(c);
        audit.Write(a, "storagecontract", c.Id, id is null ? "عقد تخزين جديد" : "تعديل عقد التخزين", $"{c.No} · {cust.Name} · " + string.Join("، ", c.Rates.Select(r => $"{StorageRules.UnitLabel(r.Unit)} {r.PerDay:0.##}/يوم بعد {r.FreeDays} يوم")));
        await db.SaveChangesAsync();
        return Ok(new { c.Id, c.No });
    }

    /// <summary>Activates a draft (approval; one active contract per customer and yard) or ends an active contract.</summary>
    [HttpPost("contracts/{id:guid}/status")]
    public async Task<IActionResult> ContractStatus(Guid id, ContractStatusInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var c = await db.Set<StorageContract>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("عقد التخزين");
        if (i.Status == "Active")
        {
            TradeAccess.Approve(a, Section.Yards);
            if (c.Status != StorageContractStatus.Draft) throw new DomainException("يُعتمد العقد وهو مسودة.");
            if (await db.Set<StorageContract>().AnyAsync(x => x.Id != id && x.CustomerId == c.CustomerId && x.YardId == c.YardId && x.Status == StorageContractStatus.Active))
                throw new DomainException("للعميل عقد سارٍ لنفس الساحة؛ أنهه أولًا.");
            c.Status = StorageContractStatus.Active; c.ActivatedAt = DateTimeOffset.UtcNow; c.ActivatedBy = a.UserId;
        }
        else
        {
            if (c.Status != StorageContractStatus.Active) throw new DomainException("يُنهى العقد وهو سارٍ.");
            c.Status = StorageContractStatus.Ended; c.To ??= TradeNames.Today(await CompanySettings.GetAsync(db));
        }
        audit.Write(a, "storagecontract", c.Id, i.Status == "Active" ? "اعتماد عقد التخزين" : "إنهاء عقد التخزين", $"{c.No} · {c.CustomerName}" + (i.Note is null ? "" : $" — {i.Note.Trim()}"));
        await db.SaveChangesAsync();
        return Ok(new { c.Id, c.No, c.Status });
    }

    // ───────────── inventory, gate-in / out, moves ─────────────

    private async Task<List<object>> ItemViews(List<YardItem> rows, DateOnly today)
    {
        var yards = await YardNamesAsync();
        var zIds = rows.Where(r => r.ZoneId != null).Select(r => r.ZoneId!.Value).Distinct().ToList();
        var zones = await db.Set<YardZone>().Where(z => zIds.Contains(z.Id)).ToDictionaryAsync(z => z.Id, z => z.Code + " · " + z.Name);
        var cIds = rows.Where(r => r.ContractId != null).Select(r => r.ContractId!.Value).Distinct().ToList();
        var contracts = await db.Set<StorageContract>().Where(c => cIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        return rows.Select(r =>
        {
            var inDay = Day(r.GateInAt); var end = r.GateOutAt is { } o ? Day(o) : today;
            var rate = StorageRules.RateFor(r.ContractId is { } ci ? contracts.GetValueOrDefault(ci) : null, r.Unit);
            var fromDay = r.BilledThrough is { } b ? b.AddDays(1) : inDay;
            var accrued = rate is null || fromDay > end ? 0 : StorageRules.Fee(rate.PerDay, r.Qty, StorageRules.ChargeableDays(inDay, r.GateOutAt is { } oo ? Day(oo) : null, rate.FreeDays, fromDay, end));
            return (object)new
            {
                r.Id, r.No, r.Ref, r.Unit, unitLabel = StorageRules.UnitLabel(r.Unit), r.Qty, r.Description, r.CustomerId, r.CustomerName, r.ContractId,
                contractNo = r.ContractId is { } c2 && contracts.TryGetValue(c2, out var cc) ? cc.No : null, r.YardId, yard = yards.GetValueOrDefault(r.YardId), r.ZoneId,
                zone = r.ZoneId is { } z && zones.TryGetValue(z, out var zn) ? zn : null, r.Slot, r.Status, statusLabel = r.Status == YardItemStatus.InYard ? "في الساحة" : "خرج",
                r.GateInAt, r.GateOutAt, r.InCondition, r.OutCondition, r.Full, r.Seal, r.ShipmentId, r.ClearanceTxnId, r.BilledThrough, r.Note,
                daysStored = StorageRules.DaysStored(inDay, end), freeDays = rate?.FreeDays, freeUntil = rate is null ? (DateOnly?)null : inDay.AddDays(rate.FreeDays - 1),
                perDay = rate?.PerDay, unbilledStorage = accrued, noRate = rate is null,
            };
        }).ToList();
    }

    [HttpGet("items")]
    public async Task<IActionResult> Items([FromQuery] YardItemStatus? status, [FromQuery] Guid? yardId, [FromQuery] Guid? zoneId, [FromQuery] Guid? customerId, [FromQuery] string? q)
    {
        await Need(PermissionLevel.View);
        var qq = db.Set<YardItem>().AsQueryable();
        if (status is { } s) qq = qq.Where(x => x.Status == s);
        if (yardId is { } y) qq = qq.Where(x => x.YardId == y);
        if (zoneId is { } z) qq = qq.Where(x => x.ZoneId == z);
        if (customerId is { } c) qq = qq.Where(x => x.CustomerId == c);
        if (!string.IsNullOrWhiteSpace(q)) { var t = q.Trim().ToUpperInvariant(); qq = qq.Where(x => x.No.Contains(t) || x.Ref.Contains(t) || x.CustomerName.Contains(q.Trim())); }
        var rows = await qq.OrderByDescending(x => x.GateInAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var today = TradeNames.Today(await CompanySettings.GetAsync(db));
        var counts = new { inYard = await db.Set<YardItem>().CountAsync(x => x.Status == YardItemStatus.InYard), outYard = await db.Set<YardItem>().CountAsync(x => x.Status == YardItemStatus.Out) };
        return Ok(new { counts, rows = await ItemViews(rows, today) });
    }

    [HttpGet("items/{id:guid}")]
    public async Task<IActionResult> Item(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var it = await db.Set<YardItem>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المخزون");
        return Ok(await ItemDetailAsync(a, it));
    }

    private async Task<object> ItemDetailAsync(Actor a, YardItem it)
    {
        var today = TradeNames.Today(await CompanySettings.GetAsync(db));
        var moves = await db.Set<YardMove>().Where(m => m.ItemId == it.Id).OrderBy(m => m.At).ToListAsync();
        var zIds = moves.SelectMany(m => new[] { m.FromZoneId, m.ToZoneId }).Where(z => z != null).Select(z => z!.Value).Distinct().ToList();
        var zones = await db.Set<YardZone>().Where(z => zIds.Contains(z.Id)).ToDictionaryAsync(z => z.Id, z => z.Code);
        var users = await TradeNames.UsersAsync(db, moves.Select(m => (Guid?)m.ByUserId));
        var invs = (await db.Set<TradeInvoice>().Where(i => i.Module == Modules.Yards && i.SourceIds.Contains(it.CustomerId)).OrderByDescending(i => i.Date).Take(50).ToListAsync())
            .Where(i => i.Lines.Any(l => l.RefId == it.Id)).Select(i => new { i.Id, i.No, i.Status, statusLabel = TradeInvoiceService.StatusLabel(i.Status), i.Date,
                lines = i.Lines.Where(l => l.RefId == it.Id).Select(l => new { l.ServiceType, l.Description, l.From, l.To, l.Days, l.Net }) });
        return new
        {
            item = (await ItemViews([it], today))[0],
            moves = moves.Select(m => new
            {
                m.Id, m.Type, typeLabel = m.Type switch { YardMoveType.GateIn => "دخول", YardMoveType.Transfer => "نقل بين المناطق", _ => "خروج" }, m.At,
                from = m.FromZoneId is { } f ? zones.GetValueOrDefault(f) : null, to = m.ToZoneId is { } t ? zones.GetValueOrDefault(t) : null, m.Slot, m.Condition, m.Plate, m.DriverName, m.TripId, m.Note,
                by = TradeNames.Of(users, m.ByUserId),
            }),
            invoices = invs,
            files = await TradeController.FilesAsync(db, "yarditem", [it.Id]),
            can = new { edit = a.Can(Section.Yards, PermissionLevel.Edit) && it.Status == YardItemStatus.InYard },
        };
    }

    private async Task<(string? Plate, string? Driver)> GateCrewAsync(Guid? vehicleId, string? plate, Guid? driverId, string? driverName, Guid? tripId)
    {
        if (vehicleId is { } v) plate = (await db.Vehicles.FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("الشاحنة")).Plate;
        if (driverId is { } d) driverName = (await db.Drivers.FirstOrDefaultAsync(x => x.Id == d) ?? throw new NotFoundException("السائق")).Name;
        if (tripId is { } t && !await db.Trips.AnyAsync(x => x.Id == t)) throw new NotFoundException("الرحلة");
        return (C(plate, 20)?.ToUpperInvariant(), C(driverName, 100));
    }

    private async Task CheckZoneAsync(Guid yardId, Guid zoneId, StorageUnit unit, decimal qty, Guid? exceptItem)
    {
        var z = await db.Set<YardZone>().FirstOrDefaultAsync(x => x.Id == zoneId) ?? throw new NotFoundException("المنطقة");
        if (z.YardId != yardId) throw new DomainException("المنطقة ليست في هذه الساحة.");
        if (!z.IsActive) throw new DomainException($"المنطقة {z.Code} موقوفة.");
        var items = await db.Set<YardItem>().Where(i => i.ZoneId == zoneId && i.Status == YardItemStatus.InYard && i.Id != exceptItem).Select(i => new { i.Unit, i.Qty }).ToListAsync();
        var used = items.Sum(i => StorageRules.Slots(i.Unit, i.Qty));
        if (used + StorageRules.Slots(unit, qty) > z.Capacity) throw new DomainException($"المنطقة {z.Code} ممتلئة: المتاح {Math.Max(0, z.Capacity - used):0.##} من {z.Capacity}.");
    }

    /// <summary>Gate-in: the item enters a yard (zone within capacity), under the customer's active contract for that yard (or a general one).</summary>
    [HttpPost("gate-in")]
    public async Task<IActionResult> GateIn(GateInInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var cust = await db.Customers.FirstOrDefaultAsync(c => c.Id == i.CustomerId) ?? throw new NotFoundException("العميل");
        var yard = await db.Set<Yard>().FirstOrDefaultAsync(y => y.Id == i.YardId) ?? throw new NotFoundException("الساحة");
        if (!yard.IsActive) throw new DomainException($"الساحة {yard.Name} موقوفة.");
        var at = i.At ?? DateTimeOffset.UtcNow;
        if (at > DateTimeOffset.UtcNow.AddMinutes(5)) throw new DomainException("وقت الدخول في المستقبل.");
        var qty = i.Unit is StorageUnit.Container20 or StorageUnit.Container40 ? 1 : i.Qty;
        var reff = i.Ref.Trim().ToUpperInvariant();
        if (await db.Set<YardItem>().AnyAsync(x => x.Ref == reff && x.Status == YardItemStatus.InYard)) throw new DomainException($"{reff} في الساحة بالفعل.");
        StorageContract? contract;
        if (i.ContractId is { } cid)
        {
            contract = await db.Set<StorageContract>().FirstOrDefaultAsync(c => c.Id == cid) ?? throw new NotFoundException("عقد التخزين");
            if (contract.CustomerId != cust.Id) throw new DomainException("العقد ليس لهذا العميل.");
            if (contract.Status != StorageContractStatus.Active) throw new DomainException($"العقد {contract.No} غير سارٍ.");
        }
        else
            contract = await db.Set<StorageContract>().Where(c => c.CustomerId == cust.Id && c.Status == StorageContractStatus.Active && (c.YardId == yard.Id || c.YardId == null))
                .OrderBy(c => c.YardId == null).FirstOrDefaultAsync();
        if (i.ZoneId is { } zid) await CheckZoneAsync(yard.Id, zid, i.Unit, qty, null);
        if (i.ShipmentId is { } sid && !await db.Set<Shipment>().AnyAsync(s => s.Id == sid)) throw new NotFoundException("الشحنة");
        if (i.ClearanceTxnId is { } tid && !await db.Set<ClearanceTxn>().AnyAsync(s => s.Id == tid)) throw new NotFoundException("معاملة التخليص");
        var (plate, driver) = await GateCrewAsync(i.VehicleId, i.Plate, i.DriverId, i.DriverName, i.TripId);
        var it = new YardItem
        {
            No = await DocNumbers.NextAsync(db, "YD"), Ref = reff, Unit = i.Unit, Qty = qty, Description = C(i.Description, 300), CustomerId = cust.Id, CustomerName = cust.Name, ContractId = contract?.Id,
            YardId = yard.Id, ZoneId = i.ZoneId, Slot = C(i.Slot, 20), GateInAt = at, InCondition = i.Condition, Full = i.Full, Seal = C(i.Seal, 30), ShipmentId = i.ShipmentId, ClearanceTxnId = i.ClearanceTxnId,
            Note = C(i.Note), CreatedBy = a.UserId,
        };
        db.Set<YardItem>().Add(it);
        db.Set<YardMove>().Add(new YardMove { ItemId = it.Id, Type = YardMoveType.GateIn, At = at, ToZoneId = i.ZoneId, Slot = it.Slot, Condition = i.Condition, VehicleId = i.VehicleId, Plate = plate, DriverId = i.DriverId, DriverName = driver, TripId = i.TripId, Note = C(i.Note), ByUserId = a.UserId });
        audit.Write(a, "yarditem", it.Id, "دخول الساحة", $"{it.No} · {reff} · {StorageRules.UnitLabel(i.Unit)} × {qty:0.###} · {cust.Name} · {yard.Name}" + (i.Condition == ItemCondition.Damaged ? " · تالف" : "") + (contract is null ? " · بلا عقد" : $" · {contract.No}"));
        await db.SaveChangesAsync();
        return Ok(await ItemDetailAsync(a, it));
    }

    [HttpPost("items/{id:guid}/gate-out")]
    public async Task<IActionResult> GateOut(Guid id, GateOutInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var it = await db.Set<YardItem>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المخزون");
        if (it.Status != YardItemStatus.InYard) throw new DomainException($"{it.Ref} خرج من الساحة.");
        var at = i.At ?? DateTimeOffset.UtcNow;
        if (at < it.GateInAt) throw new DomainException("وقت الخروج قبل الدخول.");
        if (at > DateTimeOffset.UtcNow.AddMinutes(5)) throw new DomainException("وقت الخروج في المستقبل.");
        if (it.BilledThrough is { } b && Day(at) < b) throw new DomainException($"التخزين مفوتر حتى {b:yyyy-MM-dd}؛ لا يكون الخروج قبله.");
        var (plate, driver) = await GateCrewAsync(i.VehicleId, i.Plate, i.DriverId, i.DriverName, i.TripId);
        it.Status = YardItemStatus.Out; it.GateOutAt = at; it.OutCondition = i.Condition;
        db.Set<YardMove>().Add(new YardMove { ItemId = it.Id, Type = YardMoveType.GateOut, At = at, FromZoneId = it.ZoneId, Slot = it.Slot, Condition = i.Condition, VehicleId = i.VehicleId, Plate = plate, DriverId = i.DriverId, DriverName = driver, TripId = i.TripId, Note = C(i.Note), ByUserId = a.UserId });
        audit.Write(a, "yarditem", it.Id, "خروج من الساحة", $"{it.No} · {it.Ref} · {StorageRules.DaysStored(Day(it.GateInAt), Day(at))} يوم" + (i.Condition == ItemCondition.Damaged ? " · تالف" : ""));
        await db.SaveChangesAsync();
        return Ok(await ItemDetailAsync(a, it));
    }

    [HttpPost("items/{id:guid}/move")]
    public async Task<IActionResult> Move(Guid id, YardMoveInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var it = await db.Set<YardItem>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المخزون");
        if (it.Status != YardItemStatus.InYard) throw new DomainException($"{it.Ref} خرج من الساحة.");
        if (it.ZoneId == i.ZoneId && it.Slot == C(i.Slot, 20)) throw new DomainException("نفس المكان.");
        await CheckZoneAsync(it.YardId, i.ZoneId, it.Unit, it.Qty, it.Id);
        db.Set<YardMove>().Add(new YardMove { ItemId = it.Id, Type = YardMoveType.Transfer, At = DateTimeOffset.UtcNow, FromZoneId = it.ZoneId, ToZoneId = i.ZoneId, Slot = C(i.Slot, 20), Note = C(i.Note), ByUserId = a.UserId });
        it.ZoneId = i.ZoneId; it.Slot = C(i.Slot, 20);
        audit.Write(a, "yarditem", it.Id, "نقل بين المناطق", $"{it.No} · {it.Ref}");
        await db.SaveChangesAsync();
        return Ok(await ItemDetailAsync(a, it));
    }

    // ───────────── billing ─────────────

    private record Bill(YardItem Item, StorageContract Contract, List<TradeInvoiceLine> Lines, DateOnly? NewBilledThrough, bool In, bool Out);

    /// <summary>
    /// What a billing run up to <paramref name="to"/> bills, per item: handling in (once), storage from the day after «billed through» (or the gate-in day)
    /// to the earlier of the run day and the gate-out day, the free days counted from the gate-in day; handling out (once, after the gate-out).
    /// Items without a contract rate are listed as «بلا سعر» and skipped.
    /// </summary>
    private async Task<(List<Bill> Bills, List<YardItem> NoRate)> PlanAsync(DateOnly to, Guid? customerId)
    {
        var toEnd = new DateTimeOffset(to.ToDateTime(TimeOnly.MaxValue), TimeSpan.FromHours(3));
        var q = db.Set<YardItem>().Where(i => i.GateInAt <= toEnd && (i.Status == YardItemStatus.InYard || i.BilledThrough == null || !i.OutHandlingBilled || !i.InHandlingBilled));
        if (customerId is { } c) q = q.Where(i => i.CustomerId == c);
        var items = await q.OrderBy(i => i.CustomerName).ThenBy(i => i.GateInAt).ToListAsync();
        var cIds = items.Where(i => i.ContractId != null).Select(i => i.ContractId!.Value).Distinct().ToList();
        var contracts = await db.Set<StorageContract>().Where(x => cIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id);
        var bills = new List<Bill>(); var noRate = new List<YardItem>();
        foreach (var it in items)
        {
            var ct = it.ContractId is { } ci ? contracts.GetValueOrDefault(ci) : null;
            var rate = StorageRules.RateFor(ct, it.Unit);
            if (ct is null || rate is null) { if (it.Status == YardItemStatus.InYard) noRate.Add(it); continue; }
            var lines = new List<TradeInvoiceLine>();
            var inDay = Day(it.GateInAt); DateOnly? outDay = it.GateOutAt is { } o ? Day(o) : null;
            var unit = StorageRules.UnitLabel(it.Unit);
            var inBill = !it.InHandlingBilled && rate.HandlingIn > 0;
            if (inBill) { var l = TradeMath.Line(0, "yards.handling-in", $"مناولة دخول {unit} — {it.Ref}", it.Qty, rate.HandlingIn, true, false, ct.VatRate); l.RefType = "yarditem"; l.RefId = it.Id; l.RefNo = it.No; lines.Add(l); }
            var from = it.BilledThrough is { } b ? b.AddDays(1) : inDay;
            var end = outDay is { } od && od < to ? od : to;
            DateOnly? newThrough = null;
            if (from <= end)
            {
                var days = StorageRules.ChargeableDays(inDay, outDay, rate.FreeDays, from, end);
                newThrough = end;
                if (days > 0)
                {
                    var l = TradeMath.Line(0, "yards.storage", $"تخزين {unit} — {it.Ref} من {from:yyyy-MM-dd} إلى {end:yyyy-MM-dd} ({days} يوم بعد {rate.FreeDays} يوم سماح)", it.Qty * days, rate.PerDay, true, false, ct.VatRate);
                    l.RefType = "yarditem"; l.RefId = it.Id; l.RefNo = it.No; l.From = from; l.To = end; l.Days = days; l.PrevBilledThrough = it.BilledThrough; lines.Add(l);
                }
            }
            var outBill = outDay is { } od2 && od2 <= to && !it.OutHandlingBilled && rate.HandlingOut > 0;
            if (outBill) { var l = TradeMath.Line(0, "yards.handling-out", $"مناولة خروج {unit} — {it.Ref}", it.Qty, rate.HandlingOut, true, false, ct.VatRate); l.RefType = "yarditem"; l.RefId = it.Id; l.RefNo = it.No; lines.Add(l); }
            if (lines.Count > 0 || newThrough != null) bills.Add(new Bill(it, ct, lines, newThrough, inBill, outBill));
        }
        return (bills, noRate);
    }

    [HttpGet("billing/preview")]
    public async Task<IActionResult> Preview([FromQuery] DateOnly to, [FromQuery] Guid? customerId)
    {
        await Need(PermissionLevel.View);
        var (bills, noRate) = await PlanAsync(to, customerId);
        return Ok(new
        {
            to,
            customers = bills.Where(b => b.Lines.Count > 0).GroupBy(b => new { b.Item.CustomerId, b.Item.CustomerName }).Select(g =>
            {
                var lines = g.SelectMany(b => b.Lines).ToList(); var (net, vat, _, total) = TradeMath.Totals(lines);
                return new { g.Key.CustomerId, customer = g.Key.CustomerName, items = g.Count(), net, vat, total, lines = lines.Select(l => new { l.ServiceType, l.Description, l.RefNo, l.Qty, l.Rate, l.Net, l.Vat, l.From, l.To, l.Days }) };
            }),
            noRate = noRate.Select(i => new { i.Id, i.No, i.Ref, i.CustomerName, unitLabel = StorageRules.UnitLabel(i.Unit) }),
        });
    }

    /// <summary>The billing run: one draft «فاتورة تخزين» per customer (per contract payment terms) up to the day; each item's storage is billed once (row locks).</summary>
    [HttpPost("billing/run")]
    public async Task<IActionResult> Run(BillingRunInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var c = await CompanySettings.GetAsync(db);
        if (i.To > TradeNames.Today(c)) throw new DomainException("لا يُفوتر التخزين لأيام لم تأتِ بعد.");
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres)
        {
            if (i.CustomerId is { } cu) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM yard_items WHERE customer_id = {cu} FOR UPDATE");
            else await db.Database.ExecuteSqlRawAsync("SELECT 1 FROM yard_items FOR UPDATE");
        }
        var (bills, _) = await PlanAsync(i.To, i.CustomerId);
        var made = new List<object>();
        foreach (var g in bills.GroupBy(b => b.Item.CustomerId))
        {
            var lines = g.SelectMany(b => b.Lines).ToList();
            foreach (var b in g) { if (b.NewBilledThrough is { } nb) b.Item.BilledThrough = nb; if (b.In) b.Item.InHandlingBilled = true; if (b.Out) b.Item.OutHandlingBilled = true; }
            if (lines.Count == 0) continue;
            var cust = await db.Customers.FirstAsync(x => x.Id == g.Key);
            var from = lines.Where(l => l.From != null).Select(l => l.From!.Value).DefaultIfEmpty(i.To).Min();
            var inv = await invoices.DraftAsync(a, Modules.Yards, cust, lines, "customer", [cust.Id], string.Join("، ", g.Select(b => b.Item.No).Distinct().Take(20)),
                g.Max(b => b.Contract.PaymentDays), from, i.To, C(i.Note));
            made.Add(new { inv.Id, inv.No, customer = cust.Name, inv.Total, items = g.Count() });
        }
        audit.Write(a, "yards", Guid.Empty, "تشغيل فوترة التخزين", $"حتى {i.To:yyyy-MM-dd} · {made.Count} فاتورة مسودة");
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(new { to = i.To, invoices = made });
    }

    // ───────────── reports ─────────────

    /// <summary>Yard reports by name: occupancy (per zone now), dwell (days in yard per item / customer), revenue (yard invoices by month and service), inventory (per customer now).</summary>
    [HttpGet("reports")]
    public async Task<IActionResult> Reports([FromQuery, Required, RegularExpression("^(occupancy|dwell|revenue|inventory)$")] string name, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? yardId)
    {
        await Need(PermissionLevel.View);
        var today = TradeNames.Today(await CompanySettings.GetAsync(db));
        switch (name)
        {
            case "occupancy":
            {
                var used = await UsedAsync();
                var yards = await YardNamesAsync();
                var zones = await db.Set<YardZone>().Where(z => yardId == null || z.YardId == yardId).OrderBy(z => z.Code).ToListAsync();
                var rows = zones.Select(z => new { yard = yards.GetValueOrDefault(z.YardId), z.Code, z.Name, z.Kind, z.Capacity, used = used.GetValueOrDefault(z.Id), free = Math.Max(0, z.Capacity - used.GetValueOrDefault(z.Id)), occupancyPct = z.Capacity == 0 ? 0 : Math.Round(used.GetValueOrDefault(z.Id) * 100 / z.Capacity, 1) }).ToList();
                var cap = rows.Sum(r => r.Capacity); var u = rows.Sum(r => r.used);
                return Ok(new { rows, total = new { capacity = cap, used = u, occupancyPct = cap == 0 ? 0 : Math.Round(u * 100 / cap, 1) } });
            }
            case "dwell":
            {
                var q = db.Set<YardItem>().AsQueryable();
                if (yardId is { } y) q = q.Where(x => x.YardId == y);
                var items = await q.ToListAsync();
                var f = from ?? today.AddDays(-90); var t = to ?? today;
                items = items.Where(x => Day(x.GateInAt) <= t && (x.GateOutAt is null || Day(x.GateOutAt.Value) >= f)).ToList();
                var rows = items.Select(x => new { x.Id, x.No, x.Ref, x.CustomerName, unitLabel = StorageRules.UnitLabel(x.Unit), x.GateInAt, x.GateOutAt, status = x.Status == YardItemStatus.InYard ? "في الساحة" : "خرج", days = StorageRules.DaysStored(Day(x.GateInAt), x.GateOutAt is { } o ? Day(o) : today) }).OrderByDescending(x => x.days).ToList();
                return Ok(new
                {
                    rows, avgDays = rows.Count == 0 ? 0 : Math.Round(rows.Average(r => r.days), 1),
                    byCustomer = rows.GroupBy(r => r.CustomerName).Select(g => new { customer = g.Key, items = g.Count(), avgDays = Math.Round(g.Average(r => r.days), 1), maxDays = g.Max(r => r.days) }).OrderByDescending(r => r.avgDays),
                    buckets = new[] { (0, 7, "حتى 7 أيام"), (8, 30, "8–30 يوم"), (31, 90, "31–90 يوم"), (91, int.MaxValue, "أكثر من 90 يوم") }.Select(b => new { label = b.Item3, count = rows.Count(r => r.days >= b.Item1 && r.days <= b.Item2) }),
                });
            }
            case "revenue":
            {
                var f = from ?? new DateOnly(today.Year, 1, 1); var t = to ?? today;
                var invs = await db.Set<TradeInvoice>().Where(i => i.Module == Modules.Yards && i.Status == TradeInvoiceStatus.Issued && i.Date >= f && i.Date <= t).ToListAsync();
                var lines = invs.SelectMany(i => i.Lines.Select(l => new { i.Date, i.CustomerName, l.ServiceType, l.Net, l.Vat })).ToList();
                string Svc(string s) => s switch { "yards.storage" => "تخزين", "yards.handling-in" => "مناولة دخول", "yards.handling-out" => "مناولة خروج", _ => "أخرى" };
                return Ok(new
                {
                    byMonth = lines.GroupBy(l => $"{l.Date:yyyy-MM}").OrderBy(g => g.Key).Select(g => new { month = g.Key, storage = g.Where(l => l.ServiceType == "yards.storage").Sum(l => l.Net), handling = g.Where(l => l.ServiceType != "yards.storage").Sum(l => l.Net), net = g.Sum(l => l.Net), vat = g.Sum(l => l.Vat) }),
                    byCustomer = lines.GroupBy(l => l.CustomerName).Select(g => new { customer = g.Key, net = g.Sum(l => l.Net), vat = g.Sum(l => l.Vat) }).OrderByDescending(x => x.net),
                    byService = lines.GroupBy(l => Svc(l.ServiceType)).Select(g => new { service = g.Key, net = g.Sum(l => l.Net) }),
                    invoices = invs.Select(i => new { i.Id, i.No, i.Date, i.CustomerName, i.Net, i.Vat, i.Total }),
                    total = new { net = lines.Sum(l => l.Net), vat = lines.Sum(l => l.Vat) },
                });
            }
            default:
            {
                var q = db.Set<YardItem>().Where(x => x.Status == YardItemStatus.InYard);
                if (yardId is { } y) q = q.Where(x => x.YardId == y);
                var rows = await ItemViews(await q.OrderBy(x => x.CustomerName).ThenBy(x => x.GateInAt).ToListAsync(), today);
                var items = await q.ToListAsync();
                return Ok(new
                {
                    byCustomer = items.GroupBy(x => new { x.CustomerId, x.CustomerName }).Select(g => new
                    {
                        g.Key.CustomerId, customer = g.Key.CustomerName, items = g.Count(), containers20 = g.Count(x => x.Unit == StorageUnit.Container20), containers40 = g.Count(x => x.Unit == StorageUnit.Container40),
                        pallets = g.Where(x => x.Unit == StorageUnit.Pallet).Sum(x => x.Qty), tons = g.Where(x => x.Unit == StorageUnit.Ton).Sum(x => x.Qty), units = g.Where(x => x.Unit == StorageUnit.Unit).Sum(x => x.Qty),
                        damaged = g.Count(x => x.InCondition == ItemCondition.Damaged),
                    }),
                    rows,
                });
            }
        }
    }
}
