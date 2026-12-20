using System.Globalization;
using System.Text;
using System.Text.Json;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace FuelUp.Api;

// «تنزيل Excel» on every page, with one mechanism instead of one exporter per page.
//
// The web sends the SAME GET it uses to show a list (or a record) plus an «X-FuelUp-Export» header holding a column spec (JSON, base64url):
// the Arabic label, the JSON path of each value in the endpoint's own answer and its type (text, number, money, date, status with its Arabic labels…).
// Because the export IS the page's endpoint, it runs every permission check, module gate and portal scope of that endpoint unchanged:
// nothing new can be read through it. This filter adds three things around it:
//   1. before the action: «Export: Edit» is required (portal users export their own portal pages, which are already scoped to them);
//      the request is marked «export mode» so endpoints that cap or page their answer (آخر 300، 20 في الصفحة) return everything matching (up to MaxRows);
//   2. after the action: the JSON answer is turned into an RTL workbook (header, KSA dates, real numbers, frozen header, auto-filter, totals row)
//      with the page's own tab / search filter applied (eq / q / date range / selected ids, for lists filtered in the browser);
//   3. one audit row per export: who, which page, which query and filters, how many rows.
// Bespoke multi-sheet reports (profit, aging, consumption…) keep their own «format=xlsx» endpoints.

/// <summary>A column of the sheet: JSON path in the endpoint's answer (camelCase, «a.b», «list[].x», «list.length»), Arabic label and type.</summary>
public sealed record XCol(string Path, string Label, string? Type = null, Dictionary<string, string>? Map = null, bool Sum = false, string? Fallback = null);

/// <summary>The page's own filter for lists filtered in the browser: exact values (status tab), text search (as the page's search box) and a KSA day range.</summary>
public sealed record XWhere(Dictionary<string, string[]>? Eq = null, string? Q = null, string[]? QPaths = null, string? DatePath = null, DateOnly? From = null, DateOnly? To = null,
    List<XCmp>? Cmp = null);

/// <summary>A comparison of a list's tab (remaining &gt; 0, due date &lt; today): numbers compared as numbers, other values as ordinal text (ISO dates sort).</summary>
public sealed record XCmp(string Path, string Op, string Value);

/// <summary>One table sheet: rows at <c>Rows</c> (default: the answer itself, its «items» or its first list), optionally limited to selected ids.</summary>
public sealed record XSheet(string Name, List<XCol> Columns, string? Rows = null, XWhere? Where = null, List<string>? Ids = null, string? IdPath = null);

/// <summary>The whole request: a title (audit + file), the file name without extension, a readable filter summary, a header block (record fields) and sheets.</summary>
public sealed record XSpec(string Title, List<XSheet>? Sheets = null, string? File = null, string? Filters = null, List<XCol>? Fields = null, string? Page = null);

public static class ExportMode
{
    public const string Header = "X-FuelUp-Export";
    public const int MaxRows = 50_000;
    internal const string Key = "fuelup.export";

    public static bool On(HttpContext? c) => c?.Items.ContainsKey(Key) == true;
    /// <summary>A list cap (Take(300)…): lifted to MaxRows + 1 in export mode, so a longer list is detected and said to be cut.</summary>
    public static int Cap(HttpContext? c, int normal) => On(c) ? MaxRows + 1 : normal;
    /// <summary>Paged lists: the first page of everything matching in export mode, the page asked for otherwise.</summary>
    public static (int Page, int Size) Paging(HttpContext? c, int page, int size, int max) => On(c) ? (1, MaxRows + 1) : (Math.Max(page, 1), Math.Clamp(size, 1, max));
}

/// <summary>Registered once for every controller action; does nothing unless the request carries the export header.</summary>
public sealed class ExportFilter(ActorAccessor actor, FuelUpDb db, AuditWriter audit, IOptions<JsonOptions> json) : IAsyncActionFilter, IAsyncResultFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext ctx, ActionExecutionDelegate next)
    {
        var h = ctx.HttpContext.Request.Headers;
        var raw = h[ExportMode.Header].ToString();
        // the web splits a long spec (a selection of rows) over «X-FuelUp-Export-2…6» so no header line is long
        for (var i = 2; i <= 6 && h.TryGetValue($"{ExportMode.Header}-{i}", out var more); i++) raw += more.ToString();
        if (string.IsNullOrEmpty(raw)) { await next(); return; }
        if (!HttpMethods.IsGet(ctx.HttpContext.Request.Method)) throw new DomainException("التنزيل متاح لصفحات العرض فقط.");
        var spec = Parse(raw, json.Value.JsonSerializerOptions);
        var a = await actor.GetAsync();
        // portal accounts hold no office rights: they export their own portal pages (each portal endpoint already scopes to their carrier / sites / contracts)
        var portal = a.Role is Role.Carrier or Role.Contractor or Role.Consultant;
        if (portal) { if (!ctx.HttpContext.Request.Path.StartsWithSegments("/api/portal")) throw new ForbiddenException(); }
        else a.Require(Section.Export, PermissionLevel.Edit);
        ctx.HttpContext.Items[ExportMode.Key] = spec;
        await next();
    }

    public async Task OnResultExecutionAsync(ResultExecutingContext ctx, ResultExecutionDelegate next)
    {
        if (ctx.HttpContext.Items[ExportMode.Key] is XSpec spec && ctx.Result is ObjectResult { Value: { } value } r && (r.StatusCode ?? 200) is >= 200 and < 300)
        {
            var a = await actor.GetAsync();
            var root = JsonSerializer.SerializeToElement(value, value.GetType(), json.Value.JsonSerializerOptions);
            var by = await db.Users.Where(u => u.Id == a.UserId).Select(u => u.DisplayName).FirstOrDefaultAsync() ?? "";
            var built = XlsxExport.Build(spec, root, by);
            var req = ctx.HttpContext.Request;
            var detail = $"{spec.Title} · {spec.Page ?? req.Path} · {req.Path}{req.QueryString}{(string.IsNullOrWhiteSpace(spec.Filters) ? "" : " · " + spec.Filters)} · {built.Rows} صف{(built.Truncated ? " (مقتطع)" : "")}";
            audit.Write(a, "export", Guid.Empty, "تنزيل Excel", detail.Length > 1500 ? detail[..1500] : detail);
            await db.SaveChangesAsync();
            ctx.Result = new FileContentResult(built.Bytes, XlsxExport.Mime) { FileDownloadName = built.FileName };
        }
        await next();
    }

    internal static XSpec Parse(string raw, JsonSerializerOptions o)
    {
        try
        {
            if (raw.Length > 48_000) throw new FormatException();
            var b64 = raw.Replace('-', '+').Replace('_', '/');
            b64 = b64.PadRight(b64.Length + (4 - b64.Length % 4) % 4, '=');
            var spec = JsonSerializer.Deserialize<XSpec>(Convert.FromBase64String(b64), o) ?? throw new FormatException();
            var sheets = spec.Sheets ?? [];
            if (string.IsNullOrWhiteSpace(spec.Title) || spec.Title.Length > 120 || sheets.Count > 12 || (sheets.Count == 0 && (spec.Fields?.Count ?? 0) == 0)
                || (spec.Fields?.Count ?? 0) > 200 || sheets.Any(s => s.Columns is null || s.Columns.Count is 0 or > 80 || (s.Ids?.Count ?? 0) > ExportMode.MaxRows))
                throw new FormatException();
            return spec;
        }
        catch (Exception e) when (e is FormatException or JsonException or ArgumentException or NotSupportedException)
        {
            throw new DomainException("طلب التنزيل غير صالح.");
        }
    }
}

public static class XlsxExport
{
    public const string Mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static readonly XLColor HeadFill = XLColor.FromHtml("#EBECFC"), TotalFill = XLColor.FromHtml("#F3F4F6");

    public sealed record Result(byte[] Bytes, string FileName, int Rows, bool Truncated);

    public static Result Build(XSpec spec, JsonElement root, string by)
    {
        using var wb = new XLWorkbook();
        wb.RightToLeft = true;
        var notes = new List<string>();
        int? firstRows = null; var truncated = false;
        if (spec.Fields is { Count: > 0 } fields) FieldsSheet(wb, spec, root, fields);
        foreach (var s in spec.Sheets ?? [])
        {
            var rows = Filter(RowsOf(root, s.Rows), s).ToList();
            var cut = rows.Count > ExportMode.MaxRows;
            if (cut) { rows = rows.Take(ExportMode.MaxRows).ToList(); truncated = true; notes.Add($"«{s.Name}»: الملف مقتطع عند {ExportMode.MaxRows:N0} صف؛ ضيّق الفلاتر لتنزيل الباقي."); }
            // a paged answer says how many rows match: say so if the sheet holds fewer (an endpoint that does not lift its cap in export mode)
            else if (s.Where is null && s.Ids is null && s.Rows is null or "items" && root.ValueKind == JsonValueKind.Object && root.TryGetProperty("total", out var t)
                     && t.ValueKind == JsonValueKind.Number && t.GetInt32() > rows.Count)
            { truncated = true; notes.Add($"«{s.Name}»: يحتوي {rows.Count:N0} من أصل {t.GetInt32():N0} صف مطابق."); }
            TableSheet(wb, s, rows);
            firstRows ??= rows.Count;
        }
        var file = FileName(spec);
        var n = wb.AddWorksheet(SheetName(wb, "معلومات التنزيل"));
        n.RightToLeft = true;
        (string, string)[] info =
        [
            ("الصفحة", spec.Title), ("الفلاتر", string.IsNullOrWhiteSpace(spec.Filters) ? "بلا فلاتر (الكل)" : spec.Filters!),
            ("عدد الصفوف", firstRows is { } fr ? fr.ToString("N0", CultureInfo.InvariantCulture) : "—"),
            ("نُزّل في", Ksa.Text(DateTimeOffset.UtcNow) + " (توقيت السعودية)"), ("بواسطة", by),
        ];
        var i = 1;
        foreach (var (k, v) in info) { n.Cell(i, 1).Value = k; n.Cell(i, 2).Value = v; n.Cell(i, 1).Style.Font.Bold = true; i++; }
        foreach (var x in notes) { n.Cell(i, 1).Value = "تنبيه"; n.Cell(i, 2).Value = x; n.Row(i).Style.Font.FontColor = XLColor.FromHtml("#B42318"); n.Cell(i, 1).Style.Font.Bold = true; i++; }
        n.Column(1).Width = 16; n.Column(2).Width = 80; n.Column(2).Style.Alignment.WrapText = true;
        if (truncated) { n.SetTabColor(XLColor.FromHtml("#B42318")); n.SetTabActive(); }
        using var ms = new MemoryStream(); wb.SaveAs(ms);
        return new Result(ms.ToArray(), file, firstRows ?? 0, truncated);
    }

    internal static string FileName(XSpec spec)
    {
        var name = string.IsNullOrWhiteSpace(spec.File) ? $"{spec.Title} {Ksa.Day(DateTimeOffset.UtcNow):yyyy-MM-dd}" : spec.File!;
        name = new string(name.Where(ch => !char.IsControl(ch) && !"\\/:*?\"<>|".Contains(ch)).ToArray()).Trim().TrimEnd('.');
        if (name.Length > 120) name = name[..120];
        return (name.Length == 0 ? "export" : name) + ".xlsx";
    }

    private static string SheetName(XLWorkbook wb, string name)
    {
        var s = new string(name.Where(ch => !"[]:*?/\\".Contains(ch)).ToArray()).Trim();
        if (s.Length == 0) s = "ورقة";
        if (s.Length > 28) s = s[..28];
        var k = s; var n = 2;
        while (wb.Worksheets.Any(w => string.Equals(w.Name, k, StringComparison.OrdinalIgnoreCase))) k = $"{s} {n++}";
        return k;
    }

    private static void FieldsSheet(XLWorkbook wb, XSpec spec, JsonElement root, List<XCol> fields)
    {
        var ws = wb.AddWorksheet(SheetName(wb, "البيانات"));
        ws.RightToLeft = true;
        ws.Cell(1, 1).Value = spec.Title; ws.Cell(1, 1).Style.Font.Bold = true; ws.Cell(1, 1).Style.Font.FontSize = 14;
        ws.Range(1, 1, 1, 2).Merge();
        var r = 3;
        foreach (var f in fields)
        {
            var v = Value(root, f);
            if (v is null) continue;
            ws.Cell(r, 1).Value = f.Label; ws.Cell(r, 1).Style.Font.Bold = true; ws.Cell(r, 1).Style.Fill.BackgroundColor = HeadFill;
            Put(ws.Cell(r, 2), v, f.Type);
            ws.Cell(r, 2).Style.Alignment.Horizontal = XLAlignmentHorizontalValues.Right;
            r++;
        }
        ws.Column(1).Width = 28; ws.Column(2).Width = 60; ws.Column(2).Style.Alignment.WrapText = true;
    }

    private static void TableSheet(XLWorkbook wb, XSheet s, List<JsonElement> rows)
    {
        var ws = wb.AddWorksheet(SheetName(wb, s.Name));
        ws.RightToLeft = true;
        var cols = s.Columns;
        for (var c = 0; c < cols.Count; c++) ws.Cell(1, c + 1).Value = cols[c].Label;
        var head = ws.Range(1, 1, 1, cols.Count);
        head.Style.Font.Bold = true; head.Style.Fill.BackgroundColor = HeadFill; head.Style.Alignment.WrapText = true;
        var sums = new decimal?[cols.Count];
        var width = cols.Select(c => Math.Min(40, c.Label.Length + 4)).ToArray();
        for (var i = 0; i < rows.Count; i++)
            for (var c = 0; c < cols.Count; c++)
            {
                var v = Value(rows[i], cols[c]);
                Put(ws.Cell(i + 2, c + 1), v, cols[c].Type);
                if (cols[c].Sum && v is decimal d) sums[c] = (sums[c] ?? 0) + d;
                var len = v switch { null => 0, decimal d2 => d2.ToString("N2", CultureInfo.InvariantCulture).Length, DateTime => 16, _ => v.ToString()!.Length };
                if (len + 2 > width[c]) width[c] = Math.Min(60, len + 2);
            }
        if (rows.Count > 0) ws.Range(1, 1, rows.Count + 1, cols.Count).SetAutoFilter();
        if (cols.Any(c => c.Sum))
        {
            var tr = rows.Count + 2;
            ws.Cell(tr, 1).Value = "الإجمالي";
            for (var c = 0; c < cols.Count; c++) if (cols[c].Sum) Put(ws.Cell(tr, c + 1), sums[c] ?? 0m, cols[c].Type ?? "number");
            var total = ws.Range(tr, 1, tr, cols.Count);
            total.Style.Font.Bold = true; total.Style.Fill.BackgroundColor = TotalFill; total.Style.Border.TopBorder = XLBorderStyleValues.Thin;
        }
        for (var c = 0; c < cols.Count; c++) ws.Column(c + 1).Width = Math.Max(8, width[c]);
        ws.SheetView.FreezeRows(1);
    }

    private static void Put(IXLCell cell, object? v, string? type)
    {
        switch (v)
        {
            case null: cell.Value = Blank.Value; break;
            case decimal d:
                cell.Value = d;
                cell.Style.NumberFormat.Format = type switch { "money" => "#,##0.00", "pct" => "0.0", "int" => "#,##0", _ => "#,##0.##" };
                break;
            case DateTime t:
                cell.Value = t;
                cell.Style.NumberFormat.Format = type == "datetime" ? "yyyy-mm-dd hh:mm" : "yyyy-mm-dd";
                cell.Style.Alignment.Horizontal = XLAlignmentHorizontalValues.Right;
                break;
            default: cell.Value = v.ToString(); break;
        }
    }

    /* ── reading the JSON answer ──────────────────────────────────────────── */

    private static IEnumerable<JsonElement> RowsOf(JsonElement root, string? path)
    {
        JsonElement arr;
        if (!string.IsNullOrEmpty(path))
        {
            var found = Get(root, path).ToList();
            if (found.Count == 1 && found[0].ValueKind == JsonValueKind.Array) return found[0].EnumerateArray().ToList();
            return found.Where(x => x.ValueKind == JsonValueKind.Object).ToList();
        }
        if (root.ValueKind == JsonValueKind.Array) arr = root;
        else if (root.ValueKind == JsonValueKind.Object && root.TryGetProperty("items", out var it) && it.ValueKind == JsonValueKind.Array) arr = it;
        else if (root.ValueKind == JsonValueKind.Object && root.EnumerateObject().FirstOrDefault(p => p.Value.ValueKind == JsonValueKind.Array) is { Value.ValueKind: JsonValueKind.Array } first) arr = first.Value;
        else return [];
        return arr.EnumerateArray().ToList();
    }

    /// <summary>Values at a path: «a.b», «list[].x» (every element), «[].x» (every element of a root list), «list.length» (count), «0» (index).</summary>
    internal static IEnumerable<JsonElement> Get(JsonElement e, string path)
    {
        IEnumerable<JsonElement> cur = [e];
        foreach (var rawSeg in path.Split('.', StringSplitOptions.RemoveEmptyEntries))
        {
            var many = rawSeg.EndsWith("[]");
            var seg = many ? rawSeg[..^2] : rawSeg;
            var next = new List<JsonElement>();
            foreach (var x in cur)
            {
                JsonElement v;
                if (x.ValueKind == JsonValueKind.Object && x.TryGetProperty(seg, out v)) { }
                else if (x.ValueKind == JsonValueKind.Array && many && seg.Length == 0) { next.AddRange(x.EnumerateArray().Where(z => z.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined))); continue; }   // «[].lines[]»: every element of a root list
                else if (x.ValueKind == JsonValueKind.Array && seg == "length") { next.Add(JsonDocument.Parse(x.GetArrayLength().ToString(CultureInfo.InvariantCulture)).RootElement); continue; }
                else if (x.ValueKind == JsonValueKind.Array && int.TryParse(seg, out var idx) && idx >= 0 && idx < x.GetArrayLength()) v = x[idx];
                else continue;
                if (v.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) continue;
                if (many && v.ValueKind == JsonValueKind.Array) next.AddRange(v.EnumerateArray().Where(z => z.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined)));
                else next.Add(v);
            }
            cur = next;
        }
        return cur;
    }

    private static string? Text(JsonElement v) => v.ValueKind switch
    {
        JsonValueKind.String => v.GetString(),
        JsonValueKind.Number => v.GetRawText(),
        JsonValueKind.True => "true",
        JsonValueKind.False => "false",
        JsonValueKind.Array => string.Join("، ", v.EnumerateArray().Select(Text).Where(s => !string.IsNullOrEmpty(s))),
        _ => null,
    };

    /// <summary>The cell value: decimal for numbers, DateTime (KSA) for dates, text otherwise; null when absent.</summary>
    internal static object? Value(JsonElement row, XCol c)
    {
        var vals = Get(row, c.Path).ToList();
        if (c.Type == "count") return (decimal)(vals.Count == 1 && vals[0].ValueKind == JsonValueKind.Array ? vals[0].GetArrayLength() : vals.Count);
        if (vals.Count == 0) return c.Fallback;
        if (vals.Count > 1 || vals[0].ValueKind == JsonValueKind.Array)
        {
            var parts = (vals.Count > 1 ? vals : vals[0].EnumerateArray().ToList()).Select(v => One(v, c)).Where(x => x is not null).ToList();
            if (c.Type is "number" or "money" or "int" or "pct" && parts.All(p => p is decimal)) return parts.Sum(p => (decimal)p!);
            var joined = string.Join("، ", parts.Select(p => p is DateTime d ? d.ToString(c.Type == "datetime" ? "yyyy-MM-dd HH:mm" : "yyyy-MM-dd") : p is decimal m ? m.ToString(CultureInfo.InvariantCulture) : p!.ToString()));
            return joined.Length == 0 ? c.Fallback : joined;
        }
        return One(vals[0], c) ?? c.Fallback;
    }

    private static object? One(JsonElement v, XCol c)
    {
        var s = Text(v);
        if (s is null) return null;
        if (c.Map is { } map) return map.TryGetValue(s, out var label) ? label : s;
        switch (c.Type)
        {
            case "number" or "money" or "int" or "pct":
                if (v.ValueKind == JsonValueKind.Number) return v.GetDecimal();
                return decimal.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : (s.Length == 0 ? null : s);
            case "date" or "datetime":
                if (s.Length == 10 && DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)) return day.ToDateTime(TimeOnly.MinValue);
                if (DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t))
                {
                    var k = Ksa.Of(t);
                    return c.Type == "date" ? k.Date : new DateTime(k.Year, k.Month, k.Day, k.Hour, k.Minute, 0);
                }
                return s;
            case "bool":
                return v.ValueKind switch { JsonValueKind.True => "نعم", JsonValueKind.False => "لا", _ => s };
            default:
                return v.ValueKind switch { JsonValueKind.True => "نعم", JsonValueKind.False => "لا", _ => s };
        }
    }

    /* ── the page's own filter ────────────────────────────────────────────── */

    /// <summary>The same Arabic-insensitive match as the search boxes of the web lists (أ/إ/آ → ا، ة → ه، ى → ي).</summary>
    internal static string Norm(string s)
    {
        var b = new StringBuilder(s.Length);
        foreach (var ch in s.ToLowerInvariant()) b.Append(ch switch { 'أ' or 'إ' or 'آ' => 'ا', 'ة' => 'ه', 'ى' => 'ي', _ => ch });
        return string.Join(' ', b.ToString().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
    }

    private static bool Compare(string v, string op, string value)
    {
        var d = decimal.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out var a) && decimal.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var b)
            ? a.CompareTo(b) : string.CompareOrdinal(v, value);
        return op switch { "gt" => d > 0, "ge" => d >= 0, "lt" => d < 0, "le" => d <= 0, "ne" => d != 0, "eq" => d == 0, _ => false };
    }

    private static IEnumerable<JsonElement> Filter(IEnumerable<JsonElement> rows, XSheet s)
    {
        if (s.Ids is { } ids)
        {
            var set = ids.ToHashSet(StringComparer.OrdinalIgnoreCase);
            var idPath = s.IdPath ?? "id";
            rows = rows.Where(r => Get(r, idPath).Select(Text).Any(v => v != null && set.Contains(v)));
        }
        if (s.Where is not { } w) return rows;
        if (w.Eq is { Count: > 0 })
            foreach (var (path, values) in w.Eq)
            {
                var set = values.ToHashSet(StringComparer.Ordinal);
                rows = rows.Where(r => { var v = Get(r, path).Select(Text).ToList(); return v.Count == 0 ? set.Contains("") : v.Any(x => set.Contains(x ?? "")); }).ToList();
            }
        if (w.Cmp is { Count: > 0 })
            foreach (var c in w.Cmp)
                rows = rows.Where(r => Get(r, c.Path).Select(Text).Any(v => v != null && Compare(v, c.Op, c.Value))).ToList();
        if (!string.IsNullOrWhiteSpace(w.Q) && w.QPaths is { Length: > 0 } qp)
        {
            var q = Norm(w.Q);
            rows = rows.Where(r => qp.Any(p => Get(r, p).Select(Text).Any(v => v != null && Norm(v).Contains(q)))).ToList();
        }
        if (w.DatePath is { } dp && (w.From != null || w.To != null))
            rows = rows.Where(r =>
            {
                var s1 = Get(r, dp).Select(Text).FirstOrDefault();
                if (s1 is null) return false;
                DateOnly day;
                if (s1.Length == 10 && DateOnly.TryParseExact(s1, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d0)) day = d0;
                else if (DateTimeOffset.TryParse(s1, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t)) day = Ksa.Day(t);
                else return false;
                return (w.From is null || day >= w.From) && (w.To is null || day <= w.To);
            }).ToList();
        return rows;
    }
}
