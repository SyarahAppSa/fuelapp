using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record CrmProfileInput(Guid? CategoryId, Guid? GradeId, Guid? SectorId, Guid? GroupId, Guid? RegionId, Guid? SourceId, Guid? OwnerUserId,
    [Range(typeof(decimal), "0", "1000000000")] decimal? CreditLimit, [StringLength(150)] string? Website, [StringLength(1000)] string? Note);
public record CrmContactInput(Guid? CustomerId, Guid? LeadId, [Required, StringLength(120, MinimumLength = 2)] string Name, [StringLength(80)] string? Title,
    [StringLength(30)] string? Phone, [StringLength(120)] string? Email, bool IsPrimary, [StringLength(500)] string? Note, bool IsActive = true);
public record CrmLeadInput([Required, StringLength(150, MinimumLength = 2)] string Company, [StringLength(120)] string? ContactName, [StringLength(30)] string? Phone,
    [StringLength(120)] string? Email, [StringLength(80)] string? City, Guid? SourceId, Guid? SectorId, Guid? RegionId, Guid? CampaignId, Guid? OwnerUserId,
    [RegularExpression("^(fuel|transport|customs|shipping|storage|other)$")] string? Service, [Range(typeof(decimal), "0", "1000000000")] decimal? EstValue, [StringLength(1000)] string? Note);
public record CrmQualifyInput([StringLength(500)] string? Note);
public record CrmDisqualifyInput(Guid? LostReasonId, [Required, StringLength(500, MinimumLength = 3)] string Note);
public record CrmConvertInput(Guid? CustomerId, [StringLength(150)] string? NewCustomerSite, [Required, StringLength(150, MinimumLength = 3)] string OpportunityTitle,
    [Range(typeof(decimal), "0", "1000000000")] decimal Value, DateOnly? ExpectedClose);
public record CrmOppInput([Required, StringLength(150, MinimumLength = 3)] string Title, Guid? CustomerId, Guid? LeadId,
    [RegularExpression("^(fuel|transport|customs|shipping|storage|other)$")] string? Service, [Range(typeof(decimal), "0", "1000000000")] decimal Value,
    [Range(0, 100)] int? Probability, DateOnly? ExpectedClose, Guid? OwnerUserId, Guid? CampaignId, Guid? QuoteId, Guid? ContractId, Guid? OrderId, [StringLength(1000)] string? Note);
public record CrmStageInput(OppStage Stage, [Range(0, 100)] int? Probability, Guid? LostReasonId, [StringLength(500)] string? Note);
public record CrmActivityInput(ActivityType Type, [Required, StringLength(200, MinimumLength = 2)] string Subject, [StringLength(1000)] string? Note, DateTimeOffset? DueAt,
    DateTimeOffset? ReminderAt, Guid? OwnerUserId, Guid? CustomerId, Guid? LeadId, Guid? OpportunityId, Guid? TicketId, Guid? QuoteId, Guid? OrderId, Guid? ContractId);
public record CrmDoneInput([StringLength(500)] string? Outcome);
public record CrmTicketInput(Guid CustomerId, [Required, StringLength(200, MinimumLength = 3)] string Subject, [StringLength(2000)] string? Description, Guid? CategoryId,
    TicketPriority Priority, [StringLength(40)] string? Channel, Guid? AssignedUserId, Guid? TripId, Guid? OrderId);
public record CrmTicketStatusInput(TicketStatus Status, [StringLength(1000)] string? Resolution);
public record CrmCampaignInput([Required, StringLength(150, MinimumLength = 2)] string Name, [StringLength(60)] string? Channel, DateOnly Start, DateOnly? End,
    [Range(typeof(decimal), "0", "1000000000")] decimal? Budget, CampaignStatus Status, [StringLength(1000)] string? Note);
public record CrmSettingsInput(Dictionary<TicketPriority, int>? SlaHours, Dictionary<OppStage, int>? Probabilities);

/// <summary>
/// «علاقات العملاء» (docs/TRADE.md): CRM profile of existing customers (category, grade, sector, group, region, source, owner) and their contacts;
/// leads → qualification → conversion; opportunities in the pipeline (stage, value, probability, weighted value) linked to quotes, contracts and
/// orders; activities with reminders; complaints with an SLA; campaigns; the customer 360 page; reports. Crm: View reads, Edit records; closing
/// a complaint needs Crm: Edit and «الاعتماد: تعديل».
/// </summary>
[ApiController, Route("api/crm"), Module(Modules.Crm)]
public class CrmController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    private async Task<Actor> Need(PermissionLevel l) { var a = await actor.GetAsync(); a.Require(Section.Crm, l); return a; }
    private static string? C(string? s, int max = 500) => TradeNames.Clean(s, max);

    // ── settings (SLA hours, stage probabilities) ───────────────────────────────────────────────────────────────

    private async Task<(Dictionary<TicketPriority, int> Sla, Dictionary<OppStage, int> Prob)> SettingsAsync()
    {
        var rows = await db.Settings.Where(s => s.Key.StartsWith("crm.")).ToDictionaryAsync(s => s.Key, s => s.Value);
        var sla = CrmRules.DefaultSla.ToDictionary(k => k.Key, k => rows.TryGetValue($"crm.sla.{k.Key}", out var v) && int.TryParse(v, out var h) ? h : k.Value);
        var prob = CrmRules.DefaultProbability.ToDictionary(k => k.Key, k => rows.TryGetValue($"crm.prob.{k.Key}", out var v) && int.TryParse(v, out var p) ? p : k.Value);
        return (sla, prob);
    }

    [HttpGet("settings")]
    public async Task<IActionResult> Settings()
    {
        var a = await Need(PermissionLevel.View);
        var (sla, prob) = await SettingsAsync();
        return Ok(new
        {
            sla = sla.Select(k => new { priority = k.Key, label = CrmRules.PriorityLabel(k.Key), hours = k.Value }),
            stages = prob.Select(k => new { stage = k.Key, label = CrmRules.StageLabel(k.Key), probability = k.Value }),
            canEdit = a.Can(Section.Crm, PermissionLevel.Edit),
        });
    }

    [HttpPut("settings")]
    public async Task<IActionResult> SaveSettings(CrmSettingsInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var changes = new List<string>();
        async Task Set(string key, int value, string label)
        {
            var row = await db.Settings.FirstOrDefaultAsync(s => s.Key == key);
            if (row?.Value == value.ToString()) return;
            if (row is null) db.Settings.Add(new Setting { Key = key, Value = value.ToString() }); else row.Value = value.ToString();
            changes.Add($"{label}: {value}");
        }
        foreach (var (p, h) in i.SlaHours ?? [])
        {
            if (h is < 1 or > 2000) throw new DomainException("ساعات مستوى الخدمة بين 1 و2000.");
            await Set($"crm.sla.{p}", h, $"مستوى الخدمة {CrmRules.PriorityLabel(p)} (ساعة)");
        }
        foreach (var (s, p) in i.Probabilities ?? [])
        {
            if (CrmRules.IsClosed(s)) continue;
            if (p is < 0 or > 100) throw new DomainException("الاحتمال بين 0 و100.");
            await Set($"crm.prob.{s}", p, $"احتمال {CrmRules.StageLabel(s)} %");
        }
        if (changes.Count > 0) { audit.Write(a, "crm", Guid.Empty, "إعدادات علاقات العملاء", string.Join(" · ", changes)); await db.SaveChangesAsync(); }
        return await Settings();
    }

    // ── customers (profile, 360) ─────────────────────────────────────────────────────────────────────────────────

    /// <summary>Customers with their CRM profile, owner, open opportunities and open complaints; filters by profile fields.</summary>
    [HttpGet("customers")]
    public async Task<IActionResult> Customers([FromQuery] string? q, [FromQuery] Guid? categoryId, [FromQuery] Guid? gradeId, [FromQuery] Guid? sectorId, [FromQuery] Guid? regionId, [FromQuery] Guid? ownerId)
    {
        await Need(PermissionLevel.View);
        var custs = await db.Customers.OrderBy(c => c.Name).Take(ExportMode.Cap(HttpContext, 3000)).ToListAsync();
        if (!string.IsNullOrWhiteSpace(q)) { var t = q.Trim(); custs = custs.Where(c => c.Name.Contains(t) || c.Site.Contains(t) || (c.Code ?? "").Contains(t, StringComparison.OrdinalIgnoreCase)).ToList(); }
        var profiles = await db.Set<CrmProfile>().ToDictionaryAsync(p => p.CustomerId);
        CrmProfile? P(Guid id) => profiles.GetValueOrDefault(id);
        custs = custs.Where(c => (categoryId == null || P(c.Id)?.CategoryId == categoryId) && (gradeId == null || P(c.Id)?.GradeId == gradeId) && (sectorId == null || P(c.Id)?.SectorId == sectorId)
            && (regionId == null || P(c.Id)?.RegionId == regionId) && (ownerId == null || P(c.Id)?.OwnerUserId == ownerId)).ToList();
        var opps = await db.Set<CrmOpportunity>().Where(o => o.CustomerId != null && o.Stage != OppStage.Won && o.Stage != OppStage.Lost).GroupBy(o => o.CustomerId!.Value)
            .Select(g => new { g.Key, n = g.Count(), v = g.Sum(x => x.Value) }).ToDictionaryAsync(x => x.Key);
        var tickets = await db.Set<CrmTicket>().Where(t => t.Status != TicketStatus.Closed && t.Status != TicketStatus.Resolved).GroupBy(t => t.CustomerId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n);
        var last = await db.Set<CrmActivity>().Where(x => x.CustomerId != null && x.Done).GroupBy(x => x.CustomerId!.Value).Select(g => new { g.Key, at = g.Max(x => x.DoneAt) }).ToDictionaryAsync(x => x.Key, x => x.at);
        var lk = await TradeNames.LookupsAsync(db, profiles.Values.SelectMany(p => new[] { p.CategoryId, p.GradeId, p.SectorId, p.GroupId, p.RegionId, p.SourceId }));
        var users = await TradeNames.UsersAsync(db, profiles.Values.Select(p => p.OwnerUserId));
        return Ok(custs.Select(c =>
        {
            var p = P(c.Id);
            return new
            {
                c.Id, c.Code, c.Name, c.Site, c.Project, c.RecipientPhone, hasProfile = p != null,
                category = TradeNames.Of(lk, p?.CategoryId), grade = TradeNames.Of(lk, p?.GradeId), sector = TradeNames.Of(lk, p?.SectorId), group = TradeNames.Of(lk, p?.GroupId),
                region = TradeNames.Of(lk, p?.RegionId), source = TradeNames.Of(lk, p?.SourceId), owner = TradeNames.Of(users, p?.OwnerUserId), p?.CreditLimit,
                openOpps = opps.GetValueOrDefault(c.Id)?.n ?? 0, pipeline = opps.GetValueOrDefault(c.Id)?.v ?? 0, openTickets = tickets.GetValueOrDefault(c.Id), lastActivity = last.GetValueOrDefault(c.Id),
            };
        }));
    }

    /// <summary>
    /// «ملف العميل الشامل»: profile and contacts, activities, opportunities, complaints, and — each only with the right to see it — quotes and contracts
    /// (Sales), orders and trips (Ops), fuel invoices (Costs), clearance / shipping / storage records and their invoices (the module's section).
    /// </summary>
    [HttpGet("customers/{id:guid}")]
    public async Task<IActionResult> Customer360(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var c = await db.Customers.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العميل");
        var p = await db.Set<CrmProfile>().FirstOrDefaultAsync(x => x.CustomerId == id);
        var contacts = await db.Set<CrmContact>().Where(x => x.CustomerId == id).OrderByDescending(x => x.IsPrimary).ThenBy(x => x.Name).ToListAsync();
        var acts = await db.Set<CrmActivity>().Where(x => x.CustomerId == id).OrderByDescending(x => x.DueAt ?? x.CreatedAt).Take(100).ToListAsync();
        var opps = await db.Set<CrmOpportunity>().Where(x => x.CustomerId == id).OrderByDescending(x => x.CreatedAt).ToListAsync();
        var tickets = await db.Set<CrmTicket>().Where(x => x.CustomerId == id).OrderByDescending(x => x.OpenedAt).ToListAsync();
        var lk = await TradeNames.LookupsAsync(db, new[] { p?.CategoryId, p?.GradeId, p?.SectorId, p?.GroupId, p?.RegionId, p?.SourceId });
        var users = await TradeNames.UsersAsync(db, acts.Select(x => (Guid?)x.OwnerUserId).Concat(opps.Select(o => o.OwnerUserId)).Append(p?.OwnerUserId));
        var now = DateTimeOffset.UtcNow;
        var on = await ModuleGate.StatesAsync(db);
        bool Mod(string m, Section s) => on.GetValueOrDefault(m, true) && a.Can(s);
        object? quotes = null, contracts = null, orders = null, trips = null, invoices = null, customs = null, shipping = null, yards = null, tradeInv = null;
        if (a.Can(Section.Sales))
        {
            quotes = (await db.Quotes.Where(q => q.CustomerId == id).OrderByDescending(q => q.CreatedAt).Take(30).ToListAsync()).Select(q => new { q.Id, q.No, q.Status, q.Qty, q.Amount, q.CreatedAt, q.ValidUntil });
            contracts = (await db.Contracts.Where(x => x.CustomerId == id).OrderByDescending(x => x.CreatedAt).Take(30).ToListAsync()).Select(x => new { x.Id, x.No, x.Title, x.Status, x.From, x.To });
        }
        if (a.Can(Section.Ops))
        {
            orders = (await db.Orders.Where(o => o.CustomerId == id).OrderByDescending(o => o.CreatedAt).Take(30).ToListAsync()).Select(o => new { o.Id, o.No, o.Status, o.QtyRequested, o.CreatedAt });
            var tr = await db.Trips.Where(t => t.CustomerId == id).OrderByDescending(t => t.CreatedAt).Take(30).ToListAsync();
            trips = tr.Select(t => new { t.Id, t.No, t.Status, t.QtyRequested, t.CreatedAt });
        }
        if (a.Can(Section.Costs))
        {
            var inv = await db.Invoices.Where(x => x.CustomerId == id).ToListAsync();
            invoices = new { count = inv.Count, issued = inv.Where(x => x.Status == InvoiceStatus.Issued).Sum(x => x.Total), drafts = inv.Count(x => x.Status == InvoiceStatus.Draft),
                last = inv.OrderByDescending(x => x.CreatedAt).Take(10).Select(x => new { x.Id, x.No, x.Status, x.Total, x.IssueDate, x.DueDate }) };
        }
        var tradeMods = new List<string>();
        if (Mod(Modules.Customs, Section.Customs))
        {
            tradeMods.Add(Modules.Customs);
            customs = (await db.Set<ClearanceTxn>().Where(t => t.CustomerId == id).OrderByDescending(t => t.CreatedAt).Take(30).ToListAsync())
                .Select(t => new { t.Id, t.No, t.DocNo, t.Stage, stageLabel = ClearanceRules.Label(t.Stage), t.ArrivalDate });
        }
        if (Mod(Modules.Shipping, Section.Shipping))
        {
            tradeMods.Add(Modules.Shipping);
            shipping = (await db.Set<Shipment>().Where(t => t.CustomerId == id).OrderByDescending(t => t.CreatedAt).Take(30).ToListAsync())
                .Select(t => new { t.Id, t.No, t.Mode, modeLabel = ShippingRules.ModeLabel(t.Mode), t.Status, statusLabel = ShippingRules.StatusLabel(t.Status), t.Eta });
        }
        if (Mod(Modules.Yards, Section.Yards))
        {
            tradeMods.Add(Modules.Yards);
            var its = await db.Set<YardItem>().Where(t => t.CustomerId == id && t.Status == YardItemStatus.InYard).ToListAsync();
            yards = new { inYard = its.Count, items = its.Take(30).Select(t => new { t.Id, t.No, t.Ref, t.Unit, unitLabel = StorageRules.UnitLabel(t.Unit), t.Qty, t.GateInAt }) };
        }
        if (tradeMods.Count > 0)
        {
            var ti = await db.Set<TradeInvoice>().Where(x => x.CustomerId == id && tradeMods.Contains(x.Module) && x.Status == TradeInvoiceStatus.Issued).ToListAsync();
            tradeInv = new { count = ti.Count, total = ti.Sum(x => x.Total), paid = ti.Sum(x => x.Paid), outstanding = ti.Sum(x => x.Total - x.Paid) };
        }
        return Ok(new
        {
            customer = new { c.Id, c.Code, c.Name, c.Site, c.Project, c.Recipient, c.RecipientPhone },
            profile = p is null ? null : new
            {
                p.CategoryId, p.GradeId, p.SectorId, p.GroupId, p.RegionId, p.SourceId, p.OwnerUserId, p.CreditLimit, p.Website, p.Note,
                category = TradeNames.Of(lk, p.CategoryId), grade = TradeNames.Of(lk, p.GradeId), sector = TradeNames.Of(lk, p.SectorId), group = TradeNames.Of(lk, p.GroupId),
                region = TradeNames.Of(lk, p.RegionId), source = TradeNames.Of(lk, p.SourceId), owner = TradeNames.Of(users, p.OwnerUserId),
            },
            contacts = contacts.Select(x => new { x.Id, x.Name, x.Title, x.Phone, x.Email, x.IsPrimary, x.Note, x.IsActive }),
            activities = acts.Select(x => ActView(x, users, now)),
            opportunities = opps.Select(o => new { o.Id, o.No, o.Title, o.Stage, stageLabel = CrmRules.StageLabel(o.Stage), o.Value, o.Probability, weighted = CrmRules.Weighted(o.Value, o.Probability, o.Stage), o.ExpectedClose }),
            tickets = tickets.Select(t => new { t.Id, t.No, t.Subject, t.Status, statusLabel = CrmRules.TicketLabel(t.Status), t.Priority, t.OpenedAt, t.DueAt, breached = CrmRules.Breached(t.DueAt, t.ResolvedAt, now) }),
            quotes, contracts, orders, trips, invoices, customs, shipping, yards, tradeInvoices = tradeInv,
            summary = new
            {
                openOpps = opps.Count(o => !CrmRules.IsClosed(o.Stage)), pipeline = opps.Where(o => !CrmRules.IsClosed(o.Stage)).Sum(o => o.Value),
                weighted = opps.Sum(o => CrmRules.IsClosed(o.Stage) ? 0 : CrmRules.Weighted(o.Value, o.Probability, o.Stage)), won = opps.Where(o => o.Stage == OppStage.Won).Sum(o => o.Value),
                openTickets = tickets.Count(t => t.Status is not (TicketStatus.Resolved or TicketStatus.Closed)), breached = tickets.Count(t => CrmRules.Breached(t.DueAt, t.ResolvedAt, now) && t.Status != TicketStatus.Closed),
                pendingActivities = acts.Count(x => !x.Done),
            },
            can = new { edit = a.Can(Section.Crm, PermissionLevel.Edit) },
        });
    }

    [HttpPut("customers/{id:guid}/profile")]
    public async Task<IActionResult> SaveProfile(Guid id, CrmProfileInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var c = await db.Customers.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العميل");
        await TradeNames.EnsureAsync(db, i.CategoryId, "crm.category", "التصنيف"); await TradeNames.EnsureAsync(db, i.GradeId, "crm.grade", "الدرجة");
        await TradeNames.EnsureAsync(db, i.SectorId, "crm.sector", "القطاع"); await TradeNames.EnsureAsync(db, i.GroupId, "crm.group", "المجموعة");
        await TradeNames.EnsureAsync(db, i.RegionId, "crm.region", "المنطقة"); await TradeNames.EnsureAsync(db, i.SourceId, "crm.source", "المصدر");
        await Refs.EnsureAsync<User>(db, i.OwnerUserId, "المسؤول");
        var p = await db.Set<CrmProfile>().FirstOrDefaultAsync(x => x.CustomerId == id);
        if (p is null) db.Set<CrmProfile>().Add(p = new CrmProfile { CustomerId = id });
        p.CategoryId = i.CategoryId; p.GradeId = i.GradeId; p.SectorId = i.SectorId; p.GroupId = i.GroupId; p.RegionId = i.RegionId; p.SourceId = i.SourceId;
        p.OwnerUserId = i.OwnerUserId; p.CreditLimit = i.CreditLimit; p.Website = C(i.Website, 150); p.Note = C(i.Note, 1000); p.UpdatedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "customer", id, "ملف العميل (العلاقات)", c.Name);
        await db.SaveChangesAsync();
        return await Customer360(id);
    }

    [HttpPost("contacts")]
    public Task<IActionResult> AddContact(CrmContactInput i) => SaveContact(null, i);

    [HttpPut("contacts/{id:guid}")]
    public Task<IActionResult> EditContact(Guid id, CrmContactInput i) => SaveContact(id, i);

    private async Task<IActionResult> SaveContact(Guid? id, CrmContactInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        if (i.CustomerId is null && i.LeadId is null) throw new DomainException("جهة الاتصال لعميل أو لعميل محتمل.");
        await Refs.EnsureAsync<Customer>(db, i.CustomerId, "العميل"); await Refs.EnsureAsync<CrmLead>(db, i.LeadId, "العميل المحتمل");
        var x = id is { } v ? await db.Set<CrmContact>().FirstOrDefaultAsync(c => c.Id == v) ?? throw new NotFoundException("جهة الاتصال") : new CrmContact();
        x.CustomerId = i.CustomerId; x.LeadId = i.LeadId; x.Name = i.Name.Trim(); x.Title = C(i.Title, 80); x.Phone = C(i.Phone, 30); x.Email = C(i.Email, 120); x.IsPrimary = i.IsPrimary;
        x.Note = C(i.Note); x.IsActive = i.IsActive;
        if (x.IsPrimary)
            foreach (var o in await db.Set<CrmContact>().Where(c => c.Id != x.Id && c.IsPrimary && ((i.CustomerId != null && c.CustomerId == i.CustomerId) || (i.LeadId != null && c.LeadId == i.LeadId))).ToListAsync())
                o.IsPrimary = false;
        if (id is null) db.Set<CrmContact>().Add(x);
        audit.Write(a, i.CustomerId is { } cu ? "customer" : "crmlead", i.CustomerId ?? i.LeadId!.Value, id is null ? "إضافة جهة اتصال" : "تعديل جهة اتصال", $"{x.Name} {x.Phone}");
        await db.SaveChangesAsync();
        return Ok(new { x.Id, x.Name, x.Title, x.Phone, x.Email, x.IsPrimary, x.IsActive });
    }

    // ── leads ────────────────────────────────────────────────────────────────────────────────────────────────────

    private async Task<List<object>> LeadViews(List<CrmLead> rows)
    {
        var lk = await TradeNames.LookupsAsync(db, rows.SelectMany(l => new[] { l.SourceId, l.SectorId, l.RegionId, l.LostReasonId }));
        var users = await TradeNames.UsersAsync(db, rows.Select(l => l.OwnerUserId));
        var camps = await db.Set<CrmCampaign>().ToDictionaryAsync(c => c.Id, c => c.Name);
        return rows.Select(l => (object)new
        {
            l.Id, l.No, l.Company, l.ContactName, l.Phone, l.Email, l.City, l.Service, serviceLabel = CrmRules.ServiceLabel(l.Service), l.EstValue, l.Status, statusLabel = CrmRules.LeadLabel(l.Status),
            l.SourceId, source = TradeNames.Of(lk, l.SourceId), l.SectorId, sector = TradeNames.Of(lk, l.SectorId), l.RegionId, region = TradeNames.Of(lk, l.RegionId),
            l.CampaignId, campaign = l.CampaignId is { } ci ? camps.GetValueOrDefault(ci) : null, l.OwnerUserId, owner = TradeNames.Of(users, l.OwnerUserId),
            l.QualifyNote, lostReason = TradeNames.Of(lk, l.LostReasonId), l.DisqualifyNote, l.CustomerId, l.OpportunityId, l.Note, l.CreatedAt, l.QualifiedAt, l.ConvertedAt,
        }).ToList();
    }

    [HttpGet("leads")]
    public async Task<IActionResult> Leads([FromQuery] LeadStatus? status, [FromQuery] Guid? ownerId, [FromQuery] Guid? sourceId, [FromQuery] string? q)
    {
        await Need(PermissionLevel.View);
        var qq = db.Set<CrmLead>().AsQueryable();
        if (status is { } s) qq = qq.Where(l => l.Status == s);
        if (ownerId is { } o) qq = qq.Where(l => l.OwnerUserId == o);
        if (sourceId is { } so) qq = qq.Where(l => l.SourceId == so);
        if (!string.IsNullOrWhiteSpace(q)) { var t = q.Trim(); qq = qq.Where(l => l.Company.Contains(t) || l.No.Contains(t) || (l.ContactName ?? "").Contains(t) || (l.Phone ?? "").Contains(t)); }
        var rows = await qq.OrderByDescending(l => l.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var counts = await db.Set<CrmLead>().GroupBy(l => l.Status).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key.ToString(), x => x.n);
        return Ok(new { counts, rows = await LeadViews(rows) });
    }

    [HttpGet("leads/{id:guid}")]
    public async Task<IActionResult> Lead(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var l = await db.Set<CrmLead>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العميل المحتمل");
        var contacts = await db.Set<CrmContact>().Where(x => x.LeadId == id).ToListAsync();
        var acts = await db.Set<CrmActivity>().Where(x => x.LeadId == id).OrderByDescending(x => x.CreatedAt).ToListAsync();
        var users = await TradeNames.UsersAsync(db, acts.Select(x => (Guid?)x.OwnerUserId));
        var history = await db.Audit.Where(x => x.Entity == "crmlead" && x.EntityId == id).OrderBy(x => x.At).Select(x => new { x.At, x.Action, x.Detail }).ToListAsync();
        return Ok(new
        {
            lead = (await LeadViews([l]))[0], contacts = contacts.Select(x => new { x.Id, x.Name, x.Title, x.Phone, x.Email, x.IsPrimary }),
            activities = acts.Select(x => ActView(x, users, DateTimeOffset.UtcNow)), history,
            can = new { edit = a.Can(Section.Crm, PermissionLevel.Edit), createCustomer = a.Can(Section.Master, PermissionLevel.Edit) },
        });
    }

    [HttpPost("leads")]
    public Task<IActionResult> AddLead(CrmLeadInput i) => SaveLead(null, i);

    [HttpPut("leads/{id:guid}")]
    public Task<IActionResult> EditLead(Guid id, CrmLeadInput i) => SaveLead(id, i);

    private async Task<IActionResult> SaveLead(Guid? id, CrmLeadInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        await TradeNames.EnsureAsync(db, i.SourceId, "crm.source", "المصدر"); await TradeNames.EnsureAsync(db, i.SectorId, "crm.sector", "القطاع");
        await TradeNames.EnsureAsync(db, i.RegionId, "crm.region", "المنطقة"); await Refs.EnsureAsync<CrmCampaign>(db, i.CampaignId, "الحملة");
        await Refs.EnsureAsync<User>(db, i.OwnerUserId, "المسؤول");
        var l = id is { } v ? await db.Set<CrmLead>().FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("العميل المحتمل")
            : new CrmLead { No = await DocNumbers.NextAsync(db, "LD"), CreatedBy = a.UserId, OwnerUserId = a.UserId };
        if (l.Status == LeadStatus.Converted) throw new DomainException($"العميل المحتمل {l.No} حُوّل لعميل؛ عدّل العميل أو الفرصة.");
        l.Company = i.Company.Trim(); l.ContactName = C(i.ContactName, 120); l.Phone = C(i.Phone, 30); l.Email = C(i.Email, 120); l.City = C(i.City, 80);
        l.SourceId = i.SourceId; l.SectorId = i.SectorId; l.RegionId = i.RegionId; l.CampaignId = i.CampaignId; l.OwnerUserId = i.OwnerUserId ?? l.OwnerUserId;
        l.Service = i.Service; l.EstValue = i.EstValue; l.Note = C(i.Note, 1000);
        if (id is null)
        {
            if (await db.Set<CrmLead>().AnyAsync(x => x.Company == l.Company && x.Status != LeadStatus.Disqualified && x.Status != LeadStatus.Converted))
                throw new DomainException($"يوجد عميل محتمل مفتوح باسم «{l.Company}».");
            db.Set<CrmLead>().Add(l);
        }
        else if (l.Status == LeadStatus.New) l.Status = LeadStatus.Contacted;
        audit.Write(a, "crmlead", l.Id, id is null ? "عميل محتمل جديد" : "تعديل عميل محتمل", $"{l.No} · {l.Company}");
        await db.SaveChangesAsync();
        return Ok((await LeadViews([l]))[0]);
    }

    [HttpPost("leads/{id:guid}/qualify")]
    public async Task<IActionResult> Qualify(Guid id, CrmQualifyInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var l = await db.Set<CrmLead>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العميل المحتمل");
        if (l.Status is LeadStatus.Converted or LeadStatus.Disqualified or LeadStatus.Qualified) throw new DomainException($"العميل المحتمل {l.No} {CrmRules.LeadLabel(l.Status)}.");
        l.Status = LeadStatus.Qualified; l.QualifyNote = C(i.Note); l.QualifiedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "crmlead", l.Id, "تأهيل", $"{l.No} · {l.Company}" + (l.QualifyNote is null ? "" : $" — {l.QualifyNote}"));
        await db.SaveChangesAsync();
        return Ok((await LeadViews([l]))[0]);
    }

    [HttpPost("leads/{id:guid}/disqualify")]
    public async Task<IActionResult> Disqualify(Guid id, CrmDisqualifyInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var l = await db.Set<CrmLead>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العميل المحتمل");
        if (l.Status is LeadStatus.Converted or LeadStatus.Disqualified) throw new DomainException($"العميل المحتمل {l.No} {CrmRules.LeadLabel(l.Status)}.");
        await TradeNames.EnsureAsync(db, i.LostReasonId, "crm.lostReason", "السبب");
        l.Status = LeadStatus.Disqualified; l.LostReasonId = i.LostReasonId; l.DisqualifyNote = i.Note.Trim();
        audit.Write(a, "crmlead", l.Id, "استبعاد", $"{l.No} · {l.Company} — {l.DisqualifyNote}");
        await db.SaveChangesAsync();
        return Ok((await LeadViews([l]))[0]);
    }

    /// <summary>
    /// Converts a qualified lead: to an existing customer, or to a new customer row (needs «البيانات الأساسية: تعديل»), and opens its first
    /// opportunity. Once only (the lead row is locked).
    /// </summary>
    [HttpPost("leads/{id:guid}/convert")]
    public async Task<IActionResult> Convert(Guid id, CrmConvertInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM crm_leads WHERE id = {id} FOR UPDATE");
        var l = await db.Set<CrmLead>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("العميل المحتمل");
        if (l.Status != LeadStatus.Qualified) throw new DomainException(l.Status == LeadStatus.Converted ? $"العميل المحتمل {l.No} حُوّل من قبل." : "أهّل العميل المحتمل قبل تحويله.");
        Customer cust;
        if (i.CustomerId is { } cid) cust = await db.Customers.FirstOrDefaultAsync(c => c.Id == cid) ?? throw new NotFoundException("العميل");
        else
        {
            if (!a.Can(Section.Master, PermissionLevel.Edit)) throw new DomainException("إنشاء عميل جديد يحتاج «البيانات الأساسية: تعديل»؛ اختر عميلًا قائمًا.");
            cust = new Customer { Name = l.Company, Site = C(i.NewCustomerSite, 150) ?? l.City ?? "المقر الرئيسي", Recipient = l.ContactName, RecipientPhone = l.Phone };
            db.Customers.Add(cust);
            audit.Write(a, "customer", cust.Id, "إضافة عميل من العلاقات", $"{cust.Name} — {cust.Site} (من {l.No})");
        }
        var (_, prob) = await SettingsAsync();
        var o = new CrmOpportunity
        {
            No = await DocNumbers.NextAsync(db, "OP"), Title = i.OpportunityTitle.Trim(), CustomerId = cust.Id, LeadId = l.Id, Service = l.Service, Stage = OppStage.Qualification,
            Probability = prob[OppStage.Qualification], Value = i.Value, ExpectedClose = i.ExpectedClose, OwnerUserId = l.OwnerUserId ?? a.UserId, CampaignId = l.CampaignId, CreatedBy = a.UserId,
            History = [new CrmStageStep { Stage = OppStage.Qualification, At = DateTimeOffset.UtcNow, By = a.UserId, Probability = prob[OppStage.Qualification], Note = $"من {l.No}" }],
        };
        db.Set<CrmOpportunity>().Add(o);
        if (!await db.Set<CrmProfile>().AnyAsync(p => p.CustomerId == cust.Id))
            db.Set<CrmProfile>().Add(new CrmProfile { CustomerId = cust.Id, SourceId = l.SourceId, SectorId = l.SectorId, RegionId = l.RegionId, OwnerUserId = l.OwnerUserId });
        foreach (var ct in await db.Set<CrmContact>().Where(x => x.LeadId == l.Id).ToListAsync()) ct.CustomerId ??= cust.Id;
        l.Status = LeadStatus.Converted; l.CustomerId = cust.Id; l.OpportunityId = o.Id; l.ConvertedAt = DateTimeOffset.UtcNow;
        audit.Write(a, "crmlead", l.Id, "تحويل لعميل", $"{l.No} → {cust.Name} · الفرصة {o.No}");
        audit.Write(a, "crmopp", o.Id, "فرصة جديدة", $"{o.No} · {o.Title} · {o.Value:0.00}");
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(new { lead = (await LeadViews([l]))[0], customerId = cust.Id, opportunityId = o.Id, opportunityNo = o.No });
    }

    // ── opportunities ────────────────────────────────────────────────────────────────────────────────────────────

    private async Task<List<object>> OppViews(List<CrmOpportunity> rows)
    {
        var lk = await TradeNames.LookupsAsync(db, rows.Select(o => o.LostReasonId));
        var users = await TradeNames.UsersAsync(db, rows.Select(o => o.OwnerUserId));
        var custs = await TradeNames.CustomersAsync(db, rows.Select(o => o.CustomerId));
        var qids = rows.Where(o => o.QuoteId != null).Select(o => o.QuoteId!.Value).ToList(); var quotes = await db.Quotes.Where(q => qids.Contains(q.Id)).ToDictionaryAsync(q => q.Id, q => q.No);
        var kids = rows.Where(o => o.ContractId != null).Select(o => o.ContractId!.Value).ToList(); var contracts = await db.Contracts.Where(q => kids.Contains(q.Id)).ToDictionaryAsync(q => q.Id, q => q.No);
        var oids = rows.Where(o => o.OrderId != null).Select(o => o.OrderId!.Value).ToList(); var orders = await db.Orders.Where(q => oids.Contains(q.Id)).ToDictionaryAsync(q => q.Id, q => q.No);
        var leads = await db.Set<CrmLead>().Where(l => rows.Select(o => o.LeadId).Contains(l.Id)).ToDictionaryAsync(l => l.Id, l => l.No);
        var today = DateOnly.FromDateTime(Ksa.Of(DateTimeOffset.UtcNow));
        return rows.Select(o => (object)new
        {
            o.Id, o.No, o.Title, o.CustomerId, customer = TradeNames.Of(custs, o.CustomerId), o.LeadId, leadNo = o.LeadId is { } li ? leads.GetValueOrDefault(li) : null,
            o.Service, serviceLabel = CrmRules.ServiceLabel(o.Service), o.Stage, stageLabel = CrmRules.StageLabel(o.Stage), o.Probability, o.Value,
            weighted = CrmRules.Weighted(o.Value, o.Probability, o.Stage), o.ExpectedClose, overdue = !CrmRules.IsClosed(o.Stage) && o.ExpectedClose is { } d && d < today,
            o.OwnerUserId, owner = TradeNames.Of(users, o.OwnerUserId), o.CampaignId, o.QuoteId, quoteNo = o.QuoteId is { } q ? quotes.GetValueOrDefault(q) : null,
            o.ContractId, contractNo = o.ContractId is { } k ? contracts.GetValueOrDefault(k) : null, o.OrderId, orderNo = o.OrderId is { } r ? orders.GetValueOrDefault(r) : null,
            o.LostReasonId, lostReason = TradeNames.Of(lk, o.LostReasonId), o.LostNote, o.Note, o.CreatedAt, o.StageAt, o.ClosedAt, o.History,
        }).ToList();
    }

    [HttpGet("opportunities")]
    public async Task<IActionResult> Opportunities([FromQuery] OppStage? stage, [FromQuery] Guid? ownerId, [FromQuery] Guid? customerId, [FromQuery] bool open = false, [FromQuery] string? q = null)
    {
        await Need(PermissionLevel.View);
        var qq = db.Set<CrmOpportunity>().AsQueryable();
        if (stage is { } s) qq = qq.Where(o => o.Stage == s);
        if (open) qq = qq.Where(o => o.Stage != OppStage.Won && o.Stage != OppStage.Lost);
        if (ownerId is { } ow) qq = qq.Where(o => o.OwnerUserId == ow);
        if (customerId is { } c) qq = qq.Where(o => o.CustomerId == c);
        if (!string.IsNullOrWhiteSpace(q)) { var t = q.Trim(); qq = qq.Where(o => o.Title.Contains(t) || o.No.Contains(t)); }
        var rows = await qq.OrderByDescending(o => o.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var all = await db.Set<CrmOpportunity>().Select(o => new { o.Stage, o.Value, o.Probability }).ToListAsync();
        var board = Enum.GetValues<OppStage>().Select(st => new
        {
            stage = st, label = CrmRules.StageLabel(st), count = all.Count(o => o.Stage == st), value = all.Where(o => o.Stage == st).Sum(o => o.Value),
            weighted = all.Where(o => o.Stage == st).Sum(o => CrmRules.Weighted(o.Value, o.Probability, o.Stage)),
        });
        return Ok(new { board, rows = await OppViews(rows) });
    }

    [HttpGet("opportunities/{id:guid}")]
    public async Task<IActionResult> Opportunity(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var o = await db.Set<CrmOpportunity>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفرصة");
        var acts = await db.Set<CrmActivity>().Where(x => x.OpportunityId == id).OrderByDescending(x => x.DueAt ?? x.CreatedAt).ToListAsync();
        var users = await TradeNames.UsersAsync(db, acts.Select(x => (Guid?)x.OwnerUserId).Concat(o.History.Select(h => (Guid?)h.By)));
        return Ok(new
        {
            opportunity = (await OppViews([o]))[0], activities = acts.Select(x => ActView(x, users, DateTimeOffset.UtcNow)),
            history = o.History.Select(h => new { h.Stage, label = CrmRules.StageLabel(h.Stage), h.At, by = TradeNames.Of(users, h.By), h.Probability, h.Note }),
            files = await TradeController.FilesAsync(db, "opportunity", [id]),
            can = new { edit = a.Can(Section.Crm, PermissionLevel.Edit) },
        });
    }

    [HttpPost("opportunities")]
    public Task<IActionResult> AddOpp(CrmOppInput i) => SaveOpp(null, i);

    [HttpPut("opportunities/{id:guid}")]
    public Task<IActionResult> EditOpp(Guid id, CrmOppInput i) => SaveOpp(id, i);

    private async Task<IActionResult> SaveOpp(Guid? id, CrmOppInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        if (i.CustomerId is null && i.LeadId is null) throw new DomainException("الفرصة لعميل أو لعميل محتمل.");
        await Refs.EnsureAsync<Customer>(db, i.CustomerId, "العميل"); await Refs.EnsureAsync<CrmLead>(db, i.LeadId, "العميل المحتمل");
        await Refs.EnsureAsync<CrmCampaign>(db, i.CampaignId, "الحملة"); await Refs.EnsureAsync<User>(db, i.OwnerUserId, "المسؤول");
        // follow-ups linked to the existing sales records of the same customer
        if (i.QuoteId is { } qid && !await db.Quotes.AnyAsync(q => q.Id == qid && (i.CustomerId == null || q.CustomerId == i.CustomerId))) throw new NotFoundException("عرض السعر");
        if (i.ContractId is { } kid && !await db.Contracts.AnyAsync(q => q.Id == kid && (i.CustomerId == null || q.CustomerId == i.CustomerId))) throw new NotFoundException("العقد");
        if (i.OrderId is { } oid && !await db.Orders.AnyAsync(q => q.Id == oid && (i.CustomerId == null || q.CustomerId == i.CustomerId))) throw new NotFoundException("الطلب");
        var (_, prob) = await SettingsAsync();
        var o = id is { } v ? await db.Set<CrmOpportunity>().FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("الفرصة")
            : new CrmOpportunity { No = await DocNumbers.NextAsync(db, "OP"), CreatedBy = a.UserId, OwnerUserId = a.UserId, Probability = prob[OppStage.Prospecting] };
        if (CrmRules.IsClosed(o.Stage)) throw new DomainException($"الفرصة {o.No} {CrmRules.StageLabel(o.Stage)} ولا تُعدّل.");
        o.Title = i.Title.Trim(); o.CustomerId = i.CustomerId; o.LeadId = i.LeadId; o.Service = i.Service; o.Value = i.Value; o.ExpectedClose = i.ExpectedClose;
        o.OwnerUserId = i.OwnerUserId ?? o.OwnerUserId; o.CampaignId = i.CampaignId; o.QuoteId = i.QuoteId; o.ContractId = i.ContractId; o.OrderId = i.OrderId; o.Note = C(i.Note, 1000);
        if (i.Probability is { } p) o.Probability = p;
        if (id is null)
        {
            o.History.Add(new CrmStageStep { Stage = o.Stage, At = DateTimeOffset.UtcNow, By = a.UserId, Probability = o.Probability });
            db.Set<CrmOpportunity>().Add(o);
        }
        audit.Write(a, "crmopp", o.Id, id is null ? "فرصة جديدة" : "تعديل فرصة", $"{o.No} · {o.Title} · {o.Value:0.00} · {o.Probability}%");
        await db.SaveChangesAsync();
        return Ok((await OppViews([o]))[0]);
    }

    /// <summary>Moves an opportunity along the pipeline; Lost needs a reason; Won and Lost close it (no further change).</summary>
    [HttpPost("opportunities/{id:guid}/stage")]
    public async Task<IActionResult> Stage(Guid id, CrmStageInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var o = await db.Set<CrmOpportunity>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الفرصة");
        if (CrmRules.IsClosed(o.Stage)) throw new DomainException($"الفرصة {o.No} {CrmRules.StageLabel(o.Stage)}.");
        if (i.Stage == o.Stage && i.Probability is null) throw new DomainException("الفرصة في هذه المرحلة.");
        if (i.Stage == OppStage.Lost)
        {
            if (i.LostReasonId is null && string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اختر سبب الخسارة أو اكتبه.");
            await TradeNames.EnsureAsync(db, i.LostReasonId, "crm.lostReason", "سبب الخسارة");
            o.LostReasonId = i.LostReasonId; o.LostNote = C(i.Note);
        }
        var (_, prob) = await SettingsAsync();
        var from = o.Stage;
        o.Stage = i.Stage; o.Probability = i.Stage is OppStage.Won or OppStage.Lost ? prob[i.Stage] : i.Probability ?? prob[i.Stage]; o.StageAt = DateTimeOffset.UtcNow;
        if (CrmRules.IsClosed(o.Stage)) o.ClosedAt = DateTimeOffset.UtcNow;
        o.History = [.. o.History, new CrmStageStep { Stage = o.Stage, At = DateTimeOffset.UtcNow, By = a.UserId, Probability = o.Probability, Note = C(i.Note) }];
        audit.Write(a, "crmopp", o.Id, "مرحلة الفرصة", $"{o.No} · {CrmRules.StageLabel(from)} → {CrmRules.StageLabel(o.Stage)} · {o.Probability}%" + (i.Note is null ? "" : $" — {i.Note.Trim()}"));
        await db.SaveChangesAsync();
        return Ok((await OppViews([o]))[0]);
    }

    // ── activities ───────────────────────────────────────────────────────────────────────────────────────────────

    private static object ActView(CrmActivity x, Dictionary<Guid, string> users, DateTimeOffset now, string? about = null) => new
    {
        about,
        x.Id, x.Type, typeLabel = CrmRules.ActivityLabel(x.Type), x.Subject, x.Note, x.DueAt, x.ReminderAt, x.OwnerUserId, owner = TradeNames.Of(users, x.OwnerUserId), x.Done, x.DoneAt, x.Outcome,
        overdue = !x.Done && x.DueAt is { } d && d < now, remind = !x.Done && x.ReminderAt is { } r && r <= now,
        x.CustomerId, x.LeadId, x.OpportunityId, x.TicketId, x.QuoteId, x.OrderId, x.ContractId, x.CreatedAt,
    };

    /// <summary>Activities: mine, open, overdue, due reminders, of a customer / lead / opportunity, by type, in a period (due date).</summary>
    [HttpGet("activities")]
    public async Task<IActionResult> Activities([FromQuery] bool mine = false, [FromQuery] bool open = false, [FromQuery] bool reminders = false, [FromQuery] ActivityType? type = null,
        [FromQuery] Guid? customerId = null, [FromQuery] Guid? ownerId = null, [FromQuery] DateOnly? from = null, [FromQuery] DateOnly? to = null)
    {
        var a = await Need(PermissionLevel.View);
        var now = DateTimeOffset.UtcNow;
        var q = db.Set<CrmActivity>().AsQueryable();
        if (mine) q = q.Where(x => x.OwnerUserId == a.UserId);
        if (ownerId is { } o) q = q.Where(x => x.OwnerUserId == o);
        if (open) q = q.Where(x => !x.Done);
        if (reminders) q = q.Where(x => !x.Done && x.ReminderAt != null && x.ReminderAt <= now);
        if (type is { } t) q = q.Where(x => x.Type == t);
        if (customerId is { } c) q = q.Where(x => x.CustomerId == c);
        if (from is { } f) { var ff = new DateTimeOffset(f.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)); q = q.Where(x => (x.DueAt ?? x.CreatedAt) >= ff); }
        if (to is { } tt) { var t2 = new DateTimeOffset(tt.AddDays(1).ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)); q = q.Where(x => (x.DueAt ?? x.CreatedAt) < t2); }
        var rows = await q.OrderBy(x => x.Done).ThenBy(x => x.DueAt ?? x.CreatedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var users = await TradeNames.UsersAsync(db, rows.Select(x => (Guid?)x.OwnerUserId));
        var custs = await TradeNames.CustomersAsync(db, rows.Select(x => x.CustomerId));
        var leads = await db.Set<CrmLead>().Where(l => rows.Select(x => x.LeadId).Contains(l.Id)).ToDictionaryAsync(l => l.Id, l => l.Company);
        var myDue = await db.Set<CrmActivity>().CountAsync(x => x.OwnerUserId == a.UserId && !x.Done && x.ReminderAt != null && x.ReminderAt <= now);
        return Ok(new
        {
            reminders = myDue,
            rows = rows.Select(x => ActView(x, users, now, TradeNames.Of(custs, x.CustomerId) ?? (x.LeadId is { } li ? leads.GetValueOrDefault(li) : null))),
        });
    }

    [HttpPost("activities")]
    public Task<IActionResult> AddActivity(CrmActivityInput i) => SaveActivity(null, i);

    [HttpPut("activities/{id:guid}")]
    public Task<IActionResult> EditActivity(Guid id, CrmActivityInput i) => SaveActivity(id, i);

    private async Task<IActionResult> SaveActivity(Guid? id, CrmActivityInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        if (new[] { i.CustomerId, i.LeadId, i.OpportunityId, i.TicketId }.All(x => x is null)) throw new DomainException("اربط النشاط بعميل أو عميل محتمل أو فرصة أو شكوى.");
        await Refs.EnsureAsync<Customer>(db, i.CustomerId, "العميل"); await Refs.EnsureAsync<CrmLead>(db, i.LeadId, "العميل المحتمل");
        await Refs.EnsureAsync<CrmOpportunity>(db, i.OpportunityId, "الفرصة"); await Refs.EnsureAsync<CrmTicket>(db, i.TicketId, "الشكوى");
        await Refs.EnsureAsync<Quote>(db, i.QuoteId, "عرض السعر"); await Refs.EnsureAsync<CustomerOrder>(db, i.OrderId, "الطلب"); await Refs.EnsureAsync<Contract>(db, i.ContractId, "العقد");
        await Refs.EnsureAsync<User>(db, i.OwnerUserId, "المسؤول");
        if (i.ReminderAt is { } r && i.DueAt is { } d && r > d) throw new DomainException("التذكير بعد موعد النشاط.");
        var x = id is { } v ? await db.Set<CrmActivity>().FirstOrDefaultAsync(z => z.Id == v) ?? throw new NotFoundException("النشاط") : new CrmActivity { CreatedBy = a.UserId };
        if (x.Done) throw new DomainException("النشاط منجز ولا يُعدّل.");
        var customerId = i.CustomerId;
        if (customerId is null && i.OpportunityId is { } op) customerId = await db.Set<CrmOpportunity>().Where(o => o.Id == op).Select(o => o.CustomerId).FirstOrDefaultAsync();
        if (customerId is null && i.TicketId is { } tk) customerId = await db.Set<CrmTicket>().Where(o => o.Id == tk).Select(o => (Guid?)o.CustomerId).FirstOrDefaultAsync();
        x.Type = i.Type; x.Subject = i.Subject.Trim(); x.Note = C(i.Note, 1000); x.DueAt = i.DueAt; x.ReminderAt = i.ReminderAt; x.OwnerUserId = i.OwnerUserId ?? (id is null ? a.UserId : x.OwnerUserId);
        x.CustomerId = customerId; x.LeadId = i.LeadId; x.OpportunityId = i.OpportunityId; x.TicketId = i.TicketId; x.QuoteId = i.QuoteId; x.OrderId = i.OrderId; x.ContractId = i.ContractId;
        if (id is null) db.Set<CrmActivity>().Add(x);
        if (i.TicketId is { } tid && await db.Set<CrmTicket>().FirstOrDefaultAsync(t => t.Id == tid) is { FirstResponseAt: null } tick) tick.FirstResponseAt = DateTimeOffset.UtcNow;
        if (i.LeadId is { } lid && await db.Set<CrmLead>().FirstOrDefaultAsync(t => t.Id == lid) is { Status: LeadStatus.New } lead) lead.Status = LeadStatus.Contacted;
        audit.Write(a, "crmactivity", x.Id, id is null ? "نشاط جديد" : "تعديل نشاط", $"{CrmRules.ActivityLabel(x.Type)} · {x.Subject}");
        await db.SaveChangesAsync();
        var users = await TradeNames.UsersAsync(db, [x.OwnerUserId]);
        return Ok(ActView(x, users, DateTimeOffset.UtcNow));
    }

    [HttpPost("activities/{id:guid}/done")]
    public async Task<IActionResult> Done(Guid id, CrmDoneInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var x = await db.Set<CrmActivity>().FirstOrDefaultAsync(z => z.Id == id) ?? throw new NotFoundException("النشاط");
        if (x.Done) throw new DomainException("النشاط منجز.");
        x.Done = true; x.DoneAt = DateTimeOffset.UtcNow; x.Outcome = C(i.Outcome);
        audit.Write(a, "crmactivity", x.Id, "إنجاز نشاط", $"{CrmRules.ActivityLabel(x.Type)} · {x.Subject}" + (x.Outcome is null ? "" : $" — {x.Outcome}"));
        await db.SaveChangesAsync();
        return Ok(ActView(x, await TradeNames.UsersAsync(db, [x.OwnerUserId]), DateTimeOffset.UtcNow));
    }

    // ── complaints / tickets ─────────────────────────────────────────────────────────────────────────────────────

    private async Task<List<object>> TicketViews(List<CrmTicket> rows)
    {
        var now = DateTimeOffset.UtcNow;
        var lk = await TradeNames.LookupsAsync(db, rows.Select(t => t.CategoryId));
        var users = await TradeNames.UsersAsync(db, rows.Select(t => t.AssignedUserId));
        var custs = await TradeNames.CustomersAsync(db, rows.Select(t => (Guid?)t.CustomerId));
        var tids = rows.Where(t => t.TripId != null).Select(t => t.TripId!.Value).ToList(); var trips = await db.Trips.Where(t => tids.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.No);
        var oids = rows.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).ToList(); var orders = await db.Orders.Where(t => oids.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.No);
        return rows.Select(t => (object)new
        {
            t.Id, t.No, t.CustomerId, customer = TradeNames.Of(custs, t.CustomerId), t.Subject, t.Description, t.CategoryId, category = TradeNames.Of(lk, t.CategoryId),
            t.Priority, priorityLabel = CrmRules.PriorityLabel(t.Priority), t.Status, statusLabel = CrmRules.TicketLabel(t.Status), t.Channel, t.AssignedUserId, assigned = TradeNames.Of(users, t.AssignedUserId),
            t.TripId, tripNo = t.TripId is { } tr ? trips.GetValueOrDefault(tr) : null, t.OrderId, orderNo = t.OrderId is { } or ? orders.GetValueOrDefault(or) : null,
            t.OpenedAt, t.DueAt, t.FirstResponseAt, t.ResolvedAt, t.ClosedAt, t.Resolution, breached = CrmRules.Breached(t.DueAt, t.ResolvedAt, now),
            hoursLeft = t.ResolvedAt is null ? Math.Round((t.DueAt - now).TotalHours, 1) : (double?)null,
            resolutionHours = t.ResolvedAt is { } rr ? Math.Round((rr - t.OpenedAt).TotalHours, 1) : (double?)null,
        }).ToList();
    }

    [HttpGet("tickets")]
    public async Task<IActionResult> Tickets([FromQuery] TicketStatus? status, [FromQuery] TicketPriority? priority, [FromQuery] Guid? customerId, [FromQuery] bool breached = false, [FromQuery] bool open = false)
    {
        await Need(PermissionLevel.View);
        var q = db.Set<CrmTicket>().AsQueryable();
        if (status is { } s) q = q.Where(t => t.Status == s);
        if (open) q = q.Where(t => t.Status != TicketStatus.Resolved && t.Status != TicketStatus.Closed);
        if (priority is { } p) q = q.Where(t => t.Priority == p);
        if (customerId is { } c) q = q.Where(t => t.CustomerId == c);
        var now = DateTimeOffset.UtcNow;
        if (breached) q = q.Where(t => (t.ResolvedAt ?? now) > t.DueAt);
        var rows = await q.OrderByDescending(t => t.OpenedAt).Take(ExportMode.Cap(HttpContext, 1000)).ToListAsync();
        var all = await db.Set<CrmTicket>().Select(t => new { t.Status, t.DueAt, t.ResolvedAt }).ToListAsync();
        return Ok(new
        {
            counts = new
            {
                open = all.Count(t => t.Status is not (TicketStatus.Resolved or TicketStatus.Closed)), breached = all.Count(t => t.Status != TicketStatus.Closed && CrmRules.Breached(t.DueAt, t.ResolvedAt, now)),
                resolved = all.Count(t => t.Status == TicketStatus.Resolved), closed = all.Count(t => t.Status == TicketStatus.Closed),
            },
            rows = await TicketViews(rows),
        });
    }

    [HttpGet("tickets/{id:guid}")]
    public async Task<IActionResult> Ticket(Guid id)
    {
        var a = await Need(PermissionLevel.View);
        var t = await db.Set<CrmTicket>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشكوى");
        var acts = await db.Set<CrmActivity>().Where(x => x.TicketId == id).OrderBy(x => x.CreatedAt).ToListAsync();
        var users = await TradeNames.UsersAsync(db, acts.Select(x => (Guid?)x.OwnerUserId));
        var history = await db.Audit.Where(x => x.Entity == "crmticket" && x.EntityId == id).OrderBy(x => x.At).Select(x => new { x.At, x.Action, x.Detail }).ToListAsync();
        return Ok(new
        {
            ticket = (await TicketViews([t]))[0], activities = acts.Select(x => ActView(x, users, DateTimeOffset.UtcNow)), history, files = await TradeController.FilesAsync(db, "ticket", [id]),
            can = new { edit = a.Can(Section.Crm, PermissionLevel.Edit), close = TradeAccess.CanApprove(a, Section.Crm) },
        });
    }

    [HttpPost("tickets")]
    public Task<IActionResult> AddTicket(CrmTicketInput i) => SaveTicket(null, i);

    [HttpPut("tickets/{id:guid}")]
    public Task<IActionResult> EditTicket(Guid id, CrmTicketInput i) => SaveTicket(id, i);

    private async Task<IActionResult> SaveTicket(Guid? id, CrmTicketInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        _ = await db.Customers.FirstOrDefaultAsync(c => c.Id == i.CustomerId) ?? throw new NotFoundException("العميل");
        await TradeNames.EnsureAsync(db, i.CategoryId, "crm.ticketCategory", "نوع الشكوى"); await Refs.EnsureAsync<User>(db, i.AssignedUserId, "المسؤول");
        if (i.TripId is { } tid && !await db.Trips.AnyAsync(t => t.Id == tid && t.CustomerId == i.CustomerId)) throw new DomainException("الرحلة ليست لهذا العميل.");
        if (i.OrderId is { } oid && !await db.Orders.AnyAsync(t => t.Id == oid && t.CustomerId == i.CustomerId)) throw new DomainException("الطلب ليس لهذا العميل.");
        var (sla, _) = await SettingsAsync();
        var t = id is { } v ? await db.Set<CrmTicket>().FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("الشكوى")
            : new CrmTicket { No = await DocNumbers.NextAsync(db, "TK"), CreatedBy = a.UserId, OpenedAt = DateTimeOffset.UtcNow };
        if (t.Status == TicketStatus.Closed) throw new DomainException($"الشكوى {t.No} مغلقة.");
        var priorityChanged = id is null || t.Priority != i.Priority;
        t.CustomerId = i.CustomerId; t.Subject = i.Subject.Trim(); t.Description = C(i.Description, 2000); t.CategoryId = i.CategoryId; t.Priority = i.Priority;
        t.Channel = C(i.Channel, 40); t.AssignedUserId = i.AssignedUserId; t.TripId = i.TripId; t.OrderId = i.OrderId;
        if (priorityChanged) t.DueAt = CrmRules.SlaDue(t.OpenedAt, sla[t.Priority]);
        if (id is null) db.Set<CrmTicket>().Add(t);
        audit.Write(a, "crmticket", t.Id, id is null ? "شكوى جديدة" : "تعديل الشكوى", $"{t.No} · {t.Subject} · {CrmRules.PriorityLabel(t.Priority)} · الاستحقاق {Ksa.Text(t.DueAt)}");
        await db.SaveChangesAsync();
        return Ok((await TicketViews([t]))[0]);
    }

    /// <summary>Status of a complaint: in progress / waiting / resolved (with the resolution) by the team; Closed needs Crm: Edit + «الاعتماد: تعديل».</summary>
    [HttpPost("tickets/{id:guid}/status")]
    public async Task<IActionResult> SetTicketStatus(Guid id, CrmTicketStatusInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        var t = await db.Set<CrmTicket>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("الشكوى");
        if (t.Status == Domain.TicketStatus.Closed) throw new DomainException($"الشكوى {t.No} مغلقة.");
        if (i.Status == Domain.TicketStatus.Closed)
        {
            TradeAccess.Approve(a, Section.Crm);
            if (t.Status != Domain.TicketStatus.Resolved) throw new DomainException("أغلق الشكوى بعد حلّها.");
            t.ClosedAt = DateTimeOffset.UtcNow;
        }
        else if (i.Status == Domain.TicketStatus.Resolved)
        {
            if (string.IsNullOrWhiteSpace(i.Resolution)) throw new DomainException("اكتب الحل.");
            t.Resolution = i.Resolution.Trim(); t.ResolvedAt = DateTimeOffset.UtcNow;
        }
        else if (i.Status == Domain.TicketStatus.Open) throw new DomainException("الشكوى مفتوحة منذ تسجيلها.");
        else { t.ResolvedAt = null; }
        var from = t.Status;
        t.Status = i.Status; t.FirstResponseAt ??= DateTimeOffset.UtcNow;
        audit.Write(a, "crmticket", t.Id, "حالة الشكوى", $"{t.No} · {CrmRules.TicketLabel(from)} → {CrmRules.TicketLabel(t.Status)}" + (i.Resolution is null ? "" : $" — {i.Resolution.Trim()}"));
        await db.SaveChangesAsync();
        return Ok((await TicketViews([t]))[0]);
    }

    // ── campaigns ────────────────────────────────────────────────────────────────────────────────────────────────

    [HttpGet("campaigns")]
    public async Task<IActionResult> Campaigns()
    {
        await Need(PermissionLevel.View);
        var rows = await db.Set<CrmCampaign>().OrderByDescending(c => c.Start).ToListAsync();
        var leads = await db.Set<CrmLead>().Where(l => l.CampaignId != null).GroupBy(l => l.CampaignId!.Value).Select(g => new { g.Key, n = g.Count(), conv = g.Count(x => x.Status == LeadStatus.Converted) }).ToDictionaryAsync(x => x.Key);
        var opps = await db.Set<CrmOpportunity>().Where(l => l.CampaignId != null).GroupBy(l => l.CampaignId!.Value)
            .Select(g => new { g.Key, n = g.Count(), won = g.Where(x => x.Stage == OppStage.Won).Sum(x => x.Value) }).ToDictionaryAsync(x => x.Key);
        return Ok(rows.Select(c => new
        {
            c.Id, c.Name, c.Channel, c.Start, c.End, c.Budget, c.Status, statusLabel = c.Status switch { CampaignStatus.Planned => "مخططة", CampaignStatus.Active => "نشطة", _ => "منتهية" }, c.Note,
            leads = leads.GetValueOrDefault(c.Id)?.n ?? 0, converted = leads.GetValueOrDefault(c.Id)?.conv ?? 0, opportunities = opps.GetValueOrDefault(c.Id)?.n ?? 0, wonValue = opps.GetValueOrDefault(c.Id)?.won ?? 0,
            costPerLead = c.Budget is { } b && (leads.GetValueOrDefault(c.Id)?.n ?? 0) > 0 ? TradeMath.Round(b / leads[c.Id].n) : (decimal?)null,
        }));
    }

    [HttpPost("campaigns")]
    public Task<IActionResult> AddCampaign(CrmCampaignInput i) => SaveCampaign(null, i);

    [HttpPut("campaigns/{id:guid}")]
    public Task<IActionResult> EditCampaign(Guid id, CrmCampaignInput i) => SaveCampaign(id, i);

    private async Task<IActionResult> SaveCampaign(Guid? id, CrmCampaignInput i)
    {
        var a = await Need(PermissionLevel.Edit);
        if (i.End is { } e && e < i.Start) throw new DomainException("نهاية الحملة قبل بدايتها.");
        var c = id is { } v ? await db.Set<CrmCampaign>().FirstOrDefaultAsync(x => x.Id == v) ?? throw new NotFoundException("الحملة") : new CrmCampaign();
        var name = i.Name.Trim();
        if (await db.Set<CrmCampaign>().AnyAsync(x => x.Name == name && x.Id != c.Id)) throw new DomainException($"توجد حملة باسم «{name}».");
        c.Name = name; c.Channel = C(i.Channel, 60); c.Start = i.Start; c.End = i.End; c.Budget = i.Budget; c.Status = i.Status; c.Note = C(i.Note, 1000);
        if (id is null) db.Set<CrmCampaign>().Add(c);
        audit.Write(a, "crmcampaign", c.Id, id is null ? "حملة جديدة" : "تعديل حملة", c.Name);
        await db.SaveChangesAsync();
        return Ok(new { c.Id, c.Name, c.Status });
    }

    // ── reports ──────────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// CRM reports by name: pipeline (by stage and by owner), conversion (leads and win rate, by source), activities (by user and type),
    /// lost (reasons), segments (customers by category / grade / sector / region / group), sla (complaints by priority), campaigns.
    /// Period by creation date (from / to, KSA).
    /// </summary>
    [HttpGet("reports")]
    public async Task<IActionResult> Reports([FromQuery, Required, RegularExpression("^(pipeline|conversion|activities|lost|segments|sla)$")] string name, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        await Need(PermissionLevel.View);
        var f = from is { } x ? new DateTimeOffset(x.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)) : DateTimeOffset.MinValue;
        var t = to is { } y ? new DateTimeOffset(y.AddDays(1).ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3)) : DateTimeOffset.MaxValue;
        var now = DateTimeOffset.UtcNow;
        switch (name)
        {
            case "pipeline":
            {
                var opps = await db.Set<CrmOpportunity>().Where(o => o.CreatedAt >= f && o.CreatedAt < t).ToListAsync();
                var users = await TradeNames.UsersAsync(db, opps.Select(o => o.OwnerUserId));
                var byStage = Enum.GetValues<OppStage>().Select(s => new
                {
                    stage = s, label = CrmRules.StageLabel(s), count = opps.Count(o => o.Stage == s), value = opps.Where(o => o.Stage == s).Sum(o => o.Value),
                    weighted = opps.Where(o => o.Stage == s).Sum(o => CrmRules.Weighted(o.Value, o.Probability, o.Stage)),
                }).ToList();
                var byOwner = opps.GroupBy(o => o.OwnerUserId).Select(g => new
                {
                    ownerId = g.Key, owner = TradeNames.Of(users, g.Key) ?? "بلا مسؤول", open = g.Count(o => !CrmRules.IsClosed(o.Stage)), openValue = g.Where(o => !CrmRules.IsClosed(o.Stage)).Sum(o => o.Value),
                    weighted = g.Where(o => !CrmRules.IsClosed(o.Stage)).Sum(o => CrmRules.Weighted(o.Value, o.Probability, o.Stage)), won = g.Count(o => o.Stage == OppStage.Won),
                    wonValue = g.Where(o => o.Stage == OppStage.Won).Sum(o => o.Value), lost = g.Count(o => o.Stage == OppStage.Lost),
                    winRate = CrmRules.WinRate(g.Count(o => o.Stage == OppStage.Won), g.Count(o => o.Stage == OppStage.Lost)),
                }).OrderByDescending(r => r.weighted).ToList();
                var open = opps.Where(o => !CrmRules.IsClosed(o.Stage)).ToList();
                return Ok(new { byStage, byOwner, totals = new { open = open.Count, value = open.Sum(o => o.Value), weighted = open.Sum(o => CrmRules.Weighted(o.Value, o.Probability, o.Stage)), wonValue = opps.Where(o => o.Stage == OppStage.Won).Sum(o => o.Value) } });
            }
            case "conversion":
            {
                var leads = await db.Set<CrmLead>().Where(l => l.CreatedAt >= f && l.CreatedAt < t).ToListAsync();
                var opps = await db.Set<CrmOpportunity>().Where(o => o.CreatedAt >= f && o.CreatedAt < t).ToListAsync();
                var lk = await TradeNames.LookupsAsync(db, leads.Select(l => l.SourceId));
                int Q(IEnumerable<CrmLead> l) => l.Count(x => x.Status is LeadStatus.Qualified or LeadStatus.Converted);
                var won = opps.Count(o => o.Stage == OppStage.Won); var lost = opps.Count(o => o.Stage == OppStage.Lost);
                return Ok(new
                {
                    funnel = new
                    {
                        leads = leads.Count, qualified = Q(leads), converted = leads.Count(l => l.Status == LeadStatus.Converted), disqualified = leads.Count(l => l.Status == LeadStatus.Disqualified),
                        qualifyRate = CrmRules.Rate(Q(leads), leads.Count), convertRate = CrmRules.Rate(leads.Count(l => l.Status == LeadStatus.Converted), leads.Count),
                        opportunities = opps.Count, won, lost, winRate = CrmRules.WinRate(won, lost),
                    },
                    bySource = leads.GroupBy(l => l.SourceId).Select(g => new
                    {
                        source = TradeNames.Of(lk, g.Key) ?? "بلا مصدر", leads = g.Count(), qualified = Q(g), converted = g.Count(x => x.Status == LeadStatus.Converted),
                        rate = CrmRules.Rate(g.Count(x => x.Status == LeadStatus.Converted), g.Count()),
                    }).OrderByDescending(r => r.leads),
                });
            }
            case "activities":
            {
                var acts = await db.Set<CrmActivity>().Where(a => (a.DueAt ?? a.CreatedAt) >= f && (a.DueAt ?? a.CreatedAt) < t).ToListAsync();
                var users = await TradeNames.UsersAsync(db, acts.Select(a => (Guid?)a.OwnerUserId));
                return Ok(new
                {
                    byUser = acts.GroupBy(a => a.OwnerUserId).Select(g => new
                    {
                        user = TradeNames.Of(users, g.Key) ?? "—", total = g.Count(), done = g.Count(a => a.Done), overdue = g.Count(a => !a.Done && a.DueAt < now),
                        calls = g.Count(a => a.Type == ActivityType.Call), visits = g.Count(a => a.Type == ActivityType.Visit), meetings = g.Count(a => a.Type == ActivityType.Meeting),
                        tasks = g.Count(a => a.Type == ActivityType.Task), followUps = g.Count(a => a.Type == ActivityType.FollowUp), emails = g.Count(a => a.Type == ActivityType.Email),
                    }).OrderByDescending(r => r.total),
                    byType = Enum.GetValues<ActivityType>().Select(ty => new { type = ty, label = CrmRules.ActivityLabel(ty), count = acts.Count(a => a.Type == ty), done = acts.Count(a => a.Type == ty && a.Done) }),
                });
            }
            case "lost":
            {
                var opps = await db.Set<CrmOpportunity>().Where(o => o.Stage == OppStage.Lost && (o.ClosedAt ?? o.CreatedAt) >= f && (o.ClosedAt ?? o.CreatedAt) < t).ToListAsync();
                var leads = await db.Set<CrmLead>().Where(l => l.Status == LeadStatus.Disqualified && l.CreatedAt >= f && l.CreatedAt < t).ToListAsync();
                var lk = await TradeNames.LookupsAsync(db, opps.Select(o => o.LostReasonId).Concat(leads.Select(l => l.LostReasonId)));
                return Ok(new
                {
                    reasons = opps.GroupBy(o => o.LostReasonId).Select(g => new { reason = TradeNames.Of(lk, g.Key) ?? "سبب غير مصنف", count = g.Count(), value = g.Sum(o => o.Value) })
                        .OrderByDescending(r => r.count),
                    leadReasons = leads.GroupBy(l => l.LostReasonId).Select(g => new { reason = TradeNames.Of(lk, g.Key) ?? "سبب غير مصنف", count = g.Count() }).OrderByDescending(r => r.count),
                    rows = opps.Select(o => new { o.Id, o.No, o.Title, o.Value, reason = TradeNames.Of(lk, o.LostReasonId), o.LostNote, o.ClosedAt }),
                });
            }
            case "segments":
            {
                var profiles = await db.Set<CrmProfile>().ToListAsync();
                var custCount = await db.Customers.CountAsync();
                var lk = await TradeNames.LookupsAsync(db, profiles.SelectMany(p => new[] { p.CategoryId, p.GradeId, p.SectorId, p.RegionId, p.GroupId }));
                var won = await db.Set<CrmOpportunity>().Where(o => o.Stage == OppStage.Won && o.CustomerId != null).GroupBy(o => o.CustomerId!.Value).Select(g => new { g.Key, v = g.Sum(x => x.Value) }).ToDictionaryAsync(x => x.Key, x => x.v);
                object By(Func<CrmProfile, Guid?> k) => profiles.GroupBy(k).Select(g => new { segment = TradeNames.Of(lk, g.Key) ?? "غير محدد", customers = g.Count(), wonValue = g.Sum(p => won.GetValueOrDefault(p.CustomerId)) }).OrderByDescending(r => r.customers).ToList();
                return Ok(new
                {
                    customers = custCount, profiled = profiles.Count, unprofiled = custCount - profiles.Count,
                    byCategory = By(p => p.CategoryId), byGrade = By(p => p.GradeId), bySector = By(p => p.SectorId), byRegion = By(p => p.RegionId), byGroup = By(p => p.GroupId),
                });
            }
            default:
            {
                var tickets = await db.Set<CrmTicket>().Where(x => x.OpenedAt >= f && x.OpenedAt < t).ToListAsync();
                var lk = await TradeNames.LookupsAsync(db, tickets.Select(x => x.CategoryId));
                return Ok(new
                {
                    byPriority = Enum.GetValues<TicketPriority>().Select(p => new
                    {
                        priority = p, label = CrmRules.PriorityLabel(p), total = tickets.Count(x => x.Priority == p), breached = tickets.Count(x => x.Priority == p && CrmRules.Breached(x.DueAt, x.ResolvedAt, now)),
                        open = tickets.Count(x => x.Priority == p && x.ResolvedAt == null),
                        avgHours = tickets.Where(x => x.Priority == p && x.ResolvedAt != null).Select(x => (x.ResolvedAt!.Value - x.OpenedAt).TotalHours).DefaultIfEmpty().Average() is var h && h > 0 ? Math.Round(h, 1) : (double?)null,
                    }),
                    byCategory = tickets.GroupBy(x => x.CategoryId).Select(g => new { category = TradeNames.Of(lk, g.Key) ?? "غير مصنف", total = g.Count(), breached = g.Count(x => CrmRules.Breached(x.DueAt, x.ResolvedAt, now)) }),
                });
            }
        }
    }
}
