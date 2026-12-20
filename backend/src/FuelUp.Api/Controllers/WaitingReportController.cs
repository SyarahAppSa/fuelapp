using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

/// <summary>
/// «تقرير الانتظار عند البوابة»: one row per gate (loading, and each unloading stop) of the trips that arrived at a gate in the period (KSA days of the
/// arrival), cancelled trips excluded, with the measured waiting (arrival → start), the free minutes of the contract, and the waiting charges claimed
/// (pending + approved) and approved. Grouped by customer, by site (the gate's place) and by carrier (the stage holding the load at the gate).
/// Amounts only with Costs: View; Excel (format=xlsx) needs Export: Edit.
/// </summary>
[ApiController, Route("api/reports"), Authorize, Module(Modules.Logistics)]
public class WaitingReportController(FuelUpDb db, ActorAccessor actor) : ControllerBase
{
    public record WaitRow(Guid TripId, string TripNo, string? OrderNo, string Gate, string GateLabel, string At, DateTimeOffset Arrived, Guid CustomerId, string Customer, string Site,
        Guid? CarrierId, string Carrier, int? Minutes, int? OnSiteMinutes, int? Free, int? Billable, string? Source, decimal? Claimed, decimal? Approved, decimal? CarrierApproved,
        string? ChargeStatus, string Status);

    [HttpGet("waiting")]
    public async Task<IActionResult> Waiting([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? customerId, [FromQuery] Guid? carrierId, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Ops, PermissionLevel.View);
        if (format == "xlsx") a.Require(Section.Export, PermissionLevel.Edit);
        var money = a.Can(Section.Costs);
        var (fs, te) = KsaPeriod.Bounds(from, to);
        var q = db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Where(t => t.Status != TripStatus.Cancelled);
        if (customerId != null) q = q.Where(t => t.CustomerId == customerId);
        q = q.Where(t => (t.StationArrivedAt != null && (fs == null || t.StationArrivedAt >= fs) && (te == null || t.StationArrivedAt < te))
            || t.Deliveries.Any(d => (fs == null || d.ArrivedAt >= fs) && (te == null || d.ArrivedAt < te)));
        var trips = await q.OrderBy(t => t.CreatedAt).Take(5000).ToListAsync();
        var ids = trips.Select(t => t.Id).ToList();
        var stages = (await db.TripStages.Where(s => ids.Contains(s.TripId)).OrderBy(s => s.Seq).ToListAsync()).ToLookup(s => s.TripId);
        var charges = (await db.TripCharges.Where(c => ids.Contains(c.TripId) && c.Kind == "Waiting" && c.Status != ApprovalState.Rejected).ToListAsync()).ToLookup(c => c.TripId);
        var oids = trips.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).Distinct().ToList();
        var orders = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => new { o.No, o.ContractId });
        var contracts = await db.Contracts.ToListAsync();
        var customers = await db.Customers.ToDictionaryAsync(c => c.Id);
        var carriers = await db.Carriers.ToDictionaryAsync(c => c.Id, c => c.Name);

        Contract? ContractOf(Trip t)
        {
            if (t.OrderId is { } o && orders.GetValueOrDefault(o)?.ContractId is { } cid && contracts.FirstOrDefault(c => c.Id == cid) is { } own) return own;
            var day = Ksa.Day(t.Loading?.At ?? t.CreatedAt);
            return contracts.Where(c => c.CustomerId == t.CustomerId && ContractsController.InForce(c, day)).OrderByDescending(c => c.From).ThenByDescending(c => c.CreatedAt).FirstOrDefault();
        }

        var rows = new List<WaitRow>();
        foreach (var t in trips)
        {
            var c = ContractOf(t);
            var st = stages[t.Id].ToList();
            var gates = WaitingRules.Gates(t).Where(g => g.Arrived is { } x && (fs == null || x >= fs) && (te == null || x < te)).ToList();
            var all = WaitingRules.Gates(t);
            // a waiting charge without a gate (entered by hand) belongs to the trip's last unloading gate (the loading gate if it never unloaded)
            var fallback = all.LastOrDefault(g => !g.IsLoading)?.Key ?? WaitingRules.Loading;
            var tc = charges[t.Id].ToList();
            var cust = customers.GetValueOrDefault(t.CustomerId);
            foreach (var g in gates)
            {
                Guid? carrier = st.Count == 0 ? t.CarrierId : g.IsLoading ? st[0].CarrierId : st[^1].CarrierId;
                if (carrierId != null && carrier != carrierId) continue;
                var mine = tc.Where(x => (x.Gate ?? fallback) == g.Key).ToList();
                var free = c?.WaitRatePerHour != null ? c.WaitFreeMinutes ?? 0 : (int?)null;
                int? billable = g.Minutes is { } m && free is { } f ? Math.Max(0, m - f) : null;
                var site = g.IsLoading ? (t.Snapshot?.StationName ?? "موقع التحميل") : t.Deliveries.FirstOrDefault(d => d.Seq == g.Seq)?.Site is { Length: > 0 } s ? s : cust?.Site ?? "";
                var claimed = mine.Count == 0 ? (decimal?)null : mine.Sum(x => x.Amount);
                var approved = mine.Where(x => x.Status == ApprovalState.Approved).Sum(x => x.Amount);
                var carrierApproved = mine.Where(x => x.Status == ApprovalState.Approved && x.CarrierAmount != null).Sum(x => x.CarrierAmount!.Value);
                var status = mine.Count == 0 ? null : mine.Any(x => x.Status == ApprovalState.Pending) ? "بانتظار الاعتماد" : "معتمدة";
                rows.Add(new WaitRow(t.Id, t.No, t.OrderId is { } o ? orders.GetValueOrDefault(o)?.No : null, g.Key, WaitingRules.GateLabel(g.Key), Ksa.Text(g.Arrived), g.Arrived!.Value,
                    t.CustomerId, cust?.Name ?? t.Snapshot?.CustomerName ?? "", site, carrier, carrier is { } ci ? carriers.GetValueOrDefault(ci) ?? "" : "أسطول الشركة",
                    g.Minutes, g.OnSiteMinutes, free, billable, WaitingRules.SourceLabel(g.ArrivedSource) + " / " + WaitingRules.SourceLabel(g.StartSource),
                    money ? claimed : null, money ? approved : null, money ? carrierApproved : null, status, TripWorkflow.Label(t.Status)));
            }
        }
        rows = rows.OrderByDescending(r => r.Arrived).ToList();

        object Group(IEnumerable<IGrouping<(Guid? Id, string Name), WaitRow>> groups) => groups.Select(g =>
        {
            var measured = g.Where(r => r.Minutes != null).ToList();
            return new
            {
                id = g.Key.Id, name = g.Key.Name, gates = g.Count(), measured = measured.Count,
                totalMinutes = measured.Sum(r => r.Minutes!.Value), avgMinutes = measured.Count == 0 ? (decimal?)null : Math.Round((decimal)measured.Average(r => r.Minutes!.Value), 0),
                maxMinutes = measured.Count == 0 ? (int?)null : measured.Max(r => r.Minutes!.Value), billableMinutes = g.Sum(r => r.Billable ?? 0),
                claimed = money ? g.Sum(r => r.Claimed ?? 0) : (decimal?)null, approved = money ? g.Sum(r => r.Approved ?? 0) : (decimal?)null,
                carrierApproved = money ? g.Sum(r => r.CarrierApproved ?? 0) : (decimal?)null,
            };
        }).OrderByDescending(x => x.totalMinutes).ToList();

        var measuredAll = rows.Where(r => r.Minutes != null).ToList();
        var summary = new
        {
            gates = rows.Count, measured = measuredAll.Count, trips = rows.Select(r => r.TripId).Distinct().Count(),
            totalMinutes = measuredAll.Sum(r => r.Minutes!.Value), avgMinutes = measuredAll.Count == 0 ? (decimal?)null : Math.Round((decimal)measuredAll.Average(r => r.Minutes!.Value), 0),
            billableMinutes = rows.Sum(r => r.Billable ?? 0), overFree = rows.Count(r => r.Billable > 0),
            claimed = money ? rows.Sum(r => r.Claimed ?? 0) : (decimal?)null, approved = money ? rows.Sum(r => r.Approved ?? 0) : (decimal?)null,
            pending = money ? rows.Sum(r => r.Claimed ?? 0) - rows.Sum(r => r.Approved ?? 0) : (decimal?)null, carrierApproved = money ? rows.Sum(r => r.CarrierApproved ?? 0) : (decimal?)null,
        };
        var byCustomer = Group(rows.GroupBy(r => ((Guid?)r.CustomerId, r.Customer)));
        var bySite = Group(rows.GroupBy(r => ((Guid?)null, r.Site)));
        var byCarrier = Group(rows.GroupBy(r => (r.CarrierId, r.Carrier)));
        if (format != "xlsx") return Ok(new { summary, byCustomer, bySite, byCarrier, rows, money });

        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("الانتظار");
        ws.RightToLeft = true;
        var head = new List<string> { "رقم الرحلة", "رقم الطلب", "البوابة", "وقت الوصول (السعودية)", "العميل", "الموقع", "الناقل", "الانتظار (دقيقة)", "مدة البقاء في الموقع (دقيقة)",
            "الدقائق المجانية", "الدقائق المحتسبة", "مصدر الوقت (الوصول / البدء)", "حالة الرسوم", "حالة الرحلة" };
        if (money) head.InsertRange(13, ["المطالب بها (ر.س)", "المعتمدة (ر.س)", "حصة الناقل المعتمدة (ر.س)"]);
        for (var i = 0; i < head.Count; i++) ws.Cell(1, i + 1).Value = head[i];
        var r = 2;
        foreach (var x in rows)
        {
            var v = new List<object?> { x.TripNo, x.OrderNo, x.GateLabel, x.At, x.Customer, x.Site, x.Carrier, x.Minutes, x.OnSiteMinutes, x.Free, x.Billable, x.Source, x.ChargeStatus, x.Status };
            if (money) v.InsertRange(13, [x.Claimed, x.Approved, x.CarrierApproved]);
            for (var i = 0; i < v.Count; i++) ws.Cell(r, i + 1).Value = v[i] switch { decimal d => d, int n => n, null => "", var o => o.ToString() };
            r++;
        }
        ws.Row(1).Style.Font.Bold = true; ws.Row(1).Style.Fill.BackgroundColor = XLColor.FromHtml("#EBECFC");
        ws.Columns().AdjustToContents(); ws.SheetView.FreezeRows(1);
        void Sheet(string name, object groups)
        {
            var s = wb.AddWorksheet(name); s.RightToLeft = true;
            string[] h = money ? ["الاسم", "البوابات", "الانتظار الكلي (دقيقة)", "متوسط الانتظار (دقيقة)", "أطول انتظار", "الدقائق المحتسبة", "المطالب بها", "المعتمدة"]
                : ["الاسم", "البوابات", "الانتظار الكلي (دقيقة)", "متوسط الانتظار (دقيقة)", "أطول انتظار", "الدقائق المحتسبة"];
            for (var i = 0; i < h.Length; i++) s.Cell(1, i + 1).Value = h[i];
            var n = 2;
            foreach (dynamic g in (System.Collections.IEnumerable)groups)
            {
                object?[] v = money ? [g.name, g.gates, g.totalMinutes, g.avgMinutes, g.maxMinutes, g.billableMinutes, g.claimed, g.approved] : [g.name, g.gates, g.totalMinutes, g.avgMinutes, g.maxMinutes, g.billableMinutes];
                for (var i = 0; i < v.Length; i++) s.Cell(n, i + 1).Value = v[i] switch { decimal d => d, int k => k, null => "", var o => o.ToString() };
                n++;
            }
            s.Row(1).Style.Font.Bold = true; s.Columns().AdjustToContents();
        }
        Sheet("حسب العميل", byCustomer); Sheet("حسب الموقع", bySite); Sheet("حسب الناقل", byCarrier);
        var totals = new List<(string, decimal)> { ("البوابات", summary.gates), ("الانتظار الكلي (دقيقة)", summary.totalMinutes), ("متوسط الانتظار (دقيقة)", summary.avgMinutes ?? 0),
            ("الدقائق المحتسبة", summary.billableMinutes) };
        if (money) totals.AddRange([("رسوم الانتظار المطالب بها", summary.claimed ?? 0), ("رسوم الانتظار المعتمدة", summary.approved ?? 0), ("حصة الناقلين المعتمدة", summary.carrierApproved ?? 0)]);
        ReportGlossary.AddNotesSheet(wb, "تقرير الانتظار عند البوابة",
        [
            ("من تاريخ", from?.ToString("yyyy-MM-dd") ?? ""), ("إلى تاريخ", to?.ToString("yyyy-MM-dd") ?? ""),
            ("العميل", customerId is { } cu ? customers.GetValueOrDefault(cu)?.Name ?? "" : ""), ("الناقل", carrierId is { } ca ? carriers.GetValueOrDefault(ca) ?? "" : ""),
            ("الانتظار", "من الوصول للبوابة إلى بدء التحميل أو التفريغ؛ الرسوم المطالب بها = المعلّقة + المعتمدة (المرفوضة مستبعدة)"),
        ], rows.Count, totals, "وقت الوصول للبوابة");
        using var ms = new MemoryStream(); wb.SaveAs(ms);
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"waiting-{DateTime.UtcNow:yyyyMMdd}.xlsx");
    }
}
