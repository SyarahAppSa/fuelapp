using System.Globalization;
using FuelUp.Domain;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Infrastructure;

/// <summary>
/// «سجل الخزان»: the append-only ledger of a customer site tank. Movements of one tank are serialised by a row lock on the tank
/// (inside the caller's transaction), so the sequence and the balance after each movement never interleave.
/// </summary>
public class TankLedger(FuelUpDb db, AuditWriter audit)
{
    /// <summary>Row lock on the tank. Needs a transaction on PostgreSQL (the caller opens one).</summary>
    public async Task LockAsync(Guid tankId, CancellationToken ct = default)
    {
        if (db.IsPostgres && db.Database.CurrentTransaction is not null)
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM site_tanks WHERE id = {tankId} FOR UPDATE", ct);
    }

    /// <summary>The tank with its current balance (re-read after the lock unless already changed in this unit of work).</summary>
    private async Task<SiteTank> FreshAsync(Guid tankId, CancellationToken ct)
    {
        var local = db.SiteTanks.Local.FirstOrDefault(x => x.Id == tankId);
        if (local is not null)
        {
            if (db.Entry(local).State == EntityState.Unchanged) await db.Entry(local).ReloadAsync(ct);
            return local;
        }
        return await db.SiteTanks.FirstOrDefaultAsync(x => x.Id == tankId, ct) ?? throw new NotFoundException("الخزان");
    }

    /// <summary>Appends a movement (validated by <see cref="TankMath"/>) and moves the tank's book balance. Saved by the caller.</summary>
    public async Task<TankMovement> PostAsync(Actor a, Guid tankId, TankMovementKind kind, decimal qty, DateTimeOffset? at = null, Guid? tripId = null, Guid? orderId = null,
        Guid? otherTankId = null, string? reference = null, string? note = null, CancellationToken ct = default)
    {
        await LockAsync(tankId, ct);
        var tank = await FreshAsync(tankId, ct);
        if (!tank.IsActive && kind != TankMovementKind.Receipt) throw new DomainException($"الخزان «{tank.Name}» موقوف.");
        var before = tank.Balance;
        var (signed, after) = TankMath.Apply(before, kind, qty);
        var m = new TankMovement
        {
            TankId = tank.Id, Seq = tank.LastSeq + 1, Kind = kind, Qty = signed, BalanceAfter = after, TripId = tripId, OrderId = orderId, OtherTankId = otherTankId,
            Ref = reference, Note = note, At = at ?? DateTimeOffset.UtcNow, ByUserId = a.UserId,
            BookBefore = kind == TankMovementKind.Count ? before : null, Actual = kind == TankMovementKind.Count ? qty : null,
        };
        tank.LastSeq = m.Seq; tank.Balance = after;
        db.TankMovements.Add(m);
        audit.Write(a, "tank", tank.Id, TankMath.Label(kind), $"{Num(signed)} · الرصيد {Num(after)}" + (reference is null ? "" : $" · {reference}") + (string.IsNullOrWhiteSpace(note) ? "" : $" — {note}"),
            Num(before), Num(after));
        return m;
    }

    /// <summary>
    /// The tank an approved trip delivers into: the trip's tank, else its order's tank, else the site's only active tank.
    /// Returns the reason when none can be chosen (shown in «مطابقة الشحنة» as «لم يُضف للمخزون»).
    /// </summary>
    public async Task<(Guid? TankId, string? Reason)> ResolveAsync(Trip t, CancellationToken ct = default)
    {
        if (t.TankId is { } tid) return (tid, null);
        if (t.OrderId is { } oid && await db.Orders.Where(o => o.Id == oid).Select(o => o.TankId).FirstOrDefaultAsync(ct) is { } otid) return (otid, null);
        var tanks = await db.SiteTanks.Where(x => x.CustomerId == t.CustomerId && x.IsActive).Select(x => x.Id).Take(2).ToListAsync(ct);
        return tanks.Count switch
        {
            0 => (null, "لا يوجد خزان مسجّل لموقع العميل"),
            1 => (tanks[0], null),
            _ => (null, "للموقع أكثر من خزان ولم يُحدَّد خزان الرحلة أو الطلب"),
        };
    }

    /// <summary>
    /// «الاستلام في الخزان»: an approved trip with a delivered receipt adds one Receipt movement of the receipt quantity to its tank.
    /// Idempotent (an existing receipt movement of the trip is returned; the database also refuses a second one). Nothing when no tank resolves.
    /// </summary>
    public async Task<TankMovement?> ReceiveTripAsync(Actor a, Trip t, CancellationToken ct = default)
    {
        if (t.Status != TripStatus.Approved) return null;
        var existing = db.TankMovements.Local.FirstOrDefault(m => m.TripId == t.Id && m.Kind == TankMovementKind.Receipt)
                       ?? await db.TankMovements.FirstOrDefaultAsync(m => m.TripId == t.Id && m.Kind == TankMovementKind.Receipt, ct);
        if (existing is not null) return existing;
        // direct fueling of equipment from the tanker («تزويد مباشر») is consumption, never stock: only the tank stops enter the tank
        var qty = DirectFuel.TankReceipt(t);
        if (qty is not > 0) return null;
        var (tankId, _) = await ResolveAsync(t, ct);
        if (tankId is not { } id) return null;
        var receipts = string.Join("، ", t.Deliveries.Where(d => d.SubmittedAt != null && !DirectFuel.IsEquipment(d) && !string.IsNullOrEmpty(d.ReceiptNo)).Select(d => d.ReceiptNo));
        var at = t.Deliveries.Where(d => d.SubmittedAt != null).Select(d => d.SubmittedAt).Max() ?? t.ApprovedAt ?? DateTimeOffset.UtcNow;
        var m = await PostAsync(a, id, TankMovementKind.Receipt, qty.Value, at, t.Id, t.OrderId, null, string.IsNullOrEmpty(receipts) ? t.No : receipts, $"الرحلة {t.No}", ct);
        audit.Write(a, "trip", t.Id, "إضافة الكمية لرصيد خزان الموقع", $"{Num(m.Qty)} لتر · الرصيد بعدها {Num(m.BalanceAfter)}");
        return m;
    }

    private static string Num(decimal v) => v.ToString("#,0.##", CultureInfo.InvariantCulture);
}
