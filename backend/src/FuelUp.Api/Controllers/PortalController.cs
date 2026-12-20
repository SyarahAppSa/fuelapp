using System.ComponentModel.DataAnnotations;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record CarrierResponseInput(bool Accept, [StringLength(500)] string? Note);

/// <summary>
/// «البوابة»: what an external carrier or contractor sees with its own account. Portal users hold no office section, so every other
/// endpoint refuses them; here every query is filtered by the carrier or the sites bound to the account (never by a parameter the
/// caller chooses). A carrier sees its orders, trips, its own price and bills — never the selling price, other carriers or other trips.
/// A contractor sees its sites: deliveries with receipt and meter, tank balances and consumption per equipment, invoices and cost per site.
/// «PDF رسمي» (…/pdf) reuses the office builder <see cref="OfficialDocs"/> on the account's own records only: someone else's → 404.
/// </summary>
[ApiController, Route("api/portal"), Authorize, Module(Modules.Portal)]
public class PortalController(FuelUpDb db, ActorAccessor actor, AuditWriter audit, FileStore? store = null) : ControllerBase
{
    private async Task<(Actor A, Carrier C)> CarrierAsync()
    {
        var a = await actor.GetAsync();
        if (a.Role != Role.Carrier || a.CarrierId is not { } cid) throw new ForbiddenException();
        var c = await db.Carriers.FirstOrDefaultAsync(x => x.Id == cid && x.IsActive) ?? throw new ForbiddenException();
        return (a, c);
    }

    private async Task<(Actor A, List<Customer> Sites)> ContractorAsync()
    {
        var a = await actor.GetAsync();
        if (a.Role != Role.Contractor || a.SiteIds is not { Count: > 0 } ids) throw new ForbiddenException();
        return (a, await db.Customers.Where(c => ids.Contains(c.Id)).OrderBy(c => c.Name).ToListAsync());
    }

    /// <summary>The consultant («استشاري») and the project contracts it reviews (never a parameter: the account's own list).</summary>
    private async Task<(Actor A, List<Contract> Contracts)> ConsultantAsync()
    {
        var a = await actor.GetAsync();
        if (a.Role != Role.Consultant || a.ContractIds is not { Count: > 0 } ids) throw new ForbiddenException();
        return (a, await db.Contracts.Where(c => ids.Contains(c.Id)).OrderBy(c => c.No).ToListAsync());
    }

    [HttpGet("me")]
    public async Task<IActionResult> Me()
    {
        var a = await actor.GetAsync();
        if (a.Role == Role.Carrier) { var (_, c) = await CarrierAsync(); return Ok(new { kind = "carrier", carrier = new { c.Id, c.Name } }); }
        if (a.Role == Role.Contractor) { var (_, s) = await ContractorAsync(); return Ok(new { kind = "contractor", sites = s.Select(x => new { x.Id, x.Name, x.Project, x.Site }) }); }
        if (a.Role == Role.Consultant) { var (_, cs) = await ConsultantAsync(); return Ok(new { kind = "consultant", contracts = cs.Select(x => new { x.Id, x.No, x.Title, x.CustomerName }) }); }
        throw new ForbiddenException();
    }

    // ───────────── carrier ─────────────

    /// <summary>Orders given to this carrier (open ones), with its own price and expected amount and its answer.</summary>
    [HttpGet("carrier/orders")]
    public async Task<IActionResult> CarrierOrders()
    {
        var (_, c) = await CarrierAsync();
        var rows = await db.Orders.Where(o => o.CarrierId == c.Id && o.Status != OrderStatus.Cancelled).OrderByDescending(o => o.CreatedAt).Take(ExportMode.Cap(HttpContext, 300)).ToListAsync();
        var ids = rows.Select(o => o.Id).ToList();
        var trips = await db.Trips.Where(t => t.OrderId != null && ids.Contains(t.OrderId.Value) && t.CarrierId == c.Id && t.Status != TripStatus.Cancelled)
            .GroupBy(t => t.OrderId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key!.Value, x => x.n);
        return Ok(rows.Select(o => new
        {
            o.Id, o.No, site = o.CustomerName, address = o.Site, o.Product, qty = o.QtyRequested, o.RequestedFrom, o.RequestedTo,
            status = o.Status, statusLabel = OrderRules.StatusLabel(o.Status), basis = o.RateBasis, basisLabel = TariffMatch.BasisLabel(o.RateBasis), rate = o.CarrierRate,
            expected = o.CarrierRate is { } r ? TariffMatch.Price(o.RateBasis, r, o.QtyRequested, Math.Max(1, trips.GetValueOrDefault(o.Id))) : (decimal?)null,
            trips = trips.GetValueOrDefault(o.Id), accepted = o.CarrierAccepted, o.CarrierRespondedAt, o.CarrierResponseNote,
        }));
    }

    /// <summary>The carrier accepts or declines an order given to it (declining needs a reason and is refused once its trucks are dispatched).</summary>
    [HttpPost("carrier/orders/{id:guid}/respond")]
    public async Task<IActionResult> Respond(Guid id, CarrierResponseInput i)
    {
        var (a, c) = await CarrierAsync();
        var o = await db.Orders.FirstOrDefaultAsync(x => x.Id == id && x.CarrierId == c.Id) ?? throw new NotFoundException("الطلب");
        if (o.Status is OrderStatus.Closed or OrderStatus.Cancelled or OrderStatus.Delivered) throw new DomainException($"الطلب {OrderRules.StatusLabel(o.Status)}.");
        if (!i.Accept && string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب الاعتذار.");
        if (!i.Accept && await db.Trips.AnyAsync(t => t.OrderId == id && t.CarrierId == c.Id && t.Status != TripStatus.Cancelled))
            throw new DomainException("بدأ تنفيذ رحلات هذا الطلب بشاحناتك؛ تواصل مع التشغيل.");
        if (o.CarrierAccepted == i.Accept) return Ok(new { o.Id, accepted = o.CarrierAccepted });
        (o.CarrierAccepted, o.CarrierRespondedAt, o.CarrierResponseNote) = (i.Accept, DateTimeOffset.UtcNow, i.Note?.Trim());
        audit.Write(a, "order", o.Id, i.Accept ? "قبول الناقل للطلب" : "اعتذار الناقل عن الطلب", $"{c.Name}" + (string.IsNullOrWhiteSpace(i.Note) ? "" : " — " + i.Note.Trim()));
        // tell the people who can dispatch (office users with Ops: Edit)
        var ops = await db.UserPermissions.Where(p => p.Section == Section.Ops && p.Level == PermissionLevel.Edit).Select(p => p.UserId).Distinct().ToListAsync();
        foreach (var u in ops)
            db.Notifications.Add(new Notification { UserId = u, At = DateTimeOffset.UtcNow, Ref = $"order:{o.Id}",
                Text = i.Accept ? $"قبل الناقل «{c.Name}» الطلب {o.No}." : $"اعتذر الناقل «{c.Name}» عن الطلب {o.No}: {i.Note!.Trim()}" });
        await db.SaveChangesAsync();
        return Ok(new { o.Id, accepted = o.CarrierAccepted });
    }

    /// <summary>This carrier's trips with quantities and its price, billed / paid state. xlsx with format=xlsx.</summary>
    [HttpGet("carrier/trips")]
    public async Task<IActionResult> CarrierTrips([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? format)
    {
        var (_, c) = await CarrierAsync();
        var (fs, te) = KsaPeriod.Bounds(from, to);
        // a trip carried in stages by several carriers shows here only as this carrier's own stage(s): its truck, driver, leg and price
        var myStages = await db.TripStages.Where(x => x.CarrierId == c.Id).ToListAsync();
        var stagedIds = myStages.Select(x => x.TripId).Distinct().ToList();
        var q = db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Include(t => t.Handovers)
            .Where(t => (t.CarrierId == c.Id && !db.TripStages.Any(x => x.TripId == t.Id)) || stagedIds.Contains(t.Id));
        if (fs != null) q = q.Where(t => t.CreatedAt >= fs);
        if (te != null) q = q.Where(t => t.CreatedAt < te);
        var trips = await q.OrderByDescending(t => t.CreatedAt).Take(ExportMode.Cap(HttpContext, 2000)).ToListAsync();
        var ids = trips.Select(t => t.Id).ToList();
        var lastSeq = (await db.TripStages.Where(x => ids.Contains(x.TripId)).GroupBy(x => x.TripId).Select(g => new { g.Key, max = g.Max(x => x.Seq) }).ToListAsync())
            .ToDictionary(x => x.Key, x => x.max);
        var lines = await db.CarrierBillLines.Where(l => l.TripId != null && ids.Contains(l.TripId.Value)).ToListAsync();
        var billIds = lines.Select(l => l.BillId).Distinct().ToList();
        var bills = await db.CarrierBills.Where(b => billIds.Contains(b.Id) && b.CarrierId == c.Id).ToDictionaryAsync(b => b.Id);
        var oids = trips.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).Distinct().ToList();
        var orderNos = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
        var rows = trips.SelectMany(t =>
        {
            var own = myStages.Where(x => x.TripId == t.Id).OrderBy(x => x.Seq).ToList();
            if (own.Count == 0)
            {
                var line = lines.FirstOrDefault(l => l.TripId == t.Id && l.StageId == null && bills.ContainsKey(l.BillId));
                var bill = line is null ? null : bills.GetValueOrDefault(line.BillId);
                return [new CarrierTripRow(t.Id, t.No, Ksa.Text(t.Loading?.At ?? t.CreatedAt), TripWorkflow.Label(t.Status), t.Snapshot?.Plate ?? "", t.Snapshot?.DriverName ?? "",
                    t.Snapshot?.CustomerName ?? "", t.OrderId is { } o ? orderNos.GetValueOrDefault(o) : null, t.Product, t.Loading?.Qty,
                    t.Deliveries.Count == 0 ? null : t.Deliveries.Sum(Portal.Delivered), line?.Amount ?? t.CarrierCost, bill?.No, bill is null ? null : bill.Status == BillStatus.Approved ? "معتمدة" : "مسودة")];
            }
            return own.Select(st =>
            {
                var line = lines.FirstOrDefault(l => l.StageId == st.Id && bills.ContainsKey(l.BillId));
                var bill = line is null ? null : bills.GetValueOrDefault(line.BillId);
                var inbound = t.Handovers.FirstOrDefault(h => h.ToStageId == st.Id);
                var last = lastSeq.GetValueOrDefault(t.Id) == st.Seq;
                return new CarrierTripRow(t.Id, t.No, Ksa.Text(st.StartedAt ?? t.Loading?.At ?? t.CreatedAt), StageCost.Label(st.Status), st.Plate ?? "", st.DriverName ?? "",
                    last ? t.Snapshot?.CustomerName ?? "" : st.To, t.OrderId is { } o ? orderNos.GetValueOrDefault(o) : null, t.Product,
                    st.Seq == 1 ? t.Loading?.Qty : inbound?.ReceivedQty ?? inbound?.Qty, last && t.Deliveries.Count > 0 ? t.Deliveries.Sum(Portal.Delivered) : null,
                    line?.Amount ?? st.Cost, bill?.No, bill is null ? null : bill.Status == BillStatus.Approved ? "معتمدة" : "مسودة", $"المرحلة {st.Seq}: {st.From} ← {st.To}", st.Id);
            });
        }).ToList();
        var summary = new { trips = rows.Count, loaded = rows.Sum(r => r.Loaded ?? 0), delivered = rows.Sum(r => r.Delivered ?? 0), amount = rows.Sum(r => r.Amount ?? 0),
            unbilled = rows.Where(r => r.BillNo == null).Sum(r => r.Amount ?? 0) };
        if (format != "xlsx") return Ok(new { summary, rows });
        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("رحلاتي"); ws.RightToLeft = true;
        string[] head = ["رقم الرحلة", "التاريخ (السعودية)", "الحالة", "الشاحنة", "السائق", "الموقع", "رقم الطلب", "المنتج", "المحمّل / المستلم (لتر)", "المسلّم (لتر)", "المبلغ المستحق", "فاتورتي", "حالة الفاتورة", "المرحلة"];
        for (var k = 0; k < head.Length; k++) ws.Cell(1, k + 1).Value = head[k];
        var n = 2;
        foreach (var r in rows)
        {
            object?[] v = [r.TripNo, r.Date, r.Status, r.Plate, r.Driver, r.Site, r.OrderNo, r.Product, r.Loaded, r.Delivered, r.Amount, r.BillNo, r.BillStatus, r.Stage ?? "الرحلة كاملة"];
            for (var k = 0; k < v.Length; k++) ws.Cell(n, k + 1).Value = v[k] switch { null => Blank.Value, decimal d => d, string s => s, var o => o.ToString() };
            n++;
        }
        ws.Row(1).Style.Font.Bold = true; ws.Columns().AdjustToContents();
        await using var ms = new MemoryStream(); wb.SaveAs(ms);
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"carrier-trips-{Ksa.Day(DateTimeOffset.UtcNow):yyyyMMdd}.xlsx");
    }

    public record CarrierTripRow(Guid TripId, string TripNo, string Date, string Status, string Plate, string Driver, string Site, string? OrderNo, string Product,
        decimal? Loaded, decimal? Delivered, decimal? Amount, string? BillNo, string? BillStatus, string? Stage = null, Guid? StageId = null);

    /// <summary>
    /// Hand-overs between stages that involve this carrier: the load it handed on and the load it has to confirm. Only its own side: the other
    /// carrier's name and the time / quantity / holder of the hand-over, never the other stage's price.
    /// </summary>
    [HttpGet("carrier/handovers"), Module(Modules.Logistics)]
    public async Task<IActionResult> CarrierHandovers()
    {
        var (_, c) = await CarrierAsync();
        var hs = await db.TripHandovers.Where(h => h.Kind == HandoverKind.Stage && (h.ToCarrierId == c.Id || h.FromCarrierId == c.Id)).OrderByDescending(h => h.At).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        var tids = hs.Select(h => h.TripId).Distinct().ToList();
        var trips = await db.Trips.Where(t => tids.Contains(t.Id)).Select(t => new { t.Id, t.No, t.Product }).ToDictionaryAsync(t => t.Id);
        var sids = hs.SelectMany(h => new[] { h.FromStageId, h.ToStageId }).Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        var stages = await db.TripStages.Where(x => sids.Contains(x.Id)).ToDictionaryAsync(x => x.Id);
        var photos = await db.Attachments.Where(x => x.OwnerType == "handover" && hs.Select(h => h.Id).Contains(x.OwnerId)).GroupBy(x => x.OwnerId).Select(g => new { g.Key, n = g.Count() })
            .ToDictionaryAsync(x => x.Key, x => x.n);
        string Leg(Guid? id) => id is { } x && stages.GetValueOrDefault(x) is { } st ? $"المرحلة {st.Seq}: {st.CarrierName} ({st.From} ← {st.To})" : "";
        return Ok(hs.Select(h => new
        {
            h.Id, h.TripId, tripNo = trips.GetValueOrDefault(h.TripId)?.No, product = trips.GetValueOrDefault(h.TripId)?.Product, h.At, direction = h.ToCarrierId == c.Id ? "in" : "out",
            from = Leg(h.FromStageId), to = Leg(h.ToStageId), h.Holder, h.Qty, h.ReceivedQty, h.Note, ack = h.Ack, h.AckAt, h.AckNote, photos = photos.GetValueOrDefault(h.Id),
            canAck = h.ToCarrierId == c.Id && h.Ack == AckState.Pending,
        }));
    }

    /// <summary>The receiving carrier confirms (or disputes, with a note) the load handed to its stage, with the quantity it received.</summary>
    [HttpPost("carrier/handovers/{id:guid}/ack"), Module(Modules.Logistics)]
    public async Task<IActionResult> AckCarrierHandover(Guid id, HandoverAckInput i, [FromServices] TripStageService stageSvc)
    {
        var (a, c) = await CarrierAsync();
        var h = await db.TripHandovers.FirstOrDefaultAsync(x => x.Id == id && x.Kind == HandoverKind.Stage && x.ToCarrierId == c.Id) ?? throw new NotFoundException("التسليم");
        await stageSvc.AckAsync(a, h, i.Confirmed, i.ReceivedQty, i.Note, $"من بوابة الناقل {c.Name}");
        await db.SaveChangesAsync();
        return Ok(new { h.Id, ack = h.Ack, h.AckAt, h.ReceivedQty });
    }

    /// <summary>The carrier's bills as recorded by the company: total, paid, remaining, and the payments.</summary>
    [HttpGet("carrier/bills")]
    public async Task<IActionResult> CarrierBills()
    {
        var (_, c) = await CarrierAsync();
        var bills = await db.CarrierBills.Include(b => b.Lines).Where(b => b.CarrierId == c.Id).OrderByDescending(b => b.Date).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        var ids = bills.Select(b => b.Id).ToList();
        var pays = await db.Payments.Where(p => p.Kind == "bill" && ids.Contains(p.DocId)).OrderBy(p => p.Date).ToListAsync();
        return Ok(new
        {
            summary = new { total = bills.Sum(b => b.Total), paid = bills.Sum(b => b.Paid), remaining = bills.Sum(b => b.Total - b.Paid) },
            bills = bills.Select(b => new
            {
                b.Id, b.No, b.SupplierInvoiceNo, b.Date, b.DueDate, status = b.Status, statusLabel = b.Status == BillStatus.Approved ? "معتمدة" : "قيد المراجعة",
                b.Subtotal, b.Vat, b.Total, b.Paid, remaining = b.Total - b.Paid,
                lines = b.Lines.OrderBy(l => l.LineNo).Select(l => new { l.TripNo, l.Description, l.Amount }),
                payments = pays.Where(p => p.DocId == b.Id).Select(p => new { p.Date, p.Amount, p.Method, p.Ref }),
            }),
        });
    }

    /// <summary>«PDF رسمي» of one of the carrier's own bills (another carrier's bill → 404), audited like the office download.</summary>
    [HttpGet("carrier/bills/{id:guid}/pdf"), Module(Modules.Logistics)]
    public async Task<IActionResult> CarrierBillPdf(Guid id)
    {
        var (a, c) = await CarrierAsync();
        var b = await db.CarrierBills.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id && x.CarrierId == c.Id) ?? throw new NotFoundException("الفاتورة");
        var (d, co) = await OfficialDocs.BillAsync(db, b, OfficialDocs.Link(Request, "/portal/bills"));
        return await OfficialDocs.SendAsync(this, db, audit, a, "carrierBill", b.Id, d, co, portal: true);
    }

    // ───────────── contractor ─────────────

    /// <summary>The contractor's sites: tank balances, open orders and what was delivered this month.</summary>
    [HttpGet("sites")]
    public async Task<IActionResult> Sites()
    {
        var (_, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var tanks = await db.SiteTanks.Where(t => ids.Contains(t.CustomerId) && t.IsActive).ToListAsync();
        var open = await db.Orders.Where(o => ids.Contains(o.CustomerId) && (o.Status == OrderStatus.New || o.Status == OrderStatus.Planned || o.Status == OrderStatus.InProgress))
            .GroupBy(o => o.CustomerId).Select(g => new { g.Key, n = g.Count(), qty = g.Sum(o => o.QtyRequested) }).ToListAsync();
        return Ok(sites.Select(s => new
        {
            s.Id, s.Name, s.Project, s.Site,
            tanks = tanks.Where(t => t.CustomerId == s.Id).Select(t => new { t.Id, t.Name, t.Product, t.Capacity, t.Balance, t.SafetyLevel, low = t.Balance < t.SafetyLevel, t.SensorReading }),
            openOrders = open.FirstOrDefault(o => o.Key == s.Id)?.n ?? 0, openQty = open.FirstOrDefault(o => o.Key == s.Id)?.qty ?? 0,
        }));
    }

    private Customer Mine(List<Customer> sites, Guid siteId) => sites.FirstOrDefault(s => s.Id == siteId) ?? throw new NotFoundException("الموقع");

    [HttpGet("sites/{siteId:guid}/consumption")]
    public async Task<IActionResult> Consumption(Guid siteId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var (_, sites) = await ContractorAsync();
        return Ok(await SiteConsumption.BuildAsync(db, Mine(sites, siteId), from, to));
    }

    /// <summary>
    /// «القابلة للإرجاع» at the contractor's sites: per site the balance per kind (delivered, returned, lost, damaged, still there, overdue) and the
    /// batches with their QR code and due-back date. No values or charges (those are the company's).
    /// </summary>
    [HttpGet("returnables")]
    public async Task<IActionResult> Returnables()
    {
        var (_, sites) = await ContractorAsync();
        await ModuleGate.RequireAsync(db, Modules.Returnables);
        var list = new List<object>();
        foreach (var s in sites) list.Add(await Controllers.Returnables.SiteAsync(db, s, money: false, canEdit: false, canCharge: false));
        return Ok(list);
    }

    /// <summary>Approved deliveries to the contractor's sites: quantity, meter and receipt; no transport cost or carrier.</summary>
    [HttpGet("deliveries")]
    public async Task<IActionResult> Deliveries([FromQuery] Guid? siteId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        var (_, sites) = await ContractorAsync();
        var ids = siteId is { } sid ? [Mine(sites, sid).Id] : sites.Select(s => s.Id).ToList();
        var (fs, te) = KsaPeriod.Bounds(from, to);
        var q = db.Trips.Include(t => t.Deliveries).Where(t => ids.Contains(t.CustomerId) && t.Status == TripStatus.Approved);
        if (fs != null) q = q.Where(t => t.CreatedAt >= fs);
        if (te != null) q = q.Where(t => t.CreatedAt < te);
        var trips = await q.OrderByDescending(t => t.CreatedAt).Take(ExportMode.Cap(HttpContext, 2000)).ToListAsync();
        var oids = trips.Where(t => t.OrderId != null).Select(t => t.OrderId!.Value).Distinct().ToList();
        var orderNos = await db.Orders.Where(o => oids.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.No);
        var rows = trips.Select(t => new
        {
            t.Id, t.No, site = t.Snapshot?.CustomerName, orderNo = t.OrderId is { } o ? orderNos.GetValueOrDefault(o) : null, t.Product,
            at = t.Deliveries.Count == 0 ? (DateTimeOffset?)null : t.Deliveries.Max(d => d.SubmittedAt ?? d.ArrivedAt),
            delivered = t.Deliveries.Sum(Portal.Delivered), received = t.Deliveries.All(d => d.Received == null) ? (decimal?)null : t.Deliveries.Sum(d => d.Received ?? 0),
            meter = t.Deliveries.Any(d => d.MeterAfter == null || d.MeterBefore == null) ? (decimal?)null : t.Deliveries.Sum(d => d.MeterAfter!.Value - d.MeterBefore!.Value),
            receiptNo = string.Join("، ", t.Deliveries.Select(d => d.ReceiptNo).Where(x => !string.IsNullOrWhiteSpace(x))),
            direct = DirectFuel.Direct(t), equipment = string.Join("، ", t.Deliveries.Where(DirectFuel.IsEquipment).Select(d => d.Equipment!.Trim()).Distinct()),
            recipient = string.Join("، ", t.Deliveries.Where(d => d.RecipientName != null).Select(d => d.RecipientName).Distinct()),
            stops = t.Deliveries.OrderBy(d => d.Seq).Select(d => new
            {
                d.Seq, d.Site, d.SubmittedAt, delivered = Portal.Delivered(d), d.Received, d.ReceiptNo, target = DirectFuel.IsEquipment(d) ? "equipment" : "tank", d.Equipment, d.EquipmentMeter, d.Operator,
                recipient = d.RecipientAt is null ? null : new { name = d.RecipientName, phone = d.RecipientPhone, method = d.RecipientMethod, at = d.RecipientAt, signature = d.SignatureId != null },
            }),
        }).ToList();
        return Ok(new { summary = new { trips = rows.Count, delivered = rows.Sum(r => r.delivered), direct = rows.Sum(r => r.direct),
            confirmed = trips.Count(t => t.Deliveries.Count > 0 && t.Deliveries.All(d => d.RecipientAt != null)) }, rows });
    }

    /// <summary>
    /// «رموز التسليم»: the one-time codes waiting at the contractor's sites (a driver asked to confirm a delivery with a code). The code itself reaches
    /// the account only through its own notification (as an SMS would); the driver never sees it.
    /// </summary>
    [HttpGet("deliveries/codes")]
    public async Task<IActionResult> DeliveryCodes()
    {
        var (a, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var now = DateTimeOffset.UtcNow;
        var pending = await db.Trips.Include(t => t.Deliveries).Where(t => ids.Contains(t.CustomerId) && t.Status != TripStatus.Cancelled
            && t.Deliveries.Any(d => d.CodeHash != null && d.RecipientAt == null && d.CodeExpiresAt > now)).ToListAsync();
        var refs = pending.SelectMany(t => t.Deliveries.Select(d => $"delivery-code:{t.Id}:{d.Seq}")).ToList();
        var notes = (await db.Notifications.Where(n => n.UserId == a.UserId && n.Ref != null && refs.Contains(n.Ref)).OrderByDescending(n => n.At).ToListAsync())
            .GroupBy(n => n.Ref!).ToDictionary(g => g.Key, g => g.First());
        return Ok(pending.SelectMany(t => t.Deliveries.Where(d => d.CodeHash != null && d.RecipientAt == null && d.CodeExpiresAt > now).Select(d => new
        {
            tripId = t.Id, t.No, d.Seq, d.Site, driver = t.Snapshot?.DriverName, plate = t.Snapshot?.Plate, expiresAt = d.CodeExpiresAt,
            code = notes.GetValueOrDefault($"delivery-code:{t.Id}:{d.Seq}") is { } n ? DeliveryCodeText.Extract(n.Text) : null,
        })));
    }

    /// <summary>The recipient's signature of a delivery to one of the contractor's sites (image).</summary>
    [HttpGet("deliveries/{tripId:guid}/signature")]
    public async Task<IActionResult> Signature(Guid tripId, [FromServices] FileStore store, [FromQuery] int seq = 1)
    {
        var (_, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var d = await db.TripDeliveries.Where(x => x.TripId == tripId && x.Seq == seq && db.Trips.Any(t => t.Id == tripId && ids.Contains(t.CustomerId))).FirstOrDefaultAsync()
            ?? throw new NotFoundException("التسليم");
        var att = d.SignatureId is { } sid ? await db.Attachments.FirstOrDefaultAsync(x => x.Id == sid) : null;
        if (att is null) throw new NotFoundException("التوقيع");
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType);
    }

    /// <summary>
    /// «تكلفة كل موقع»: per site, the litres delivered and what the contractor is invoiced (issued invoices), paid and still due, and the cost per
    /// litre. Excel with format=xlsx (sheets: per site and the invoices). Draft invoices are not the contractor's to see.
    /// </summary>
    [HttpGet("site-costs")]
    public async Task<IActionResult> SiteCosts([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? format)
    {
        var (_, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var (fs, te) = KsaPeriod.Bounds(from, to);
        var iq = db.Invoices.Include(i => i.Lines).Where(i => ids.Contains(i.CustomerId) && i.Status == InvoiceStatus.Issued);
        if (fs != null) iq = iq.Where(i => i.IssuedAt >= fs);
        if (te != null) iq = iq.Where(i => i.IssuedAt < te);
        var invoices = await iq.OrderBy(i => i.IssuedAt).ToListAsync();
        var invIds = invoices.Select(i => i.Id).ToList();
        var paid = await db.Payments.Where(p => p.Kind == "invoice" && invIds.Contains(p.DocId)).GroupBy(p => p.DocId).Select(g => new { g.Key, s = g.Sum(p => p.Amount) }).ToDictionaryAsync(x => x.Key, x => x.s);
        var tripIds = invoices.SelectMany(i => i.Lines).Where(l => l.Kind == "Trip" && l.TripId != null).Select(l => l.TripId!.Value).Distinct().ToList();
        var liters = (await db.TripDeliveries.Where(d => tripIds.Contains(d.TripId)).ToListAsync()).GroupBy(d => d.TripId).ToDictionary(g => g.Key, g => g.Sum(Portal.Delivered));
        var inv = invoices.Select(i => new
        {
            i.Id, i.No, i.CustomerId, site = i.CustomerName, i.IssuedAt, i.Subtotal, i.Vat, i.Total, paid = paid.GetValueOrDefault(i.Id), due = i.Total - paid.GetValueOrDefault(i.Id),
            liters = i.Lines.Where(l => l.Kind == "Trip" && l.TripId != null).Select(l => l.TripId!.Value).Distinct().Sum(t => liters.GetValueOrDefault(t)),
        }).ToList();
        var per = sites.Select(s =>
        {
            var mine = inv.Where(i => i.CustomerId == s.Id).ToList();
            var l = mine.Sum(i => i.liters); var total = mine.Sum(i => i.Total);
            return new { siteId = s.Id, site = s.Name, s.Project, invoices = mine.Count, liters = l, subtotal = mine.Sum(i => i.Subtotal), vat = mine.Sum(i => i.Vat), total,
                paid = mine.Sum(i => i.paid), due = mine.Sum(i => i.due), perLiter = l == 0 ? (decimal?)null : Math.Round(total / l, 4) };
        }).ToList();
        var summary = new { liters = per.Sum(x => x.liters), total = per.Sum(x => x.total), paid = per.Sum(x => x.paid), due = per.Sum(x => x.due) };
        if (format != "xlsx") return Ok(new { summary, sites = per, invoices = inv });
        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("تكلفة المواقع"); ws.RightToLeft = true;
        string[] h1 = ["الموقع", "المشروع", "عدد الفواتير", "اللترات", "قبل الضريبة", "الضريبة", "الإجمالي", "المدفوع", "المتبقي", "التكلفة للتر"];
        for (var k = 0; k < h1.Length; k++) ws.Cell(1, k + 1).Value = h1[k];
        var n = 2;
        foreach (var x in per)
        {
            object?[] v = [x.site, x.Project, x.invoices, x.liters, x.subtotal, x.vat, x.total, x.paid, x.due, x.perLiter];
            for (var k = 0; k < v.Length; k++) ws.Cell(n, k + 1).Value = Cell(v[k]);
            n++;
        }
        var w2 = wb.AddWorksheet("الفواتير"); w2.RightToLeft = true;
        string[] h2 = ["رقم الفاتورة", "الموقع", "تاريخ الإصدار (السعودية)", "اللترات", "قبل الضريبة", "الضريبة", "الإجمالي", "المدفوع", "المتبقي"];
        for (var k = 0; k < h2.Length; k++) w2.Cell(1, k + 1).Value = h2[k];
        n = 2;
        foreach (var x in inv)
        {
            object?[] v = [x.No, x.site, x.IssuedAt is { } d ? Ksa.Text(d) : null, x.liters, x.Subtotal, x.Vat, x.Total, x.paid, x.due];
            for (var k = 0; k < v.Length; k++) w2.Cell(n, k + 1).Value = Cell(v[k]);
            n++;
        }
        foreach (var s in new[] { ws, w2 }) { s.Row(1).Style.Font.Bold = true; s.Columns().AdjustToContents(); }
        await using var ms = new MemoryStream(); wb.SaveAs(ms);
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"site-costs-{Ksa.Day(DateTimeOffset.UtcNow):yyyyMMdd}.xlsx");
    }

    /// <summary>Certificates of the contractor's contracts, once sent for review (drafts stay internal): what is approved, pending, and who decided.</summary>
    [HttpGet("certificates")]
    public async Task<IActionResult> Certificates()
    {
        var (_, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var contracts = await db.Contracts.Where(c => ids.Contains(c.CustomerId)).ToDictionaryAsync(c => c.Id);
        var cids = contracts.Keys.ToList();
        var rows = await db.Certificates.Include(c => c.Lines).Where(c => cids.Contains(c.ContractId) && c.SubmittedAt != null).OrderByDescending(c => c.SubmittedAt).Take(ExportMode.Cap(HttpContext, 200)).ToListAsync();
        var names = await ProjectAccess.NamesAsync(db, rows.Select(r => (Guid?)r.CreatedBy));
        return Ok(rows.Select(r => CertificatesController.Summary(r, contracts.GetValueOrDefault(r.ContractId), names)));
    }

    [HttpGet("certificates/{id:guid}")]
    public async Task<IActionResult> Certificate(Guid id)
    {
        var (_, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var ok = await db.Certificates.AnyAsync(c => c.Id == id && c.SubmittedAt != null && db.Contracts.Any(k => k.Id == c.ContractId && ids.Contains(k.CustomerId)));
        if (!ok) throw new NotFoundException("المستخلص");
        return Ok(await CertificatesController.DetailAsync(db, id));
    }

    /// <summary>The certificate in the customer's Excel format — only one of the contractor's own certificates sent for review.</summary>
    [HttpGet("certificates/{id:guid}/export")]
    public async Task<IActionResult> CertificateExcel(Guid id)
    {
        var (_, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        if (!await db.Certificates.AnyAsync(c => c.Id == id && c.SubmittedAt != null && db.Contracts.Any(k => k.Id == c.ContractId && ids.Contains(k.CustomerId)))) throw new NotFoundException("المستخلص");
        var (bytes, name) = await CertificateExport.BuildAsync(db, id);
        return File(bytes, CertificateExport.Mime, name);
    }

    /// <summary>«PDF رسمي» of an issued invoice of one of the contractor's sites (drafts and other customers' invoices → 404).</summary>
    [HttpGet("invoices/{id:guid}/pdf")]
    public async Task<IActionResult> InvoicePdf(Guid id, [FromServices] FuelUp.Zatca.IEInvoiceSubmitter einvoicing)
    {
        var (a, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var inv = await db.Invoices.Include(i => i.Lines).FirstOrDefaultAsync(i => i.Id == id && ids.Contains(i.CustomerId) && i.Status == InvoiceStatus.Issued) ?? throw new NotFoundException("الفاتورة");
        var (d, co) = await OfficialDocs.InvoiceAsync(db, inv, OfficialDocs.Link(Request, "/portal/costs"), einvoicing);
        return await OfficialDocs.SendAsync(this, db, audit, a, "invoice", inv.Id, d, co, portal: true);
    }

    /// <summary>Quote statuses a contractor sees: offered to it (approved), turned into an order, or expired. Drafts and quotes rejected inside stay internal.</summary>
    private static readonly QuoteStatus[] OfferedQuotes = [QuoteStatus.Approved, QuoteStatus.Converted, QuoteStatus.Expired];

    /// <summary>«عروض الأسعار»: the quotes offered to the contractor's sites — the selling price only (never the carrier or its price).</summary>
    [HttpGet("quotes"), Module(Modules.Logistics)]
    public async Task<IActionResult> Quotes()
    {
        var (_, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var rows = await db.Quotes.Where(q => ids.Contains(q.CustomerId) && OfferedQuotes.Contains(q.Status)).OrderByDescending(q => q.CreatedAt).Take(ExportMode.Cap(HttpContext, 300)).ToListAsync();
        return Ok(rows.Select(q => new
        {
            q.Id, q.No, q.CustomerId, site = q.CustomerName, q.Product, type = q.Type, typeLabel = q.Type == OrderType.TransportAndSupply ? "نقل وتوريد" : "نقل",
            q.Qty, basis = q.Basis, basisLabel = q.Basis == RateBasis.PerLiter ? "للتر" : "للرحلة", q.Rate, q.EstTrips, q.Amount, q.FuelPricePerLiter,
            fuelAmount = q.FuelPricePerLiter is { } fp ? ProjectRules.Round(fp * q.Qty) : 0m, q.ValidUntil, status = q.Status, statusLabel = LogisticsLabels.Quote(q.Status), q.CreatedAt,
        }));
    }

    /// <summary>«PDF رسمي» of a quote offered to one of the contractor's sites (drafts, internal rejections and other customers' quotes → 404).</summary>
    [HttpGet("quotes/{id:guid}/pdf"), Module(Modules.Logistics)]
    public async Task<IActionResult> QuotePdf(Guid id)
    {
        var (a, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var q = await db.Quotes.FirstOrDefaultAsync(x => x.Id == id && ids.Contains(x.CustomerId) && OfferedQuotes.Contains(x.Status)) ?? throw new NotFoundException("عرض السعر");
        var (d, co) = await OfficialDocs.QuoteAsync(db, q, OfficialDocs.Link(Request, "/portal/quotes"));
        return await OfficialDocs.SendAsync(this, db, audit, a, "quote", q.Id, d, co, portal: true);
    }

    /// <summary>«PDF رسمي» of one of the contractor's certificates sent for review (same scope as its page and Excel).</summary>
    [HttpGet("certificates/{id:guid}/pdf"), Module(Modules.Projects)]
    public async Task<IActionResult> CertificatePdf(Guid id)
    {
        var (a, sites) = await ContractorAsync();
        var ids = sites.Select(s => s.Id).ToList();
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id && c.SubmittedAt != null && db.Contracts.Any(k => k.Id == c.ContractId && ids.Contains(k.CustomerId)))
            ?? throw new NotFoundException("المستخلص");
        var (d, co) = await OfficialDocs.CertificateAsync(db, r, OfficialDocs.Link(Request, $"/portal/certificates/{r.Id}"));
        return await OfficialDocs.SendAsync(this, db, audit, a, "certificate", r.Id, d, co, portal: true);
    }

    // ───────────── consultant («استشاري») ─────────────

    /// <summary>Certificates of the consultant's contracts once sent for review (drafts stay with the contractor), newest first.</summary>
    [HttpGet("consultant/certificates"), Module(Modules.Projects)]
    public async Task<IActionResult> ConsultantCertificates()
    {
        var (_, contracts) = await ConsultantAsync();
        var cids = contracts.Select(c => c.Id).ToList();
        var rows = await db.Certificates.Include(c => c.Lines).Where(c => cids.Contains(c.ContractId) && c.SubmittedAt != null).OrderByDescending(c => c.SubmittedAt).Take(ExportMode.Cap(HttpContext, 300)).ToListAsync();
        var names = await ProjectAccess.NamesAsync(db, rows.Select(r => (Guid?)r.CreatedBy));
        var invoices = await CertificatesController.InvoicesOfAsync(db, rows.Select(r => r.Id));
        var byId = contracts.ToDictionary(c => c.Id);
        return Ok(rows.Select(r => CertificatesController.Summary(r, byId.GetValueOrDefault(r.ContractId), names, invoices.GetValueOrDefault(r.Id))));
    }

    private async Task<Actor> ConsultantCertAsync(Guid id)
    {
        var (a, contracts) = await ConsultantAsync();
        var cids = contracts.Select(c => c.Id).ToList();
        if (!await db.Certificates.AnyAsync(c => c.Id == id && c.SubmittedAt != null && cids.Contains(c.ContractId))) throw new NotFoundException("المستخلص");
        return a;
    }

    [HttpGet("consultant/certificates/{id:guid}"), Module(Modules.Projects)]
    public async Task<IActionResult> ConsultantCertificate(Guid id)
    {
        await ConsultantCertAsync(id);
        return Ok(await CertificatesController.DetailAsync(db, id));
    }

    /// <summary>The consultant decides the lines under review itself: approve (all or a smaller quantity with a reason) or return with a reason. Recorded as the consultant's account.</summary>
    [HttpPost("consultant/certificates/{id:guid}/decide"), Module(Modules.Projects)]
    public async Task<IActionResult> ConsultantDecide(Guid id, CertificateDecide i)
    {
        var a = await ConsultantCertAsync(id);
        await new ProjectReview(db, audit).DecideAsync(a, id, i with { OnBehalfOf = null }, consultant: true);
        return Ok(await CertificatesController.DetailAsync(db, id));
    }

    [HttpGet("consultant/certificates/{id:guid}/export"), Module(Modules.Projects)]
    public async Task<IActionResult> ConsultantCertificateExcel(Guid id)
    {
        await ConsultantCertAsync(id);
        var (bytes, name) = await CertificateExport.BuildAsync(db, id);
        return File(bytes, CertificateExport.Mime, name);
    }

    /// <summary>«PDF رسمي» of a certificate of a contract assigned to the consultant, once sent for review.</summary>
    [HttpGet("consultant/certificates/{id:guid}/pdf"), Module(Modules.Projects)]
    public async Task<IActionResult> ConsultantCertificatePdf(Guid id)
    {
        var a = await ConsultantCertAsync(id);
        var r = await db.Certificates.Include(c => c.Lines).FirstAsync(c => c.Id == id);
        var (d, co) = await OfficialDocs.CertificateAsync(db, r, OfficialDocs.Link(Request, $"/portal/review/{r.Id}"));
        return await OfficialDocs.SendAsync(this, db, audit, a, "certificate", r.Id, d, co, portal: true);
    }

    /// <summary>Change orders of the consultant's contracts once submitted (drafts stay with the contractor).</summary>
    [HttpGet("consultant/change-orders"), Module(Modules.Projects)]
    public async Task<IActionResult> ConsultantChangeOrders()
    {
        var (_, contracts) = await ConsultantAsync();
        var cids = contracts.Select(c => c.Id).ToList();
        var rows = await db.ChangeOrders.Where(x => x.ContractId != null && cids.Contains(x.ContractId.Value) && x.Status != ChangeOrderStatus.Draft).OrderByDescending(x => x.SubmittedAt).Take(ExportMode.Cap(HttpContext, 500)).ToListAsync();
        return Ok(await ChangeOrdersController.ViewsAsync(db, rows));
    }

    private async Task<(Actor A, ChangeOrder Co)> ConsultantCoAsync(Guid id)
    {
        var (a, contracts) = await ConsultantAsync();
        var cids = contracts.Select(c => c.Id).ToList();
        var co = await db.ChangeOrders.FirstOrDefaultAsync(x => x.Id == id && x.ContractId != null && cids.Contains(x.ContractId.Value) && x.Status != ChangeOrderStatus.Draft)
                 ?? throw new NotFoundException("أمر التغيير");
        return (a, co);
    }

    [HttpGet("consultant/change-orders/{id:guid}"), Module(Modules.Projects)]
    public async Task<IActionResult> ConsultantChangeOrder(Guid id) => Ok(await ChangeOrdersController.DetailAsync(db, (await ConsultantCoAsync(id)).Co));

    [HttpPost("consultant/change-orders/{id:guid}/approve"), Module(Modules.Projects)] public Task<IActionResult> ConsultantApprove(Guid id, ChangeOrderNote i) => ConsultantDecideCo(id, true, i.Note);
    [HttpPost("consultant/change-orders/{id:guid}/reject"), Module(Modules.Projects)] public Task<IActionResult> ConsultantReject(Guid id, ChangeOrderNote i) => ConsultantDecideCo(id, false, i.Note);

    private async Task<IActionResult> ConsultantDecideCo(Guid id, bool approve, string? note)
    {
        var (a, _) = await ConsultantCoAsync(id);
        var co = await new ProjectReview(db, audit).DecideChangeOrderAsync(a, id, approve, note, consultant: true);
        return Ok((await ChangeOrdersController.ViewsAsync(db, [co]))[0]);
    }

    /// <summary>An attachment of a change order of the consultant's contracts (the owner's approval, a letter).</summary>
    [HttpGet("consultant/change-orders/{id:guid}/files/{fileId:guid}"), Module(Modules.Projects)]
    public async Task<IActionResult> ConsultantChangeOrderFile(Guid id, Guid fileId)
    {
        await ConsultantCoAsync(id);
        var att = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == fileId && x.OwnerType == ChangeOrdersController.OwnerType && x.OwnerId == id) ?? throw new NotFoundException("الملف");
        if (store is null) throw new NotFoundException("الملف");
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        return PhysicalFile(store.FullPath(att.StoragePath), att.ContentType, att.ContentType.StartsWith("image/") ? null : $"{att.Id:N}{Path.GetExtension(att.StoragePath)}");
    }

    private static XLCellValue Cell(object? v) => v switch { null => Blank.Value, decimal d => d, int i => i, string s => s, var o => o.ToString() };
}

public static class Portal
{
    /// <summary>Delivered quantity of one stop: the meter when read, else the customer's receipt.</summary>
    public static decimal Delivered(TripDelivery d) => d.MeterQty ?? d.Received ?? 0;
}
