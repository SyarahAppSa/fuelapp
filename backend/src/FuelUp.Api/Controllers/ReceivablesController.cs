using System.Globalization;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «الفواتير» (register of customer invoices with collections and due dates) and «أعمار الديون» (receivables by customer, payables by carrier /
// supplier, in buckets: current, 1–30, 31–60, 61–90, > 90 days past due). Costs: View to read; Excel also Export: Edit.
// Due date of a customer invoice = issue day + the contract's payment days (0 = due on issue), fixed on issue (InvoiceService.IssueAsync).
// Due date of a carrier bill = its own due date (bill date + the carrier's payment days unless entered).

/// <summary>A customer invoice with its money state: collected, outstanding, due date, days overdue and aging bucket.</summary>
public record InvoiceRow(Invoice Inv, string? OrderNo, string? ContractNo, decimal Collected, decimal Outstanding, DateOnly? Due, int DaysOverdue, int Bucket, string State, decimal Notes = 0)
{
    public bool Overdue => State is "open" or "partial" && DaysOverdue > 0;
}

public static class InvoiceBook
{
    /// <summary>Due date of an issued invoice; invoices issued before due dates existed are due on their issue day.</summary>
    public static DateOnly? DueOf(Invoice i) => i.Status != InvoiceStatus.Issued ? null : i.DueDate ?? (i.IssuedAt is { } t ? Ksa.Day(t) : null);

    public static async Task<List<InvoiceRow>> RowsAsync(FuelUpDb db, IQueryable<Invoice> q, int take = 5000, CancellationToken ct = default)
    {
        var rows = await q.OrderByDescending(i => i.IssuedAt ?? i.CreatedAt).Take(take).ToListAsync(ct);
        var ids = rows.Select(r => r.Id).ToList();
        var paid = await db.Payments.Where(p => p.Kind == "invoice" && ids.Contains(p.DocId)).GroupBy(p => p.DocId).Select(g => new { g.Key, s = g.Sum(p => p.Amount) }).ToDictionaryAsync(x => x.Key, x => x.s, ct);
        // «إشعار دائن / مدين» (المحاسبة): an issued credit note lowers what the customer owes on its invoice, a debit note raises it
        var notes = await NotesAsync(db, ids, ct);
        var oids = rows.Where(r => r.OrderId != null).Select(r => r.OrderId!.Value).Distinct().ToList();
        var orders = await db.Orders.Where(o => oids.Contains(o.Id)).Select(o => new { o.Id, o.No, o.ContractId }).ToDictionaryAsync(o => o.Id, ct);
        var cids = rows.Select(r => r.ContractId ?? (r.OrderId is { } ro ? orders.GetValueOrDefault(ro)?.ContractId : null)).Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        var contracts = await db.Contracts.Where(c => cids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.No, ct);
        var today = ContractsController.Today();
        return rows.Select(i =>
        {
            var col = paid.GetValueOrDefault(i.Id);
            var issued = i.Status == InvoiceStatus.Issued;
            var adj = notes.GetValueOrDefault(i.Id);
            var outstanding = issued ? Math.Max(0, i.Total + adj - col) : 0;
            var due = DueOf(i);
            var days = due is { } d && outstanding > 0 ? Math.Max(0, Aging.DaysPast(d, today)) : 0;
            var state = !issued ? "draft" : outstanding <= 0 ? "paid" : col > 0 ? "partial" : "open";
            var ord = i.OrderId is { } io ? orders.GetValueOrDefault(io) : null;
            var cid = i.ContractId ?? ord?.ContractId;
            return new InvoiceRow(i, ord?.No, cid is { } k ? contracts.GetValueOrDefault(k) : null, col, outstanding, due, days,
                due is { } dd ? Aging.Bucket(dd, today) : 0, state, adj);
        }).ToList();
    }

    /// <summary>Net of issued debit notes − credit notes per invoice.</summary>
    public static async Task<Dictionary<Guid, decimal>> NotesAsync(FuelUpDb db, List<Guid> ids, CancellationToken ct = default) =>
        (await db.CustomerNotes.Where(n => n.Status == NoteStatus.Issued && ids.Contains(n.InvoiceId)).Select(n => new { n.InvoiceId, v = n.Kind == NoteKind.Debit ? n.Total : -n.Total }).ToListAsync(ct))
        .GroupBy(x => x.InvoiceId).ToDictionary(g => g.Key, g => g.Sum(x => x.v));

    public static string StateLabel(string s) => s switch { "draft" => "مسودة", "open" => "صادرة — غير محصلة", "partial" => "محصلة جزئيًا", "paid" => "محصلة بالكامل", _ => s };

    public static object View(InvoiceRow r) => new
    {
        r.Inv.Id, r.Inv.No, r.Inv.OrderId, orderNo = r.OrderNo, r.Inv.CertificateId, r.Inv.CustomerId, r.Inv.CustomerName, contractId = r.Inv.ContractId, contractNo = r.ContractNo,
        status = r.Inv.Status, state = r.State, stateLabel = StateLabel(r.State), r.Inv.Currency, r.Inv.Subtotal, r.Inv.Vat, r.Inv.Total, collected = r.Collected, outstanding = r.Outstanding,
        r.Inv.CreatedAt, r.Inv.IssuedAt, issueDate = r.Inv.IssueDate ?? (r.Inv.IssuedAt is { } t ? Ksa.Day(t) : (DateOnly?)null), r.Inv.PaymentDays, dueDate = r.Due,
        daysOverdue = r.DaysOverdue, overdue = r.Overdue, bucket = Aging.Buckets[r.Bucket], lines = r.Inv.Lines.Count, notes = r.Notes,
    };

    public static object Totals(List<InvoiceRow> rows) => new
    {
        count = rows.Count,
        drafts = new { count = rows.Count(r => r.State == "draft"), amount = rows.Where(r => r.State == "draft").Sum(r => r.Inv.Total) },
        issued = new { count = rows.Count(r => r.State != "draft"), amount = rows.Where(r => r.State != "draft").Sum(r => r.Inv.Total) },
        collected = rows.Sum(r => r.Collected),
        outstanding = rows.Sum(r => r.Outstanding),
        unpaid = new { count = rows.Count(r => r.Outstanding > 0) },
        overdue = new { count = rows.Count(r => r.Overdue), amount = rows.Where(r => r.Overdue).Sum(r => r.Outstanding) },
        paid = new { count = rows.Count(r => r.State == "paid") },
    };

    internal static void Head(IXLWorksheet ws, string[] head) { for (var i = 0; i < head.Length; i++) ws.Cell(1, i + 1).Value = head[i]; }
    internal static void Put(IXLWorksheet ws, int r, object?[] v)
    {
        for (var i = 0; i < v.Length; i++)
            ws.Cell(r, i + 1).Value = v[i] switch { decimal d => d, int n => n, null => "", var o => XLCellValue.FromObject(o.ToString()) };
    }
    internal static void Finish(IXLWorksheet ws)
    {
        ws.Row(1).Style.Font.Bold = true; ws.Row(1).Style.Fill.BackgroundColor = XLColor.FromHtml("#EBECFC");
        ws.Columns().AdjustToContents(); ws.SheetView.FreezeRows(1);
    }
}

[ApiController, Route("api/invoices")]
public class InvoiceRegisterController(FuelUpDb db, ActorAccessor actor) : ControllerBase
{
    /// <summary>
    /// «سجل الفواتير»: filters status (Draft / Issued / unpaid / paid / overdue), customer, contract, period (issue day, or creation day of a draft) and text;
    /// totals issued / collected / outstanding / overdue over the same filter (without the status, so the tabs keep their counts). Excel with the same rows.
    /// </summary>
    [HttpGet("register")]
    public async Task<IActionResult> Register([FromQuery] string? status, [FromQuery] Guid? customerId, [FromQuery] Guid? contractId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to,
        [FromQuery] string? q, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        if (format == "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        var set = db.Invoices.Include(i => i.Lines).AsQueryable();
        if (customerId is { } cu) set = set.Where(i => i.CustomerId == cu);
        if (contractId is { } ct)
        {
            var oids = db.Orders.Where(o => o.ContractId == ct).Select(o => (Guid?)o.Id);
            var cerIds = db.Certificates.Where(c => c.ContractId == ct).Select(c => (Guid?)c.Id);
            set = set.Where(i => i.ContractId == ct || oids.Contains(i.OrderId) || cerIds.Contains(i.CertificateId));
        }
        var (fs, te) = KsaPeriod.Bounds(from, to);
        if (fs != null) set = set.Where(i => (i.IssuedAt ?? i.CreatedAt) >= fs);
        if (te != null) set = set.Where(i => (i.IssuedAt ?? i.CreatedAt) < te);
        if (!string.IsNullOrWhiteSpace(q)) { var t = q.Trim(); set = set.Where(i => i.No.Contains(t) || i.CustomerName.Contains(t)); }
        var all = await InvoiceBook.RowsAsync(db, set, ExportMode.Cap(HttpContext, 5000));
        bool Match(InvoiceRow r) => status switch
        {
            "Draft" => r.State == "draft", "Issued" => r.State != "draft", "unpaid" => r.Outstanding > 0, "paid" => r.State == "paid", "overdue" => r.Overdue, _ => true,
        };
        var rows = all.Where(Match).ToList();
        if (format == "xlsx") return Excel(rows, from, to, status);
        var tabs = new { all = all.Count, draft = all.Count(r => r.State == "draft"), issued = all.Count(r => r.State != "draft"), unpaid = all.Count(r => r.Outstanding > 0), paid = all.Count(r => r.State == "paid"), overdue = all.Count(r => r.Overdue) };
        var customers = all.Where(r => r.Outstanding > 0).GroupBy(r => new { r.Inv.CustomerId, r.Inv.CustomerName })
            .Select(g => new { id = g.Key.CustomerId, name = g.Key.CustomerName, outstanding = g.Sum(r => r.Outstanding), overdue = g.Where(r => r.Overdue).Sum(r => r.Outstanding) })
            .OrderByDescending(x => x.outstanding).Take(12).ToList();
        return Ok(new { rows = rows.Take(ExportMode.Cap(HttpContext, 1000)).Select(InvoiceBook.View), totals = InvoiceBook.Totals(all), tabs, customers, asOf = ContractsController.Today() });
    }

    private FileContentResult Excel(List<InvoiceRow> rows, DateOnly? from, DateOnly? to, string? status)
    {
        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("الفواتير"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, ["رقم الفاتورة", "العميل", "الطلب", "العقد", "الحالة", "تاريخ الإصدار", "مهلة السداد (يوم)", "تاريخ الاستحقاق", "أيام التأخير", "قبل الضريبة", "الضريبة", "الإجمالي", "المحصل", "المتبقي"]);
        var r = 2;
        foreach (var x in rows)
            InvoiceBook.Put(ws, r++, [x.Inv.No, x.Inv.CustomerName, x.OrderNo, x.ContractNo, InvoiceBook.StateLabel(x.State), (x.Inv.IssueDate ?? (x.Inv.IssuedAt is { } t ? Ksa.Day(t) : null))?.ToString("yyyy-MM-dd"),
                x.State == "draft" ? null : x.Inv.PaymentDays, x.Due?.ToString("yyyy-MM-dd"), x.DaysOverdue, x.Inv.Subtotal, x.Inv.Vat, x.Inv.Total, x.Collected, x.Outstanding]);
        InvoiceBook.Put(ws, r, ["الإجمالي", "", "", "", "", "", null, "", null, rows.Sum(x => x.Inv.Subtotal), rows.Sum(x => x.Inv.Vat), rows.Sum(x => x.Inv.Total), rows.Sum(x => x.Collected), rows.Sum(x => x.Outstanding)]);
        ws.Row(r).Style.Font.Bold = true;
        InvoiceBook.Finish(ws);
        ReportGlossary.AddNotesSheet(wb, "سجل فواتير العملاء",
            [("من تاريخ", from?.ToString("yyyy-MM-dd") ?? ""), ("إلى تاريخ", to?.ToString("yyyy-MM-dd") ?? ""), ("الحالة", status ?? "الكل"),
             ("الاستحقاق", "تاريخ الإصدار + مهلة السداد في العقد (0 = مستحقة عند الإصدار)؛ الفواتير الصادرة قبل تفعيل الاستحقاق مستحقة يوم إصدارها.")], rows.Count,
            [("الإجمالي", rows.Sum(x => x.Inv.Total)), ("المحصل", rows.Sum(x => x.Collected)), ("المتبقي", rows.Sum(x => x.Outstanding)), ("متأخر السداد", rows.Where(x => x.Overdue).Sum(x => x.Outstanding))],
            "تاريخ إصدار الفاتورة (أو تاريخ إنشاء المسودة)");
        using var ms = new MemoryStream(); wb.SaveAs(ms);
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"invoices-{DateTime.UtcNow:yyyyMMdd}.xlsx");
    }
}

[ApiController, Route("api/reports")]
public class AgingReportsController(FuelUpDb db, ActorAccessor actor) : ControllerBase
{
    private sealed record Doc(Guid Id, string No, Guid? PartyId, string Party, DateOnly Date, DateOnly Due, decimal Total, decimal Paid, decimal Outstanding, int Days, int Bucket, string? Ref);

    /// <summary>«أعمار ديون العملاء»: outstanding of issued invoices by customer and bucket; customerId drills down to its invoices.</summary>
    [HttpGet("receivables-aging")]
    public async Task<IActionResult> Receivables([FromQuery] Guid? customerId, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        if (format == "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        var rows = await InvoiceBook.RowsAsync(db, db.Invoices.Include(i => i.Lines).Where(i => i.Status == InvoiceStatus.Issued && (customerId == null || i.CustomerId == customerId)), 20000);
        var docs = rows.Where(r => r.Outstanding > 0).Select(r => new Doc(r.Inv.Id, r.Inv.No, r.Inv.CustomerId, r.Inv.CustomerName,
            r.Inv.IssueDate ?? Ksa.Day(r.Inv.IssuedAt ?? r.Inv.CreatedAt), r.Due!.Value, r.Inv.Total, r.Collected, r.Outstanding, r.DaysOverdue, r.Bucket, r.OrderNo)).ToList();
        return Build(docs, "receivables", "أعمار ديون العملاء", "العميل", format);
    }

    /// <summary>«أعمار مستحقات الناقلين والموردين»: outstanding of approved carrier / supplier bills by party and bucket (due date of the bill).</summary>
    [HttpGet("payables-aging")]
    public async Task<IActionResult> Payables([FromQuery] string? party, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        if (format == "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        var q = db.CarrierBills.Where(b => b.Status == BillStatus.Approved && b.Paid < b.Total);
        if (!string.IsNullOrWhiteSpace(party)) q = q.Where(b => b.PartyName == party);
        var bills = await q.OrderBy(b => b.DueDate ?? b.Date).Take(20000).ToListAsync();
        var today = ContractsController.Today();
        var docs = bills.Select(b =>
        {
            var due = b.DueDate ?? b.Date;
            return new Doc(b.Id, b.No, b.CarrierId, b.PartyName, b.Date, due, b.Total, b.Paid, b.Total - b.Paid, Math.Max(0, Aging.DaysPast(due, today)), Aging.Bucket(due, today), b.SupplierInvoiceNo);
        }).ToList();
        return Build(docs, "payables", "أعمار مستحقات الناقلين والموردين", "الناقل / المورد", format);
    }

    private IActionResult Build(List<Doc> docs, string kind, string title, string partyLabel, string? format)
    {
        decimal[] B(IEnumerable<Doc> d) => Enumerable.Range(0, 5).Select(i => d.Where(x => x.Bucket == i).Sum(x => x.Outstanding)).ToArray();
        var parties = docs.GroupBy(d => new { d.PartyId, d.Party }).Select(g => new
        {
            id = g.Key.PartyId, name = g.Key.Party, buckets = B(g), total = g.Sum(x => x.Outstanding), docs = g.Count(), overdue = g.Count(x => x.Bucket > 0),
            oldest = g.Max(x => x.Days),
        }).OrderByDescending(x => x.total).ToList();
        var totals = new { buckets = B(docs), total = docs.Sum(x => x.Outstanding), docs = docs.Count, overdue = docs.Count(x => x.Bucket > 0), overdueAmount = docs.Where(x => x.Bucket > 0).Sum(x => x.Outstanding) };
        var buckets = Aging.Buckets.Select((k, i) => new { key = k, label = Aging.Labels[i] });
        if (format != "xlsx")
            return Ok(new
            {
                kind, asOf = ContractsController.Today(), buckets, parties, totals,
                docs = docs.OrderByDescending(d => d.Days).Select(d => new { d.Id, d.No, partyId = d.PartyId, party = d.Party, d.Date, d.Due, d.Total, d.Paid, d.Outstanding, days = d.Days, bucket = Aging.Buckets[d.Bucket], d.Ref }),
            });

        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("الأعمار"); ws.RightToLeft = true;
        InvoiceBook.Head(ws, [partyLabel, "عدد المستندات", .. Aging.Labels, "الإجمالي", "أقدم تأخير (يوم)"]);
        var r = 2;
        foreach (var p in parties) InvoiceBook.Put(ws, r++, [p.name, p.docs, p.buckets[0], p.buckets[1], p.buckets[2], p.buckets[3], p.buckets[4], p.total, p.oldest]);
        InvoiceBook.Put(ws, r, ["الإجمالي", docs.Count, totals.buckets[0], totals.buckets[1], totals.buckets[2], totals.buckets[3], totals.buckets[4], totals.total, null]);
        ws.Row(r).Style.Font.Bold = true;
        InvoiceBook.Finish(ws);
        var ds = wb.AddWorksheet("المستندات"); ds.RightToLeft = true;
        InvoiceBook.Head(ds, [partyLabel, "رقم المستند", kind == "receivables" ? "الطلب" : "رقم فاتورة المورد", "التاريخ", "الاستحقاق", "أيام التأخير", "الفئة", "الإجمالي", kind == "receivables" ? "المحصل" : "المسدد", "المتبقي"]);
        r = 2;
        foreach (var d in docs.OrderBy(d => d.Party).ThenByDescending(d => d.Days))
            InvoiceBook.Put(ds, r++, [d.Party, d.No, d.Ref, d.Date.ToString("yyyy-MM-dd"), d.Due.ToString("yyyy-MM-dd"), d.Days, Aging.Labels[d.Bucket], d.Total, d.Paid, d.Outstanding]);
        InvoiceBook.Finish(ds);
        ReportGlossary.AddNotesSheet(wb, title,
            [("حتى تاريخ", ContractsController.Today().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
             ("الفئات", "غير مستحق بعد = تاريخ الاستحقاق اليوم أو بعده؛ ثم أيام التأخير بعد تاريخ الاستحقاق.")], docs.Count,
            [("الإجمالي", totals.total), .. Aging.Labels.Select((l, i) => (l, totals.buckets[i]))], "تاريخ الاستحقاق");
        using var ms = new MemoryStream(); wb.SaveAs(ms);
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"{kind}-aging-{DateTime.UtcNow:yyyyMMdd}.xlsx");
    }
}
