using System.Globalization;

namespace FuelUp.Domain;

// «إصدارات العقد ومسار اعتماده وتوقيعه» + «أنماط التعاقد» (باقة رحلات أو لترات، حجز سعة أسبوعية) + «أعمار الديون» (docs/LOGISTICS.md).

/// <summary>
/// Life of one contract version: Draft → Submitted (for internal approval) → Approved (by a Sales: Edit user other than its author) →
/// Sent (to the customer, by hand or through the e-signature hook) → Signed (in force). Signing a new version supersedes the previous one;
/// until then the previous signed version stays in force. Returned sends a version back to Draft with a reason.
/// </summary>
public enum ContractVersionStatus { Draft, Submitted, Approved, Sent, Signed, Superseded }

/// <summary>Unit of a contract bundle («باقة»): a number of trips or of litres for a period, at a price.</summary>
public enum BundleUnit { Trips, Liters }

/// <summary>Share of the weekly capacity reservation given to one delivery site / project of the customer.</summary>
public class CapacityAllocation
{
    public Guid SiteId { get; set; }
    public string SiteName { get; set; } = "";
    public int TripsPerWeek { get; set; }
}

/// <summary>The terms of a contract as signed in one version (snapshot; the live <see cref="Contract"/> carries the terms of the version in force).</summary>
public class ContractTerms
{
    public string Title { get; set; } = "";
    public DateOnly From { get; set; }
    public DateOnly? To { get; set; }
    public int PaymentDays { get; set; }
    public string? SupportTerms { get; set; }
    public string? Notes { get; set; }
    public BundleUnit? BundleUnit { get; set; }
    public decimal? BundleQty { get; set; }
    public DateOnly? BundleFrom { get; set; }
    public DateOnly? BundleTo { get; set; }
    public decimal? BundlePrice { get; set; }
    public int? WeeklyTrips { get; set; }
    public List<CapacityAllocation> Allocations { get; set; } = [];
    /// <summary>«تعرفة الانتظار» (ops): free minutes at each gate, then a rate per hour for the customer and optionally the carrier's.</summary>
    public int? WaitFreeMinutes { get; set; }
    public decimal? WaitRatePerHour { get; set; }
    public decimal? WaitCarrierRatePerHour { get; set; }

    public static ContractTerms Of(Contract c) => new()
    {
        Title = c.Title, From = c.From, To = c.To, PaymentDays = c.PaymentDays, SupportTerms = c.SupportTerms, Notes = c.Notes,
        BundleUnit = c.BundleUnit, BundleQty = c.BundleQty, BundleFrom = c.BundleFrom, BundleTo = c.BundleTo, BundlePrice = c.BundlePrice,
        WeeklyTrips = c.WeeklyTrips, Allocations = c.Allocations.Select(x => new CapacityAllocation { SiteId = x.SiteId, SiteName = x.SiteName, TripsPerWeek = x.TripsPerWeek }).ToList(),
        WaitFreeMinutes = c.WaitFreeMinutes, WaitRatePerHour = c.WaitRatePerHour, WaitCarrierRatePerHour = c.WaitCarrierRatePerHour,
    };

    /// <summary>Puts these terms in force on the contract.</summary>
    public void ApplyTo(Contract c)
    {
        (c.Title, c.From, c.To, c.PaymentDays, c.SupportTerms, c.Notes) = (Title, From, To, PaymentDays, SupportTerms, Notes);
        (c.BundleUnit, c.BundleQty, c.BundleFrom, c.BundleTo, c.BundlePrice) = (BundleUnit, BundleQty, BundleFrom, BundleTo, BundlePrice);
        (c.WeeklyTrips, c.Allocations) = (WeeklyTrips, Allocations.Select(x => new CapacityAllocation { SiteId = x.SiteId, SiteName = x.SiteName, TripsPerWeek = x.TripsPerWeek }).ToList());
        (c.WaitFreeMinutes, c.WaitRatePerHour, c.WaitCarrierRatePerHour) = (WaitFreeMinutes, WaitRatePerHour, WaitCarrierRatePerHour);
    }

    /// <summary>The waiting tariff in words (version diff and audit).</summary>
    public static string WaitText(int? free, decimal? rate, decimal? carrier) => rate is { } r
        ? $"{free ?? 0} دقيقة مجانية ثم {r.ToString("0.##", CultureInfo.InvariantCulture)} ر.س/ساعة" + (carrier is { } b ? $" (للناقل {b.ToString("0.##", CultureInfo.InvariantCulture)})" : "") : "بدون تعرفة انتظار";
}

/// <summary>A tariff line of the contract as it stood when the version was submitted (for the record; live prices stay in <see cref="Tariff"/>).</summary>
public class TariffSnapshot
{
    public Guid TariffId { get; set; }
    public string Side { get; set; } = "";
    public string Lane { get; set; } = "";
    public string Basis { get; set; } = "";
    public decimal Rate { get; set; }
    public decimal? MinCharge { get; set; }
    public DateOnly From { get; set; }
    public DateOnly? To { get; set; }
}

/// <summary>«إصدار العقد»: numbered snapshot of terms and tariffs with its approval and signing record. Attachments: owner type "contractversion".</summary>
public class ContractVersion : Entity
{
    public Guid ContractId { get; set; }
    public int No { get; set; }
    public ContractVersionStatus Status { get; set; } = ContractVersionStatus.Draft;
    public ContractTerms Terms { get; set; } = new();
    public List<TariffSnapshot> Tariffs { get; set; } = [];
    /// <summary>What changed against the version in force, in words (set when the version is created and on every edit).</summary>
    public string? ChangeNote { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    /// <summary>Last user who edited the terms: the approver must be someone else than the creator and the last editor.</summary>
    public Guid LastEditedBy { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }
    public Guid? SubmittedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
    public DateTimeOffset? SentAt { get; set; }
    public Guid? SentBy { get; set; }
    /// <summary>To whom it was sent (name / e-mail of the customer's signatory) and how ("manual" or an e-signature provider name).</summary>
    public string? SentTo { get; set; }
    public string? SentVia { get; set; }
    /// <summary>Envelope / request id of the e-signature provider when one is connected (external integration hook).</summary>
    public string? ExternalRef { get; set; }
    public DateOnly? SignedOn { get; set; }
    public string? SignedByName { get; set; }
    public string? SignedByTitle { get; set; }
    public Guid? SignedAttachmentId { get; set; }
    public Guid? SignedRecordedBy { get; set; }
    public DateTimeOffset? SignedRecordedAt { get; set; }
    /// <summary>Registered as already signed when the contract was created (no approval flow in the system), by a user with Approve: Edit.</summary>
    public bool Direct { get; set; }
    public DateTimeOffset? SupersededAt { get; set; }
}

/// <summary>History line of a contract («سجل العقد»). Append-only.</summary>
public class ContractEvent : Entity
{
    public Guid ContractId { get; set; }
    public int? VersionNo { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public string Action { get; set; } = "";
    public string? Note { get; set; }
    public Guid UserId { get; set; }
}

/// <summary>Contract version rules (pure, unit-tested).</summary>
public static class ContractRules
{
    public static string Label(ContractVersionStatus s) => s switch
    {
        ContractVersionStatus.Draft => "مسودة", ContractVersionStatus.Submitted => "بانتظار الاعتماد الداخلي", ContractVersionStatus.Approved => "معتمد داخليًا",
        ContractVersionStatus.Sent => "مرسل للعميل للتوقيع", ContractVersionStatus.Signed => "موقّع — ساري", ContractVersionStatus.Superseded => "حل محله إصدار أحدث", _ => s.ToString(),
    };

    /// <summary>Open = still in the flow (not signed, not superseded). A contract has at most one open version.</summary>
    public static bool IsOpen(ContractVersionStatus s) => s is ContractVersionStatus.Draft or ContractVersionStatus.Submitted or ContractVersionStatus.Approved or ContractVersionStatus.Sent;

    /// <summary>The step allowed from a status, or the refusal in Arabic.</summary>
    public static string? CanMove(ContractVersionStatus from, string action) => (action, from) switch
    {
        ("edit", ContractVersionStatus.Draft) => null,
        ("edit", _) => "الإصدار خرج من المسودة؛ أعده للتعديل أولًا.",
        ("submit", ContractVersionStatus.Draft) => null,
        ("submit", _) => "يُرسل للاعتماد إصدار في حالة المسودة فقط.",
        ("approve", ContractVersionStatus.Submitted) => null,
        ("approve", _) => "يُعتمد الإصدار بعد إرساله للاعتماد.",
        ("send", ContractVersionStatus.Approved) => null,
        ("send", _) => "يُرسل للعميل إصدار معتمد داخليًا.",
        ("sign", ContractVersionStatus.Sent) => null,
        ("sign", _) => "يُسجَّل التوقيع لإصدار أُرسل للعميل.",
        ("return", ContractVersionStatus.Submitted or ContractVersionStatus.Approved or ContractVersionStatus.Sent) => null,
        ("return", _) => "لا يوجد إصدار في مسار الاعتماد لإعادته.",
        _ => "إجراء غير معروف.",
    };

    /// <summary>The approver is another person than whoever created or last edited the version («اعتماد شخص مختلف عن المُعِدّ»).</summary>
    public static bool SameAuthor(ContractVersion v, Guid approver) => v.CreatedBy == approver || v.LastEditedBy == approver;

    /// <summary>The terms that differ between two versions, in words («ما الذي تغيّر»).</summary>
    public static List<string> Diff(ContractTerms? before, ContractTerms after)
    {
        if (before is null) return ["الإصدار الأول"];
        var d = new List<string>();
        static string Day(DateOnly? x) => x?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "مفتوح";
        static string N(decimal? x) => x?.ToString("#,0.##", CultureInfo.InvariantCulture) ?? "—";
        if (before.Title != after.Title) d.Add($"العنوان: {before.Title} ← {after.Title}");
        if (before.From != after.From || before.To != after.To) d.Add($"السريان: {Day(before.From)} – {Day(before.To)} ← {Day(after.From)} – {Day(after.To)}");
        if (before.PaymentDays != after.PaymentDays) d.Add($"مهلة السداد: {before.PaymentDays} ← {after.PaymentDays} يوم");
        if ((before.SupportTerms ?? "") != (after.SupportTerms ?? "")) d.Add("شروط الدعم");
        if ((before.Notes ?? "") != (after.Notes ?? "")) d.Add("الملاحظات");
        if (before.BundleUnit != after.BundleUnit || before.BundleQty != after.BundleQty || before.BundlePrice != after.BundlePrice || before.BundleFrom != after.BundleFrom || before.BundleTo != after.BundleTo)
            d.Add($"الباقة: {BundleText(before)} ← {BundleText(after)}");
        if (before.WeeklyTrips != after.WeeklyTrips || !before.Allocations.Select(a => (a.SiteId, a.TripsPerWeek)).SequenceEqual(after.Allocations.Select(a => (a.SiteId, a.TripsPerWeek))))
            d.Add($"السعة الأسبوعية: {before.WeeklyTrips?.ToString(CultureInfo.InvariantCulture) ?? "—"} ← {after.WeeklyTrips?.ToString(CultureInfo.InvariantCulture) ?? "—"} رحلة");
        if (before.WaitFreeMinutes != after.WaitFreeMinutes || before.WaitRatePerHour != after.WaitRatePerHour || before.WaitCarrierRatePerHour != after.WaitCarrierRatePerHour)
            d.Add($"تعرفة الانتظار: {ContractTerms.WaitText(before.WaitFreeMinutes, before.WaitRatePerHour, before.WaitCarrierRatePerHour)} ← {ContractTerms.WaitText(after.WaitFreeMinutes, after.WaitRatePerHour, after.WaitCarrierRatePerHour)}");
        return d;
        static string BundleText(ContractTerms t) => t.BundleUnit is null ? "بلا باقة" : $"{N(t.BundleQty)} {(t.BundleUnit == Domain.BundleUnit.Trips ? "رحلة" : "لتر")} بـ{N(t.BundlePrice)}";
    }

    /// <summary>Checks the contracting modes of a set of terms; returns the refusal in Arabic or null.</summary>
    public static string? Validate(ContractTerms t)
    {
        if (t.To is { } to && to < t.From) return "تاريخ نهاية العقد قبل بدايته.";
        if (t.BundleUnit is not null)
        {
            if (t.BundleQty is not > 0) return "حدّد كمية الباقة (عدد الرحلات أو اللترات).";
            if (t.BundleFrom is null || t.BundleTo is null) return "حدّد فترة الباقة (من / إلى).";
            if (t.BundleTo < t.BundleFrom) return "نهاية فترة الباقة قبل بدايتها.";
            if (t.BundlePrice is < 0) return "سعر الباقة غير صحيح.";
        }
        if (t.WeeklyTrips is { } w)
        {
            if (w <= 0) return "السعة الأسبوعية يجب أن تكون رحلة واحدة على الأقل.";
            if (t.Allocations.Any(a => a.TripsPerWeek <= 0)) return "حصة كل موقع رحلة واحدة على الأقل.";
            if (t.Allocations.Select(a => a.SiteId).Distinct().Count() != t.Allocations.Count) return "الموقع مكرر في توزيع السعة.";
            if (t.Allocations.Sum(a => a.TripsPerWeek) > w) return $"مجموع حصص المواقع ({t.Allocations.Sum(a => a.TripsPerWeek)}) أكبر من السعة الأسبوعية ({w}).";
        }
        else if (t.Allocations.Count > 0) return "حدّد السعة الأسبوعية قبل توزيعها على المواقع.";
        return null;
    }
}

/// <summary>Reserved / executed / remaining of a bundle or a weekly reservation (pure, unit-tested).</summary>
public static class ContractUsage
{
    /// <summary>Saudi work week: Sunday to Saturday.</summary>
    public static DateOnly WeekStart(DateOnly d) => d.AddDays(-(int)d.DayOfWeek);

    public record Balance(decimal Reserved, decimal Executed, decimal Committed, decimal Remaining, decimal? Percent, bool Over);

    /// <summary>Executed = delivered; Committed = planned and not delivered yet; Remaining = reserved − both (never below zero, Over when exceeded).</summary>
    public static Balance Of(decimal reserved, decimal executed, decimal committed = 0)
    {
        var used = executed + committed;
        return new Balance(reserved, executed, committed, Math.Max(0, reserved - used), reserved > 0 ? Math.Round(executed / reserved * 100, 1) : null, used > reserved);
    }

    /// <summary>The warning shown when new work would exceed the bundle (null when it fits).</summary>
    public static string? Exceeds(BundleUnit unit, decimal reserved, decimal executed, decimal committed, decimal incoming)
    {
        var after = executed + committed + incoming;
        if (after <= reserved) return null;
        var u = unit == BundleUnit.Trips ? "رحلة" : "لتر";
        var left = Math.Max(0, reserved - executed - committed);
        return $"يتجاوز الباقة: المتبقي {left.ToString("#,0.##", CultureInfo.InvariantCulture)} {u} والمطلوب {incoming.ToString("#,0.##", CultureInfo.InvariantCulture)} {u} (الزيادة {(after - reserved).ToString("#,0.##", CultureInfo.InvariantCulture)} {u} تُسعَّر خارج الباقة).";
    }

    public static string UnitLabel(BundleUnit u) => u == BundleUnit.Trips ? "رحلة" : "لتر";
}

/// <summary>«أعمار الديون»: the bucket of an amount by days past its due date (pure, unit-tested).</summary>
public static class Aging
{
    public static readonly string[] Buckets = ["current", "d1_30", "d31_60", "d61_90", "d90"];
    public static readonly string[] Labels = ["غير مستحق بعد", "1–30 يومًا", "31–60 يومًا", "61–90 يومًا", "أكثر من 90 يومًا"];

    public static int DaysPast(DateOnly due, DateOnly asOf) => asOf.DayNumber - due.DayNumber;

    /// <summary>0 = current (due today or later), 1 = 1–30 days past due, 2 = 31–60, 3 = 61–90, 4 = more than 90.</summary>
    public static int Bucket(DateOnly due, DateOnly asOf)
    {
        var d = DaysPast(due, asOf);
        return d <= 0 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4;
    }

    /// <summary>Due date of an invoice issued on a day under payment terms of n days (0 = due on issue).</summary>
    public static DateOnly Due(DateOnly issued, int paymentDays) => issued.AddDays(Math.Max(0, paymentDays));
}
