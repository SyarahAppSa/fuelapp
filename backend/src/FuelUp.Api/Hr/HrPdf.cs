using FuelUp.Api.Controllers;
using FuelUp.Domain;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using static FuelUp.Api.OfficialPdf;

namespace FuelUp.Api.Hr;

/// <summary>Printable HR documents in Arabic (A4, right to left, the embedded IBM Plex Sans Arabic of «PDF رسمي»): payslip, settlement, letters.</summary>
public static class HrPdf
{
    public static string MaskIban(string? iban) => string.IsNullOrWhiteSpace(iban) ? "—" : iban.Length > 8 ? iban[..4] + new string('•', iban.Length - 8) + iban[^4..] : iban;

    public static OfficialDoc Payslip(PayrollRun run, PayrollLine l, string currency)
    {
        var cur = Cur(currency);
        var earn = l.Items.Where(i => i.Kind == "earning").Select(i => new string?[] { i.Label + (i.Ref is { } r ? $" ({r})" : ""), i.Qty is { } q && i.Code != "basic" ? Num(q) : "", Money(i.Amount) }).ToList();
        var ded = l.Items.Where(i => i.Kind == "deduction").Select(i => new string?[] { i.Label, i.Qty is { } q ? Num(q) : "", Money(i.Amount) }).ToList();
        return new OfficialDoc
        {
            Title = "قسيمة راتب", No = $"{run.No} / {l.EmpNo}", StatusLabel = HrRules.StatusLabel(run.Status),
            Meta = [("الشهر", HrRules.MonthName(run.Year, run.Month)), ("الفترة", $"{Day(run.From)} — {Day(run.To)}"), ("أيام الراتب", l.PaidDays.ToString()),
                ("غياب / بدون راتب / مرضية", $"{Num(l.AbsentDays)} / {Num(l.UnpaidLeaveDays)} / {Num(l.SickDays)}"), ("إضافي / تأخير (دقيقة)", $"{l.OvertimeMinutes} / {l.LateMinutes}")],
            Parties = [("الموظف", $"{l.Name} ({l.EmpNo})"), ("الهوية / الإقامة", l.IdNumber ?? "—"), ("الإدارة / الفرع", string.Join(" · ", new[] { l.Department, l.Branch }.Where(x => !string.IsNullOrWhiteSpace(x))) is { Length: > 0 } d ? d : "—"),
                ("المسمى", l.JobTitle ?? "—"), ("طريقة الصرف", l.PayMethod == "bank" ? $"تحويل بنكي · {MaskIban(l.Iban)}" : "نقدًا")],
            Tables =
            [
                new PdfTable { Title = "الاستحقاقات", Headers = ["البند", "الكمية", $"المبلغ ({cur})"], Widths = [6, 1.5f, 2], Numeric = [false, true, true], Rows = earn, Footer = ["إجمالي الاستحقاقات", "", Money(l.Gross)] },
                new PdfTable { Title = "الاستقطاعات", Headers = ["البند", "الكمية", $"المبلغ ({cur})"], Widths = [6, 1.5f, 2], Numeric = [false, true, true], Rows = ded, Footer = ["إجمالي الاستقطاعات", "", Money(l.TotalDeductions)] },
            ],
            Totals = [("إجمالي الاستحقاقات", Money(l.Gross) + " " + cur, false), ("إجمالي الاستقطاعات", Money(l.TotalDeductions) + " " + cur, false), ("صافي الراتب", Money(l.Net) + " " + cur, true),
                ("حصة صاحب العمل في التأمينات", Money(l.GosiEmployer) + " " + cur, false)],
            Notes = [l.Note, "قسيمة صادرة من نظام فيول آب للموارد البشرية والرواتب. لأي استفسار راجع إدارة الموارد البشرية."],
        };
    }

    public static OfficialDoc Settlement(EosSettlement s, HrEmployee e, string currency)
    {
        var cur = Cur(currency);
        return new OfficialDoc
        {
            Title = "مخالصة نهاية الخدمة", No = s.No, StatusLabel = s.Status switch { EosStatus.Draft => "مسودة", EosStatus.Approved => "معتمدة", _ => "مصروفة" },
            Meta = [("سبب الانتهاء", HrRules.ReasonLabel(s.Reason)), ("تاريخ المباشرة", Day(s.HireDate)), ("آخر يوم عمل", Day(s.LastDay)), ("مدة الخدمة", $"{Num(Math.Round(s.ServiceYears, 2))} سنة ({s.ServiceDays} يومًا)")],
            Parties = [("الموظف", $"{e.Name} ({e.EmpNo})"), ("الهوية / الإقامة", e.IdNumber ?? "—"), ("الأجر المعتمد للحساب", Money(s.MonthlyWage) + " " + cur)],
            Tables = [new PdfTable { Headers = ["البند", "التفصيل", $"المبلغ ({cur})"], Widths = [4, 6, 2], Numeric = [false, false, true], Rows =
            [
                ["مكافأة نهاية الخدمة", $"كاملة {Money(s.GratuityFull)} × {Num(Math.Round(s.Factor * 100, 2))}٪", Money(s.Gratuity)],
                ["بدل رصيد الإجازات", $"{Num(s.LeaveDays)} يومًا × الأجر اليومي", Money(s.LeaveAmount)],
                ["إضافات أخرى", "", Money(s.OtherAdditions)],
                ["رصيد السلف والقروض", "يُخصم", "-" + Money(s.LoanBalance)],
                ["خصومات أخرى", "", "-" + Money(s.OtherDeductions)],
            ], Footer = ["الصافي المستحق", "", Money(s.Net)] }],
            Totals = [("الصافي المستحق", Money(s.Net) + " " + cur, true)],
            Notes = [s.Note, "احتُسبت المكافأة وفق المواد 84 و85 و87 من نظام العمل: نصف أجر شهر عن كل سنة من السنوات الخمس الأولى، وأجر شهر عن كل سنة بعدها، وأجزاء السنة بنسبتها."],
        };
    }

    /// <summary>A letter on the company's letterhead: title, date, addressee line, paragraphs, signature block.</summary>
    public static byte[] Letter(CompanyProfile co, string title, string no, IEnumerable<string> paragraphs, string signer)
    {
        Init();
        var ink = "#1B1F3B"; var muted = "#5B6178"; var brand = "#3C3FB5";
        return Document.Create(doc => doc.Page(page =>
        {
            page.Size(PageSizes.A4); page.Margin(20, Unit.Millimetre); page.ContentFromRightToLeft();
            page.DefaultTextStyle(x => x.FontFamily(Font).FontSize(12).FontColor(ink).LineHeight(1.6f));
            page.Header().BorderBottom(1.5f).BorderColor(brand).PaddingBottom(8).Row(r =>
            {
                r.RelativeItem().Column(c =>
                {
                    c.Item().Text(co.Name).FontSize(15).Bold();
                    if (co.Address is { } addr) c.Item().Text(addr).FontSize(9).FontColor(muted);
                    if (co.VatNumber is { } vat) c.Item().Text($"الرقم الضريبي: {vat}").FontSize(9).FontColor(muted);
                });
                if (co.Logo is { } logo) r.ConstantItem(110).Height(48).AlignLeft().AlignMiddle().Image(logo).FitArea();
            });
            page.Content().PaddingTop(18).Column(col =>
            {
                col.Spacing(12);
                col.Item().Row(r => { r.RelativeItem().Text($"الرقم: {no}").FontColor(muted).FontSize(10); r.RelativeItem().AlignLeft().Text($"التاريخ: {Ksa.Day(DateTimeOffset.UtcNow):yyyy-MM-dd}").FontColor(muted).FontSize(10); });
                col.Item().PaddingTop(10).AlignCenter().Text(title).FontSize(18).Bold().FontColor(brand);
                col.Item().PaddingTop(6).Text("إلى من يهمه الأمر").Bold();
                foreach (var p in paragraphs) col.Item().Text(p);
                col.Item().PaddingTop(30).AlignLeft().Width(220).Column(s =>
                {
                    s.Item().AlignCenter().Text(signer).Bold();
                    s.Item().AlignCenter().Text(co.Name).FontColor(muted).FontSize(10);
                    s.Item().PaddingTop(30).BorderTop(0.8f).BorderColor(muted).AlignCenter().Text("التوقيع والختم").FontSize(9).FontColor(muted);
                });
            });
            page.Footer().AlignCenter().Text(t => { t.DefaultTextStyle(x => x.FontSize(8).FontColor(muted)); t.Span($"{co.Name} · {title} {no} · صفحة "); t.CurrentPageNumber(); });
        }))
        .WithMetadata(new DocumentMetadata { Title = $"{title} {no}", Author = co.Name, Creator = "FuelUp", Producer = "FuelUp", Language = "ar-SA" })
        .GeneratePdf();
    }
}
