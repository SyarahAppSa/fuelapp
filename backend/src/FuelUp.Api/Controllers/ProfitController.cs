using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

/// <summary>A money figure and where it comes from: "recorded" (a document: issued invoice, fuel receipt, approved allowance or bill),
/// "estimated" (a price, a tariff, a draft or an average) or "none" (nothing recorded and nothing to estimate from).</summary>
public record Figure(decimal Amount, string Basis, string? Source = null)
{
    public static readonly Figure None = new(0, "none");
}

public record TripProfit(Guid TripId, string TripNo, string Date, string Status, Guid? VehicleId, string Plate, string Driver, string Customer, string? OrderNo, Guid? CarrierId, string? Carrier,
    decimal Qty, Figure Revenue, Figure Fuel, Figure Allowance, Figure CarrierCost, Figure Toll, Figure Waiting, Figure Other)
{
    public decimal Costs => Fuel.Amount + Allowance.Amount + CarrierCost.Amount + Toll.Amount + Waiting.Amount + Other.Amount;
    public decimal Profit => Revenue.Amount - Costs;
    public decimal? Margin => Revenue.Amount == 0 ? null : Math.Round(Profit / Revenue.Amount * 100, 1);
    public bool Estimated => new[] { Revenue, Fuel, Allowance, CarrierCost, Toll, Waiting, Other }.Any(p => p.Basis == "estimated");
    public IEnumerable<(string Label, Figure Fig)> Parts() =>
        [("الإيراد", Revenue), ("الديزل", Fuel), ("مستحق السائق", Allowance), ("تكلفة الناقل", CarrierCost), ("رسوم الطريق", Toll), ("الانتظار", Waiting), ("تكاليف أخرى", Other)];
}

public record ProfitFilter(DateOnly? From, DateOnly? To, Guid? VehicleId, Guid? CustomerId, Guid? CarrierId, Guid? OrderId, IReadOnlyCollection<Guid>? OrderIds = null, Guid? TripId = null);

/// <summary>
/// «ربحية الرحلة والشاحنة»: one row per trip (not cancelled) whose operation date (the loading, else the creation) is in the period, each figure
/// labelled recorded / estimated / none, and per truck the sum of its trips plus its costs not tied to a trip in the period. The truck report is
/// built from the very same trip rows, so trip totals + costs without a trip = truck totals, on screen and in Excel.
/// </summary>
public class ProfitService(FuelUpDb db)
{
    public async Task<(List<TripProfit> Trips, List<OperatingCost> Unattached)> BuildAsync(ProfitFilter f, CancellationToken ct = default)
    {
        var (fs, te) = KsaPeriod.Bounds(f.From, f.To);
        var q = db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Where(t => t.Status != TripStatus.Cancelled);
        if (f.VehicleId is { } v) q = q.Where(t => t.VehicleId == v);
        if (f.CustomerId is { } c) q = q.Where(t => t.CustomerId == c);
        // a staged trip belongs to every carrier of its stages (and no longer to the carrier of its first truck alone)
        if (f.CarrierId is { } ca) q = q.Where(t => db.TripStages.Any(s => s.TripId == t.Id && s.CarrierId == ca) || (t.CarrierId == ca && !db.TripStages.Any(s => s.TripId == t.Id)));
        if (f.TripId is { } tid) q = q.Where(t => t.Id == tid);
        if (f.OrderId is { } o) q = q.Where(t => t.OrderId == o);
        if (f.OrderIds is { } os) q = q.Where(t => t.OrderId != null && os.Contains(t.OrderId.Value));
        if (fs != null) q = q.Where(t => (t.Loading != null ? t.Loading.At : t.CreatedAt) >= fs);
        if (te != null) q = q.Where(t => (t.Loading != null ? t.Loading.At : t.CreatedAt) < te);
        var trips = await q.ToListAsync(ct);
        var ids = trips.Select(t => t.Id).ToList();

        var invLines = await db.InvoiceLines.Where(l => l.TripId != null && ids.Contains(l.TripId.Value)).Join(db.Invoices, l => l.InvoiceId, i => i.Id, (l, i) => new { TripId = l.TripId!.Value, l.Amount, i.No, i.Status }).ToListAsync(ct);
        var oids = trips.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).Distinct().ToList();
        var orders = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, ct);
        // project trips: the amount the reviewer approved in a progress certificate is the best estimate until the certificate is invoiced
        var certLines = await db.CertificateLines.Where(l => l.TripId != null && ids.Contains(l.TripId.Value) && l.Status == CertLineStatus.Approved)
            .Join(db.Certificates, l => l.CertificateId, c => c.Id, (l, c) => new { TripId = l.TripId!.Value, l.ApprovedAmount, c.No }).ToListAsync(ct);
        var charges = await db.TripCharges.Where(x => ids.Contains(x.TripId) && x.Status == ApprovalState.Approved).ToListAsync(ct);
        var costs = await db.OperatingCosts.Where(x => x.TripId != null && ids.Contains(x.TripId.Value)).ToListAsync(ct);
        var allowances = await db.DriverAllowances.Where(x => ids.Contains(x.TripId) && x.Status != ApprovalState.Rejected).ToDictionaryAsync(x => x.TripId, ct);
        var billLines = await db.CarrierBillLines.Where(l => l.TripId != null && ids.Contains(l.TripId.Value)).Join(db.CarrierBills, l => l.BillId, b => b.Id, (l, b) => new { TripId = l.TripId!.Value, l.StageId, l.Amount, b.No, b.Status })
            .ToListAsync(ct);
        var stages = (await db.TripStages.Where(s => ids.Contains(s.TripId)).ToListAsync(ct)).ToLookup(s => s.TripId);
        var stageBills = billLines.Where(x => x.StageId != null).ToDictionary(x => x.StageId!.Value, x => (x.Amount, x.Status == BillStatus.Approved, x.No));
        var carriers = await db.Carriers.ToDictionaryAsync(x => x.Id, x => x.Name, ct);
        var allowanceLines = await db.Tariffs.Where(t => t.Side == TariffSide.Allowance && t.IsActive).ToListAsync(ct);
        var vkinds = await db.Vehicles.ToDictionaryAsync(x => x.Id, x => x.Kind, ct);
        // fuel estimate of a trip without a fuel record: the truck's average fuel cost per trip over the trips that have one (last 180 days)
        var since = DateTimeOffset.UtcNow.AddDays(-180);
        var fuelAvg = (await db.OperatingCosts.Where(x => x.Kind == CostKind.Fuel && x.TripId != null && x.At >= since).Select(x => new { x.VehicleId, x.TripId, x.Amount }).ToListAsync(ct))
            .GroupBy(x => x.VehicleId).ToDictionary(g => g.Key, g => Math.Round(g.GroupBy(x => x.TripId).Average(t => t.Sum(x => x.Amount)), 2));

        var rows = new List<TripProfit>();
        foreach (var t in trips)
        {
            var ord = t.OrderId is { } oid ? orders.GetValueOrDefault(oid) : null;
            var qty = OrderRules.Receipt(t) ?? OrderRules.Planned(t);

            // revenue: issued invoice lines; else a draft invoice; else the order's price × quantity (+ approved charges)
            Figure revenue;
            var lines = invLines.Where(l => l.TripId == t.Id).ToList();
            if (lines.Count > 0 && lines.All(l => l.Status == InvoiceStatus.Issued)) revenue = new(lines.Sum(l => l.Amount), "recorded", string.Join("، ", lines.Select(l => l.No).Distinct()));
            else if (lines.Count > 0) revenue = new(lines.Sum(l => l.Amount), "estimated", "مسودة فاتورة " + string.Join("، ", lines.Select(l => l.No).Distinct()));
            else if (certLines.FirstOrDefault(x => x.TripId == t.Id) is { } cl) revenue = new(cl.ApprovedAmount ?? 0, "estimated", $"المعتمد في المستخلص {cl.No}");
            else
            {
                var perTrip = ord is { RateBasis: RateBasis.PerTrip, Type: OrderType.Transport };
                var price = ord is null ? t.Rate ?? 0 : InvoiceMath.UnitPrice(ord.Type, ord.TransportRatePerLiter, ord.FuelPricePerLiter);
                var amount = (perTrip ? InvoiceMath.Round(price) : InvoiceMath.LineAmount(qty, price)) + charges.Where(x => x.TripId == t.Id).Sum(x => x.Amount);
                revenue = amount == 0 ? Figure.None : new(amount, "estimated", perTrip ? "سعر الرحلة في الطلب" : "الكمية × سعر الطلب");
            }

            var mine = costs.Where(x => x.TripId == t.Id).ToList();
            Figure Sum(CostKind k) { var l = mine.Where(x => x.Kind == k).ToList(); return l.Count == 0 ? Figure.None : new(l.Sum(x => x.Amount), "recorded", string.Join("، ", l.Select(x => x.Vendor ?? x.Source).Distinct())); }
            var fuel = Sum(CostKind.Fuel);
            if (fuel.Basis == "none" && t.CarrierId is null && t.VehicleId is { } vid && fuelAvg.TryGetValue(vid, out var avg)) fuel = new(avg, "estimated", "متوسط ديزل الشاحنة للرحلة");

            Figure allowance = Figure.None;
            if (allowances.TryGetValue(t.Id, out var al)) allowance = new(al.Amount, al.Status == ApprovalState.Approved ? "recorded" : "estimated", al.Status == ApprovalState.Approved ? "رد معتمد" : "رد بانتظار الاعتماد");
            else if (t.CarrierId is null)
            {
                var day = Ksa.Day(t.Loading?.At ?? t.CreatedAt);
                var hit = TariffMatch.Find(allowanceLines, new Lane(TariffSide.Allowance, day, t.CustomerId, null, t.StationId, t.Product, t.VehicleId is { } vv ? vkinds.GetValueOrDefault(vv) : null));
                if (hit != null) allowance = new(TariffMatch.Price(hit.Basis, hit.Rate, OrderRules.Planned(t), 1, hit.MinCharge), "estimated", "تعرفة الرد");
            }

            Figure carrier = Figure.None;
            if (stages[t.Id].Any())
            {
                // «رحلة متعددة المراحل»: the transport cost is the sum of every stage (its bill line when billed, else its agreed cost)
                var parts = StageCost.Parts(stages[t.Id], stageBills);
                var total = parts.Sum(p => p.Amount);
                carrier = total == 0 && parts.All(p => !p.Recorded) ? Figure.None
                    : new(total, parts.All(p => p.Recorded) ? "recorded" : "estimated", $"{parts.Count} مراحل: " + string.Join("، ", parts.Select(p => $"{p.Seq}) {p.Source}")));
            }
            else if (t.CarrierId == null && billLines.Any(x => x.TripId == t.Id))
            {
                // an own-fleet trip partly subcontracted, billed by name (فاتورة مورد على الرحلة)
                var bl = billLines.Where(x => x.TripId == t.Id).ToList();
                carrier = new(bl.Sum(x => x.Amount), bl.All(x => x.Status == BillStatus.Approved) ? "recorded" : "estimated", "فاتورة " + string.Join("، ", bl.Select(x => x.No)));
            }
            else if (t.CarrierId != null)
            {
                var bl = billLines.Where(x => x.TripId == t.Id).ToList();
                if (bl.Count > 0) carrier = new(bl.Sum(x => x.Amount), bl.All(x => x.Status == BillStatus.Approved) ? "recorded" : "estimated", "فاتورة الناقل " + string.Join("، ", bl.Select(x => x.No)));
                else if (t.CarrierCost is { } cc) carrier = new(cc, "estimated", t.CarrierCostSource == "quote" ? "سعر الناقل في العرض" : "تعرفة الناقل");
            }

            var other = mine.Where(x => x.Kind is CostKind.Other or CostKind.Maintenance).ToList();
            rows.Add(new TripProfit(t.Id, t.No, Ksa.Text(t.Loading?.At ?? t.CreatedAt), TripWorkflow.Label(t.Status), t.VehicleId, t.Snapshot?.Plate ?? "", t.Snapshot?.DriverName ?? "",
                t.Snapshot?.CustomerName ?? "", ord?.No, t.CarrierId,
                stages[t.Id].Any() ? string.Join(" ← ", stages[t.Id].OrderBy(x => x.Seq).Select(x => x.CarrierName)) : t.CarrierId is { } cid ? carriers.GetValueOrDefault(cid) : null, qty,
                revenue, fuel, allowance, carrier, Sum(CostKind.Toll), Waiting(Sum(CostKind.Waiting), charges.Where(x => x.TripId == t.Id && x.CarrierAmount is > 0).ToList()),
                other.Count == 0 ? Figure.None : new(other.Sum(x => x.Amount), "recorded")));
        }

        // costs of the trucks in the period that are not tied to a trip (only for the trucks in scope)
        var uq = db.OperatingCosts.Where(x => x.TripId == null);
        if (f.VehicleId is { } fv) uq = uq.Where(x => x.VehicleId == fv);
        if (fs != null) uq = uq.Where(x => x.At >= fs);
        if (te != null) uq = uq.Where(x => x.At < te);
        var unattached = f.CustomerId is null && f.OrderId is null && f.OrderIds is null && f.CarrierId is null ? await uq.OrderBy(x => x.At).ToListAsync(ct) : [];
        return (rows.OrderBy(r => r.Date).ToList(), unattached);
    }

    /// <summary>Waiting cost: recorded waiting costs of the truck, plus the carrier's share of approved waiting charges (buy side of the contract tariff).</summary>
    private static Figure Waiting(Figure costs, List<TripCharge> carrierShare)
    {
        if (carrierShare.Count == 0) return costs;
        var share = carrierShare.Sum(x => x.CarrierAmount ?? 0);
        return new(costs.Amount + share, "recorded", string.Join("، ", new[] { costs.Source, "حصة الناقل من رسوم الانتظار المعتمدة" }.Where(x => !string.IsNullOrEmpty(x))));
    }

    public static object Totals(IEnumerable<TripProfit> rows)
    {
        var l = rows.ToList();
        return new
        {
            trips = l.Count, revenue = l.Sum(r => r.Revenue.Amount), fuel = l.Sum(r => r.Fuel.Amount), allowance = l.Sum(r => r.Allowance.Amount), carrier = l.Sum(r => r.CarrierCost.Amount),
            toll = l.Sum(r => r.Toll.Amount), waiting = l.Sum(r => r.Waiting.Amount), other = l.Sum(r => r.Other.Amount), costs = l.Sum(r => r.Costs), profit = l.Sum(r => r.Profit),
            estimatedTrips = l.Count(r => r.Estimated),
        };
    }
}

[ApiController, Route("api/reports"), Module(Modules.Logistics)]
public class ProfitReportsController(FuelUpDb db, ActorAccessor actor, ProfitService svc) : ControllerBase
{
    private static object Row(TripProfit r) => new
    {
        r.TripId, r.TripNo, r.Date, r.Status, r.VehicleId, r.Plate, r.Driver, r.Customer, r.OrderNo, r.CarrierId, r.Carrier, r.Qty,
        r.Revenue, r.Fuel, r.Allowance, carrierCost = r.CarrierCost, r.Toll, r.Waiting, r.Other, costs = r.Costs, profit = r.Profit, margin = r.Margin, estimated = r.Estimated,
    };

    [HttpGet("trip-profit")]
    public async Task<IActionResult> TripProfit([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? vehicleId, [FromQuery] Guid? customerId,
        [FromQuery] Guid? carrierId, [FromQuery] Guid? orderId, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var f = new ProfitFilter(from, to, vehicleId, customerId, carrierId, orderId);
        var (rows, _) = await svc.BuildAsync(f);
        if (format != "xlsx") return Ok(new { summary = ProfitService.Totals(rows), rows = rows.Select(Row) });
        a.Require(Section.Export, PermissionLevel.Edit);
        using var wb = new XLWorkbook();
        TripSheet(wb, "ربحية الرحلات", rows);
        await Notes(wb, "تقرير ربحية الرحلات", f, rows.Count, rows, []);
        return Xlsx(wb, "trip-profit");
    }

    [HttpGet("truck-profit")]
    public async Task<IActionResult> TruckProfit([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? vehicleId, [FromQuery] string? format)
    {
        var a = await actor.GetAsync(); a.Require(Section.Costs, PermissionLevel.View);
        var f = new ProfitFilter(from, to, vehicleId, null, null, null);
        var (rows, unattached) = await svc.BuildAsync(f);
        var plates = await db.Vehicles.ToDictionaryAsync(v => v.Id, v => new { v.Plate, v.CarrierId });
        // one row per truck; trips without a truck get their own row «بدون شاحنة» so the truck table adds up to the trip report
        var vids = rows.Select(r => r.VehicleId).Concat(unattached.Select(u => (Guid?)u.VehicleId)).Distinct().ToList();
        var trucks = vids.Select(vk =>
        {
            var v = vk ?? Guid.Empty;
            var tr = rows.Where(r => r.VehicleId == vk).ToList();
            var un = unattached.Where(u => u.VehicleId == v).ToList();
            decimal U(CostKind k) => un.Where(x => x.Kind == k).Sum(x => x.Amount);
            var fuel = tr.Sum(r => r.Fuel.Amount) + U(CostKind.Fuel);
            var toll = tr.Sum(r => r.Toll.Amount) + U(CostKind.Toll);
            var waiting = tr.Sum(r => r.Waiting.Amount) + U(CostKind.Waiting);
            var other = tr.Sum(r => r.Other.Amount) + U(CostKind.Other) + U(CostKind.Maintenance);
            var revenue = tr.Sum(r => r.Revenue.Amount);
            var costs = fuel + tr.Sum(r => r.Allowance.Amount) + tr.Sum(r => r.CarrierCost.Amount) + toll + waiting + other;
            return new TruckRow(v, vk is null ? "بدون شاحنة" : plates.GetValueOrDefault(v)?.Plate ?? "", plates.GetValueOrDefault(v)?.CarrierId != null, tr.Count, tr.Sum(r => r.Qty), revenue, fuel, tr.Sum(r => r.Allowance.Amount),
                tr.Sum(r => r.CarrierCost.Amount), toll, waiting, other, un.Sum(x => x.Amount), costs, revenue - costs, revenue == 0 ? null : Math.Round((revenue - costs) / revenue * 100, 1), tr.Count(r => r.Estimated),
                un.Where(x => x.Kind == CostKind.Fuel).Sum(x => x.Liters ?? 0));
        }).OrderByDescending(x => x.Profit).ToList();
        var fuelLiters = (await db.OperatingCosts.Where(x => x.Kind == CostKind.Fuel && x.TripId != null).Select(x => new { x.TripId, x.Liters }).ToListAsync())
            .Where(x => rows.Any(r => r.TripId == x.TripId)).Sum(x => x.Liters ?? 0) + unattached.Where(x => x.Kind == CostKind.Fuel).Sum(x => x.Liters ?? 0);
        var summary = new
        {
            trucks = trucks.Count, trips = rows.Count, revenue = trucks.Sum(x => x.Revenue), costs = trucks.Sum(x => x.Costs), profit = trucks.Sum(x => x.Profit), unattached = unattached.Sum(x => x.Amount),
            fuelLiters, tripProfit = rows.Sum(r => r.Profit),
        };
        if (format != "xlsx") return Ok(new { summary, trucks, unattached = unattached.Select(u => new { u.Id, kind = LogisticsLabels.Cost(u.Kind), u.VehicleId, u.Plate, u.At, u.Liters, u.Amount, u.Vendor, u.Note }) });

        a.Require(Section.Export, PermissionLevel.Edit);
        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("ربحية الشاحنات"); ws.RightToLeft = true;
        string[] head = ["الشاحنة", "ناقل خارجي", "عدد الرحلات", "الكمية (لتر)", "الإيراد", "الديزل", "مستحق السائق", "تكلفة الناقل", "رسوم الطريق", "الانتظار", "تكاليف أخرى",
            "منها تكاليف غير مرتبطة برحلة", "إجمالي التكاليف", "الربح", "هامش الربح %", "رحلات بأرقام تقديرية"];
        Head(ws, head);
        var r = 2;
        foreach (var x in trucks)
        {
            object?[] v = [x.Plate, x.Carrier ? "نعم" : "", x.Trips, x.Qty, x.Revenue, x.Fuel, x.Allowance, x.CarrierCost, x.Toll, x.Waiting, x.Other, x.Unattached, x.Costs, x.Profit, x.Margin, x.EstimatedTrips];
            Put(ws, r++, v);
        }
        object?[] tot = ["الإجمالي", "", trucks.Sum(x => x.Trips), trucks.Sum(x => x.Qty), trucks.Sum(x => x.Revenue), trucks.Sum(x => x.Fuel), trucks.Sum(x => x.Allowance), trucks.Sum(x => x.CarrierCost),
            trucks.Sum(x => x.Toll), trucks.Sum(x => x.Waiting), trucks.Sum(x => x.Other), trucks.Sum(x => x.Unattached), trucks.Sum(x => x.Costs), trucks.Sum(x => x.Profit), null, trucks.Sum(x => x.EstimatedTrips)];
        Put(ws, r, tot); ws.Row(r).Style.Font.Bold = true;
        Finish(ws);
        // the same trip rows, so each truck line can be checked against its trips; plus the costs without a trip
        TripSheet(wb, "رحلات الشاحنات", rows.OrderBy(x => x.Plate).ThenBy(x => x.Date).ToList());
        var us = wb.AddWorksheet("تكاليف بلا رحلة"); us.RightToLeft = true;
        Head(us, ["الشاحنة", "النوع", "التاريخ", "اللترات", "المبلغ", "المورد", "ملاحظة"]);
        r = 2;
        foreach (var u in unattached) Put(us, r++, [u.Plate, LogisticsLabels.Cost(u.Kind), Ksa.Text(u.At), u.Liters, u.Amount, u.Vendor, u.Note]);
        Finish(us);
        await Notes(wb, "تقرير ربحية الشاحنات", f, rows.Count, rows, unattached);
        return Xlsx(wb, "truck-profit");
    }

    public record TruckRow(Guid VehicleId, string Plate, bool Carrier, int Trips, decimal Qty, decimal Revenue, decimal Fuel, decimal Allowance, decimal CarrierCost, decimal Toll, decimal Waiting,
        decimal Other, decimal Unattached, decimal Costs, decimal Profit, decimal? Margin, int EstimatedTrips, decimal UnattachedLiters);

    private static readonly XLColor Est = XLColor.FromHtml("#FFF4D6");

    private static void TripSheet(XLWorkbook wb, string name, List<TripProfit> rows)
    {
        var ws = wb.AddWorksheet(name); ws.RightToLeft = true;
        string[] head = ["رقم الرحلة", "التاريخ (السعودية)", "الحالة", "الشاحنة", "السائق", "العميل", "رقم الطلب", "الناقل", "الكمية (لتر)", "الإيراد", "الديزل", "مستحق السائق",
            "تكلفة الناقل", "رسوم الطريق", "الانتظار", "تكاليف أخرى", "إجمالي التكاليف", "الربح", "هامش الربح %", "فيها أرقام تقديرية", "مصدر الأرقام"];
        Head(ws, head);
        var r = 2;
        foreach (var x in rows)
        {
            object?[] v = [x.TripNo, x.Date, x.Status, x.Plate, x.Driver, x.Customer, x.OrderNo, x.Carrier ?? "أسطول الشركة", x.Qty, x.Revenue.Amount, x.Fuel.Amount, x.Allowance.Amount,
                x.CarrierCost.Amount, x.Toll.Amount, x.Waiting.Amount, x.Other.Amount, x.Costs, x.Profit, x.Margin, x.Estimated ? "نعم" : "",
                string.Join(" | ", x.Parts().Where(p => p.Fig.Basis != "none").Select(p => $"{p.Label}: {(p.Fig.Basis == "recorded" ? "مسجّل" : "تقديري")}{(p.Fig.Source is null ? "" : " (" + p.Fig.Source + ")")}"))];
            Put(ws, r, v);
            var parts = new[] { x.Revenue, x.Fuel, x.Allowance, x.CarrierCost, x.Toll, x.Waiting, x.Other };
            for (var i = 0; i < parts.Length; i++) if (parts[i].Basis == "estimated") ws.Cell(r, 10 + i).Style.Fill.BackgroundColor = Est;
            r++;
        }
        object?[] tot = ["الإجمالي", "", "", "", "", "", "", "", rows.Sum(x => x.Qty), rows.Sum(x => x.Revenue.Amount), rows.Sum(x => x.Fuel.Amount), rows.Sum(x => x.Allowance.Amount),
            rows.Sum(x => x.CarrierCost.Amount), rows.Sum(x => x.Toll.Amount), rows.Sum(x => x.Waiting.Amount), rows.Sum(x => x.Other.Amount), rows.Sum(x => x.Costs), rows.Sum(x => x.Profit), null, rows.Count(x => x.Estimated), ""];
        Put(ws, r, tot); ws.Row(r).Style.Font.Bold = true;
        Finish(ws);
    }

    private static void Head(IXLWorksheet ws, string[] head) { for (var i = 0; i < head.Length; i++) ws.Cell(1, i + 1).Value = head[i]; }
    private static void Put(IXLWorksheet ws, int r, object?[] v)
    {
        for (var i = 0; i < v.Length; i++)
            ws.Cell(r, i + 1).Value = v[i] switch { decimal d => d, int n => n, null => "", var o => XLCellValue.FromObject(o.ToString()) };
    }
    private static void Finish(IXLWorksheet ws)
    {
        ws.Row(1).Style.Font.Bold = true; ws.Row(1).Style.Fill.BackgroundColor = XLColor.FromHtml("#EBECFC");
        ws.Columns().AdjustToContents(); ws.SheetView.FreezeRows(1);
    }

    private async Task Notes(XLWorkbook wb, string title, ProfitFilter f, int count, List<TripProfit> rows, List<OperatingCost> unattached)
    {
        async Task<string> Name<T>(IQueryable<T> set, Guid? id, Func<T, string> label) where T : Entity =>
            id is null ? "" : await set.FirstOrDefaultAsync(x => x.Id == id) is { } e ? label(e) : id.ToString()!;
        ReportGlossary.AddNotesSheet(wb, title,
        [
            ("من تاريخ", f.From?.ToString("yyyy-MM-dd") ?? ""), ("إلى تاريخ", f.To?.ToString("yyyy-MM-dd") ?? ""), ("الشاحنة", await Name(db.Vehicles, f.VehicleId, v => v.Plate)),
            ("العميل", await Name(db.Customers, f.CustomerId, c => c.Name)), ("الناقل", await Name(db.Carriers, f.CarrierId, c => c.Name)),
            ("الأرقام", "الخلايا المظللة بالأصفر تقديرية (سعر الطلب، تعرفة، مسودة، متوسط)؛ غير المظللة مسجّلة بمستند (فاتورة صادرة، إيصال ديزل، رد أو فاتورة ناقل معتمدة)."),
        ], count,
        [
            ("الإيراد", rows.Sum(x => x.Revenue.Amount)), ("تكاليف الرحلات", rows.Sum(x => x.Costs)), ("ربح الرحلات", rows.Sum(x => x.Profit)),
            ("تكاليف الشاحنات غير المرتبطة برحلة", unattached.Sum(x => x.Amount)), ("الربح بعد التكاليف غير المرتبطة", rows.Sum(x => x.Profit) - unattached.Sum(x => x.Amount)),
            ("رحلات فيها أرقام تقديرية", rows.Count(x => x.Estimated)),
        ], "تاريخ التحميل عند موقع التعبئة (أو تاريخ إنشاء الرحلة قبل التحميل)");
    }

    private FileContentResult Xlsx(XLWorkbook wb, string name)
    {
        using var ms = new MemoryStream(); wb.SaveAs(ms);
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"{name}-{DateTime.UtcNow:yyyyMMdd}.xlsx");
    }
}
