using System.Globalization;
using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using FuelUp.Zatca;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Shell;

/// <summary>One item of the notification centre: what waits, where to act, since when. <see cref="Key"/> names the item AND its state, so a record
/// that moves to the next step comes back unread for the next person.</summary>
public record Notice(string Key, string Kind, string KindLabel, string Module, string Title, string Text, string Link, string Severity, DateTimeOffset At, bool Read = false);
public record NoticeGroup(string Kind, string Label, string Module, int Count, string Link);

/// <summary>
/// «مركز الإشعارات» (docs/UX.md): computes, on each request, the items waiting for the caller from live records — entries / vouchers / notes to review,
/// approve, post or pay, payroll runs, leaves, purchase requests and orders, stock adjustments and stocktakes, reorder alerts, preventive maintenance due,
/// rejected or late e-invoices, overdue complaints, customs payment requests and accounting events waiting for the books — plus the user's own
/// notification rows (document expiry, hand-overs…). A kind is computed only when its module is on and the caller holds the section the step
/// needs (<see cref="ShellRules.Kinds"/>), and every query runs under the company filter and row-level security. Steps the caller may not take
/// on a record (separation of duties: his own entry, voucher, request, order, run) are left out.
/// </summary>
public class NoticeService(FuelUpDb db, ZatcaDb zdb, CustodyService custody)
{
    private static string N(decimal v) => v.ToString("#,0.##", CultureInfo.InvariantCulture);

    public async Task<(List<Notice> Items, List<NoticeGroup> Groups)> ComputeAsync(Actor a, CancellationToken ct = default)
    {
        var on = await ModuleGate.StatesAsync(db, ct);
        var kinds = ShellRules.Visible((s, l) => a.Can(s, l), k => on.GetValueOrDefault(k, true)).Select(k => k.Key).ToHashSet();
        var now = DateTimeOffset.UtcNow;
        var me = a.UserId;
        var all = new List<Notice>();
        var groups = new List<NoticeGroup>();
        void Add(string kind, string link, IEnumerable<Notice> rows, int? count = null)
        {
            var k = ShellRules.Kind(kind)!;
            var list = rows.ToList();
            if (list.Count == 0) return;
            groups.Add(new(kind, k.Label, k.Module, count ?? list.Count, link));
            all.AddRange(list.OrderBy(x => x.At).Take(ShellRules.MaxPerKind));
        }
        Notice Item(string kind, string id, string title, string text, string link, DateTimeOffset at, string? severity = null)
        {
            var k = ShellRules.Kind(kind)!;
            return new($"{kind}:{id}", kind, k.Label, k.Module, title, text, link, severity ?? ShellRules.Severity(at, now), at);
        }

        // ── المحاسبة ──
        if (kinds.Overlaps(["je-review", "je-approve", "je-post", "voucher-approve", "voucher-pay", "note-issue"]) && await db.AcctSettings.AnyAsync(ct))
        {
            var sep = await db.AcctSettings.Select(s => s.SeparateDuties).FirstOrDefaultAsync(ct);
            bool rev = kinds.Contains("je-review"), appr = kinds.Contains("je-approve"), post = kinds.Contains("je-post");
            var je = await db.JournalEntries.AsNoTracking().Where(e => e.Kind != JournalKind.System
                    && ((rev && e.Status == JournalStatus.Submitted) || (appr && e.Status == JournalStatus.Reviewed) || (post && e.Status == JournalStatus.Approved)))
                .OrderBy(e => e.CreatedAt).Take(300)
                .Select(e => new { e.Id, e.No, e.Status, e.Memo, e.TotalDebit, e.CreatedBy, e.CreatedAt, e.SubmittedAt, e.ReviewedAt, e.ApprovedAt }).ToListAsync(ct);
            foreach (var (kind, status, verb) in new[] { ("je-review", JournalStatus.Submitted, "راجع"), ("je-approve", JournalStatus.Reviewed, "اعتمد"), ("je-post", JournalStatus.Approved, "رحّل") })
            {
                if (!kinds.Contains(kind)) continue;
                var rows = je.Where(e => e.Status == status && !(sep && kind != "je-post" && e.CreatedBy == me)).ToList();
                Add(kind, "/accounting/journal", rows.Select(e => Item(kind, e.Id.ToString(), $"{verb} القيد {e.No}", $"{e.Memo} · {N(e.TotalDebit)} ر.س", $"/accounting/journal/{e.Id}",
                    e.ApprovedAt ?? e.ReviewedAt ?? e.SubmittedAt ?? e.CreatedAt)));
            }
            if (kinds.Contains("voucher-approve") || kinds.Contains("voucher-pay"))
            {
                bool va = kinds.Contains("voucher-approve"), vp = kinds.Contains("voucher-pay");
                var vs = await db.Vouchers.AsNoTracking().Where(v => v.Kind != VoucherKind.Receipt && ((va && v.Status == VoucherStatus.Draft) || (vp && v.Status == VoucherStatus.Approved)))
                    .OrderBy(v => v.Date).Take(300).Select(v => new { v.Id, v.No, v.Status, v.PartyName, v.Amount, v.CreatedBy, v.CreatedAt, v.ApprovedAt }).ToListAsync(ct);
                if (va) Add("voucher-approve", "/accounting/vouchers", vs.Where(v => v.Status == VoucherStatus.Draft && !(sep && v.CreatedBy == me))
                    .Select(v => Item("voucher-approve", v.Id.ToString(), $"اعتمد سند الصرف {v.No}", $"{v.PartyName} · {N(v.Amount)} ر.س", $"/accounting/vouchers/{v.Id}", v.CreatedAt)));
                if (vp) Add("voucher-pay", "/accounting/vouchers", vs.Where(v => v.Status == VoucherStatus.Approved)
                    .Select(v => Item("voucher-pay", v.Id.ToString(), $"اصرف السند {v.No}", $"{v.PartyName} · {N(v.Amount)} ر.س", $"/accounting/vouchers/{v.Id}", v.ApprovedAt ?? v.CreatedAt)));
            }
            if (kinds.Contains("note-issue"))
            {
                var notes = await db.CustomerNotes.AsNoTracking().Where(n => n.Status == NoteStatus.Draft).OrderBy(n => n.CreatedAt).Take(100)
                    .Select(n => new { n.Id, n.No, n.Kind, n.CustomerName, n.Total, n.CreatedAt }).ToListAsync(ct);
                Add("note-issue", "/accounting/notes", notes.Select(n => Item("note-issue", n.Id.ToString(), $"أصدر {(n.Kind == NoteKind.Credit ? "الإشعار الدائن" : "الإشعار المدين")} {n.No}",
                    $"{n.CustomerName} · {N(n.Total)} ر.س", $"/accounting/notes/{n.Id}", n.CreatedAt)));
            }
        }
        if (kinds.Contains("gl-pending"))
        {
            var src = new List<(string Id, string Label, int Count, DateTimeOffset? Oldest, string Link)>();
            if (on.GetValueOrDefault(Modules.Warehouses, true) || on.GetValueOrDefault(Modules.Purchasing, true))
            {
                var q = db.InventoryEvents.Where(e => e.GlStatus == "pending-gl");
                src.Add(("inventory", "المخزون والمشتريات", await q.CountAsync(ct), await q.MinAsync(e => (DateTimeOffset?)e.At, ct), "/accounting/inventory-events"));
            }
            {
                var q = db.Set<TradeAccountingEvent>().Where(e => e.GlStatus == "pending-gl");
                src.Add(("trade", "التجارة واللوجستيات", await q.CountAsync(ct), await q.MinAsync(e => (DateTimeOffset?)e.CreatedAt, ct), "/accounting/trade-events"));
            }
            if (on.GetValueOrDefault(Modules.Hr, true))
            {
                var q = db.HrAccountingEvents.Where(e => e.Status == "pending-gl");
                src.Add(("payroll", "الرواتب", await q.CountAsync(ct), await q.MinAsync(e => (DateTimeOffset?)e.CreatedAt, ct), "/accounting/payroll-events"));
            }
            var rows = src.Where(s => s.Count > 0).Select(s => Item("gl-pending", $"{s.Id}:{s.Count}", $"{s.Count} حدث من «{s.Label}» بانتظار الترحيل", "راجع السبب في شاشة الأحداث ثم رحّلها", s.Link, s.Oldest ?? now)).ToList();
            Add("gl-pending", "/accounting/posting", rows, src.Sum(s => s.Count));
        }

        // ── الرواتب والموارد البشرية ──
        if (kinds.Overlaps(["payroll-review", "payroll-approve", "payroll-pay"]))
        {
            var runs = await db.PayrollRuns.AsNoTracking().Where(r => r.Status != PayrollStatus.Paid).OrderBy(r => r.Year).ThenBy(r => r.Month)
                .Select(r => new { r.Id, r.No, r.Year, r.Month, r.Status, r.Net, r.Employees, r.PreparedBy, r.CalculatedAt, r.PreparedAt, r.ReviewedAt, r.ApprovedAt, r.LockedAt }).ToListAsync(ct);
            string Period(int y, int m) => $"{y:0000}-{m:00}";
            if (kinds.Contains("payroll-review"))
                Add("payroll-review", "/hr/payroll", runs.Where(r => r.Status == PayrollStatus.Draft && r.CalculatedAt != null && r.PreparedBy != me)
                    .Select(r => Item("payroll-review", r.Id.ToString(), $"راجع مسير {Period(r.Year, r.Month)}", $"{r.No} · {r.Employees} موظف · صافي {N(r.Net)} ر.س", $"/hr/payroll/{r.Id}", r.CalculatedAt ?? r.PreparedAt)));
            if (kinds.Contains("payroll-approve"))
                Add("payroll-approve", "/hr/payroll", runs.Where(r => (r.Status == PayrollStatus.Reviewed && r.PreparedBy != me) || r.Status == PayrollStatus.Approved)
                    .Select(r => Item("payroll-approve", $"{r.Id}:{r.Status}", r.Status == PayrollStatus.Reviewed ? $"اعتمد مسير {Period(r.Year, r.Month)}" : $"أقفل مسير {Period(r.Year, r.Month)}",
                        $"{r.No} · صافي {N(r.Net)} ر.س", $"/hr/payroll/{r.Id}", r.ApprovedAt ?? r.ReviewedAt ?? r.PreparedAt)));
            if (kinds.Contains("payroll-pay"))
                Add("payroll-pay", "/hr/payroll", runs.Where(r => r.Status == PayrollStatus.Locked)
                    .Select(r => Item("payroll-pay", r.Id.ToString(), $"سجّل صرف مسير {Period(r.Year, r.Month)}", $"{r.No} · صافي {N(r.Net)} ر.س", $"/hr/payroll/{r.Id}", r.LockedAt ?? r.PreparedAt)));
        }
        if (kinds.Contains("leave-approve"))
        {
            var leaves = await db.LeaveRequests.AsNoTracking().Where(l => l.Status == LeaveStatus.Pending).OrderBy(l => l.From).Take(100)
                .Join(db.HrEmployees, l => l.EmployeeId, e => e.Id, (l, e) => new { l.Id, l.No, l.From, l.To, l.Days, e.Name, l.RequestedAt }).ToListAsync(ct);
            Add("leave-approve", "/hr/leaves", leaves.Select(l => Item("leave-approve", l.Id.ToString(), $"قرار إجازة {l.Name}", $"{l.No} · {l.From:yyyy-MM-dd} → {l.To:yyyy-MM-dd} · {N(l.Days)} يوم", "/hr/leaves", l.RequestedAt)));
        }

        // ── المشتريات والمستودعات والصيانة ──
        if (kinds.Contains("pr-approve"))
        {
            var prs = await db.PurchaseRequests.AsNoTracking().Where(r => r.Status == PurchaseRequestStatus.Submitted && r.CreatedBy != me).OrderBy(r => r.CreatedAt).Take(100)
                .Select(r => new { r.Id, r.No, r.Department, r.Priority, r.CreatedAt, r.SubmittedAt }).ToListAsync(ct);
            Add("pr-approve", "/purchasing/requests", prs.Select(r => Item("pr-approve", r.Id.ToString(), $"اعتمد طلب الشراء {r.No}", $"{r.Department} · {r.Priority}", $"/purchasing/requests/{r.Id}", r.SubmittedAt ?? r.CreatedAt)));
        }
        if (kinds.Contains("po-approve"))
        {
            var pos = (await db.PurchaseOrders.AsNoTracking().Where(o => o.Status == PurchaseOrderStatus.PendingApproval && o.CreatedBy != me).OrderBy(o => o.CreatedAt).Take(100).ToListAsync(ct))
                .Where(o => o.Approvals.All(x => x.By != me)).ToList();
            Add("po-approve", "/purchasing/orders", pos.Select(o => Item("po-approve", $"{o.Id}:{o.Approvals.Count}", $"اعتمد أمر الشراء {o.No}", $"{o.SupplierName} · {N(o.Total)} ر.س", $"/purchasing/orders/{o.Id}", o.CreatedAt)));
        }
        if (kinds.Contains("adj-approve"))
        {
            var adj = await db.StockAdjustments.AsNoTracking().Where(x => x.Status == StockDocStatus.PendingApproval && x.CreatedBy != me).OrderBy(x => x.CreatedAt).Take(100)
                .Select(x => new { x.Id, x.No, x.Reason, x.Value, x.CreatedAt }).ToListAsync(ct);
            Add("adj-approve", "/inventory/adjustments", adj.Select(x => Item("adj-approve", x.Id.ToString(), $"اعتمد تسوية المخزون {x.No}", $"{x.Reason} · {N(x.Value)} ر.س", $"/inventory/adjustments/{x.Id}", x.CreatedAt)));
        }
        if (kinds.Contains("stocktake-approve"))
        {
            var st = await db.Stocktakes.AsNoTracking().Where(x => x.Status == StocktakeStatus.Submitted).OrderBy(x => x.CreatedAt).Take(100)
                .Select(x => new { x.Id, x.No, x.SubmittedAt, x.CreatedAt }).ToListAsync(ct);
            Add("stocktake-approve", "/inventory/stocktakes", st.Select(x => Item("stocktake-approve", x.Id.ToString(), $"اعتمد الجرد {x.No}", "فروقات الجرد بانتظار الاعتماد", $"/inventory/stocktakes/{x.Id}", x.SubmittedAt ?? x.CreatedAt)));
        }
        if (kinds.Contains("reorder"))
        {
            var items = await db.PartCatalog.AsNoTracking().Where(c => c.IsActive && c.MinQty != null && c.Type != ItemType.Service).Select(c => new { c.Id, c.Code, c.Name, c.MinQty }).ToListAsync(ct);
            if (items.Count > 0)
            {
                var qty = await db.StockBalances.GroupBy(x => x.CatalogId).Select(g => new { g.Key, q = g.Sum(x => x.Qty) }).ToDictionaryAsync(x => x.Key, x => x.q, ct);
                var parts = await db.Parts.Where(p => p.Status == PartStatus.Stock).GroupBy(p => p.CatalogId).Select(g => new { g.Key, n = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.n, ct);
                var low = items.Where(c => qty.GetValueOrDefault(c.Id) + parts.GetValueOrDefault(c.Id) <= c.MinQty!.Value).ToList();
                if (low.Count > 0)
                    Add("reorder", "/inventory/stock?tab=reorder", [Item("reorder", $"{Ksa.Day(now):yyyyMMdd}:{low.Count}", $"{low.Count} صنف عند حد إعادة الطلب أو دونه",
                        string.Join("، ", low.Take(4).Select(c => c.Name)) + (low.Count > 4 ? "…" : ""), "/inventory/stock?tab=reorder", now, "warn")], low.Count);
            }
        }
        if (kinds.Contains("maint-due"))
        {
            var today = Ksa.Day(now);
            var plans = await db.MaintenancePlans.AsNoTracking().Where(p => p.IsActive).OrderBy(p => p.Name).Take(200).ToListAsync(ct);
            var plates = await db.Vehicles.ToDictionaryAsync(v => v.Id, v => v.Plate, ct);
            var due = new List<Notice>();
            foreach (var p in plans)
            {
                decimal? km = null, hours = null;
                if (p.VehicleId is { } v) { km = await custody.LastKmAsync(v); var r = await db.AssetReadings.Where(x => x.VehicleId == v).MaxAsync(x => x.Km, ct); if (r > (km ?? 0)) km = r; hours = await db.AssetReadings.Where(x => x.VehicleId == v).MaxAsync(x => x.Hours, ct); }
                if (p.EquipmentId is { } e) { hours = await db.AssetReadings.Where(x => x.EquipmentId == e).MaxAsync(x => x.Hours, ct); km = await db.AssetReadings.Where(x => x.EquipmentId == e).MaxAsync(x => x.Km, ct); }
                var s = MaintenanceRules.Evaluate(p, km, hours, today);
                if (s.Status == MaintenanceRules.Due.Ok) continue;
                var what = p.VehicleId is { } vv ? plates.GetValueOrDefault(vv) ?? "" : "معدة";
                due.Add(Item("maint-due", $"{p.Id}:{s.Status}:{p.LastDate:yyyyMMdd}:{p.LastKm}", $"{p.Name} — {what}", s.Label, "/maintenance/plans", now, s.Status == MaintenanceRules.Due.Due ? "crit" : "warn"));
            }
            Add("maint-due", "/maintenance/plans", due);
        }

        // ── الفوترة الإلكترونية ──
        if (kinds.Contains("einv-rejected") || kinds.Contains("einv-overdue"))
        {
            if (kinds.Contains("einv-rejected"))
            {
                var rej = await zdb.Documents.AsNoTracking().Where(d => d.Status == EDocStatus.Rejected).OrderByDescending(d => d.CreatedAt).Take(100)
                    .Select(d => new { d.Id, d.SourceNo, d.BuyerName, d.Total, d.LastTriedAt, d.CreatedAt }).ToListAsync(ct);
                Add("einv-rejected", "/einvoicing?status=rejected", rej.Select(d => Item("einv-rejected", d.Id.ToString(), $"رُفضت الفاتورة الإلكترونية {d.SourceNo}", $"{d.BuyerName ?? "—"} · {N(d.Total)} ر.س · صحّح البيانات وأعد الإرسال",
                    "/einvoicing?status=rejected", d.LastTriedAt ?? d.CreatedAt, "crit")));
            }
            if (kinds.Contains("einv-overdue"))
            {
                var limit = now.AddHours(-24);
                var late = await zdb.Documents.AsNoTracking().Where(d => d.Status == EDocStatus.Pending && d.Simplified && d.IssuedAt < limit).OrderBy(d => d.IssuedAt).Take(100)
                    .Select(d => new { d.Id, d.SourceNo, d.IssuedAt, d.LastError }).ToListAsync(ct);
                Add("einv-overdue", "/einvoicing?status=overdue", late.Select(d => Item("einv-overdue", d.Id.ToString(), $"لم تُبلَّغ الفاتورة المبسطة {d.SourceNo}", d.LastError ?? "تجاوزت 24 ساعة دون إبلاغ", "/einvoicing?status=overdue", d.IssuedAt, "crit")));
            }
        }

        // ── التجارة ──
        if (kinds.Contains("crm-ticket"))
        {
            var tk = await db.Set<CrmTicket>().AsNoTracking().Where(t => t.Status != TicketStatus.Resolved && t.Status != TicketStatus.Closed && t.DueAt < now).OrderBy(t => t.DueAt).Take(100)
                .Select(t => new { t.Id, t.No, t.Subject, t.Priority, t.DueAt }).ToListAsync(ct);
            Add("crm-ticket", "/crm/tickets", tk.Select(t => Item("crm-ticket", t.Id.ToString(), $"الشكوى {t.No} تجاوزت مدة الحل", t.Subject, $"/crm/tickets/{t.Id}", t.DueAt, "crit")));
        }
        if (kinds.Contains("customs-pay"))
        {
            var pr = await db.Set<ClearancePaymentRequest>().AsNoTracking().Where(p => p.Status == PaymentRequestStatus.Requested && p.RequestedBy != me).OrderBy(p => p.RequestedAt).Take(100)
                .Select(p => new { p.Id, p.No, p.Payee, p.Amount, p.RequestedAt }).ToListAsync(ct);
            Add("customs-pay", "/customs/payment-requests", pr.Select(p => Item("customs-pay", p.Id.ToString(), $"اعتمد طلب الصرف {p.No}", $"{p.Payee} · {N(p.Amount)} ر.س", "/customs/payment-requests", p.RequestedAt)));
        }
        return (all, groups);
    }
}

/// <summary>
/// «لوحة المؤشرات» (docs/UX.md): the charts of the home dashboard, each computed only when the caller's sections and the company's modules open the
/// records behind it — revenue / expenses by month (from the ledger when accounting is on and readable, else from invoices and operating costs),
/// receivables aging, trips per day, top customers, stock value by warehouse and payroll cost by month.
/// </summary>
public class BiService(FuelUpDb db)
{
    public record Point(string Key, string Label, decimal Value);
    public record MonthPoint(string Key, decimal A, decimal B);

    public async Task<object> BuildAsync(Actor a, int months, CancellationToken ct = default)
    {
        months = Math.Clamp(months, 3, 24);
        var on = await ModuleGate.StatesAsync(db, ct);
        bool On(string k) => on.GetValueOrDefault(k, true);
        var now = DateTimeOffset.UtcNow;
        var today = Ksa.Day(now);
        var keys = ShellRules.MonthKeys(today, months);
        var from = DateOnly.ParseExact(keys[0] + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture);
        var fromTs = new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3));
        static string Mk(DateOnly d) => $"{d.Year:0000}-{d.Month:00}";
        var res = new Dictionary<string, object?>();

        // revenue / expenses by month
        if (On(Modules.Accounting) && a.Can(Section.Accounting) && await db.AcctSettings.AnyAsync(ct))
        {
            var rows = await db.JournalLines.Join(db.JournalEntries.Where(e => e.Status == JournalStatus.Posted && e.Date >= from), l => l.EntryId, e => e.Id, (l, e) => new { l.AccountId, l.Debit, l.Credit, e.Date })
                .Join(db.Accounts.Where(x => x.Type == AccountType.Revenue || x.Type == AccountType.Expense), x => x.AccountId, acc => acc.Id, (x, acc) => new { x.Debit, x.Credit, x.Date, acc.Type })
                .ToListAsync(ct);
            var by = rows.GroupBy(r => Mk(r.Date)).ToDictionary(g => g.Key, g => (rev: g.Where(r => r.Type == AccountType.Revenue).Sum(r => r.Credit - r.Debit), exp: g.Where(r => r.Type == AccountType.Expense).Sum(r => r.Debit - r.Credit)));
            res["revenueExpenses"] = new { source = "ledger", sourceLabel = "من القيود المرحّلة", months = keys.Select(k => new MonthPoint(k, by.GetValueOrDefault(k).rev, by.GetValueOrDefault(k).exp)) };
        }
        else if (a.Can(Section.Costs))
        {
            var inv = await db.Invoices.Where(i => i.Status == InvoiceStatus.Issued && i.IssuedAt >= fromTs).Select(i => new { i.IssuedAt, i.Subtotal }).ToListAsync(ct);
            var costs = On(Modules.Logistics) ? await db.OperatingCosts.Where(c => c.At >= fromTs).Select(c => new { c.At, c.Amount }).ToListAsync(ct) : [];
            var rev = inv.GroupBy(i => Mk(Ksa.Day(i.IssuedAt!.Value))).ToDictionary(g => g.Key, g => g.Sum(i => i.Subtotal));
            var exp = costs.GroupBy(c => Mk(Ksa.Day(c.At))).ToDictionary(g => g.Key, g => g.Sum(c => c.Amount));
            res["revenueExpenses"] = new { source = "operations", sourceLabel = "الفواتير الصادرة (قبل الضريبة) وتكاليف التشغيل", months = keys.Select(k => new MonthPoint(k, rev.GetValueOrDefault(k), exp.GetValueOrDefault(k))) };
        }

        // receivables aging and top customers (customer invoices)
        if (a.Can(Section.Costs))
        {
            var rows = await InvoiceBook.RowsAsync(db, db.Invoices.Where(i => i.Status == InvoiceStatus.Issued), 5000, ct);
            var open = rows.Where(r => r.Outstanding > 0).ToList();
            res["aging"] = new
            {
                total = open.Sum(r => r.Outstanding),
                buckets = Aging.Buckets.Select((b, i) => new Point(b, Aging.Labels[i], open.Where(r => r.Bucket == i).Sum(r => r.Outstanding))),
            };
            var year = rows.Where(r => r.Inv.IssuedAt >= fromTs).GroupBy(r => r.Inv.CustomerName).Select(g => new Point(g.Key, g.Key, g.Sum(r => r.Inv.Total)))
                .OrderByDescending(p => p.Value).Take(8).ToList();
            res["topCustomers"] = year;
        }

        // trips per day (last 30 KSA days)
        if (a.Can(Section.Ops))
        {
            var start = today.AddDays(-29);
            var since = new DateTimeOffset(start.ToDateTime(TimeOnly.MinValue), TimeSpan.FromHours(3));
            var trips = await db.Trips.Where(t => t.CreatedAt >= since && t.Status != TripStatus.Cancelled).Select(t => t.CreatedAt).ToListAsync(ct);
            var by = trips.GroupBy(t => Ksa.Day(t)).ToDictionary(g => g.Key, g => g.Count());
            res["tripsPerDay"] = Enumerable.Range(0, 30).Select(i => start.AddDays(i)).Select(d => new { key = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), value = by.GetValueOrDefault(d) });
        }

        // stock value by warehouse (who sees unit costs only)
        if (On(Modules.Warehouses) && PurAccess.Any(a, PurAccess.StockReaders) && PurAccess.SeesCost(a))
        {
            var bal = await db.StockBalances.Join(db.PartCatalog, b => b.CatalogId, c => c.Id, (b, c) => new { b.WarehouseId, b.Qty, c.AvgCost }).ToListAsync(ct);
            var names = await db.Warehouses.ToDictionaryAsync(w => w.Id, w => w.Name, ct);
            var by = bal.GroupBy(b => b.WarehouseId).Select(g => new Point(g.Key.ToString(), names.GetValueOrDefault(g.Key) ?? "—", Math.Round(g.Sum(x => x.Qty * x.AvgCost), 2)))
                .Where(p => p.Value != 0).OrderByDescending(p => p.Value).ToList();
            res["stockValue"] = new { total = by.Sum(p => p.Value), byWarehouse = by };
        }

        // payroll cost by month (approved runs onward)
        if (On(Modules.Hr) && a.Can(Section.Payroll))
        {
            var runs = await db.PayrollRuns.Where(r => r.Status == PayrollStatus.Approved || r.Status == PayrollStatus.Locked || r.Status == PayrollStatus.Paid)
                .Select(r => new { r.Year, r.Month, r.Gross, r.EmployerCost, r.Net }).ToListAsync(ct);
            var by = runs.GroupBy(r => $"{r.Year:0000}-{r.Month:00}").ToDictionary(g => g.Key, g => (gross: g.Sum(r => r.Gross), emp: g.Sum(r => r.EmployerCost)));
            res["payrollCost"] = keys.Select(k => new MonthPoint(k, by.GetValueOrDefault(k).gross, by.GetValueOrDefault(k).emp));
        }

        return new { months = keys, asOf = today, widgets = res };
    }
}
