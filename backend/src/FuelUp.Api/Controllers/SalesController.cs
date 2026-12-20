using System.ComponentModel.DataAnnotations;
using System.Globalization;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «المبيعات والعقود» (docs/LOGISTICS.md): carriers, customer contracts, tariffs and quotes. Sales: View to read, Sales: Edit to change;
// approving a quote needs Approve: Edit. Prices are hidden from users without Costs: View… except on sales pages, which are pricing by nature.

public record CarrierInput([Required, StringLength(150)] string Name, [StringLength(30)] string? CrNo, [StringLength(20)] string? VatNo, [StringLength(100)] string? ContactName,
    [StringLength(20)] string? Phone, [StringLength(120), EmailAddress] string? Email, [MaxLength(12)] List<string>? Services, bool Approved, [Range(0, 365)] int PaymentDays = 30,
    [StringLength(1000)] string? Notes = null, bool IsActive = true);
public record CarrierFleetInput([MaxLength(200)] List<Guid>? VehicleIds, [MaxLength(200)] List<Guid>? DriverIds);
public record ContractInput(Guid CustomerId, [Required, StringLength(150)] string Title, DateOnly From, DateOnly? To, [Range(0, 365)] int PaymentDays, ContractStatus Status,
    [StringLength(1000)] string? SupportTerms, [StringLength(1000)] string? Notes,
    /// <summary>«باقة»: N trips or N litres for a period at a price (BundleUnit null = none).</summary>
    BundleUnit? BundleUnit = null, [Range(typeof(decimal), "0", "100000000")] decimal? BundleQty = null, DateOnly? BundleFrom = null, DateOnly? BundleTo = null,
    [Range(typeof(decimal), "0", "1000000000")] decimal? BundlePrice = null,
    /// <summary>«حجز سعة أسبوعية»: trips per week, split between the customer's sites.</summary>
    [Range(0, 10000)] int? WeeklyTrips = null, [MaxLength(50)] List<AllocationInput>? Allocations = null,
    /// <summary>«تعرفة الانتظار»: free minutes at each gate, then a rate per hour for the customer (and optionally the carrier).</summary>
    [Range(0, 1440)] int? WaitFreeMinutes = null, [Range(typeof(decimal), "0", "100000")] decimal? WaitRatePerHour = null, [Range(typeof(decimal), "0", "100000")] decimal? WaitCarrierRatePerHour = null);
public record AllocationInput(Guid SiteId, [Range(1, 10000)] int TripsPerWeek);
public record ContractStep([StringLength(500)] string? Note, [StringLength(150)] string? Recipient = null, [StringLength(150)] string? SignedBy = null,
    [StringLength(100)] string? SignedByTitle = null, DateOnly? SignedOn = null, Guid? AttachmentId = null);
public record TariffInput(TariffSide Side, Guid? ContractId, Guid? CustomerId, Guid? CarrierId, Guid? StationId, [StringLength(40)] string? Product, [StringLength(40)] string? VehicleKind,
    RateBasis Basis, [Range(typeof(decimal), "0.0001", "1000000")] decimal Rate, [Range(typeof(decimal), "0", "1000000")] decimal? MinCharge, DateOnly From, DateOnly? To, [StringLength(300)] string? Note);
public record TariffEndInput(DateOnly To);
public record QuoteInput(Guid CustomerId, Guid? StationId, OrderType Type, [Required, StringLength(40)] string Product, [Range(typeof(decimal), "1", "10000000")] decimal Qty,
    [Range(1, 1000)] int EstTrips, DateTimeOffset? RequestedFrom, DateTimeOffset? RequestedTo, DateOnly? ValidUntil,
    /// <summary>Manual price (with a reason) when no tariff applies or the agreed price differs from it.</summary>
    RateBasis? Basis, [Range(typeof(decimal), "0.0001", "1000000")] decimal? Rate, [StringLength(300)] string? ManualReason,
    [Range(typeof(decimal), "0", "100")] decimal? FuelPricePerLiter, Guid? CarrierId, [StringLength(1000)] string? Notes,
    [MaxLength(20)] List<QuoteSiteInput>? Sites = null);
public record QuoteSiteInput(Guid SiteId, [Range(typeof(decimal), "1", "10000000")] decimal Qty);
public record QuoteDecision([StringLength(500)] string? Note);

/// <summary>Document numbers PREFIX-yyMM-0001 per company and month, from one atomic UPSERT (same scheme as invoices).</summary>
public static class DocNumbers
{
    public static async Task<string> NextAsync(FuelUpDb db, string prefix, CancellationToken ct = default)
    {
        var company = await CompanySettings.GetAsync(db, ct);
        var period = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, CompanySettings.Zone(company)).ToString("yyMM", CultureInfo.InvariantCulture);
        int n;
        if (db.IsPostgres && db.CurrentCompanyId is { } cid)
            n = (await db.Database.SqlQuery<int>($"""
                INSERT INTO doc_counters (company_id, prefix, period, last) VALUES ({cid}, {prefix}, {period}, 1)
                ON CONFLICT (company_id, prefix, period) DO UPDATE SET last = doc_counters.last + 1
                RETURNING last AS "Value"
                """).ToListAsync(ct))[0];
        else
        {
            var c = await db.DocCounters.FirstOrDefaultAsync(x => x.Prefix == prefix && x.Period == period, ct);
            if (c is null) db.DocCounters.Add(c = new DocCounter { Prefix = prefix, Period = period });
            n = ++c.Last;
        }
        return $"{prefix}-{period}-{n:0000}";
    }
}

[ApiController, Route("api/carriers")]
public class CarriersController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); if (!a.Can(Section.Sales) && !a.Can(Section.Ops)) a.Require(Section.Sales, PermissionLevel.View);
        var rows = await db.Carriers.OrderByDescending(c => c.Approved).ThenBy(c => c.Name).ToListAsync();
        var trucks = await db.Vehicles.Where(v => v.CarrierId != null).GroupBy(v => v.CarrierId!.Value).Select(g => new { g.Key, n = g.Count(), cap = g.Sum(v => v.Capacity) }).ToDictionaryAsync(x => x.Key);
        var drivers = await db.Drivers.Where(d => d.CarrierId != null).GroupBy(d => d.CarrierId!.Value).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var open = await db.Trips.Where(t => t.CarrierId != null && t.Status != TripStatus.Cancelled && t.Status != TripStatus.Approved)
            .GroupBy(t => t.CarrierId!.Value).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        return Ok(rows.Select(c => new
        {
            c.Id, c.Name, c.CrNo, c.VatNo, c.ContactName, c.Phone, c.Email, c.Services, c.Approved, c.PaymentDays, c.Notes, c.IsActive,
            trucks = trucks.GetValueOrDefault(c.Id)?.n ?? 0, capacity = trucks.GetValueOrDefault(c.Id)?.cap ?? 0, drivers = drivers.GetValueOrDefault(c.Id), openTrips = open.GetValueOrDefault(c.Id),
        }));
    }

    [HttpPost, Module(Modules.Logistics)] public Task<IActionResult> Add(CarrierInput i) => Save(null, i);
    [HttpPut("{id:guid}"), Module(Modules.Logistics)] public Task<IActionResult> Update(Guid id, CarrierInput i) => Save(id, i);

    private async Task<IActionResult> Save(Guid? id, CarrierInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        var name = i.Name.Trim();
        if (await db.Carriers.AnyAsync(c => c.Name == name && c.Id != id)) throw new DomainException($"يوجد ناقل بالاسم «{name}».");
        var c = id is { } x ? await db.Carriers.FirstOrDefaultAsync(c => c.Id == x) ?? throw new NotFoundException("الناقل") : new Carrier();
        var wasApproved = c.Approved;
        (c.Name, c.CrNo, c.VatNo, c.ContactName, c.Phone, c.Email, c.Services, c.Approved, c.PaymentDays, c.Notes, c.IsActive) =
            (name, T(i.CrNo), T(i.VatNo), T(i.ContactName), T(i.Phone), T(i.Email), (i.Services ?? []).Select(s => s.Trim()).Where(s => s.Length > 0).Distinct().ToList(), i.Approved, i.PaymentDays, T(i.Notes), i.IsActive);
        if (id is null) db.Carriers.Add(c);
        audit.Write(a, "carrier", c.Id, id is null ? "إضافة ناقل" : "تعديل بيانات الناقل", name + (wasApproved != c.Approved ? (c.Approved ? " · اعتماد الناقل" : " · إلغاء اعتماد الناقل") : ""));
        await db.SaveChangesAsync();
        return Ok(c);
    }

    /// <summary>Links trucks and drivers to the carrier (they become its fleet: its trips are carrier trips).</summary>
    [HttpPut("{id:guid}/fleet"), Module(Modules.Logistics)]
    public async Task<IActionResult> Fleet(Guid id, CarrierFleetInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Master, PermissionLevel.Edit);
        var c = await db.Carriers.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الناقل");
        var vids = i.VehicleIds ?? []; var dids = i.DriverIds ?? [];
        var vs = await db.Vehicles.Where(v => vids.Contains(v.Id) || v.CarrierId == id).ToListAsync();
        foreach (var v in vs) v.CarrierId = vids.Contains(v.Id) ? id : null;
        var ds = await db.Drivers.Where(d => dids.Contains(d.Id) || d.CarrierId == id).ToListAsync();
        foreach (var d in ds) d.CarrierId = dids.Contains(d.Id) ? id : null;
        audit.Write(a, "carrier", id, "تحديث أسطول الناقل", $"{c.Name}: {vids.Count} شاحنة · {dids.Count} سائق");
        await db.SaveChangesAsync();
        return Ok(new { vehicles = vids.Count, drivers = dids.Count });
    }

    private static string? T(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}

[ApiController, Route("api/contracts"), Module(Modules.Logistics, Modules.Projects)]
public class ContractsController(FuelUpDb db, ActorAccessor actor, ContractService svc) : ControllerBase
{
    /// <summary>Contracts with the version in force, the version in the approval flow (if any), tariff / item counts and the contracting modes.</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? customerId)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.View);
        var q = db.Contracts.AsQueryable();
        if (customerId is { } c) q = q.Where(x => x.CustomerId == c);
        var rows = await q.OrderByDescending(x => x.CreatedAt).ToListAsync();
        var ids = rows.Select(r => r.Id).ToList();
        var lines = await db.Tariffs.Where(t => t.ContractId != null && ids.Contains(t.ContractId.Value) && t.IsActive).GroupBy(t => t.ContractId!.Value).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var items = await db.ContractItems.Where(i => ids.Contains(i.ContractId)).GroupBy(i => i.ContractId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var open = (await db.ContractVersions.Where(v => ids.Contains(v.ContractId)).Select(v => new { v.ContractId, v.No, v.Status }).ToListAsync())
            .Where(v => ContractRules.IsOpen(v.Status)).ToDictionary(v => v.ContractId);
        var today = Today();
        return Ok(rows.Select(r => new
        {
            r.Id, r.No, r.CustomerId, r.CustomerName, r.Title, r.From, r.To, r.PaymentDays, status = r.Status, statusLabel = LogisticsLabels.Contract(r.Status),
            r.SupportTerms, r.Notes, r.CreatedAt, tariffs = lines.GetValueOrDefault(r.Id), items = items.GetValueOrDefault(r.Id), inForce = InForce(r, today),
            version = r.CurrentVersion, openVersion = open.GetValueOrDefault(r.Id) is { } o ? new { no = o.No, status = o.Status, statusLabel = ContractRules.Label(o.Status) } : null,
            r.BundleUnit, r.BundleQty, r.BundleFrom, r.BundleTo, r.BundlePrice, r.WeeklyTrips, r.Allocations, r.WaitFreeMinutes, r.WaitRatePerHour, r.WaitCarrierRatePerHour,
        }));
    }

    internal static bool InForce(Contract c, DateOnly on) => c.Status == ContractStatus.Active && c.From <= on && (c.To is null || c.To >= on);
    internal static DateOnly Today() => Ksa.Day(DateTimeOffset.UtcNow);

    [HttpPost] public Task<IActionResult> Add(ContractInput i) => Save(null, i);
    [HttpPut("{id:guid}")] public Task<IActionResult> Update(Guid id, ContractInput i) => Save(id, i);

    private async Task<IActionResult> Save(Guid? id, ContractInput i)
    {
        var (c, draft, msg) = await svc.SaveAsync(await actor.GetAsync(), id, i);
        return Ok(new
        {
            c.Id, c.No, c.CustomerId, c.CustomerName, c.Title, c.From, c.To, c.PaymentDays, c.Status, statusLabel = LogisticsLabels.Contract(c.Status), c.SupportTerms, c.Notes, c.CreatedAt, c.CreatedBy,
            version = c.CurrentVersion, draftVersion = draft is null ? null : new { no = draft.No, status = draft.Status, statusLabel = ContractRules.Label(draft.Status) }, message = msg,
            c.BundleUnit, c.BundleQty, c.BundleFrom, c.BundleTo, c.BundlePrice, c.WeeklyTrips, c.Allocations, c.WaitFreeMinutes, c.WaitRatePerHour, c.WaitCarrierRatePerHour,
        });
    }
}

[ApiController, Route("api/tariffs"), Module(Modules.Logistics)]
public class TariffsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] TariffSide? side, [FromQuery] Guid? contractId, [FromQuery] Guid? customerId, [FromQuery] Guid? carrierId, [FromQuery] bool all = false)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.View);
        var q = db.Tariffs.AsQueryable();
        if (side is { } s) q = q.Where(t => t.Side == s);
        if (contractId is { } c) q = q.Where(t => t.ContractId == c);
        if (customerId is { } cu) q = q.Where(t => t.CustomerId == cu);
        if (carrierId is { } ca) q = q.Where(t => t.CarrierId == ca);
        if (!all) q = q.Where(t => t.IsActive);
        var rows = await q.OrderBy(t => t.Side).ThenByDescending(t => t.From).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        return Ok(await Views(rows));
    }

    internal async Task<List<object>> Views(List<Tariff> rows)
    {
        var custs = await db.Customers.ToDictionaryAsync(c => c.Id, c => c.Name);
        var carriers = await db.Carriers.ToDictionaryAsync(c => c.Id, c => c.Name);
        var stations = await db.Stations.ToDictionaryAsync(c => c.Id, c => c.Name);
        var contracts = await db.Contracts.ToDictionaryAsync(c => c.Id, c => c.No);
        var today = ContractsController.Today();
        return rows.Select(t => (object)new
        {
            t.Id, side = t.Side, sideLabel = TariffMatch.SideLabel(t.Side), t.ContractId, contractNo = t.ContractId is { } k ? contracts.GetValueOrDefault(k) : null,
            t.CustomerId, customer = t.CustomerId is { } c ? custs.GetValueOrDefault(c) : null, t.CarrierId, carrier = t.CarrierId is { } ca ? carriers.GetValueOrDefault(ca) : null,
            t.StationId, station = t.StationId is { } s ? stations.GetValueOrDefault(s) : null, t.Product, t.VehicleKind, basis = t.Basis, basisLabel = TariffMatch.BasisLabel(t.Basis),
            t.Rate, t.MinCharge, t.From, t.To, t.IsActive, valid = TariffMatch.Valid(t, today), t.Note, t.CreatedAt,
        }).ToList();
    }

    /// <summary>
    /// New tariff line. A line with the same lane and side that is still open is closed the day before the new one starts, so the history of
    /// prices stays (orders keep the line they were priced with).
    /// </summary>
    [HttpPost]
    public async Task<IActionResult> Add(TariffInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        if (i.To is { } to && to < i.From) throw new DomainException("نهاية السريان قبل بدايته.");
        if (i.Side == TariffSide.Buy && i.CarrierId is null) throw new DomainException("حدّد الناقل لتعرفة الشراء.");
        if (i.Side == TariffSide.Sell && i.CustomerId is null && i.ContractId is null) throw new DomainException("حدّد العميل أو العقد لتعرفة البيع.");
        await Refs.EnsureAsync<Customer>(db, i.CustomerId, "العميل"); await Refs.EnsureAsync<Carrier>(db, i.CarrierId, "الناقل"); await Refs.EnsureAsync<Station>(db, i.StationId, "موقع التحميل");
        var customerId = i.CustomerId;
        if (i.ContractId is { } cid)
        {
            var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == cid) ?? throw new NotFoundException("العقد");
            customerId ??= c.CustomerId;
        }
        var t = new Tariff
        {
            Side = i.Side, ContractId = i.ContractId, CustomerId = customerId, CarrierId = i.CarrierId, StationId = i.StationId, Product = T(i.Product), VehicleKind = T(i.VehicleKind),
            Basis = i.Basis, Rate = i.Rate, MinCharge = i.MinCharge, From = i.From, To = i.To, Note = T(i.Note), CreatedBy = a.UserId,
        };
        var same = await db.Tariffs.Where(x => x.IsActive && x.Side == t.Side && x.ContractId == t.ContractId && x.CustomerId == t.CustomerId && x.CarrierId == t.CarrierId
            && x.StationId == t.StationId && x.Product == t.Product && x.VehicleKind == t.VehicleKind && (x.To == null || x.To >= t.From)).ToListAsync();
        foreach (var old in same)
        {
            if (old.From >= t.From) throw new DomainException($"توجد تعرفة لنفس المسار تبدأ {old.From:yyyy-MM-dd}؛ اجعل بداية التعرفة الجديدة بعدها أو أنهِ القديمة.");
            old.To = t.From.AddDays(-1);
            audit.Write(a, "tariff", old.Id, "إنهاء سريان التعرفة", $"حتى {old.To:yyyy-MM-dd} (حلت محلها تعرفة جديدة)");
        }
        db.Tariffs.Add(t);
        audit.Write(a, "tariff", t.Id, "إضافة تعرفة", $"{TariffMatch.SideLabel(t.Side)} · {TariffMatch.Describe(t)}");
        await db.SaveChangesAsync();
        return Ok((await Views([t]))[0]);
    }

    [HttpPost("{id:guid}/end")]
    public async Task<IActionResult> End(Guid id, TariffEndInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        var t = await db.Tariffs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("التعرفة");
        if (i.To < t.From.AddDays(-1)) throw new DomainException("تاريخ الإنهاء قبل بداية السريان.");
        t.To = i.To;
        audit.Write(a, "tariff", t.Id, "إنهاء سريان التعرفة", $"حتى {i.To:yyyy-MM-dd}");
        await db.SaveChangesAsync();
        return Ok((await Views([t]))[0]);
    }

    /// <summary>Which line prices this lane today (or on a date), and why. Used by the quote form and by tests.</summary>
    [HttpGet("lookup")]
    public async Task<IActionResult> Lookup([FromQuery] TariffSide side, [FromQuery] Guid? customerId, [FromQuery] Guid? carrierId, [FromQuery] Guid? stationId,
        [FromQuery] string? product, [FromQuery] string? vehicleKind, [FromQuery] DateOnly? on)
    {
        var a = await actor.GetAsync(); if (!a.Can(Section.Sales) && !a.Can(Section.Costs)) a.Require(Section.Sales, PermissionLevel.View);
        var r = await Pricing.FindAsync(db, side, customerId, carrierId, stationId, product, vehicleKind, on);
        return Ok(r is null ? new { found = false, contract = (string?)null, tariff = (object?)null } : new { found = true, contract = r.Value.ContractNo, tariff = (await Views([r.Value.Tariff]))[0] });
    }

    private static string? T(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}

/// <summary>Tariff lookup against the database: the customer's contract in force first, then lines without a contract.</summary>
public static class Pricing
{
    public static async Task<(Tariff Tariff, Guid? ContractId, string? ContractNo)?> FindAsync(FuelUpDb db, TariffSide side, Guid? customerId, Guid? carrierId, Guid? stationId,
        string? product, string? vehicleKind, DateOnly? on, CancellationToken ct = default)
    {
        var day = on ?? ContractsController.Today();
        Contract? contract = null;
        if (side == TariffSide.Sell && customerId is { } cid)
            contract = (await db.Contracts.Where(c => c.CustomerId == cid && c.Status == ContractStatus.Active).ToListAsync(ct))
                .Where(c => ContractsController.InForce(c, day)).OrderByDescending(c => c.From).FirstOrDefault();
        var lines = await db.Tariffs.Where(t => t.Side == side && t.IsActive).ToListAsync(ct);
        // lines of other contracts never price this customer; lines of an inactive contract neither
        lines = lines.Where(t => t.ContractId is null || t.ContractId == contract?.Id).ToList();
        var lane = new Lane(side, day, customerId, carrierId, stationId, product, vehicleKind, contract?.Id);
        var hit = TariffMatch.Find(lines, lane);
        return hit is null ? null : (hit, hit.ContractId, hit.ContractId is null ? null : contract?.No);
    }
}

[ApiController, Route("api/quotes"), Module(Modules.Logistics)]
public class QuotesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, OrderService orders, ContractService contracts) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] QuoteStatus? status, [FromQuery] Guid? customerId)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.View);
        await ExpireAsync();
        var q = db.Quotes.AsQueryable();
        if (status is { } s) q = q.Where(x => x.Status == s);
        if (customerId is { } c) q = q.Where(x => x.CustomerId == c);
        var rows = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 300)).ToListAsync();
        return Ok(await Views(rows));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.View);
        var q = await db.Quotes.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("عرض السعر");
        var history = await db.Audit.Where(x => x.Entity == "quote" && x.EntityId == id).OrderBy(x => x.At).ToListAsync();
        var uids = history.Select(h => h.UserId).Distinct().ToList();
        var names = await db.Users.Where(u => uids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        // «تنبيه الباقة»: converting this quote would exceed its contract's bundle (shown before approving / converting; never blocks)
        var bundle = q.Status is QuoteStatus.Draft or QuoteStatus.Approved ? await contracts.BundleWarningAsync(q.ContractId, q.EstTrips, q.Qty) : null;
        return Ok(new { quote = (await Views([q]))[0], bundleWarning = bundle, history = history.Select(h => new { h.At, h.Action, h.Detail, by = h.UserId is { } u ? names.GetValueOrDefault(u) : null }) });
    }

    private async Task ExpireAsync()
    {
        var today = ContractsController.Today();
        var old = await db.Quotes.Where(x => (x.Status == QuoteStatus.Draft || x.Status == QuoteStatus.Approved) && x.ValidUntil < today).ToListAsync();
        foreach (var q in old) q.Status = QuoteStatus.Expired;
        if (old.Count > 0) await db.SaveChangesAsync();
    }

    private async Task<List<object>> Views(List<Quote> rows)
    {
        var uids = rows.SelectMany(r => new[] { (Guid?)r.CreatedBy, r.DecidedBy }).Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        var names = await db.Users.Where(u => uids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var oids = rows.Where(r => r.OrderId != null).Select(r => r.OrderId!.Value).Concat(rows.SelectMany(r => r.Sites).Where(s => s.OrderId != null).Select(s => s.OrderId!.Value)).ToList();
        var orderNos = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
        var cids = rows.Where(r => r.ContractId != null).Select(r => r.ContractId!.Value).ToList();
        var contracts = await db.Contracts.Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.No);
        var est = await QuoteEstimates.LoadAsync(db);
        return rows.Select(r => (object)new
        {
            r.Id, r.No, r.CustomerId, r.CustomerName, r.Site, r.ContractId, contractNo = r.ContractId is { } k ? contracts.GetValueOrDefault(k) : null, r.StationId, r.StationName,
            type = r.Type, typeLabel = OrderRules.TypeLabel(r.Type), r.Product, r.Qty, basis = r.Basis, basisLabel = TariffMatch.BasisLabel(r.Basis), r.Rate, r.FuelPricePerLiter, r.EstTrips, r.Amount,
            r.TariffId, r.RateSource, r.ManualReason, r.RequestedFrom, r.RequestedTo, r.ValidUntil, r.CarrierId, r.CarrierName, r.CarrierRate,
            carrierCost = est.CarrierCost(r),
            margin = est.CarrierCost(r) is { } cc ? r.Amount - cc : (decimal?)null,
            estimate = est.For(r),
            sites = r.Sites.Select(s => new { s.SiteId, s.SiteName, s.Address, s.Qty, s.OrderId, orderNo = s.OrderId is { } so ? orderNos.GetValueOrDefault(so) : null }),
            status = r.Status, statusLabel = LogisticsLabels.Quote(r.Status), r.Notes, r.CreatedAt, createdBy = names.GetValueOrDefault(r.CreatedBy),
            r.DecidedAt, decidedBy = r.DecidedBy is { } d ? names.GetValueOrDefault(d) : null, r.DecisionNote, r.OrderId, orderNo = r.OrderId is { } o ? orderNos.GetValueOrDefault(o) : null, r.ConvertedAt,
        }).ToList();
    }

    /// <summary>
    /// «مقارنة الناقلين» for a lane: our own fleet and every approved, active carrier offering the service, each with its buy price (from its tariff),
    /// its trucks and capacity, how many are free now (no open trip) and the cost for the requested quantity. Sorted by price.
    /// </summary>
    [HttpGet("carrier-options")]
    public async Task<IActionResult> CarrierOptions([FromQuery] Guid customerId, [FromQuery] Guid? stationId, [FromQuery] string? product, [FromQuery] decimal qty = 0, [FromQuery] int trips = 1)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.View);
        var busy = await db.Trips.Where(t => t.VehicleId != null && t.Status != TripStatus.Cancelled && t.Status != TripStatus.Approved)
            .Select(t => t.VehicleId!.Value).Distinct().ToListAsync();
        var fleet = await db.Vehicles.Where(v => v.Status == VehicleStatus.Active).Select(v => new { v.Id, v.CarrierId, v.Capacity }).ToListAsync();
        object Stats(Guid? carrierId)
        {
            var mine = fleet.Where(v => v.CarrierId == carrierId).ToList();
            var free = mine.Where(v => !busy.Contains(v.Id)).ToList();
            return new { trucks = mine.Count, free = free.Count, capacity = mine.Sum(v => v.Capacity), freeCapacity = free.Sum(v => v.Capacity),
                availability = free.Count > 0 ? "متاح الآن" : mine.Count > 0 ? "بعد انتهاء الرحلات الجارية" : "لا توجد شاحنات مسجلة" };
        }
        var list = new List<(bool own, decimal? cost, object row)> { (true, null, new { carrierId = (Guid?)null, name = "أسطول الشركة", approved = true, rate = (decimal?)null, basis = (string?)null, cost = (decimal?)null, tariff = (string?)null, stats = Stats(null) }) };
        var carriers = await db.Carriers.Where(c => c.Approved && c.IsActive).ToListAsync();
        foreach (var c in carriers)
        {
            var hit = await Pricing.FindAsync(db, TariffSide.Buy, customerId, c.Id, stationId, product, null, null);
            var t = hit?.Tariff;
            var cost = t is null ? (decimal?)null : TariffMatch.Price(t.Basis, t.Rate, qty, trips, t.MinCharge);
            list.Add((false, cost, new { carrierId = (Guid?)c.Id, name = c.Name, approved = c.Approved, rate = t?.Rate, basis = t is null ? null : TariffMatch.BasisLabel(t.Basis), cost,
                tariff = t is null ? "لا توجد تعرفة شراء لهذا المسار" : TariffMatch.Describe(t), stats = Stats(c.Id), services = c.Services }));
        }
        return Ok(list.OrderBy(x => x.own ? 0 : 1).ThenBy(x => x.cost ?? decimal.MaxValue).Select(x => x.row));
    }

    [HttpPost] public Task<IActionResult> Add(QuoteInput i) => Save(null, i);
    [HttpPut("{id:guid}")] public Task<IActionResult> Update(Guid id, QuoteInput i) => Save(id, i);

    private async Task<IActionResult> Save(Guid? id, QuoteInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Sales, PermissionLevel.Edit);
        var q = id is { } x ? await db.Quotes.FirstOrDefaultAsync(q => q.Id == x) ?? throw new NotFoundException("عرض السعر") : new Quote { No = await DocNumbers.NextAsync(db, "QT"), CreatedBy = a.UserId };
        if (id is not null && q.Status != QuoteStatus.Draft) throw new DomainException($"لا يُعدَّل عرض {LogisticsLabels.Quote(q.Status)}؛ أنشئ عرضًا جديدًا.");
        var cust = await db.Customers.FirstOrDefaultAsync(c => c.Id == i.CustomerId) ?? throw new NotFoundException("العميل");
        var station = i.StationId is { } sid ? await db.Stations.FirstOrDefaultAsync(s => s.Id == sid) ?? throw new NotFoundException("موقع التحميل") : null;
        if (i.Type == OrderType.TransportAndSupply && i.FuelPricePerLiter is null) throw new DomainException("حدّد سعر الوقود للتر في عرض «نقل وتوريد».");
        if (i.RequestedFrom is { } rf && i.RequestedTo is { } rt && rt < rf) throw new DomainException("نهاية فترة التنفيذ قبل بدايتها.");

        var sites = new List<QuoteSite>();
        if (i.Sites is { Count: > 0 } split)
        {
            if (split.Select(s => s.SiteId).Distinct().Count() != split.Count) throw new DomainException("الموقع مكرر في التوزيع.");
            if (split.Sum(s => s.Qty) != i.Qty) throw new DomainException($"مجموع كميات المواقع ({split.Sum(s => s.Qty):#,0}) لا يساوي كمية العرض ({i.Qty:#,0}).");
            var siteIds = split.Select(s => s.SiteId).ToList();
            var rows = await db.Customers.Where(c => siteIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
            foreach (var s in split)
            {
                var c = rows.GetValueOrDefault(s.SiteId) ?? throw new NotFoundException("موقع التسليم");
                sites.Add(new QuoteSite { SiteId = c.Id, SiteName = c.Name, Address = c.Site, Qty = s.Qty });
            }
            if (i.EstTrips < sites.Count) throw new DomainException("عدد الرحلات أقل من عدد المواقع (رحلة واحدة على الأقل لكل موقع).");
        }
        var hit = await Pricing.FindAsync(db, TariffSide.Sell, cust.Id, null, station?.Id, i.Product, null, null);
        var manualRate = i.Rate;
        if (manualRate is null && hit is null) throw new DomainException("لا توجد تعرفة بيع سارية لهذا العميل والمسار؛ أدخل السعر يدويًا مع السبب، أو أضف تعرفة للعقد.");
        if (manualRate is not null && (hit is null || manualRate != hit.Value.Tariff.Rate || (i.Basis ?? hit.Value.Tariff.Basis) != hit.Value.Tariff.Basis) && string.IsNullOrWhiteSpace(i.ManualReason))
            throw new DomainException(hit is null ? "اكتب سبب التسعير اليدوي (لا توجد تعرفة لهذا المسار)." : $"السعر يخالف تعرفة العقد ({TariffMatch.Describe(hit.Value.Tariff)}); اكتب السبب.");
        var basis = manualRate is null ? hit!.Value.Tariff.Basis : i.Basis ?? hit?.Tariff.Basis ?? RateBasis.PerLiter;
        if (basis == RateBasis.PerTrip && i.Type == OrderType.TransportAndSupply) throw new DomainException("التسعير «للرحلة» للنقل فقط؛ استخدم السعر للتر في «نقل وتوريد».");
        var rate = manualRate ?? hit!.Value.Tariff.Rate;

        Carrier? carrier = null; decimal? carrierRate = null;
        if (i.CarrierId is { } carId)
        {
            carrier = await db.Carriers.FirstOrDefaultAsync(c => c.Id == carId) ?? throw new NotFoundException("الناقل");
            if (!carrier.Approved || !carrier.IsActive) throw new DomainException($"الناقل «{carrier.Name}» غير معتمد؛ اختر ناقلًا معتمدًا.");
            var buy = await Pricing.FindAsync(db, TariffSide.Buy, cust.Id, carId, station?.Id, i.Product, null, null) ?? throw new DomainException($"لا توجد تعرفة شراء سارية للناقل «{carrier.Name}» على هذا المسار.");
            if (buy.Tariff.Basis != basis) throw new DomainException($"تعرفة الناقل {TariffMatch.BasisLabel(buy.Tariff.Basis)} وعرض السعر {TariffMatch.BasisLabel(basis)}؛ وحّد أساس التسعير.");
            carrierRate = buy.Tariff.Rate;
        }

        (q.CustomerId, q.CustomerName, q.Site, q.ContractId, q.StationId, q.StationName, q.Type, q.Product, q.Qty, q.EstTrips, q.RequestedFrom, q.RequestedTo) =
            (cust.Id, cust.Name, cust.Site, hit?.ContractId, station?.Id, station?.Name, i.Type, i.Product.Trim(), i.Qty, i.EstTrips, i.RequestedFrom, i.RequestedTo);
        (q.Basis, q.Rate, q.TariffId, q.RateSource, q.ManualReason, q.FuelPricePerLiter, q.CarrierId, q.CarrierName, q.CarrierRate, q.Notes) =
            (basis, rate, manualRate is null || (hit is not null && manualRate == hit.Value.Tariff.Rate) ? hit?.Tariff.Id : null, manualRate is null || (hit is not null && manualRate == hit.Value.Tariff.Rate) ? "tariff" : "manual",
             i.ManualReason?.Trim(), i.Type == OrderType.TransportAndSupply ? i.FuelPricePerLiter : null, carrier?.Id, carrier?.Name, carrierRate, i.Notes?.Trim());
        q.Sites = sites;
        q.Amount = TariffMatch.Price(basis, rate, i.Qty, i.EstTrips, q.TariffId is not null ? hit?.Tariff.MinCharge : null)
                   + (q.FuelPricePerLiter is { } fp ? Math.Round(fp * i.Qty, 2, MidpointRounding.AwayFromZero) : 0);
        q.ValidUntil = i.ValidUntil ?? ContractsController.Today().AddDays(14);
        if (q.ValidUntil < ContractsController.Today()) throw new DomainException("تاريخ صلاحية العرض في الماضي.");
        if (id is null) db.Quotes.Add(q);
        audit.Write(a, "quote", q.Id, id is null ? "إنشاء عرض السعر" : "تعديل عرض السعر",
            $"{q.No} · {q.CustomerName} · {q.Qty:#,0} لتر · {q.Rate.ToString("0.####", CultureInfo.InvariantCulture)} {TariffMatch.BasisLabel(q.Basis)} = {q.Amount:#,0.00}"
            + (q.RateSource == "manual" ? $" · سعر يدوي: {q.ManualReason}" : " · من التعرفة") + (carrier is null ? " · أسطول الشركة" : $" · الناقل {carrier.Name}"));
        await db.SaveChangesAsync();
        return Ok((await Views([q]))[0]);
    }

    [HttpPost("{id:guid}/approve")] public Task<IActionResult> Approve(Guid id, QuoteDecision i) => Decide(id, true, i.Note);
    [HttpPost("{id:guid}/reject")] public Task<IActionResult> Reject(Guid id, QuoteDecision i) => Decide(id, false, i.Note);

    private async Task<IActionResult> Decide(Guid id, bool approve, string? note)
    {
        var a = await actor.GetAsync(); a.Require(Section.Approve, PermissionLevel.Edit); a.Require(Section.Sales, PermissionLevel.Edit);
        var q = await db.Quotes.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("عرض السعر");
        if (q.Status != QuoteStatus.Draft) throw new DomainException($"العرض {LogisticsLabels.Quote(q.Status)}.");
        if (q.ValidUntil < ContractsController.Today()) throw new DomainException("انتهت صلاحية العرض.");
        if (!approve && string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب سبب رفض العرض.");
        (q.Status, q.DecidedBy, q.DecidedAt, q.DecisionNote) = (approve ? QuoteStatus.Approved : QuoteStatus.Rejected, a.UserId, DateTimeOffset.UtcNow, note?.Trim());
        audit.Write(a, "quote", q.Id, approve ? "اعتماد عرض السعر" : "رفض عرض السعر", $"{q.No} · {q.Amount:#,0.00}" + (string.IsNullOrWhiteSpace(note) ? "" : " — " + note.Trim()));
        await db.SaveChangesAsync();
        return Ok((await Views([q]))[0]);
    }

    /// <summary>«تحويل إلى طلب»: an approved quote becomes one customer order carrying its price, tariff, contract and chosen carrier. Once only.</summary>
    [HttpPost("{id:guid}/convert")]
    public async Task<IActionResult> Convert(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM quotes WHERE id = {id} FOR UPDATE");
        var q = await db.Quotes.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("عرض السعر");
        if (q.Status == QuoteStatus.Converted) throw new DomainException("حُوِّل هذا العرض إلى طلب من قبل.");
        if (q.Status != QuoteStatus.Approved) throw new DomainException("اعتمد العرض قبل تحويله إلى طلب.");
        var contractNo = q.ContractId is { } cid ? await db.Contracts.Where(c => c.Id == cid).Select(c => c.No).FirstOrDefaultAsync() : null;
        var bundleWarning = await contracts.BundleWarningAsync(q.ContractId, q.EstTrips, q.Qty);
        var tariff = q.TariffId is { } tid ? await db.Tariffs.FirstOrDefaultAsync(t => t.Id == tid) : null;
        var note = $"من عرض السعر {q.No}" + (contractNo is null ? "" : $" · العقد {contractNo}") + (tariff is null ? $" · سعر يدوي: {q.ManualReason}" : $" · التعرفة {TariffMatch.Describe(tariff)}");
        // one order per delivery site (or one order for the quote's customer); each carries the quote's price and pricing trail
        var lines = q.Sites.Count > 0 ? q.Sites.Select(s => (s.SiteId, s.Qty, Site: s)).ToList() : [(q.CustomerId, q.Qty, Site: (QuoteSite?)null)];
        var made = new List<CustomerOrder>();
        foreach (var (siteId, qty, site) in lines)
        {
            var o = await orders.CreateAsync(a, new CreateOrderInput(siteId, q.Type, q.Product, qty, OrderPriority.Scheduled, q.RequestedFrom, q.RequestedTo, q.No,
                q.Notes, q.Rate, q.FuelPricePerLiter));
            o.QuoteId = q.Id; o.ContractId = q.ContractId; o.TariffId = q.TariffId; o.RateBasis = q.Basis; o.CarrierId = q.CarrierId; o.CarrierRate = q.CarrierRate;
            o.PriceNote = note + (lines.Count > 1 ? $" · موقع {lines.IndexOf((siteId, qty, site)) + 1} من {lines.Count}" : "");
            if (site != null) site.OrderId = o.Id;
            audit.Write(a, "order", o.Id, "من عرض السعر", o.PriceNote);
            made.Add(o);
        }
        if (q.Sites.Count > 0) q.Sites = q.Sites.Select(s => new QuoteSite { SiteId = s.SiteId, SiteName = s.SiteName, Address = s.Address, Qty = s.Qty, OrderId = s.OrderId }).ToList();   // new list → EF sees the change
        (q.Status, q.OrderId, q.ConvertedAt) = (QuoteStatus.Converted, made[0].Id, DateTimeOffset.UtcNow);
        audit.Write(a, "quote", q.Id, "تحويل العرض إلى طلب", string.Join("، ", made.Select(o => $"{o.No} ({o.CustomerName} · {o.QtyRequested:#,0} لتر)")));
        if (bundleWarning != null) audit.Write(a, "quote", q.Id, "تنبيه تجاوز الباقة", bundleWarning);
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(new { orderId = made[0].Id, orderNo = made[0].No, orders = made.Select(o => new { orderId = o.Id, orderNo = o.No, o.CustomerId, o.CustomerName, qty = o.QtyRequested }), quote = (await Views([q]))[0],
            warnings = bundleWarning is null ? Array.Empty<string>() : [bundleWarning] });
    }
}

/// <summary>
/// «ربحية العرض قبل إرساله»: expected cost of a quote. Carrier job: the carrier's price. Own fleet: diesel (the fleet's average recorded diesel
/// cost per trip, last 180 days) + the driver allowance tariff of the lane, per trip. Every figure says where it comes from; nothing is invented —
/// with no history the diesel line is «لا بيانات» and the margin is marked incomplete.
/// </summary>
public class QuoteEstimates
{
    private decimal? fuelPerTrip; private int fuelTrips; private List<Tariff> allowance = [], buy = [];
    public static async Task<QuoteEstimates> LoadAsync(FuelUpDb db)
    {
        var since = DateTimeOffset.UtcNow.AddDays(-180);
        var fuel = await db.OperatingCosts.Where(x => x.Kind == CostKind.Fuel && x.TripId != null && x.At >= since).GroupBy(x => x.TripId).Select(g => g.Sum(x => x.Amount)).ToListAsync();
        return new QuoteEstimates
        {
            fuelPerTrip = fuel.Count == 0 ? null : Math.Round(fuel.Average(), 2), fuelTrips = fuel.Count,
            allowance = await db.Tariffs.Where(t => t.Side == TariffSide.Allowance && t.IsActive).ToListAsync(),
            buy = await db.Tariffs.Where(t => t.Side == TariffSide.Buy && t.IsActive).ToListAsync(),
        };
    }

    /// <summary>The carrier's cost for the quote: its quoted rate, with the minimum charge per trip of its buy tariff (same as «مقارنة الناقلين»).</summary>
    public decimal? CarrierCost(Quote q)
    {
        if (q.CarrierRate is not { } cr) return null;
        var t = TariffMatch.Find(buy, new Lane(TariffSide.Buy, Ksa.Day(q.CreatedAt), q.CustomerId, q.CarrierId, q.StationId, q.Product, null));
        return TariffMatch.Price(q.Basis, cr, q.Qty, q.EstTrips, t is not null && t.Rate == cr ? t.MinCharge : null);
    }

    public object For(Quote q)
    {
        var lines = new List<object>();
        decimal costs = 0; var complete = true;
        void Add(string label, decimal? amount, string source) { lines.Add(new { label, amount, source }); if (amount is { } a) costs += a; else complete = false; }
        if (q.CarrierRate is not null) Add("تكلفة الناقل", CarrierCost(q), $"تعرفة شراء {q.CarrierName}");
        else
        {
            Add("الديزل", fuelPerTrip is { } f ? f * q.EstTrips : null, fuelPerTrip is null ? "لا بيانات ديزل مسجلة بعد" : $"متوسط ديزل الرحلة لأسطولك ({fuelTrips} رحلة) × {q.EstTrips}");
            var hit = TariffMatch.Find(allowance, new Lane(TariffSide.Allowance, ContractsController.Today(), q.CustomerId, null, q.StationId, q.Product, null));
            var perTrip = q.Qty / Math.Max(1, q.EstTrips);
            Add("مستحق السائق", hit is null ? null : TariffMatch.Price(hit.Basis, hit.Rate, perTrip, 1, hit.MinCharge) * q.EstTrips, hit is null ? "لا توجد تعرفة رد لهذا المسار" : $"تعرفة الرد · {TariffMatch.Describe(hit)}");
        }
        var revenue = q.Amount - (q.FuelPricePerLiter is { } fp ? Math.Round(fp * q.Qty, 2, MidpointRounding.AwayFromZero) : 0);   // the fuel sold is passed through
        return new { lines, costs, transportRevenue = revenue, margin = revenue - costs, marginPct = revenue == 0 ? (decimal?)null : Math.Round((revenue - costs) / revenue * 100, 1), complete };
    }
}
