using System.Globalization;

namespace FuelUp.Domain;

// «نواقص المواقع» (docs/LOGISTICS.md §«استيراد الطلبات، القابلة للإرجاع، وحدات النظام، سجل المعدات»):
// order import from Excel, returnable items per site, per-company modules, and the equipment register for site consumption.

// ───────────── وحدات النظام ─────────────

/// <summary>
/// «وحدات النظام»: optional parts of the product a company can switch off. A company stores only the modules it turned OFF
/// (<see cref="Company.DisabledModules"/>), so every existing company and every module added later is ON by default.
/// </summary>
public static class Modules
{
    public const string Logistics = "logistics", Projects = "projects", Portal = "portal", Returnables = "returnables", OrderImport = "orderImport", Equipment = "equipment", Hr = "hr", Accounting = "accounting";
    // «التجارة والخدمات اللوجستية» (docs/TRADE.md)
    public const string Crm = "crm", Customs = "customs", Shipping = "shipping", Yards = "yards";
    // «المشتريات والمستودعات» + «الصيانة» + «مركز الخدمة» (docs/PURCHASING.md)
    public const string Purchasing = "purchasing", Warehouses = "warehouses", Maintenance = "maintenance", Workshop = "workshop";

    public record Info(string Key, string Label, string Description);

    public static readonly Info[] All =
    [
        new(Logistics, "النقليات والمبيعات", "عروض الأسعار، العقود والتعرفة، الناقلون، ردود السائقين، فواتير الناقلين، تكاليف التشغيل والربحية."),
        new(Projects, "المشاريع", "بنود عقود المشاريع، أوامر التغيير والمستخلصات."),
        new(Portal, "البوابة", "دخول الناقلين والمقاولين إلى بوابتهم الخاصة."),
        new(Returnables, "القابلة للإرجاع", "الطبالي وحاويات IBC والبراميل: رصيد كل موقع، مواعيد الإرجاع، المتأخر والمفقود ورسومه."),
        new(OrderImport, "استيراد الطلبات", "رفع طلبات العملاء من ملف Excel ومراجعتها قبل الإنشاء."),
        new(Equipment, "سجل المعدات", "معدات المواقع وعداداتها، معدل الاستهلاك والشذوذ، ونقل المعدات بين المواقع."),
        new(Hr, "الموارد البشرية والرواتب", "ملفات الموظفين ووثائقهم، الإجازات والأرصدة، الحضور والورديات، مسير الرواتب والسلف، نهاية الخدمة والتدريب."),
        new(Accounting, "المحاسبة والمالية", "دليل الحسابات والقيود المزدوجة وترحيل المستندات، الذمم والسندات والبنوك، ضريبة القيمة المضافة والقوائم المالية."),
        new(Crm, "علاقات العملاء", "العملاء المحتملون والفرص ومراحل البيع، الأنشطة والتذكيرات، الشكاوى ومستوى الخدمة، الحملات وملف العميل الشامل."),
        new(Customs, "التخليص الجمركي", "معاملات التخليص بمراحلها، استلام المستندات، طلبات الصرف والمصروفات نيابة عن العميل، فواتير التخليص وكشوف العملاء."),
        new(Shipping, "الشحن الدولي", "الشحنات البحرية والجوية والبرية، الحجوزات والمراحل، التكاليف وأسعار البيع والربحية."),
        new(Yards, "ساحات التخزين", "الساحات والمناطق والسعة، عقود التخزين والأيام المجانية، الدخول والخروج، المخزون وفوترة التخزين."),
        new(Purchasing, "المشتريات", "طلبات الشراء، عروض الموردين ومقارنتها، أوامر الشراء واعتمادها، الاستلام والمطابقة الثلاثية والمرتجعات."),
        new(Warehouses, "المستودعات", "الأصناف والوحدات، المستودعات والمواقع، الصرف والتحويل والتسويات والجرد، وتقييم المخزون."),
        new(Maintenance, "الصيانة", "خطط الصيانة الوقائية وتنبيهاتها، أوامر العمل وبطاقات الورشة، وتكلفة الصيانة لكل مركبة."),
        new(Workshop, "مركز الخدمة", "صيانة مركبات العملاء الخارجيين: الاستلام بالصور، التقدير وموافقة العميل، الفنيون والقطع، فحص الجودة، التسليم والفاتورة."),
    ];

    public static Info? Find(string key) => All.FirstOrDefault(m => m.Key == key);
    public static string Label(string key) => Find(key)?.Label ?? key;
    public static bool IsOn(Company c, string key) => !c.DisabledModules.Contains(key);
}

/// <summary>Thrown when an endpoint of a module the company switched off is called (403 with the module's name).</summary>
public sealed class ModuleDisabledException(string key) : Exception($"وحدة «{Modules.Label(key)}» غير مفعّلة لشركتك. يفعّلها مدير النظام من «الإدارة ← وحدات النظام».")
{
    public string Key { get; } = key;
}

// ───────────── استيراد الطلبات ─────────────

public enum ImportBatchStatus { Draft, Confirmed }
public enum ImportRowState { Ok, Warning, Error }

/// <summary>One row of an imported file, as read and as matched. Kept with the batch (jsonb) so the review screen shows exactly what was read.</summary>
public class OrderImportRow
{
    public int Row { get; set; }
    public string SiteText { get; set; } = "";
    public string Product { get; set; } = "";
    public decimal? Qty { get; set; }
    /// <summary>The cell as typed when it was not a number (shown in the error).</summary>
    public string? QtyText { get; set; }
    public DateOnly? RequestedDate { get; set; }
    public string? DateText { get; set; }
    public string? Po { get; set; }
    public string? Notes { get; set; }
    /// <summary>The site matched (by code, name, «name — site» or site address), or chosen by the user on the review screen.</summary>
    public Guid? CustomerId { get; set; }
    public string? CustomerName { get; set; }
    /// <summary>"code" | "name" | "site" | "user" (how the site was matched).</summary>
    public string? MatchedBy { get; set; }
    /// <summary>Several sites fit the text: the user picks one.</summary>
    public List<Guid> Candidates { get; set; } = [];
    public bool Skip { get; set; }
    public ImportRowState State { get; set; }
    public List<string> Messages { get; set; } = [];
    /// <summary>Set once confirmed: the order created from this row.</summary>
    public Guid? OrderId { get; set; }
}

/// <summary>«دفعة استيراد»: an uploaded file of orders under review (Draft) or confirmed (its orders created once).</summary>
public class OrderImportBatch : Entity
{
    public string No { get; set; } = "";
    public string FileName { get; set; } = "";
    public ImportBatchStatus Status { get; set; } = ImportBatchStatus.Draft;
    public OrderType Type { get; set; } = OrderType.Transport;
    public OrderPriority Priority { get; set; } = OrderPriority.Scheduled;
    public List<OrderImportRow> Rows { get; set; } = [];
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? ConfirmedAt { get; set; }
    public Guid? ConfirmedBy { get; set; }
}

public static class OrderImportRules
{
    public static readonly string[] Headers = ["العميل / الموقع", "المنتج", "الكمية (لتر)", "تاريخ التسليم المطلوب", "رقم أمر الشراء", "ملاحظات"];
    public static readonly string[] KnownProducts = ["ديزل", "بنزين 91", "بنزين 95", "كيروسين", "مياه"];
    public const int MaxRows = 500;

    /// <summary>Normalises a name for matching: trimmed, inner spaces collapsed, Arabic letter variants folded, case-insensitive.</summary>
    public static string Key(string? s)
    {
        if (string.IsNullOrWhiteSpace(s)) return "";
        var t = string.Join(' ', s.Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).ToLowerInvariant();
        return t.Replace('أ', 'ا').Replace('إ', 'ا').Replace('آ', 'ا').Replace('ة', 'ه').Replace('ى', 'ي').Replace('ـ', ' ').Replace("–", "-").Replace("—", "-");
    }

    public static string StateLabel(ImportRowState s) => s switch { ImportRowState.Ok => "سليم", ImportRowState.Warning => "تنبيه", _ => "خطأ" };

    /// <summary>Reads a date typed as yyyy-MM-dd, dd/MM/yyyy or d-M-yyyy.</summary>
    public static DateOnly? ParseDate(string? s)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        string[] f = ["yyyy-MM-dd", "yyyy/MM/dd", "dd/MM/yyyy", "d/M/yyyy", "dd-MM-yyyy", "d-M-yyyy", "yyyy-M-d"];
        return DateOnly.TryParseExact(s.Trim(), f, CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
    }
}

// ───────────── القابلة للإرجاع ─────────────

/// <summary>Pallet (طبلية), IBC container (حاوية IBC), drum (برميل), other.</summary>
public enum ReturnableKind { Pallet, Ibc, Drum, Other }
/// <summary>Delivered to the site, returned by it, lost or damaged there.</summary>
public enum ReturnableMoveType { Delivered, Returned, Lost, Damaged }

/// <summary>
/// «دفعة قابلة للإرجاع»: items of one kind delivered to a site together (one QR code; a batch of one is a single tracked item).
/// What is still at the site = Qty − returned − lost − damaged (from its movements). Due back by <see cref="DueBack"/>.
/// </summary>
public class ReturnableBatch : Entity
{
    /// <summary>QR / label code «RT-yyMM-####», unique per company.</summary>
    public string Code { get; set; } = "";
    public Guid CustomerId { get; set; }
    public ReturnableKind Kind { get; set; }
    public string? Description { get; set; }
    public int Qty { get; set; }
    public DateOnly? DueBack { get; set; }
    /// <summary>Replacement value of one item (loss / damage charge) and the late fee per item per day; optional.</summary>
    public decimal? UnitValue { get; set; }
    public decimal? LateFeePerDay { get; set; }
    public Guid? TripId { get; set; }
    public Guid? OrderId { get; set; }
    public DateTimeOffset DeliveredAt { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>One movement of a returnable batch. Append-only: a correction is a new movement.</summary>
public class ReturnableMovement : Entity
{
    public Guid BatchId { get; set; }
    public Guid CustomerId { get; set; }
    public ReturnableKind Kind { get; set; }
    public ReturnableMoveType Type { get; set; }
    public int Qty { get; set; }
    /// <summary>The trip that carried it (delivery) or collected it (return), when there is one.</summary>
    public Guid? TripId { get; set; }
    public DateTimeOffset At { get; set; }
    public string? Note { get; set; }
    public Guid ByUserId { get; set; }
    public DateTimeOffset RecordedAt { get; set; } = DateTimeOffset.UtcNow;
}

public static class ReturnableRules
{
    public static string KindLabel(ReturnableKind k) => k switch { ReturnableKind.Pallet => "طبلية", ReturnableKind.Ibc => "حاوية IBC", ReturnableKind.Drum => "برميل", _ => "أخرى" };
    public static string TypeLabel(ReturnableMoveType t) => t switch { ReturnableMoveType.Delivered => "تسليم للموقع", ReturnableMoveType.Returned => "إرجاع", ReturnableMoveType.Lost => "مفقود", _ => "تالف" };

    public record Counts(int Delivered, int Returned, int Lost, int Damaged)
    {
        public int Outstanding => Delivered - Returned - Lost - Damaged;
    }

    public static Counts Of(IEnumerable<ReturnableMovement> moves)
    {
        var m = moves.ToList();
        int S(ReturnableMoveType t) => m.Where(x => x.Type == t).Sum(x => x.Qty);
        return new(S(ReturnableMoveType.Delivered), S(ReturnableMoveType.Returned), S(ReturnableMoveType.Lost), S(ReturnableMoveType.Damaged));
    }

    /// <summary>Days past the due-back date while items are still at the site (0 when not due or all back).</summary>
    public static int DaysLate(DateOnly? due, int outstanding, DateOnly today) => due is { } d && outstanding > 0 && today > d ? today.DayNumber - d.DayNumber : 0;

    /// <summary>Suggested charge: lost and damaged items at their value, plus the late fee for every item still out per day late.</summary>
    public static decimal SuggestedCharge(ReturnableBatch b, Counts c, DateOnly today) =>
        Math.Round((b.UnitValue ?? 0) * (c.Lost + c.Damaged) + (b.LateFeePerDay ?? 0) * Math.Max(0, c.Outstanding) * DaysLate(b.DueBack, c.Outstanding, today), 2);
}

// ───────────── سجل المعدات ─────────────

public enum MeterType { Hours, Km }

/// <summary>
/// «المعدة»: a generator, excavator, crane, vehicle… that takes fuel at a site. Its <see cref="Name"/> is the join key with the
/// free-text equipment of tank issues (and of direct tanker deliveries), so a name typed before the register existed still counts for it.
/// </summary>
public class Equipment : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>«مولد», «حفار», «رافعة», «شاحنة»… (its default consumption norm comes from the type).</summary>
    public string Type { get; set; } = "";
    /// <summary>The site where it works now (a customer row), and the project.</summary>
    public Guid? CustomerId { get; set; }
    public string? Project { get; set; }
    public MeterType MeterType { get; set; } = MeterType.Hours;
    public string? Operator { get; set; }
    /// <summary>Its own norm in litres per hour / km; null = the type's norm.</summary>
    public decimal? NormRate { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>«نقل معدة» from one site to another, with the date it must come back and the transport cost.</summary>
public class EquipmentTransfer : Entity
{
    public Guid EquipmentId { get; set; }
    public Guid? FromCustomerId { get; set; }
    public Guid ToCustomerId { get; set; }
    public string? FromProject { get; set; }
    public string? ToProject { get; set; }
    public DateTimeOffset At { get; set; }
    public DateOnly? ReturnDue { get; set; }
    public decimal? TransportCost { get; set; }
    public string? Note { get; set; }
    public Guid ByUserId { get; set; }
    /// <summary>Set when the equipment went back (a return transfer records the move back).</summary>
    public DateTimeOffset? ReturnedAt { get; set; }
    public Guid? ReturnTransferId { get; set; }
}

public static class EquipmentRules
{
    public static readonly string[] Types = ["مولد", "حفار", "رافعة", "شيول", "بلدوزر", "ضاغط هواء", "شاحنة", "سيارة", "أخرى"];

    /// <summary>Default norm of a type (litres per hour for hour meters, per km for km meters). Unknown type: no norm.</summary>
    public static decimal? TypeNorm(string type, MeterType m) => (type.Trim(), m) switch
    {
        ("مولد", MeterType.Hours) => 30m,
        ("حفار", MeterType.Hours) => 25m,
        ("رافعة", MeterType.Hours) => 20m,
        ("شيول", MeterType.Hours) => 22m,
        ("بلدوزر", MeterType.Hours) => 35m,
        ("ضاغط هواء", MeterType.Hours) => 12m,
        ("شاحنة", MeterType.Km) => 0.45m,
        ("سيارة", MeterType.Km) => 0.15m,
        _ => null,
    };

    /// <summary>An interval above the norm by more than this share is an anomaly.</summary>
    public const decimal NormTolerance = 0.15m;

    public static string MeterLabel(MeterType m) => m == MeterType.Hours ? "ساعات" : "كم";
    public static string RateUnit(MeterType m) => m == MeterType.Hours ? "لتر/ساعة" : "لتر/كم";

    public record Reading(Guid Id, DateTimeOffset At, decimal Liters, decimal? Meter, Guid? TankId, string? ReceivedBy, string? Ref, string? Note);
    public record Interval(Guid IssueId, DateTimeOffset At, decimal Liters, decimal? MeterFrom, decimal? MeterTo, decimal? Span, decimal? Rate, string? Anomaly, string? AnomalyCode);
    public record Analysis(decimal Liters, int Times, decimal? MeterFrom, decimal? MeterTo, decimal? Span, decimal? Rate, decimal? Norm, List<Interval> Intervals, int Anomalies);

    /// <summary>
    /// Rate and anomalies from the issues of one equipment in time order. Each fill covers the work since the previous metered fill:
    /// rate = litres of this fill ÷ meter advance since the previous reading. Anomalies: the meter went back, the meter did not move
    /// while fuel was taken, or the rate is above the norm by more than <see cref="NormTolerance"/>.
    /// </summary>
    public static Analysis Analyse(IEnumerable<Reading> issues, decimal? norm)
    {
        var list = issues.OrderBy(i => i.At).ThenBy(i => i.Id).ToList();
        var intervals = new List<Interval>();
        decimal? prev = null;
        foreach (var i in list)
        {
            decimal? span = null, rate = null; string? anomaly = null, code = null;
            if (i.Meter is { } m && prev is { } p)
            {
                span = m - p;
                if (span < 0) { anomaly = $"العداد رجع للخلف ({p:#,0.##} ← {m:#,0.##})"; code = "meter-back"; }
                else if (span == 0) { anomaly = "العداد لم يتغير مع صرف وقود"; code = "meter-still"; }
                else
                {
                    rate = Math.Round(i.Liters / span.Value, 2);
                    if (norm is { } n && n > 0 && rate > n * (1 + NormTolerance)) { anomaly = $"استهلاك {rate:0.##} أعلى من المعيار {n:0.##}"; code = "above-norm"; }
                }
            }
            intervals.Add(new Interval(i.Id, i.At, i.Liters, i.Meter is null ? null : prev, i.Meter, span, rate, anomaly, code));
            if (i.Meter is { } mm && (prev is null || mm >= prev)) prev = mm;   // a reading that went back does not become the new base
        }
        var metered = list.Where(x => x.Meter != null).ToList();
        decimal? from = metered.FirstOrDefault()?.Meter, to = metered.Count > 0 ? metered.Max(x => x.Meter) : null;
        decimal? totalSpan = metered.Count >= 2 ? to - from : null;
        var spanLiters = intervals.Where(x => x.Rate != null).Sum(x => x.Liters);
        var spanUnits = intervals.Where(x => x.Rate != null).Sum(x => x.Span ?? 0);
        return new Analysis(list.Sum(x => x.Liters), list.Count, from, to, totalSpan, spanUnits > 0 ? Math.Round(spanLiters / spanUnits, 2) : null, norm, intervals,
            intervals.Count(x => x.Anomaly != null));
    }
}
