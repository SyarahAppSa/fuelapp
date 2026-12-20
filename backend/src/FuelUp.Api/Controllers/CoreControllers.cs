using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

[ApiController, Route("api/me"), Authorize]
public class MeController(FuelUpDb db, ActorAccessor actor) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var a = await actor.GetAsync();
        var u = await db.Users.FirstAsync(x => x.Id == a.UserId);
        var vehicles = a.DriverId is { } d ? await db.Vehicles.Where(v => db.VehicleAssignments.Any(x => x.VehicleId == v.Id && x.DriverId == d && x.To == null)).ToListAsync() : [];
        return Ok(new { u.Id, u.Username, u.DisplayName, role = u.Role, u.DriverId, permissions = a.Levels, vehicles, modules = await ModuleGate.StatesAsync(db) });
    }
}

[ApiController, Route("api/master"), Authorize]
public class MasterDataController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    // Office sections only: the driver app never reads the company's master data (other drivers' phones, customers' contacts).
    private async Task<Actor> Need(PermissionLevel l) { var a = await actor.GetAsync(); if (!a.Can(Section.Master, l) && !(l == PermissionLevel.View && a.Can(Section.Ops))) throw new ForbiddenException(); return a; }

    [HttpGet("stations")] public async Task<IActionResult> Stations() { await Need(PermissionLevel.View); return Ok(await db.Stations.OrderBy(x => x.Name).ToListAsync()); }
    [HttpGet("vehicles")] public async Task<IActionResult> Vehicles() { await Need(PermissionLevel.View); return Ok(await db.Vehicles.OrderBy(x => x.Plate).ToListAsync()); }
    [HttpGet("drivers")]
    public async Task<IActionResult> Drivers()
    {
        var a = await Need(PermissionLevel.View);
        var full = a.Can(Section.Master, PermissionLevel.Edit) || a.Can(Section.Users, PermissionLevel.Edit);   // national ID is personal data: not for view-only accounts
        return Ok(await db.Drivers.OrderBy(x => x.Name).Select(x => new { x.Id, x.Name, x.EmpNo, x.Phone, x.Type, NationalId = full ? x.NationalId : null, x.CarrierId }).ToListAsync());
    }
    /// <summary>
    /// «ملف السائق»: one driver's profile with what the office follows about him, read-only. Same right as the drivers tab (Master or Ops view);
    /// each further block is filled only when the account may read it where it lives (otherwise null), so the file never shows more than the
    /// source pages: documents (DocumentService.CanSeeDates), trips (Ops), allowances (Costs + the logistics module), custody (Custody),
    /// leaves (the readiness readers). The national ID follows the drivers tab rule.
    /// </summary>
    [HttpGet("drivers/{id:guid}")]
    public async Task<IActionResult> DriverFile(Guid id, [FromServices] DocumentService docs)
    {
        var a = await Need(PermissionLevel.View);
        var full = a.Can(Section.Master, PermissionLevel.Edit) || a.Can(Section.Users, PermissionLevel.Edit);
        var d = await db.Drivers.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("السائق");
        var now = DateTimeOffset.UtcNow; var today = Ksa.Day(now);
        var carrier = d.CarrierId is { } cid ? await db.Carriers.Where(x => x.Id == cid).Select(x => x.Name).FirstOrDefaultAsync() : null;
        var account = await db.Users.Where(u => u.DriverId == id).Select(u => new { u.Username, u.IsActive }).FirstOrDefaultAsync();

        // trucks: the current assignment first, then the history (newest first)
        var asg = await db.VehicleAssignments.Where(x => x.DriverId == id).OrderBy(x => x.To != null).ThenByDescending(x => x.From).Take(30).ToListAsync();
        var vids = asg.Select(x => x.VehicleId).Distinct().ToList();
        var vs = await db.Vehicles.Where(v => vids.Contains(v.Id)).ToDictionaryAsync(v => v.Id);
        var vehicles = asg.Select(x => new { x.VehicleId, plate = vs.GetValueOrDefault(x.VehicleId)?.Plate, internalNo = vs.GetValueOrDefault(x.VehicleId)?.InternalNo, x.From, x.To, current = x.To == null, x.Note });

        object? documents = null;
        if (DocumentService.CanSeeDates(a))
        {
            var warn = await docs.WarnDaysAsync();
            var types = await db.DocumentTypes.ToDictionaryAsync(t => t.Id);
            documents = (await db.Documents.Where(x => x.OwnerId == id && x.OwnerKind == "driver").ToListAsync()).Select(x =>
            {
                var st = DocRules.Status(x.Expiry, today, warn);
                var t = types.GetValueOrDefault(x.TypeId);
                return new { x.Id, typeName = t?.Name ?? "", mandatory = t?.MandatoryForDispatch ?? false, x.Number, x.IssueDate, x.Expiry, daysLeft = x.Expiry is { } e ? e.DayNumber - today.DayNumber : (int?)null, status = st, statusLabel = DocRules.Label(st) };
            }).OrderBy(x => x.Expiry is null).ThenBy(x => x.Expiry).ToList();
        }

        object? trips = null, tripStats = null;
        if (a.Can(Section.Ops))
        {
            var recent = await db.Trips.AsNoTracking().Include(t => t.Loading).Where(t => t.DriverId == id).OrderByDescending(t => t.CreatedAt).Take(20).ToListAsync();
            trips = recent.Select(t => new { t.Id, t.No, status = t.Status, t.CreatedAt, loadedAt = t.Loading?.At, t.Product, t.QtyRequested, loadedQty = t.Loading?.Qty,
                customer = t.Snapshot?.CustomerName, site = t.Snapshot?.Site, station = t.Snapshot?.StationName, plate = t.Snapshot?.Plate, t.OrderId });
            var since = now.AddDays(-30);
            tripStats = new
            {
                total = await db.Trips.CountAsync(t => t.DriverId == id && t.Status != TripStatus.Cancelled),
                last30 = await db.Trips.CountAsync(t => t.DriverId == id && t.Status != TripStatus.Cancelled && t.CreatedAt >= since),
                open = await db.Trips.CountAsync(t => t.DriverId == id && t.Status != TripStatus.Approved && t.Status != TripStatus.Cancelled),
                underReview = await db.Trips.CountAsync(t => t.DriverId == id && t.Status == TripStatus.UnderReview),
            };
        }

        object? allowances = null;
        if (a.Can(Section.Costs) && await ModuleGate.IsOnAsync(db, Modules.Logistics))
        {
            var rows = await db.DriverAllowances.Where(x => x.DriverId == id).OrderByDescending(x => x.CreatedAt).Take(200).ToListAsync();
            var live = rows.Where(x => x.Status != ApprovalState.Rejected).ToList();
            var ids = rows.Select(x => x.Id).ToList();
            var payments = await db.Payments.Where(p => p.Kind == "allowance" && ids.Contains(p.DocId)).OrderByDescending(p => p.Date).ThenByDescending(p => p.CreatedAt).Take(100)
                .Select(p => new { p.Id, p.DocId, tripNo = p.DocNo, p.Amount, p.Date, p.Method, p.Ref }).ToListAsync();
            allowances = new
            {
                payments,
                rows = rows.Select(x => new { x.Id, x.TripId, x.TripNo, x.Amount, x.Source, status = x.Status, statusLabel = x.Status switch { ApprovalState.Approved => "معتمد", ApprovalState.Rejected => "مرفوض", _ => "بانتظار الاعتماد" },
                    x.Paid, remaining = x.Status == ApprovalState.Approved ? x.Amount - x.Paid : 0, x.Note, x.CreatedAt, x.DecidedAt }),
                totals = new
                {
                    pending = live.Where(x => x.Status == ApprovalState.Pending).Sum(x => x.Amount), approved = live.Where(x => x.Status == ApprovalState.Approved).Sum(x => x.Amount),
                    paid = live.Sum(x => x.Paid), remaining = live.Where(x => x.Status == ApprovalState.Approved).Sum(x => x.Amount - x.Paid),
                },
            };
        }

        object? custody = null;
        if (a.Can(Section.Custody))
        {
            var L = await CustodyLookups.LoadAsync(db);
            var parts = await db.Parts.Where(p => p.Status == PartStatus.Issued && p.HolderKind == "driver" && p.HolderId == id).OrderBy(p => p.InternalNo).ToListAsync();
            var qty = await db.HolderBalances.Where(x => x.HolderKind == "driver" && x.HolderId == id && x.Qty > 0).ToListAsync();
            custody = new
            {
                parts = parts.Select(p => new { p.Id, p.InternalNo, name = L.Item(p.CatalogId), code = L.Code(p.CatalogId), p.Serial, p.Brand, p.Model, p.HolderSince, p.Condition }),
                quantities = qty.Select(x => new { x.CatalogId, code = L.Code(x.CatalogId), name = L.Item(x.CatalogId), unit = L.Catalog.GetValueOrDefault(x.CatalogId)?.Unit, x.Qty, x.Since }),
            };
        }

        object? leaves = null;
        if (a.Can(Section.Ops) || a.Can(Section.Assign) || (a.Can(Section.VehicleFile) && a.Role != Role.Driver))   // ReadinessController.CanRead
            leaves = (await db.DriverLeaves.Where(x => x.DriverId == id && x.CancelledAt == null).OrderByDescending(x => x.From).Take(20).ToListAsync())
                .Select(x => new { x.Id, x.From, x.To, x.Kind, x.Note, current = x.From <= today && x.To >= today });

        return Ok(new
        {
            driver = new { d.Id, d.Name, d.EmpNo, d.Phone, d.Type, NationalId = full ? d.NationalId : null, d.CarrierId, carrier, account },
            vehicles, currentPlate = vehicles.FirstOrDefault(x => x.current)?.plate, documents, trips, tripStats, allowances, custody, leaves,
        });
    }
    [HttpGet("customers")] public async Task<IActionResult> Customers() { await Need(PermissionLevel.View); return Ok(await db.Customers.OrderBy(x => x.Name).ToListAsync()); }
    [HttpGet("meters")] public async Task<IActionResult> Meters() { await Need(PermissionLevel.View); return Ok(await db.Meters.OrderBy(x => x.Serial).ToListAsync()); }

    // Inputs are explicit DTOs: a client can never set Id, CompanyId, history or other server-owned fields (no mass assignment).
    [HttpPost("stations")] public Task<IActionResult> Add(StationInput i) => Save(new Station { Name = i.Name.Trim(), Type = i.Type, City = i.City, Lat = i.Lat, Lng = i.Lng }, "موقع تعبئة");
    [HttpPost("drivers")]
    public async Task<IActionResult> Add(DriverInput i)
    {
        await Refs.EnsureAsync<Carrier>(db, i.CarrierId, "الناقل");
        return await Save(new Driver { Name = i.Name.Trim(), EmpNo = i.EmpNo, Phone = i.Phone, NationalId = i.NationalId?.Trim(), Type = i.Type, CarrierId = i.CarrierId }, "سائق");
    }
    [HttpPost("customers")]
    public async Task<IActionResult> Add(CustomerInput i)
    {
        var code = CustomerCode(i.Code);
        if (code != null && await db.Customers.AnyAsync(c => c.Code == code)) throw new DomainException($"الرمز «{code}» مستخدم لموقع آخر.");
        return await Save(new Customer { Code = code, Name = i.Name.Trim(), Project = i.Project, Site = i.Site, Recipient = i.Recipient, RecipientPhone = i.RecipientPhone, Lat = i.Lat, Lng = i.Lng }, "وجهة");
    }

    /// <summary>«رمز الموقع» used by customers' files (order import matches it). Empty clears it.</summary>
    [HttpPut("customers/{id:guid}/code")]
    public async Task<IActionResult> SetCode(Guid id, CustomerCodeInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var c = await db.Customers.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الموقع");
        var code = CustomerCode(i.Code);
        if (code != null && await db.Customers.AnyAsync(x => x.Code == code && x.Id != id)) throw new DomainException($"الرمز «{code}» مستخدم لموقع آخر.");
        if (c.Code != code)
        {
            audit.Write(a, "customer", c.Id, "تعديل رمز الموقع", c.Name, c.Code, code);
            c.Code = code;
            await db.SaveChangesAsync();
        }
        return Ok(c);
    }

    private static string? CustomerCode(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().ToUpperInvariant();
    [HttpPost("meters")] public Task<IActionResult> Add(MeterInput i) => Save(new Meter { Serial = i.Serial.Trim(), Kind = i.Kind, LastCalibration = i.LastCalibration, NextCalibration = i.NextCalibration }, "عداد");

    [HttpPost("vehicles")]
    public async Task<IActionResult> Add(VehicleInput i)
    {
        await Refs.EnsureAsync<Meter>(db, i.MeterId, "العداد");
        await Refs.EnsureAsync<Carrier>(db, i.CarrierId, "الناقل");
        var v = new Vehicle();
        Apply(v, i);
        return await Save(v, "مركبة");
    }

    [HttpPut("vehicles/{id:guid}")]
    public async Task<IActionResult> UpdateVehicle(Guid id, VehicleInput input, [FromQuery, StringLength(500)] string reason)
    {
        var a = await Need(PermissionLevel.Edit);
        if (string.IsNullOrWhiteSpace(reason)) throw new DomainException("سبب التعديل مطلوب.");
        var v = await db.Vehicles.FindAsync(id) ?? throw new NotFoundException("المركبة");
        await Refs.EnsureAsync<Meter>(db, input.MeterId, "العداد");
        await Refs.EnsureAsync<Carrier>(db, input.CarrierId, "الناقل");
        var before = System.Text.Json.JsonSerializer.Serialize(v);
        if (v.Plate != input.Plate.Trim()) v.PlateHistory.Add(v.Plate);
        Apply(v, input);
        audit.Write(a, "vehicle", id, "تعديل بيانات المركبة", reason, before, System.Text.Json.JsonSerializer.Serialize(v));
        await db.SaveChangesAsync();
        return Ok(v);
    }

    private static void Apply(Vehicle v, VehicleInput i) =>
        (v.Plate, v.InternalNo, v.Vin, v.Make, v.Model, v.Year, v.AramcoNo, v.AfaqyUnit, v.Capacity, v.Compartments, v.MeterId, v.TrailerPlate, v.CarrierId, v.Kind) =
        (i.Plate.Trim(), i.InternalNo, i.Vin, i.Make, i.Model, i.Year, i.AramcoNo, i.AfaqyUnit, i.Capacity, i.Compartments ?? [], i.MeterId, string.IsNullOrWhiteSpace(i.TrailerPlate) ? null : i.TrailerPlate.Trim(), i.CarrierId, string.IsNullOrWhiteSpace(i.Kind) ? null : i.Kind.Trim());

    private async Task<IActionResult> Save<T>(T x, string label) where T : Entity
    {
        var a = await Need(PermissionLevel.Edit);
        db.Add(x);
        audit.Write(a, typeof(T).Name.ToLowerInvariant(), x.Id, "إضافة " + label);
        await db.SaveChangesAsync();
        return Ok(x);
    }
}

public record StationInput([Required, StringLength(100)] string Name, StationType Type, [StringLength(60)] string? City, [Range(-90, 90)] double? Lat, [Range(-180, 180)] double? Lng);
public record DriverInput([Required, StringLength(100)] string Name, [StringLength(30)] string? EmpNo, [StringLength(20), RegularExpression(@"^\+?[0-9 ]{7,20}$")] string? Phone, DriverType Type,
    [StringLength(10, MinimumLength = 10), RegularExpression("^[12][0-9]{9}$", ErrorMessage = "رقم الهوية أو الإقامة 10 أرقام يبدأ بـ 1 أو 2")] string? NationalId = null, Guid? CarrierId = null);
public record CustomerInput([Required, StringLength(150)] string Name, [StringLength(150)] string? Project, [Required, StringLength(200)] string Site, [StringLength(100)] string? Recipient,
    [StringLength(20), RegularExpression(@"^\+?[0-9 ]{7,20}$")] string? RecipientPhone, [Range(-90, 90)] double? Lat, [Range(-180, 180)] double? Lng,
    [StringLength(30), RegularExpression(@"^[A-Za-z0-9._/-]{1,30}$")] string? Code = null);
public record CustomerCodeInput([StringLength(30), RegularExpression(@"^[A-Za-z0-9._/-]{0,30}$")] string? Code);
public record MeterInput([Required, StringLength(50)] string Serial, [StringLength(80)] string? Kind, DateOnly? LastCalibration, DateOnly? NextCalibration);
public record VehicleInput([Required, StringLength(20)] string Plate, [StringLength(20)] string? InternalNo, [StringLength(30)] string? Vin, [StringLength(40)] string? Make,
    [StringLength(40)] string? Model, [Range(1980, 2100)] int? Year, [StringLength(30)] string? AramcoNo, [StringLength(40)] string? AfaqyUnit,
    [Range(typeof(decimal), "0", "100000")] decimal Capacity, [MaxLength(10)] List<Compartment>? Compartments, Guid? MeterId, [StringLength(20)] string? TrailerPlate = null, Guid? CarrierId = null, [StringLength(40)] string? Kind = null);

public record AssignRequest(Guid? DriverId, [StringLength(500)] string? Note);

[ApiController, Route("api/assignments"), Authorize]
public class AssignmentsController(FuelUpDb db, ActorAccessor actor, AssignmentService svc, ReadinessService readiness) : ControllerBase
{
    [HttpGet("vehicles")]
    public async Task<IActionResult> Vehicles()
    {
        (await actor.GetAsync()).Require(Section.Assign, PermissionLevel.View);
        var rows = await db.VehicleAssignments.OrderByDescending(x => x.From).ToListAsync();
        if (!ExportMode.On(HttpContext)) return Ok(rows);
        // «تنزيل Excel»: the assignment log with the plate and the driver's name (the page joins them in the browser)
        var vs = await db.Vehicles.ToDictionaryAsync(v => v.Id);
        var ds = await db.Drivers.ToDictionaryAsync(d => d.Id, d => d.Name);
        return Ok(rows.Select(x => new { x.Id, x.VehicleId, plate = vs.GetValueOrDefault(x.VehicleId)?.Plate, internalNo = vs.GetValueOrDefault(x.VehicleId)?.InternalNo,
            vehicleStatus = vs.GetValueOrDefault(x.VehicleId)?.Status.ToString(), x.DriverId, driver = x.DriverId is { } d ? ds.GetValueOrDefault(d) : null, x.From, x.To, open = x.To == null }));
    }

    [HttpGet("customers")]
    public async Task<IActionResult> Customers()
    {
        (await actor.GetAsync()).Require(Section.Assign, PermissionLevel.View);
        var rows = await db.CustomerAssignments.OrderByDescending(x => x.From).ToListAsync();
        if (!ExportMode.On(HttpContext)) return Ok(rows);
        var cs = await db.Customers.ToDictionaryAsync(c => c.Id);
        var ds = await db.Drivers.ToDictionaryAsync(d => d.Id, d => d.Name);
        return Ok(rows.Select(x => new { x.Id, x.CustomerId, customer = cs.GetValueOrDefault(x.CustomerId)?.Name, site = cs.GetValueOrDefault(x.CustomerId)?.Site,
            x.DriverId, driver = x.DriverId is { } d ? ds.GetValueOrDefault(d) : null, x.From, x.To, open = x.To == null }));
    }

    [HttpPost("vehicles/{vehicleId:guid}")]
    public async Task<IActionResult> AssignVehicle(Guid vehicleId, AssignRequest r)
    {
        var a = await actor.GetAsync();
        a.Require(Section.Assign, PermissionLevel.Edit);
        // giving the truck to a driver: not to a truck «موقوفة / خارج الخدمة», a driver on leave, or away from another driver mid-trip (no override)
        if (r.DriverId is { } d && await db.Vehicles.AnyAsync(v => v.Id == vehicleId) && await db.Drivers.AnyAsync(x => x.Id == d)
            && !await db.VehicleAssignments.AnyAsync(x => x.VehicleId == vehicleId && x.To == null && x.DriverId == d))
            ReadinessService.Enforce(a, await readiness.CheckAssignmentAsync(vehicleId, d), null, "لا يمكن إسناد المركبة");
        await svc.AssignVehicleAsync(a, vehicleId, r.DriverId, r.Note); await db.SaveChangesAsync(); return NoContent();
    }

    [HttpPost("customers/{customerId:guid}")]
    public async Task<IActionResult> AssignCustomer(Guid customerId, AssignRequest r) { await svc.AssignCustomerAsync(await actor.GetAsync(), customerId, r.DriverId); await db.SaveChangesAsync(); return NoContent(); }

    /// <summary>Who was responsible for each vehicle at a given moment.</summary>
    [HttpGet("who-at")]
    public async Task<IActionResult> WhoAt([FromQuery] DateTimeOffset at) { (await actor.GetAsync()).Require(Section.Assign, PermissionLevel.View); return Ok(await svc.WhoAtAsync(at)); }
}

public record BaselineRequest([Range(typeof(decimal), "0", "999999999")] decimal Reading);
public record ResetRequest([Required, StringLength(40)] string Type, [Required, StringLength(500)] string Reason, [Range(typeof(decimal), "0", "999999999")] decimal NewBaseline, [StringLength(50)] string? NewSerial);

[ApiController, Route("api/meters"), Authorize]
public class MetersController(FuelUpDb db, ActorAccessor actor, MeterLedger ledger) : ControllerBase
{
    [HttpGet("{id:guid}/ledger")]
    public async Task<IActionResult> Ledger(Guid id)
    {
        var a = await actor.GetAsync();
        if (!await db.Meters.AnyAsync(m => m.Id == id)) throw new NotFoundException("العداد");
        if (!a.Can(Section.Meters) && !(a.Can(Section.Driver, PermissionLevel.Edit) && await ledger.IsDriversMeterAsync(a, id))) throw new ForbiddenException();   // a driver: his own truck's meter only
        return Ok(new
        {
            last = await ledger.LastAsync(id),
            baselinePending = await ledger.BaselinePendingAsync(id),
            readings = await db.MeterReadings.Where(r => r.MeterId == id).OrderByDescending(r => r.Seq).Take(ExportMode.Cap(HttpContext, 300)).ToListAsync(),
            resets = await db.MeterResets.Where(r => r.MeterId == id).OrderByDescending(r => r.At).ToListAsync(),
        });
    }

    [HttpPost("{id:guid}/baseline")]
    public async Task<IActionResult> Baseline(Guid id, BaselineRequest r) { await ledger.SetBaselineAsync(await actor.GetAsync(), id, r.Reading); await db.SaveChangesAsync(); return NoContent(); }

    [HttpPost("{id:guid}/approve-baseline")]
    public async Task<IActionResult> Approve(Guid id) { await ledger.ApproveBaselineAsync(await actor.GetAsync(), id); await db.SaveChangesAsync(); return NoContent(); }

    [HttpPost("{id:guid}/reset")]
    public async Task<IActionResult> Reset(Guid id, ResetRequest r)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        await ledger.ResetAsync(await actor.GetAsync(), id, r.Type, r.Reason, r.NewBaseline, r.NewSerial);
        await db.SaveChangesAsync(); await tx.CommitAsync();
        return NoContent();
    }
}

[ApiController, Route("api/attachments"), Authorize]
public class AttachmentsController(FuelUpDb db, ActorAccessor actor, FileStore store, SecurityEvents events) : ControllerBase
{
    public const long MaxBytes = 10 * 1024 * 1024;
    private static readonly HashSet<string> Kinds = ["load-doc", "meter-start", "meter-end", "seals", "unload-meter-before", "unload-meter-after", "receipt", "baseline", "other",
        "part-photo", "invoice", "receipt-voucher", "work-order", "handover", "inspection", "document", "equipment-meter"];

    /// <summary>
    /// Upload one photo or PDF for an operation. The server checks: the caller may act on that operation, size ≤ 10 MB,
    /// real file type from its first bytes (JPEG/PNG/WebP/HEIC/PDF only — no SVG, HTML or scripts), and stores it under a random name.
    /// The SHA-256 fingerprint flags a picture already used on another operation.
    /// </summary>
    [HttpPost, RequestSizeLimit(MaxBytes + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = MaxBytes + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Upload([FromForm] IFormFile file, [FromForm, Required, RegularExpression("^(trip|part|workorder|transfer|docversion|handover)$")] string ownerType, [FromForm] Guid ownerId,
        [FromForm, Required, StringLength(40)] string kind, [FromForm] DateTimeOffset? capturedAt, [FromForm, Range(-90, 90)] double? lat, [FromForm, Range(-180, 180)] double? lng)
    {
        var a = await actor.GetAsync();
        await CanActOnAsync(a, ownerType, ownerId, write: true);
        if (!Kinds.Contains(kind)) throw new DomainException("نوع المرفق غير معروف.");
        if (file.Length == 0 || file.Length > MaxBytes) throw new DomainException("حجم الملف يجب ألا يتجاوز 10 ميجابايت.");
        await using var ms = new MemoryStream();
        await file.CopyToAsync(ms, HttpContext.RequestAborted);
        var bytes = ms.ToArray();
        if (FileSignatures.Detect(bytes) is not var (contentType, ext))
        {
            await events.RecordAsync("upload.rejected", Severity.Medium, "رُفض ملف مرفوع لأن محتواه ليس صورة أو PDF.", a.CompanyId, a.UserId);
            throw new DomainException("نوع الملف غير مدعوم. المسموح: صور JPEG/PNG/WebP/HEIC أو PDF.");
        }
        var (path, sha) = await store.SaveAsync(bytes, ext, HttpContext.RequestAborted);
        var duplicateOf = await db.Attachments.Where(x => x.Sha256 == sha && x.OwnerId != ownerId).Select(x => (Guid?)x.OwnerId).FirstOrDefaultAsync();
        var safeName = new string(Path.GetFileName(file.FileName ?? "").Where(ch => !char.IsControl(ch) && ch is not ('<' or '>' or '"' or '\\' or '/')).Take(100).ToArray());
        var att = new Attachment
        {
            OwnerType = ownerType, OwnerId = ownerId, Kind = kind, FileName = safeName, ContentType = contentType, Size = bytes.Length, Sha256 = sha, StoragePath = path,
            CapturedAt = capturedAt, UploadedAt = DateTimeOffset.UtcNow, FromGallery = capturedAt is not { } c || DateTimeOffset.UtcNow - c > TimeSpan.FromMinutes(10),
            Lat = lat, Lng = lng, ByUserId = a.UserId,
        };
        db.Attachments.Add(att);
        if (ownerType == "docversion" && await db.DocumentVersions.Where(v => v.Id == ownerId).Select(v => new { v.DocumentId, v.Version }).FirstOrDefaultAsync() is { } dv)
            db.Audit.Add(new AuditEntry { At = DateTimeOffset.UtcNow, UserId = a.UserId, Entity = "document", EntityId = dv.DocumentId, Action = "إرفاق نسخة الوثيقة", Detail = $"الإصدار {dv.Version} · {safeName}" });
        await db.SaveChangesAsync();
        return Ok(new { att.Id, att.Sha256, att.FromGallery, duplicateOf });
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Download(Guid id)
    {
        var a = await actor.GetAsync();
        var att = await db.Attachments.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الملف");
        await CanActOnAsync(a, att.OwnerType, att.OwnerId, write: false);
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";   // a PDF can never run scripts in our origin
        var inline = att.ContentType.StartsWith("image/");
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType, inline ? null : $"{att.Id:N}{Path.GetExtension(att.StoragePath)}");
    }

    [HttpGet("by-owner/{ownerId:guid}")]
    public async Task<IActionResult> List(Guid ownerId, [FromQuery] string ownerType = "trip")
    {
        var a = await actor.GetAsync();
        await CanActOnAsync(a, ownerType, ownerId, write: false);
        return Ok(await db.Attachments.Where(x => x.OwnerType == ownerType && x.OwnerId == ownerId).OrderBy(x => x.UploadedAt)
            .Select(x => new { x.Id, x.Kind, x.FileName, x.ContentType, x.Size, x.Sha256, x.CapturedAt, x.UploadedAt, x.FromGallery, x.Lat, x.Lng, x.ByUserId }).ToListAsync());
    }

    /// <summary>Object-level check: operations staff see any trip of their company; a driver only his own trips.</summary>
    private async Task CanActOnAsync(Actor a, string ownerType, Guid ownerId, bool write)
    {
        if (ownerType == "fillreport")   // fill report photos: the report's driver, or staff with the Fill Reports permission
        {
            var rep = await db.FillReports.Where(x => x.Id == ownerId).Select(x => new { x.DriverId }).FirstOrDefaultAsync() ?? throw new NotFoundException("التقرير");
            if (!(a.Can(Section.Driver, PermissionLevel.Edit) && a.DriverId == rep.DriverId) && !a.Can(Section.FillReports, write ? PermissionLevel.Edit : PermissionLevel.View)) throw new ForbiddenException();
            return;
        }
        if (ownerType == "docversion")   // copy of a fleet document version: images only for Documents:View, uploads for Documents:Edit
        {
            if (!await db.DocumentVersions.AnyAsync(x => x.Id == ownerId)) throw new NotFoundException("الوثيقة");
            a.Require(Section.Documents, write ? PermissionLevel.Edit : PermissionLevel.View);
            return;
        }
        if (ownerType is "part" or "workorder" or "transfer")   // custody documents: part photo, invoice, receipt voucher, work order, signed hand-over
        {
            var exists = ownerType switch
            {
                "part" => await db.Parts.AnyAsync(x => x.Id == ownerId),
                "workorder" => await db.WorkOrders.AnyAsync(x => x.Id == ownerId),
                _ => await db.CustodyTransfers.AnyAsync(x => x.Id == ownerId),
            };
            if (!exists) throw new NotFoundException("السجل");
            var ok = a.Can(Section.Custody, write ? PermissionLevel.Edit : PermissionLevel.View)
                     || (ownerType == "workorder" && (write ? a.Can(Section.VehicleFile, PermissionLevel.Edit) && a.Can(Section.Custody) : CustodyController.SeesTruckFile(a)));
            if (!ok) throw new ForbiddenException();
            return;
        }
        if (ownerType == "handover")   // photos of a hand-over between drivers or stages: as for its trip, or the receiving driver
        {
            var h = await db.TripHandovers.Where(x => x.Id == ownerId).Select(x => new { x.TripId, x.ToDriverId }).FirstOrDefaultAsync() ?? throw new NotFoundException("التسليم");
            if (a.DriverId != null && a.DriverId == h.ToDriverId && a.Can(Section.Driver, write ? PermissionLevel.Edit : PermissionLevel.View)) return;
            (ownerType, ownerId) = ("trip", h.TripId);
        }
        if (ownerType != "trip") throw new NotFoundException("العملية");
        var t = await db.Trips.Where(x => x.Id == ownerId).Select(x => new { x.DriverId }).FirstOrDefaultAsync() ?? throw new NotFoundException("العملية");
        var staff = a.Can(Section.Ops, write ? PermissionLevel.Edit : PermissionLevel.View) || (!write && (a.Can(Section.Moves) || a.Can(Section.Approve)));
        if (!staff && !(a.Can(Section.Driver, PermissionLevel.Edit) && a.DriverId == t.DriverId)) throw new ForbiddenException();
    }
}

[ApiController, Route("api/notifications"), Authorize]
public class NotificationsController(FuelUpDb db, ActorAccessor actor) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Mine()
    {
        var a = await actor.GetAsync();
        return Ok(await db.Notifications.Where(n => n.UserId == a.UserId || (a.DriverId != null && n.DriverId == a.DriverId)).OrderByDescending(n => n.At).Take(100).ToListAsync());
    }

    [HttpPost("read-all")]
    public async Task<IActionResult> ReadAll()
    {
        var a = await actor.GetAsync();
        await db.Notifications.Where(n => (n.UserId == a.UserId || (a.DriverId != null && n.DriverId == a.DriverId)) && n.ReadAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(n => n.ReadAt, DateTimeOffset.UtcNow));
        return NoContent();
    }
}
