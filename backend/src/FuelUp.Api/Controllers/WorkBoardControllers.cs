using System.Globalization;
using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Security;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace FuelUp.Api.Controllers;

public record OrderDocPolicyInput([MaxLength(10)] List<OrderDocRequirement> Required, bool Overridable);

/// <summary>
/// «لوحة عملي»: the caller's action items («يحتاج إجراء») and the fleet readiness list («جاهزية الإسناد»).
/// Every signed-in user has an inbox (it holds only what his permissions let him do or must follow); the readiness list is for the
/// readers of fleet readiness (operations, assignment, office truck file).
/// </summary>
[ApiController, Route("api/work"), Authorize]
public class WorkController(ActorAccessor actor, WorkService work, FuelUp.Api.Shell.NoticeService notices) : ControllerBase
{
    [HttpGet("inbox")]
    public async Task<IActionResult> Inbox([FromQuery, StringLength(40)] string? kind, [FromQuery] bool mine = false)
    {
        var a = await actor.GetAsync();
        var all = await work.InboxAsync(a);
        // The ERP steps of the notification centre (approvals in accounting, payroll, purchasing, warehouses…) are actions too: the inbox and
        // the bell list the same things. Only the computed kinds are taken (the user's own alert rows are already inbox items).
        var (erp, _) = await notices.ComputeAsync(a);
        all.AddRange(erp.Where(n => ShellRules.Kind(n.Kind) is not null).Select(n =>
        {
            var sev = n.Severity switch { "crit" => WorkRules.High, "warn" => WorkRules.Medium, _ => WorkRules.Low };
            return new WorkItem(n.Key, n.Kind, n.KindLabel, n.Title, n.Text, n.Module, Guid.Empty, "", n.Link,
                "أنت", null, "", null, n.Severity == "crit", sev, "act", null, [new WorkAction("open", "فتح", "link", n.Link)], n.At);
        }));
        var counts = all.GroupBy(i => i.Kind).ToDictionary(g => g.Key, g => new
        {
            label = ShellRules.Kind(g.Key)?.Label ?? WorkRules.Label(g.Key), total = g.Count(), act = g.Count(i => i.Relation == "act"), overdue = g.Count(i => i.Overdue && i.Relation == "act"),
        });
        var items = all.Where(i => (kind is null || i.Kind == kind) && (!mine || i.Relation == "act")).ToList();
        return Ok(new
        {
            total = all.Count, act = all.Count(i => i.Relation == "act"), follow = all.Count(i => i.Relation == "follow"), overdue = all.Count(i => i.Overdue && i.Relation == "act"),
            counts, items, at = DateTimeOffset.UtcNow,
        });
    }

    /// <summary>Trucks and drivers: ready or not, each cause with the record that fixes it, who fixes it and whether the caller can.</summary>
    [HttpGet("readiness")]
    public async Task<IActionResult> Readiness()
    {
        var a = await actor.GetAsync();
        if (!(a.Can(Section.Ops) || a.Can(Section.Assign) || (a.Can(Section.VehicleFile) && a.Role != Role.Driver))) throw new ForbiddenException();
        var (trucks, drivers) = await work.FleetAsync();
        object Row(WorkService.FleetRow r) => new
        {
            r.Kind, r.Id, r.Name, r.Sub, pairId = r.PairId, pair = r.PairName,
            ready = r.Blocks.Count == 0, available = r.Blocks.All(b => !b.Blocking) && r.Blocks.Count == 0,
            state = r.Blocks.Count == 0 ? "جاهز للإسناد" : r.Blocks.Any(b => b.Blocking) ? "غير جاهز" : "مشغول برحلة جارية",
            blocks = r.Blocks.Select(b => new { b.Code, b.Text, b.Overridable, b.Ref, b.RefId, b.Blocking, fixer = b.Fixer, fixLink = b.FixLink, fixLabel = b.FixLabel, canFix = WorkService.CanFix(a, b.Code) }),
            info = r.Info, link = r.Kind == "vehicle" ? $"/custody/truck/{r.Id}?tab=ready" : $"/trips?driver={r.Id}",
        };
        return Ok(new
        {
            trucks = trucks.Select(Row), drivers = drivers.Select(Row),
            summary = new
            {
                trucks = trucks.Count, trucksReady = trucks.Count(t => t.Blocks.Count == 0), trucksBlocked = trucks.Count(t => t.Blocks.Any(b => b.Blocking)), trucksBusy = trucks.Count(t => t.Blocks.Count > 0 && t.Blocks.All(b => !b.Blocking)),
                drivers = drivers.Count, driversReady = drivers.Count(t => t.Blocks.Count == 0), driversBlocked = drivers.Count(t => t.Blocks.Any(b => b.Blocking)),
            },
        });
    }
}

/// <summary>
/// Unified search (Ctrl/⌘+K): orders, trips, fill reports, trucks, drivers, customers, fleet documents, custody parts, site tanks, invoices and users,
/// each type only for callers allowed to open it, top results per type, inside the caller's company (explicit company filter and
/// row-level security). Arabic is folded the same way on both sides (<see cref="ArabicText"/>).
/// </summary>
[ApiController, Route("api/search"), Authorize]
public class SearchController(FuelUpDb db, ActorAccessor actor) : ControllerBase
{
    public record Hit(string Type, string TypeLabel, Guid Id, string Title, string? Subtitle, string Link);

    private async Task<List<Guid>> IdsAsync(string table, string[] cols, string pattern, int take, string? phoneSuffix = null)
    {
        // table and column names are constants of this class; the query text only travels as parameters
        var cond = string.Join(" OR ", cols.Select(c => $"translate(lower(coalesce({c}, '')), @f, @t) LIKE @p"));
        if (phoneSuffix != null) cond += " OR translate(coalesce(phone, ''), @f, @t) LIKE @ph";
        var sql = $"SELECT id AS \"Value\" FROM {table} WHERE company_id = @cid AND ({cond}) ORDER BY id LIMIT {take}";
        var ps = new List<object> { new NpgsqlParameter("f", ArabicText.SqlFrom), new NpgsqlParameter("t", ArabicText.SqlTo), new NpgsqlParameter("p", pattern), new NpgsqlParameter("cid", db.CurrentCompanyId!.Value) };
        if (phoneSuffix != null) ps.Add(new NpgsqlParameter("ph", "%" + phoneSuffix));
        return await db.Database.SqlQueryRaw<Guid>(sql, ps.ToArray()).ToListAsync();
    }

    [HttpGet]
    public async Task<IActionResult> Search([FromQuery, Required, StringLength(60)] string q, [FromQuery, Range(1, 20)] int take = 6)
    {
        var a = await actor.GetAsync();
        var norm = ArabicText.Normalize(q);
        if (norm.Length < 2) throw new DomainException("اكتب حرفين على الأقل.");
        var p = ArabicText.Contains(norm);
        var hits = new List<Hit>();
        var office = a.Role != Role.Driver;
        if (a.Can(Section.Ops))
        {
            var ids = await IdsAsync("customer_orders", ["no", "customer_ref", "customer_name", "site"], p, take);
            hits.AddRange((await db.Orders.AsNoTracking().Where(o => ids.Contains(o.Id)).OrderByDescending(o => o.CreatedAt).ToListAsync())
                .Select(o => new Hit("order", "طلبات العملاء", o.Id, o.No, $"{o.CustomerName} · {OrderRules.StatusLabel(o.Status)}" + (o.CustomerRef is null ? "" : $" · أمر الشراء {o.CustomerRef}"), $"/orders/{o.Id}")));
            ids = await IdsAsync("trips", ["no", "source_ref"], p, take);
            hits.AddRange((await db.Trips.AsNoTracking().Where(t => ids.Contains(t.Id)).OrderByDescending(t => t.CreatedAt).ToListAsync())
                .Select(t => new Hit("trip", "الرحلات", t.Id, t.No, $"{TripWorkflow.Label(t.Status)} · {t.Snapshot?.DriverName} · {t.Snapshot?.Plate}", $"/trips/{t.Id}")));
        }
        if (a.Can(Section.FillReports))
        {
            var ids = await IdsAsync("fill_reports", ["no", "trip_no", "plate", "driver_name"], p, take);
            hits.AddRange((await db.FillReports.AsNoTracking().Where(r => ids.Contains(r.Id)).OrderByDescending(r => r.StartedAt).ToListAsync())
                .Select(r => new Hit("fillreport", "تقارير التعبئة", r.Id, r.No, $"الرحلة {r.TripNo} · {r.DriverName} · {r.Plate}", $"/fill-reports/{r.Id}")));
        }
        var truckFile = a.Can(Section.Custody) || (a.Can(Section.VehicleFile) && office);
        if (a.Can(Section.Master) || a.Can(Section.Ops) || a.Can(Section.Assign) || truckFile)
        {
            var ids = await IdsAsync("vehicles", ["plate", "internal_no", "trailer_plate"], p, take);
            hits.AddRange((await db.Vehicles.AsNoTracking().Where(v => ids.Contains(v.Id)).OrderBy(v => v.Plate).ToListAsync())
                .Select(v => new Hit("vehicle", "المركبات", v.Id, v.Plate, string.Join(" · ", new[] { v.InternalNo, v.Make, v.Model, ReadinessRules.StatusLabel(v.Status) }.Where(x => !string.IsNullOrEmpty(x))),
                    truckFile ? $"/custody/truck/{v.Id}" : $"/trips?vehicle={v.Id}")));
        }
        if (a.Can(Section.Master) || a.Can(Section.Ops) || a.Can(Section.Assign))
        {
            var ids = await IdsAsync("drivers", ["name", "emp_no"], p, take, ArabicText.IsPhoneSuffix(norm) ? norm : null);
            hits.AddRange((await db.Drivers.AsNoTracking().Where(d => ids.Contains(d.Id)).OrderBy(d => d.Name).ToListAsync())
                .Select(d => new Hit("driver", "السائقون", d.Id, d.Name, string.Join(" · ", new[] { d.EmpNo, d.Phone is { Length: >= 4 } ph ? "…" + ph[^4..] : null }.Where(x => x != null)), a.Can(Section.Ops) ? $"/trips?driver={d.Id}" : "/assign")));
        }
        if (a.Can(Section.Master) || a.Can(Section.Ops))
        {
            var ids = await IdsAsync("customers", ["name", "site", "project"], p, take);
            hits.AddRange((await db.Customers.AsNoTracking().Where(c => ids.Contains(c.Id)).OrderBy(c => c.Name).ToListAsync())
                .Select(c => new Hit("customer", "العملاء والمواقع", c.Id, c.Name, string.Join(" · ", new[] { c.Project, c.Site }.Where(x => !string.IsNullOrEmpty(x))), a.Can(Section.Ops) ? $"/orders?q={Uri.EscapeDataString(c.Name)}" : "/master")));
        }
        if (DocumentService.CanSeeDates(a))
        {
            var ids = await IdsAsync("fleet_documents", ["number"], p, take);
            var docs = await db.Documents.AsNoTracking().Where(d => ids.Contains(d.Id)).ToListAsync();
            if (docs.Count > 0)
            {
                var types = await db.DocumentTypes.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Name);
                var owners = await new DocumentService(db).OwnerNamesAsync();
                hits.AddRange(docs.OrderBy(d => d.Expiry).Select(d => new Hit("document", "الوثائق", d.Id, $"«{types.GetValueOrDefault(d.TypeId)}» {d.Number}",
                    $"{DocumentService.OwnerLabel(d.OwnerKind, owners.GetValueOrDefault(d.OwnerId) ?? "")} · تنتهي {d.Expiry:yyyy-MM-dd}", $"/documents/{d.Id}")));
            }
        }
        if (a.Can(Section.Custody))
        {
            var ids = await IdsAsync("parts", ["internal_no", "serial"], p, take);
            var catIds = await IdsAsync("part_catalog", ["code", "name"], p, take);
            var parts = await db.Parts.AsNoTracking().Where(x => ids.Contains(x.Id) || catIds.Contains(x.CatalogId)).OrderBy(x => x.InternalNo).Take(take).ToListAsync();
            var names = await db.PartCatalog.AsNoTracking().ToDictionaryAsync(c => c.Id, c => new { c.Name, c.Code });
            hits.AddRange(parts.Select(x => new Hit("part", "قطع الغيار والعُهد", x.Id, x.InternalNo, $"{names.GetValueOrDefault(x.CatalogId)?.Name} ({names.GetValueOrDefault(x.CatalogId)?.Code})" + (x.Serial is null ? "" : $" · {x.Serial}") + (x.HolderRef is null ? "" : $" · عهدة {x.HolderRef}"), $"/custody/part/{x.Id}")));
        }
        if (a.Can(Section.Sites))
        {
            // sites (customers with tanks) and their tanks: «تشغيل الموقع»
            var ids = await IdsAsync("site_tanks", ["name", "sensor_id"], p, take);
            var siteIds = await IdsAsync("customers", ["name", "site", "project"], p, take * 3);
            var tanks = await db.SiteTanks.AsNoTracking().Where(t => ids.Contains(t.Id) || siteIds.Contains(t.CustomerId)).OrderBy(t => t.Name).Take(take * 2).ToListAsync();
            var cids = tanks.Select(t => t.CustomerId).Distinct().ToList();
            var custs = await db.Customers.AsNoTracking().Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
            hits.AddRange(tanks.Where(t => custs.ContainsKey(t.CustomerId)).Take(take).Select(t => new Hit("tank", "المواقع والخزانات", t.Id, $"«{t.Name}» — {custs[t.CustomerId].Site ?? custs[t.CustomerId].Name}",
                $"{custs[t.CustomerId].Name} · الرصيد {t.Balance.ToString("#,0", CultureInfo.InvariantCulture)} من {t.Capacity.ToString("#,0", CultureInfo.InvariantCulture)} · حد الأمان {t.SafetyLevel.ToString("#,0", CultureInfo.InvariantCulture)}" + (t.IsActive ? "" : " · موقوف"),
                $"/sites/{t.CustomerId}")));
        }
        if (a.Can(Section.Costs))
        {
            var ids = await IdsAsync("invoices", ["no", "customer_name"], p, take);
            var invs = await db.Invoices.AsNoTracking().Where(i => ids.Contains(i.Id)).OrderByDescending(i => i.CreatedAt).ToListAsync();
            var oids = invs.Where(i => i.OrderId != null).Select(i => i.OrderId!.Value).Distinct().ToList();
            var onos = await db.Orders.AsNoTracking().Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
            var cids = invs.Where(i => i.CertificateId != null).Select(i => i.CertificateId!.Value).ToList();
            var cnos = await db.Certificates.AsNoTracking().Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.No);
            hits.AddRange(invs.Select(i => new Hit("invoice", "الفواتير", i.Id, i.No,
                $"{i.CustomerName} · {(i.CertificateId is { } ci ? $"المستخلص {cnos.GetValueOrDefault(ci)}" : $"الطلب {(i.OrderId is { } oi ? onos.GetValueOrDefault(oi) : null)}")} · {(i.Status == InvoiceStatus.Draft ? "مسودة" : "صادرة")} · {i.Total.ToString("#,0.00", CultureInfo.InvariantCulture)} {i.Currency}",
                i.CertificateId is { } c2 ? $"/projects/certificates/{c2}" : $"/orders/{i.OrderId}/reconciliation")));
        }
        if (a.Can(Section.Users))
        {
            var ids = await IdsAsync("users", ["username", "display_name"], p, take);
            hits.AddRange((await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).OrderBy(u => u.Username).ToListAsync())
                .Select(u => new Hit("user", "المستخدمون", u.Id, u.DisplayName, $"{u.Username}{(u.IsActive ? "" : " · معطل")}", "/users")));
        }
        return Ok(new { q, normalized = norm, total = hits.Count, groups = hits.GroupBy(h => h.Type).Select(g => new { type = g.Key, label = g.First().TypeLabel, items = g }) });
    }
}

/// <summary>
/// «مستندات الطلب»: the customer's purchase order (and any other document the company requires) attached to the order.
/// Read with Ops:View, attach with Ops:Edit. When the last missing required document is attached, the order goes to the
/// dispatchers («جاهز للإسناد») and they are notified.
/// </summary>
[ApiController, Route("api/orders"), Authorize]
public class OrderDocumentsController(FuelUpDb db, ActorAccessor actor, FileStore store, SecurityEvents events, AuditWriter audit, OrderService orders, TripService trips) : ControllerBase
{
    private async Task<object> StateAsync(CustomerOrder o)
    {
        var policy = await OrderDocs.PolicyAsync(db);
        var files = await db.Attachments.AsNoTracking().Where(x => x.OwnerType == OrderDocs.OwnerType && x.OwnerId == o.Id).OrderBy(x => x.UploadedAt).ToListAsync();
        var uids = files.Select(f => f.ByUserId).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => uids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var codes = files.Select(f => f.Kind).ToList();
        var missing = policy.Missing(o.Type, o.CreatedAt, codes);
        object F(Attachment f) => new { f.Id, code = f.Kind, f.FileName, f.ContentType, f.Size, f.UploadedAt, by = names.GetValueOrDefault(f.ByUserId) };
        return new
        {
            orderId = o.Id, orderNo = o.No, applies = policy.Applies(o.CreatedAt), overridable = policy.Overridable,
            required = policy.For(o.Type).Select(r => new { r.Code, r.Name, present = codes.Contains(r.Code), files = files.Where(f => f.Kind == r.Code).Select(F) }),
            others = files.Where(f => policy.For(o.Type).All(r => r.Code != f.Kind)).Select(F),
            missing = missing.Select(m => new { m.Code, m.Name }), blocked = missing.Count > 0,
            message = missing.Count > 0 ? $"ناقص مستند: {OrderDocPolicy.MissingText(missing)} — لا يمكن إسناد الطلب قبل إرفاقه." : null,
        };
    }

    [HttpGet("{id:guid}/documents")]
    public async Task<IActionResult> List(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.View);
        return Ok(await StateAsync(await orders.GetAsync(id)));
    }

    [HttpPost("{id:guid}/documents"), RequestSizeLimit(AttachmentsController.MaxBytes + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = AttachmentsController.MaxBytes + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Upload(Guid id, [FromForm] IFormFile file, [FromForm, Required, RegularExpression("^[a-z0-9-]{2,30}$")] string code)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.Edit);
        var o = await orders.GetAsync(id);
        if (o.Status == OrderStatus.Cancelled) throw new DomainException("لا يمكن إرفاق مستند لطلب ملغى.");
        var policy = await OrderDocs.PolicyAsync(db);
        var req = policy.Required.FirstOrDefault(r => r.Code == code);
        if (req is null && code != OrderDocs.Other) throw new DomainException("نوع المستند غير معروف.");
        if (file.Length == 0 || file.Length > AttachmentsController.MaxBytes) throw new DomainException("حجم الملف يجب ألا يتجاوز 10 ميجابايت.");
        await using var ms = new MemoryStream();
        await file.CopyToAsync(ms, HttpContext.RequestAborted);
        var bytes = ms.ToArray();
        if (FileSignatures.Detect(bytes) is not var (contentType, ext))
        {
            await events.RecordAsync("upload.rejected", Severity.Medium, "رُفض ملف مرفوع لأن محتواه ليس صورة أو PDF.", a.CompanyId, a.UserId);
            throw new DomainException("نوع الملف غير مدعوم. المسموح: صور JPEG/PNG/WebP/HEIC أو PDF.");
        }
        var before = policy.Missing(o.Type, o.CreatedAt, await OrderDocs.CodesAsync(db, o.Id));
        var (path, sha) = await store.SaveAsync(bytes, ext, HttpContext.RequestAborted);
        var safeName = new string(Path.GetFileName(file.FileName ?? "").Where(ch => !char.IsControl(ch) && ch is not ('<' or '>' or '"' or '\\' or '/')).Take(100).ToArray());
        db.Attachments.Add(new Attachment
        {
            OwnerType = OrderDocs.OwnerType, OwnerId = o.Id, Kind = code, FileName = safeName, ContentType = contentType, Size = bytes.Length, Sha256 = sha, StoragePath = path,
            UploadedAt = DateTimeOffset.UtcNow, FromGallery = true, ByUserId = a.UserId,
        });
        var label = req?.Name ?? "مستند آخر";
        audit.Write(a, "order", o.Id, "إرفاق مستند", $"«{label}» · {safeName}");
        await db.SaveChangesAsync();
        var after = policy.Missing(o.Type, o.CreatedAt, await OrderDocs.CodesAsync(db, o.Id));
        if (before.Count > 0 && after.Count == 0 && OrderRules.IsOpen(o.Status))
        {
            var list = await db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Where(t => t.OrderId == o.Id).ToListAsync();
            var totals = OrderService.Totals(o, list, await trips.ToleranceAsync());
            if (totals.ToDispatch > 0)
            {
                await WorkNotify.ToEditorsAsync(db, Section.Ops, a.UserId, $"الطلب {o.No} جاهز للإسناد: أُرفق «{label}» ({o.CustomerName}، متبقٍ {totals.ToDispatch:#,0} لتر)", $"/dispatch?order={o.Id}");
                audit.Write(a, "order", o.Id, "جاهز للإسناد", $"اكتملت المستندات المطلوبة ({label})");
                await db.SaveChangesAsync();
            }
        }
        return Ok(await StateAsync(o));
    }

    [HttpGet("{id:guid}/documents/{fileId:guid}")]
    public async Task<IActionResult> Download(Guid id, Guid fileId)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.View);
        var att = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == fileId && x.OwnerType == OrderDocs.OwnerType && x.OwnerId == id) ?? throw new NotFoundException("الملف");
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        var inline = att.ContentType.StartsWith("image/");
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType, inline ? null : $"{att.Id:N}{Path.GetExtension(att.StoragePath)}");
    }
}

/// <summary>«المستندات المطلوبة على الطلب»: read by operations, changed by master-data editors (audited).</summary>
[ApiController, Route("api/order-docs"), Authorize]
public class OrderDocPolicyController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    [HttpGet("policy")]
    public async Task<IActionResult> Get()
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.View);
        return Ok(await OrderDocs.PolicyAsync(db));
    }

    [HttpPut("policy")]
    public async Task<IActionResult> Put(OrderDocPolicyInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Master, PermissionLevel.Edit);
        var old = await OrderDocs.PolicyAsync(db);
        var next = old with { Required = (i.Required ?? []).Select(r => r with { Name = r.Name.Trim(), Types = r.Types.Distinct().ToList() }).ToList(), Overridable = i.Overridable };
        if (OrderDocPolicy.Problem(next) is { } problem) throw new DomainException(problem);
        var s = await db.Settings.FirstOrDefaultAsync(x => x.Key == OrderDocPolicy.Key);
        if (s is null) db.Settings.Add(new Setting { Key = OrderDocPolicy.Key, Value = next.ToJson() }); else s.Value = next.ToJson();
        audit.Write(a, "settings", Guid.Empty, "المستندات المطلوبة على الطلب", null, old.ToJson(), next.ToJson());
        await db.SaveChangesAsync();
        return Ok(next);
    }
}
