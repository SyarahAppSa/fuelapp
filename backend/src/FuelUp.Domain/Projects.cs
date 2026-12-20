using System.Globalization;

namespace FuelUp.Domain;

// «المشاريع والمقاولات» (docs/REQUIREMENTS-LOGISTICS.md, message 2 and §٦ of message 3): contract line items («بنود عقد المشروع»),
// change orders («أوامر التغيير») and transport progress certificates («مستخلص إنجاز النقل») reviewed line by line by the owner / consultant.

/// <summary>
/// How a contract item is priced: per trip, per delivered liter (both measured by the approved trips), a lump sum («مقطوع») claimed by a cumulative
/// percent complete, or a measured quantity × unit price («كمية × سعر الوحدة», e.g. m³, hours) claimed by a cumulative quantity.
/// </summary>
public enum ItemUnit { Trip, Liter, Lump, Measured }
public enum ChangeOrderKind { Site, Quantity, Scope }
public enum ChangeOrderStatus { Draft, Submitted, Approved, Rejected }
/// <summary>Draft: being prepared. Submitted: at least one line under review and nothing approved yet. Returned: lines sent back, none under review or approved.
/// PartiallyApproved: some lines approved, others under review / returned / not yet sent. Approved: every line approved.</summary>
public enum CertificateStatus { Draft, Submitted, Returned, PartiallyApproved, Approved }
public enum CertLineStatus { Draft, Submitted, Approved, Returned }
/// <summary>Trip: an approved trip. ChangeOrder: an approved change order. Progress: a lump-sum / measured item's claim of cumulative progress.</summary>
public enum CertLineKind { Trip, ChangeOrder, Progress }
/// <summary>«سجل التوقف»: what stopped (a team or a piece of equipment) and why.</summary>
public enum DowntimeSubject { Team, Equipment }
public enum DowntimeReason { Weather, Breakdown, SiteNotReady, Permits, SupplyShortage, ClientInstruction, Accident, Other }

/// <summary>«بند عقد المشروع»: a priced line of the contract's bill of quantities.</summary>
public class ContractItem : Entity
{
    public Guid ContractId { get; set; }
    public string Code { get; set; } = "";
    public string Description { get; set; } = "";
    public ItemUnit Unit { get; set; } = ItemUnit.Trip;
    public decimal UnitPrice { get; set; }
    /// <summary>Contracted quantity (trips, liters, or 1 for a lump sum).</summary>
    public decimal Qty { get; set; }
    /// <summary>Measured items: the unit of measure as the contract writes it («م³», «ساعة», «طن»).</summary>
    public string? UnitName { get; set; }
    /// <summary>Optional delivery site (a customer row) and product the item covers: trips to that site / of that product are executed work of this item.</summary>
    public Guid? SiteId { get; set; }
    public string? Product { get; set; }
    public int SortOrder { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>
/// «أمر تغيير»: a change after assignment (unloading site, quantity or scope) with the original and the new value and its effect on price and schedule.
/// Draft → Submitted → Approved / Rejected. An approved site change of a trip not yet delivered moves the trip; otherwise it is recorded only.
/// An approved change order becomes its own line in a progress certificate (once).
/// </summary>
public class ChangeOrder : Entity
{
    public string No { get; set; } = "";
    public Guid? ContractId { get; set; }
    public Guid? ContractItemId { get; set; }
    public Guid? OrderId { get; set; }
    public Guid? TripId { get; set; }
    public ChangeOrderKind Kind { get; set; }
    public string Title { get; set; } = "";
    /// <summary>Text of the original and the new value as they read («موقع أ» → «موقع ب»، «5,000 لتر» → «6,000 لتر»).</summary>
    public string OriginalValue { get; set; } = "";
    public string NewValue { get; set; } = "";
    public Guid? OldSiteId { get; set; }
    public Guid? NewSiteId { get; set; }
    public decimal? OldQty { get; set; }
    public decimal? NewQty { get; set; }
    /// <summary>Money effect, + or −.</summary>
    public decimal PriceImpact { get; set; }
    public int? ScheduleDays { get; set; }
    public DateOnly? NewDate { get; set; }
    public string Reason { get; set; } = "";
    public ChangeOrderStatus Status { get; set; } = ChangeOrderStatus.Draft;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }
    public Guid? SubmittedBy { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public Guid? DecidedBy { get; set; }
    public string? DecisionNote { get; set; }
    /// <summary>What the approval did: "applied" (the trip / order was changed) or "recorded" (the trip was already delivered: record only).</summary>
    public string? Effect { get; set; }
    public string? EffectNote { get; set; }
    /// <summary>"Consultant" when a consultant account decided it.</summary>
    public string? DecidedRole { get; set; }
}

/// <summary>
/// «سجل التوقف»: a stop of a project's team or equipment — start, end, the reason (from a list + free text), the estimated cost, optionally the trip it
/// held up, and an attachment (owner type "downtime"). Hours = end − start (an open stop counts to now in reports).
/// </summary>
public class DowntimeEntry : Entity
{
    public string No { get; set; } = "";
    public Guid ContractId { get; set; }
    public DateTimeOffset Start { get; set; }
    public DateTimeOffset? End { get; set; }
    public DowntimeSubject Subject { get; set; }
    /// <summary>The team or the equipment, as named on site («فريق التفريغ ب», «حفار 12»), and the truck when it is one of ours.</summary>
    public string SubjectName { get; set; } = "";
    public Guid? VehicleId { get; set; }
    public DowntimeReason Reason { get; set; }
    public string? ReasonText { get; set; }
    public decimal EstimatedCost { get; set; }
    public Guid? TripId { get; set; }
    public string? TripNo { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>«مستخلص إنجاز النقل»: executed work of a contract over a period, sent to the owner / consultant and decided line by line.</summary>
public class ProgressCertificate : Entity
{
    public string No { get; set; } = "";
    public Guid ContractId { get; set; }
    public DateOnly PeriodFrom { get; set; }
    public DateOnly PeriodTo { get; set; }
    public CertificateStatus Status { get; set; } = CertificateStatus.Draft;
    /// <summary>The reviewing party (owner or consultant), as named by the contractor when sending.</summary>
    public string? ReviewerName { get; set; }
    public string? ReviewerOrg { get; set; }
    public string? Notes { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }
    public Guid? SubmittedBy { get; set; }
    public List<CertificateLine> Lines { get; set; } = new();
}

/// <summary>One executed work in a certificate: a trip, or an approved change order. A trip / change order is in one line ever (unique indexes).</summary>
public class CertificateLine : Entity
{
    public Guid CertificateId { get; set; }
    public int LineNo { get; set; }
    public Guid ContractItemId { get; set; }
    public CertLineKind Kind { get; set; }
    public Guid? TripId { get; set; }
    public Guid? ChangeOrderId { get; set; }
    /// <summary>Trip no. or change-order no.</summary>
    public string Ref { get; set; } = "";
    public string Description { get; set; } = "";
    public DateOnly? WorkDate { get; set; }
    public decimal Qty { get; set; }
    public decimal UnitPrice { get; set; }
    public decimal Amount { get; set; }
    public CertLineStatus Status { get; set; } = CertLineStatus.Draft;
    public decimal? ApprovedQty { get; set; }
    public decimal? ApprovedAmount { get; set; }
    public string? ReturnReason { get; set; }
    /// <summary>The contractor's correction when resubmitting a returned line, and the change order that explains it (if any).</summary>
    public string? Correction { get; set; }
    public Guid? LinkedChangeOrderId { get; set; }
    public int Round { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public Guid? DecidedBy { get; set; }
    /// <summary>Progress lines: the cumulative progress approved before this claim and the cumulative progress claimed (percent for a lump sum,
    /// quantity for a measured item). Qty = the difference; Amount = Qty × UnitPrice (a lump sum's unit price is its value / 100).</summary>
    public decimal? PrevProgress { get; set; }
    public decimal? CumProgress { get; set; }
    /// <summary>"Consultant" when a consultant account («استشاري») decided the line itself; null when staff decided on the reviewer's behalf.</summary>
    public string? DecidedRole { get; set; }
}

/// <summary>Approval trail of a certificate: every send, approval, return and resubmission, per line.</summary>
public class CertificateEvent : Entity
{
    public Guid CertificateId { get; set; }
    public Guid? LineId { get; set; }
    public string Action { get; set; } = "";
    public string? Note { get; set; }
    public decimal? Qty { get; set; }
    public decimal? Amount { get; set; }
    /// <summary>The user who acted, and the reviewing party he acted for (reviewer decisions).</summary>
    public Guid ByUserId { get; set; }
    public string ByName { get; set; } = "";
    public string? OnBehalfOf { get; set; }
    /// <summary>"Consultant" when the consultant's own account acted (its real identity); null for staff.</summary>
    public string? ByRole { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>Pure rules of certificates and change orders (unit-tested).</summary>
public static class ProjectRules
{
    public static decimal Round(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

    public static string UnitLabel(ItemUnit u) => u switch { ItemUnit.Trip => "رحلة", ItemUnit.Liter => "لتر", ItemUnit.Lump => "مقطوع", _ => "كمية" };
    public static string UnitLabel(ContractItem i) => i.Unit == ItemUnit.Measured && !string.IsNullOrWhiteSpace(i.UnitName) ? i.UnitName.Trim() : UnitLabel(i.Unit);
    /// <summary>Lump-sum and measured items are claimed by progress, not by trips.</summary>
    public static bool IsProgress(ItemUnit u) => u is ItemUnit.Lump or ItemUnit.Measured;
    public static string Label(DowntimeReason r) => r switch
    {
        DowntimeReason.Weather => "الطقس", DowntimeReason.Breakdown => "عطل معدة", DowntimeReason.SiteNotReady => "الموقع غير جاهز", DowntimeReason.Permits => "تصاريح",
        DowntimeReason.SupplyShortage => "نقص التوريد", DowntimeReason.ClientInstruction => "تعليمات المالك", DowntimeReason.Accident => "حادث", _ => "أخرى",
    };
    public static string Label(DowntimeSubject s) => s == DowntimeSubject.Team ? "فريق" : "معدة";

    /// <summary>Hours of a stop: end − start, or up to <paramref name="now"/> while still open; never negative.</summary>
    public static decimal Hours(DateTimeOffset start, DateTimeOffset? end, DateTimeOffset now) =>
        Math.Max(0, Math.Round((decimal)((end ?? now) - start).TotalHours, 2, MidpointRounding.AwayFromZero));

    /// <summary>
    /// A progress claim of a lump-sum or measured item: the cumulative progress claimed, after the approved <paramref name="previous"/>, capped at
    /// 100% (lump) or the contracted quantity (measured). Returns the quantity of the line (the difference) and its unit price
    /// (a lump sum: its value / 100 per percent point; measured: the unit price).
    /// </summary>
    public static (decimal Qty, decimal UnitPrice) Progress(ContractItem item, decimal previous, decimal cumulative)
    {
        if (!IsProgress(item.Unit)) throw new DomainException($"البند {item.Code} يُقاس بالرحلات؛ لا يُطالب بنسبة إنجاز.");
        var lump = item.Unit == ItemUnit.Lump;
        var cap = lump ? 100m : item.Qty;
        var what = lump ? "نسبة الإنجاز التراكمية" : "الكمية التراكمية";
        string N(decimal v) => v.ToString("#,0.###", CultureInfo.InvariantCulture) + (lump ? "%" : "");
        if (cumulative > cap) throw new DomainException($"{what} ({N(cumulative)}) أكبر من {(lump ? "100%" : $"الكمية المتعاقدة ({N(cap)})")} للبند {item.Code}.");
        if (cumulative <= previous) throw new DomainException($"{what} ({N(cumulative)}) يجب أن تزيد على المعتمد سابقًا ({N(previous)}) للبند {item.Code}.");
        return (cumulative - previous, lump ? Math.Round(item.UnitPrice / 100m, 4, MidpointRounding.AwayFromZero) : item.UnitPrice);
    }
    public static string KindLabel(ChangeOrderKind k) => k switch { ChangeOrderKind.Site => "موقع التفريغ", ChangeOrderKind.Quantity => "الكمية", _ => "نطاق العمل" };
    public static string Label(ChangeOrderStatus s) => s switch
    {
        ChangeOrderStatus.Draft => "مسودة", ChangeOrderStatus.Submitted => "بانتظار الاعتماد", ChangeOrderStatus.Approved => "معتمد", _ => "مرفوض",
    };
    public static string Label(CertificateStatus s) => s switch
    {
        CertificateStatus.Draft => "مسودة", CertificateStatus.Submitted => "قيد المراجعة", CertificateStatus.Returned => "مُعاد للاستكمال",
        CertificateStatus.PartiallyApproved => "معتمد جزئيًا", _ => "معتمد",
    };
    public static string Label(CertLineStatus s) => s switch
    {
        CertLineStatus.Draft => "لم يُرسل", CertLineStatus.Submitted => "قيد المراجعة", CertLineStatus.Approved => "معتمد", _ => "مُعاد للاستكمال",
    };

    /// <summary>Executed quantity of a trip for an item: one trip, or the delivered liters (customer's receipt). Lump-sum items are not measured by trips.</summary>
    public static decimal? TripQty(ItemUnit unit, decimal? received) => unit switch
    {
        ItemUnit.Trip => 1,
        ItemUnit.Liter => received is > 0 ? received : null,
        _ => null,
    };

    /// <summary>
    /// Which item of the contract a trip executes: the order's item when set; otherwise the active item whose site and product match the trip
    /// (an item without a site / product matches any), the most specific one; null when none or when two equally specific items match.
    /// </summary>
    public static ContractItem? ItemFor(IReadOnlyList<ContractItem> items, Guid? orderItemId, Guid tripSiteId, string? product)
    {
        if (orderItemId is { } oi) return items.FirstOrDefault(i => i.Id == oi && i.IsActive);
        var hits = items.Where(i => i.IsActive && !IsProgress(i.Unit)
                                    && (i.SiteId is null || i.SiteId == tripSiteId)
                                    && (string.IsNullOrWhiteSpace(i.Product) || string.Equals(i.Product.Trim(), product?.Trim(), StringComparison.OrdinalIgnoreCase)))
                        .Select(i => (i, s: (i.SiteId is null ? 0 : 2) + (string.IsNullOrWhiteSpace(i.Product) ? 0 : 1))).OrderByDescending(x => x.s).ToList();
        if (hits.Count == 0) return null;
        if (hits.Count > 1 && hits[0].s == hits[1].s) return null;
        return hits[0].i;
    }

    public static decimal Amount(decimal qty, decimal unitPrice) => Round(qty * unitPrice);

    /// <summary>A trip / change order can be put in a certificate only when no line of any certificate holds it.</summary>
    public static void EnsureNotCertified(string what, string? certificateNo)
    {
        if (certificateNo is not null) throw new DomainException($"{what} مدرج في المستخلص {certificateNo}؛ لا يُدرج التنفيذ نفسه مرتين.");
    }

    /// <summary>The certificate's state from its lines.</summary>
    public static CertificateStatus State(IReadOnlyCollection<CertificateLine> lines, bool everSubmitted)
    {
        if (!everSubmitted || lines.Count == 0) return CertificateStatus.Draft;
        var approved = lines.Count(l => l.Status == CertLineStatus.Approved);
        if (approved == lines.Count) return CertificateStatus.Approved;
        if (approved > 0) return CertificateStatus.PartiallyApproved;
        if (lines.Any(l => l.Status == CertLineStatus.Submitted)) return CertificateStatus.Submitted;
        if (lines.Any(l => l.Status == CertLineStatus.Returned)) return CertificateStatus.Returned;
        return CertificateStatus.Submitted;
    }

    public record Totals(decimal Claimed, decimal Approved, decimal UnderReview, decimal Returned, decimal NotSent, decimal BaseWork, decimal ChangeOrders, decimal ApprovedChangeOrders)
    {
        /// <summary>Not approved yet: under review + returned + not sent.</summary>
        public decimal Pending => UnderReview + Returned + NotSent;
        /// <summary>Claimed executed work before change orders, and the total after them.</summary>
        public decimal BeforeChanges => BaseWork;
        public decimal AfterChanges => BaseWork + ChangeOrders;
    }

    public static Totals Sum(IEnumerable<CertificateLine> lines)
    {
        var ls = lines.ToList();
        decimal S(Func<CertificateLine, bool> f) => ls.Where(f).Sum(l => l.Amount);
        return new Totals(
            Claimed: ls.Sum(l => l.Amount),
            Approved: ls.Where(l => l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedAmount ?? 0),
            UnderReview: S(l => l.Status == CertLineStatus.Submitted),
            Returned: S(l => l.Status == CertLineStatus.Returned),
            NotSent: S(l => l.Status == CertLineStatus.Draft),
            BaseWork: S(l => l.Kind != CertLineKind.ChangeOrder),
            ChangeOrders: S(l => l.Kind == CertLineKind.ChangeOrder),
            ApprovedChangeOrders: ls.Where(l => l.Kind == CertLineKind.ChangeOrder && l.Status == CertLineStatus.Approved).Sum(l => l.ApprovedAmount ?? 0));
    }

    /// <summary>Remaining contract quantity of an item: contracted − approved to date (never below zero; the overrun is reported separately).</summary>
    public static (decimal Remaining, decimal Overrun) Remaining(decimal contractQty, decimal approvedQty) =>
        (Math.Max(0, contractQty - approvedQty), Math.Max(0, approvedQty - contractQty));

    /// <summary>The reviewer's decision on one line: approve (all or part of the quantity) or return it with a reason. Only lines under review are decided.</summary>
    public static void Decide(CertificateLine l, bool approve, decimal? approvedQty, string? reason)
    {
        if (l.Status != CertLineStatus.Submitted) throw new DomainException($"البند {l.Ref} {Label(l.Status)}؛ يُقرَّر فقط البند قيد المراجعة.");
        if (approve)
        {
            var q = approvedQty ?? l.Qty;
            if (q <= 0) throw new DomainException($"الكمية المعتمدة للبند {l.Ref} يجب أن تكون أكبر من صفر؛ أعد البند بدلًا من ذلك.");
            if (q > l.Qty) throw new DomainException($"الكمية المعتمدة ({q.ToString("#,0.##", CultureInfo.InvariantCulture)}) أكبر من المطالب بها ({l.Qty.ToString("#,0.##", CultureInfo.InvariantCulture)}) في البند {l.Ref}.");
            if (q < l.Qty && string.IsNullOrWhiteSpace(reason)) throw new DomainException($"اكتب سبب اعتماد كمية أقل للبند {l.Ref}.");
            (l.Status, l.ApprovedQty, l.ApprovedAmount, l.ReturnReason) = (CertLineStatus.Approved, q, q == l.Qty ? l.Amount : Amount(q, l.UnitPrice), q < l.Qty ? reason?.Trim() : null);
        }
        else
        {
            if (string.IsNullOrWhiteSpace(reason)) throw new DomainException($"اكتب سبب إعادة البند {l.Ref} للاستكمال.");
            (l.Status, l.ApprovedQty, l.ApprovedAmount, l.ReturnReason) = (CertLineStatus.Returned, null, null, reason.Trim());
        }
    }

    /// <summary>The contractor sends a returned line again: a correction is required.</summary>
    public static void Resubmit(CertificateLine l, string? correction, Guid? linkedChangeOrderId)
    {
        if (l.Status != CertLineStatus.Returned) throw new DomainException($"البند {l.Ref} ليس مُعادًا للاستكمال.");
        if (string.IsNullOrWhiteSpace(correction) && linkedChangeOrderId is null) throw new DomainException($"اكتب ما استُكمل في البند {l.Ref} أو اربطه بأمر التغيير قبل إعادة إرساله.");
        (l.Status, l.Correction, l.LinkedChangeOrderId, l.Round) = (CertLineStatus.Submitted, correction?.Trim(), linkedChangeOrderId ?? l.LinkedChangeOrderId, l.Round + 1);
    }

    /// <summary>What approving a change order does to the trip: a site / quantity change moves a trip that is not delivered yet; a delivered (or cancelled) trip is recorded only.</summary>
    public static bool AppliesToTrip(ChangeOrderKind kind, TripStatus status) => kind switch
    {
        ChangeOrderKind.Site => status is TripStatus.WaitingLoad or TripStatus.Loaded or TripStatus.EnRoute,
        ChangeOrderKind.Quantity => status is TripStatus.WaitingLoad,
        _ => false,
    };

    public static void EnsureTransition(ChangeOrderStatus from, ChangeOrderStatus to)
    {
        var ok = (from, to) switch
        {
            (ChangeOrderStatus.Draft, ChangeOrderStatus.Submitted) => true,
            (ChangeOrderStatus.Submitted, ChangeOrderStatus.Approved or ChangeOrderStatus.Rejected) => true,
            (ChangeOrderStatus.Rejected, ChangeOrderStatus.Draft) => true,
            _ => false,
        };
        if (!ok) throw new DomainException($"لا يمكن نقل أمر التغيير من «{Label(from)}» إلى «{Label(to)}».");
    }
}
