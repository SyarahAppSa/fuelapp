using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record PlanInput([Required, StringLength(100, MinimumLength = 2)] string Name, Guid? VehicleId, Guid? EquipmentId, [Range(typeof(decimal), "1", "1000000")] decimal? EveryKm,
    [Range(typeof(decimal), "1", "100000")] decimal? EveryHours, [Range(1, 3650)] int? EveryDays, [Range(typeof(decimal), "0", "100000")] decimal? AlertKm,
    [Range(typeof(decimal), "0", "10000")] decimal? AlertHours, [Range(0, 365)] int? AlertDays, DateOnly? LastDate, [Range(typeof(decimal), "0", "9999999")] decimal? LastKm,
    [Range(typeof(decimal), "0", "999999")] decimal? LastHours, [MaxLength(30)] List<KitInput>? Parts, [StringLength(1000)] string? Tasks, bool IsActive = true);
public record PlanDoneInput(DateOnly? Date, [Range(typeof(decimal), "0", "9999999")] decimal? Km, [Range(typeof(decimal), "0", "999999")] decimal? Hours, [StringLength(300)] string? Note);
public record ReadingInput(Guid? VehicleId, Guid? EquipmentId, [Range(typeof(decimal), "0", "9999999")] decimal? Km, [Range(typeof(decimal), "0", "999999")] decimal? Hours, [StringLength(300)] string? Note);
public record JobInput(Guid VehicleId, [Required, StringLength(60)] string Type, [Required, StringLength(1000, MinimumLength = 3)] string Complaint, [StringLength(20)] string? Priority,
    Guid? PlanId, [Range(typeof(decimal), "0", "9999999")] decimal? Km, [StringLength(100)] string? Technician, [StringLength(100)] string? Workshop, bool OutOfService = true);
public record JobUpdate([StringLength(1000)] string? Complaint, [StringLength(2000)] string? Diagnosis, [StringLength(100)] string? Technician, [StringLength(20)] string? Priority,
    [StringLength(20)] string? Stage, [Range(typeof(decimal), "0", "9999999")] decimal? Km, [StringLength(100)] string? Workshop);
public record LabourInput([Required, StringLength(100, MinimumLength = 2)] string Technician, [Range(typeof(decimal), "0.1", "200")] decimal Hours, [Range(typeof(decimal), "0", "10000")] decimal Rate, DateOnly? Date, [StringLength(300)] string? Note);
public record ExternalInput([Required, StringLength(150, MinimumLength = 2)] string Vendor, [Required, StringLength(300, MinimumLength = 2)] string Description, [Range(typeof(decimal), "0", "10000000")] decimal Cost, [StringLength(60)] string? InvoiceNo);
public record JobClose([StringLength(500)] string? Note, [Range(typeof(decimal), "0", "9999999")] decimal? Km);

/// <summary>
/// «ورشة الصيانة» (docs/PURCHASING.md): preventive plans by km / hours / days with due alerts, meter readings, job cards on the existing work
/// orders (complaint, diagnosis, technician time, parts issued from the warehouse, external work), the vehicle's maintenance history and cost,
/// and downtime (an open work order keeps the truck out of dispatch through the readiness rules).
/// </summary>
[ApiController, Route("api/maintenance"), Authorize]
public class MaintenanceController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, CustodyService custody) : ControllerBase
{
    public static readonly string[] Stages = ["Open", "Diagnosis", "WaitingParts", "InProgress", "QualityCheck", "Done"];
    public static string StageLabel(string s) => s switch
    {
        "Open" => "مفتوح", "Diagnosis" => "تشخيص", "WaitingParts" => "بانتظار قطع", "InProgress" => "قيد العمل", "QualityCheck" => "فحص الجودة", "Done" => "منجز", "Closed" => "مغلق", _ => s,
    };
    private static string? Clean(string? s) => PurText.Clean(s);

    private async Task<Actor> ReadAsync() { await PurAccess.Module(db, Modules.Maintenance); var a = await actor.GetAsync(); PurAccess.View(a, Section.Maintenance, Section.Costs); return a; }
    private async Task<Actor> EditAsync() { await PurAccess.Module(db, Modules.Maintenance); var a = await actor.GetAsync(); PurAccess.Edit(a, Section.Maintenance); return a; }
    private static bool SeesCost(Actor a) => a.Can(Section.Costs) || a.Can(Section.Maintenance, PermissionLevel.Edit);

    [HttpGet("meta")]
    public async Task<IActionResult> Meta()
    {
        var a = await ReadAsync();
        return Ok(new
        {
            types = CustodyText.WorkOrderTypes, stages = Stages.Select(s => new { value = s, label = StageLabel(s) }), priorities = new[] { "عادي", "عاجل", "طارئ" },
            technicians = await db.Employees.Where(e => e.IsActive).OrderBy(e => e.Name).Select(e => new { e.Id, e.Name, e.Role }).ToListAsync(),
            vehicles = await db.Vehicles.OrderBy(v => v.Plate).Select(v => new { v.Id, v.Plate, v.Make, v.Model, v.Status }).ToListAsync(),
            equipment = await db.EquipmentRegister.Where(e => e.IsActive).OrderBy(e => e.Name).Select(e => new { e.Id, e.Code, e.Name, e.MeterType }).ToListAsync(),
            can = new { edit = a.Can(Section.Maintenance, PermissionLevel.Edit), cost = SeesCost(a), issue = a.Can(Section.Warehouses, PermissionLevel.Edit), export = a.Can(Section.Export, PermissionLevel.Edit) },
        });
    }

    // ── meters ─────────────────────────────────────────────────────────────────────────────────────────────────────
    private async Task<(decimal? Km, decimal? Hours)> MetersAsync(Guid? vehicleId, Guid? equipmentId)
    {
        decimal? km = null, hours = null;
        if (vehicleId is { } v)
        {
            km = await custody.LastKmAsync(v);
            var r = await db.AssetReadings.Where(x => x.VehicleId == v).MaxAsync(x => x.Km);
            if (r > (km ?? 0)) km = r;
            hours = await db.AssetReadings.Where(x => x.VehicleId == v).MaxAsync(x => x.Hours);
        }
        if (equipmentId is { } e)
        {
            hours = await db.AssetReadings.Where(x => x.EquipmentId == e).MaxAsync(x => x.Hours);
            km = await db.AssetReadings.Where(x => x.EquipmentId == e).MaxAsync(x => x.Km);
        }
        return (km, hours);
    }

    [HttpPost("readings")]
    public async Task<IActionResult> AddReading(ReadingInput i)
    {
        var a = await EditAsync();
        if ((i.VehicleId is null) == (i.EquipmentId is null)) throw new DomainException("اختر مركبة أو معدة.");
        if (i.Km is null && i.Hours is null) throw new DomainException("أدخل قراءة العداد بالكيلومتر أو الساعات.");
        await Refs.EnsureAsync<Vehicle>(db, i.VehicleId, "المركبة");
        if (i.EquipmentId is { } eq && !await db.EquipmentRegister.AnyAsync(x => x.Id == eq)) throw new NotFoundException("المعدة");
        var (km, hours) = await MetersAsync(i.VehicleId, i.EquipmentId);
        if (i.Km is { } k && km is { } lk && k < lk) throw new DomainException($"القراءة {InventoryMath.N(k)} كم أقل من آخر قراءة {InventoryMath.N(lk)} كم.");
        if (i.Hours is { } h && hours is { } lh && h < lh) throw new DomainException($"القراءة {InventoryMath.N(h)} ساعة أقل من آخر قراءة {InventoryMath.N(lh)} ساعة.");
        var r = new AssetReading { VehicleId = i.VehicleId, EquipmentId = i.EquipmentId, Km = i.Km, Hours = i.Hours, At = DateTimeOffset.UtcNow, ByUserId = a.UserId, Note = Clean(i.Note) };
        db.AssetReadings.Add(r);
        audit.Write(a, "reading", r.Id, "قراءة عداد", $"{(i.Km is { } x ? $"{InventoryMath.N(x)} كم" : "")} {(i.Hours is { } y ? $"{InventoryMath.N(y)} ساعة" : "")}".Trim());
        await db.SaveChangesAsync();
        return Ok(new { r.Id });
    }

    // ── preventive plans ───────────────────────────────────────────────────────────────────────────────────────────
    private async Task<object> PlanView(MaintenancePlan p, PurLookups L, Dictionary<Guid, string> equipment) => (await PlanState(p, L, equipment)).View;

    private async Task<(object View, MaintenanceRules.Due Due)> PlanState(MaintenancePlan p, PurLookups L, Dictionary<Guid, string> equipment)
    {
        var (km, hours) = await MetersAsync(p.VehicleId, p.EquipmentId);
        var s = MaintenanceRules.Evaluate(p, km, hours, PurText.Today);
        var openWo = p.VehicleId is not null ? await db.WorkOrders.Where(w => w.PlanId == p.Id && !w.Closed).Select(w => new { w.Id, w.No }).FirstOrDefaultAsync() : null;
        return (new
        {
            p.Id, p.Name, p.VehicleId, plate = L.Plate(p.VehicleId), p.EquipmentId, equipment = p.EquipmentId is { } e ? equipment.GetValueOrDefault(e) : null, p.EveryKm, p.EveryHours, p.EveryDays,
            p.AlertKm, p.AlertHours, p.AlertDays, p.LastDate, p.LastKm, p.LastHours, p.Tasks, p.IsActive,
            parts = p.Parts.Select(x => new { x.CatalogId, x.Qty, code = L.Code(x.CatalogId), name = L.Item(x.CatalogId) }),
            currentKm = km, currentHours = hours, due = s.Status.ToString(), dueLabel = s.Label, s.NextKm, s.NextHours, s.NextDate, s.KmLeft, s.HoursLeft, s.DaysLeft, openWorkOrder = openWo,
        }, s.Status);
    }

    [HttpGet("plans")]
    public async Task<IActionResult> Plans([FromQuery] Guid? vehicleId, [FromQuery] bool? due)
    {
        await ReadAsync();
        var L = await PurLookups.LoadAsync(db);
        var eq = await db.EquipmentRegister.ToDictionaryAsync(x => x.Id, x => x.Name);
        var q = db.MaintenancePlans.AsQueryable();
        if (vehicleId is { } v) q = q.Where(p => p.VehicleId == v);
        var rows = new List<object>();
        foreach (var p in await q.OrderBy(p => p.Name).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync())
        {
            var (view, st) = await PlanState(p, L, eq);
            if (due == true && (!p.IsActive || st == MaintenanceRules.Due.Ok)) continue;
            rows.Add(view);
        }
        return Ok(rows);
    }

    private async Task ApplyPlanAsync(MaintenancePlan p, PlanInput i)
    {
        if ((i.VehicleId is null) == (i.EquipmentId is null)) throw new DomainException("الخطة لمركبة أو لمعدة.");
        if (i.EveryKm is null && i.EveryHours is null && i.EveryDays is null) throw new DomainException("حدّد التكرار بالكيلومتر أو الساعات أو الأيام.");
        await Refs.EnsureAsync<Vehicle>(db, i.VehicleId, "المركبة");
        if (i.EquipmentId is { } eq && !await db.EquipmentRegister.AnyAsync(x => x.Id == eq)) throw new NotFoundException("المعدة");
        var parts = (i.Parts ?? []).GroupBy(x => x.CatalogId).Select(g => new KitComponent { CatalogId = g.Key, Qty = g.Sum(x => x.Qty) }).ToList();
        var partIds = parts.Select(x => x.CatalogId).ToList();
        if (parts.Count > 0 && await db.PartCatalog.CountAsync(c => partIds.Contains(c.Id)) != parts.Count) throw new NotFoundException("الصنف");
        (p.Name, p.VehicleId, p.EquipmentId, p.EveryKm, p.EveryHours, p.EveryDays, p.AlertKm, p.AlertHours, p.AlertDays, p.LastDate, p.LastKm, p.LastHours, p.Tasks, p.IsActive, p.Parts) =
            (i.Name.Trim(), i.VehicleId, i.EquipmentId, i.EveryKm, i.EveryHours, i.EveryDays, i.AlertKm, i.AlertHours, i.AlertDays, i.LastDate, i.LastKm, i.LastHours, Clean(i.Tasks), i.IsActive, parts);
    }

    [HttpPost("plans")]
    public async Task<IActionResult> AddPlan(PlanInput i)
    {
        var a = await EditAsync();
        var p = new MaintenancePlan();
        await ApplyPlanAsync(p, i);
        db.MaintenancePlans.Add(p);
        audit.Write(a, "maintenance-plan", p.Id, "خطة صيانة وقائية", p.Name);
        await db.SaveChangesAsync();
        return Ok(new { p.Id });
    }

    [HttpPut("plans/{id:guid}")]
    public async Task<IActionResult> EditPlan(Guid id, PlanInput i)
    {
        var a = await EditAsync();
        var p = await db.MaintenancePlans.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("خطة الصيانة");
        await ApplyPlanAsync(p, i);
        audit.Write(a, "maintenance-plan", p.Id, "تعديل خطة صيانة", p.Name);
        await db.SaveChangesAsync();
        return Ok(new { p.Id });
    }

    /// <summary>Records a plan as done outside a work order (the next due point starts from here).</summary>
    [HttpPost("plans/{id:guid}/done")]
    public async Task<IActionResult> PlanDone(Guid id, PlanDoneInput i)
    {
        var a = await EditAsync();
        var p = await db.MaintenancePlans.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("خطة الصيانة");
        var (km, hours) = await MetersAsync(p.VehicleId, p.EquipmentId);
        (p.LastDate, p.LastKm, p.LastHours) = (i.Date ?? PurText.Today, i.Km ?? km ?? p.LastKm, i.Hours ?? hours ?? p.LastHours);
        audit.Write(a, "maintenance-plan", p.Id, "تنفيذ صيانة وقائية", $"{p.Name} · {p.LastDate:yyyy-MM-dd}" + (Clean(i.Note) is { } n ? $" · {n}" : ""));
        await db.SaveChangesAsync();
        return Ok(new { p.Id, p.LastDate, p.LastKm, p.LastHours });
    }

    // ── job cards (work orders) ────────────────────────────────────────────────────────────────────────────────────
    private static decimal LabourOf(WorkOrder w) => w.Labour.Sum(l => InventoryMath.R2(l.Hours * l.Rate));
    private static decimal ExternalOf(WorkOrder w) => w.External.Sum(x => x.Cost);

    private object JobRow(WorkOrder w, PurLookups L, decimal parts, bool cost, Dictionary<Guid, string> plans) => new
    {
        w.Id, w.No, w.VehicleId, plate = L.Plate(w.VehicleId), w.Type, w.Description, w.Complaint, w.Diagnosis, w.Technician, w.Priority, stage = w.Closed ? "Closed" : w.Stage,
        stageLabel = StageLabel(w.Closed ? "Closed" : w.Stage), w.PlanId, plan = w.PlanId is { } p ? plans.GetValueOrDefault(p) : null, w.Km, w.Workshop, w.OutOfService, w.Closed, w.OpenedAt, openedBy = L.User(w.OpenedBy),
        w.ClosedAt, w.CloseNote, hours = w.Labour.Sum(l => l.Hours), downtimeHours = w.OutOfService ? Math.Round((decimal)((w.ClosedAt ?? DateTimeOffset.UtcNow) - w.OpenedAt).TotalHours, 1) : 0,
        partsCost = cost ? parts : (decimal?)null, labourCost = cost ? LabourOf(w) : (decimal?)null, externalCost = cost ? ExternalOf(w) : (decimal?)null,
        total = cost ? parts + (w.Labour.Count + w.External.Count > 0 ? LabourOf(w) + ExternalOf(w) : w.LaborCost ?? 0) : (decimal?)null,
    };

    private async Task<Dictionary<Guid, decimal>> PartsCostAsync(IReadOnlyCollection<Guid> ids) =>
        await db.PartMovements.Where(m => m.WorkOrderId != null && ids.Contains(m.WorkOrderId.Value) && m.Cost != null && CustodyController.CostTypes.Contains(m.Type))
            .GroupBy(m => m.WorkOrderId!.Value).Select(g => new { g.Key, s = g.Sum(m => m.Cost!.Value) }).ToDictionaryAsync(x => x.Key, x => x.s);

    [HttpGet("work-orders")]
    public async Task<IActionResult> Jobs([FromQuery] Guid? vehicleId, [FromQuery] bool? open, [FromQuery, StringLength(20)] string? stage, [FromQuery, StringLength(100)] string? technician)
    {
        var a = await ReadAsync();
        var L = await PurLookups.LoadAsync(db);
        var q = db.WorkOrders.AsQueryable();
        if (vehicleId is { } v) q = q.Where(x => x.VehicleId == v);
        if (open is { } o) q = q.Where(x => x.Closed != o);
        if (Clean(stage) is { } s) q = s == "Closed" ? q.Where(x => x.Closed) : q.Where(x => !x.Closed && x.Stage == s);
        if (Clean(technician) is { } t) q = q.Where(x => x.Technician == t);
        var list = await q.OrderByDescending(x => x.OpenedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        var parts = await PartsCostAsync(list.Select(x => x.Id).ToList());
        var plans = await db.MaintenancePlans.ToDictionaryAsync(p => p.Id, p => p.Name);
        return Ok(list.Select(w => JobRow(w, L, parts.GetValueOrDefault(w.Id), SeesCost(a), plans)));
    }

    [HttpGet("work-orders/{id:guid}")]
    public async Task<IActionResult> Job(Guid id)
    {
        var a = await ReadAsync();
        var w = await db.WorkOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الصيانة");
        var L = await PurLookups.LoadAsync(db);
        var cost = SeesCost(a);
        var moves = await db.PartMovements.Where(m => m.WorkOrderId == id).OrderBy(m => m.At).ToListAsync();
        var parts = moves.Where(m => CustodyController.CostTypes.Contains(m.Type)).Sum(m => m.Cost ?? 0);
        var issues = await db.StockIssues.Where(x => x.WorkOrderId == id).OrderBy(x => x.At).Select(x => new { x.Id, x.No, x.At, x.Value, x.WarehouseId }).ToListAsync();
        var plans = await db.MaintenancePlans.ToDictionaryAsync(p => p.Id, p => p.Name);
        var requests = await db.PurchaseRequests.Where(r => r.WorkOrderId == id).Select(r => new { r.Id, r.No, r.Status }).ToListAsync();
        return Ok(new
        {
            job = JobRow(w, L, parts, cost, plans), labour = w.Labour.Select(l => new { l.Technician, l.Hours, l.Date, l.Note, rate = cost ? l.Rate : (decimal?)null, amount = cost ? InventoryMath.R2(l.Hours * l.Rate) : (decimal?)null }),
            external = w.External.Select(x => new { x.Vendor, x.Description, x.InvoiceNo, cost = cost ? x.Cost : (decimal?)null }),
            parts = moves.Select(m => new { m.Id, m.At, m.Type, label = CustodyText.Move(m.Type), name = L.Item(m.CatalogId), code = L.Code(m.CatalogId), m.Qty, doc = m.SourceNo ?? m.DocRef, m.SourceType, m.SourceId, cost = cost ? m.Cost : null }),
            issues = issues.Select(x => new { x.Id, x.No, x.At, warehouse = L.Wh(x.WarehouseId), value = cost ? x.Value : (decimal?)null }), requests = requests.Select(r => new { r.Id, r.No, r.Status, statusLabel = PurchasingText.Pr(r.Status) }),
            canEdit = a.Can(Section.Maintenance, PermissionLevel.Edit) && !w.Closed, canIssue = a.Can(Section.Warehouses, PermissionLevel.Edit) && !w.Closed,
        });
    }

    /// <summary>Opens a job card (a work order). A truck taken out of service stays out of dispatch until the card is closed (readiness rules).</summary>
    [HttpPost("work-orders")]
    public async Task<IActionResult> OpenJob(JobInput i)
    {
        var a = await EditAsync();
        var v = await custody.VehicleAsync(i.VehicleId);
        if (i.PlanId is { } pid && !await db.MaintenancePlans.AnyAsync(p => p.Id == pid && p.VehicleId == v.Id)) throw new DomainException("خطة الصيانة ليست لهذه المركبة.");
        var last = await custody.LastKmAsync(v.Id);
        if (i.Km is { } k && last is { } lk && k < lk) throw new DomainException($"عداد الدخول {InventoryMath.N(k)} أقل من آخر قراءة للمركبة {InventoryMath.N(lk)} كم.");
        await using var tx = await db.Database.BeginTransactionAsync();
        var w = new WorkOrder
        {
            No = await custody.NextNoAsync("WO", "WO-", 5), VehicleId = v.Id, Type = i.Type.Trim(), Description = i.Complaint.Trim(), Complaint = i.Complaint.Trim(), Priority = Clean(i.Priority) ?? "عادي",
            PlanId = i.PlanId, Km = i.Km, Technician = Clean(i.Technician), Workshop = Clean(i.Workshop), OutOfService = i.OutOfService, Stage = "Open",
            OpenedAt = DateTimeOffset.UtcNow, OpenedBy = a.UserId, DriverId = await custody.CurrentDriverAsync(v.Id),
        };
        db.WorkOrders.Add(w);
        audit.Write(a, "workorder", w.Id, "فتح أمر صيانة (بطاقة عمل)", $"{w.No} · {v.Plate} · {w.Type}" + (w.OutOfService ? " · خارج الخدمة" : ""));
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return Ok(new { w.Id, w.No });
    }

    private async Task<WorkOrder> OpenOrderAsync(Guid id)
    {
        var w = await db.WorkOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر الصيانة");
        if (w.Closed) throw new DomainException($"أمر الصيانة {w.No} مغلق.");
        return w;
    }

    [HttpPut("work-orders/{id:guid}")]
    public async Task<IActionResult> UpdateJob(Guid id, JobUpdate i)
    {
        var a = await EditAsync();
        var w = await OpenOrderAsync(id);
        var stage = Clean(i.Stage) ?? w.Stage;
        if (!Stages.Contains(stage)) throw new DomainException("مرحلة غير معروفة.");
        var before = $"{StageLabel(w.Stage)} · {w.Technician} · {w.Diagnosis}";
        if (Clean(i.Complaint) is { } c) (w.Complaint, w.Description) = (c, c);
        (w.Diagnosis, w.Technician, w.Priority, w.Stage, w.Km, w.Workshop) = (Clean(i.Diagnosis) ?? w.Diagnosis, Clean(i.Technician) ?? w.Technician, Clean(i.Priority) ?? w.Priority, stage, i.Km ?? w.Km, Clean(i.Workshop) ?? w.Workshop);
        audit.Write(a, "workorder", w.Id, "تحديث بطاقة العمل", w.No, before, $"{StageLabel(w.Stage)} · {w.Technician} · {w.Diagnosis}");
        await db.SaveChangesAsync();
        return Ok(new { w.Id, w.Stage });
    }

    [HttpPost("work-orders/{id:guid}/labour")]
    public async Task<IActionResult> AddLabour(Guid id, LabourInput i)
    {
        var a = await EditAsync();
        var w = await OpenOrderAsync(id);
        w.Labour = [.. w.Labour, new WoLabour { Technician = i.Technician.Trim(), Hours = i.Hours, Rate = i.Rate, Date = i.Date ?? PurText.Today, Note = Clean(i.Note) }];
        w.Hours = w.Labour.Sum(l => l.Hours);
        w.LaborCost = LabourOf(w) + ExternalOf(w);
        if (w.Stage is "Open" or "Diagnosis") w.Stage = "InProgress";
        audit.Write(a, "workorder", w.Id, "تسجيل ساعات فني", $"{w.No} · {i.Technician.Trim()} · {InventoryMath.N(i.Hours)} ساعة");
        await db.SaveChangesAsync();
        return Ok(new { w.Id, w.Hours });
    }

    [HttpPost("work-orders/{id:guid}/external")]
    public async Task<IActionResult> AddExternal(Guid id, ExternalInput i)
    {
        var a = await EditAsync();
        var w = await OpenOrderAsync(id);
        w.External = [.. w.External, new WoExternal { Vendor = i.Vendor.Trim(), Description = i.Description.Trim(), Cost = i.Cost, InvoiceNo = Clean(i.InvoiceNo) }];
        w.LaborCost = LabourOf(w) + ExternalOf(w);
        audit.Write(a, "workorder", w.Id, "عمل خارجي", $"{w.No} · {i.Vendor.Trim()} · {InventoryMath.N(i.Cost)}");
        await db.SaveChangesAsync();
        return Ok(new { w.Id });
    }

    /// <summary>Closes the job card: labour + external work become the order's labour cost (the truck cost reports read it), a linked plan restarts from here.</summary>
    [HttpPost("work-orders/{id:guid}/close")]
    public async Task<IActionResult> CloseJob(Guid id, JobClose i)
    {
        var a = await EditAsync();
        var w = await OpenOrderAsync(id);
        if (await db.CustodyTransfers.AnyAsync(t => t.WorkOrderId == id && t.Status == "Pending")) throw new DomainException("على هذا الأمر تسليمات معلّقة بانتظار قبول المستلم.");
        if (Clean(w.Diagnosis) is null) throw new DomainException("اكتب التشخيص والعمل المنفذ قبل الإغلاق.");
        if (i.Km is { } k) w.Km = k;
        if (w.Labour.Count + w.External.Count > 0) w.LaborCost = LabourOf(w) + ExternalOf(w);
        (w.Closed, w.ClosedAt, w.ClosedBy, w.CloseNote, w.Stage) = (true, DateTimeOffset.UtcNow, a.UserId, Clean(i.Note), "Done");
        if (w.PlanId is { } pid && await db.MaintenancePlans.FirstOrDefaultAsync(p => p.Id == pid) is { } plan)
        {
            var (km, hours) = await MetersAsync(plan.VehicleId, plan.EquipmentId);
            (plan.LastDate, plan.LastKm, plan.LastHours) = (PurText.Today, w.Km ?? km ?? plan.LastKm, hours ?? plan.LastHours);
        }
        audit.Write(a, "workorder", w.Id, "إغلاق أمر صيانة", $"{w.No} · أجور وأعمال خارجية {InventoryMath.N(w.LaborCost ?? 0)}");
        await db.SaveChangesAsync();
        await WorkNotify.AfterWorkOrderClosedAsync(db, a, w);
        return Ok(new { w.Id, w.Closed });
    }

    // ── history and reports ────────────────────────────────────────────────────────────────────────────────────────
    [HttpGet("vehicles/{id:guid}/history")]
    public async Task<IActionResult> History(Guid id)
    {
        var a = await ReadAsync();
        var v = await custody.VehicleAsync(id);
        var L = await PurLookups.LoadAsync(db);
        var wos = await db.WorkOrders.Where(w => w.VehicleId == id).OrderByDescending(w => w.OpenedAt).ToListAsync();
        var parts = await PartsCostAsync(wos.Select(w => w.Id).ToList());
        var noWo = await db.PartMovements.Where(m => m.VehicleId == id && m.WorkOrderId == null && m.Cost != null && CustodyController.CostTypes.Contains(m.Type)).SumAsync(m => (decimal?)m.Cost) ?? 0;
        var plans = await db.MaintenancePlans.Where(p => p.VehicleId == id).ToListAsync();
        var eq = new Dictionary<Guid, string>();
        var planRows = new List<object>(); foreach (var p in plans) planRows.Add(await PlanView(p, L, eq));
        var names = plans.ToDictionary(p => p.Id, p => p.Name);
        var cost = SeesCost(a);
        var rows = wos.Select(w => JobRow(w, L, parts.GetValueOrDefault(w.Id), cost, names)).ToList();
        var (km, hours) = await MetersAsync(id, null);
        return Ok(new
        {
            vehicle = new { v.Id, v.Plate, v.Make, v.Model, v.Year, v.Status, km, hours }, jobs = rows, plans = planRows,
            totals = cost ? new
            {
                jobs = wos.Count, parts = parts.Values.Sum() + noWo, partsOutsideOrders = noWo, labour = wos.Sum(w => w.Labour.Count + w.External.Count > 0 ? LabourOf(w) : w.LaborCost ?? 0),
                external = wos.Sum(ExternalOf), downtimeHours = wos.Where(w => w.OutOfService).Sum(w => Math.Round((decimal)((w.ClosedAt ?? DateTimeOffset.UtcNow) - w.OpenedAt).TotalHours, 1)),
            } : null,
        });
    }

    /// <summary>«تكلفة الصيانة»: per vehicle in a period — orders, parts, labour, external work, downtime hours, cost per km where the km is known.</summary>
    [HttpGet("reports/costs")]
    public async Task<IActionResult> Costs([FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var a = await ReadAsync();
        if (!SeesCost(a)) throw new ForbiddenException();
        var (f, t) = KsaPeriod.Bounds(from, to);
        var q = db.WorkOrders.AsQueryable();
        if (f is { } ff) q = q.Where(w => w.OpenedAt >= ff);
        if (t is { } tt) q = q.Where(w => w.OpenedAt < tt);
        var wos = await q.ToListAsync();
        var parts = await PartsCostAsync(wos.Select(w => w.Id).ToList());
        var L = await PurLookups.LoadAsync(db);
        var rows = wos.GroupBy(w => w.VehicleId).Select(g => new
        {
            vehicleId = g.Key, plate = L.Plate(g.Key), jobs = g.Count(), open = g.Count(w => !w.Closed), preventive = g.Count(w => w.PlanId != null),
            parts = g.Sum(w => parts.GetValueOrDefault(w.Id)), labour = g.Sum(w => w.Labour.Count + w.External.Count > 0 ? LabourOf(w) : w.LaborCost ?? 0), external = g.Sum(ExternalOf),
            hours = g.Sum(w => w.Labour.Sum(l => l.Hours)), downtimeHours = g.Where(w => w.OutOfService).Sum(w => Math.Round((decimal)((w.ClosedAt ?? DateTimeOffset.UtcNow) - w.OpenedAt).TotalHours, 1)),
        }).Select(r => new { r.vehicleId, r.plate, r.jobs, r.open, r.preventive, r.parts, r.labour, r.external, total = r.parts + r.labour + r.external, r.hours, r.downtimeHours })
          .OrderByDescending(r => r.total).ToList();
        return Ok(new { from, to, rows, total = rows.Sum(r => r.total) });
    }
}
