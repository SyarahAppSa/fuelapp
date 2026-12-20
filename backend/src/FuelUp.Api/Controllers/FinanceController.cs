using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «المالية» (docs/LOGISTICS.md): driver allowances («ردود السائقين»), carrier and supplier bills, operating costs (diesel, tolls…) and payments.
// Costs: View to read, Costs: Edit to enter and pay; approving allowances and bills needs Approve: Edit.

public record AllowanceGenerate(DateOnly? From, DateOnly? To);
public record AllowanceInput(Guid TripId, [Range(typeof(decimal), "0.01", "100000")] decimal Amount, [Required, StringLength(300, MinimumLength = 3)] string Note);
public record DecisionNote([StringLength(500)] string? Note);
public record PayInput([Range(typeof(decimal), "0.01", "100000000")] decimal Amount, DateOnly? Date, [StringLength(40)] string? Method, [StringLength(60)] string? Ref, [StringLength(300)] string? Note, Guid? ClientId = null);
public record BillLineInput(Guid? TripId, Guid? VehicleId, [StringLength(300)] string? Description, [Range(typeof(decimal), "0.01", "100000000")] decimal Amount, Guid? StageId = null);
public record BillInput(Guid? CarrierId, [StringLength(150)] string? PartyName, [Required, StringLength(60)] string SupplierInvoiceNo, DateOnly Date, DateOnly? DueDate,
    [Range(typeof(decimal), "0", "1")] decimal? VatRate, [Required, MinLength(1), MaxLength(200)] List<BillLineInput> Lines, [StringLength(500)] string? Note);
public record CostInput(CostKind Kind, Guid? VehicleId, Guid? TripId, DateTimeOffset? At, [Range(typeof(decimal), "0", "100000")] decimal? Liters,
    [Range(typeof(decimal), "0.01", "10000000")] decimal Amount, [StringLength(100)] string? Vendor, [StringLength(80)] string? ExternalRef, [StringLength(300)] string? Note);

public class PaymentService(FuelUpDb db, AuditWriter audit, PostingEngine? posting = null)
{
    /// <summary>Records a payment against a document; never more than what is left. Returns the new paid total.</summary>
    public async Task<decimal> PayAsync(Actor a, string kind, Guid docId, string docNo, decimal due, decimal paid, PayInput i, string entity, CancellationToken ct = default)
    {
        a.Require(Section.Costs, PermissionLevel.Edit);
        if (i.ClientId is { } cid)
        {
            var same = await db.Payments.FirstOrDefaultAsync(x => x.ClientId == cid, ct);
            if (same != null)
            {
                if (same.DocId != docId || same.Amount != InvoiceMath.Round(i.Amount)) throw new DomainException("رقم العملية مستخدم لدفعة أخرى.");
                return paid;   // already recorded: the retry changes nothing
            }
        }
        var left = due - paid;
        if (left <= 0) throw new DomainException("سُدِّد المبلغ بالكامل.");
        if (i.Amount > left) throw new DomainException($"المبلغ أكبر من المتبقي ({left:#,0.00}).");
        var p = new Payment { Kind = kind, DocId = docId, DocNo = docNo, Amount = InvoiceMath.Round(i.Amount), Date = i.Date ?? ContractsController.Today(), Method = i.Method?.Trim(), Ref = i.Ref?.Trim(), Note = i.Note?.Trim(), ClientId = i.ClientId, CreatedBy = a.UserId };
        db.Payments.Add(p);
        if (posting != null) await posting.OnPaymentAsync(a, p, ct);   // «المحاسبة»: Dr bank / Cr AR (or Dr AP / dues, Cr bank)
        audit.Write(a, entity, docId, kind == "invoice" ? "تحصيل" : "سداد", $"{docNo} · {p.Amount:#,0.00}" + (p.Ref is null ? "" : $" · مرجع {p.Ref}") + $" · المتبقي {left - p.Amount:#,0.00}");
        return paid + p.Amount;
    }
}

[ApiController, Route("api/allowances"), Module(Modules.Logistics)]
public class AllowancesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PaymentService pay, PostingEngine? posting = null) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? driverId, [FromQuery] ApprovalState? status, [FromQuery] bool unpaid = false)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var q = db.DriverAllowances.AsQueryable();
        if (driverId is { } d) q = q.Where(x => x.DriverId == d);
        if (status is { } s) q = q.Where(x => x.Status == s);
        if (unpaid) q = q.Where(x => x.Status == ApprovalState.Approved && x.Paid < x.Amount);
        var rows = await q.OrderByDescending(x => x.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var byDriver = rows.Where(r => r.Status != ApprovalState.Rejected).GroupBy(r => new { r.DriverId, r.DriverName }).Select(g => new
        {
            g.Key.DriverId, g.Key.DriverName, trips = g.Count(), pending = g.Where(x => x.Status == ApprovalState.Pending).Sum(x => x.Amount),
            approved = g.Where(x => x.Status == ApprovalState.Approved).Sum(x => x.Amount), paid = g.Sum(x => x.Paid),
            remaining = g.Where(x => x.Status == ApprovalState.Approved).Sum(x => x.Amount - x.Paid),
        }).OrderByDescending(x => x.remaining).ToList();
        return Ok(new { rows = rows.Select(View), drivers = byDriver,
            totals = new { pending = byDriver.Sum(x => x.pending), approved = byDriver.Sum(x => x.approved), paid = byDriver.Sum(x => x.paid), remaining = byDriver.Sum(x => x.remaining) } });
    }

    /// <summary>«رد السائق»: one allowance with its payments (the record drawer of «ردود السائقين»). Same right as the list.</summary>
    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var x = await db.DriverAllowances.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("رد السائق");
        var payments = await db.Payments.Where(p => p.Kind == "allowance" && p.DocId == id).OrderBy(p => p.Date).ThenBy(p => p.CreatedAt)
            .Select(p => new { p.Id, p.Amount, p.Date, p.Method, p.Ref, p.Note, p.CreatedAt }).ToListAsync();
        var trip = await db.Trips.Where(t => t.Id == x.TripId).Select(t => new { t.Id, t.No, t.Status, t.Product, t.QtyRequested, t.Snapshot }).FirstOrDefaultAsync();
        var users = await db.Users.Where(u => u.Id == x.CreatedBy || u.Id == x.DecidedBy).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        return Ok(new
        {
            allowance = View(x), payments,
            trip = trip is null ? null : new { trip.Id, trip.No, status = trip.Status, trip.Product, trip.QtyRequested, customer = trip.Snapshot?.CustomerName, site = trip.Snapshot?.Site, plate = trip.Snapshot?.Plate },
            createdBy = users.GetValueOrDefault(x.CreatedBy), decidedBy = x.DecidedBy is { } u ? users.GetValueOrDefault(u) : null,
        });
    }

    private static object View(DriverAllowance x) => new
    {
        x.Id, x.TripId, x.TripNo, x.DriverId, x.DriverName, x.Amount, x.Source, status = x.Status, statusLabel = x.Status switch { ApprovalState.Approved => "معتمد", ApprovalState.Rejected => "مرفوض", _ => "بانتظار الاعتماد" },
        x.Paid, remaining = x.Status == ApprovalState.Approved ? x.Amount - x.Paid : 0, x.Note, x.CreatedAt, x.DecidedAt,
    };

    /// <summary>
    /// «احتساب الردود»: one allowance for every trip in the period that was delivered or approved, made by one of our drivers (not a carrier's) and has
    /// none yet, priced from the allowance tariff of its lane. Trips without a matching tariff are listed so the tariff can be added.
    /// </summary>
    [HttpPost("generate")]
    public async Task<IActionResult> Generate(AllowanceGenerate i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.Edit);
        var (fs, te) = KsaPeriod.Bounds(i.From, i.To);
        var done = db.DriverAllowances.Select(x => x.TripId);
        var q = db.Trips.Include(t => t.Loading).Where(t => !done.Contains(t.Id) && t.CarrierId == null
            && (t.Status == TripStatus.Approved || t.Status == TripStatus.AwaitingApproval || t.Status == TripStatus.UnderReview));
        if (fs != null) q = q.Where(t => (t.Loading != null ? t.Loading.At : t.CreatedAt) >= fs);
        if (te != null) q = q.Where(t => (t.Loading != null ? t.Loading.At : t.CreatedAt) < te);
        var trips = await q.ToListAsync();
        var carrierDrivers = await db.Drivers.Where(d => d.CarrierId != null).Select(d => d.Id).ToListAsync();
        var lines = await db.Tariffs.Where(t => t.Side == TariffSide.Allowance && t.IsActive).ToListAsync();
        var vkinds = await db.Vehicles.ToDictionaryAsync(v => v.Id, v => v.Kind);
        var created = new List<DriverAllowance>(); var missing = new List<object>();
        foreach (var t in trips.Where(t => !carrierDrivers.Contains(t.DriverId)))
        {
            var day = Ksa.Day(t.Loading?.At ?? t.CreatedAt);
            var hit = TariffMatch.Find(lines, new Lane(TariffSide.Allowance, day, t.CustomerId, null, t.StationId, t.Product, t.VehicleId is { } v ? vkinds.GetValueOrDefault(v) : null));
            if (hit is null) { missing.Add(new { t.Id, t.No, customer = t.Snapshot?.CustomerName, station = t.Snapshot?.StationName }); continue; }
            var x = new DriverAllowance { TripId = t.Id, TripNo = t.No, DriverId = t.DriverId, DriverName = t.Snapshot?.DriverName ?? "", Amount = TariffMatch.Price(hit.Basis, hit.Rate, OrderRules.Planned(t), 1, hit.MinCharge),
                TariffId = hit.Id, Source = "tariff", CreatedBy = a.UserId };
            db.DriverAllowances.Add(x); created.Add(x);
            audit.Write(a, "trip", t.Id, "احتساب رد السائق", $"{x.DriverName} · {x.Amount:#,0.00} ({TariffMatch.Describe(hit)})");
        }
        await db.SaveChangesAsync();
        return Ok(new { created = created.Count, amount = created.Sum(x => x.Amount), rows = created.Select(View), missing });
    }

    [HttpPost]
    public async Task<IActionResult> Add(AllowanceInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.Edit);
        var t = await db.Trips.FirstOrDefaultAsync(x => x.Id == i.TripId) ?? throw new NotFoundException("الرحلة");
        if (t.Status == TripStatus.Cancelled) throw new DomainException("الرحلة ملغاة.");
        if (await db.DriverAllowances.AnyAsync(x => x.TripId == t.Id)) throw new DomainException($"للرحلة {t.No} رد مسجّل من قبل.");
        var x = new DriverAllowance { TripId = t.Id, TripNo = t.No, DriverId = t.DriverId, DriverName = t.Snapshot?.DriverName ?? "", Amount = InvoiceMath.Round(i.Amount), Source = "manual", Note = i.Note.Trim(), CreatedBy = a.UserId };
        db.DriverAllowances.Add(x);
        audit.Write(a, "trip", t.Id, "إضافة رد السائق يدويًا", $"{x.DriverName} · {x.Amount:#,0.00} — {x.Note}");
        await db.SaveChangesAsync();
        return Ok(View(x));
    }

    [HttpPost("{id:guid}/approve")] public Task<IActionResult> Approve(Guid id, DecisionNote i) => Decide(id, true, i.Note);
    [HttpPost("{id:guid}/reject")] public Task<IActionResult> Reject(Guid id, DecisionNote i) => Decide(id, false, i.Note);

    private async Task<IActionResult> Decide(Guid id, bool ok, string? note)
    {
        var a = await actor.GetAsync(); a.Require(Section.Approve, PermissionLevel.Edit);
        var x = await db.DriverAllowances.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("رد السائق");
        if (x.Status != ApprovalState.Pending) throw new DomainException("تم البت في هذا الرد.");
        if (!ok && string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب سبب الرفض.");
        (x.Status, x.DecidedBy, x.DecidedAt) = (ok ? ApprovalState.Approved : ApprovalState.Rejected, a.UserId, DateTimeOffset.UtcNow);
        if (!string.IsNullOrWhiteSpace(note)) x.Note = note.Trim();
        audit.Write(a, "trip", x.TripId, ok ? "اعتماد رد السائق" : "رفض رد السائق", $"{x.DriverName} · {x.Amount:#,0.00}" + (note is null ? "" : " — " + note));
        if (ok && posting != null) await posting.OnAllowanceApprovedAsync(a, x);   // «المحاسبة»: Dr allowance cost / Cr driver dues
        await db.SaveChangesAsync();
        return Ok(View(x));
    }

    [HttpPost("{id:guid}/pay")]
    public async Task<IActionResult> Pay(Guid id, PayInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.Edit);   // before the lookup: no existence or state hints without the right
        var x = await db.DriverAllowances.FirstOrDefaultAsync(r => r.Id == id) ?? throw new NotFoundException("رد السائق");
        if (x.Status != ApprovalState.Approved) throw new DomainException("اعتمد الرد قبل سداده.");
        x.Paid = await pay.PayAsync(a, "allowance", x.Id, x.TripNo, x.Amount, x.Paid, i, "trip");
        await db.SaveChangesAsync();
        return Ok(View(x));
    }
}

[ApiController, Route("api/carrier-bills"), Module(Modules.Logistics)]
public class CarrierBillsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, PaymentService pay, PostingEngine? posting = null) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? carrierId, [FromQuery] BillStatus? status)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var q = db.CarrierBills.Include(b => b.Lines).AsQueryable();
        if (carrierId is { } c) q = q.Where(b => b.CarrierId == c);
        if (status is { } s) q = q.Where(b => b.Status == s);
        var rows = await q.OrderByDescending(b => b.Date).ThenByDescending(b => b.CreatedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(rows.Select(View));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var b = await db.CarrierBills.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("فاتورة الناقل");
        var payments = await db.Payments.Where(p => p.Kind == "bill" && p.DocId == id).OrderBy(p => p.Date).ToListAsync();
        return Ok(new { bill = View(b), payments });
    }

    private static object View(CarrierBill b) => new
    {
        b.Id, b.No, b.CarrierId, b.PartyName, b.SupplierInvoiceNo, b.Date, b.DueDate, status = b.Status, statusLabel = b.Status == BillStatus.Approved ? "معتمدة" : "مسودة",
        b.VatRate, b.Subtotal, b.Vat, b.Total, b.Paid, remaining = b.Total - b.Paid, b.Note, b.CreatedAt, b.ApprovedAt,
        lines = b.Lines.OrderBy(l => l.LineNo).Select(l => new { l.Id, l.LineNo, l.TripId, l.TripNo, l.StageId, l.VehicleId, l.Description, l.Amount }),
    };

    /// <summary>
    /// The carrier's work not billed yet, with the agreed / tariff estimate — the lines a new bill starts from: its whole trips (trips without
    /// stages), and its own stages of staged trips (a carrier bills only its stage; the other stages are other carriers').
    /// </summary>
    [HttpGet("unbilled")]
    public async Task<IActionResult> Unbilled([FromQuery] Guid carrierId)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var billed = db.CarrierBillLines.Where(l => l.TripId != null && l.StageId == null).Select(l => l.TripId!.Value);
        var billedStages = db.CarrierBillLines.Where(l => l.StageId != null).Select(l => l.StageId!.Value);
        var trips = await db.Trips.Include(t => t.Loading).Where(t => t.CarrierId == carrierId && t.Status != TripStatus.Cancelled && !billed.Contains(t.Id)
                && !db.TripStages.Any(s => s.TripId == t.Id)).OrderBy(t => t.CreatedAt).ToListAsync();
        var stages = await db.TripStages.Where(s => s.CarrierId == carrierId && !billedStages.Contains(s.Id)).ToListAsync();
        var stageTripIds = stages.Select(s => s.TripId).Distinct().ToList();
        var stageTrips = await db.Trips.Include(t => t.Loading).Where(t => stageTripIds.Contains(t.Id) && t.Status != TripStatus.Cancelled).ToDictionaryAsync(t => t.Id);
        var rows = trips.Select(t => new { t.Id, t.No, stageId = (Guid?)null, stageSeq = (int?)null, from = t.Snapshot?.StationName, to = t.Snapshot?.CustomerName, status = TripWorkflow.Label(t.Status),
                plate = t.Snapshot?.Plate, customer = t.Snapshot?.CustomerName, qty = OrderRules.Planned(t), estimate = t.CarrierCost, source = t.CarrierCostSource, t.VehicleId, at = t.CreatedAt })
            .Concat(stages.Where(s => stageTrips.ContainsKey(s.TripId)).Select(s =>
            {
                var t = stageTrips[s.TripId];
                return new { t.Id, t.No, stageId = (Guid?)s.Id, stageSeq = (int?)s.Seq, from = (string?)s.From, to = (string?)s.To, status = $"{TripWorkflow.Label(t.Status)} · المرحلة {s.Seq} {StageCost.Label(s.Status)}",
                    plate = s.Plate ?? t.Snapshot?.Plate, customer = t.Snapshot?.CustomerName, qty = OrderRules.Planned(t), estimate = s.Cost, source = s.CostSource, VehicleId = s.VehicleId, at = t.CreatedAt };
            }))
            .OrderBy(x => x.at).ToList();
        return Ok(rows);
    }

    [HttpPost]
    public async Task<IActionResult> Add(BillInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.Edit);
        Carrier? carrier = i.CarrierId is { } cid ? await db.Carriers.FirstOrDefaultAsync(c => c.Id == cid) ?? throw new NotFoundException("الناقل") : null;
        var party = carrier?.Name ?? i.PartyName?.Trim();
        if (string.IsNullOrWhiteSpace(party)) throw new DomainException("حدّد الناقل أو اسم المورد.");
        var supplierNo = i.SupplierInvoiceNo.Trim();
        if (await db.CarrierBills.AnyAsync(b => b.PartyName == party && b.SupplierInvoiceNo == supplierNo))
            throw new DomainException($"فاتورة «{party}» رقم {supplierNo} مسجّلة من قبل.");
        var tripIds = i.Lines.Where(l => l.TripId != null).Select(l => l.TripId!.Value).Distinct().ToList();
        if (i.Lines.Any(l => l.StageId != null && l.TripId == null)) throw new DomainException("حدّد رحلة المرحلة.");
        var keys = i.Lines.Where(l => l.TripId != null).Select(l => (l.TripId!.Value, l.StageId)).ToList();
        if (keys.Count != keys.Distinct().Count()) throw new DomainException("الرحلة مكررة في الفاتورة.");
        var trips = await db.Trips.Where(t => tripIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id);
        var stages = await db.TripStages.Where(s => tripIds.Contains(s.TripId)).ToListAsync();
        foreach (var (id, stageId) in keys)
        {
            var t = trips.GetValueOrDefault(id) ?? throw new NotFoundException("الرحلة");
            var mine = stages.Where(s => s.TripId == id).ToList();
            if (stageId is { } sid)
            {
                var st = mine.FirstOrDefault(s => s.Id == sid) ?? throw new NotFoundException("المرحلة");
                if (carrier != null && st.CarrierId != carrier.Id) throw new DomainException($"المرحلة {st.Seq} من الرحلة {t.No} ليست مرحلة الناقل {carrier.Name}.");
            }
            else
            {
                // a staged trip is billed per stage: each carrier its own stage, never the whole trip
                if (mine.Count > 0) throw new DomainException($"الرحلة {t.No} متعددة المراحل: تُفوتر كل مرحلة لناقلها (اختر المرحلة).");
                if (carrier != null && t.CarrierId != carrier.Id) throw new DomainException($"الرحلة {t.No} ليست من رحلات الناقل {carrier.Name}.");
            }
        }
        var stageIds = keys.Where(k => k.StageId != null).Select(k => k.StageId!.Value).ToList();
        var wholeIds = keys.Where(k => k.StageId == null).Select(k => k.Item1).ToList();
        var already = await db.CarrierBillLines.Where(l => (l.StageId != null && stageIds.Contains(l.StageId.Value)) || (l.StageId == null && l.TripId != null && wholeIds.Contains(l.TripId.Value)))
            .Select(l => l.TripNo).ToListAsync();
        if (already.Count > 0) throw new DomainException($"الرحلات {string.Join("، ", already.Distinct())} مفوترة في فاتورة ناقل أخرى.");
        var company = await CompanySettings.GetAsync(db);
        var b = new CarrierBill
        {
            No = await DocNumbers.NextAsync(db, "CB"), CarrierId = carrier?.Id, PartyName = party, SupplierInvoiceNo = supplierNo, Date = i.Date,
            DueDate = i.DueDate ?? i.Date.AddDays(carrier?.PaymentDays ?? 30), VatRate = i.VatRate ?? company.VatRate, Note = i.Note?.Trim(), CreatedBy = a.UserId,
        };
        var n = 0;
        foreach (var l in i.Lines)
        {
            var t = l.TripId is { } tid ? trips[tid] : null;
            var st = l.StageId is { } sid ? stages.First(x => x.Id == sid) : null;
            b.Lines.Add(new CarrierBillLine { BillId = b.Id, LineNo = ++n, TripId = t?.Id, TripNo = t?.No, StageId = st?.Id, VehicleId = st?.VehicleId ?? t?.VehicleId ?? l.VehicleId, Amount = InvoiceMath.Round(l.Amount),
                Description = string.IsNullOrWhiteSpace(l.Description) ? (t is null ? "بند" : st is null ? $"نقل الرحلة {t.No} · {t.Snapshot?.CustomerName}" : $"الرحلة {t.No} · المرحلة {st.Seq}: {st.From} ← {st.To}") : l.Description.Trim() });
        }
        (b.Subtotal, b.Vat, b.Total) = InvoiceMath.Totals(b.Lines.Select(l => l.Amount), b.VatRate);
        db.CarrierBills.Add(b);
        audit.Write(a, "carrierBill", b.Id, "تسجيل فاتورة ناقل", $"{b.No} · {party} رقم {supplierNo} · {b.Lines.Count} بند · {b.Total:#,0.00}");
        foreach (var l in b.Lines.Where(l => l.TripId != null))
            audit.Write(a, "trip", l.TripId!.Value, "فاتورة الناقل", $"{b.No} · {(l.StageId is null ? "" : $"المرحلة {stages.First(x => x.Id == l.StageId).Seq} · ")}{l.Amount:#,0.00}");
        await db.SaveChangesAsync();
        return Ok(View(b));
    }

    [HttpPost("{id:guid}/approve")]
    public async Task<IActionResult> Approve(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Approve, PermissionLevel.Edit); a.Require(Section.Costs, PermissionLevel.View);
        var b = await db.CarrierBills.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("فاتورة الناقل");
        if (b.Status != BillStatus.Draft) throw new DomainException("الفاتورة معتمدة من قبل.");
        (b.Status, b.ApprovedBy, b.ApprovedAt) = (BillStatus.Approved, a.UserId, DateTimeOffset.UtcNow);
        audit.Write(a, "carrierBill", b.Id, "اعتماد فاتورة الناقل", $"{b.No} · {b.Total:#,0.00}");
        if (posting != null) await posting.OnBillApprovedAsync(a, b);   // «المحاسبة»: Dr carrier cost + input VAT / Cr payable
        await db.SaveChangesAsync();
        return Ok(View(b));
    }

    [HttpPost("{id:guid}/pay")]
    public async Task<IActionResult> Pay(Guid id, PayInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.Edit);   // before the lookup: no existence or state hints without the right
        var b = await db.CarrierBills.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("فاتورة الناقل");
        if (b.Status != BillStatus.Approved) throw new DomainException("اعتمد الفاتورة قبل سدادها.");
        b.Paid = await pay.PayAsync(a, "bill", b.Id, b.No, b.Total, b.Paid, i, "carrierBill");
        await db.SaveChangesAsync();
        return Ok(View(b));
    }
}

[ApiController, Route("api/costs"), Module(Modules.Logistics)]
public class OperatingCostsController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? vehicleId, [FromQuery] Guid? tripId, [FromQuery] CostKind? kind, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var q = db.OperatingCosts.AsQueryable();
        if (vehicleId is { } v) q = q.Where(x => x.VehicleId == v);
        if (tripId is { } t) q = q.Where(x => x.TripId == t);
        if (kind is { } k) q = q.Where(x => x.Kind == k);
        var (fs, te) = KsaPeriod.Bounds(from, to);
        if (fs != null) q = q.Where(x => x.At >= fs);
        if (te != null) q = q.Where(x => x.At < te);
        var rows = await q.OrderByDescending(x => x.At).Take(ExportMode.Cap(HttpContext, 2000)).ToListAsync();
        return Ok(new
        {
            rows = rows.Select(View),
            totals = rows.GroupBy(r => r.Kind).Select(g => new { kind = g.Key, label = LogisticsLabels.Cost(g.Key), amount = g.Sum(x => x.Amount), liters = g.Sum(x => x.Liters ?? 0), count = g.Count() }),
        });
    }

    private static object View(OperatingCost x) => new
    {
        x.Id, kind = x.Kind, kindLabel = LogisticsLabels.Cost(x.Kind), x.VehicleId, x.Plate, x.TripId, x.TripNo, x.At, x.Liters, x.Amount,
        pricePerLiter = x.Liters is > 0 ? Math.Round(x.Amount / x.Liters.Value, 3) : (decimal?)null, x.Vendor, x.Source, x.ExternalRef, x.Note, x.CreatedAt,
    };

    /// <summary>One cost on a truck (from the trip when given). An external reference (fuel card transaction…) is recorded once.</summary>
    [HttpPost]
    public async Task<IActionResult> Add(CostInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.Edit);
        var trip = i.TripId is { } tid ? await db.Trips.FirstOrDefaultAsync(t => t.Id == tid) ?? throw new NotFoundException("الرحلة") : null;
        var vehicleId = i.VehicleId ?? trip?.VehicleId ?? throw new DomainException("حدّد الشاحنة.");
        if (trip?.VehicleId is { } tv && i.VehicleId is { } iv && tv != iv) throw new DomainException($"الرحلة {trip.No} ليست على هذه الشاحنة.");
        var v = await db.Vehicles.FirstOrDefaultAsync(x => x.Id == vehicleId) ?? throw new NotFoundException("الشاحنة");
        if (i.Kind == CostKind.Fuel && i.Liters is null or 0) throw new DomainException("أدخل اللترات لتكلفة الديزل.");
        var ext = string.IsNullOrWhiteSpace(i.ExternalRef) ? null : i.ExternalRef.Trim();
        if (ext != null && await db.OperatingCosts.AnyAsync(x => x.Source == "manual" && x.ExternalRef == ext)) throw new DomainException($"المرجع {ext} مسجّل من قبل.");
        var c = new OperatingCost
        {
            Kind = i.Kind, VehicleId = v.Id, Plate = v.Plate, TripId = trip?.Id, TripNo = trip?.No, At = i.At ?? DateTimeOffset.UtcNow, Liters = i.Liters, Amount = InvoiceMath.Round(i.Amount),
            Vendor = i.Vendor?.Trim(), ExternalRef = ext, Note = i.Note?.Trim(), CreatedBy = a.UserId,
        };
        db.OperatingCosts.Add(c);
        audit.Write(a, trip is null ? "vehicle" : "trip", trip?.Id ?? v.Id, "تسجيل تكلفة تشغيل", $"{LogisticsLabels.Cost(c.Kind)} · {v.Plate} · {c.Amount:#,0.00}" + (c.Liters is { } l ? $" · {l:#,0.##} لتر" : ""));
        await db.SaveChangesAsync();
        return Ok(View(c));
    }
}

/// <summary>Customer collections against issued invoices («التحصيل»).</summary>
[ApiController, Route("api/invoices")]
public class InvoiceCollectionsController(FuelUpDb db, ActorAccessor actor, PaymentService pay) : ControllerBase
{
    [HttpPost("{id:guid}/collect")]
    public async Task<IActionResult> Collect(Guid id, PayInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.Edit);   // before the lookup: no existence or state hints without the right
        var inv = await db.Invoices.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفاتورة");
        if (inv.Status != InvoiceStatus.Issued) throw new DomainException("أصدر الفاتورة قبل تسجيل التحصيل.");
        var paid = await db.Payments.Where(p => p.Kind == "invoice" && p.DocId == id).SumAsync(p => (decimal?)p.Amount) ?? 0;
        var due = inv.Total + (await InvoiceBook.NotesAsync(db, [id])).GetValueOrDefault(id);   // credit / debit notes change what is due
        var total = await pay.PayAsync(a, "invoice", inv.Id, inv.No, due, paid, i, "invoice");
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (i.ClientId is { } cid && e.InnerException is Npgsql.PostgresException { SqlState: "23505" })
        {
            // the same payment sent twice at once (double click, retry): the other request recorded it; answer as a retry would
            db.ChangeTracker.Clear();
            var same = await db.Payments.AsNoTracking().FirstOrDefaultAsync(x => x.ClientId == cid);
            if (same is null || same.DocId != inv.Id) throw;
            total = await db.Payments.Where(p => p.Kind == "invoice" && p.DocId == id).SumAsync(p => (decimal?)p.Amount) ?? 0;
        }
        return Ok(new { inv.Id, inv.No, inv.Total, collected = total, remaining = due - total });
    }

    [HttpGet("{id:guid}/collections")]
    public async Task<IActionResult> Collections(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        return Ok(await db.Payments.Where(p => p.Kind == "invoice" && p.DocId == id).OrderBy(p => p.Date).ToListAsync());
    }
}
