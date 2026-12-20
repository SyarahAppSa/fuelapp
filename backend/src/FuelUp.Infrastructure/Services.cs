using System.ComponentModel.DataAnnotations;
using System.Globalization;
using FuelUp.Domain;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Infrastructure;

/// <summary>Who is acting. Built from the JWT in the API, and by hand in tests.</summary>
public record Actor(Guid UserId, Guid? DriverId, IReadOnlyDictionary<Section, PermissionLevel> Levels, Guid CompanyId = default, Role Role = Role.Custom, Guid SessionId = default,
    Guid? CarrierId = null, IReadOnlyList<Guid>? SiteIds = null, IReadOnlyList<Guid>? ContractIds = null)
{
    public bool Can(Section s, PermissionLevel min = PermissionLevel.View) => Levels.TryGetValue(s, out var l) && l >= min;
    public void Require(Section s, PermissionLevel min)
    {
        if (!Can(s, min)) throw new ForbiddenException();
    }
}

public sealed class ForbiddenException() : Exception("ليست لديك صلاحية لهذا الإجراء.");
public sealed class NotFoundException(string what) : Exception($"{what} غير موجود.");

/// <summary>Referenced ids must exist inside the caller's company (query filters + RLS hide other companies' rows).</summary>
public static class Refs
{
    public static async Task EnsureAsync<T>(FuelUpDb db, Guid? id, string label, CancellationToken ct = default) where T : Entity
    {
        if (id is { } v && !await db.Set<T>().AnyAsync(x => x.Id == v, ct)) throw new NotFoundException(label);
    }
}

public class AuditWriter(FuelUpDb db)
{
    public void Write(Actor a, string entity, Guid id, string action, string? detail = null, string? oldValue = null, string? newValue = null) =>
        db.Audit.Add(new AuditEntry { At = DateTimeOffset.UtcNow, UserId = a.UserId, Entity = entity, EntityId = id, Action = action, Detail = detail, OldValue = oldValue, NewValue = newValue });

    public void Notify(Guid? driverId, string text, string? reference = null)
    {
        if (driverId is null) return;
        db.Notifications.Add(new Notification { DriverId = driverId, Text = text, Ref = reference, At = DateTimeOffset.UtcNow });
    }
}

public class MeterLedger(FuelUpDb db)
{
    /// <summary>Row lock on the meter so two operations on the same meter can never interleave.</summary>
    public async Task LockAsync(Guid meterId, CancellationToken ct = default)
    {
        if (db.IsPostgres)
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM meters WHERE id = {meterId} FOR UPDATE", ct);
    }

    public async Task<decimal?> LastAsync(Guid meterId, CancellationToken ct = default) =>
        await db.MeterReadings.Where(r => r.MeterId == meterId).OrderByDescending(r => r.Seq).Select(r => (decimal?)r.Reading).FirstOrDefaultAsync(ct);

    public Task<bool> BaselinePendingAsync(Guid? meterId, CancellationToken ct = default) =>
        meterId is null ? Task.FromResult(false) :
        db.MeterBaselines.Where(x => x.MeterId == meterId).OrderByDescending(x => x.At).Select(x => x.State == ApprovalState.Pending).FirstOrDefaultAsync(ct);

    /// <summary>Validates against the latest reading in the database (inside the caller's transaction) and appends.</summary>
    public async Task AppendAsync(Actor a, Guid meterId, IReadOnlyList<(decimal Reading, string Kind)> readings, Guid? tripId, bool requireIncrease, DateTimeOffset? capturedAt, CancellationToken ct = default)
    {
        await LockAsync(meterId, ct);
        var pending = db.MeterReadings.Local.Where(r => r.MeterId == meterId && db.Entry(r).State == EntityState.Added).OrderBy(r => r.Seq).ToList();
        var last = pending.Count > 0 ? pending[^1].Reading : await LastAsync(meterId, ct);
        MeterRules.Validate(last, readings.Select(r => r.Reading).ToList(), requireIncrease);
        var seq = Math.Max(await db.MeterReadings.Where(r => r.MeterId == meterId).MaxAsync(r => (long?)r.Seq, ct) ?? 0, pending.Count > 0 ? pending[^1].Seq : 0);
        foreach (var (reading, kind) in readings)
            db.MeterReadings.Add(new MeterReading { MeterId = meterId, Seq = ++seq, Reading = reading, Kind = kind, TripId = tripId, At = DateTimeOffset.UtcNow, CapturedAt = capturedAt, ByUserId = a.UserId });
    }

    /// <summary>True when the meter is on a truck currently assigned to the acting driver.</summary>
    public Task<bool> IsDriversMeterAsync(Actor a, Guid meterId, CancellationToken ct = default) =>
        a.DriverId is not { } d ? Task.FromResult(false)
            : db.VehicleAssignments.AnyAsync(x => x.DriverId == d && x.To == null && db.Vehicles.Any(v => v.Id == x.VehicleId && v.MeterId == meterId), ct);

    public async Task SetBaselineAsync(Actor a, Guid meterId, decimal reading, CancellationToken ct = default)
    {
        if (!a.Can(Section.Meters, PermissionLevel.Edit) && !a.Can(Section.Driver, PermissionLevel.Edit)) throw new ForbiddenException();
        _ = await db.Meters.FindAsync([meterId], ct) ?? throw new NotFoundException("العداد");
        if (!a.Can(Section.Meters, PermissionLevel.Edit) && !await IsDriversMeterAsync(a, meterId, ct)) throw new ForbiddenException();   // a driver: his own truck's meter only
        await LockAsync(meterId, ct);
        if (await db.MeterBaselines.AnyAsync(x => x.MeterId == meterId, ct) || await db.MeterReadings.AnyAsync(r => r.MeterId == meterId, ct))
            throw new DomainException("للعداد قراءة تأسيسية مسجلة. لتغييرها استخدم «استبدال / تصفير».");
        var approved = a.Can(Section.Meters, PermissionLevel.Edit);
        db.MeterBaselines.Add(new MeterBaseline { MeterId = meterId, Reading = reading, State = approved ? ApprovalState.Approved : ApprovalState.Pending, At = DateTimeOffset.UtcNow, ByUserId = a.UserId, ApprovedBy = approved ? a.UserId : null, ApprovedAt = approved ? DateTimeOffset.UtcNow : null });
        await AppendAsync(a, meterId, [(reading, "قراءة تأسيسية")], null, false, null, ct);
    }

    public async Task ApproveBaselineAsync(Actor a, Guid meterId, CancellationToken ct = default)
    {
        a.Require(Section.Meters, PermissionLevel.Edit);
        if (!await db.Meters.AnyAsync(m => m.Id == meterId, ct)) throw new NotFoundException("العداد");
        var b = await db.MeterBaselines.Where(x => x.MeterId == meterId).OrderByDescending(x => x.At).FirstOrDefaultAsync(ct) ?? throw new NotFoundException("القراءة التأسيسية");
        b.State = ApprovalState.Approved; b.ApprovedBy = a.UserId; b.ApprovedAt = DateTimeOffset.UtcNow;
    }

    /// <summary>Replacement or zeroing: supervisor only, documented, keeps the full previous history.</summary>
    public async Task ResetAsync(Actor a, Guid meterId, string type, string reason, decimal newBaseline, string? newSerial, CancellationToken ct = default)
    {
        a.Require(Section.Meters, PermissionLevel.Edit);
        if (!await db.Meters.AnyAsync(m => m.Id == meterId, ct)) throw new NotFoundException("العداد");   // never write ledger rows for an unknown meter (or another company's)
        if (string.IsNullOrWhiteSpace(reason)) throw new DomainException("سبب الاستبدال أو التصفير مطلوب.");
        await LockAsync(meterId, ct);
        var last = await LastAsync(meterId, ct);
        db.MeterResets.Add(new MeterReset { MeterId = meterId, Type = type, Reason = reason, OldLast = last, NewBaseline = newBaseline, NewSerial = newSerial, At = DateTimeOffset.UtcNow, ByUserId = a.UserId });
        db.MeterBaselines.Add(new MeterBaseline { MeterId = meterId, Reading = newBaseline, State = ApprovalState.Approved, At = DateTimeOffset.UtcNow, ByUserId = a.UserId, ApprovedBy = a.UserId, ApprovedAt = DateTimeOffset.UtcNow });
        var seq = await db.MeterReadings.Where(r => r.MeterId == meterId).MaxAsync(r => (long?)r.Seq, ct) ?? 0;
        db.MeterReadings.Add(new MeterReading { MeterId = meterId, Seq = seq + 1, Reading = newBaseline, Kind = $"{type} (تأسيسية جديدة)", At = DateTimeOffset.UtcNow, ByUserId = a.UserId });
        if (!string.IsNullOrWhiteSpace(newSerial))
        {
            var m = await db.Meters.FindAsync([meterId], ct) ?? throw new NotFoundException("العداد");
            m.Serial = newSerial;
        }
    }
}

public class AssignmentService(FuelUpDb db, AuditWriter audit)
{
    public Task<Guid?> CurrentDriverOfVehicleAsync(Guid vehicleId, CancellationToken ct = default) =>
        db.VehicleAssignments.Where(x => x.VehicleId == vehicleId && x.To == null).Select(x => x.DriverId).FirstOrDefaultAsync(ct);

    public Task<Guid?> DefaultDriverOfCustomerAsync(Guid customerId, CancellationToken ct = default) =>
        db.CustomerAssignments.Where(x => x.CustomerId == customerId && x.To == null).Select(x => x.DriverId).FirstOrDefaultAsync(ct);

    public Task<List<Guid>> VehiclesOfDriverAsync(Guid driverId, CancellationToken ct = default) =>
        db.VehicleAssignments.Where(x => x.DriverId == driverId && x.To == null).Select(x => x.VehicleId).ToListAsync(ct);

    public async Task AssignVehicleAsync(Actor a, Guid vehicleId, Guid? driverId, string? note, CancellationToken ct = default)
    {
        a.Require(Section.Assign, PermissionLevel.Edit);
        await Refs.EnsureAsync<Vehicle>(db, vehicleId, "المركبة", ct);
        await Refs.EnsureAsync<Driver>(db, driverId, "السائق", ct);
        var now = DateTimeOffset.UtcNow;
        var open = await db.VehicleAssignments.FirstOrDefaultAsync(x => x.VehicleId == vehicleId && x.To == null, ct);
        if (open?.DriverId == driverId) return;
        if (open != null) { open.To = now; audit.Notify(open.DriverId, "أُلغي إسناد مركبة منك"); }
        if (driverId != null)
        {
            db.VehicleAssignments.Add(new VehicleAssignment { VehicleId = vehicleId, DriverId = driverId, From = now, ByUserId = a.UserId, Note = note });
            var plate = await db.Vehicles.Where(v => v.Id == vehicleId).Select(v => v.Plate).FirstAsync(ct);
            audit.Notify(driverId, $"أُسندت إليك المركبة {plate}");
        }
        audit.Write(a, "vehicle", vehicleId, "إسناد مركبة", $"{open?.DriverId} ← {driverId}", note);
    }

    public async Task AssignCustomerAsync(Actor a, Guid customerId, Guid? driverId, CancellationToken ct = default)
    {
        a.Require(Section.Assign, PermissionLevel.Edit);
        await Refs.EnsureAsync<Customer>(db, customerId, "العميل", ct);
        await Refs.EnsureAsync<Driver>(db, driverId, "السائق", ct);
        var now = DateTimeOffset.UtcNow;
        var open = await db.CustomerAssignments.FirstOrDefaultAsync(x => x.CustomerId == customerId && x.To == null, ct);
        if (open?.DriverId == driverId) return;
        if (open != null) open.To = now;
        if (driverId != null) db.CustomerAssignments.Add(new CustomerAssignment { CustomerId = customerId, DriverId = driverId, From = now, ByUserId = a.UserId });
        audit.Write(a, "customer", customerId, "السائق الافتراضي للعميل", $"{open?.DriverId} ← {driverId}");
    }

    /// <summary>Who held each vehicle at a moment in time.</summary>
    public Task<List<VehicleAssignment>> WhoAtAsync(DateTimeOffset at, CancellationToken ct = default) =>
        db.VehicleAssignments.Where(x => x.From <= at && (x.To == null || x.To > at)).ToListAsync(ct);
}

public record CreateTrip(Guid CustomerId, Guid? DriverId, Guid? VehicleId, Guid StationId, [Required, StringLength(60)] string SourceRef, [Required, StringLength(40)] string Product, [Range(typeof(decimal), "0", "200000")] decimal QtyRequested, DateTimeOffset? Eta, [Range(typeof(decimal), "0", "100000")] decimal? Rate, [StringLength(500)] string? OverrideReason = null);
public record LoadInput(Guid VehicleId, [Range(typeof(decimal), "0", "200000")] decimal Qty, [Required, StringLength(60)] string DocNo, [Range(typeof(decimal), "0", "9999999")] decimal? Odometer, [Range(typeof(decimal), "0", "999999999")] decimal? MeterBaseline, [Range(typeof(decimal), "0", "999999999")] decimal? MeterStart, [Range(typeof(decimal), "0", "999999999")] decimal? MeterEnd, [StringLength(200)] string? OutletSeals, [StringLength(200)] string? Location, [Range(-90, 90)] double? Lat, [Range(-180, 180)] double? Lng, DateTimeOffset? CapturedAt);
public record ArriveInput([Required, StringLength(200)] string Location, [Range(-90, 90)] double? Lat, [Range(-180, 180)] double? Lng);
public record UnloadInput(bool SealsOk, [StringLength(1000)] string? SealNotes);
/// <param name="Equipment">«تزويد مباشر»: the stop fuelled this equipment from the tanker (not a site tank), with its hour/km meter and operator.</param>
public record DeliverInput([Range(typeof(decimal), "0", "999999999")] decimal? MeterBefore, [Range(typeof(decimal), "0", "999999999")] decimal? MeterAfter, [StringLength(60)] string? TicketNo, [Range(typeof(decimal), "0", "200000")] decimal Received, [Range(typeof(decimal), "0", "200000")] decimal LeftInTank, [Range(typeof(decimal), "0", "200000")] decimal Returned, [Required, StringLength(60)] string ReceiptNo, bool HasMoreStops, DateTimeOffset? CapturedAt,
    [StringLength(80)] string? Equipment = null, [Range(typeof(decimal), "0", "99999999")] decimal? EquipmentMeter = null, [StringLength(80)] string? Operator = null);
public record HandoverInput(Guid ToDriverId, Guid? VehicleId, [Range(typeof(decimal), "0", "200000")] decimal? Remaining, [Range(typeof(decimal), "0", "999999999")] decimal? MeterReading, [Required, StringLength(1000)] string Note, bool MoveVehicle, [StringLength(500)] string? OverrideReason = null);

public class TripService(FuelUpDb db, MeterLedger meters, AssignmentService assign, AuditWriter audit, WaitingService? waitingService = null)
{
    private readonly WaitingService waiting = waitingService ?? new WaitingService(db, audit);
    /// <summary>Where a time recorded by a trip step comes from: the trip's driver (his app, or the fill report he documents) or the office typing it.</summary>
    public static TimeSource SourceOf(Actor a, Trip t, string? fromReport = null) => fromReport != null || a.DriverId == t.DriverId ? TimeSource.App : TimeSource.Manual;

    /// <summary>The customer site's tank ledger: approving a delivered trip adds its receipt to the tank (both approval paths).</summary>
    private readonly TankLedger tanks = new(db, audit);

    public Task<Tolerance> ToleranceAsync(CancellationToken ct = default) => ToleranceOf(db, ct);

    public static async Task<Tolerance> ToleranceOf(FuelUpDb db, CancellationToken ct = default)
    {
        var s = await db.Settings.Where(x => x.Key == "tolAbs" || x.Key == "tolPct").ToDictionaryAsync(x => x.Key, x => x.Value, ct);
        decimal P(string k, decimal d) => s.TryGetValue(k, out var v) && decimal.TryParse(v, NumberStyles.Number, CultureInfo.InvariantCulture, out var x) ? x : d;
        return new Tolerance(P("tolAbs", 20m), P("tolPct", 0.3m));
    }

    public Task<Trip> GetTripAsync(Guid id, CancellationToken ct = default) => GetAsync(id, ct);

    public Task<Trip?> FindAsync(Guid id, CancellationToken ct = default) =>
        db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers).Include(t => t.Corrections).FirstOrDefaultAsync(t => t.Id == id, ct);

    private async Task<Trip> GetAsync(Guid id, CancellationToken ct) => await FindAsync(id, ct) ?? throw new NotFoundException("الطلب");

    /// <summary>A transaction of its own, unless the caller already runs one (the fill report drives the trip inside its own transaction).</summary>
    private async Task<Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction?> BeginAsync(CancellationToken ct) =>
        db.IsPostgres && db.Database.CurrentTransaction is null ? await db.Database.BeginTransactionAsync(ct) : null;

    /// <summary>Row lock on the trip (inside the caller's transaction) so two requests never advance it twice.</summary>
    public async Task LockAsync(Guid tripId, CancellationToken ct = default)
    {
        if (db.IsPostgres && db.Database.CurrentTransaction is not null)
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM trips WHERE id = {tripId} FOR UPDATE", ct);
    }

    private static string From(string? report) => report is null ? "" : $" · من تقرير التعبئة {report}";

    public static void RequireDriverOf(Actor a, Trip t)
    {
        a.Require(Section.Driver, PermissionLevel.Edit);
        if (a.DriverId != t.DriverId && !a.Can(Section.Ops, PermissionLevel.Edit)) throw new ForbiddenException();
    }

    private async Task<TripSnapshot> SnapshotAsync(Trip t, CancellationToken ct)
    {
        var d = await db.Drivers.FindAsync([t.DriverId], ct);
        var v = t.VehicleId is { } vid ? await db.Vehicles.FindAsync([vid], ct) : null;
        var c = await db.Customers.FindAsync([t.CustomerId], ct);
        var s = await db.Stations.FindAsync([t.StationId], ct);
        var m = t.MeterId is { } mid ? await db.Meters.FindAsync([mid], ct) : null;
        return new TripSnapshot(d?.Name ?? "", d?.EmpNo, v?.Plate ?? "", c?.Name ?? "", c?.Project, c?.Site ?? "", s?.Name ?? "", s?.Type ?? StationType.Station, s?.Lat, s?.Lng, m?.Serial, DateTimeOffset.UtcNow);
    }

    /// <summary>
    /// Next order number FU-yyMM-####, unique per company. On PostgreSQL a single atomic UPSERT on a counter row hands out
    /// numbers, so dispatchers creating orders at the same moment never collide (found by the load test).
    /// A number taken by a request that then fails is not reused (gaps are possible, duplicates are not).
    /// </summary>
    private async Task<string> NextNoAsync(CancellationToken ct)
    {
        var period = DateTime.UtcNow.ToString("yyMM", CultureInfo.InvariantCulture);
        var prefix = $"FU-{period}-";
        int n;
        if (db.IsPostgres && db.CurrentCompanyId is { } cid)
        {
            var like = prefix + "%";
            var from = prefix.Length + 1;
            n = (await db.Database.SqlQuery<int>($"""
                INSERT INTO trip_counters (company_id, period, last)
                VALUES ({cid}, {period}, COALESCE((SELECT max(CAST(substring(no from {from}) AS int)) FROM trips WHERE company_id = {cid} AND no LIKE {like}), 0) + 1)
                ON CONFLICT (company_id, period) DO UPDATE SET last = trip_counters.last + 1
                RETURNING last AS "Value"
                """).ToListAsync(ct))[0];
        }
        else
        {
            var last = await db.Trips.Where(t => t.No.StartsWith(prefix)).OrderByDescending(t => t.No).Select(t => t.No).FirstOrDefaultAsync(ct);
            n = (last is null ? 0 : int.Parse(last[prefix.Length..], CultureInfo.InvariantCulture)) + 1;
        }
        return prefix + n.ToString("0000", CultureInfo.InvariantCulture);
    }

    /// <summary>Re-derives the status of the customer order a trip belongs to (New → Planned → InProgress → Delivered). Saved by the caller.</summary>
    public async Task SyncOrderAsync(Actor a, Trip t, CancellationToken ct = default)
    {
        if (t.OrderId is not { } oid) return;
        var o = await db.Orders.FirstOrDefaultAsync(x => x.Id == oid, ct);
        if (o is null || !OrderRules.IsOpen(o.Status)) return;
        var trips = await db.Trips.Include(x => x.Loading).Include(x => x.Deliveries).Where(x => x.OrderId == oid && x.Id != t.Id).ToListAsync(ct);
        trips.Add(t);
        var s = OrderRules.Derive(o, trips, await ToleranceAsync(ct));
        if (s == o.Status) return;
        audit.Write(a, "order", o.Id, "تغيّر حالة الطلب", $"{OrderRules.StatusLabel(o.Status)} ← {OrderRules.StatusLabel(s)} (الرحلة {t.No})", o.Status.ToString(), s.ToString());
        o.Status = s;
    }

    public async Task<Trip> CreateAsync(Actor a, CreateTrip input, CancellationToken ct = default) => await CreateAsync(a, input, null, ct);

    /// <summary>Creates a trip; with <paramref name="orderId"/> it is created as part of that customer order (same transaction).</summary>
    public async Task<Trip> CreateAsync(Actor a, CreateTrip input, Guid? orderId, CancellationToken ct = default)
    {
        a.Require(Section.Ops, PermissionLevel.Edit);
        if (input.QtyRequested <= 0) throw new DomainException("الكمية المطلوبة يجب أن تكون أكبر من صفر.");
        await Refs.EnsureAsync<Customer>(db, input.CustomerId, "العميل", ct);
        await Refs.EnsureAsync<Station>(db, input.StationId, "موقع التعبئة", ct);
        await Refs.EnsureAsync<Driver>(db, input.DriverId, "السائق", ct);
        await Refs.EnsureAsync<Vehicle>(db, input.VehicleId, "المركبة", ct);
        var defaultDriver = await assign.DefaultDriverOfCustomerAsync(input.CustomerId, ct);
        var driverId = input.DriverId ?? defaultDriver ?? throw new DomainException("حدد السائق؛ لا يوجد سائق افتراضي لهذا العميل.");
        var t = new Trip
        {
            No = await NextNoAsync(ct), CreatedBy = a.UserId, CustomerId = input.CustomerId, DriverId = driverId, VehicleId = input.VehicleId, StationId = input.StationId,
            SourceRef = input.SourceRef, Product = input.Product, QtyRequested = input.QtyRequested, Eta = input.Eta, Rate = input.Rate,
            DriverOverride = defaultDriver != null && defaultDriver != driverId, OrderId = orderId,
        };
        if (t.VehicleId is { } v) t.MeterId = await db.Vehicles.Where(x => x.Id == v).Select(x => x.MeterId).FirstOrDefaultAsync(ct);
        await PriceCarrierAsync(t, ct);
        t.Snapshot = await SnapshotAsync(t, ct);
        db.Trips.Add(t);
        await SyncOrderAsync(a, t, ct);
        audit.Write(a, "trip", t.Id, "إنشاء طلب النقل", $"{t.QtyRequested} لتر {t.Product}");
        audit.Notify(driverId, $"طلب جديد {t.No}: {t.Snapshot.CustomerName} · {t.QtyRequested:#,0} لتر {t.Product}", t.No);
        await db.SaveChangesAsync(ct);
        return t;
    }

    /// <summary>
    /// «ناقل خارجي»: a truck of a carrier makes the trip a carrier trip. Its buy price is the order's agreed carrier price (from the quote) when the
    /// order chose this carrier, else the carrier's buy tariff for the lane; it stays an estimate until the carrier's bill.
    /// </summary>
    private async Task PriceCarrierAsync(Trip t, CancellationToken ct)
    {
        var veh = t.VehicleId is { } vid ? await db.Vehicles.Where(x => x.Id == vid).Select(x => new { x.CarrierId, x.Kind }).FirstOrDefaultAsync(ct) : null;
        if (veh?.CarrierId is not { } carrierId) return;
        t.CarrierId = carrierId;
        var order = t.OrderId is { } oid ? await db.Orders.FirstOrDefaultAsync(o => o.Id == oid, ct) : null;
        if (order is { CarrierRate: { } agreed } && order.CarrierId == carrierId)
        {
            t.CarrierCost = TariffMatch.Price(order.RateBasis, agreed, t.QtyRequested, 1);
            t.CarrierCostSource = "quote";
            return;
        }
        var lines = await db.Tariffs.Where(x => x.Side == TariffSide.Buy && x.IsActive && (x.CarrierId == null || x.CarrierId == carrierId)).ToListAsync(ct);
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(3));
        var tariff = TariffMatch.Find(lines, new Lane(TariffSide.Buy, today, t.CustomerId, carrierId, t.StationId, t.Product, veh.Kind));
        if (tariff is null) return;
        t.CarrierCost = TariffMatch.Price(tariff.Basis, tariff.Rate, t.QtyRequested, 1, tariff.MinCharge);
        t.CarrierCostSource = "tariff";
    }

    /// <param name="at">When it happened (the fill report stage time); default now.</param>
    /// <param name="fromReport">The fill report no. when «تقرير التعبئة» records the loading (its post-fill stage). The loading meter readings are then
    /// optional (the report carries the unloading readings); when given they are validated and appended exactly as here.</param>
    public async Task<Trip> LoadAsync(Actor a, Guid id, LoadInput input, CancellationToken ct = default, DateTimeOffset? at = null, string? fromReport = null)
    {
        await using var tx = await BeginAsync(ct);
        var t = await GetAsync(id, ct);
        RequireDriverOf(a, t);
        var mine = await assign.VehiclesOfDriverAsync(t.DriverId, ct);
        if (!mine.Contains(input.VehicleId)) throw new DomainException("المركبة المختارة ليست مسندة لك.");
        if (input.Qty <= 0) throw new DomainException("أدخل الكمية المحمّلة.");
        var meterId = await db.Vehicles.Where(x => x.Id == input.VehicleId).Select(x => x.MeterId).FirstOrDefaultAsync(ct);
        if (meterId is { } mid && !(fromReport != null && input.MeterStart is null && input.MeterEnd is null))
        {
            if (input.MeterStart is null || input.MeterEnd is null) throw new DomainException("أدخل قراءتي العداد عند بداية التعبئة ونهايتها.");
            if (input.MeterBaseline is { } bl) await meters.SetBaselineAsync(a, mid, bl, ct);
            else if (await meters.LastAsync(mid, ct) is null) throw new DomainException("أول استخدام لهذا العداد: سجّل القراءة التأسيسية مع صورة العداد، ويعتمدها المشرف.");
            await meters.AppendAsync(a, mid, [(input.MeterStart.Value, "بداية تعبئة"), (input.MeterEnd.Value, "نهاية تعبئة")], t.Id, true, input.CapturedAt, ct);
        }
        TripWorkflow.Move(t, TripStatus.Loaded);
        t.VehicleId = input.VehicleId;
        t.MeterId = meterId;
        t.Loading = new TripLoading { TripId = t.Id, Qty = input.Qty, DocNo = input.DocNo, Odometer = input.Odometer, MeterStart = input.MeterStart, MeterEnd = input.MeterEnd, OutletSeals = input.OutletSeals, Location = input.Location, Lat = input.Lat, Lng = input.Lng, At = at ?? DateTimeOffset.UtcNow, ByUserId = a.UserId };
        t.Snapshot = await SnapshotAsync(t, ct);
        audit.Write(a, "trip", t.Id, "بدء التنفيذ واعتماد التحميل", $"{input.Qty} لتر · سند {input.DocNo}" + (input.MeterStart is { } s ? $" · عداد {s}←{input.MeterEnd}" : "") + From(fromReport));
        await SyncOrderAsync(a, t, ct);
        await waiting.ProposeAsync(a, t, ct);
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return t;
    }

    public async Task<Trip> DepartAsync(Actor a, Guid id, CancellationToken ct = default, DateTimeOffset? at = null, string? fromReport = null)
    {
        var t = await GetAsync(id, ct); RequireDriverOf(a, t);
        TripWorkflow.Move(t, TripStatus.EnRoute); t.DepartedAt = at ?? DateTimeOffset.UtcNow; t.DepartedSource = SourceOf(a, t, fromReport);
        audit.Write(a, "trip", t.Id, "بدء الرحلة", fromReport is null ? null : From(fromReport)[3..]); await db.SaveChangesAsync(ct); return t;
    }

    /// <param name="fromReport">The fill report no. when its arrival stage records the arrival: the destination site is taken as the location.</param>
    public async Task<Trip> ArriveAsync(Actor a, Guid id, ArriveInput input, CancellationToken ct = default, DateTimeOffset? at = null, string? fromReport = null)
    {
        var t = await GetAsync(id, ct); RequireDriverOf(a, t);
        var site = await db.Customers.Where(c => c.Id == t.CustomerId).Select(c => c.Site).FirstAsync(ct);
        var location = fromReport != null && string.IsNullOrWhiteSpace(input.Location) ? site : input.Location;
        TripWorkflow.Move(t, TripStatus.Arrived);
        t.Deliveries.Add(new TripDelivery { TripId = t.Id, Seq = t.Deliveries.Count + 1, Site = site, ArrivedAt = at ?? DateTimeOffset.UtcNow, ArrivedSource = SourceOf(a, t, fromReport), ArrivalLocation = location, Lat = input.Lat, Lng = input.Lng, SiteMismatch = location != site });
        audit.Write(a, "trip", t.Id, "الوصول للتفريغ", location + From(fromReport)); await db.SaveChangesAsync(ct); return t;
    }

    public async Task<Trip> UnloadAsync(Actor a, Guid id, UnloadInput input, CancellationToken ct = default, DateTimeOffset? at = null, string? fromReport = null)
    {
        var t = await GetAsync(id, ct); RequireDriverOf(a, t);
        var d = t.Deliveries.OrderBy(x => x.Seq).Last();
        TripWorkflow.Move(t, TripStatus.Unloading);
        d.SealsBroken = !input.SealsOk; d.SealNotes = input.SealNotes; d.UnloadStartAt = at ?? DateTimeOffset.UtcNow; d.UnloadStartSource = SourceOf(a, t, fromReport);
        audit.Write(a, "trip", t.Id, fromReport is null ? "فحص الأختام وبدء التفريغ" : "بدء التفريغ",
            fromReport is not null ? $"لم يُسجَّل فحص الأختام{From(fromReport)}" : input.SealsOk ? "الأختام سليمة" : "أختام مختلفة: " + input.SealNotes);
        await waiting.ProposeAsync(a, t, ct);
        await db.SaveChangesAsync(ct); return t;
    }

    public async Task<Trip> DeliverAsync(Actor a, Guid id, DeliverInput input, CancellationToken ct = default, DateTimeOffset? at = null, string? fromReport = null)
    {
        await using var tx = await BeginAsync(ct);
        var t = await GetAsync(id, ct); RequireDriverOf(a, t);
        if (t.Status != TripStatus.Unloading) throw new DomainException("سجّل فحص الأختام وبدء التفريغ أولًا.");
        if (t.MeterId is { } mid)
        {
            if (input.MeterBefore is null || input.MeterAfter is null) throw new DomainException("أدخل قراءتي العداد قبل التفريغ وبعده.");
            await meters.AppendAsync(a, mid, [(input.MeterBefore.Value, "بداية تفريغ"), (input.MeterAfter.Value, "نهاية تفريغ")], t.Id, true, input.CapturedAt, ct);
        }
        var d = t.Deliveries.OrderBy(x => x.Seq).Last();
        d.MeterBefore = input.MeterBefore; d.MeterAfter = input.MeterAfter; d.TicketNo = input.TicketNo; d.Received = input.Received; d.LeftInTank = input.LeftInTank;
        d.Returned = input.Returned; d.ReceiptNo = input.ReceiptNo; d.HasMoreStops = input.HasMoreStops; d.SubmittedAt = at ?? DateTimeOffset.UtcNow;
        if (!string.IsNullOrWhiteSpace(input.Equipment))
        {
            var eqName = await EquipmentMeterRules.ResolveAsync(db, input.Equipment, ct);
            await EquipmentMeterRules.CheckMeterAsync(db, eqName, input.EquipmentMeter, d.SubmittedAt.Value, d.Id, ct);
            (d.Equipment, d.EquipmentMeter, d.Operator) = (eqName, input.EquipmentMeter, string.IsNullOrWhiteSpace(input.Operator) ? null : input.Operator.Trim());
        }
        else if (input.EquipmentMeter != null) throw new DomainException("اكتب المعدة التي قُرئ عدادها.");
        var (status, reason) = TripWorkflow.Finalize(t, await ToleranceAsync(ct), await meters.BaselinePendingAsync(t.MeterId, ct));
        TripWorkflow.Move(t, status);
        if (status == TripStatus.UnderReview) t.ReviewReason = reason;
        t.Snapshot = await SnapshotAsync(t, ct);
        audit.Write(a, "trip", t.Id, "تسجيل التسليم", $"عداد {d.MeterQty} لتر · سند {d.Received}" + (d.Equipment is null ? "" : $" · تزويد مباشر للمعدة «{d.Equipment}»") + From(fromReport));
        if (status != TripStatus.EnRoute) audit.Write(a, "trip", t.Id, status == TripStatus.AwaitingApproval ? "مطابقة سليمة، بانتظار اعتماد المشرف" : "تحويل للمراجعة", reason);
        await SyncOrderAsync(a, t, ct);
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return t;
    }

    /// <param name="withReport">«اعتماد العملية» also approves the trip's sent fill report (same save, audited on both). False when the
    /// report's own approval calls this.</param>
    private static DateTimeOffset When(DateTimeOffset? at)
    {
        var now = DateTimeOffset.UtcNow;
        if (at is not { } x) return now;
        if (x > now.AddMinutes(5)) throw new DomainException("الوقت المدخل في المستقبل.");
        if (x < now.AddDays(-60)) throw new DomainException("الوقت المدخل أقدم من 60 يومًا.");
        return x;
    }

    /// <summary>«الوصول لموقع التحميل» (بوابة التحميل): before loading; the waiting at loading runs from here to the start of loading.</summary>
    public async Task<Trip> StationArrivalAsync(Actor a, Guid id, DateTimeOffset? at, CancellationToken ct = default)
    {
        var t = await GetAsync(id, ct); RequireDriverOf(a, t);
        if (t.Status != TripStatus.WaitingLoad) throw new DomainException($"الرحلة {t.No} «{TripWorkflow.Label(t.Status)}»: يُسجَّل الوصول لموقع التحميل قبل التحميل فقط.");
        if (t.StationArrivedAt != null) throw new DomainException("سُجّل الوصول لموقع التحميل من قبل.");
        (t.StationArrivedAt, t.StationArrivedSource) = (When(at), SourceOf(a, t));
        audit.Write(a, "trip", t.Id, "الوصول لموقع التحميل", $"{t.Snapshot?.StationName} · المصدر {WaitingRules.SourceLabel(t.StationArrivedSource)}");
        await db.SaveChangesAsync(ct); return t;
    }

    /// <summary>«المغادرة من موقع العميل»: closes the gate visit of the current stop (after unloading started).</summary>
    public async Task<Trip> SiteDepartureAsync(Actor a, Guid id, DateTimeOffset? at, CancellationToken ct = default)
    {
        var t = await GetAsync(id, ct); RequireDriverOf(a, t);
        if (t.Status is TripStatus.Approved or TripStatus.Cancelled) throw new DomainException($"الرحلة {t.No} «{TripWorkflow.Label(t.Status)}».");
        var d = t.Deliveries.OrderBy(x => x.Seq).LastOrDefault() ?? throw new DomainException("لم يُسجَّل الوصول لموقع العميل بعد.");
        if (d.UnloadStartAt is null) throw new DomainException("سجّل بدء التفريغ قبل المغادرة.");
        if (d.DepartedAt != null) throw new DomainException("سُجّلت المغادرة من هذا الموقع من قبل.");
        var when = When(at);
        if (when < d.ArrivedAt) throw new DomainException("وقت المغادرة قبل وقت الوصول.");
        (d.DepartedAt, d.DepartedSource) = (when, SourceOf(a, t));
        audit.Write(a, "trip", t.Id, "المغادرة من موقع العميل", $"{d.Site} (المحطة {d.Seq}) · المصدر {WaitingRules.SourceLabel(d.DepartedSource)}");
        await db.SaveChangesAsync(ct); return t;
    }

    public static readonly string[] TimePoints = ["stationArrival", "loadStart", "departure", "stopArrival", "unloadStart", "siteDeparture"];

    /// <summary>
    /// The office records or corrects a gate time (typed from a gate log, or taken from GPS), with its source and a reason; audited with the old value.
    /// Not on an approved or cancelled trip. Pending automatic waiting charges follow the new times.
    /// </summary>
    public async Task<(Trip Trip, List<WaitingService.GateWait> Gates)> SetTimeAsync(Actor a, Guid id, string point, int? seq, DateTimeOffset at, TimeSource source, string reason, CancellationToken ct = default)
    {
        a.Require(Section.Ops, PermissionLevel.Edit);
        if (!TimePoints.Contains(point)) throw new DomainException("نوع الوقت غير معروف.");
        if (source == TimeSource.App) throw new DomainException("وقت «التطبيق» يسجّله السائق من التطبيق؛ اختر «يدوي» أو «GPS».");
        if (string.IsNullOrWhiteSpace(reason) || reason.Trim().Length < 3) throw new DomainException("اكتب سبب تسجيل الوقت أو تصحيحه.");
        await using var tx = await BeginAsync(ct);
        await LockAsync(id, ct);
        var t = await GetAsync(id, ct);
        if (t.Status is TripStatus.Approved or TripStatus.Cancelled) throw new DomainException($"الرحلة {t.No} «{TripWorkflow.Label(t.Status)}»: أوقاتها لا تتغير.");
        if (at > DateTimeOffset.UtcNow.AddMinutes(5)) throw new DomainException("الوقت المدخل في المستقبل.");
        string label; DateTimeOffset? old;
        TripDelivery Stop() => t.Deliveries.FirstOrDefault(d => d.Seq == (seq ?? t.Deliveries.Count)) ?? throw new DomainException("محطة التفريغ غير موجودة.");
        switch (point)
        {
            case "stationArrival": label = "الوصول لموقع التحميل"; old = t.StationArrivedAt; (t.StationArrivedAt, t.StationArrivedSource) = (at, source); break;
            case "loadStart": label = "بدء التحميل"; old = t.LoadStartAt; (t.LoadStartAt, t.LoadStartSource) = (at, source); break;
            case "departure":
                if (t.DepartedAt is null) throw new DomainException("لم تبدأ الرحلة بعد؛ يُسجَّل بدء الرحلة من سيرها.");
                label = "بدء الرحلة"; old = t.DepartedAt; (t.DepartedAt, t.DepartedSource) = (at, source); break;
            case "stopArrival": { var d = Stop(); label = $"الوصول لموقع العميل (المحطة {d.Seq})"; old = d.ArrivedAt; (d.ArrivedAt, d.ArrivedSource) = (at, source); break; }
            case "unloadStart":
            {
                var d = Stop();
                if (d.UnloadStartAt is null) throw new DomainException("لم يبدأ التفريغ في هذه المحطة بعد.");
                label = $"بدء التفريغ (المحطة {d.Seq})"; old = d.UnloadStartAt; (d.UnloadStartAt, d.UnloadStartSource) = (at, source); break;
            }
            default:
            {
                var d = Stop();
                if (d.UnloadStartAt is null) throw new DomainException("لم يبدأ التفريغ في هذه المحطة بعد.");
                label = $"المغادرة من موقع العميل (المحطة {d.Seq})"; old = d.DepartedAt; (d.DepartedAt, d.DepartedSource) = (at, source); break;
            }
        }
        foreach (var g in WaitingRules.Gates(t))
            if (g.Arrived is { } ar && ((g.Start is { } st && st < ar) || (g.Departed is { } dp && dp < ar)))
                throw new DomainException($"{WaitingRules.GateLabel(g.Key)}: الوقت بعد الوصول لا يكون قبله.");
        audit.Write(a, "trip", t.Id, "تسجيل وقت يدويًا", $"{label} · المصدر {WaitingRules.SourceLabel(source)} — {reason.Trim()}", old?.ToString("o"), at.ToString("o"));
        var gates = await waiting.ProposeAsync(a, t, ct);
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return (t, gates);
    }

    /// <summary>Recomputes the automatic waiting charges of a trip now (Ops: Edit).</summary>
    public async Task<List<WaitingService.GateWait>> ProposeWaitingAsync(Actor a, Guid id, CancellationToken ct = default)
    {
        a.Require(Section.Ops, PermissionLevel.Edit);
        var t = await GetAsync(id, ct);
        if (t.Status == TripStatus.Cancelled) throw new DomainException("لا تُقترح رسوم على رحلة ملغاة.");
        var gates = await waiting.ProposeAsync(a, t, ct);
        await db.SaveChangesAsync(ct);
        return gates;
    }

    public Task<(Contract? Contract, List<WaitingService.GateWait> Gates)> WaitingAsync(Trip t, CancellationToken ct = default) => waiting.EvaluateAsync(t, ct);

    public async Task<Trip> ApproveAsync(Actor a, Guid id, string? note, CancellationToken ct = default, bool withReport = true)
    {
        a.Require(Section.Approve, PermissionLevel.Edit);
        await using var tx = await BeginAsync(ct);
        await LockAsync(id, ct);
        var t = await GetAsync(id, ct);
        if (t.Status != TripStatus.AwaitingApproval) throw new DomainException("تُعتمد فقط العمليات «بانتظار الاعتماد». العمليات تحت المراجعة تحتاج قرارًا مكتوبًا.");
        if (withReport) await ApproveReportAsync(a, t, note, ct);
        TripWorkflow.Move(t, TripStatus.Approved);
        t.ApprovedBy = a.UserId; t.ApprovedAt = t.ClosedAt = DateTimeOffset.UtcNow; t.ApprovalNote = note;
        audit.Write(a, "trip", t.Id, "اعتماد العملية", note);
        await tanks.ReceiveTripAsync(a, t, ct);
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return t;
    }

    public async Task<Trip> ResolveAsync(Actor a, Guid id, string decision, CancellationToken ct = default, bool withReport = true)
    {
        a.Require(Section.Approve, PermissionLevel.Edit);
        if (string.IsNullOrWhiteSpace(decision)) throw new DomainException("اكتب قرار المراجعة وسببه.");
        await using var tx = await BeginAsync(ct);
        await LockAsync(id, ct);
        var t = await GetAsync(id, ct);
        if (t.Status != TripStatus.UnderReview) throw new DomainException("العملية ليست تحت المراجعة.");
        if (withReport) await ApproveReportAsync(a, t, decision, ct);
        TripWorkflow.Move(t, TripStatus.Approved);
        t.Resolution = decision; t.ApprovedBy = a.UserId; t.ApprovedAt = t.ClosedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "trip", t.Id, "اعتماد العملية بقرار مراجعة", decision);
        await tanks.ReceiveTripAsync(a, t, ct);
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return t;
    }

    /// <summary>
    /// One approval for the operation: approving the trip approves its sent fill report too (when the approver may approve fill reports).
    /// A report returned to the driver blocks the approval until he sends it again; a report «بحاجة إلى مراجعة» needs the written decision.
    /// A report still being documented (draft) is left as it is.
    /// </summary>
    private async Task ApproveReportAsync(Actor a, Trip t, string? note, CancellationToken ct)
    {
        var rep = await db.FillReports.FirstOrDefaultAsync(r => r.TripId == t.Id, ct);
        if (rep is null) return;
        if (rep.Status == FillReportStatus.Returned)
            throw new DomainException($"أُعيد تقرير التعبئة {rep.No} للسائق ولم يُرسله بعد؛ تُعتمد العملية بعد إعادة إرساله.");
        if (rep.Status is not (FillReportStatus.Submitted or FillReportStatus.NeedsReview) || !a.Can(Section.FillReports, PermissionLevel.Edit)) return;
        if (rep.Status == FillReportStatus.NeedsReview && string.IsNullOrWhiteSpace(note))
            throw new DomainException($"تقرير التعبئة {rep.No} بحاجة إلى مراجعة: اكتب قرار المراجعة قبل الاعتماد.");
        (rep.Status, rep.ReviewedBy, rep.ReviewedAt, rep.ReviewNote) = (FillReportStatus.Approved, a.UserId, DateTimeOffset.UtcNow, note?.Trim());
        audit.Write(a, "fillreport", rep.Id, "اعتماد تقرير التعبئة مع العملية", $"الرحلة {t.No}" + (string.IsNullOrWhiteSpace(note) ? "" : $" — {note.Trim()}"));
    }

    /// <summary>
    /// «إعادة للسائق» on the trip's fill report: a trip awaiting approval goes to «تحت المراجعة» (it is no longer ready to approve), and one already
    /// under review keeps the reason. Saved by the caller, in the report's transaction.
    /// </summary>
    public async Task ReviewForReturnedReportAsync(Actor a, Trip t, string reportNo, string note, CancellationToken ct = default)
    {
        if (t.Status is not (TripStatus.AwaitingApproval or TripStatus.UnderReview)) return;
        var reason = $"أُعيد تقرير التعبئة {reportNo} للسائق: {note.Trim()}";
        var old = t.Status;
        if (t.Status == TripStatus.AwaitingApproval) TripWorkflow.Move(t, TripStatus.UnderReview);
        t.ReviewReason = string.IsNullOrEmpty(t.ReviewReason) ? reason : $"{t.ReviewReason}، {reason}";
        audit.Write(a, "trip", t.Id, "تحويل للمراجعة: أُعيد تقرير التعبئة للسائق", reason, old.ToString(), t.Status.ToString());
        await SyncOrderAsync(a, t, ct);
    }

    /// <summary>A failed unloading documented in the fill report («تعذّر التفريغ»): the running trip goes to «تحت المراجعة» with the reason.</summary>
    public async Task ReviewFailedUnloadingAsync(Actor a, Trip t, string reportNo, string? reason, CancellationToken ct = default)
    {
        if (!TripPhases.IsRunningStatus(t.Status)) return;
        var old = t.Status;
        TripWorkflow.ForceReview(t, $"تعذّر التفريغ حسب تقرير التعبئة {reportNo}: {reason}");
        audit.Write(a, "trip", t.Id, "تحويل للمراجعة", t.ReviewReason, old.ToString(), t.Status.ToString());
        await SyncOrderAsync(a, t, ct);
        await db.SaveChangesAsync(ct);
    }

    public async Task<Trip> CancelAsync(Actor a, Guid id, string reason, CancellationToken ct = default)
    {
        a.Require(Section.Ops, PermissionLevel.Edit);
        if (string.IsNullOrWhiteSpace(reason)) throw new DomainException("سبب الإلغاء مطلوب.");
        var t = await GetAsync(id, ct);
        TripWorkflow.Move(t, TripStatus.Cancelled);
        t.ClosedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "trip", t.Id, "إلغاء الطلب", reason.Trim()); audit.Notify(t.DriverId, $"أُلغي الطلب {t.No}", t.No);
        await SyncOrderAsync(a, t, ct);
        await db.SaveChangesAsync(ct); return t;
    }

    /// <summary>
    /// «إغلاق رحلة قديمة» (the caller has checked that the trip is stale): a booking never loaded and not documented is cancelled;
    /// a trip that carried fuel, or one documented by a sent fill report, goes to «تحت المراجعة» for a supervisor's decision. Reason required, audited.
    /// </summary>
    public async Task<Trip> CloseStaleAsync(Actor a, Guid id, string reason, string staleReason, bool documented, CancellationToken ct = default)
    {
        a.Require(Section.Ops, PermissionLevel.Edit);
        reason = reason?.Trim() ?? "";
        if (reason.Length < 3) throw new DomainException("اكتب سبب إغلاق الرحلة القديمة.");
        var t = await GetAsync(id, ct);
        if (t.Status == TripStatus.WaitingLoad && !documented)
        {
            TripWorkflow.Move(t, TripStatus.Cancelled);
            t.ClosedAt = DateTimeOffset.UtcNow;
            audit.Write(a, "trip", t.Id, "إغلاق رحلة قديمة (إلغاء)", $"{reason} — {staleReason}", TripStatus.WaitingLoad.ToString(), TripStatus.Cancelled.ToString());
            audit.Notify(t.DriverId, $"أُلغي الطلب {t.No}: {reason}", t.No);
        }
        else
        {
            var old = t.Status;
            TripWorkflow.ForceReview(t, $"إغلاق إداري لرحلة قديمة: {reason} ({staleReason})");
            audit.Write(a, "trip", t.Id, "إغلاق رحلة قديمة (تحويل للمراجعة)", $"{reason} — {staleReason}", old.ToString(), t.Status.ToString());
        }
        await SyncOrderAsync(a, t, ct);
        await db.SaveChangesAsync(ct);
        return t;
    }

    /// <summary>Move an order to another driver. Once loading started, hand-over is documented and the receiver confirms.</summary>
    public async Task<Trip> HandoverAsync(Actor a, Guid id, HandoverInput input, CancellationToken ct = default)
    {
        if (!a.Can(Section.Assign, PermissionLevel.Edit) && !a.Can(Section.Ops, PermissionLevel.Edit)) throw new ForbiddenException();
        if (string.IsNullOrWhiteSpace(input.Note)) throw new DomainException("سبب النقل مطلوب.");
        await Refs.EnsureAsync<Driver>(db, input.ToDriverId, "السائق", ct);
        await Refs.EnsureAsync<Vehicle>(db, input.VehicleId, "المركبة", ct);
        await using var tx = await BeginAsync(ct);
        var t = await GetAsync(id, ct);
        if (!TripWorkflow.IsOpen(t.Status)) throw new DomainException("لا يمكن نقل طلب مغلق.");
        var from = t.DriverId;
        var vehicleChanged = false;
        if (t.Loading is null)
        {
            // not loaded yet: the booking moves to the new driver and, when given, to the new truck (its meter follows the truck)
            vehicleChanged = input.VehicleId is { } nv && nv != t.VehicleId;
            if (input.ToDriverId != t.DriverId || !vehicleChanged)
            {
                t.DriverId = input.ToDriverId; t.DriverOverride = true;
                audit.Write(a, "trip", t.Id, "تغيير سائق الطلب", input.Note);
            }
            if (vehicleChanged)
            {
                var plates = await db.Vehicles.Where(v => v.Id == t.VehicleId || v.Id == input.VehicleId).ToDictionaryAsync(v => v.Id, v => v.Plate, ct);
                var oldPlate = t.VehicleId is { } ov ? plates.GetValueOrDefault(ov) : null;
                t.VehicleId = input.VehicleId;
                t.MeterId = await db.Vehicles.Where(v => v.Id == input.VehicleId).Select(v => v.MeterId).FirstOrDefaultAsync(ct);
                audit.Write(a, "trip", t.Id, "تغيير مركبة الطلب", $"{oldPlate ?? "—"} ← {plates.GetValueOrDefault(input.VehicleId!.Value)} — {input.Note}", oldPlate, plates.GetValueOrDefault(input.VehicleId!.Value));
            }
        }
        else
        {
            if (t.MeterId is { } mid)
            {
                if (input.MeterReading is null) throw new DomainException("قراءة العداد وقت النقل مطلوبة.");
                await meters.AppendAsync(a, mid, [(input.MeterReading.Value, "نقل مسؤولية")], t.Id, false, null, ct);
            }
            var vehicleTo = input.VehicleId ?? t.VehicleId;
            t.Handovers.Add(new TripHandover { TripId = t.Id, At = DateTimeOffset.UtcNow, FromDriverId = from, ToDriverId = input.ToDriverId, VehicleFrom = t.VehicleId, VehicleTo = vehicleTo, Remaining = input.Remaining, MeterReading = input.MeterReading, Note = input.Note, ByUserId = a.UserId });
            if (vehicleTo != t.VehicleId) { t.VehicleId = vehicleTo; t.MeterId = await db.Vehicles.Where(v => v.Id == vehicleTo).Select(v => v.MeterId).FirstOrDefaultAsync(ct); }
            t.DriverId = input.ToDriverId;
            if (input.MoveVehicle && t.VehicleId is { } vid) await assign.AssignVehicleAsync(a with { Levels = new Dictionary<Section, PermissionLevel> { [Section.Assign] = PermissionLevel.Edit } }, vid, input.ToDriverId, "نقل الطلب " + t.No, ct);
            audit.Write(a, "trip", t.Id, "نقل الطلب الجاري", $"متبقٍ {input.Remaining} لتر · عداد {input.MeterReading} · {input.Note}");
        }
        if (input.ToDriverId != from)
        {
            audit.Notify(input.ToDriverId, $"نُقل إليك الطلب {t.No}" + (t.Loading is null ? "" : ". أكّد الاستلام من التطبيق."), t.No);
            audit.Notify(from, $"نُقل الطلب {t.No} إلى سائق آخر", t.No);
        }
        else if (vehicleChanged) audit.Notify(from, $"تغيّرت الشاحنة في الطلب {t.No}", t.No);
        else audit.Notify(input.ToDriverId, $"نُقل إليك الطلب {t.No}" + (t.Loading is null ? "" : ". أكّد الاستلام من التطبيق."), t.No);
        t.Snapshot = await SnapshotAsync(t, ct);
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return t;
    }

    public async Task<Trip> AckHandoverAsync(Actor a, Guid id, bool confirmed, string? note, CancellationToken ct = default)
    {
        var t = await GetAsync(id, ct);
        // the latest hand-over addressed to this driver that waits for his answer (a stage hand-over to another carrier is not his)
        var h = (a.DriverId is { } me ? t.Handovers.Where(x => x.ToDriverId == me && x.Ack == AckState.Pending).OrderBy(x => x.At).LastOrDefault() : null)
                ?? t.Handovers.OrderBy(x => x.At).LastOrDefault() ?? throw new DomainException("لا يوجد نقل لهذا الطلب.");
        if (a.DriverId is null || a.DriverId != h.ToDriverId) throw new ForbiddenException();
        if (h.Ack != AckState.Pending) throw new DomainException("تم الرد على هذا النقل مسبقًا.");
        if (!confirmed && string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب سبب عدم المطابقة.");
        h.Ack = confirmed ? AckState.Confirmed : AckState.Disputed; h.AckAt = DateTimeOffset.UtcNow; h.AckNote = note; h.AckBy = a.UserId;
        audit.Write(a, "trip", t.Id, confirmed ? "تأكيد استلام الحمولة بعد النقل" : "اعتراض على النقل", note);
        await db.SaveChangesAsync(ct); return t;
    }

    private static readonly string[] CorrectableFields = ["qty", "docNo", "odometer"];

    public async Task<TripCorrection> RequestCorrectionAsync(Actor a, Guid id, string field, string newValue, string reason, CancellationToken ct = default)
    {
        if (!a.Can(Section.Ops, PermissionLevel.Edit) && !a.Can(Section.Driver, PermissionLevel.Edit)) throw new ForbiddenException();
        if (!CorrectableFields.Contains(field)) throw new DomainException("هذا البيان لا يُصحح.");
        if (string.IsNullOrWhiteSpace(reason)) throw new DomainException("سبب التصحيح مطلوب.");
        newValue = newValue.Trim();
        if (field is "qty" or "odometer" && (!decimal.TryParse(newValue, NumberStyles.Number, CultureInfo.InvariantCulture, out var num) || num < 0 || num > 9_999_999))
            throw new DomainException("القيمة الجديدة يجب أن تكون رقمًا صحيحًا موجبًا.");
        var t = await GetAsync(id, ct);
        if (!a.Can(Section.Ops, PermissionLevel.Edit) && a.DriverId != t.DriverId) throw new ForbiddenException();   // a driver corrects only his own trips
        var l = t.Loading ?? throw new DomainException("لا يوجد تحميل لتصحيحه.");
        var old = field switch { "qty" => l.Qty.ToString(CultureInfo.InvariantCulture), "docNo" => l.DocNo, _ => l.Odometer?.ToString(CultureInfo.InvariantCulture) };
        var c = new TripCorrection { TripId = t.Id, Field = field, OldValue = old, NewValue = newValue, Reason = reason, RequestedBy = a.UserId, At = DateTimeOffset.UtcNow, State = ApprovalState.Pending };
        t.Corrections.Add(c);
        audit.Write(a, "trip", t.Id, "طلب تصحيح", reason, old, newValue);
        await db.SaveChangesAsync(ct); return c;
    }

    public async Task DecideCorrectionAsync(Actor a, Guid id, Guid correctionId, bool approve, CancellationToken ct = default)
    {
        a.Require(Section.Approve, PermissionLevel.Edit);
        var t = await GetAsync(id, ct);
        var c = t.Corrections.FirstOrDefault(x => x.Id == correctionId) ?? throw new NotFoundException("طلب التصحيح");
        if (c.State != ApprovalState.Pending) throw new DomainException("تم البت في هذا الطلب.");
        c.State = approve ? ApprovalState.Approved : ApprovalState.Rejected; c.DecidedBy = a.UserId; c.DecidedAt = DateTimeOffset.UtcNow;
        if (approve && t.Loading is { } l)
        {
            switch (c.Field)
            {
                case "qty": l.Qty = decimal.Parse(c.NewValue, CultureInfo.InvariantCulture); break;
                case "docNo": l.DocNo = c.NewValue; break;
                case "odometer": l.Odometer = decimal.Parse(c.NewValue, CultureInfo.InvariantCulture); break;
            }
        }
        audit.Write(a, "trip", t.Id, approve ? "موافقة على تصحيح" : "رفض تصحيح", c.Reason, c.OldValue, c.NewValue);
        await db.SaveChangesAsync(ct);
    }
}
