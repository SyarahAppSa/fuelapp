using System.Text.RegularExpressions;

namespace FuelUp.Domain;

// «واجهة الاستخدام الموحدة» (docs/UX.md): the per-user state of the shell — starred screens and read marks of the notification centre.
// Both tables carry company_id, so DbHardening puts them under FORCE row-level security like every other company table.

/// <summary>A screen the user starred («المفضلة»). <see cref="ScreenId"/> is the id of the screen in the web registry (web/src/screens.ts).</summary>
public class UserFavorite : Entity
{
    public Guid UserId { get; set; }
    public string ScreenId { get; set; } = "";
    public int Seq { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>A notice of the notification centre the user marked as read. The key names the notice and its state (e.g. «je-approve:{id}»).</summary>
public class NoticeRead : Entity
{
    public Guid UserId { get; set; }
    public string Key { get; set; } = "";
    public DateTimeOffset ReadAt { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>One kind of notice: who may see it (sections and the modules that must be on) — the same rules as the endpoint that does the step.</summary>
public record NoticeKind(string Key, string Label, string Module, string[] Modules, Func<Func<Section, PermissionLevel, bool>, bool> Allowed);

public static partial class ShellRules
{
    public const int MaxFavorites = 60;
    public const int MaxPerKind = 15;

    [GeneratedRegex("^[a-z0-9][a-z0-9._-]{1,79}$")]
    private static partial Regex ScreenIdRx();

    /// <summary>A screen id is a short lowercase key (letters, digits, «.», «_», «-»), never a URL or free text.</summary>
    public static bool ValidScreenId(string? id) => id is not null && ScreenIdRx().IsMatch(id);

    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9:._-]{1,159}$")]
    private static partial Regex NoticeKeyRx();
    public static bool ValidNoticeKey(string? key) => key is not null && NoticeKeyRx().IsMatch(key);

    private static Func<Func<Section, PermissionLevel, bool>, bool> Edit(Section s) => can => can(s, PermissionLevel.Edit);
    private static Func<Func<Section, PermissionLevel, bool>, bool> View(Section s) => can => can(s, PermissionLevel.View);

    /// <summary>
    /// Every kind of notice the centre computes from live records. A kind is shown only when one of its modules is on for the company
    /// and the caller holds the section the step needs (e.g. approving a purchase order = «اعتماد المشتريات: تعديل»).
    /// </summary>
    public static readonly NoticeKind[] Kinds =
    [
        new("je-review", "قيود بانتظار المراجعة", "accounting", [Modules.Accounting], Edit(Section.AcctReview)),
        new("je-approve", "قيود بانتظار الاعتماد", "accounting", [Modules.Accounting], Edit(Section.AcctApprove)),
        new("je-post", "قيود معتمدة بانتظار الترحيل", "accounting", [Modules.Accounting], Edit(Section.AcctPost)),
        new("voucher-approve", "سندات صرف بانتظار الاعتماد", "accounting", [Modules.Accounting], Edit(Section.AcctApprove)),
        new("voucher-pay", "سندات معتمدة بانتظار السداد", "accounting", [Modules.Accounting], Edit(Section.AcctPay)),
        new("note-issue", "إشعارات دائنة/مدينة بانتظار الإصدار", "accounting", [Modules.Accounting], Edit(Section.AcctApprove)),
        new("gl-pending", "أحداث بانتظار الترحيل للدفاتر", "accounting", [Modules.Accounting], can => can(Section.Accounting, PermissionLevel.View) && can(Section.AcctPost, PermissionLevel.View)),
        new("payroll-review", "مسيرات رواتب بانتظار المراجعة", "payroll", [Modules.Hr], can => can(Section.Payroll, PermissionLevel.View) && can(Section.PayrollApprove, PermissionLevel.View)),
        new("payroll-approve", "مسيرات رواتب بانتظار الاعتماد", "payroll", [Modules.Hr], can => can(Section.Payroll, PermissionLevel.View) && can(Section.PayrollApprove, PermissionLevel.Edit)),
        new("payroll-pay", "مسيرات رواتب بانتظار الصرف", "payroll", [Modules.Hr], can => can(Section.Payroll, PermissionLevel.View) && can(Section.PayrollPay, PermissionLevel.Edit)),
        new("leave-approve", "طلبات إجازة بانتظار القرار", "hr", [Modules.Hr], Edit(Section.Hr)),
        new("pr-approve", "طلبات شراء بانتظار الاعتماد", "purchasing", [Modules.Purchasing], Edit(Section.PurchaseApprove)),
        new("po-approve", "أوامر شراء بانتظار الاعتماد", "purchasing", [Modules.Purchasing], Edit(Section.PurchaseApprove)),
        new("adj-approve", "تسويات مخزون بانتظار الاعتماد", "warehouses", [Modules.Warehouses], Edit(Section.StockApprove)),
        new("stocktake-approve", "جرد بانتظار الاعتماد", "warehouses", [Modules.Warehouses], Edit(Section.StockApprove)),
        new("reorder", "أصناف وصلت حد إعادة الطلب", "warehouses", [Modules.Warehouses], can => can(Section.Warehouses, PermissionLevel.View) || can(Section.Purchasing, PermissionLevel.View) || can(Section.StockApprove, PermissionLevel.View)),
        new("maint-due", "صيانة وقائية مستحقة", "maintenance", [Modules.Maintenance], View(Section.Maintenance)),
        new("einv-rejected", "فواتير إلكترونية مرفوضة", "einvoicing", [], View(Section.EInvoicing)),
        new("einv-overdue", "فواتير مبسطة لم تُبلَّغ خلال 24 ساعة", "einvoicing", [], View(Section.EInvoicing)),
        new("crm-ticket", "شكاوى عملاء متجاوزة لمدة الحل", "crm", [Modules.Crm], View(Section.Crm)),
        new("customs-pay", "طلبات صرف تخليص بانتظار الاعتماد", "customs", [Modules.Customs], can => can(Section.Customs, PermissionLevel.Edit) && can(Section.Approve, PermissionLevel.Edit)),
    ];

    public static NoticeKind? Kind(string key) => Kinds.FirstOrDefault(k => k.Key == key);

    /// <summary>Kinds the caller may see: one of the kind's modules on (none listed = always on) and the section rule.</summary>
    public static IEnumerable<NoticeKind> Visible(Func<Section, PermissionLevel, bool> can, Func<string, bool> moduleOn) =>
        Kinds.Where(k => (k.Modules.Length == 0 || k.Modules.Any(moduleOn)) && k.Allowed(can));

    /// <summary>The last <paramref name="n"/> months up to <paramref name="today"/> as «yyyy-MM» keys, oldest first.</summary>
    public static List<string> MonthKeys(DateOnly today, int n)
    {
        var first = new DateOnly(today.Year, today.Month, 1);
        return Enumerable.Range(0, Math.Clamp(n, 1, 36)).Select(i => first.AddMonths(-i)).Reverse().Select(d => $"{d.Year:0000}-{d.Month:00}").ToList();
    }

    /// <summary>Severity of a notice waiting since <paramref name="since"/>: «crit» after 7 days, «warn» after 2, else «info».</summary>
    public static string Severity(DateTimeOffset since, DateTimeOffset now) => (now - since).TotalDays >= 7 ? "crit" : (now - since).TotalDays >= 2 ? "warn" : "info";
}
