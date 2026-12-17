using System.Globalization;
using System.Text;
using System.Text.Json;

namespace FuelUp.Domain;

/// <summary>
/// Arabic-aware matching for the unified search: the same folding is applied to the query (here) and to the stored text
/// (PostgreSQL <c>translate(lower(x), From, To)</c>, see <see cref="SqlFrom"/> / <see cref="SqlTo"/>), so «احمد» finds «أحمد»,
/// «مؤسسة» finds «مؤسسه», «٢٦١٢» finds «2612» and tatweel, diacritics and spaces never matter.
/// </summary>
public static class ArabicText
{
    // pairs: alef forms → ا, ة → ه, ى → ي, Arabic-Indic and Extended Arabic-Indic digits → 0-9
    private const string MapFrom = "أإآٱةى٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹";
    private const string MapTo = "ااااهي01234567890123456789";
    // removed: tatweel, harakat (fathatan … sukun, superscript alef) and spaces
    private const string Drop = "\u0640\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652\u0670 \u00A0";

    /// <summary>Arguments of PostgreSQL translate(): characters of From beyond the length of To are deleted.</summary>
    public const string SqlFrom = MapFrom + Drop;
    public const string SqlTo = MapTo;

    public static string Normalize(string? s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var b = new StringBuilder(s.Length);
        foreach (var ch in s.ToLowerInvariant())
        {
            if (Drop.Contains(ch)) continue;
            var i = MapFrom.IndexOf(ch);
            b.Append(i >= 0 ? MapTo[i] : ch);
        }
        return b.ToString();
    }

    /// <summary>LIKE pattern of a normalized query: wildcards typed by the user are removed (never interpreted).</summary>
    public static string Contains(string normalized) => "%" + new string(normalized.Where(c => c is not ('%' or '_' or '\\')).ToArray()) + "%";

    /// <summary>The query is a phone suffix (4+ digits after folding): drivers are matched on the END of their phone only.</summary>
    public static bool IsPhoneSuffix(string normalized) => normalized.Length >= 4 && normalized.All(char.IsAsciiDigit);
}

/// <summary>A document the company requires on a customer order before trucks are dispatched (e.g. «أمر الشراء من العميل»).</summary>
public record OrderDocRequirement(string Code, string Name, List<OrderType> Types);

/// <summary>
/// «مستندات الطلب المطلوبة» (setting <see cref="Key"/>, per company). Orders created from <see cref="Since"/> on must carry every
/// required document of their type before dispatch; older orders are not blocked (the rule never stops work already in progress
/// when it is switched on). <see cref="Overridable"/> false (default): the block cannot be overridden, the document must be attached.
/// </summary>
public record OrderDocPolicy(List<OrderDocRequirement> Required, DateTimeOffset Since, bool Overridable = false)
{
    public const string Key = "orderDocsPolicy";
    public const string PurchaseOrder = "customer-po";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };

    public static OrderDocPolicy Default(DateTimeOffset since) =>
        new([new(PurchaseOrder, "أمر الشراء من العميل", [OrderType.Transport, OrderType.TransportAndSupply])], since);

    public string ToJson() => JsonSerializer.Serialize(this, Json);

    /// <summary>A stored value that cannot be read falls back to the default (PO required for every order).</summary>
    public static OrderDocPolicy Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return Default(DateTimeOffset.MinValue);
        try { return JsonSerializer.Deserialize<OrderDocPolicy>(json, Json) ?? Default(DateTimeOffset.MinValue); }
        catch (JsonException) { return Default(DateTimeOffset.MinValue); }
    }

    public bool Applies(DateTimeOffset orderCreatedAt) => orderCreatedAt >= Since;

    public List<OrderDocRequirement> For(OrderType type) => Required.Where(r => r.Types.Contains(type)).ToList();

    /// <summary>Required documents of this order that are not attached yet (empty for orders created before the rule).</summary>
    public List<OrderDocRequirement> Missing(OrderType type, DateTimeOffset createdAt, IEnumerable<string> attachedCodes)
    {
        if (!Applies(createdAt)) return [];
        var have = attachedCodes.ToHashSet(StringComparer.Ordinal);
        return For(type).Where(r => !have.Contains(r.Code)).ToList();
    }

    public static string MissingText(IEnumerable<OrderDocRequirement> missing) => string.Join("، ", missing.Select(m => $"«{m.Name}»"));

    /// <summary>Validation of an edited policy; returns the Arabic problem or null.</summary>
    public static string? Problem(OrderDocPolicy p)
    {
        if (p.Required.Count > 10) return "عشرة مستندات مطلوبة على الأكثر.";
        foreach (var r in p.Required)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(r.Code ?? "", "^[a-z0-9-]{2,30}$")) return $"رمز المستند «{r.Code}» غير صالح (حروف لاتينية صغيرة وأرقام وشرطة).";
            if (string.IsNullOrWhiteSpace(r.Name) || r.Name.Trim().Length is < 2 or > 60) return "اسم المستند من 2 إلى 60 حرفًا.";
            if (r.Types is null || r.Types.Count == 0) return $"حدد نوع الطلب الذي يتطلب «{r.Name}».";
        }
        if (p.Required.Select(r => r.Code).Distinct().Count() != p.Required.Count) return "رمز مستند مكرر.";
        return null;
    }
}

/// <summary>«المسؤول عن الخطوة التالية»: who has to act next on an order or a trip, in words (a role, and a person when one is known).</summary>
public record NextActor(string Role, string Action, string? User = null)
{
    public override string ToString() => User is null ? $"{Role}: {Action}" : $"{Role} ({User}): {Action}";
}

/// <summary>
/// The daily work board («لوحة عملي»): kinds of action items, their labels and owners, and the pure derivation rules
/// (which step an order or a trip is waiting for). The server computes items from live records on every request; nothing is copied.
/// </summary>
public static class WorkRules
{
    public const string OrderDocMissing = "order-doc-missing", OrderDispatch = "order-dispatch", OrderLate = "order-late", OrderClose = "order-close",
        TripStale = "trip-stale", TripApproval = "trip-approval", FillReportReview = "fill-report-review", FillReportReturned = "fill-report-returned",
        Retake = "retake", HandoverAck = "handover-ack", Correction = "correction", Baseline = "baseline", TruckNotReady = "truck-not-ready",
        DriverNotReady = "driver-not-ready", DocExpiring = "doc-expiring", WorkOrderOpen = "workorder-open", CustodyAccept = "custody-accept",
        PartRepairOverdue = "part-repair-overdue",
        // operations cycle (docs/OPS-CYCLE.md)
        Disruption = "disruption", TankLow = "tank-below-safety", ChargeApproval = "charge-approval", InvoiceDraft = "invoice-draft";

    public static readonly IReadOnlyDictionary<string, string> Labels = new Dictionary<string, string>
    {
        [OrderDocMissing] = "طلب ناقص مستند", [OrderDispatch] = "جاهز للإسناد", [OrderLate] = "طلب متأخر", [OrderClose] = "جاهز للإغلاق",
        [TripStale] = "رحلة قديمة تحتاج إغلاقًا", [TripApproval] = "رحلة بانتظار الاعتماد", [FillReportReview] = "تقرير تعبئة بانتظار المراجعة",
        [FillReportReturned] = "تقرير أعيد للسائق", [Retake] = "طلب إعادة تصوير", [HandoverAck] = "نقل مسؤولية بانتظار التأكيد",
        [Correction] = "طلب تصحيح بانتظار القرار", [Baseline] = "قراءة تأسيسية بانتظار الاعتماد", [TruckNotReady] = "شاحنة غير جاهزة للإسناد",
        [DriverNotReady] = "سائق غير جاهز للإسناد", [DocExpiring] = "وثيقة تقارب الانتهاء", [WorkOrderOpen] = "أمر صيانة مفتوح",
        [CustodyAccept] = "عهدة بانتظار القبول", [PartRepairOverdue] = "قطعة متأخرة في الإصلاح",
        [Disruption] = "رحلة متعثرة", [TankLow] = "خزان موقع تحت حد الأمان", [ChargeApproval] = "رسوم رحلة بانتظار الاعتماد", [InvoiceDraft] = "فاتورة مسودة بانتظار الإصدار",
    };

    // owner roles (labels of who acts; the server decides who that is from permissions, not from role names)
    public const string OrderOwner = "مسؤول الطلبات (التشغيل)", Dispatcher = "مسؤول التوزيع والإسناد", Approver = "معتمد العمليات", Reviewer = "مراجع تقارير التعبئة",
        DocsOwner = "مسؤول الوثائق", Workshop = "الورشة (أوامر الصيانة)", AssignOwner = "مسؤول الإسناد", Storekeeper = "أمين المستودع", MetersOwner = "مسؤول العدادات",
        DriverRole = "السائق", ReceiverRole = "المستلم", SitesOwner = "مسؤول تشغيل المواقع", CostsOwner = "المالية (الفواتير)";

    public static string Label(string kind) => Labels.GetValueOrDefault(kind, kind);

    /// <summary>
    /// The step an open order waits for: a missing required document (blocks dispatch) → upload; quantity left to dispatch → dispatch;
    /// everything dispatched but past its delivery window with quantity left → late; every trip approved and the order delivered → close.
    /// Null when the order waits for its trips (their own items say who acts).
    /// </summary>
    public static string? OrderStep(OrderStatus status, decimal toDispatch, int missingDocs, bool late, bool allTripsApproved)
    {
        if (!OrderRules.IsOpen(status)) return null;
        if (status == OrderStatus.Delivered) return allTripsApproved ? OrderClose : null;
        if (toDispatch > 0) return missingDocs > 0 ? OrderDocMissing : OrderDispatch;
        return late ? OrderLate : null;
    }

    /// <summary>The step a trip waits for on the office side: approval (when no fill report carries it), or closing when stale.</summary>
    public static string? TripStep(TripStatus status, string phase, FillReportStatus? report)
    {
        var reportCarries = report is FillReportStatus.Submitted or FillReportStatus.NeedsReview;
        if (status is TripStatus.AwaitingApproval or TripStatus.UnderReview) return reportCarries ? null : TripApproval;
        return phase == TripPhases.Stale ? TripStale : null;
    }

    /// <summary>«المسؤول عن الخطوة التالية» of an order (null when closed or cancelled).</summary>
    public static NextActor? ForOrder(OrderStatus status, decimal toDispatch, IReadOnlyList<string> missingDocNames, IReadOnlyList<(string No, TripStatus Status, string? Driver)> trips, bool late)
    {
        if (!OrderRules.IsOpen(status)) return null;
        var active = trips.Where(t => t.Status != TripStatus.Cancelled).ToList();
        if (toDispatch > 0 && missingDocNames.Count > 0) return new(OrderOwner, $"إرفاق {string.Join("، ", missingDocNames.Select(n => $"«{n}»"))} ثم يُسند الطلب");
        var running = active.FirstOrDefault(t => t.Status is TripStatus.WaitingLoad || TripPhases.IsRunningStatus(t.Status));
        var review = active.FirstOrDefault(t => t.Status is TripStatus.AwaitingApproval or TripStatus.UnderReview);
        if (toDispatch > 0 && running == default && review == default)
            return new(Dispatcher, $"إسناد {toDispatch.ToString("#,0", CultureInfo.InvariantCulture)} لتر" + (late ? " (الطلب متأخر)" : ""));
        if (running != default) return new(DriverRole, $"تنفيذ الرحلة {running.No} («{TripWorkflow.Label(running.Status)}»)", running.Driver);
        if (review != default) return new(Approver, review.Status == TripStatus.UnderReview ? $"قرار المراجعة واعتماد الرحلة {review.No}" : $"اعتماد الرحلة {review.No}");
        if (toDispatch > 0) return new(Dispatcher, $"إسناد {toDispatch.ToString("#,0", CultureInfo.InvariantCulture)} لتر");
        if (status == OrderStatus.Delivered || active.Count > 0) return new(OrderOwner, "إغلاق الطلب بعد مراجعة الكميات");
        return new(Dispatcher, "إسناد الطلب");
    }

    /// <summary>«المسؤول عن الخطوة التالية» of a trip (null when approved or cancelled).</summary>
    public static NextActor? ForTrip(TripStatus status, string? driver, FillReportStatus? report, bool handoverPending)
    {
        if (handoverPending) return new(DriverRole, "تأكيد استلام الرحلة المنقولة إليه");
        if (report == FillReportStatus.Returned) return new(DriverRole, "تصحيح تقرير التعبئة المعاد وإرساله", driver);
        return status switch
        {
            TripStatus.WaitingLoad => new(DriverRole, "التحميل من موقع التعبئة", driver),
            TripStatus.Loaded or TripStatus.EnRoute => new(DriverRole, "الوصول إلى موقع العميل", driver),
            TripStatus.Arrived or TripStatus.Unloading => new(DriverRole, "التفريغ وسند الاستلام", driver),
            TripStatus.AwaitingApproval => new(Approver, "اعتماد الرحلة"),
            TripStatus.UnderReview => new(Approver, "قرار المراجعة ثم الاعتماد"),
            _ => null,
        };
    }

    public const string High = "high", Medium = "medium", Low = "low";

    /// <summary>Sort: overdue first, then high severity, then the earliest due date, then the oldest.</summary>
    public static int Rank(bool overdue, string severity) => (overdue ? 0 : 10) + (severity == High ? 0 : severity == Medium ? 1 : 2);
}
