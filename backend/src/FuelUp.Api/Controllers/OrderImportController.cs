using System.ComponentModel.DataAnnotations;
using System.Globalization;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record ImportRowFix(int Row, Guid? CustomerId, bool? Skip);
public record ImportRowsInput([Required, MaxLength(OrderImportRules.MaxRows)] List<ImportRowFix> Rows);
public record ImportConfirmInput(OrderType Type = OrderType.Transport, OrderPriority Priority = OrderPriority.Scheduled);

/// <summary>
/// «استيراد الطلبات»: an .xlsx of orders (site, product, quantity, requested date, PO, notes) is read into a draft batch; every row is checked
/// (site matched by code / name / «name — site» / address, product, quantity &gt; 0, date, a PO that already has an open order or repeats in the file)
/// and shown as سليم / تنبيه / خطأ. The reviewer fixes the site of a row or leaves it out; confirming creates the orders through
/// <see cref="OrderService"/>, one per row, tagged with the batch. Confirming again (or twice at once) creates nothing new: the batch row is locked
/// and each (batch, row) can hold one order only (unique index). Ops: View reads, Ops: Edit uploads and confirms.
/// </summary>
[ApiController, Route("api/order-imports"), Module(Modules.OrderImport)]
public class OrderImportController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, OrderService orders) : ControllerBase
{
    private const long MaxFile = 2 * 1024 * 1024;

    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.View);
        var rows = await db.OrderImports.OrderByDescending(b => b.CreatedAt).Take(ExportMode.Cap(HttpContext, 100)).ToListAsync();
        var names = await Names(rows.Select(b => b.CreatedBy));
        return Ok(rows.Select(b => new
        {
            b.Id, b.No, b.FileName, status = b.Status, statusLabel = b.Status == ImportBatchStatus.Confirmed ? "مؤكدة" : "قيد المراجعة", b.CreatedAt, by = names.GetValueOrDefault(b.CreatedBy),
            b.ConfirmedAt, counts = Counts(b),
        }));
    }

    /// <summary>The template: the six columns with an example row, and a second sheet listing the sites (code, name, address) and known products.</summary>
    [HttpGet("template")]
    public async Task<IActionResult> Template()
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.View);
        var sites = await db.Customers.OrderBy(c => c.Name).ToListAsync();
        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("الطلبات"); ws.RightToLeft = true;
        for (var k = 0; k < OrderImportRules.Headers.Length; k++) ws.Cell(1, k + 1).Value = OrderImportRules.Headers[k];
        var ex = sites.FirstOrDefault();
        ws.Cell(2, 1).Value = ex is null ? "اسم الموقع أو رمزه" : ex.Code ?? ex.Name;
        ws.Cell(2, 2).Value = "ديزل";
        ws.Cell(2, 3).Value = 10000;
        ws.Cell(2, 4).Value = Ksa.Day(DateTimeOffset.UtcNow).AddDays(2).ToDateTime(TimeOnly.MinValue);
        ws.Cell(2, 4).Style.DateFormat.Format = "yyyy-mm-dd";
        ws.Cell(2, 5).Value = "PO-0001";
        ws.Cell(2, 6).Value = "مثال — احذف هذا الصف";
        ws.Row(1).Style.Font.Bold = true; ws.Row(1).Style.Fill.BackgroundColor = XLColor.FromHtml("#E8EEF7");
        ws.Column(4).Style.DateFormat.Format = "yyyy-mm-dd";
        ws.Columns(1, 6).Width = 22;
        var s2 = wb.AddWorksheet("المواقع"); s2.RightToLeft = true;
        string[] h = ["الرمز", "اسم العميل / الموقع", "عنوان الموقع", "المشروع"];
        for (var k = 0; k < h.Length; k++) s2.Cell(1, k + 1).Value = h[k];
        var n = 2;
        foreach (var c in sites) { s2.Cell(n, 1).Value = c.Code ?? ""; s2.Cell(n, 2).Value = c.Name; s2.Cell(n, 3).Value = c.Site; s2.Cell(n, 4).Value = c.Project ?? ""; n++; }
        s2.Cell(1, 6).Value = "المنتجات المعروفة";
        for (var k = 0; k < OrderImportRules.KnownProducts.Length; k++) s2.Cell(k + 2, 6).Value = OrderImportRules.KnownProducts[k];
        s2.Row(1).Style.Font.Bold = true; s2.Columns().AdjustToContents();
        await using var ms = new MemoryStream(); wb.SaveAs(ms);
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "orders-import-template.xlsx");
    }

    [HttpPost, RequestSizeLimit(MaxFile + 64 * 1024), RequestFormLimits(MultipartBodyLengthLimit = MaxFile + 64 * 1024), EnableRateLimiting("upload")]
    public async Task<IActionResult> Upload([FromForm] IFormFile file)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.Edit);
        if (file is null || file.Length == 0) throw new DomainException("اختر ملف Excel.");
        if (file.Length > MaxFile) throw new DomainException("حجم الملف أكبر من 2 ميجابايت.");
        if (!file.FileName.EndsWith(".xlsx", StringComparison.OrdinalIgnoreCase)) throw new DomainException("الملف يجب أن يكون Excel بصيغة ‎.xlsx (استخدم القالب).");
        List<OrderImportRow> rows;
        try
        {
            await using var s = file.OpenReadStream();
            using var ms = new MemoryStream(); await s.CopyToAsync(ms); ms.Position = 0;
            using var wb = new XLWorkbook(ms);
            rows = Read(wb.Worksheets.First());
        }
        catch (DomainException) { throw; }
        catch (Exception) { throw new DomainException("تعذّرت قراءة الملف. تأكد أنه ملف Excel صالح بصيغة ‎.xlsx."); }
        if (rows.Count == 0) throw new DomainException("الملف لا يحوي صفوف طلبات تحت صف العناوين.");
        var b = new OrderImportBatch { No = await DocNumbers.NextAsync(db, "IMP"), FileName = Path.GetFileName(file.FileName)[..Math.Min(120, Path.GetFileName(file.FileName).Length)], Rows = rows, CreatedBy = a.UserId };
        await ValidateAsync(b);
        db.OrderImports.Add(b);
        var c = Counts(b);
        audit.Write(a, "order-import", b.Id, "رفع ملف طلبات", $"{b.No} · {b.FileName} · {c.total} صف (سليم {c.ok} · تنبيه {c.warning} · خطأ {c.error})");
        await db.SaveChangesAsync();
        return Ok(await View(a, b));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.View);
        var b = await Find(id);
        if (b.Status == ImportBatchStatus.Draft) await ValidateAsync(b);   // open orders and sites may have changed since the upload
        return Ok(await View(a, b));
    }

    /// <summary>Review fixes: the site of a row (picked from the candidates or any site) and leaving a row out. Only while the batch is a draft.</summary>
    [HttpPut("{id:guid}/rows")]
    public async Task<IActionResult> Fix(Guid id, ImportRowsInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.Edit);
        var b = await Find(id);
        if (b.Status != ImportBatchStatus.Draft) throw new DomainException("الدفعة مؤكدة؛ لا تُعدَّل صفوفها.");
        var rows = b.Rows.Select(Clone).ToList();
        foreach (var f in i.Rows)
        {
            var r = rows.FirstOrDefault(x => x.Row == f.Row) ?? throw new NotFoundException($"الصف {f.Row}");
            if (f.CustomerId is { } cid)
            {
                var c = await db.Customers.FirstOrDefaultAsync(x => x.Id == cid) ?? throw new NotFoundException("الموقع");
                (r.CustomerId, r.CustomerName, r.MatchedBy) = (c.Id, c.Name, "user");
                audit.Write(a, "order-import", b.Id, "تصحيح موقع صف", $"{b.No} · الصف {r.Row}: «{r.SiteText}» ← {c.Name}");
            }
            if (f.Skip is { } skip && skip != r.Skip)
            {
                r.Skip = skip;
                audit.Write(a, "order-import", b.Id, skip ? "استبعاد صف" : "إعادة صف", $"{b.No} · الصف {r.Row}");
            }
        }
        b.Rows = rows;
        await ValidateAsync(b);
        await db.SaveChangesAsync();
        return Ok(await View(a, b));
    }

    /// <summary>Creates one order per row that is not left out (warnings allowed, errors refuse the batch). Idempotent.</summary>
    [HttpPost("{id:guid}/confirm")]
    public async Task<IActionResult> Confirm(Guid id, ImportConfirmInput? i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM order_import_batches WHERE id = {id} FOR UPDATE");
        var b = await Find(id);
        await db.Entry(b).ReloadAsync();   // after the lock: a confirmation that just finished is seen
        if (b.Status == ImportBatchStatus.Confirmed) { if (tx != null) await tx.CommitAsync(); return Ok(await View(a, b, created: 0)); }
        await ValidateAsync(b);
        var bad = b.Rows.Where(r => !r.Skip && r.State == ImportRowState.Error).ToList();
        if (bad.Count > 0) throw new DomainException($"صحّح الأخطاء أو استبعد الصفوف قبل التأكيد: {string.Join("، ", bad.Select(r => r.Row))}.");
        var take = b.Rows.Where(r => !r.Skip).ToList();
        if (take.Count == 0) throw new DomainException("لا توجد صفوف للإنشاء (كل الصفوف مستبعدة).");
        (b.Type, b.Priority) = (i?.Type ?? OrderType.Transport, i?.Priority ?? OrderPriority.Scheduled);
        var rows = b.Rows.Select(Clone).ToList();
        var existing = await db.Orders.Where(o => o.ImportBatchId == b.Id).ToDictionaryAsync(o => o.ImportRow ?? 0, o => o.Id);
        var created = 0;
        foreach (var r in rows.Where(r => !r.Skip))
        {
            if (existing.TryGetValue(r.Row, out var oid)) { r.OrderId = oid; continue; }
            DateTimeOffset? from = r.RequestedDate is { } d ? KsaPeriod.Start(d) : null, to = r.RequestedDate is { } d2 ? KsaPeriod.Start(d2.AddDays(1)).AddMinutes(-1) : null;
            var notes = string.Join(" — ", new[] { r.Notes, $"من دفعة الاستيراد {b.No} (الصف {r.Row})" }.Where(x => !string.IsNullOrWhiteSpace(x)));
            var o = await orders.CreateAsync(a, new CreateOrderInput(r.CustomerId!.Value, b.Type, r.Product, r.Qty!.Value, b.Priority, from, to, r.Po, notes[..Math.Min(1000, notes.Length)], null, null));
            (o.ImportBatchId, o.ImportRow) = (b.Id, r.Row);
            r.OrderId = o.Id;
            created++;
        }
        (b.Rows, b.Status, b.ConfirmedAt, b.ConfirmedBy) = (rows, ImportBatchStatus.Confirmed, DateTimeOffset.UtcNow, a.UserId);
        audit.Write(a, "order-import", b.Id, "تأكيد دفعة الاستيراد", $"{b.No} · أُنشئ {created} طلب · {OrderRules.TypeLabel(b.Type)} · {OrderRules.PriorityLabel(b.Priority)}");
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return Ok(await View(a, b, created));
    }

    private async Task<OrderImportBatch> Find(Guid id) => await db.OrderImports.FirstOrDefaultAsync(b => b.Id == id) ?? throw new NotFoundException("دفعة الاستيراد");

    private static OrderImportRow Clone(OrderImportRow r) => System.Text.Json.JsonSerializer.Deserialize<OrderImportRow>(System.Text.Json.JsonSerializer.Serialize(r))!;

    // ───────────── reading ─────────────

    /// <summary>Columns found by their header (Arabic or English), else by position; reading stops at the first fully empty row.</summary>
    private static List<OrderImportRow> Read(IXLWorksheet ws)
    {
        var last = ws.LastColumnUsed()?.ColumnNumber() ?? 0;
        int? Col(params string[] names)
        {
            for (var c = 1; c <= last; c++)
            {
                var h = OrderImportRules.Key(ws.Cell(1, c).GetString());
                if (names.Any(n => h.Contains(OrderImportRules.Key(n)))) return c;
            }
            return null;
        }
        var cSite = Col("الموقع", "العميل", "site", "customer") ?? 1;
        var cProd = Col("المنتج", "product") ?? 2;
        var cQty = Col("الكمية", "qty", "quantity") ?? 3;
        var cDate = Col("تاريخ", "date") ?? 4;
        var cPo = Col("أمر الشراء", "po") ?? 5;
        var cNotes = Col("ملاحظات", "notes") ?? 6;
        var rows = new List<OrderImportRow>();
        var lastRow = ws.LastRowUsed()?.RowNumber() ?? 1;
        for (var n = 2; n <= lastRow; n++)
        {
            var cells = new[] { cSite, cProd, cQty, cDate, cPo, cNotes }.Select(c => ws.Cell(n, c)).ToArray();
            if (cells.All(c => c.IsEmpty() || string.IsNullOrWhiteSpace(c.GetString()))) continue;
            if (rows.Count >= OrderImportRules.MaxRows) throw new DomainException($"الملف أكبر من {OrderImportRules.MaxRows} صف. قسّمه إلى أكثر من ملف.");
            var r = new OrderImportRow { Row = n, SiteText = Text(cells[0], 200), Product = Text(cells[1], 40), Po = Opt(Text(cells[4], 60)), Notes = Opt(Text(cells[5], 900)) };
            var q = cells[2];
            if (q.DataType == XLDataType.Number) r.Qty = Math.Round((decimal)q.GetDouble(), 2);
            else if (!q.IsEmpty())
            {
                var t = q.GetString().Replace(",", "").Trim();
                if (decimal.TryParse(t, NumberStyles.Number, CultureInfo.InvariantCulture, out var v)) r.Qty = v; else r.QtyText = t[..Math.Min(40, t.Length)];
            }
            var d = cells[3];
            if (d.DataType == XLDataType.DateTime) r.RequestedDate = DateOnly.FromDateTime(d.GetDateTime());
            else if (d.DataType == XLDataType.Number) { try { r.RequestedDate = DateOnly.FromDateTime(DateTime.FromOADate(d.GetDouble())); } catch (ArgumentException) { r.DateText = d.GetString(); } }
            else if (!d.IsEmpty())
            {
                var t = d.GetString().Trim();
                if (OrderImportRules.ParseDate(t) is { } pd) r.RequestedDate = pd; else r.DateText = t[..Math.Min(40, t.Length)];
            }
            rows.Add(r);
        }
        return rows;
    }

    private static string Text(IXLCell c, int max) { var s = c.GetFormattedString().Trim(); return s.Length > max ? s[..max] : s; }
    private static string? Opt(string s) => string.IsNullOrWhiteSpace(s) ? null : s;

    // ───────────── checks ─────────────

    private async Task ValidateAsync(OrderImportBatch b)
    {
        var sites = await db.Customers.ToListAsync();
        var byId = sites.ToDictionary(s => s.Id);
        var pos = b.Rows.Where(r => r.Po != null).Select(r => r.Po!).Distinct().ToList();
        var openSet = new[] { OrderStatus.New, OrderStatus.Planned, OrderStatus.InProgress };
        var dupes = await db.Orders.Where(o => o.CustomerRef != null && pos.Contains(o.CustomerRef) && openSet.Contains(o.Status) && o.ImportBatchId != b.Id)
            .Select(o => new { o.No, o.CustomerRef, o.CustomerId }).ToListAsync();
        var used = await db.Orders.Select(o => o.Product).Distinct().ToListAsync();
        var known = new HashSet<string>(OrderImportRules.KnownProducts.Concat(used).Select(OrderImportRules.Key));
        var tankProducts = (await db.SiteTanks.Where(t => t.IsActive).Select(t => new { t.CustomerId, t.Product }).ToListAsync()).ToLookup(t => t.CustomerId, t => OrderImportRules.Key(t.Product));
        var today = Ksa.Day(DateTimeOffset.UtcNow);
        var rows = b.Rows.Select(Clone).ToList();
        foreach (var r in rows)
        {
            r.Messages = []; r.Candidates = [];
            var errors = new List<string>(); var warnings = new List<string>();
            // site
            if (r.MatchedBy == "user" && r.CustomerId is { } picked && byId.TryGetValue(picked, out var pc)) r.CustomerName = pc.Name;
            else
            {
                (r.CustomerId, r.CustomerName, r.MatchedBy) = (null, null, null);
                var key = OrderImportRules.Key(r.SiteText);
                if (key.Length == 0) errors.Add("اسم الموقع فارغ.");
                else
                {
                    List<Customer> hit;
                    string how;
                    if ((hit = sites.Where(s => s.Code != null && OrderImportRules.Key(s.Code) == key).ToList()).Count > 0) how = "code";
                    else if ((hit = sites.Where(s => Combo(s).Contains(Flat(key))).ToList()).Count > 0) how = "name";
                    else if ((hit = sites.Where(s => OrderImportRules.Key(s.Name) == key).ToList()).Count > 0) how = "name";
                    else if ((hit = sites.Where(s => OrderImportRules.Key(s.Site) == key).ToList()).Count > 0) how = "site";
                    else how = "";
                    if (hit.Count == 1) (r.CustomerId, r.CustomerName, r.MatchedBy) = (hit[0].Id, hit[0].Name, how);
                    else if (hit.Count > 1) { r.Candidates = hit.Select(s => s.Id).ToList(); errors.Add($"«{r.SiteText}» يطابق {hit.Count} مواقع؛ اختر الموقع الصحيح."); }
                    else
                    {
                        r.Candidates = sites.Where(s => OrderImportRules.Key(s.Name).Contains(key) || key.Contains(OrderImportRules.Key(s.Name))).Take(5).Select(s => s.Id).ToList();
                        errors.Add($"لم يُعثر على موقع باسم أو رمز «{r.SiteText}»؛ اختر الموقع.");
                    }
                }
            }
            // product
            var pk = OrderImportRules.Key(r.Product);
            if (pk.Length == 0) errors.Add("المنتج فارغ.");
            else
            {
                if (!known.Contains(pk)) warnings.Add($"منتج غير معروف «{r.Product}».");
                if (r.CustomerId is { } cid && tankProducts[cid].Any() && !tankProducts[cid].Contains(pk)) warnings.Add($"لا يوجد خزان «{r.Product}» في الموقع.");
            }
            // quantity
            if (r.Qty is null) errors.Add(r.QtyText is null ? "الكمية فارغة." : $"الكمية «{r.QtyText}» ليست رقمًا.");
            else if (r.Qty <= 0) errors.Add("الكمية يجب أن تكون أكبر من صفر.");
            else if (r.Qty > 10_000_000) errors.Add("الكمية أكبر من الحد المسموح.");
            else if (r.Qty > 200_000) warnings.Add("كمية كبيرة لطلب واحد؛ تحقق منها.");
            // date
            if (r.DateText != null) errors.Add($"التاريخ «{r.DateText}» غير مفهوم (اكتب yyyy-mm-dd).");
            else if (r.RequestedDate is { } d && d < today) warnings.Add("تاريخ التسليم المطلوب مضى.");
            // duplicates by PO
            if (r.Po is { } po)
            {
                var same = dupes.Where(o => o.CustomerRef == po && (r.CustomerId is null || o.CustomerId == r.CustomerId)).Select(o => o.No).ToList();
                if (same.Count > 0) warnings.Add($"مكرر: أمر الشراء {po} له طلب مفتوح {string.Join("، ", same)}.");
                var twin = rows.FirstOrDefault(x => x.Row < r.Row && x.Po == po && (x.CustomerId == r.CustomerId || OrderImportRules.Key(x.SiteText) == OrderImportRules.Key(r.SiteText)));
                if (twin != null) warnings.Add($"مكرر في الملف: أمر الشراء نفسه في الصف {twin.Row}.");
            }
            r.Messages = [.. errors, .. warnings];
            r.State = errors.Count > 0 ? ImportRowState.Error : warnings.Count > 0 ? ImportRowState.Warning : ImportRowState.Ok;
        }
        b.Rows = rows;
    }

    private static string Flat(string key) => key.Replace(" - ", "-").Replace(" -", "-").Replace("- ", "-");
    /// <summary>«name — site», «name - site» and «name site» of a customer, normalised.</summary>
    private static HashSet<string> Combo(Customer s)
    {
        var n = OrderImportRules.Key(s.Name); var t = OrderImportRules.Key(s.Site);
        return [Flat($"{n} - {t}"), Flat($"{n} {t}"), Flat($"{n}, {t}"), Flat($"{n}، {t}")];
    }

    public record ImportCounts(int total, int ok, int warning, int error, int skipped, int created, decimal qty);

    private static ImportCounts Counts(OrderImportBatch b) => new(
        b.Rows.Count, b.Rows.Count(r => !r.Skip && r.State == ImportRowState.Ok), b.Rows.Count(r => !r.Skip && r.State == ImportRowState.Warning),
        b.Rows.Count(r => !r.Skip && r.State == ImportRowState.Error), b.Rows.Count(r => r.Skip), b.Rows.Count(r => r.OrderId != null),
        b.Rows.Where(r => !r.Skip && r.Qty > 0).Sum(r => r.Qty ?? 0));

    private async Task<Dictionary<Guid, string>> Names(IEnumerable<Guid> ids)
    {
        var l = ids.Distinct().ToList();
        return await db.Users.Where(u => l.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
    }

    private async Task<object> View(Actor a, OrderImportBatch b, int? created = null)
    {
        var ids = b.Rows.SelectMany(r => r.Candidates.Append(r.CustomerId ?? Guid.Empty)).Where(x => x != Guid.Empty).Distinct().ToList();
        var sites = await db.Customers.Where(c => ids.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var made = await db.Orders.Where(o => o.ImportBatchId == b.Id).OrderBy(o => o.ImportRow).ToListAsync();
        var names = await Names(new[] { b.CreatedBy }.Concat(b.ConfirmedBy is { } x ? [x] : []));
        return new
        {
            b.Id, b.No, b.FileName, status = b.Status, statusLabel = b.Status == ImportBatchStatus.Confirmed ? "مؤكدة" : "قيد المراجعة",
            type = b.Type, typeLabel = OrderRules.TypeLabel(b.Type), priority = b.Priority, priorityLabel = OrderRules.PriorityLabel(b.Priority),
            b.CreatedAt, createdBy = names.GetValueOrDefault(b.CreatedBy), b.ConfirmedAt, confirmedBy = b.ConfirmedBy is { } cb ? names.GetValueOrDefault(cb) : null,
            counts = Counts(b), created, canEdit = a.Can(Section.Ops, PermissionLevel.Edit) && b.Status == ImportBatchStatus.Draft,
            rows = b.Rows.OrderBy(r => r.Row).Select(r => new
            {
                r.Row, r.SiteText, r.Product, r.Qty, qtyText = r.QtyText, r.RequestedDate, r.DateText, r.Po, r.Notes, r.CustomerId, r.CustomerName, r.MatchedBy,
                matchedLabel = r.MatchedBy switch { "code" => "بالرمز", "name" => "بالاسم", "site" => "بعنوان الموقع", "user" => "اختيار يدوي", _ => null },
                site = r.CustomerId is { } c && sites.TryGetValue(c, out var s) ? new { s.Id, s.Code, s.Name, s.Site } : null,
                candidates = r.Candidates.Where(sites.ContainsKey).Select(id => new { sites[id].Id, sites[id].Code, sites[id].Name, sites[id].Site }),
                r.Skip, state = r.State, stateLabel = OrderImportRules.StateLabel(r.State), r.Messages, r.OrderId,
                orderNo = made.FirstOrDefault(o => o.Id == r.OrderId)?.No,
            }),
            orders = made.Select(o => new { o.Id, o.No, o.CustomerName, o.Site, o.Product, o.QtyRequested, o.CustomerRef, o.RequestedTo, status = o.Status, statusLabel = OrderRules.StatusLabel(o.Status), row = o.ImportRow }),
        };
    }
}
