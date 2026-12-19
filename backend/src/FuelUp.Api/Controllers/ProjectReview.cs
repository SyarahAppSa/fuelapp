using System.Globalization;
using ClosedXML.Excel;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

/// <summary>
/// The reviewer's decisions on certificate lines and change orders, shared by the office (staff with Approve: Edit, deciding on behalf of the owner /
/// consultant named on the certificate) and the consultant's own portal account («استشاري», scoped to its contracts). Callers check the right first.
/// When a consultant account acts, its real identity is recorded: the event's ByName is the account, ByRole "Consultant", and no «on behalf of».
/// </summary>
public class ProjectReview(FuelUpDb db, AuditWriter audit)
{
    public const string ConsultantRole = "Consultant";

    public async Task<ProgressCertificate> DecideAsync(Actor a, Guid id, CertificateDecide i, bool consultant)
    {
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM progress_certificates WHERE id = {id} FOR UPDATE");
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw new NotFoundException("المستخلص");
        if (i.Lines.Select(x => x.LineId).Distinct().Count() != i.Lines.Count) throw new DomainException("بند مكرر في القرارات.");
        var me = await db.Users.Where(u => u.Id == a.UserId).Select(u => u.DisplayName).FirstOrDefaultAsync() ?? "";
        var onBehalf = consultant ? null : (string.IsNullOrWhiteSpace(i.OnBehalfOf) ? CertificatesController.Reviewer(r) : i.OnBehalfOf.Trim());
        var role = consultant ? ConsultantRole : null;
        var now = DateTimeOffset.UtcNow;
        foreach (var d in i.Lines)
        {
            var l = r.Lines.FirstOrDefault(x => x.Id == d.LineId) ?? throw new NotFoundException("البند");
            ProjectRules.Decide(l, d.Approve, d.ApprovedQty, d.Reason);
            (l.DecidedAt, l.DecidedBy, l.DecidedRole) = (now, a.UserId, role);
            Event(r, l, d.Approve ? (l.ApprovedQty < l.Qty ? "اعتماد جزئي" : "اعتماد") : "إعادة للاستكمال", l.ReturnReason, a, me,
                d.Approve ? l.ApprovedQty : l.Qty, d.Approve ? l.ApprovedAmount : l.Amount, onBehalf, role);
        }
        r.Status = ProjectRules.State(r.Lines, true);
        var ok = i.Lines.Count(x => x.Approve); var back = i.Lines.Count - ok;
        if (i.Lines.Count > 1) Event(r, null, consultant ? "قرار الاستشاري" : "قرار المراجع", $"اعتماد {ok} · إعادة {back} · الحالة: {ProjectRules.Label(r.Status)}", a, me, null, null, onBehalf, role);
        audit.Write(a, "certificate", r.Id, consultant ? "قرار الاستشاري على المستخلص" : "قرار المراجع على المستخلص",
            $"{r.No} · اعتماد {ok} · إعادة {back} · " + (consultant ? $"الاستشاري {me} بحسابه" : $"عن {onBehalf}") + $" · الحالة {ProjectRules.Label(r.Status)}");
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException e) when (ProjectAccess.IsUnique(e)) { throw new DomainException("تعارض في الحفظ؛ أعد المحاولة."); }
        if (tx != null) await tx.CommitAsync();
        return r;
    }

    private void Event(ProgressCertificate r, CertificateLine? l, string action, string? note, Actor a, string me, decimal? qty, decimal? amount, string? onBehalf, string? role) =>
        db.CertificateEvents.Add(new CertificateEvent { CertificateId = r.Id, LineId = l?.Id, Action = action, Note = note, Qty = qty, Amount = amount, ByUserId = a.UserId, ByName = me, OnBehalfOf = onBehalf, ByRole = role });

    /// <summary>
    /// Approval or rejection of a submitted change order. A site change of a trip not yet delivered moves the trip to the new site (its snapshot too);
    /// a quantity change of a trip not yet loaded changes its quantity; an order-level quantity change changes the order while open; otherwise it is
    /// recorded only. The original values stay on the change order.
    /// </summary>
    public async Task<ChangeOrder> DecideChangeOrderAsync(Actor a, Guid id, bool approve, string? note, bool consultant)
    {
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync() : null;
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM change_orders WHERE id = {id} FOR UPDATE");
        var co = await db.ChangeOrders.FirstOrDefaultAsync(x => x.Id == id) ?? throw new NotFoundException("أمر التغيير");
        ProjectRules.EnsureTransition(co.Status, approve ? ChangeOrderStatus.Approved : ChangeOrderStatus.Rejected);
        if (!approve && string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب سبب رفض أمر التغيير.");
        (co.Status, co.DecidedAt, co.DecidedBy, co.DecisionNote, co.DecidedRole) =
            (approve ? ChangeOrderStatus.Approved : ChangeOrderStatus.Rejected, DateTimeOffset.UtcNow, a.UserId, note?.Trim(), consultant ? ConsultantRole : null);
        if (approve) await ApplyAsync(a, co);
        audit.Write(a, "changeorder", co.Id, (approve ? "اعتماد أمر التغيير" : "رفض أمر التغيير") + (consultant ? " (الاستشاري بحسابه)" : ""),
            ChangeOrdersController.Describe(co) + (co.EffectNote is null ? "" : " · " + co.EffectNote) + (string.IsNullOrWhiteSpace(note) ? "" : " — " + note.Trim()));
        await db.SaveChangesAsync();
        if (tx != null) await tx.CommitAsync();
        return co;
    }

    private async Task ApplyAsync(Actor a, ChangeOrder co)
    {
        (co.Effect, co.EffectNote) = ("recorded", "سُجّل التغيير دون تعديل التشغيل");
        if (co.TripId is { } tid)
        {
            var t = await db.Trips.FirstAsync(x => x.Id == tid);
            if (!ProjectRules.AppliesToTrip(co.Kind, t.Status))
            {
                if (co.Kind != ChangeOrderKind.Scope) co.EffectNote = $"الرحلة {t.No} {ChangeOrdersController.TripLabel(t.Status)}؛ سُجّل التغيير فقط (الموقع والكمية الأصليان محفوظان في أمر التغيير)";
                return;
            }
            if (co.Kind == ChangeOrderKind.Site && co.NewSiteId is { } ns)
            {
                var s = await db.Customers.FirstAsync(c => c.Id == ns);
                t.CustomerId = ns;
                if (t.Snapshot is { } snap) t.Snapshot = snap with { CustomerName = s.Name, Project = s.Project, Site = s.Site };
                audit.Write(a, "trip", t.Id, "تغيير موقع التفريغ بأمر تغيير", $"{co.No}: «{co.OriginalValue}» ← «{co.NewValue}»", co.OriginalValue, co.NewValue);
                (co.Effect, co.EffectNote) = ("applied", $"نُقلت الرحلة {t.No} إلى الموقع الجديد");
            }
            else if (co.Kind == ChangeOrderKind.Quantity && co.NewQty is { } nq)
            {
                t.QtyRequested = nq;
                audit.Write(a, "trip", t.Id, "تعديل الكمية بأمر تغيير", $"{co.No}: {co.OriginalValue} ← {co.NewValue}", co.OriginalValue, co.NewValue);
                (co.Effect, co.EffectNote) = ("applied", $"عُدّلت كمية الرحلة {t.No}");
            }
            return;
        }
        if (co.OrderId is { } oid && co.Kind == ChangeOrderKind.Quantity && co.NewQty is { } q)
        {
            var o = await db.Orders.FirstAsync(x => x.Id == oid);
            if (OrderRules.IsOpen(o.Status))
            {
                o.QtyRequested = q;
                audit.Write(a, "order", o.Id, "تعديل الكمية بأمر تغيير", $"{co.No}: {co.OriginalValue} ← {co.NewValue}", co.OriginalValue, co.NewValue);
                (co.Effect, co.EffectNote) = ("applied", $"عُدّلت كمية الطلب {o.No}");
            }
            else co.EffectNote = $"الطلب {o.No} مغلق؛ سُجّل التغيير فقط";
        }
        else if (co.OrderId is not null && co.Kind == ChangeOrderKind.Site) co.EffectNote = "تغيير موقع على مستوى الطلب: يُطبَّق عند إسناد الرحلات القادمة؛ سُجّل فقط";
    }
}

/// <summary>
/// «تصدير المستخلص» in the customer-facing format, one sheet: per contract item the previous / current / cumulative quantity (percent for a lump sum),
/// the amount and the decision, with its lines under it (status and return reason); then the change orders; then the totals before and after the
/// change orders, VAT at the company rate and the net, for what is claimed and what is approved.
/// </summary>
public static class CertificateExport
{
    public const string Mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    public static async Task<(byte[] Bytes, string FileName)> BuildAsync(FuelUpDb db, Guid id)
    {
        var r = await db.Certificates.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw new NotFoundException("المستخلص");
        var c = await db.Contracts.FirstAsync(x => x.Id == r.ContractId);
        var items = await db.ContractItems.Where(i => i.ContractId == r.ContractId).OrderBy(i => i.SortOrder).ThenBy(i => i.Code).ToListAsync();
        var company = await CompanySettings.GetAsync(db);
        var invoice = (await CertificatesController.InvoicesOfAsync(db, [id])).GetValueOrDefault(id);
        // approved quantities of each item in the certificates before this one (the «previous» column of trip / liter items)
        var earlier = await db.CertificateLines.Where(l => l.CertificateId != id && l.Status == CertLineStatus.Approved && l.Kind == CertLineKind.Trip)
            .Join(db.Certificates.Where(x => x.ContractId == r.ContractId && x.CreatedAt < r.CreatedAt), l => l.CertificateId, x => x.Id, (l, x) => new { l.ContractItemId, l.ApprovedQty })
            .ToListAsync();
        var t = ProjectRules.Sum(r.Lines);

        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet("المستخلص"); ws.RightToLeft = true;
        const int W = 11;
        var row = 1;
        ws.Cell(row, 1).Value = $"مستخلص إنجاز رقم {r.No}";
        ws.Range(row, 1, row, W).Merge().Style.Font.SetBold().Font.SetFontSize(14).Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);
        row++;
        void Fact(string k, string v) { ws.Cell(row, 1).Value = k; ws.Cell(row, 1).Style.Font.Bold = true; ws.Cell(row, 2).Value = v; ws.Range(row, 2, row, 6).Merge(); row++; }
        Fact("العقد", $"{c.No} — {c.Title}");
        Fact("العميل", c.CustomerName);
        Fact("الفترة", $"{r.PeriodFrom:yyyy-MM-dd} — {r.PeriodTo:yyyy-MM-dd}");
        Fact("الحالة", ProjectRules.Label(r.Status));
        Fact("المراجع", r.ReviewerName is null ? "—" : r.ReviewerName + (r.ReviewerOrg is null ? "" : $" ({r.ReviewerOrg})"));
        if (invoice is not null) Fact("الفاتورة", $"{invoice.No} ({invoice.StatusLabel})");
        row++;

        string[] head = ["البند", "الوصف", "الوحدة", "سعر الوحدة", "الكمية المتعاقدة", "السابق", "الحالي", "التراكمي", "المبلغ", "المعتمد", "الحالة / سبب الإرجاع"];
        for (var k = 0; k < head.Length; k++) ws.Cell(row, k + 1).Value = head[k];
        var headRow = row;
        ws.Range(row, 1, row, W).Style.Font.SetBold().Fill.SetBackgroundColor(XLColor.FromHtml("#E8EEF7"));
        row++;
        void Put(int col, object? v) => ws.Cell(row, col).Value = v switch { null => Blank.Value, decimal d => d, int i => i, string s => s, var o => o.ToString() };
        string StatusText(CertificateLine l) => ProjectRules.Label(l.Status) + (string.IsNullOrWhiteSpace(l.ReturnReason) ? "" : (l.Status == CertLineStatus.Approved ? " — ملاحظة: " : " — السبب: ") + l.ReturnReason);

        foreach (var it in items)
        {
            var mine = r.Lines.Where(l => l.ContractItemId == it.Id && l.Kind != CertLineKind.ChangeOrder).OrderBy(l => l.LineNo).ToList();
            if (mine.Count == 0) continue;
            var lump = it.Unit == ItemUnit.Lump;
            var progress = ProjectRules.IsProgress(it.Unit);
            decimal prev, cur;
            if (progress) { prev = mine.Min(l => l.PrevProgress ?? 0); cur = mine.Sum(l => l.Qty); }
            else { prev = earlier.Where(x => x.ContractItemId == it.Id).Sum(x => x.ApprovedQty ?? 0); cur = mine.Sum(l => l.Qty); }
            var counts = string.Join(" · ", mine.GroupBy(l => l.Status).Select(g => $"{ProjectRules.Label(g.Key)} {g.Count()}"));
            Put(1, it.Code); Put(2, it.Description); Put(3, lump ? "%" : ProjectRules.UnitLabel(it)); Put(4, lump ? it.UnitPrice : it.UnitPrice); Put(5, lump ? 100m : it.Qty);
            Put(6, prev); Put(7, cur); Put(8, prev + cur); Put(9, mine.Sum(l => l.Amount)); Put(10, mine.Where(l => l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedAmount ?? 0)); Put(11, counts);
            ws.Range(row, 1, row, W).Style.Font.Bold = true;
            ws.Range(row, 1, row, W).Style.Fill.SetBackgroundColor(XLColor.FromHtml("#F5F7FA"));
            row++;
            foreach (var l in mine)
            {
                Put(1, "  " + l.Ref); Put(2, l.Description); Put(4, l.UnitPrice);
                if (l.Kind == CertLineKind.Progress) { Put(6, l.PrevProgress); Put(7, l.Qty); Put(8, l.CumProgress); }
                else Put(7, l.Qty);
                Put(9, l.Amount); Put(10, l.ApprovedAmount); Put(11, StatusText(l));
                if (l.Status == CertLineStatus.Returned) ws.Range(row, 1, row, W).Style.Font.FontColor = XLColor.FromHtml("#B42318");
                row++;
            }
        }

        var cos = r.Lines.Where(l => l.Kind == CertLineKind.ChangeOrder).OrderBy(l => l.LineNo).ToList();
        row++;
        ws.Cell(row, 1).Value = "أوامر التغيير"; ws.Range(row, 1, row, W).Style.Font.SetBold().Fill.SetBackgroundColor(XLColor.FromHtml("#E8EEF7")); row++;
        if (cos.Count == 0) { ws.Cell(row, 2).Value = "لا توجد أوامر تغيير في هذا المستخلص"; row++; }
        foreach (var l in cos)
        {
            var code = items.FirstOrDefault(i => i.Id == l.ContractItemId)?.Code;
            Put(1, l.Ref); Put(2, l.Description + (code is null ? "" : $" (البند {code})")); Put(9, l.Amount); Put(10, l.ApprovedAmount); Put(11, StatusText(l));
            row++;
        }

        row++;
        var vatLabel = $"ضريبة القيمة المضافة ({(company.VatRate * 100).ToString("0.##", CultureInfo.InvariantCulture)}%)";
        ws.Cell(row, 2).Value = "الإجماليات"; ws.Cell(row, 9).Value = "المطالب به"; ws.Cell(row, 10).Value = "المعتمد";
        ws.Range(row, 1, row, W).Style.Font.SetBold().Fill.SetBackgroundColor(XLColor.FromHtml("#E8EEF7")); row++;
        var approvedBase = t.Approved - t.ApprovedChangeOrders;
        var vatC = InvoiceMath.Round(t.AfterChanges * company.VatRate); var vatA = InvoiceMath.Round(t.Approved * company.VatRate);
        (string, decimal, decimal)[] totals =
        [
            ("الإجمالي قبل أوامر التغيير", t.BeforeChanges, approvedBase),
            ("أوامر التغيير", t.ChangeOrders, t.ApprovedChangeOrders),
            ("الإجمالي بعد أوامر التغيير", t.AfterChanges, t.Approved),
            (vatLabel, vatC, vatA),
            ("الصافي شامل الضريبة", t.AfterChanges + vatC, t.Approved + vatA),
        ];
        foreach (var (label, claimed, approved) in totals)
        {
            ws.Cell(row, 2).Value = label; ws.Cell(row, 9).Value = claimed; ws.Cell(row, 10).Value = approved;
            if (label.StartsWith("الصافي")) ws.Range(row, 1, row, W).Style.Font.Bold = true;
            row++;
        }
        ws.Range(headRow, 4, row, 4).Style.NumberFormat.Format = "#,##0.00##";
        ws.Range(headRow, 5, row, 8).Style.NumberFormat.Format = "#,##0.###";
        ws.Range(headRow, 9, row, 10).Style.NumberFormat.Format = "#,##0.00";
        ws.Columns().AdjustToContents();
        ws.Column(2).Width = Math.Min(70, Math.Max(30, ws.Column(2).Width));
        ws.Column(2).Style.Alignment.WrapText = true;
        await using var ms = new MemoryStream(); wb.SaveAs(ms);
        return (ms.ToArray(), $"certificate-{r.No}.xlsx");
    }
}
