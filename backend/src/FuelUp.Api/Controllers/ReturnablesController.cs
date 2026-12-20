using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record ReturnableBatchInput(Guid CustomerId, ReturnableKind Kind, [Range(1, 100000)] int Qty, [StringLength(150)] string? Description, DateOnly? DueBack,
    [Range(typeof(decimal), "0", "1000000")] decimal? UnitValue, [Range(typeof(decimal), "0", "100000")] decimal? LateFeePerDay, Guid? TripId, DateTimeOffset? At,
    [StringLength(500)] string? Note);
public record ReturnableMoveInput([Required, RegularExpression("^(Returned|Lost|Damaged)$")] string Type, [Range(1, 100000)] int Qty, Guid? TripId, DateTimeOffset? At,
    [StringLength(500)] string? Note);
public record ReturnableChargeInput([Range(typeof(decimal), "0", "1000000")] decimal? Amount, Guid? TripId, [StringLength(500)] string? Note);

/// <summary>
/// «القابلة للإرجاع»: pallets, IBC containers and drums left at a customer site. Each delivery is a batch with its own QR code (a batch of
/// one is a single tracked item); returns, losses and damage are movements against it (never more than is still at the site), optionally on
/// the trip that carried them. A batch past its due-back date with items still out is overdue. Late return or loss becomes a «رسوم إرجاع»
/// (<see cref="TripCharge"/> of kind Return) on the batch's trip, approved like any other trip charge.
/// Sites: View reads, Sites: Edit records; charges need Ops: Edit (the rule of trip charges); amounts are shown with Costs: View.
/// </summary>
[ApiController, Route("api/returnables"), Module(Modules.Returnables)]
public class ReturnablesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    private async Task<Actor> Need(PermissionLevel l) { var a = await actor.GetAsync(); a.Require(Section.Sites, l); return a; }

    /// <summary>Batches (all, of one site, or only the overdue ones) with what is still out and the days late.</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? siteId, [FromQuery] bool overdue = false, [FromQuery] bool open = false)
    {
        var a = await Need(PermissionLevel.View);
        var q = db.ReturnableBatches.AsQueryable();
        if (siteId is { } s) q = q.Where(b => b.CustomerId == s);
        var rows = await Returnables.ViewsAsync(db, await q.OrderByDescending(b => b.DeliveredAt).Take(ExportMode.Cap(HttpContext, 2000)).ToListAsync(), a.Can(Section.Costs));
        if (overdue) rows = rows.Where(r => r.DaysLate > 0).ToList();
        else if (open) rows = rows.Where(r => r.Outstanding > 0).ToList();
        return Ok(new { summary = Returnables.Summary(rows), rows });
    }

    /// <summary>One site: balance per kind (delivered, returned, lost, damaged, still at the site, overdue), its batches and its last movements.</summary>
    [HttpGet("sites/{siteId:guid}")]
    public async Task<IActionResult> Site(Guid siteId)
    {
        var a = await Need(PermissionLevel.View);
        var site = await db.Customers.FirstOrDefaultAsync(c => c.Id == siteId) ?? throw new NotFoundException("الموقع");
        return Ok(await Returnables.SiteAsync(db, site, a.Can(Section.Costs), a.Can(Section.Sites, PermissionLevel.Edit), a.Can(Section.Ops, PermissionLevel.Edit)));
    }

    [HttpGet("batches/{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var b = await db.ReturnableBatches.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الدفعة");
        return Ok(await Detail(a, b));
    }

    /// <summary>Looks a scanned label up: «RT-2612-0001» or «RT-2612-0001/3» (item 3 of the batch).</summary>
    [HttpGet("scan")]
    public async Task<IActionResult> Scan([FromQuery, Required, StringLength(60)] string code)
    {
        var a = await Need(PermissionLevel.View);
        var key = code.Trim().ToUpperInvariant();
        if (key.StartsWith("FUELUP:RT:")) key = key[10..];
        var item = (int?)null;
        if (key.LastIndexOf('/') is var slash and > 0 && int.TryParse(key[(slash + 1)..], out var n)) (key, item) = (key[..slash], n);
        var b = await db.ReturnableBatches.FirstOrDefaultAsync(x => x.Code == key) ?? throw new NotFoundException("الملصق");
        return Ok(new { item, batch = await Detail(a, b) });
    }

    /// <summary>Delivery of returnable items to a site: a new batch (with its QR code) and its «تسليم للموقع» movement.</summary>
    [HttpPost("batches")]
    public async Task<IActionResult> Add(ReturnableBatchInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var site = await db.Customers.FirstOrDefaultAsync(c => c.Id == i.CustomerId) ?? throw new NotFoundException("الموقع");
        Trip? trip = null;
        if (i.TripId is { } tid)
        {
            trip = await db.Trips.FirstOrDefaultAsync(t => t.Id == tid) ?? throw new NotFoundException("الرحلة");
            if (trip.CustomerId != site.Id) throw new DomainException($"الرحلة {trip.No} ليست لهذا الموقع.");
        }
        var at = Returnables.When(i.At);
        if (i.DueBack is { } due && due < Ksa.Day(at)) throw new DomainException("موعد الإرجاع قبل تاريخ التسليم.");
        var b = new ReturnableBatch
        {
            Code = await DocNumbers.NextAsync(db, "RT"), CustomerId = site.Id, Kind = i.Kind, Description = Clean(i.Description), Qty = i.Qty, DueBack = i.DueBack,
            UnitValue = i.UnitValue, LateFeePerDay = i.LateFeePerDay, TripId = trip?.Id, OrderId = trip?.OrderId, DeliveredAt = at, Note = Clean(i.Note), CreatedBy = a.UserId,
        };
        db.ReturnableBatches.Add(b);
        db.ReturnableMovements.Add(new ReturnableMovement { BatchId = b.Id, CustomerId = site.Id, Kind = b.Kind, Type = ReturnableMoveType.Delivered, Qty = b.Qty, TripId = trip?.Id, At = at, Note = b.Note, ByUserId = a.UserId });
        var text = $"{b.Code} · {b.Qty} {ReturnableRules.KindLabel(b.Kind)} · {site.Name}" + (b.DueBack is { } d ? $" · الإرجاع حتى {d:yyyy-MM-dd}" : "") + (trip is null ? "" : $" · الرحلة {trip.No}");
        audit.Write(a, "returnable", b.Id, "تسليم قابل للإرجاع", text);
        if (trip != null) audit.Write(a, "trip", trip.Id, "تسليم قابل للإرجاع", text);
        await db.SaveChangesAsync();
        return Ok(await Detail(a, b));
    }

    /// <summary>Return, loss or damage of items of a batch (never more than is still at the site; the batch row is locked).</summary>
    [HttpPost("batches/{id:guid}/movements")]
    public async Task<IActionResult> Move(Guid id, ReturnableMoveInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var type = Enum.Parse<ReturnableMoveType>(i.Type);
        if (type != ReturnableMoveType.Returned && string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب الفقد أو التلف.");
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM returnable_batches WHERE id = {id} FOR UPDATE");
        var b = await db.ReturnableBatches.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الدفعة");
        var c = ReturnableRules.Of(await db.ReturnableMovements.Where(m => m.BatchId == id).ToListAsync());
        if (i.Qty > c.Outstanding) throw new DomainException(c.Outstanding == 0 ? $"لا يوجد في الموقع شيء من الدفعة {b.Code}." : $"المتبقي في الموقع من الدفعة {b.Code} هو {c.Outstanding} فقط.");
        Trip? trip = null;
        if (i.TripId is { } tid)
        {
            trip = await db.Trips.FirstOrDefaultAsync(t => t.Id == tid) ?? throw new NotFoundException("الرحلة");
            if (trip.CustomerId != b.CustomerId) throw new DomainException($"الرحلة {trip.No} ليست لهذا الموقع.");
        }
        var at = Returnables.When(i.At);
        if (at < b.DeliveredAt) throw new DomainException("وقت الحركة قبل تسليم الدفعة.");
        db.ReturnableMovements.Add(new ReturnableMovement { BatchId = b.Id, CustomerId = b.CustomerId, Kind = b.Kind, Type = type, Qty = i.Qty, TripId = trip?.Id, At = at, Note = Clean(i.Note), ByUserId = a.UserId });
        var text = $"{b.Code} · {ReturnableRules.TypeLabel(type)} {i.Qty} {ReturnableRules.KindLabel(b.Kind)}" + (trip is null ? "" : $" · الرحلة {trip.No}") + (string.IsNullOrWhiteSpace(i.Note) ? "" : $" — {i.Note.Trim()}");
        audit.Write(a, "returnable", b.Id, ReturnableRules.TypeLabel(type), text);
        if (trip != null) audit.Write(a, "trip", trip.Id, ReturnableRules.TypeLabel(type), text);
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(await Detail(a, b));
    }

    /// <summary>
    /// «رسوم إرجاع» for late return or loss: a pending trip charge (kind Return) on the batch's trip (or another trip of the same site),
    /// for the amount given or the suggested one (lost and damaged × item value + late fee × items still out × days late).
    /// </summary>
    [HttpPost("batches/{id:guid}/charge")]
    public async Task<IActionResult> Charge(Guid id, ReturnableChargeInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.Edit);
        var b = await db.ReturnableBatches.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الدفعة");
        var c = ReturnableRules.Of(await db.ReturnableMovements.Where(m => m.BatchId == id).ToListAsync());
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        var late = ReturnableRules.DaysLate(b.DueBack, c.Outstanding, today);
        if (late == 0 && c.Lost + c.Damaged == 0) throw new DomainException("لا رسوم على هذه الدفعة: لا تأخير ولا فقد ولا تلف.");
        var tripId = i.TripId ?? b.TripId ?? throw new DomainException("الدفعة غير مربوطة برحلة؛ اختر رحلة لهذا الموقع لتُسجَّل عليها الرسوم.");
        var trip = await db.Trips.FirstOrDefaultAsync(t => t.Id == tripId) ?? throw new NotFoundException("الرحلة");
        if (trip.CustomerId != b.CustomerId) throw new DomainException($"الرحلة {trip.No} ليست لهذا الموقع.");
        if (trip.Status == TripStatus.Cancelled) throw new DomainException("لا تُضاف رسوم على رحلة ملغاة.");
        if (await db.TripCharges.AnyAsync(x => x.ReturnableBatchId == b.Id && x.Status == ApprovalState.Pending))
            throw new DomainException($"توجد رسوم إرجاع للدفعة {b.Code} بانتظار الاعتماد.");
        var amount = InvoiceMath.Round(i.Amount is > 0 ? i.Amount.Value : ReturnableRules.SuggestedCharge(b, c, today));
        if (amount <= 0) throw new DomainException("اكتب مبلغ الرسوم (لا توجد قيمة للقطعة أو رسم تأخير يومي على الدفعة).");
        var why = string.Join("، ", new[] { late > 0 ? $"تأخير {late} يوم على {c.Outstanding}" : null, c.Lost > 0 ? $"مفقود {c.Lost}" : null, c.Damaged > 0 ? $"تالف {c.Damaged}" : null }.Where(x => x != null));
        var note = $"رسوم إرجاع {b.Code} ({ReturnableRules.KindLabel(b.Kind)}): {why}" + (string.IsNullOrWhiteSpace(i.Note) ? "" : $" — {i.Note.Trim()}");
        var ch = new TripCharge { TripId = trip.Id, OrderId = trip.OrderId, ReturnableBatchId = b.Id, Kind = "Return", Amount = amount, Note = note[..Math.Min(500, note.Length)], CreatedBy = a.UserId };
        db.TripCharges.Add(ch);
        audit.Write(a, "trip", trip.Id, "إضافة رسوم على الرحلة", $"{CompanySettings.ChargeLabel(ch.Kind)} {ch.Amount:0.00} — {ch.Note}");
        if (trip.OrderId is { } oid) audit.Write(a, "order", oid, "إضافة رسوم على الرحلة", $"{trip.No} · {CompanySettings.ChargeLabel(ch.Kind)} {ch.Amount:0.00} — {ch.Note}");
        audit.Write(a, "returnable", b.Id, "رسوم إرجاع", $"{ch.Amount:0.00} على الرحلة {trip.No} — {why}");
        await db.SaveChangesAsync();
        return Ok(new { charge = new { ch.Id, ch.TripId, tripNo = trip.No, ch.Kind, amount = a.Can(Section.Costs) ? ch.Amount : (decimal?)null, ch.Note, status = ch.Status }, batch = await Detail(a, b) });
    }

    private async Task<object> Detail(Actor a, ReturnableBatch b)
    {
        var view = (await Returnables.ViewsAsync(db, [b], a.Can(Section.Costs)))[0];
        var moves = await db.ReturnableMovements.Where(m => m.BatchId == b.Id).OrderBy(m => m.At).ThenBy(m => m.RecordedAt).ToListAsync();
        var tripIds = moves.Where(m => m.TripId != null).Select(m => m.TripId!.Value).Distinct().ToList();
        var nos = await db.Trips.Where(t => tripIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.No);
        var uids = moves.Select(m => m.ByUserId).Distinct().ToList();
        var names = await db.Users.Where(u => uids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var charges = await db.TripCharges.Where(c => c.ReturnableBatchId == b.Id).OrderBy(c => c.CreatedAt).ToListAsync();
        var siteTrips = await db.Trips.Where(t => t.CustomerId == b.CustomerId && t.Status != TripStatus.Cancelled).OrderByDescending(t => t.CreatedAt).Take(30).Select(t => new { t.Id, t.No }).ToListAsync();
        return new
        {
            batch = view,
            movements = moves.Select(m => new { m.Id, type = m.Type, typeLabel = ReturnableRules.TypeLabel(m.Type), m.Qty, m.At, m.TripId, tripNo = m.TripId is { } t ? nos.GetValueOrDefault(t) : null, m.Note, by = names.GetValueOrDefault(m.ByUserId) }),
            charges = charges.Select(c => new { c.Id, c.TripId, amount = a.Can(Section.Costs) ? c.Amount : (decimal?)null, c.Note, status = c.Status, c.CreatedAt }),
            trips = siteTrips,
            can = new { edit = a.Can(Section.Sites, PermissionLevel.Edit), charge = a.Can(Section.Ops, PermissionLevel.Edit) },
        };
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}

/// <summary>Views of returnable batches and the per-site balance, shared by the office API and the contractor portal.</summary>
public static class Returnables
{
    public record BatchView(Guid Id, string Code, Guid CustomerId, string? Site, ReturnableKind Kind, string KindLabel, string? Description, int Qty, int Returned, int Lost, int Damaged,
        int Outstanding, DateOnly? DueBack, int DaysLate, string State, string StateLabel, DateTimeOffset DeliveredAt, Guid? TripId, string? TripNo, Guid? OrderId, string? OrderNo,
        decimal? UnitValue, decimal? LateFeePerDay, decimal? SuggestedCharge, string? Note);

    public static DateTimeOffset When(DateTimeOffset? at) => at is { } x && x <= DateTimeOffset.UtcNow.AddMinutes(5) && x > DateTimeOffset.UtcNow.AddDays(-365) ? x : DateTimeOffset.UtcNow;

    public static async Task<List<BatchView>> ViewsAsync(FuelUpDb db, List<ReturnableBatch> batches, bool money)
    {
        var ids = batches.Select(b => b.Id).ToList();
        var moves = (await db.ReturnableMovements.Where(m => ids.Contains(m.BatchId)).ToListAsync()).ToLookup(m => m.BatchId);
        var sids = batches.Select(b => b.CustomerId).Distinct().ToList();
        var sites = await db.Customers.Where(c => sids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.Name);
        var tids = batches.Where(b => b.TripId != null).Select(b => b.TripId!.Value).Distinct().ToList();
        var trips = await db.Trips.Where(t => tids.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.No);
        var oids = batches.Where(b => b.OrderId != null).Select(b => b.OrderId!.Value).Distinct().ToList();
        var orders = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        return batches.Select(b =>
        {
            var c = ReturnableRules.Of(moves[b.Id]);
            var late = ReturnableRules.DaysLate(b.DueBack, c.Outstanding, today);
            var (state, label) = c.Outstanding == 0 ? ("closed", c.Lost + c.Damaged > 0 ? "مغلقة بفقد أو تلف" : "أُرجعت كاملة")
                : late > 0 ? ("overdue", $"متأخرة {late} يوم") : b.DueBack is { } d && d.DayNumber - today.DayNumber <= 2 ? ("due", "يستحق الإرجاع قريبًا") : ("open", "في الموقع");
            return new BatchView(b.Id, b.Code, b.CustomerId, sites.GetValueOrDefault(b.CustomerId), b.Kind, ReturnableRules.KindLabel(b.Kind), b.Description, b.Qty, c.Returned, c.Lost, c.Damaged,
                c.Outstanding, b.DueBack, late, state, label, b.DeliveredAt, b.TripId, b.TripId is { } t ? trips.GetValueOrDefault(t) : null, b.OrderId, b.OrderId is { } o ? orders.GetValueOrDefault(o) : null,
                money ? b.UnitValue : null, money ? b.LateFeePerDay : null, money ? ReturnableRules.SuggestedCharge(b, c, today) : null, b.Note);
        }).ToList();
    }

    public static object Summary(List<BatchView> rows) => new
    {
        batches = rows.Count, outstanding = rows.Sum(r => r.Outstanding), overdue = rows.Count(r => r.DaysLate > 0), overdueItems = rows.Where(r => r.DaysLate > 0).Sum(r => r.Outstanding),
        lost = rows.Sum(r => r.Lost), damaged = rows.Sum(r => r.Damaged),
        byKind = Enum.GetValues<ReturnableKind>().Select(k => new { kind = k, label = ReturnableRules.KindLabel(k), outstanding = rows.Where(r => r.Kind == k).Sum(r => r.Outstanding) }).Where(x => x.outstanding > 0),
    };

    /// <summary>The site's balance per kind, its batches (open first) and its last 50 movements.</summary>
    public static async Task<object> SiteAsync(FuelUpDb db, Customer site, bool money, bool canEdit, bool canCharge)
    {
        var batches = await ViewsAsync(db, await db.ReturnableBatches.Where(b => b.CustomerId == site.Id).OrderByDescending(b => b.DeliveredAt).ToListAsync(), money);
        var moves = await db.ReturnableMovements.Where(m => m.CustomerId == site.Id).OrderByDescending(m => m.At).Take(50).ToListAsync();
        var codes = batches.ToDictionary(b => b.Id, b => b.Code);
        var tids = moves.Where(m => m.TripId != null).Select(m => m.TripId!.Value).Distinct().ToList();
        var trips = await db.Trips.Where(t => tids.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.No);
        var balances = Enum.GetValues<ReturnableKind>().Select(k =>
        {
            var mine = batches.Where(b => b.Kind == k).ToList();
            return new
            {
                kind = k, label = ReturnableRules.KindLabel(k), delivered = mine.Sum(b => b.Qty), returned = mine.Sum(b => b.Returned), lost = mine.Sum(b => b.Lost),
                damaged = mine.Sum(b => b.Damaged), outstanding = mine.Sum(b => b.Outstanding), overdue = mine.Where(b => b.DaysLate > 0).Sum(b => b.Outstanding),
            };
        }).Where(x => x.delivered > 0).ToList();
        return new
        {
            site = new { site.Id, site.Name, site.Site }, summary = Summary(batches), balances,
            batches = batches.OrderBy(b => b.State == "closed").ThenByDescending(b => b.DaysLate).ThenByDescending(b => b.DeliveredAt),
            movements = moves.Select(m => new { m.Id, m.BatchId, code = codes.GetValueOrDefault(m.BatchId), kind = m.Kind, kindLabel = ReturnableRules.KindLabel(m.Kind), type = m.Type,
                typeLabel = ReturnableRules.TypeLabel(m.Type), m.Qty, m.At, m.TripId, tripNo = m.TripId is { } t ? trips.GetValueOrDefault(t) : null, m.Note }),
            can = new { edit = canEdit, charge = canCharge },
            // recent trips to the site, to link a new delivery or a return to one (office editors only)
            trips = canEdit ? await db.Trips.Where(t => t.CustomerId == site.Id && t.Status != TripStatus.Cancelled).OrderByDescending(t => t.CreatedAt).Take(30).Select(t => new { t.Id, t.No }).ToListAsync() : null,
        };
    }
}
