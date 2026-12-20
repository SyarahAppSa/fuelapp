using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record EquipmentInput([Required, StringLength(30, MinimumLength = 1), RegularExpression(@"^[A-Za-z0-9._/-]{1,30}$")] string Code, [Required, StringLength(80, MinimumLength = 1)] string Name,
    [Required, StringLength(40)] string Type, Guid? CustomerId, [StringLength(150)] string? Project, MeterType MeterType, [StringLength(100)] string? Operator,
    [Range(typeof(decimal), "0", "10000")] decimal? NormRate, bool IsActive = true);
public record EquipmentTransferInput(Guid ToCustomerId, [StringLength(150)] string? ToProject, DateOnly? ReturnDue, [Range(typeof(decimal), "0", "10000000")] decimal? TransportCost,
    DateTimeOffset? At, [StringLength(500)] string? Note);
public record EquipmentReturnInput([Range(typeof(decimal), "0", "10000000")] decimal? TransportCost, DateTimeOffset? At, [StringLength(500)] string? Note);

/// <summary>
/// «سجل المعدات»: equipment that takes fuel at the sites (code, name, type, site and project, hour or km meter, operator, QR = its code).
/// Tank issues pick it (or are matched to it by name: the name is the join key, so issues typed as free text before the register, and direct
/// tanker deliveries recorded by name, count for it). Consumption per equipment gives the rate (L/hour or L/km) and the anomalies: the meter going
/// back or not moving, and a rate above the type's norm. Moving equipment between sites is recorded with its return due date and transport cost.
/// Sites: View reads, Sites: Edit changes; transport cost shown with Costs: View.
/// </summary>
[ApiController, Route("api/equipment"), Module(Modules.Equipment)]
public class EquipmentController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    private async Task<Actor> Need(PermissionLevel l) { var a = await actor.GetAsync(); a.Require(Section.Sites, l); return a; }

    /// <summary>The register with, per equipment, the last 30 days: litres, rate, norm, anomalies; and its open transfer (overdue when past its return date).</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? siteId)
    {
        var a = await Need(PermissionLevel.View);
        var q = db.EquipmentRegister.AsQueryable();
        if (siteId is { } s) q = q.Where(e => e.CustomerId == s);
        var list = await q.OrderBy(e => e.Code).ToListAsync();
        var since = DateTimeOffset.UtcNow.AddDays(-30);
        var analyses = await EquipmentUsage.AnalyseAsync(db, list, since, null);
        var open = (await db.EquipmentTransfers.Where(t => t.ReturnDue != null && t.ReturnedAt == null && t.ReturnTransferId == null).ToListAsync())
            .GroupBy(t => t.EquipmentId).ToDictionary(g => g.Key, g => g.OrderByDescending(t => t.At).First());
        var sites = await Sites(list.Select(e => e.CustomerId).Concat(open.Values.Select(t => t.FromCustomerId)));
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        return Ok(new
        {
            types = EquipmentRules.Types.Select(t => new { type = t, hours = EquipmentRules.TypeNorm(t, MeterType.Hours), km = EquipmentRules.TypeNorm(t, MeterType.Km) }),
            canEdit = a.Can(Section.Sites, PermissionLevel.Edit),
            rows = list.Select(e =>
            {
                var x = analyses[e.Id];
                var t = open.GetValueOrDefault(e.Id);
                return new
                {
                    e.Id, e.Code, e.Name, e.Type, e.CustomerId, site = e.CustomerId is { } c ? sites.GetValueOrDefault(c) : null, e.Project, meterType = e.MeterType,
                    meterLabel = EquipmentRules.MeterLabel(e.MeterType), rateUnit = EquipmentRules.RateUnit(e.MeterType), e.Operator, e.NormRate, e.IsActive,
                    norm = x.Norm, liters30 = x.Liters, times30 = x.Times, rate30 = x.Rate, anomalies30 = x.Anomalies, lastMeter = x.MeterTo,
                    lastIssue = x.Intervals.Count > 0 ? x.Intervals[^1].At : (DateTimeOffset?)null,
                    transfer = t is null ? null : new { t.Id, t.ReturnDue, overdue = t.ReturnDue < today, daysLate = t.ReturnDue is { } d && d < today ? today.DayNumber - d.DayNumber : 0,
                        from = t.FromCustomerId is { } f ? sites.GetValueOrDefault(f) : null },
                };
            }),
        });
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var a = await Need(PermissionLevel.View);
        var e = await db.EquipmentRegister.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعدة");
        return Ok(await Detail(a, e, from, to));
    }

    /// <summary>Looks a scanned label up by code («FUELUP:EQ:GEN-01» or «GEN-01»).</summary>
    [HttpGet("scan")]
    public async Task<IActionResult> Scan([FromQuery, Required, StringLength(60)] string code)
    {
        await Need(PermissionLevel.View);
        var key = code.Trim().ToUpperInvariant();
        if (key.StartsWith("FUELUP:EQ:")) key = key[10..];
        var e = await db.EquipmentRegister.FirstOrDefaultAsync(x => x.Code == key) ?? throw new NotFoundException("المعدة");
        return Ok(new { e.Id, e.Code, e.Name, e.Type, e.CustomerId, meterType = e.MeterType, e.Operator, e.IsActive });
    }

    [HttpPost]
    public async Task<IActionResult> Add(EquipmentInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var e = new Equipment { CreatedBy = a.UserId, CustomerId = i.CustomerId };
        await Apply(e, i);
        db.EquipmentRegister.Add(e);
        audit.Write(a, "equipment", e.Id, "إضافة معدة", $"{e.Code} · {e.Name} · {e.Type} · {EquipmentRules.MeterLabel(e.MeterType)}");
        await db.SaveChangesAsync();
        return Ok(e);
    }

    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Update(Guid id, EquipmentInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var e = await db.EquipmentRegister.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعدة");
        var before = Snap(e);
        await Apply(e, i);
        if (e.CustomerId is null) e.CustomerId = i.CustomerId;   // first site of equipment registered without one
        else if (i.CustomerId != e.CustomerId) throw new DomainException("انقل المعدة إلى موقع آخر من «نقل المعدة» ليُسجَّل النقل وموعد الإرجاع والتكلفة.");
        if (Snap(e) != before) audit.Write(a, "equipment", e.Id, "تعديل المعدة", "الرمز | الاسم | النوع | المشروع | العداد | المشغّل | المعيار | نشطة", before, Snap(e));
        await db.SaveChangesAsync();
        return Ok(e);
    }

    /// <summary>Moves the equipment to another site, with the date it must come back and what the move cost.</summary>
    [HttpPost("{id:guid}/transfer")]
    public async Task<IActionResult> Transfer(Guid id, EquipmentTransferInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var e = await db.EquipmentRegister.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("المعدة");
        if (!e.IsActive) throw new DomainException("المعدة موقوفة.");
        var to = await db.Customers.FirstOrDefaultAsync(c => c.Id == i.ToCustomerId) ?? throw new NotFoundException("الموقع");
        if (to.Id == e.CustomerId) throw new DomainException("المعدة في هذا الموقع بالفعل.");
        var at = Returnables.When(i.At);
        if (i.ReturnDue is { } due && due < Ksa.Day(at)) throw new DomainException("موعد الإرجاع قبل تاريخ النقل.");
        var fromName = e.CustomerId is { } f ? await db.Customers.Where(c => c.Id == f).Select(c => c.Name).FirstOrDefaultAsync() : null;
        var t = new EquipmentTransfer
        {
            EquipmentId = e.Id, FromCustomerId = e.CustomerId, ToCustomerId = to.Id, FromProject = e.Project, ToProject = Clean(i.ToProject) ?? to.Project, At = at, ReturnDue = i.ReturnDue,
            TransportCost = i.TransportCost, Note = Clean(i.Note), ByUserId = a.UserId,
        };
        db.EquipmentTransfers.Add(t);
        (e.CustomerId, e.Project) = (to.Id, t.ToProject);
        audit.Write(a, "equipment", e.Id, "نقل معدة", $"{e.Code} · {fromName ?? "بلا موقع"} ← {to.Name}" + (t.ReturnDue is { } d ? $" · الإرجاع حتى {d:yyyy-MM-dd}" : "") + (t.TransportCost is { } c ? $" · تكلفة النقل {c:#,0.00}" : ""));
        await db.SaveChangesAsync();
        return Ok(await Detail(a, e, null, null));
    }

    /// <summary>Brings the equipment back to the site it came from on that transfer (records the move back and closes the transfer).</summary>
    [HttpPost("transfers/{transferId:guid}/return")]
    public async Task<IActionResult> Return(Guid transferId, EquipmentReturnInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.EquipmentTransfers.FirstOrDefaultAsync(x => x.Id == transferId) ?? throw new NotFoundException("النقل");
        if (t.ReturnedAt != null) throw new DomainException("سُجّل إرجاع هذه المعدة بالفعل.");
        if (t.FromCustomerId is not { } back) throw new DomainException("لا يوجد موقع سابق لإرجاع المعدة إليه؛ استخدم «نقل المعدة».");
        var e = await db.EquipmentRegister.FirstAsync(x => x.Id == t.EquipmentId);
        if (e.CustomerId != t.ToCustomerId) throw new DomainException("نُقلت المعدة بعد هذا النقل؛ سجّل الإرجاع من موقعها الحالي.");
        var at = Returnables.When(i.At);
        if (at < t.At) throw new DomainException("وقت الإرجاع قبل وقت النقل.");
        var r = new EquipmentTransfer { EquipmentId = e.Id, FromCustomerId = t.ToCustomerId, ToCustomerId = back, FromProject = t.ToProject, ToProject = t.FromProject, At = at,
            TransportCost = i.TransportCost, Note = Clean(i.Note) ?? "إرجاع", ByUserId = a.UserId };
        db.EquipmentTransfers.Add(r);
        (t.ReturnedAt, t.ReturnTransferId) = (at, r.Id);
        (e.CustomerId, e.Project) = (back, t.FromProject);
        var late = t.ReturnDue is { } d && Ksa.Day(at) > d ? Ksa.Day(at).DayNumber - d.DayNumber : 0;
        audit.Write(a, "equipment", e.Id, "إرجاع معدة", $"{e.Code}" + (late > 0 ? $" · متأخر {late} يوم" : " · في الموعد") + (r.TransportCost is { } c ? $" · تكلفة النقل {c:#,0.00}" : ""));
        await db.SaveChangesAsync();
        return Ok(await Detail(a, e, null, null));
    }

    /// <summary>Transfers of every equipment (or only those past their return date and not back).</summary>
    [HttpGet("transfers")]
    public async Task<IActionResult> Transfers([FromQuery] bool overdue = false)
    {
        var a = await Need(PermissionLevel.View);
        var rows = await db.EquipmentTransfers.OrderByDescending(t => t.At).Take(500).ToListAsync();
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        if (overdue) rows = rows.Where(t => t.ReturnDue < today && t.ReturnedAt == null && t.ReturnTransferId == null).ToList();
        var eq = await db.EquipmentRegister.ToDictionaryAsync(e => e.Id, e => new { e.Code, e.Name });
        var sites = await Sites(rows.SelectMany(t => new[] { t.FromCustomerId, (Guid?)t.ToCustomerId }));
        var returns = (await db.EquipmentTransfers.Where(t => t.ReturnTransferId != null).Select(t => t.ReturnTransferId!.Value).ToListAsync()).ToHashSet();
        return Ok(rows.Select(t => TransferView(t, sites, a.Can(Section.Costs), today, returns, eq.GetValueOrDefault(t.EquipmentId))));
    }

    private static object TransferView(EquipmentTransfer t, Dictionary<Guid, string> sites, bool money, DateOnly today, HashSet<Guid> returns, object? equipment = null) => new
    {
        t.Id, t.EquipmentId, equipment, from = t.FromCustomerId is { } f ? sites.GetValueOrDefault(f) : null, t.FromCustomerId, to = sites.GetValueOrDefault(t.ToCustomerId), t.ToCustomerId,
        t.FromProject, t.ToProject, t.At, t.ReturnDue, t.ReturnedAt, isReturn = returns.Contains(t.Id),
        open = t.ReturnDue != null && t.ReturnedAt == null && t.ReturnTransferId == null,
        overdue = t.ReturnDue < today && t.ReturnedAt == null && t.ReturnTransferId == null,
        daysLate = t.ReturnDue is { } d && t.ReturnedAt == null && d < today ? today.DayNumber - d.DayNumber : 0,
        transportCost = money ? t.TransportCost : null, t.Note,
    };

    private async Task<object> Detail(Actor a, Equipment e, DateOnly? from, DateOnly? to)
    {
        var (fs, te) = KsaPeriod.Bounds(from, to);
        var x = (await EquipmentUsage.AnalyseAsync(db, [e], fs, te))[e.Id];
        var issues = await EquipmentUsage.IssuesQuery(db, e).Where(m => (fs == null || m.At >= fs) && (te == null || m.At < te)).ToListAsync();
        var tankIds = issues.Select(m => m.TankId).Distinct().ToList();
        var tanks = await db.SiteTanks.Where(t => tankIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => new { t.Name, t.CustomerId });
        var transfers = await db.EquipmentTransfers.Where(t => t.EquipmentId == e.Id).OrderByDescending(t => t.At).ToListAsync();
        var sites = await Sites(transfers.SelectMany(t => new[] { t.FromCustomerId, (Guid?)t.ToCustomerId }).Append(e.CustomerId).Concat(tanks.Values.Select(t => (Guid?)t.CustomerId)));
        var byId = issues.ToDictionary(m => m.Id);
        var direct = (await EquipmentUsage.DirectAsync(db, [e.Name], fs, te)).ToDictionary(d => d.Reading.Id);
        var directSites = await Sites(direct.Values.Select(d => (Guid?)d.CustomerId));
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        return new
        {
            equipment = new
            {
                e.Id, e.Code, e.Name, e.Type, e.CustomerId, site = e.CustomerId is { } c ? sites.GetValueOrDefault(c) : null, e.Project, meterType = e.MeterType,
                meterLabel = EquipmentRules.MeterLabel(e.MeterType), rateUnit = EquipmentRules.RateUnit(e.MeterType), e.Operator, e.NormRate, e.IsActive, e.CreatedAt,
                qr = $"FUELUP:EQ:{e.Code}",
            },
            from, to,
            usage = new { x.Liters, x.Times, x.MeterFrom, x.MeterTo, x.Span, x.Rate, x.Norm, x.Anomalies, tolerance = EquipmentRules.NormTolerance },
            issues = x.Intervals.OrderByDescending(i => i.At).Select(i =>
            {
                if (direct.GetValueOrDefault(i.IssueId) is { } dr)
                    return new
                    {
                        id = i.IssueId, i.At, i.Liters, meter = i.MeterTo, i.MeterFrom, i.Span, i.Rate, i.Anomaly, anomalyCode = i.AnomalyCode, tank = (string?)null,
                        site = directSites.GetValueOrDefault(dr.CustomerId), siteId = (Guid?)dr.CustomerId, ReceivedBy = dr.Reading.ReceivedBy, Ref = dr.Reading.Ref, Note = dr.Reading.Note, linked = false,
                        source = "direct", tripId = (Guid?)dr.TripId, tripNo = (string?)dr.TripNo,
                    };
                var m = byId[i.IssueId];
                var tank = tanks.GetValueOrDefault(m.TankId);
                return new
                {
                    id = i.IssueId, i.At, i.Liters, meter = i.MeterTo, i.MeterFrom, i.Span, i.Rate, i.Anomaly, anomalyCode = i.AnomalyCode, tank = tank?.Name,
                    site = tank is null ? null : sites.GetValueOrDefault(tank.CustomerId), siteId = tank?.CustomerId, m.ReceivedBy, m.Ref, m.Note, linked = m.EquipmentId == e.Id,
                    source = "tank", tripId = (Guid?)null, tripNo = (string?)null,
                };
            }),
            transfers = transfers.Select(t => TransferView(t, sites, a.Can(Section.Costs), today, transfers.Where(x => x.ReturnTransferId != null).Select(x => x.ReturnTransferId!.Value).ToHashSet())),
            can = new { edit = a.Can(Section.Sites, PermissionLevel.Edit) },
        };
    }

    private async Task Apply(Equipment e, EquipmentInput i)
    {
        var code = i.Code.Trim().ToUpperInvariant(); var name = i.Name.Trim();
        if (await db.EquipmentRegister.AnyAsync(x => x.Code == code && x.Id != e.Id)) throw new DomainException($"الرمز «{code}» مستخدم لمعدة أخرى.");
        if (await db.EquipmentRegister.AnyAsync(x => x.Name == name && x.Id != e.Id)) throw new DomainException($"الاسم «{name}» مستخدم لمعدة أخرى (الاسم يربط صرف الوقود بالمعدة).");
        await Refs.EnsureAsync<Customer>(db, i.CustomerId, "الموقع");
        (e.Code, e.Name, e.Type, e.Project, e.MeterType, e.Operator, e.NormRate, e.IsActive) = (code, name, i.Type.Trim(), Clean(i.Project), i.MeterType, Clean(i.Operator), i.NormRate, i.IsActive);
    }

    private static string Snap(Equipment e) => $"{e.Code} | {e.Name} | {e.Type} | {e.Project} | {e.MeterType} | {e.Operator} | {e.NormRate} | {e.IsActive}";

    private async Task<Dictionary<Guid, string>> Sites(IEnumerable<Guid?> ids)
    {
        var l = ids.Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        return await db.Customers.Where(c => l.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.Name);
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}

/// <summary>Fuel taken by registered equipment: the tank issues linked to it, plus free-text issues with its name (the name is the join key).</summary>
public static class EquipmentUsage
{
    public static IQueryable<TankMovement> IssuesQuery(FuelUpDb db, Equipment e) =>
        db.TankMovements.Where(m => m.Kind == TankMovementKind.Issue && (m.EquipmentId == e.Id || (m.EquipmentId == null && m.Equipment == e.Name)));

    public static decimal? Norm(Equipment e) => e.NormRate ?? EquipmentRules.TypeNorm(e.Type, e.MeterType);

    /// <summary>
    /// Direct fueling from the tanker (ops: a stop delivered to equipment, approved trips) for these equipment names — the name is the join key,
    /// as for tank issues. Litres on the customer's receipt (meter when none); the stop's equipment meter is the reading.
    /// </summary>
    public record DirectFill(string Equipment, Guid TripId, string TripNo, Guid CustomerId, EquipmentRules.Reading Reading);

    public static async Task<List<DirectFill>> DirectAsync(FuelUpDb db, List<string> names, DateTimeOffset? from, DateTimeOffset? toExclusive)
    {
        if (names.Count == 0) return [];
        var trips = await db.Trips.Include(t => t.Deliveries).Where(t => t.Status == TripStatus.Approved
            && t.Deliveries.Any(d => d.Equipment != null && names.Contains(d.Equipment.Trim()) && d.SubmittedAt != null && (from == null || d.SubmittedAt >= from) && (toExclusive == null || d.SubmittedAt < toExclusive))).ToListAsync();
        return trips.SelectMany(t => t.Deliveries.Where(d => DirectFuel.IsEquipment(d) && names.Contains(d.Equipment!.Trim()) && d.SubmittedAt is { } at && (from == null || at >= from) && (toExclusive == null || at < toExclusive))
            .Select(d => new DirectFill(d.Equipment!.Trim(), t.Id, t.No, t.CustomerId,
                new EquipmentRules.Reading(d.Id, d.SubmittedAt!.Value, DirectFuel.Qty(d), d.EquipmentMeter, null, d.Operator ?? d.RecipientName, d.ReceiptNo, "تزويد مباشر من الصهريج")))).ToList();
    }

    public static async Task<Dictionary<Guid, EquipmentRules.Analysis>> AnalyseAsync(FuelUpDb db, List<Equipment> list, DateTimeOffset? from, DateTimeOffset? toExclusive)
    {
        var ids = list.Select(e => e.Id).ToList();
        var names = list.Select(e => e.Name).ToList();
        var q = db.TankMovements.Where(m => m.Kind == TankMovementKind.Issue && ((m.EquipmentId != null && ids.Contains(m.EquipmentId.Value)) || (m.EquipmentId == null && m.Equipment != null && names.Contains(m.Equipment))));
        if (from != null) q = q.Where(m => m.At >= from);
        if (toExclusive != null) q = q.Where(m => m.At < toExclusive);
        var rows = await q.ToListAsync();
        var direct = await DirectAsync(db, names, from, toExclusive);
        return list.ToDictionary(e => e.Id, e => EquipmentRules.Analyse(
            rows.Where(m => m.EquipmentId == e.Id || (m.EquipmentId == null && m.Equipment == e.Name))
                .Select(m => new EquipmentRules.Reading(m.Id, m.At, -m.Qty, m.EquipmentMeter, m.TankId, m.ReceivedBy, m.Ref, m.Note))
                .Concat(direct.Where(d => d.Equipment == e.Name).Select(d => d.Reading)), Norm(e)));
    }
}
