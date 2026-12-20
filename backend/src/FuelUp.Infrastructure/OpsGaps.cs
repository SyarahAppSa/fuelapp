using System.Globalization;
using FuelUp.Domain;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Infrastructure;

/// <summary>
/// «رسوم الانتظار التلقائية»: from the trip's gate times (arrival → start of loading / unloading) and the waiting tariff of the customer's
/// contract (free minutes, then a rate per hour; optionally the carrier's rate), one <see cref="TripCharge"/> of kind Waiting is proposed per gate
/// (Source "auto", Pending). It still needs the usual approval. A pending proposal follows the times (amount updated, or withdrawn when the
/// waiting falls within the free minutes); a decided one (approved / rejected) is never touched again. Saved by the caller.
/// </summary>
public class WaitingService(FuelUpDb db, AuditWriter audit)
{
    public record GateWait(WaitingRules.Gate Gate, int? Minutes, int? Free, int Billable, decimal? Amount, decimal? CarrierAmount, TripCharge? Charge);

    private static DateOnly Day(DateTimeOffset t) => DateOnly.FromDateTime(t.UtcDateTime.AddHours(3));

    /// <summary>The contract that prices the trip: its order's contract, else the customer's contract in force on the trip day (newest).</summary>
    public async Task<Contract?> ContractAsync(Trip t, CancellationToken ct = default)
    {
        if (t.OrderId is { } oid && await db.Orders.Where(o => o.Id == oid).Select(o => o.ContractId).FirstOrDefaultAsync(ct) is { } cid
            && await db.Contracts.FirstOrDefaultAsync(c => c.Id == cid, ct) is { } own) return own;
        var day = Day(t.Loading?.At ?? t.CreatedAt);
        return (await db.Contracts.Where(c => c.CustomerId == t.CustomerId && c.Status == ContractStatus.Active).ToListAsync(ct))
            .Where(c => c.From <= day && (c.To is null || c.To >= day)).OrderByDescending(c => c.From).ThenByDescending(c => c.CreatedAt).FirstOrDefault();
    }

    /// <summary>The waiting at each gate of the trip and what the contract tariff makes of it (no changes).</summary>
    public async Task<(Contract? Contract, List<GateWait> Gates)> EvaluateAsync(Trip t, CancellationToken ct = default)
    {
        var c = await ContractAsync(t, ct);
        var charges = db.TripCharges.Local.Where(x => x.TripId == t.Id && x.Source == "auto" && db.Entry(x).State != EntityState.Deleted).ToList();
        foreach (var x in await db.TripCharges.Where(x => x.TripId == t.Id && x.Source == "auto").ToListAsync(ct))
            if (x.Source == "auto" && !charges.Contains(x) && db.Entry(x).State != EntityState.Deleted) charges.Add(x);
        var carrierOf = await CarriersAsync(t, ct);
        var list = new List<GateWait>();
        foreach (var g in WaitingRules.Gates(t))
        {
            var charge = charges.FirstOrDefault(x => x.Gate == g.Key);
            if (g.Minutes is not { } m || c?.WaitRatePerHour is not { } rate) { list.Add(new(g, g.Minutes, c?.WaitFreeMinutes, 0, null, null, charge)); continue; }
            var free = c.WaitFreeMinutes ?? 0;
            var (billable, amount) = WaitingRules.Charge(m, free, rate);
            decimal? buy = c.WaitCarrierRatePerHour is { } br && carrierOf(g) != null ? WaitingRules.Charge(m, free, br).Amount : null;
            list.Add(new(g, m, free, billable, amount, buy, charge));
        }
        return (c, list);
    }

    /// <summary>The carrier holding the load at a gate: the first stage's carrier at loading, the last stage's at unloading, else the trip's carrier.</summary>
    private async Task<Func<WaitingRules.Gate, Guid?>> CarriersAsync(Trip t, CancellationToken ct)
    {
        var stages = await db.TripStages.Where(s => s.TripId == t.Id).OrderBy(s => s.Seq).Select(s => s.CarrierId).ToListAsync(ct);
        if (stages.Count == 0) return _ => t.CarrierId;
        return g => g.IsLoading ? stages[0] : stages[^1];
    }

    /// <summary>Creates, updates or withdraws the pending automatic waiting charges of the trip. Returns the gates as evaluated.</summary>
    public async Task<List<GateWait>> ProposeAsync(Actor a, Trip t, CancellationToken ct = default)
    {
        if (t.Status == TripStatus.Cancelled) return [];
        var (c, gates) = await EvaluateAsync(t, ct);
        if (c?.WaitRatePerHour is null) return gates;
        var result = new List<GateWait>();
        foreach (var w in gates)
        {
            var x = w.Charge;
            if (x is { Status: not ApprovalState.Pending }) { result.Add(w); continue; }   // decided: never re-proposed
            var label = WaitingRules.GateLabel(w.Gate.Key);
            if (w.Billable > 0 && w.Amount is > 0 && w.Minutes is { } m)
            {
                var note = $"{label}: {WaitingRules.Describe(m, w.Free ?? 0, c.WaitRatePerHour!.Value)} · العقد {c.No}";
                if (x is null)
                {
                    x = new TripCharge { TripId = t.Id, OrderId = t.OrderId, Kind = "Waiting", Source = "auto", Gate = w.Gate.Key, Amount = w.Amount.Value, CarrierAmount = w.CarrierAmount,
                        Minutes = m, FreeMinutes = w.Free, Note = note, CreatedBy = a.UserId };
                    db.TripCharges.Add(x);
                    audit.Write(a, "trip", t.Id, "اقتراح رسوم انتظار", $"{note} = {x.Amount:0.00}" + (x.CarrierAmount is { } ca ? $" · حصة الناقل {ca:0.00}" : ""));
                    if (t.OrderId is { } oid) audit.Write(a, "order", oid, "اقتراح رسوم انتظار", $"{t.No} · {label} {x.Amount:0.00}");
                }
                else if (x.Amount != w.Amount || x.Minutes != m || x.CarrierAmount != w.CarrierAmount)
                {
                    var old = $"{x.Amount:0.00}";
                    (x.Amount, x.Minutes, x.FreeMinutes, x.CarrierAmount, x.Note) = (w.Amount.Value, m, w.Free, w.CarrierAmount, note);
                    audit.Write(a, "trip", t.Id, "تحديث مقترح رسوم الانتظار", note, old, $"{x.Amount:0.00}");
                }
                result.Add(w with { Charge = x });
            }
            else
            {
                if (x is not null)
                {
                    // rows are never deleted (the application role has no DELETE): the proposal is closed as withdrawn, out of every total
                    (x.Status, x.Source, x.DecidedAt, x.DecisionNote) = (ApprovalState.Rejected, "withdrawn", DateTimeOffset.UtcNow, "سُحب تلقائيًا: الانتظار ضمن الدقائق المجانية");
                    audit.Write(a, "trip", t.Id, "سحب مقترح رسوم الانتظار", $"{label}: الانتظار ضمن الدقائق المجانية", $"{x.Amount:0.00}", null);
                }
                result.Add(w with { Charge = null });
            }
        }
        return result;
    }
}

/// <summary>Equipment meters (hour / km) must not go backwards, whether the fuel came from a site tank issue or directly from a tanker.</summary>
public static class EquipmentMeterRules
{
    /// <summary>
    /// The equipment as written on a direct-fueling stop, matched to the register («سجل المعدات») by code or name: the registered name is stored,
    /// since the name is the join key of site consumption. Unknown text stays as typed (free text is allowed, as for tank issues).
    /// </summary>
    public static async Task<string> ResolveAsync(FuelUpDb db, string text, CancellationToken ct = default)
    {
        var t = text.Trim(); var code = t.ToUpperInvariant();
        var reg = await db.EquipmentRegister.Where(e => e.Name == t || e.Code == code).Select(e => new { e.Name, e.IsActive }).FirstOrDefaultAsync(ct);
        if (reg is { IsActive: false }) throw new DomainException($"المعدة «{reg.Name}» موقوفة في سجل المعدات.");
        return reg?.Name ?? t;
    }

    public static async Task CheckMeterAsync(FuelUpDb db, string equipment, decimal? meter, DateTimeOffset at, Guid? exceptDelivery, CancellationToken ct = default)
    {
        if (meter is not { } em) return;
        var fromTank = await db.TankMovements.Where(m => m.Kind == TankMovementKind.Issue && m.Equipment == equipment && m.EquipmentMeter != null && m.At <= at)
            .OrderByDescending(m => m.At).Select(m => new { m.At, m.EquipmentMeter }).FirstOrDefaultAsync(ct);
        var direct = await db.TripDeliveries.Where(d => d.Equipment == equipment && d.EquipmentMeter != null && d.Id != exceptDelivery && d.SubmittedAt != null && d.SubmittedAt <= at)
            .OrderByDescending(d => d.SubmittedAt).Select(d => new { At = d.SubmittedAt!.Value, d.EquipmentMeter }).FirstOrDefaultAsync(ct);
        var cands = new List<(DateTimeOffset At, decimal Meter)>();
        if (fromTank?.EquipmentMeter is { } m1) cands.Add((fromTank.At, m1));
        if (direct?.EquipmentMeter is { } m2) cands.Add((direct.At, m2));
        decimal? last = cands.Count == 0 ? null : cands.MaxBy(x => x.At).Meter;
        if (last is { } l && em < l)
            throw new DomainException($"عداد المعدة «{equipment}» أقل من آخر قراءة مسجلة ({l.ToString("#,0.##", CultureInfo.InvariantCulture)}).");
    }
}
