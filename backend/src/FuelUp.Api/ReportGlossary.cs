using ClosedXML.Excel;

namespace FuelUp.Api;

/// <summary>
/// The two quantity comparisons every report talks about, worded once so the dashboard, the reports and every Excel file say the same thing
/// (the dashboard repeats the same text in web/src/glossary.ts).
/// </summary>
public static class ReportGlossary
{
    public const string LoadedVsDeliveredTitle = "المحمّل مقابل المسلّم";
    public const string LoadedVsDelivered =
        "«المحمّل» هو الكمية المعبّأة في الشاحنة عند محطة أو موقع التحميل (سند التحميل)، و«المسلّم» هو ما احتسبه عداد الشاحنة عند التفريغ لدى العميل (قراءة بعد − قراءة قبل)، أو كمية سند الاستلام إذا لم يكن للشاحنة عداد. " +
        "فرق المسلّم عن المحمّل = المسلّم − المحمّل؛ السالب يعني أن العميل استلم أقل مما حُمّل (والمرتجع والمتبقي في الخزان جزء منه)، والموجب يعني تسليم أكثر من المحمّل. " +
        "تُعلَّم العملية «تحتاج مراجعة» بعد انتهاء التفريغ إذا تجاوز هذا الفرق، أو الكمية غير الموثقة كمرتجع أو متبقٍ، أو فرق العداد عن السند حدَّ التنبيه." +
        " مجموع الفرق في التقرير ولوحة المعلومات يشمل العمليات التي فُرّغت فقط؛ «محمّل لم يُفرَّغ بعد» هو مجموع المحمّل في العمليات التي لم يُسجَّل لها تسليم بعد، لذلك: المحمّل − المسلّم − محمّل لم يُفرَّغ بعد = −(فرق المسلّم عن المحمّل).";
    public const string MeterVsReceiptTitle = "قراءة العداد مقابل السند";
    public const string MeterVsReceipt =
        "«قراءة العداد» هي الكمية التي سجّلها العداد السري في الشاحنة عند العميل، و«السند» هو الكمية التي اعتمدها العميل في سند الاستلام. " +
        "فرق قراءة العداد عن السند = قراءة العداد − السند؛ الموجب يعني أن العميل اعتمد أقل مما سجّله العداد.";
    public const string Times = "جميع التواريخ والأوقات بتوقيت السعودية (UTC+3)، والفترة تشمل اليوم الأول واليوم الأخير كاملين.";

    /// <summary>
    /// Adds the sheet «تعريفات»: what the file is, the filters it was produced with, the row count and totals, and the two definitions.
    /// The rows sheet stays a plain table (one header row, one row per record) so it can be filtered and summed in Excel.
    /// </summary>
    public static void AddNotesSheet(XLWorkbook wb, string report, IEnumerable<(string Label, string Value)> filters, int rows,
        IEnumerable<(string Label, decimal Value)> totals, string? basis = null)
    {
        var ws = wb.AddWorksheet("تعريفات");
        ws.RightToLeft = true;
        var r = 1;
        void Line(string a, string b, bool bold = false)
        {
            ws.Cell(r, 1).Value = a; ws.Cell(r, 2).Value = b;
            if (bold) ws.Row(r).Style.Font.Bold = true;
            r++;
        }
        void Num(string a, decimal b) { ws.Cell(r, 1).Value = a; ws.Cell(r, 2).Value = b; r++; }
        Line("التقرير", report, true);
        Line("وقت الإنشاء (السعودية)", Ksa.Text(DateTimeOffset.UtcNow));
        if (basis != null) Line("أساس التاريخ", basis);
        r++;
        Line("الفلاتر المطبّقة", "", true);
        var any = false;
        foreach (var (label, value) in filters.Where(f => !string.IsNullOrWhiteSpace(f.Value))) { Line(label, value); any = true; }
        if (!any) Line("—", "بدون فلاتر (كل السجلات)");
        r++;
        Line("الإجماليات", "", true);
        Num("عدد السجلات في الملف", rows);
        foreach (var (label, value) in totals) Num(label, value);
        r++;
        Line("التعريفات", "", true);
        Line(LoadedVsDeliveredTitle, LoadedVsDelivered);
        Line(MeterVsReceiptTitle, MeterVsReceipt);
        Line("التوقيت", Times);
        ws.Column(1).Width = 34; ws.Column(2).Width = 110; ws.Column(2).Style.Alignment.WrapText = true;
        ws.Column(1).Style.Alignment.Vertical = XLAlignmentVerticalValues.Top;
    }
}

/// <summary>A period of KSA calendar days as UTC bounds [start, end) for database filters (PostgreSQL timestamptz accepts UTC only).</summary>
public static class KsaPeriod
{
    private static readonly TimeSpan Offset = TimeSpan.FromHours(3);
    public static DateTimeOffset Start(DateOnly d) => new DateTimeOffset(d.ToDateTime(TimeOnly.MinValue), Offset).ToUniversalTime();
    public static (DateTimeOffset? From, DateTimeOffset? ToExclusive) Bounds(DateOnly? from, DateOnly? to) =>
        (from is { } f ? Start(f) : null, to is { } t ? Start(t.AddDays(1)) : null);
}
