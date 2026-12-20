using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record WsMasterInput(WsMasterKind Kind, [Required, StringLength(30, MinimumLength = 1)] string Code, [Required, StringLength(100, MinimumLength = 1)] string Name, Guid? ParentId,
    [StringLength(300)] string? Note, bool IsActive = true);
public record WsTechInput([Required, StringLength(100, MinimumLength = 2)] string Name, [StringLength(30)] string? Phone, [StringLength(100)] string? Specialty,
    [Range(typeof(decimal), "0", "10000")] decimal HourlyCost, Guid? LocationId, bool IsActive = true);
public record WsServiceInput([Required, StringLength(30, MinimumLength = 1)] string Code, [Required, StringLength(150, MinimumLength = 2)] string Name,
    [Range(typeof(decimal), "0", "100000")] decimal LabourRate, [Range(typeof(decimal), "0", "1000")] decimal StdHours, bool IsActive = true);
public record WsCustomerInput([Required, StringLength(150, MinimumLength = 2)] string Name, [StringLength(30)] string? Phone, [EmailAddress, StringLength(150)] string? Email,
    [StringLength(15)] string? VatNo, [StringLength(300)] string? Address, bool IsActive = true);
public record WsVehicleInput(Guid CustomerId, [Required, StringLength(20, MinimumLength = 2)] string Plate, [StringLength(30)] string? Vin, Guid? BrandId, Guid? ModelId,
    [Range(1950, 2100)] int? Year, Guid? ColorId, [Range(typeof(decimal), "0", "9999999")] decimal? LastKm);
public record WsNewCustomer([Required, StringLength(150, MinimumLength = 2)] string Name, [StringLength(30)] string? Phone, [StringLength(15)] string? VatNo, [EmailAddress, StringLength(150)] string? Email);
public record WsNewVehicle([Required, StringLength(20, MinimumLength = 2)] string Plate, Guid? BrandId, Guid? ModelId, Guid? ColorId, [Range(1950, 2100)] int? Year, [StringLength(30)] string? Vin);
public record WsCheckIn(Guid? LocationId, Guid? CustomerId, WsNewCustomer? Customer, Guid? VehicleId, WsNewVehicle? Vehicle, [Range(typeof(decimal), "0", "9999999")] decimal? Km,
    [StringLength(20)] string? FuelLevel, [Required, StringLength(1000, MinimumLength = 3)] string Complaint, [MaxLength(20)] List<Guid>? FaultCodeIds, Guid? TechnicianId,
    DateOnly? PromisedDate, Guid? ClientId);
public record WsDiagnosis([StringLength(2000)] string? Diagnosis, [MaxLength(20)] List<Guid>? FaultCodeIds, Guid? TechnicianId, DateOnly? PromisedDate);
public record WsLineInput(WsLineKind Kind, Guid? ServiceTypeId, Guid? CatalogId, [StringLength(200)] string? Description, [Range(typeof(decimal), "0.01", "100000")] decimal Qty,
    [Range(typeof(decimal), "0", "10000000")] decimal? UnitPrice);
public record WsEstimate([MaxLength(100)] List<WsLineInput> Lines);
public record WsApproval(bool Approved, [Required, StringLength(100, MinimumLength = 2)] string By, [StringLength(30)] string? Method, [StringLength(300)] string? Note);
public record WsTimeInput(Guid TechnicianId, [Range(typeof(decimal), "0.1", "100")] decimal Hours, DateOnly? Date, [StringLength(300)] string? Note);
public record WsPartLine(Guid CatalogId, [Range(typeof(decimal), "0.0001", "100000")] decimal Qty, [MaxLength(100)] List<Guid>? PartIds);
public record WsPartsInput(Guid WarehouseId, [MaxLength(50)] List<WsPartLine> Lines, Guid? ClientId);
public record WsExternalInput([Required, StringLength(150, MinimumLength = 2)] string Vendor, [Required, StringLength(300, MinimumLength = 2)] string Description,
    [Range(typeof(decimal), "0", "10000000")] decimal Cost, [StringLength(60)] string? InvoiceNo);
public record WsQc(bool Passed, [StringLength(500)] string? Note);
public record WsDeliver([StringLength(100)] string? DeliveredTo, [Range(typeof(decimal), "0", "9999999")] decimal? Km, [StringLength(500)] string? Note);
public record WsCancel([Required, StringLength(300, MinimumLength = 3)] string Reason);

/// <summary>
/// «مركز الخدمة» (docs/PURCHASING.md §مركز الخدمة): the workshop serving EXTERNAL customers' vehicles. Master data, check-in with photos,
/// diagnosis, estimate → customer approval → work (technician time, parts issued from the warehouse at the average, external work) →
/// quality check → delivery with the customer invoice raised as the accounting event <c>workshop_invoice</c> (receivable Dr; service and
/// parts revenue + output VAT Cr) — once per job, whatever the retries. Reports: jobs by stage / technician, productivity, revenue and
/// margin per job, repeat faults per vehicle. Module «workshop»; read = «الصيانة» (or «التكاليف»), write = «الصيانة: تعديل».
/// </summary>
[ApiController, Route("api/workshop"), Authorize]
public class WorkshopController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, InventoryService inv, FileStore store, SecurityEvents events, WorkshopEInvoicing? einvoice = null) : ControllerBase
{
    private static string? Clean(string? s) => PurText.Clean(s);
    private async Task<Actor> ReadAsync() { await PurAccess.Module(db, Modules.Workshop); var a = await actor.GetAsync(); PurAccess.View(a, Section.Maintenance, Section.Costs); return a; }
    private async Task<Actor> EditAsync() { await PurAccess.Module(db, Modules.Workshop); var a = await actor.GetAsync(); PurAccess.Edit(a, Section.Maintenance); return a; }
    private static bool SeesCost(Actor a) => a.Can(Section.Costs) || a.Can(Section.Maintenance, PermissionLevel.Edit);

    private async Task<IActionResult> Tx(Func<Task<IActionResult>> work)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        var r = await work();
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return r;
    }
    private async Task<WsJob> LockJobAsync(Guid id)
    {
        await db.Database.ExecuteSqlRawAsync("SELECT 1 FROM ws_jobs WHERE id = {0} FOR UPDATE", id);
        return await db.WsJobs.FirstOrDefaultAsync(j => j.Id == id) ?? throw new NotFoundException("أمر الخدمة");
    }
    private static void Move(WsJob j, WsStage to)
    {
        if (!WorkshopRules.CanMove(j.Stage, to)) throw new DomainException($"لا يمكن الانتقال من «{WorkshopRules.Stage(j.Stage)}» إلى «{WorkshopRules.Stage(to)}».");
        j.Stage = to;
    }

    // ── names ─────────────────────────────────────────────────────────────────────────────────────────────────────
    private sealed class Names
    {
        public Dictionary<Guid, WsMaster> M = new();
        public Dictionary<Guid, WsTechnician> T = new();
        public Dictionary<Guid, WsCustomer> C = new();
        public Dictionary<Guid, WsVehicle> V = new();
        public Dictionary<Guid, string> U = new();
        public string Of(Guid? id) => id is { } x && M.TryGetValue(x, out var m) ? m.Name : "";
        public string Tech(Guid? id) => id is { } x && T.TryGetValue(x, out var t) ? t.Name : "";
    }
    private async Task<Names> NamesAsync() => new()
    {
        M = await db.WsMasters.AsNoTracking().ToDictionaryAsync(x => x.Id), T = await db.WsTechnicians.AsNoTracking().ToDictionaryAsync(x => x.Id),
        C = await db.WsCustomers.AsNoTracking().ToDictionaryAsync(x => x.Id), V = await db.WsVehicles.AsNoTracking().ToDictionaryAsync(x => x.Id),
        U = await db.Users.ToDictionaryAsync(x => x.Id, x => x.DisplayName),
    };
    private object Row(WsJob j, Names n, bool cost)
    {
        var v = n.V.GetValueOrDefault(j.VehicleId); var c = n.C.GetValueOrDefault(j.CustomerId);
        var (rev, cst, margin, pct) = WorkshopRules.Margin(j);
        return new
        {
            j.Id, j.No, j.LocationId, location = n.Of(j.LocationId), j.CustomerId, customer = c?.Name ?? "", customerPhone = c?.Phone, customerVatNo = c?.VatNo, j.VehicleId,
            plate = v?.Plate ?? "", vehicle = v is null ? "" : string.Join(" ", new[] { n.Of(v.BrandId), n.Of(v.ModelId), v.Year?.ToString(), n.Of(v.ColorId) }.Where(s => !string.IsNullOrEmpty(s))),
            j.CheckInAt, j.Km, j.FuelLevel, j.Complaint, j.FaultCodeIds, faults = j.FaultCodeIds.Select(f => n.M.TryGetValue(f, out var m) ? $"{m.Code} {m.Name}" : "").Where(s => s != "").ToList(),
            j.Diagnosis, j.TechnicianId, technician = n.Tech(j.TechnicianId), j.Stage, stageLabel = WorkshopRules.Stage(j.Stage), j.PromisedDate,
            lines = j.Lines.Select(l => new { l.LineNo, l.Kind, kindLabel = WorkshopRules.Line(l.Kind), l.ServiceTypeId, l.CatalogId, l.Description, l.Qty, l.UnitPrice, l.Amount }),
            j.VatRate, j.Subtotal, j.Vat, j.Total, j.ApprovedBy, j.ApprovalMethod, j.ApprovedAt, j.ApprovedTotal, j.DeclineReason,
            time = j.Time.Select(t => new { t.TechnicianId, t.Technician, t.Hours, t.Date, t.Note, cost = cost ? t.Cost : (decimal?)null }),
            parts = j.Parts.Select(p => new { p.CatalogId, p.Code, p.Name, p.WarehouseId, p.Qty, p.At, unitCost = cost ? p.UnitCost : (decimal?)null, cost = cost ? p.Cost : (decimal?)null }),
            external = j.External.Select(e => new { e.Vendor, e.Description, e.InvoiceNo, cost = cost ? e.Cost : (decimal?)null }),
            photos = j.Photos, hours = j.Time.Sum(t => t.Hours), j.QcAt, qcBy = j.QcByUserId is { } q ? n.U.GetValueOrDefault(q, "") : null, j.QcNote, j.QcFailures,
            j.DeliveredAt, j.DeliveredTo, j.DeliveryKm, j.InvoiceNo, j.InvoiceDate, createdBy = n.U.GetValueOrDefault(j.CreatedBy, ""), j.CancelReason,
            revenue = cost ? rev : (decimal?)null, costTotal = cost ? cst : (decimal?)null, margin = cost ? margin : (decimal?)null, marginPct = cost ? pct : null,
        };
    }

    // ── meta + master data ────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("meta")]
    public async Task<IActionResult> Meta()
    {
        var a = await ReadAsync();
        var co = await CompanySettings.GetAsync(db);
        var masters = await db.WsMasters.Where(m => m.IsActive).OrderBy(m => m.Kind).ThenBy(m => m.Name).ToListAsync();
        object M(WsMasterKind k) => masters.Where(m => m.Kind == k).Select(m => new { m.Id, m.Code, m.Name, m.ParentId }).ToList();
        return Ok(new
        {
            brands = M(WsMasterKind.Brand), models = M(WsMasterKind.Model), colors = M(WsMasterKind.Color), faults = M(WsMasterKind.FaultCode), locations = M(WsMasterKind.Location),
            technicians = await db.WsTechnicians.Where(t => t.IsActive).OrderBy(t => t.Name).Select(t => new { t.Id, t.Name, t.Specialty, t.LocationId }).ToListAsync(),
            serviceTypes = await db.WsServiceTypes.Where(s => s.IsActive).OrderBy(s => s.Name).Select(s => new { s.Id, s.Code, s.Name, s.LabourRate, s.StdHours }).ToListAsync(),
            warehouses = await db.Warehouses.Where(w => w.IsActive && w.Kind == WarehouseKind.General).OrderBy(w => w.Name).Select(w => new { w.Id, w.Name }).ToListAsync(),
            stages = Enum.GetValues<WsStage>().Select(s => new { value = s, label = WorkshopRules.Stage(s) }), kinds = Enum.GetValues<WsMasterKind>().Select(k => new { value = k, label = WorkshopRules.Kind(k) }),
            fuelLevels = new[] { "فارغ", "ربع", "نصف", "ثلاثة أرباع", "ممتلئ" }, approvalMethods = new[] { "حضوري", "هاتفي", "رسالة", "توقيع" },
            vatRate = co.VatRate, can = new { edit = a.Can(Section.Maintenance, PermissionLevel.Edit), cost = SeesCost(a), export = a.Can(Section.Export, PermissionLevel.Edit) },
        });
    }

    [HttpGet("masters")]
    public async Task<IActionResult> Masters([FromQuery] WsMasterKind? kind)
    {
        await ReadAsync();
        var q = db.WsMasters.AsQueryable();
        if (kind is { } k) q = q.Where(m => m.Kind == k);
        var rows = await q.OrderBy(m => m.Kind).ThenBy(m => m.Code).ToListAsync();
        var names = rows.ToDictionary(m => m.Id, m => m.Name);
        return Ok(rows.Select(m => new { m.Id, m.Kind, kindLabel = WorkshopRules.Kind(m.Kind), m.Code, m.Name, m.ParentId, parent = m.ParentId is { } p ? names.GetValueOrDefault(p, "") : null, m.Note, m.IsActive }));
    }
    [HttpPost("masters")] public Task<IActionResult> AddMaster(WsMasterInput i) => SaveMaster(null, i);
    [HttpPut("masters/{id:guid}")] public Task<IActionResult> EditMaster(Guid id, WsMasterInput i) => SaveMaster(id, i);
    private async Task<IActionResult> SaveMaster(Guid? id, WsMasterInput i)
    {
        var a = await EditAsync();
        var m = id is { } x ? await db.WsMasters.FirstOrDefaultAsync(r => r.Id == x) ?? throw new NotFoundException("القيمة") : new WsMaster { Kind = i.Kind };
        if (id is not null && m.Kind != i.Kind) throw new DomainException("لا يتغير نوع القيمة بعد إنشائها.");
        var code = i.Code.Trim().ToUpperInvariant();
        if (await db.WsMasters.AnyAsync(r => r.Kind == i.Kind && r.Code == code && r.Id != m.Id)) throw new DomainException($"الرمز {code} مستخدم في «{WorkshopRules.Kind(i.Kind)}».");
        if (i.Kind == WsMasterKind.Model)
        {
            if (i.ParentId is not { } b || !await db.WsMasters.AnyAsync(r => r.Id == b && r.Kind == WsMasterKind.Brand)) throw new DomainException("الموديل يتبع ماركة: اختر الماركة.");
        }
        else if (i.ParentId is not null) throw new DomainException("هذا النوع لا يتبع قيمة أخرى.");
        m.Code = code; m.Name = i.Name.Trim(); m.ParentId = i.ParentId; m.Note = Clean(i.Note); m.IsActive = i.IsActive;
        if (id is null) db.WsMasters.Add(m);
        audit.Write(a, "workshop", m.Id, id is null ? "إضافة بيانات أساسية لمركز الخدمة" : "تعديل بيانات أساسية لمركز الخدمة", $"{WorkshopRules.Kind(m.Kind)} {m.Code} {m.Name}");
        await db.SaveChangesAsync();
        return Ok(m);
    }

    [HttpGet("technicians")]
    public async Task<IActionResult> Technicians()
    {
        var a = await ReadAsync();
        var rows = await db.WsTechnicians.OrderBy(t => t.Name).ToListAsync();
        var locs = await db.WsMasters.Where(m => m.Kind == WsMasterKind.Location).ToDictionaryAsync(m => m.Id, m => m.Name);
        return Ok(rows.Select(t => new { t.Id, t.Name, t.Phone, t.Specialty, hourlyCost = SeesCost(a) ? t.HourlyCost : (decimal?)null, t.LocationId, location = t.LocationId is { } l ? locs.GetValueOrDefault(l, "") : null, t.IsActive }));
    }
    [HttpPost("technicians")] public Task<IActionResult> AddTech(WsTechInput i) => SaveTech(null, i);
    [HttpPut("technicians/{id:guid}")] public Task<IActionResult> EditTech(Guid id, WsTechInput i) => SaveTech(id, i);
    private async Task<IActionResult> SaveTech(Guid? id, WsTechInput i)
    {
        var a = await EditAsync();
        var t = id is { } x ? await db.WsTechnicians.FirstOrDefaultAsync(r => r.Id == x) ?? throw new NotFoundException("الفني") : new WsTechnician();
        var name = i.Name.Trim();
        if (await db.WsTechnicians.AnyAsync(r => r.Name == name && r.Id != t.Id)) throw new DomainException($"الفني «{name}» مسجل.");
        if (i.LocationId is { } l && !await db.WsMasters.AnyAsync(m => m.Id == l && m.Kind == WsMasterKind.Location)) throw new DomainException("موقع مركز الخدمة غير موجود.");
        t.Name = name; t.Phone = Clean(i.Phone); t.Specialty = Clean(i.Specialty); t.HourlyCost = i.HourlyCost; t.LocationId = i.LocationId; t.IsActive = i.IsActive;
        if (id is null) db.WsTechnicians.Add(t);
        audit.Write(a, "workshop", t.Id, id is null ? "إضافة فني" : "تعديل فني", t.Name);
        await db.SaveChangesAsync();
        return Ok(new { t.Id, t.Name });
    }

    [HttpGet("service-types")]
    public async Task<IActionResult> ServiceTypes() { await ReadAsync(); return Ok(await db.WsServiceTypes.OrderBy(s => s.Code).ToListAsync()); }
    [HttpPost("service-types")] public Task<IActionResult> AddService(WsServiceInput i) => SaveService(null, i);
    [HttpPut("service-types/{id:guid}")] public Task<IActionResult> EditService(Guid id, WsServiceInput i) => SaveService(id, i);
    private async Task<IActionResult> SaveService(Guid? id, WsServiceInput i)
    {
        var a = await EditAsync();
        var s = id is { } x ? await db.WsServiceTypes.FirstOrDefaultAsync(r => r.Id == x) ?? throw new NotFoundException("نوع الخدمة") : new WsServiceType();
        if (i.LabourRate <= 0) throw new DomainException("أدخل سعر ساعة العمل لنوع الخدمة.");
        var code = i.Code.Trim().ToUpperInvariant();
        if (await db.WsServiceTypes.AnyAsync(r => r.Code == code && r.Id != s.Id)) throw new DomainException($"الرمز {code} مستخدم.");
        s.Code = code; s.Name = i.Name.Trim(); s.LabourRate = i.LabourRate; s.StdHours = i.StdHours; s.IsActive = i.IsActive;
        if (id is null) db.WsServiceTypes.Add(s);
        audit.Write(a, "workshop", s.Id, id is null ? "إضافة نوع خدمة" : "تعديل نوع خدمة", $"{s.Code} {s.Name} · {InventoryMath.N(s.LabourRate)}/ساعة");
        await db.SaveChangesAsync();
        return Ok(s);
    }

    [HttpGet("customers")]
    public async Task<IActionResult> Customers([FromQuery] string? q)
    {
        await ReadAsync();
        var rows = await db.WsCustomers.OrderBy(c => c.Name).ToListAsync();
        var t = Clean(q);
        if (t is not null) rows = rows.Where(c => c.Name.Contains(t, StringComparison.OrdinalIgnoreCase) || (c.Phone ?? "").Contains(t)).ToList();
        var vehicles = await db.WsVehicles.GroupBy(v => v.CustomerId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var jobs = await db.WsJobs.GroupBy(j => j.CustomerId).Select(g => new { g.Key, n = g.Count(), last = g.Max(j => j.CheckInAt) }).ToDictionaryAsync(x => x.Key);
        return Ok(rows.Select(c => new { c.Id, c.Name, c.Phone, c.Email, c.VatNo, c.Address, c.IsActive, vehicles = vehicles.GetValueOrDefault(c.Id), jobs = jobs.TryGetValue(c.Id, out var j) ? j.n : 0, lastVisit = jobs.TryGetValue(c.Id, out var l) ? l.last : (DateTimeOffset?)null }));
    }
    [HttpPost("customers")] public Task<IActionResult> AddCustomer(WsCustomerInput i) => SaveCustomer(null, i);
    [HttpPut("customers/{id:guid}")] public Task<IActionResult> EditCustomer(Guid id, WsCustomerInput i) => SaveCustomer(id, i);
    private async Task<IActionResult> SaveCustomer(Guid? id, WsCustomerInput i)
    {
        var a = await EditAsync();
        var c = id is { } x ? await db.WsCustomers.FirstOrDefaultAsync(r => r.Id == x) ?? throw new NotFoundException("العميل") : new WsCustomer();
        Fill(c, i.Name, i.Phone, i.VatNo, i.Email); c.Address = Clean(i.Address); c.IsActive = i.IsActive;
        if (id is null) db.WsCustomers.Add(c);
        audit.Write(a, "workshop", c.Id, id is null ? "إضافة عميل مركز الخدمة" : "تعديل عميل مركز الخدمة", c.Name);
        await db.SaveChangesAsync();
        return Ok(new { c.Id, c.Name });
    }
    private static void Fill(WsCustomer c, string name, string? phone, string? vat, string? email)
    {
        var v = Clean(vat);
        if (v is not null && !(v.Length == 15 && v.All(char.IsAsciiDigit) && v[0] == '3' && v[^1] == '3')) throw new DomainException("الرقم الضريبي 15 رقمًا يبدأ وينتهي بـ 3.");
        c.Name = name.Trim(); c.Phone = Clean(phone); c.VatNo = v; c.Email = Clean(email);
    }
    [HttpGet("customers/{id:guid}")]
    public async Task<IActionResult> Customer(Guid id)
    {
        var a = await ReadAsync();
        var c = await db.WsCustomers.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العميل");
        var n = await NamesAsync();
        var jobs = await db.WsJobs.Where(j => j.CustomerId == id).OrderByDescending(j => j.CheckInAt).ToListAsync();
        var vs = n.V.Values.Where(v => v.CustomerId == id).OrderBy(v => v.Plate).Select(v => VehicleRow(v, n));
        return Ok(new { customer = c, vehicles = vs, jobs = jobs.Select(j => Row(j, n, SeesCost(a))), billed = jobs.Where(j => j.InvoiceNo != null).Sum(j => j.Total) });
    }

    private static object VehicleRow(WsVehicle v, Names n) => new
    {
        v.Id, v.CustomerId, customer = n.C.GetValueOrDefault(v.CustomerId)?.Name ?? "", v.Plate, v.Vin, v.BrandId, brand = n.Of(v.BrandId), v.ModelId, model = n.Of(v.ModelId), v.Year, v.ColorId, color = n.Of(v.ColorId), v.LastKm,
    };
    [HttpGet("vehicles")]
    public async Task<IActionResult> Vehicles([FromQuery] Guid? customerId, [FromQuery] string? plate)
    {
        await ReadAsync();
        var n = await NamesAsync();
        var p = PlateKey(plate);
        var rows = n.V.Values.Where(v => (customerId is null || v.CustomerId == customerId) && (p is null || v.Plate.Contains(p))).OrderBy(v => v.Plate);
        return Ok(rows.Select(v => VehicleRow(v, n)));
    }
    private static string? PlateKey(string? s) => Clean(s) is { } t ? string.Join(' ', t.Split(' ', StringSplitOptions.RemoveEmptyEntries)).ToUpperInvariant() : null;
    [HttpPost("vehicles")] public Task<IActionResult> AddVehicle(WsVehicleInput i) => SaveVehicle(null, i);
    [HttpPut("vehicles/{id:guid}")] public Task<IActionResult> EditVehicle(Guid id, WsVehicleInput i) => SaveVehicle(id, i);
    private async Task<IActionResult> SaveVehicle(Guid? id, WsVehicleInput i)
    {
        var a = await EditAsync();
        var v = id is { } x ? await db.WsVehicles.FirstOrDefaultAsync(r => r.Id == x) ?? throw new NotFoundException("المركبة") : new WsVehicle();
        if (!await db.WsCustomers.AnyAsync(c => c.Id == i.CustomerId)) throw new NotFoundException("العميل");
        await FillVehicle(v, i.Plate, i.BrandId, i.ModelId, i.ColorId, i.Year, i.Vin);
        v.CustomerId = i.CustomerId; v.LastKm = i.LastKm ?? v.LastKm;
        if (id is null) db.WsVehicles.Add(v);
        audit.Write(a, "workshop", v.Id, id is null ? "إضافة مركبة عميل" : "تعديل مركبة عميل", v.Plate);
        await db.SaveChangesAsync();
        return Ok(new { v.Id, v.Plate });
    }
    private async Task FillVehicle(WsVehicle v, string plate, Guid? brand, Guid? model, Guid? color, int? year, string? vin)
    {
        var p = PlateKey(plate)!;
        if (await db.WsVehicles.AnyAsync(r => r.Plate == p && r.Id != v.Id)) throw new DomainException($"اللوحة {p} مسجلة لمركبة أخرى.");
        async Task Check(Guid? mid, WsMasterKind k) { if (mid is { } m && !await db.WsMasters.AnyAsync(r => r.Id == m && r.Kind == k)) throw new DomainException($"«{WorkshopRules.Kind(k)}» غير موجود."); }
        await Check(brand, WsMasterKind.Brand); await Check(model, WsMasterKind.Model); await Check(color, WsMasterKind.Color);
        if (model is { } mm && brand is { } bb && !await db.WsMasters.AnyAsync(r => r.Id == mm && r.ParentId == bb)) throw new DomainException("الموديل لا يتبع الماركة المختارة.");
        v.Plate = p; v.BrandId = brand; v.ModelId = model; v.ColorId = color; v.Year = year; v.Vin = Clean(vin)?.ToUpperInvariant();
    }

    // ── jobs ──────────────────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("jobs")]
    public async Task<IActionResult> Jobs([FromQuery] WsStage? stage, [FromQuery] Guid? technicianId, [FromQuery] Guid? customerId, [FromQuery] Guid? vehicleId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var a = await ReadAsync();
        var q = db.WsJobs.AsQueryable();
        if (stage is { } s) q = q.Where(j => j.Stage == s);
        if (technicianId is { } t) q = q.Where(j => j.TechnicianId == t);
        if (customerId is { } c) q = q.Where(j => j.CustomerId == c);
        if (vehicleId is { } v) q = q.Where(j => j.VehicleId == v);
        if (from is { } f) { var x = KsaPeriod.Start(f); q = q.Where(j => j.CheckInAt >= x); }
        if (to is { } e) { var x = KsaPeriod.Start(e.AddDays(1)); q = q.Where(j => j.CheckInAt < x); }
        var rows = await q.OrderByDescending(j => j.CheckInAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        var n = await NamesAsync();
        return Ok(rows.Select(j => Row(j, n, SeesCost(a))));
    }

    [HttpGet("jobs/{id:guid}")]
    public async Task<IActionResult> Job(Guid id)
    {
        var a = await ReadAsync();
        var j = await db.WsJobs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الخدمة");
        var n = await NamesAsync();
        var history = await db.WsJobs.Where(x => x.VehicleId == j.VehicleId && x.Id != id).OrderByDescending(x => x.CheckInAt).Take(20).ToListAsync();
        var events = SeesCost(a) ? await db.InventoryEvents.Where(e => e.SourceId == id).OrderBy(e => e.At).ToListAsync() : [];
        return Ok(new
        {
            job = Row(j, n, SeesCost(a)), history = history.Select(h => new { h.Id, h.No, h.CheckInAt, h.Complaint, h.Stage, stageLabel = WorkshopRules.Stage(h.Stage), h.Total, faults = h.FaultCodeIds.Select(f => n.Of(f)).ToList() }),
            events, next = Next(j.Stage), canEdit = a.Can(Section.Maintenance, PermissionLevel.Edit),
        });
    }
    private static string[] Next(WsStage s) => s switch
    {
        WsStage.CheckedIn => ["diagnosis", "estimate", "cancel"], WsStage.Estimated => ["estimate", "send", "cancel"], WsStage.AwaitingApproval => ["approval", "estimate", "cancel"],
        WsStage.Approved => ["start", "estimate", "cancel"], WsStage.InProgress => ["time", "parts", "external", "qc", "estimate"], WsStage.QualityCheck => ["qc", "time", "parts", "external"],
        WsStage.Ready => ["deliver"], WsStage.Declined => ["estimate", "deliver"], _ => [],
    };

    /// <summary>«استلام المركبة»: an existing customer / vehicle, or new ones typed at the counter (found again by phone / plate). Same ClientId = same job.</summary>
    [HttpPost("jobs")]
    public async Task<IActionResult> CheckIn(WsCheckIn i)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            if (i.ClientId is { } cid && await db.WsJobs.FirstOrDefaultAsync(j => j.Id == cid) is { } again) return Ok(Row(again, await NamesAsync(), SeesCost(a)));
            WsCustomer cust;
            if (i.CustomerId is { } c) cust = await db.WsCustomers.FirstOrDefaultAsync(x => x.Id == c) ?? throw new NotFoundException("العميل");
            else if (i.Customer is { } nc)
            {
                var phone = Clean(nc.Phone);
                cust = (phone is null ? null : await db.WsCustomers.FirstOrDefaultAsync(x => x.Phone == phone)) ?? new WsCustomer();
                if (db.Entry(cust).State == EntityState.Detached) { Fill(cust, nc.Name, nc.Phone, nc.VatNo, nc.Email); db.WsCustomers.Add(cust); }
            }
            else throw new DomainException("اختر العميل أو أدخل بياناته.");
            WsVehicle veh;
            if (i.VehicleId is { } vid)
            {
                veh = await db.WsVehicles.FirstOrDefaultAsync(x => x.Id == vid) ?? throw new NotFoundException("المركبة");
                if (veh.CustomerId != cust.Id) throw new DomainException("المركبة مسجلة لعميل آخر.");
            }
            else if (i.Vehicle is { } nv)
            {
                var p = PlateKey(nv.Plate)!;
                var found = await db.WsVehicles.FirstOrDefaultAsync(x => x.Plate == p);
                if (found is not null && found.CustomerId != cust.Id) throw new DomainException($"اللوحة {p} مسجلة لعميل آخر؛ اختر ذلك العميل أو صحّح اللوحة.");
                veh = found ?? new WsVehicle { CustomerId = cust.Id };
                if (found is null) { await FillVehicle(veh, nv.Plate, nv.BrandId, nv.ModelId, nv.ColorId, nv.Year, nv.Vin); db.WsVehicles.Add(veh); }
            }
            else throw new DomainException("اختر المركبة أو أدخل لوحتها.");
            if (i.Km is { } km && veh.LastKm is { } last && km < last) throw new DomainException($"العداد {InventoryMath.N(km)} أقل من آخر قراءة مسجلة {InventoryMath.N(last)}.");
            if (await db.WsJobs.AnyAsync(j => j.VehicleId == veh.Id && j.Stage != WsStage.Delivered && j.Stage != WsStage.Cancelled))
                throw new DomainException($"للمركبة {veh.Plate} أمر خدمة مفتوح؛ أكمله أو ألغه أولًا.");
            var faults = await ValidFaults(i.FaultCodeIds);
            if (i.LocationId is { } l && !await db.WsMasters.AnyAsync(m => m.Id == l && m.Kind == WsMasterKind.Location)) throw new DomainException("موقع مركز الخدمة غير موجود.");
            if (i.TechnicianId is { } t && !await db.WsTechnicians.AnyAsync(x => x.Id == t && x.IsActive)) throw new DomainException("الفني غير موجود.");
            var co = await CompanySettings.GetAsync(db);
            var j = new WsJob
            {
                Id = i.ClientId ?? Guid.NewGuid(), No = await DocNumbers.NextAsync(db, "SJ"), LocationId = i.LocationId, CustomerId = cust.Id, VehicleId = veh.Id, Km = i.Km, FuelLevel = Clean(i.FuelLevel),
                Complaint = i.Complaint.Trim(), FaultCodeIds = faults, TechnicianId = i.TechnicianId, PromisedDate = i.PromisedDate, VatRate = co.VatRate, CreatedBy = a.UserId,
            };
            if (i.Km is { } k2) veh.LastKm = k2;
            db.WsJobs.Add(j);
            audit.Write(a, "workshop", j.Id, "استلام مركبة عميل", $"{j.No} · {veh.Plate} · {cust.Name}");
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }
    private async Task<List<Guid>> ValidFaults(List<Guid>? ids)
    {
        var list = (ids ?? []).Distinct().ToList();
        if (list.Count == 0) return list;
        var ok = await db.WsMasters.Where(m => m.Kind == WsMasterKind.FaultCode).Select(m => m.Id).ToListAsync();
        if (list.Any(x => !ok.Contains(x))) throw new DomainException("رمز عطل غير موجود.");
        return list;
    }

    [HttpPost("jobs/{id:guid}/photos"), RequestSizeLimit(AttachmentsController.MaxBytes + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = AttachmentsController.MaxBytes + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Photo(Guid id, [FromForm] IFormFile file, [FromForm, StringLength(20)] string? kind, [FromForm, StringLength(200)] string? note)
    {
        var a = await EditAsync();
        var j = await db.WsJobs.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الخدمة");
        if (j.Photos.Count >= 30) throw new DomainException("الحد 30 صورة لكل أمر.");
        if (file is null || file.Length == 0 || file.Length > AttachmentsController.MaxBytes) throw new DomainException("حجم الملف يجب ألا يتجاوز 10 ميجابايت.");
        await using var ms = new MemoryStream();
        await file.CopyToAsync(ms, HttpContext.RequestAborted);
        var bytes = ms.ToArray();
        if (FileSignatures.Detect(bytes) is not var (contentType, ext) || !contentType.StartsWith("image/"))
        {
            await events.RecordAsync("upload.rejected", Severity.Medium, "رُفض ملف مرفوع لصور مركز الخدمة لأن محتواه ليس صورة.", a.CompanyId, a.UserId);
            throw new DomainException("المسموح صور JPEG/PNG/WebP/HEIC فقط.");
        }
        var (path, sha) = await store.SaveAsync(bytes, ext, HttpContext.RequestAborted);
        var att = new Attachment { OwnerType = "wsjob", OwnerId = id, Kind = Clean(kind) ?? "checkin", FileName = $"{j.No}{ext}", ContentType = contentType, Size = bytes.Length, Sha256 = sha, StoragePath = path, UploadedAt = DateTimeOffset.UtcNow, FromGallery = true, ByUserId = a.UserId };
        db.Attachments.Add(att);
        j.Photos = [.. j.Photos, new WsPhoto { AttachmentId = att.Id, Kind = att.Kind, Note = Clean(note) }];
        audit.Write(a, "workshop", j.Id, "صورة أمر خدمة", $"{j.No} · {att.Kind}");
        await db.SaveChangesAsync();
        return Ok(new { att.Id, att.Kind, att.ContentType, att.Size });
    }

    [HttpGet("jobs/{id:guid}/photos/{fileId:guid}")]
    public async Task<IActionResult> PhotoFile(Guid id, Guid fileId)
    {
        await ReadAsync();
        var att = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == fileId && x.OwnerType == "wsjob" && x.OwnerId == id) ?? throw new NotFoundException("الصورة");
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType);
    }

    [HttpPut("jobs/{id:guid}/diagnosis")]
    public async Task<IActionResult> Diagnose(Guid id, WsDiagnosis i)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id);
            if (j.Stage is WsStage.Delivered or WsStage.Cancelled) throw new DomainException("الأمر مغلق.");
            if (i.TechnicianId is { } t && !await db.WsTechnicians.AnyAsync(x => x.Id == t && x.IsActive)) throw new DomainException("الفني غير موجود.");
            j.Diagnosis = Clean(i.Diagnosis); j.FaultCodeIds = await ValidFaults(i.FaultCodeIds); j.TechnicianId = i.TechnicianId ?? j.TechnicianId; j.PromisedDate = i.PromisedDate ?? j.PromisedDate;
            audit.Write(a, "workshop", j.Id, "تشخيص أمر خدمة", $"{j.No} · {j.Diagnosis}");
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    /// <summary>«التقدير»: labour (service type × hours at its rate), parts (item × qty at a sale price) and external work. Editing an approved estimate sends it back for approval.</summary>
    [HttpPut("jobs/{id:guid}/estimate")]
    public async Task<IActionResult> Estimate(Guid id, WsEstimate i)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id);
            if (j.Stage is WsStage.Approved or WsStage.InProgress) j.Stage = WsStage.AwaitingApproval;   // a supplement: the customer approves again
            if (j.Stage != WsStage.Estimated) Move(j, WsStage.Estimated);
            if (i.Lines.Count == 0) throw new DomainException("أضف بندًا واحدًا على الأقل.");
            var services = await db.WsServiceTypes.ToDictionaryAsync(s => s.Id);
            var ids = i.Lines.Where(l => l.CatalogId != null).Select(l => l.CatalogId!.Value).ToList();
            var items = await db.PartCatalog.Where(c => ids.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
            var lines = new List<WsLine>(); var n = 0;
            foreach (var l in i.Lines)
            {
                var line = new WsLine { LineNo = ++n, Kind = l.Kind, Qty = l.Qty };
                switch (l.Kind)
                {
                    case WsLineKind.Labour:
                        if (l.ServiceTypeId is not { } sid || !services.TryGetValue(sid, out var s)) throw new DomainException($"البند {n}: اختر نوع الخدمة.");
                        line.ServiceTypeId = sid; line.Description = Clean(l.Description) ?? s.Name; line.UnitPrice = l.UnitPrice ?? s.LabourRate;
                        break;
                    case WsLineKind.Part:
                        if (l.CatalogId is not { } cid || !items.TryGetValue(cid, out var c)) throw new DomainException($"البند {n}: اختر القطعة.");
                        line.CatalogId = cid; line.Description = Clean(l.Description) ?? $"{c.Code} — {c.Name}";
                        line.UnitPrice = l.UnitPrice ?? InventoryMath.R2((c.AvgCost > 0 ? c.AvgCost : c.UnitCost ?? 0) * 1.3m);   // suggestion: average cost + 30 %
                        break;
                    default:
                        line.Description = Clean(l.Description) ?? throw new DomainException($"البند {n}: اكتب وصف العمل الخارجي.");
                        line.UnitPrice = l.UnitPrice ?? throw new DomainException($"البند {n}: أدخل سعر العمل الخارجي.");
                        break;
                }
                lines.Add(line);
            }
            (j.Subtotal, j.Vat, j.Total) = WorkshopRules.Totals(lines, j.VatRate);
            j.Lines = lines; j.ApprovedAt = null; j.ApprovedBy = null; j.ApprovedTotal = null; j.DeclineReason = null; j.ApprovalMethod = null;
            audit.Write(a, "workshop", j.Id, "تقدير أمر خدمة", $"{j.No} · {lines.Count} بند · {InventoryMath.N(j.Total)}");
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    [HttpPost("jobs/{id:guid}/send")]
    public async Task<IActionResult> SendEstimate(Guid id)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id);
            if (j.Stage == WsStage.AwaitingApproval) return Ok(Row(j, await NamesAsync(), SeesCost(a)));
            if (j.Lines.Count == 0) throw new DomainException("لا يوجد تقدير لإرساله.");
            Move(j, WsStage.AwaitingApproval);
            audit.Write(a, "workshop", j.Id, "إرسال التقدير للعميل", $"{j.No} · {InventoryMath.N(j.Total)}");
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    /// <summary>The customer's answer to the estimate, with who answered and how (phone, in person, message, signature).</summary>
    [HttpPost("jobs/{id:guid}/approval")]
    public async Task<IActionResult> Approval(Guid id, WsApproval i)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id);
            if (j.Stage == (i.Approved ? WsStage.Approved : WsStage.Declined)) return Ok(Row(j, await NamesAsync(), SeesCost(a)));   // the same answer re-sent
            Move(j, i.Approved ? WsStage.Approved : WsStage.Declined);
            j.ApprovedBy = i.By.Trim(); j.ApprovalMethod = Clean(i.Method) ?? "حضوري"; j.ApprovedAt = DateTimeOffset.UtcNow;
            if (i.Approved) j.ApprovedTotal = j.Total; else j.DeclineReason = Clean(i.Note) ?? "رفض العميل التقدير";
            audit.Write(a, "workshop", j.Id, i.Approved ? "موافقة العميل على التقدير" : "رفض العميل للتقدير", $"{j.No} · {j.ApprovedBy} ({j.ApprovalMethod}) · {InventoryMath.N(j.Total)}" + (i.Note is null ? "" : $" · {i.Note}"));
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    [HttpPost("jobs/{id:guid}/start")]
    public async Task<IActionResult> Start(Guid id)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id);
            if (j.Stage == WsStage.InProgress) return Ok(Row(j, await NamesAsync(), SeesCost(a)));
            Move(j, WsStage.InProgress);
            audit.Write(a, "workshop", j.Id, "بدء العمل", j.No);
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    private static void Working(WsJob j) { if (j.Stage is not (WsStage.InProgress or WsStage.QualityCheck)) throw new DomainException("يُسجَّل العمل بعد موافقة العميل وبدء العمل."); }

    [HttpPost("jobs/{id:guid}/time")]
    public async Task<IActionResult> Time(Guid id, WsTimeInput i)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id); Working(j);
            var t = await db.WsTechnicians.FirstOrDefaultAsync(x => x.Id == i.TechnicianId && x.IsActive) ?? throw new NotFoundException("الفني");
            j.Time = [.. j.Time, new WsTime { TechnicianId = t.Id, Technician = t.Name, Hours = i.Hours, Cost = InventoryMath.R2(i.Hours * t.HourlyCost), Date = i.Date ?? PurText.Today, Note = Clean(i.Note) }];
            j.TechnicianId ??= t.Id;
            audit.Write(a, "workshop", j.Id, "ساعات فني", $"{j.No} · {t.Name} · {InventoryMath.N(i.Hours)} ساعة");
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    /// <summary>Parts from the warehouse at the weighted average: stock out + event «stock_issue» (cost of service Dr, inventory Cr). Same ClientId = issued once.</summary>
    [HttpPost("jobs/{id:guid}/parts")]
    public async Task<IActionResult> Parts(Guid id, WsPartsInput i)
    {
        var a = await EditAsync();
        PurAccess.Edit(a, Section.Warehouses);
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id); Working(j);
            var key = $"ws-parts:{j.Id}:{i.ClientId ?? Guid.NewGuid()}";
            // a re-sent issue is recognised on the job itself (the parts carry the clientId), not by its accounting event: zero-cost parts raise none
            if (i.ClientId is { } cid && (j.Parts.Any(p => p.ClientId == cid) || await db.InventoryEvents.AnyAsync(e => e.Key == key))) return Ok(Row(j, await NamesAsync(), SeesCost(a)));
            if (i.Lines.Count == 0) throw new DomainException("أضف قطعة واحدة على الأقل.");
            var w = await inv.WarehouseAsync(i.WarehouseId);
            var veh = await db.WsVehicles.FirstAsync(v => v.Id == j.VehicleId);
            var r = new MoveRef("stock-issue", "wsjob", j.Id, j.No) { Reason = $"مركز الخدمة {j.No} · {veh.Plate}", Km = j.Km };
            var uses = new List<WsPartUse>(); decimal total = 0;
            foreach (var l in i.Lines)
            {
                var c = await inv.LockItemAsync(l.CatalogId);
                if (c.Type is ItemType.Service or ItemType.Fuel) throw new DomainException($"«{c.Name}» ليس قطعة تُصرف لمركز الخدمة.");
                if (c.Components.Count > 0) throw new DomainException($"«{c.Name}» صنف مجمّع: اصرف مكوّناته.");
                var unit = await inv.OutAsync(a, c, w, l.Qty, r, l.PartIds, PartStatus.Installed);
                var cost = InventoryMath.R2(unit * l.Qty);
                uses.Add(new WsPartUse { CatalogId = c.Id, Code = c.Code, Name = c.Name, WarehouseId = w.Id, Qty = l.Qty, UnitCost = unit, Cost = cost, ClientId = i.ClientId });
                total += cost;
            }
            j.Parts = [.. j.Parts, .. uses];
            await inv.EventAsync(key, InvEvents.Issue, "wsjob", j.Id, j.No, PurText.Today,
            [
                new InventoryPostingLine { Role = InvEvents.CostOfService, Debit = total, WsCustomerId = j.CustomerId, CostCenter = "مركز الخدمة", Memo = $"قطع {j.No}" },
                new InventoryPostingLine { Role = InvEvents.Inventory, Credit = total, WarehouseId = w.Id },
            ]);
            audit.Write(a, "workshop", j.Id, "صرف قطع لأمر خدمة", $"{j.No} · {uses.Count} صنف · {InventoryMath.N(total)}");
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    [HttpPost("jobs/{id:guid}/external")]
    public async Task<IActionResult> External(Guid id, WsExternalInput i)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id); Working(j);
            j.External = [.. j.External, new WsExternal { Vendor = i.Vendor.Trim(), Description = i.Description.Trim(), Cost = i.Cost, InvoiceNo = Clean(i.InvoiceNo) }];
            audit.Write(a, "workshop", j.Id, "عمل خارجي لأمر خدمة", $"{j.No} · {i.Vendor} · {InventoryMath.N(i.Cost)}");
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    /// <summary>«فحص الجودة»: the job goes to QC, then passes (ready for delivery) or fails back to work with a note. The checker is not the only technician who worked on it.</summary>
    [HttpPost("jobs/{id:guid}/qc")]
    public async Task<IActionResult> Qc(Guid id, WsQc i)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id);
            if (j.Stage == WsStage.InProgress)
            {
                if (j.Time.Count == 0) throw new DomainException("سجّل ساعات العمل قبل فحص الجودة.");
                Move(j, WsStage.QualityCheck);
            }
            if (j.Stage != WsStage.QualityCheck) throw new DomainException($"الأمر في «{WorkshopRules.Stage(j.Stage)}».");
            if (!i.Passed && Clean(i.Note) is null) throw new DomainException("اكتب سبب عدم اجتياز الفحص.");
            Move(j, i.Passed ? WsStage.Ready : WsStage.InProgress);
            j.QcByUserId = a.UserId; j.QcAt = DateTimeOffset.UtcNow; j.QcNote = Clean(i.Note);
            if (!i.Passed) j.QcFailures++;
            audit.Write(a, "workshop", j.Id, i.Passed ? "اجتاز فحص الجودة" : "لم يجتز فحص الجودة", $"{j.No}" + (i.Note is null ? "" : $" · {i.Note}"));
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    /// <summary>
    /// «التسليم والفاتورة»: a ready job is invoiced at the approved estimate (number WSI-yyMM-####) and the event «workshop_invoice» is written once
    /// (receivable Dr total; service revenue Cr labour + external lines; parts revenue Cr parts lines; output VAT Cr). A declined job leaves
    /// without an invoice. Re-sending returns the delivered job unchanged.
    /// </summary>
    [HttpPost("jobs/{id:guid}/deliver")]
    public async Task<IActionResult> Deliver(Guid id, WsDeliver i)
    {
        var a = await EditAsync();
        var res = await Tx(async () =>
        {
            var j = await LockJobAsync(id);
            if (j.Stage == WsStage.Delivered) return Ok(Row(j, await NamesAsync(), SeesCost(a)));
            var bill = j.Stage == WsStage.Ready;
            if (bill && j.ApprovedTotal != j.Total) throw new DomainException("تغيّر التقدير بعد موافقة العميل: أرسله للموافقة من جديد.");
            Move(j, WsStage.Delivered);
            j.DeliveredAt = DateTimeOffset.UtcNow; j.DeliveredTo = Clean(i.DeliveredTo); j.DeliveryKm = i.Km;
            if (i.Km is { } km)
            {
                var v = await db.WsVehicles.FirstAsync(x => x.Id == j.VehicleId);
                if (j.Km is { } k0 && km < k0) throw new DomainException("عداد التسليم أقل من عداد الاستلام.");
                v.LastKm = km;
            }
            if (bill)
            {
                j.InvoiceNo = await DocNumbers.NextAsync(db, "WSI"); j.InvoiceDate = PurText.Today;
                var parts = j.Lines.Where(l => l.Kind == WsLineKind.Part).Sum(l => l.Amount);
                var service = j.Subtotal - parts;
                var c = await db.WsCustomers.FirstAsync(x => x.Id == j.CustomerId);
                // the receivable is on a customer of the books: the service-center customer is linked to one (created on its first invoice)
                var cust = await WsCustomerLink.EnsureAsync(db, c);
                await inv.EventAsync($"ws-invoice:{j.Id}", InvEvents.WorkshopInvoice, "wsjob", j.Id, j.InvoiceNo, j.InvoiceDate.Value,
                [
                    new InventoryPostingLine { Role = InvEvents.Ar, Debit = j.Total, CustomerId = cust, WsCustomerId = c.Id, Memo = $"فاتورة {j.InvoiceNo} · {c.Name}" },
                    new InventoryPostingLine { Role = InvEvents.ServiceRevenue, Credit = service, CustomerId = cust, WsCustomerId = c.Id, CostCenter = "مركز الخدمة" },
                    new InventoryPostingLine { Role = InvEvents.PartsRevenue, Credit = parts, CustomerId = cust, WsCustomerId = c.Id, CostCenter = "مركز الخدمة" },
                    new InventoryPostingLine { Role = InvEvents.OutputVat, Credit = j.Vat, CustomerId = cust, WsCustomerId = c.Id },
                ]);
            }
            audit.Write(a, "workshop", j.Id, bill ? "تسليم مركبة وفاتورة" : "تسليم مركبة دون عمل", $"{j.No}" + (bill ? $" · {j.InvoiceNo} · {InventoryMath.N(j.Total)}" : "") + (i.Note is null ? "" : $" · {i.Note}"));
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
        // after the job, its invoice number and its entry are saved: the e-document reports a fact of the books (never fails the delivery)
        if (einvoice != null && await db.WsJobs.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) is { InvoiceNo: not null } done) await einvoice.OnInvoicedAsync(done, a.UserId);
        return res;
    }

    [HttpPost("jobs/{id:guid}/cancel")]
    public async Task<IActionResult> Cancel(Guid id, WsCancel i)
    {
        var a = await EditAsync();
        return await Tx(async () =>
        {
            var j = await LockJobAsync(id);
            if (j.Stage == WsStage.Cancelled) return Ok(Row(j, await NamesAsync(), SeesCost(a)));
            if (j.Parts.Count > 0) throw new DomainException("صُرفت قطع لهذا الأمر: لا يُلغى، بل يُسلَّم (تبقى تكلفة القطع على مركز الخدمة).");
            Move(j, WsStage.Cancelled);
            j.CancelReason = i.Reason.Trim();
            audit.Write(a, "workshop", j.Id, "إلغاء أمر خدمة", $"{j.No} · {j.CancelReason}");
            await db.SaveChangesAsync();
            return Ok(Row(j, await NamesAsync(), SeesCost(a)));
        });
    }

    // ── reports ───────────────────────────────────────────────────────────────────────────────────────────────────
    /// <summary>
    /// «تقارير مركز الخدمة» for the period (check-in, KSA days): jobs by stage and by technician; productivity = billed labour hours shared by the
    /// hours each technician worked ÷ hours worked; revenue, cost and margin per delivered job; repeat faults (a vehicle back with the same fault code,
    /// or back within 30 days of a delivery).
    /// </summary>
    [HttpGet("reports")]
    public async Task<IActionResult> Reports([FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var a = await ReadAsync();
        var cost = SeesCost(a);
        var q = db.WsJobs.AsQueryable();
        if (from is { } f) { var x = KsaPeriod.Start(f); q = q.Where(j => j.CheckInAt >= x); }
        if (to is { } e) { var x = KsaPeriod.Start(e.AddDays(1)); q = q.Where(j => j.CheckInAt < x); }
        var jobs = await q.OrderBy(j => j.CheckInAt).ToListAsync();
        var n = await NamesAsync();
        var byStage = Enum.GetValues<WsStage>().Select(s => new { stage = s, label = WorkshopRules.Stage(s), jobs = jobs.Count(j => j.Stage == s), value = jobs.Where(j => j.Stage == s).Sum(j => j.Total) }).Where(x => x.jobs > 0);
        // billed labour hours of a delivered job are shared among its technicians by the hours each one worked
        var billed = new Dictionary<Guid, decimal>();
        foreach (var j in jobs.Where(j => j.InvoiceNo != null))
        {
            var hrs = j.Lines.Where(l => l.Kind == WsLineKind.Labour).Sum(l => l.Qty);
            var worked = j.Time.Sum(t => t.Hours);
            if (worked <= 0) continue;
            foreach (var g in j.Time.GroupBy(t => t.TechnicianId)) billed[g.Key] = billed.GetValueOrDefault(g.Key) + hrs * g.Sum(t => t.Hours) / worked;
        }
        var byTech = n.T.Values.Select(t =>
        {
            var mine = jobs.Where(j => j.TechnicianId == t.Id || j.Time.Any(x => x.TechnicianId == t.Id)).ToList();
            var hours = jobs.SelectMany(j => j.Time).Where(x => x.TechnicianId == t.Id).Sum(x => x.Hours);
            var b = Math.Round(billed.GetValueOrDefault(t.Id), 2);
            return new
            {
                technicianId = t.Id, technician = t.Name, t.Specialty, jobs = mine.Count, open = mine.Count(j => j.Stage is not (WsStage.Delivered or WsStage.Cancelled)),
                delivered = mine.Count(j => j.Stage == WsStage.Delivered), hours, billedHours = b, productivityPct = hours > 0 ? Math.Round(b / hours * 100, 1) : (decimal?)null,
                qcFailures = mine.Sum(j => j.QcFailures), labourCost = cost ? jobs.SelectMany(j => j.Time).Where(x => x.TechnicianId == t.Id).Sum(x => x.Cost) : (decimal?)null,
            };
        }).Where(x => x.jobs > 0 || x.hours > 0).OrderByDescending(x => x.hours).ToList();
        var margin = jobs.Where(j => j.InvoiceNo != null).Select(j =>
        {
            var (rev, c, m, p) = WorkshopRules.Margin(j);
            return new
            {
                j.Id, j.No, j.InvoiceNo, j.InvoiceDate, customer = n.C.GetValueOrDefault(j.CustomerId)?.Name ?? "", plate = n.V.GetValueOrDefault(j.VehicleId)?.Plate ?? "", revenue = rev,
                labourRevenue = j.Lines.Where(l => l.Kind == WsLineKind.Labour).Sum(l => l.Amount), partsRevenue = j.Lines.Where(l => l.Kind == WsLineKind.Part).Sum(l => l.Amount),
                partsCost = cost ? j.Parts.Sum(x => x.Cost) : (decimal?)null, labourCost = cost ? j.Time.Sum(x => x.Cost) : (decimal?)null, externalCost = cost ? j.External.Sum(x => x.Cost) : (decimal?)null,
                cost = cost ? c : (decimal?)null, margin = cost ? m : (decimal?)null, marginPct = cost ? p : null,
            };
        }).ToList();
        // repeat faults: all visits of a vehicle (not only the period's) so a comeback is seen against the earlier visit
        var vids = jobs.Select(j => j.VehicleId).Distinct().ToList();
        var all = await db.WsJobs.Where(j => vids.Contains(j.VehicleId) && j.Stage != WsStage.Cancelled).OrderBy(j => j.CheckInAt).ToListAsync();
        var repeat = all.GroupBy(j => j.VehicleId).Select(g =>
        {
            var visits = g.ToList();
            var codes = visits.SelectMany(j => j.FaultCodeIds.Distinct()).GroupBy(c => c).Where(c => c.Count() > 1).Select(c => new { code = n.M.GetValueOrDefault(c.Key)?.Code, name = n.Of(c.Key), times = c.Count() }).ToList();
            var comebacks = visits.Zip(visits.Skip(1)).Count(p => p.First.DeliveredAt is { } d && (p.Second.CheckInAt - d).TotalDays <= 30);
            var v = n.V.GetValueOrDefault(g.Key);
            return new { vehicleId = g.Key, plate = v?.Plate ?? "", customer = v is null ? "" : n.C.GetValueOrDefault(v.CustomerId)?.Name ?? "", visits = visits.Count, repeatedFaults = codes, comebacks30 = comebacks, lastVisit = visits[^1].CheckInAt };
        }).Where(x => x.repeatedFaults.Count > 0 || x.comebacks30 > 0).OrderByDescending(x => x.visits).ToList();
        var inv = jobs.Where(j => j.InvoiceNo != null).ToList();
        return Ok(new
        {
            from, to, totals = new
            {
                jobs = jobs.Count, open = jobs.Count(j => j.Stage is not (WsStage.Delivered or WsStage.Cancelled)), delivered = jobs.Count(j => j.Stage == WsStage.Delivered),
                declined = jobs.Count(j => j.DeclineReason != null), invoices = inv.Count, revenue = inv.Sum(j => j.Subtotal), vat = inv.Sum(j => j.Vat), billed = inv.Sum(j => j.Total),
                cost = cost ? margin.Sum(m => m.cost ?? 0) : (decimal?)null, margin = cost ? margin.Sum(m => m.margin ?? 0) : (decimal?)null,
                avgTicket = inv.Count > 0 ? Math.Round(inv.Average(j => j.Subtotal), 2) : 0,
            },
            byStage, byTechnician = byTech, jobs = margin, repeatFaults = repeat,
        });
    }
}
