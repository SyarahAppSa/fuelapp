using System.Globalization;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;
using FuelUp.Api.Controllers;

namespace FuelUp.Api;

// «المحاسبة والمالية» core (docs/ACCOUNTING.md): the default chart, set-up, periods, the journal (manual flow, posting, reversal) and the
// posting engine that turns approved operational documents into entries.

/// <summary>The default Saudi transport-company chart, its posting mappings and tax codes.</summary>
public static class AcctDefaults
{
    public record A(string Code, string Name, AccountType Type, string? Parent, bool Postable = true, string? Control = null, NormalBalance? Normal = null);

    public static readonly A[] Chart =
    [
        new("1", "الأصول", AccountType.Asset, null, false),
        new("11", "الأصول المتداولة", AccountType.Asset, "1", false),
        new("1101", "الصندوق", AccountType.Asset, "11", Control: "bank"),
        new("1102", "البنك — الحساب الجاري", AccountType.Asset, "11", Control: "bank"),
        new("1103", "البنك — حساب التحصيل", AccountType.Asset, "11", Control: "bank"),
        new("1104", "عهد نقدية", AccountType.Asset, "11", Control: "driver"),
        new("1105", "شيكات تحت التحصيل (أوراق قبض)", AccountType.Asset, "11"),
        new("1110", "ذمم العملاء", AccountType.Asset, "11", Control: "ar"),
        new("1115", "إيرادات مستحقة غير مفوترة", AccountType.Asset, "11"),
        new("1120", "محتجزات ضمان لدى العملاء", AccountType.Asset, "11", Control: "ar"),
        new("1130", "دفعات مقدمة للناقلين والموردين", AccountType.Asset, "11", Control: "advances"),
        new("1135", "سلف وعهد السائقين والموظفين", AccountType.Asset, "11", Control: "driver"),
        new("1136", "سلف وقروض الموظفين (الرواتب)", AccountType.Asset, "11"),
        new("1140", "مخزون الوقود", AccountType.Asset, "11", Control: "inventory"),
        new("1145", "مخزون قطع الغيار", AccountType.Asset, "11", Control: "inventory"),
        new("1150", "ضريبة القيمة المضافة — المدخلات", AccountType.Asset, "11", Control: "vat"),
        new("1160", "مصروفات مدفوعة مقدمًا", AccountType.Asset, "11"),
        new("1170", "مصروفات مستردة من العملاء (مدفوعة نيابة عنهم)", AccountType.Asset, "11"),
        new("12", "الأصول غير المتداولة", AccountType.Asset, "1", false),
        new("1210", "الشاحنات والصهاريج", AccountType.Asset, "12"),
        new("1220", "المعدات والعدادات", AccountType.Asset, "12"),
        new("1230", "الأثاث والأجهزة", AccountType.Asset, "12"),
        new("1290", "مجمع الإهلاك", AccountType.Asset, "12", Normal: NormalBalance.Credit),
        new("2", "الخصوم", AccountType.Liability, null, false),
        new("21", "الخصوم المتداولة", AccountType.Liability, "2", false),
        new("2110", "ذمم الناقلين", AccountType.Liability, "21", Control: "ap"),
        new("2120", "ذمم الموردين", AccountType.Liability, "21", Control: "ap"),
        new("2130", "مستحقات السائقين", AccountType.Liability, "21", Control: "driver"),
        new("2125", "بضاعة مستلمة لم تصل فاتورتها (GRNI)", AccountType.Liability, "21"),
        new("2140", "مصروفات مستحقة", AccountType.Liability, "21"),
        new("2145", "تكاليف شحن واستيراد مستحقة (مقاصة التكاليف الإضافية)", AccountType.Liability, "21"),
        new("2150", "دفعات مقدمة من العملاء", AccountType.Liability, "21", Control: "advances"),
        new("2160", "ضريبة القيمة المضافة — المخرجات", AccountType.Liability, "21", Control: "vat"),
        new("2165", "ضريبة القيمة المضافة — التسوية والسداد", AccountType.Liability, "21"),
        new("2170", "رواتب وأجور مستحقة", AccountType.Liability, "21"),
        new("2172", "التأمينات الاجتماعية المستحقة (GOSI)", AccountType.Liability, "21"),
        new("2174", "استقطاعات الرواتب والجزاءات المستحقة", AccountType.Liability, "21"),
        new("2176", "مخالصات نهاية الخدمة المستحقة", AccountType.Liability, "21"),
        new("2180", "شيكات مؤجلة الدفع (أوراق دفع)", AccountType.Liability, "21"),
        new("2185", "بطاقات ائتمان الشركة", AccountType.Liability, "21"),
        new("2190", "تسهيلات بنكية قصيرة الأجل (سحب على المكشوف)", AccountType.Liability, "21"),
        new("22", "الخصوم غير المتداولة", AccountType.Liability, "2", false),
        new("2210", "قروض طويلة الأجل", AccountType.Liability, "22"),
        new("2220", "مخصص مكافأة نهاية الخدمة", AccountType.Liability, "22"),
        new("3", "حقوق الملكية", AccountType.Equity, null, false),
        new("3100", "رأس المال", AccountType.Equity, "3"),
        new("3200", "الاحتياطي النظامي", AccountType.Equity, "3"),
        new("3300", "الأرباح المبقاة", AccountType.Equity, "3"),
        new("3400", "حساب الأرصدة الافتتاحية", AccountType.Equity, "3"),
        new("4", "الإيرادات", AccountType.Revenue, null, false),
        new("41", "إيرادات التشغيل", AccountType.Revenue, "4", false),
        new("4100", "إيرادات النقل", AccountType.Revenue, "41"),
        new("4110", "إيرادات توريد الوقود", AccountType.Revenue, "41"),
        new("4120", "إيرادات رسوم الانتظار", AccountType.Revenue, "41"),
        new("4130", "إيرادات رسوم أخرى", AccountType.Revenue, "41"),
        new("4140", "إيرادات المشاريع (المستخلصات)", AccountType.Revenue, "41"),
        new("4150", "إيرادات التخليص الجمركي", AccountType.Revenue, "41"),
        new("4160", "إيرادات الشحن الدولي", AccountType.Revenue, "41"),
        new("4170", "إيرادات التخزين والمناولة (الساحات)", AccountType.Revenue, "41"),
        new("4180", "إيرادات مركز الخدمة (عمالة وأعمال خارجية)", AccountType.Revenue, "41"),
        new("4185", "مبيعات قطع الغيار (مركز الخدمة)", AccountType.Revenue, "41"),
        new("4190", "مردودات ومسموحات المبيعات", AccountType.Revenue, "41", Normal: NormalBalance.Debit),
        new("49", "إيرادات أخرى", AccountType.Revenue, "4", false),
        new("4900", "إيرادات متنوعة", AccountType.Revenue, "49"),
        new("4910", "أرباح بيع الأصول", AccountType.Revenue, "49"),
        new("4920", "أرباح فروق العملة", AccountType.Revenue, "49"),
        new("5", "تكاليف التشغيل", AccountType.Expense, null, false),
        new("5100", "تكلفة الناقلين", AccountType.Expense, "5"),
        new("5110", "ردود ومستحقات السائقين", AccountType.Expense, "5"),
        new("5120", "الديزل والوقود", AccountType.Expense, "5"),
        new("5130", "رسوم الطريق", AccountType.Expense, "5"),
        new("5140", "تكلفة الانتظار", AccountType.Expense, "5"),
        new("5150", "الصيانة وقطع الغيار", AccountType.Expense, "5"),
        new("5160", "تكلفة الوقود المورّد", AccountType.Expense, "5"),
        new("5170", "تكلفة التخليص الجمركي (الوكلاء)", AccountType.Expense, "5"),
        new("5175", "تكلفة الشحن الدولي (الخطوط والوكلاء)", AccountType.Expense, "5"),
        new("5155", "فروقات أسعار المشتريات", AccountType.Expense, "5"),
        new("5157", "فروقات الجرد وتسويات المخزون", AccountType.Expense, "5"),
        new("5180", "تكلفة قطع مركز الخدمة", AccountType.Expense, "5"),
        new("5190", "تكاليف تشغيل أخرى", AccountType.Expense, "5"),
        new("6", "المصروفات العمومية والإدارية", AccountType.Expense, null, false),
        new("6100", "الرواتب والأجور", AccountType.Expense, "6"),
        new("6110", "البدلات والمكافآت", AccountType.Expense, "6"),
        new("6120", "حصة المنشأة في التأمينات الاجتماعية", AccountType.Expense, "6"),
        new("6130", "مكافأة نهاية الخدمة وبدل الإجازات", AccountType.Expense, "6"),
        new("6200", "الإيجارات", AccountType.Expense, "6"),
        new("6300", "مصروف الإهلاك", AccountType.Expense, "6"),
        new("6400", "الرسوم الحكومية", AccountType.Expense, "6"),
        new("6500", "مصاريف بنكية", AccountType.Expense, "6"),
        new("6600", "خسائر فروق العملة", AccountType.Expense, "6"),
        new("6700", "مصروفات عمومية مشتركة (قابلة للتوزيع)", AccountType.Expense, "6"),
        new("6900", "خسائر بيع الأصول ومصروفات أخرى", AccountType.Expense, "6"),
    ];

    /// <summary>Posting rule key → default account code, with the Arabic label shown on «ربط الحسابات».</summary>
    public static readonly (string Key, string Code, string Label)[] Mappings =
    [
        ("ar", "1110", "ذمم العملاء"), ("unbilled_revenue", "1115", "الإيرادات المستحقة غير المفوترة (رسوم معتمدة)"), ("retention_receivable", "1120", "محتجزات الضمان"),
        ("supplier_advances", "1130", "دفعات مقدمة للناقلين والموردين"), ("employee_advances", "1135", "سلف السائقين"), ("inventory_fuel", "1140", "مخزون الوقود"),
        ("inventory_parts", "1145", "مخزون قطع الغيار"), ("vat_input", "1150", "ضريبة المدخلات"), ("fixed_assets", "1210", "الأصول الثابتة (الافتراضي)"),
        ("accumulated_depreciation", "1290", "مجمع الإهلاك"), ("ap_carriers", "2110", "ذمم الناقلين"), ("ap_suppliers", "2120", "ذمم الموردين"),
        ("driver_dues", "2130", "مستحقات السائقين"), ("accrued_expenses", "2140", "المصروفات المستحقة (تكاليف التشغيل)"), ("customer_advances", "2150", "دفعات مقدمة من العملاء"),
        ("vat_output", "2160", "ضريبة المخرجات"), ("retained_earnings", "3300", "الأرباح المبقاة (إقفال السنة)"), ("opening_equity", "3400", "الأرصدة الافتتاحية"),
        ("revenue_transport", "4100", "إيراد النقل"), ("revenue_supply", "4110", "إيراد توريد الوقود"), ("revenue_waiting", "4120", "إيراد رسوم الانتظار"),
        ("revenue_other", "4130", "إيراد الرسوم الأخرى"), ("revenue_project", "4140", "إيراد المستخلصات"), ("sales_returns", "4190", "مردودات ومسموحات (إشعار دائن)"),
        ("gain_disposal", "4910", "أرباح بيع الأصول"), ("cost_carrier", "5100", "تكلفة الناقل"), ("cost_driver_allowance", "5110", "رد السائق"),
        ("cost_fuel", "5120", "الديزل"), ("cost_toll", "5130", "رسوم الطريق"), ("cost_waiting", "5140", "الانتظار"), ("cost_maintenance", "5150", "الصيانة"),
        ("cost_fuel_supplied", "5160", "تكلفة الوقود المورّد"), ("cost_other", "5190", "تكاليف أخرى (فواتير الموردين المباشرة)"), ("depreciation_expense", "6300", "مصروف الإهلاك"),
        ("bank_fees", "6500", "المصاريف البنكية (فروقات المطابقة)"), ("loss_disposal", "6900", "خسائر بيع الأصول"), ("bank_default", "1102", "البنك الافتراضي للتحصيل والسداد القديم"),
        ("cash_custody", "1104", "العهد النقدية"), ("cheques_receivable", "1105", "شيكات تحت التحصيل"), ("cheques_payable", "2180", "شيكات مؤجلة الدفع"),
        ("fx_gain", "4920", "أرباح فروق العملة"), ("fx_loss", "6600", "خسائر فروق العملة"), ("overhead", "6700", "المصروفات المشتركة القابلة للتوزيع"),
        // the payroll (HR events, PayrollRoles → these keys in HrGlPosting)
        ("payroll_salaries", "6100", "الرواتب الأساسية والإضافي (الرواتب)"), ("payroll_allowances", "6110", "البدلات والمكافآت (الرواتب)"),
        ("payroll_gosi_expense", "6120", "حصة المنشأة في التأمينات"), ("payroll_gosi_payable", "2172", "التأمينات الاجتماعية المستحقة"),
        ("payroll_payable", "2170", "صافي الرواتب المستحقة"), ("payroll_advances", "1136", "سلف وقروض الموظفين"),
        ("payroll_deductions", "2174", "استقطاعات وجزاءات الرواتب"), ("payroll_eos_expense", "6130", "مكافأة نهاية الخدمة"),
        ("payroll_leave_expense", "6130", "بدل رصيد الإجازات"), ("payroll_eos_payable", "2176", "مخالصات نهاية الخدمة المستحقة"),
        ("payroll_bank", "1102", "بنك صرف الرواتب والسلف"),
        // «التجارة واللوجستيات» (trade events, AccountingTrade.cs): services are revenue with VAT; disbursements paid on the customer's behalf are NOT
        // revenue and carry no VAT — they go through the «مصروفات مستردة» clearing account (paid: Dr clearing · Cr bank; invoiced: Dr AR · Cr clearing)
        ("trade_revenue_clearance", "4150", "إيراد التخليص الجمركي (التجارة)"), ("trade_revenue_freight", "4160", "إيراد الشحن الدولي (التجارة)"),
        ("trade_revenue_storage", "4170", "إيراد التخزين والمناولة (الساحات)"), ("trade_disbursements", "1170", "مصروفات مستردة من العملاء (نيابة عنهم، بلا ضريبة)"),
        ("trade_cost_clearance", "5170", "تكلفة التخليص (الوكلاء)"), ("trade_cost_freight", "5175", "تكلفة الشحن الدولي (الخطوط والوكلاء)"),
        ("trade_payable", "2120", "ذمم وكلاء التخليص والخطوط الملاحية"), ("trade_bank", "1102", "بنك المدفوعات نيابة عن العملاء وتحصيل التجارة"),
        // «المشتريات والمستودعات» + «مركز الخدمة» (AccountingInventory.cs)
        ("inv_inventory", "1145", "مخزون الأصناف (المستودعات والبضاعة في الطريق)"), ("inv_grni", "2125", "بضاعة مستلمة لم تصل فاتورتها (GRNI)"),
        ("inv_payable", "2120", "ذمم الموردين (فواتير المشتريات المطابقة)"), ("inv_expense", "5150", "مصروف المخزون المنصرف (الصيانة وقطع الغيار)"),
        ("inv_adjustment", "5157", "فروقات الجرد وتسويات المخزون (زيادة / عجز)"), ("inv_price_variance", "5155", "فروقات أسعار المشتريات"),
        ("inv_landed_clearing", "2145", "مقاصة تكاليف الشحن والاستيراد"), ("ws_service_revenue", "4180", "إيراد مركز الخدمة (عمالة وأعمال خارجية)"),
        ("ws_parts_revenue", "4185", "مبيعات قطع مركز الخدمة"), ("ws_cost_of_service", "5180", "تكلفة قطع مركز الخدمة"),
    ];

    public static readonly (string Code, string Name, decimal Rate, TaxCategory Cat, string Dir)[] Taxes =
    [
        ("S15", "مبيعات خاضعة 15٪", 0.15m, TaxCategory.Standard, "Sales"), ("Z0", "مبيعات خاضعة للنسبة الصفرية", 0, TaxCategory.ZeroRated, "Sales"),
        ("E0", "مبيعات معفاة", 0, TaxCategory.Exempt, "Sales"), ("X0", "مبيعات خارج النطاق", 0, TaxCategory.OutOfScope, "Sales"),
        ("P15", "مشتريات خاضعة 15٪", 0.15m, TaxCategory.Standard, "Purchases"), ("PZ0", "مشتريات بالنسبة الصفرية", 0, TaxCategory.ZeroRated, "Purchases"),
        ("PE0", "مشتريات معفاة", 0, TaxCategory.Exempt, "Purchases"), ("RC15", "احتساب عكسي 15٪ (خدمات مستوردة)", 0.15m, TaxCategory.ReverseCharge, "Purchases"),
        ("PX0", "مشتريات خارج النطاق", 0, TaxCategory.OutOfScope, "Purchases"),
    ];

    public static string TypeLabel(AccountType t) => t switch
    {
        AccountType.Asset => "أصول", AccountType.Liability => "خصوم", AccountType.Equity => "حقوق ملكية", AccountType.Revenue => "إيرادات", AccountType.Expense => "مصروفات", _ => t.ToString(),
    };
    public static string ControlLabel(string? c) => c switch
    {
        "ar" => "ذمم عملاء", "ap" => "ذمم دائنة", "driver" => "مستحقات / سلف السائقين", "vat" => "ضريبة", "inventory" => "مخزون", "bank" => "بنك / صندوق", "advances" => "دفعات مقدمة", _ => "",
    };
    /// <summary>Control accounts need a party on every line (customer, carrier, driver or the supplier's name); bank and VAT do not.</summary>
    public static bool NeedsParty(string? control) => control is "ar" or "ap" or "driver" or "advances";
}

/// <summary>Reads the company's accounting state: switched on or not, the mapped accounts, the period of a date.</summary>
public class AcctBooks(FuelUpDb db)
{
    private AcctSettings? _settings; private bool _loaded;
    private Dictionary<string, Guid>? _map;
    private Dictionary<Guid, Account>? _accounts;

    public async Task<AcctSettings?> SettingsAsync(CancellationToken ct = default)
    {
        if (_loaded) return _settings;
        _settings = await db.AcctSettings.FirstOrDefaultAsync(ct) ?? db.AcctSettings.Local.FirstOrDefault();
        _loaded = true;
        return _settings;
    }

    /// <summary>Accounting set up for the company and its module on.</summary>
    public async Task<bool> OnAsync(CancellationToken ct = default) =>
        await SettingsAsync(ct) != null && (!db.IsPostgres || await ModuleGate.IsOnAsync(db, Modules.Accounting, ct));

    public async Task<AcctSettings> RequireAsync(CancellationToken ct = default) =>
        await SettingsAsync(ct) ?? throw new DomainException("المحاسبة غير مهيأة لشركتك بعد. يهيئها صاحب صلاحية «إقفال الفترات» من «المالية ← الإعدادات».");

    public void Reset() { _loaded = false; _settings = null; _map = null; _accounts = null; }

    public async Task<Dictionary<Guid, Account>> AccountsAsync(CancellationToken ct = default) =>
        _accounts ??= (await db.Accounts.ToListAsync(ct)).Concat(db.Accounts.Local).DistinctBy(a => a.Id).ToDictionary(a => a.Id);

    public async Task<Guid> MapAsync(string key, CancellationToken ct = default)
    {
        _map ??= (await db.AcctMappings.ToListAsync(ct)).Concat(db.AcctMappings.Local).DistinctBy(m => m.Key).ToDictionary(m => m.Key, m => m.AccountId);
        if (_map.TryGetValue(key, out var id)) return id;
        // a key added after the company's books were set up: its default account, when the chart has it
        if (AcctDefaults.Mappings.FirstOrDefault(m => m.Key == key) is { Code: { } code } && (await AccountsAsync(ct)).Values.FirstOrDefault(x => x.Code == code && x.IsActive) is { } acc) return _map[key] = acc.Id;
        // …and a default account added to the chart later (a module released after the company's set-up): created once under its parent, then mapped
        if (AcctDefaults.Mappings.FirstOrDefault(m => m.Key == key) is { Code: { } c2 } && await AddDefaultAccountAsync(c2, ct) is { } added)
        {
            db.AcctMappings.Add(new AcctMapping { Key = key, AccountId = added.Id });
            return _map[key] = added.Id;
        }
        var label = AcctDefaults.Mappings.FirstOrDefault(m => m.Key == key).Label ?? key;
        throw new DomainException($"لم يُربط حساب «{label}» في «ربط الحسابات».");
    }

    /// <summary>A default chart account the company's chart lacks (its code unused), created under its default parent when that parent exists.</summary>
    private async Task<Account?> AddDefaultAccountAsync(string code, CancellationToken ct)
    {
        var accounts = await AccountsAsync(ct);
        if (AcctDefaults.Chart.FirstOrDefault(x => x.Code == code) is not { Parent: { } pc } x || accounts.Values.Any(a => a.Code == code)) return null;
        if (accounts.Values.FirstOrDefault(a => a.Code == pc && !a.IsPostable) is not { } parent) return null;
        var acc = new Account { Code = x.Code, Name = x.Name, Type = x.Type, Normal = x.Normal ?? JournalRules.NormalOf(x.Type), ParentId = parent.Id, Level = parent.Level + 1,
            IsPostable = x.Postable, Control = x.Control, System = true };
        db.Accounts.Add(acc);
        accounts[acc.Id] = acc;
        return acc;
    }

    /// <summary>The period of a date; the calendar year is opened (twelve open months) the first time a date in it is posted.</summary>
    public async Task<FiscalPeriod> PeriodForAsync(DateOnly d, CancellationToken ct = default)
    {
        var p = await db.FiscalPeriods.FirstOrDefaultAsync(x => x.Start <= d && x.End >= d, ct)
                ?? db.FiscalPeriods.Local.FirstOrDefault(x => x.Start <= d && x.End >= d);
        if (p != null) return p;
        var y = CreateYear(db, new DateOnly(d.Year, 1, 1));
        return y.First(x => x.Start <= d && x.End >= d);
    }

    public static List<FiscalPeriod> CreateYear(FuelUpDb db, DateOnly start)
    {
        var year = new FiscalYear { Name = start.Month == 1 ? $"السنة المالية {start.Year}" : $"السنة المالية {start:yyyy/MM}", Start = start, End = start.AddYears(1).AddDays(-1) };
        db.FiscalYears.Add(year);
        var list = PeriodRules.Months(start).Select(m => new FiscalPeriod { YearId = year.Id, No = m.No, Start = m.Start, End = m.End, Name = m.Start.ToString("yyyy-MM", CultureInfo.InvariantCulture) }).ToList();
        db.FiscalPeriods.AddRange(list);
        return list;
    }
}

public record LineInput(Guid AccountId, decimal Debit, decimal Credit, string? Memo = null, Guid? CustomerId = null, Guid? CarrierId = null, Guid? DriverId = null, string? PartyName = null,
    Guid? VehicleId = null, Guid? TripId = null, Guid? ContractId = null, Guid? EquipmentId = null, string? DocType = null, Guid? DocId = null, string? DocNo = null, string? TaxCode = null,
    string? Currency = null, decimal? FcAmount = null, string? Department = null, string? Branch = null);

/// <summary>«اليومية العامة»: building, checking, moving and posting entries. Every change is audited on the entry.</summary>
public class JournalService(FuelUpDb db, AcctBooks books, AuditWriter audit)
{
    public static JournalLine ToLine(LineInput l, int n) => new()
    {
        LineNo = n, AccountId = l.AccountId, Debit = JournalRules.R(l.Debit), Credit = JournalRules.R(l.Credit), Memo = l.Memo?.Trim(), CustomerId = l.CustomerId, CarrierId = l.CarrierId,
        DriverId = l.DriverId, PartyName = string.IsNullOrWhiteSpace(l.PartyName) ? null : l.PartyName.Trim(), VehicleId = l.VehicleId, TripId = l.TripId, ContractId = l.ContractId,
        EquipmentId = l.EquipmentId, DocType = l.DocType, DocId = l.DocId, DocNo = l.DocNo, TaxCode = l.TaxCode, Currency = l.Currency, FcAmount = l.FcAmount,
        Department = string.IsNullOrWhiteSpace(l.Department) ? null : l.Department.Trim(), Branch = string.IsNullOrWhiteSpace(l.Branch) ? null : l.Branch.Trim(),
    };

    /// <summary>Balanced, postable active accounts, a party on control-account lines.</summary>
    public async Task CheckAsync(IReadOnlyCollection<JournalLine> lines, CancellationToken ct = default)
    {
        JournalRules.Validate(lines.Select(l => new JLine(l.AccountId, l.Debit, l.Credit)).ToList());
        var accounts = await books.AccountsAsync(ct);
        foreach (var l in lines)
        {
            var acc = accounts.GetValueOrDefault(l.AccountId) ?? throw new DomainException("حساب غير موجود في الدليل.");
            if (!acc.IsPostable) throw new DomainException($"الحساب {acc.Code} {acc.Name} حساب رئيسي لا يُرحّل عليه؛ اختر حسابًا فرعيًا.");
            if (!acc.IsActive) throw new DomainException($"الحساب {acc.Code} {acc.Name} موقوف.");
            if (AcctDefaults.NeedsParty(acc.Control) && l.CustomerId is null && l.CarrierId is null && l.DriverId is null && l.PartyName is null)
                throw new DomainException($"الحساب {acc.Code} {acc.Name} حساب مراقبة: حدّد الطرف (العميل أو الناقل أو السائق أو المورد) في السطر.");
        }
    }

    public async Task<JournalEntry> NewAsync(Actor a, DateOnly date, string memo, IEnumerable<LineInput> lines, JournalKind kind, CancellationToken ct = default)
    {
        await books.RequireAsync(ct);
        var period = await books.PeriodForAsync(date, ct);
        if (period.Status == PeriodStatus.Closed) PeriodRules.EnsureCanPost(period.Status, true, false, period.Name);
        var e = new JournalEntry { No = await DocNumbers.NextAsync(db, "JV", ct), Date = date, PeriodId = period.Id, Kind = kind, Memo = memo.Trim(), CreatedBy = a.UserId };
        var n = 0;
        foreach (var l in lines) e.Lines.Add(Stamp(ToLine(l, ++n), e));
        await CheckAsync(e.Lines, ct);
        (e.TotalDebit, e.TotalCredit) = (e.Lines.Sum(l => l.Debit), e.Lines.Sum(l => l.Credit));
        return e;
    }

    private static JournalLine Stamp(JournalLine l, JournalEntry e) { l.EntryId = e.Id; return l; }

    /// <summary>Posts an entry (manual: approved; system: built by the engine) into an open period.</summary>
    public async Task PostAsync(Actor a, JournalEntry e, bool system, CancellationToken ct = default)
    {
        var period = await db.FiscalPeriods.FirstOrDefaultAsync(p => p.Id == e.PeriodId, ct) ?? db.FiscalPeriods.Local.First(p => p.Id == e.PeriodId);
        if (period.Start > e.Date || period.End < e.Date) period = await books.PeriodForAsync(e.Date, ct);
        PeriodRules.EnsureCanPost(period.Status, system, a.Can(Section.AcctClose, PermissionLevel.Edit), period.Name);
        await CheckAsync(e.Lines, ct);
        (e.PeriodId, e.Status, e.PostedAt, e.PostedBy) = (period.Id, JournalStatus.Posted, DateTimeOffset.UtcNow, a.UserId);
        (e.TotalDebit, e.TotalCredit) = (e.Lines.Sum(l => l.Debit), e.Lines.Sum(l => l.Credit));
        audit.Write(a, "journal", e.Id, "ترحيل القيد", $"{e.No} · {e.TotalDebit:#,0.00}" + (e.SourceNo is null ? "" : $" · {e.SourceNo}"));
    }

    /// <summary>
    /// Manual flow: submit (author or any Accounting: Edit), review (AcctReview), approve (AcctApprove), post (AcctPost), return (reviewer / approver).
    /// With «فصل المهام» the reviewer and the approver are not the author.
    /// </summary>
    public async Task<JournalEntry> MoveAsync(Actor a, Guid id, string action, string? note, CancellationToken ct = default)
    {
        switch (action)
        {
            case "submit": a.Require(Section.Accounting, PermissionLevel.Edit); break;
            case "review": a.Require(Section.AcctReview, PermissionLevel.Edit); break;
            case "approve": a.Require(Section.AcctApprove, PermissionLevel.Edit); break;
            case "post": a.Require(Section.AcctPost, PermissionLevel.Edit); break;
            case "return": if (!a.Can(Section.AcctReview, PermissionLevel.Edit) && !a.Can(Section.AcctApprove, PermissionLevel.Edit)) throw new ForbiddenException(); break;
            default: throw new DomainException("إجراء غير معروف.");
        }
        var settings = await books.RequireAsync(ct);
        var e = await db.JournalEntries.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("القيد");
        if (e.Kind == JournalKind.System) throw new DomainException("القيد الآلي يُرحّل من مستنده؛ لا يمر بدورة القيد اليدوي.");
        var next = JournalRules.Next(e.Status, action);
        if (settings.SeparateDuties && e.CreatedBy == a.UserId && action is "review" or "approve")
            throw new DomainException("فصل المهام: لا يراجع أو يعتمد كاتب القيد قيده بنفسه.");
        if (action == "return" && string.IsNullOrWhiteSpace(note)) throw new DomainException("اكتب سبب الإعادة.");
        var now = DateTimeOffset.UtcNow;
        switch (action)
        {
            case "submit": await CheckAsync(e.Lines, ct); (e.SubmittedAt, e.SubmittedBy) = (now, a.UserId); break;
            case "review": (e.ReviewedAt, e.ReviewedBy) = (now, a.UserId); break;
            case "approve": (e.ApprovedAt, e.ApprovedBy) = (now, a.UserId); break;
            case "post": await PostAsync(a, e, false, ct); break;
            case "return": (e.SubmittedAt, e.ReviewedAt, e.ApprovedAt) = (null, null, null); break;
        }
        e.Status = next;
        if (action != "post") audit.Write(a, "journal", e.Id, JournalRules.ActionLabel(action), $"{e.No}" + (string.IsNullOrWhiteSpace(note) ? "" : $" — {note.Trim()}"));
        return e;
    }

    /// <summary>«قيد عكسي»: a posted entry is cancelled by a new posted entry with the sides swapped, linked to it (once). Needs AcctPost.</summary>
    public async Task<JournalEntry> ReverseAsync(Actor a, Guid id, DateOnly? date, string reason, CancellationToken ct = default)
    {
        a.Require(Section.AcctPost, PermissionLevel.Edit);
        var e = await db.JournalEntries.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("القيد");
        if (e.Status != JournalStatus.Posted) throw new DomainException("يُعكس القيد المُرحّل فقط؛ المسودة تُعدَّل.");
        if (e.Kind == JournalKind.Reversal) throw new DomainException("هذا قيد عكسي؛ لا يُعكس.");
        if (await db.JournalEntries.AnyAsync(x => x.ReversalOfId == e.Id, ct)) throw new DomainException($"القيد {e.No} معكوس من قبل.");
        if (string.IsNullOrWhiteSpace(reason)) throw new DomainException("اكتب سبب العكس.");
        return await ReverseCoreAsync(a, e, date, reason, false, ct);
    }

    /// <summary>The reversal of a business event's entry (a cancelled document) by the posting seam: no extra permission, a system posting.</summary>
    public async Task<JournalEntry> ReverseSystemAsync(Actor a, JournalEntry e, DateOnly? date, string reason, CancellationToken ct = default)
    {
        if (e.Lines.Count == 0) await db.Entry(e).Collection(x => x.Lines).LoadAsync(ct);
        return await ReverseCoreAsync(a, e, date, reason, true, ct);
    }

    private async Task<JournalEntry> ReverseCoreAsync(Actor a, JournalEntry e, DateOnly? date, string reason, bool system, CancellationToken ct)
    {
        var on = date ?? ContractsController.Today();
        var lines = e.Lines.OrderBy(l => l.LineNo).Select(l => new LineInput(l.AccountId, l.Credit, l.Debit, l.Memo, l.CustomerId, l.CarrierId, l.DriverId, l.PartyName, l.VehicleId, l.TripId,
            l.ContractId, l.EquipmentId, l.DocType, l.DocId, l.DocNo, l.TaxCode, l.Currency, -l.FcAmount, l.Department, l.Branch));
        var r = await NewAsync(a, on, $"عكس القيد {e.No}: {reason.Trim()}", lines, JournalKind.Reversal, ct);
        (r.ReversalOfId, r.SourceType, r.SourceId, r.SourceEvent, r.SourceNo) = (e.Id, e.SourceType, e.SourceId, e.SourceEvent is null ? null : "reverse:" + e.SourceEvent, e.SourceNo);
        if (r.SourceId is null) (r.SourceType, r.SourceId, r.SourceEvent, r.SourceNo) = ("journal", e.Id, "reverse", e.No);
        await PostAsync(a, r, system, ct);
        db.JournalEntries.Add(r);
        audit.Write(a, "journal", e.Id, "عكس القيد", $"{e.No} ← {r.No} — {reason.Trim()}");
        return r;
    }
}

/// <summary>An entry the engine would post for a business event, with the problems that stop it (missing mapping…).</summary>
public record PostDraft(string SourceType, Guid SourceId, string Event, string SourceNo, DateOnly Date, string Memo, List<LineInput> Lines, List<string> Problems)
{
    public string Key => $"{SourceType}:{SourceId}:{Event}";
}

/// <summary>
/// «محرك الترحيل»: one rule per approved business event (docs/ACCOUNTING.md §قواعد الترحيل). Idempotent by (source type, source id, event):
/// the database refuses a second entry for the same event. Documents dated before «بداية الترحيل» are history (opening balances cover them) and are
/// not posted automatically. Hooks run inside the business operation's own SaveChanges, so the document and its entry are written together.
/// </summary>
public class PostingEngine(FuelUpDb db, AuditWriter audit) : IPostingService
{
    public AcctBooks Books { get; } = new(db);
    private JournalService Journal => new(db, Books, audit);

    // ───────── builders (pure reads: used for posting, preview and backfill) ─────────

    private static string Money(decimal v) => v.ToString("#,0.00", CultureInfo.InvariantCulture);

    private async Task<Guid> M(string key, List<string> problems)
    {
        try { return await Books.MapAsync(key); } catch (DomainException e) { problems.Add(e.Message); return Guid.Empty; }
    }

    /// <summary>Customer invoice issued: Dr AR (total) · Cr revenue by line (transport / fuel supply / waiting / other / project) · Cr output VAT.
    /// Charges already accrued on approval credit «إيرادات مستحقة غير مفوترة» instead of revenue. Certificate invoices of a contract with finance
    /// terms move the retention to «محتجزات الضمان» and recover the customer's advance.</summary>
    public async Task<PostDraft> InvoiceAsync(Invoice inv, CancellationToken ct = default)
    {
        var p = new List<string>(); var lines = new List<LineInput>();
        var date = inv.IssueDate ?? Ksa.Day(inv.IssuedAt ?? inv.CreatedAt);
        var order = inv.OrderId is { } oid ? await db.Orders.AsNoTracking().FirstOrDefaultAsync(o => o.Id == oid, ct) : null;
        var contractId = inv.ContractId ?? order?.ContractId;
        var tripIds = inv.Lines.Where(l => l.TripId != null).Select(l => l.TripId!.Value).Distinct().ToList();
        var trips = await db.Trips.AsNoTracking().Where(t => tripIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.VehicleId, ct);
        var chargeIds = inv.Lines.Where(l => l.ChargeId != null).Select(l => l.ChargeId!.Value).ToList();
        var accrued = (await db.JournalEntries.Where(e => e.SourceType == "charge" && e.SourceEvent == "approve" && e.SourceId != null && chargeIds.Contains(e.SourceId.Value))
            .Select(e => e.SourceId!.Value).ToListAsync(ct)).ToHashSet();
        var charges = await db.TripCharges.AsNoTracking().Where(c => chargeIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.Kind, ct);
        var tax = inv.VatRate > 0 ? "S15" : "Z0";
        foreach (var l in inv.Lines.OrderBy(l => l.LineNo))
        {
            var veh = l.TripId is { } tt ? trips.GetValueOrDefault(tt) : null;
            LineInput Cr(string key, decimal amount, Guid acc) => new(acc, 0, amount, l.Description, inv.CustomerId, TripId: l.TripId, VehicleId: veh, ContractId: contractId, TaxCode: tax, DocType: "invoice", DocId: inv.Id, DocNo: inv.No);
            if (l.Kind == "Charge")
            {
                var key = l.ChargeId is { } cid && accrued.Contains(cid) ? "unbilled_revenue" : charges.GetValueOrDefault(l.ChargeId ?? Guid.Empty) == "Waiting" ? "revenue_waiting" : "revenue_other";
                lines.Add(Cr(key, l.Amount, await M(key, p)));
            }
            else if (inv.CertificateId != null) lines.Add(Cr("revenue_project", l.Amount, await M("revenue_project", p)));
            else if (order is { Type: OrderType.TransportAndSupply } && order.TransportRatePerLiter is { } rate && l.Qty > 0 && l.UnitPrice > rate)
            {
                var transport = JournalRules.R(l.Qty * rate);
                lines.Add(Cr("revenue_transport", transport, await M("revenue_transport", p)));
                if (l.Amount - transport != 0) lines.Add(Cr("revenue_supply", l.Amount - transport, await M("revenue_supply", p)));
            }
            else lines.Add(Cr("revenue_transport", l.Amount, await M("revenue_transport", p)));
        }
        if (inv.Vat != 0) lines.Add(new(await M("vat_output", p), 0, inv.Vat, $"ضريبة القيمة المضافة {inv.VatRate * 100:0.##}٪", inv.CustomerId, ContractId: contractId, TaxCode: tax, DocType: "invoice", DocId: inv.Id, DocNo: inv.No));
        var ar = await M("ar", p);
        lines.Insert(0, new(ar, inv.Total, 0, $"فاتورة {inv.No} · {inv.CustomerName}", inv.CustomerId, ContractId: contractId, DocType: "invoice", DocId: inv.Id, DocNo: inv.No));
        // project terms: retention held by the owner, advance recovered from the invoice
        if (inv.CertificateId != null && contractId is { } kid && await db.ContractFinance.AsNoTracking().FirstOrDefaultAsync(f => f.ContractId == kid, ct) is { } fin)
        {
            var retention = JournalRules.R(inv.Subtotal * fin.RetentionPct);
            if (retention > 0)
            {
                lines.Add(new(await M("retention_receivable", p), retention, 0, $"استقطاع ضمان {fin.RetentionPct * 100:0.##}٪", inv.CustomerId, ContractId: kid, DocType: "invoice", DocId: inv.Id, DocNo: inv.No));
                lines.Add(new(ar, 0, retention, "تحويل الاستقطاع إلى المحتجزات", inv.CustomerId, ContractId: kid, DocType: "invoice", DocId: inv.Id, DocNo: inv.No));
            }
            var recovery = await AdvanceRecoveryAsync(inv, fin, ct);
            if (recovery > 0)
            {
                lines.Add(new(await M("customer_advances", p), recovery, 0, $"استرداد الدفعة المقدمة {fin.AdvanceRecoveryPct * 100:0.##}٪", inv.CustomerId, ContractId: kid, DocType: "invoice", DocId: inv.Id, DocNo: inv.No));
                lines.Add(new(ar, 0, recovery, "استرداد الدفعة المقدمة من الفاتورة", inv.CustomerId, ContractId: kid, DocType: "invoice", DocId: inv.Id, DocNo: inv.No));
            }
        }
        return new("invoice", inv.Id, "issue", inv.No, date, $"فاتورة عميل {inv.No} · {inv.CustomerName}", lines, p);
    }

    /// <summary>Advance recovered from a certificate invoice: the contract's recovery % of the subtotal, never more than the customer's advance balance.</summary>
    public async Task<decimal> AdvanceRecoveryAsync(Invoice inv, ContractFinance fin, CancellationToken ct = default)
    {
        if (fin.AdvanceRecoveryPct <= 0) return 0;
        var acc = await Books.MapAsync("customer_advances", ct);
        var bal = await db.JournalLines.Where(l => l.AccountId == acc && l.CustomerId == inv.CustomerId).SumAsync(l => (decimal?)(l.Credit - l.Debit), ct) ?? 0;
        return Math.Max(0, Math.Min(JournalRules.R(inv.Subtotal * fin.AdvanceRecoveryPct), bal));
    }

    /// <summary>Credit note: Dr returns / allowances · Dr output VAT · Cr AR (on the original invoice). Debit note: the other way.</summary>
    public async Task<PostDraft> NoteAsync(CustomerNote n, CancellationToken ct = default)
    {
        var p = new List<string>(); var credit = n.Kind == NoteKind.Credit;
        var inv = await db.Invoices.AsNoTracking().FirstOrDefaultAsync(i => i.Id == n.InvoiceId, ct);
        var contractId = inv?.ContractId;
        var veh = n.TripId is { } t ? await db.Trips.Where(x => x.Id == t).Select(x => x.VehicleId).FirstOrDefaultAsync(ct) : null;
        var lines = new List<LineInput>();
        var rev = await M(credit ? "sales_returns" : "revenue_other", p);
        var vat = await M("vat_output", p); var ar = await M("ar", p);
        LineInput L(Guid acc, decimal dr, decimal cr, string memo, string? tax = null) =>
            new(acc, dr, cr, memo, n.CustomerId, TripId: n.TripId, VehicleId: veh, ContractId: contractId, TaxCode: tax, DocType: "invoice", DocId: n.InvoiceId, DocNo: n.InvoiceNo);
        if (credit)
        {
            lines.Add(L(rev, n.Subtotal, 0, $"إشعار دائن {n.No}: {n.Reason}", n.TaxCode));
            if (n.Vat != 0) lines.Add(L(vat, n.Vat, 0, "ضريبة الإشعار الدائن", n.TaxCode));
            lines.Add(L(ar, 0, n.Total, $"إشعار دائن {n.No} على الفاتورة {n.InvoiceNo}"));
        }
        else
        {
            lines.Add(L(ar, n.Total, 0, $"إشعار مدين {n.No} على الفاتورة {n.InvoiceNo}"));
            lines.Add(L(rev, 0, n.Subtotal, $"إشعار مدين {n.No}: {n.Reason}", n.TaxCode));
            if (n.Vat != 0) lines.Add(L(vat, 0, n.Vat, "ضريبة الإشعار المدين", n.TaxCode));
        }
        return new("note", n.Id, "issue", n.No, n.Date, $"{(credit ? "إشعار دائن" : "إشعار مدين")} {n.No} · {n.CustomerName} · الفاتورة {n.InvoiceNo}", lines, p);
    }

    /// <summary>Carrier / supplier bill approved: Dr carrier cost (or other operating cost for a direct supplier) per line · Dr input VAT · Cr the payable.</summary>
    public async Task<PostDraft> BillAsync(CarrierBill b, CancellationToken ct = default)
    {
        var p = new List<string>(); var lines = new List<LineInput>();
        var carrier = b.CarrierId != null;
        var tax = b.VatRate > 0 ? "P15" : "PZ0";
        var tids = b.Lines.Where(l => l.TripId != null).Select(l => l.TripId!.Value).ToList();
        var contracts = await db.Trips.AsNoTracking().Where(t => tids.Contains(t.Id)).Join(db.Orders, t => t.OrderId, o => o.Id, (t, o) => new { t.Id, o.ContractId }).ToDictionaryAsync(x => x.Id, x => x.ContractId, ct);
        // a trip line is transport cost (a carrier, or a subcontractor billed by name); other supplier lines are other operating costs
        var cost = await M("cost_carrier", p);
        var otherCost = carrier || b.Lines.All(l => l.TripId != null) ? cost : await M("cost_other", p);
        foreach (var l in b.Lines.OrderBy(l => l.LineNo))
            lines.Add(new(carrier || l.TripId != null ? cost : otherCost, l.Amount, 0, l.Description, CarrierId: b.CarrierId, PartyName: carrier ? null : b.PartyName, TripId: l.TripId, VehicleId: l.VehicleId,
                ContractId: l.TripId is { } t ? contracts.GetValueOrDefault(t) : null, TaxCode: tax, DocType: "bill", DocId: b.Id, DocNo: b.No));
        if (b.Vat != 0) lines.Add(new(await M("vat_input", p), b.Vat, 0, $"ضريبة المدخلات {b.VatRate * 100:0.##}٪ · فاتورة المورد {b.SupplierInvoiceNo}", CarrierId: b.CarrierId, PartyName: carrier ? null : b.PartyName, TaxCode: tax, DocType: "bill", DocId: b.Id, DocNo: b.No));
        lines.Add(new(await M(carrier ? "ap_carriers" : "ap_suppliers", p), 0, b.Total, $"فاتورة {b.PartyName} رقم {b.SupplierInvoiceNo}", CarrierId: b.CarrierId, PartyName: carrier ? null : b.PartyName, DocType: "bill", DocId: b.Id, DocNo: b.No));
        return new("bill", b.Id, "approve", b.No, b.Date, $"فاتورة {(carrier ? "ناقل" : "مورد")} {b.No} · {b.PartyName} رقم {b.SupplierInvoiceNo}", lines, p);
    }

    /// <summary>Driver allowance approved (accrual): Dr allowance cost (trip, truck) · Cr driver dues.</summary>
    public async Task<PostDraft> AllowanceAsync(DriverAllowance x, CancellationToken ct = default)
    {
        var p = new List<string>();
        var trip = await db.Trips.AsNoTracking().Where(t => t.Id == x.TripId).Select(t => new { t.VehicleId, t.OrderId }).FirstOrDefaultAsync(ct);
        var contractId = trip?.OrderId is { } oid ? await db.Orders.Where(o => o.Id == oid).Select(o => o.ContractId).FirstOrDefaultAsync(ct) : null;
        var lines = new List<LineInput>
        {
            new(await M("cost_driver_allowance", p), x.Amount, 0, $"رد السائق · الرحلة {x.TripNo}", DriverId: x.DriverId, TripId: x.TripId, VehicleId: trip?.VehicleId, ContractId: contractId, DocType: "allowance", DocId: x.Id, DocNo: x.TripNo),
            new(await M("driver_dues", p), 0, x.Amount, $"مستحق {x.DriverName}", DriverId: x.DriverId, TripId: x.TripId, DocType: "allowance", DocId: x.Id, DocNo: x.TripNo),
        };
        return new("allowance", x.Id, "approve", x.TripNo, Ksa.Day(x.DecidedAt ?? x.CreatedAt), $"اعتماد رد السائق {x.DriverName} · الرحلة {x.TripNo}", lines, p);
    }

    /// <summary>Approved trip charge (waiting…): accrued revenue until invoiced — Dr unbilled revenue · Cr waiting / other revenue.</summary>
    public async Task<PostDraft> ChargeAsync(TripCharge c, CancellationToken ct = default)
    {
        var p = new List<string>();
        var trip = await db.Trips.AsNoTracking().Where(t => t.Id == c.TripId).Select(t => new { t.No, t.CustomerId, t.VehicleId, t.OrderId }).FirstOrDefaultAsync(ct);
        var contractId = trip?.OrderId is { } oid ? await db.Orders.Where(o => o.Id == oid).Select(o => o.ContractId).FirstOrDefaultAsync(ct) : null;
        var label = CompanySettings.ChargeLabel(c.Kind);
        var lines = new List<LineInput>
        {
            new(await M("unbilled_revenue", p), c.Amount, 0, $"{label} معتمدة · الرحلة {trip?.No}", trip?.CustomerId, TripId: c.TripId, VehicleId: trip?.VehicleId, ContractId: contractId, DocType: "charge", DocId: c.Id, DocNo: trip?.No),
            new(await M(c.Kind == "Waiting" ? "revenue_waiting" : "revenue_other", p), 0, c.Amount, $"{label} · {c.Note}", trip?.CustomerId, TripId: c.TripId, VehicleId: trip?.VehicleId, ContractId: contractId, DocType: "charge", DocId: c.Id, DocNo: trip?.No),
        };
        return new("charge", c.Id, "approve", trip?.No ?? "", Ksa.Day(c.DecidedAt ?? c.CreatedAt), $"{label} معتمدة على الرحلة {trip?.No}", lines, p);
    }

    /// <summary>Operating cost approved by finance: Dr diesel / toll / waiting / maintenance / other (truck, trip) · Cr accrued expenses (the vendor).</summary>
    public async Task<PostDraft> CostAsync(OperatingCost c, CancellationToken ct = default)
    {
        var p = new List<string>();
        var key = c.Kind switch { CostKind.Fuel => "cost_fuel", CostKind.Toll => "cost_toll", CostKind.Waiting => "cost_waiting", CostKind.Maintenance => "cost_maintenance", _ => "cost_other" };
        var contractId = c.TripId is { } t ? await db.Trips.Where(x => x.Id == t).Join(db.Orders, x => x.OrderId, o => o.Id, (x, o) => o.ContractId).FirstOrDefaultAsync(ct) : null;
        var vendor = string.IsNullOrWhiteSpace(c.Vendor) ? "مورد تكاليف التشغيل" : c.Vendor.Trim();
        var memo = $"{LogisticsLabels.Cost(c.Kind)} · {c.Plate}" + (c.TripNo is null ? "" : $" · الرحلة {c.TripNo}") + (c.Liters is { } l ? $" · {l:#,0.##} لتر" : "");
        var lines = new List<LineInput>
        {
            new(await M(key, p), c.Amount, 0, memo, VehicleId: c.VehicleId, TripId: c.TripId, ContractId: contractId, PartyName: vendor, TaxCode: "PX0", DocType: "cost", DocId: c.Id, DocNo: c.ExternalRef ?? c.TripNo),
            new(await M("accrued_expenses", p), 0, c.Amount, memo, PartyName: vendor, VehicleId: c.VehicleId, TripId: c.TripId, DocType: "cost", DocId: c.Id, DocNo: c.ExternalRef ?? c.TripNo),
        };
        return new("cost", c.Id, "approve", c.ExternalRef ?? c.TripNo ?? c.Plate, Ksa.Day(c.At), $"تكلفة تشغيل: {memo}", lines, p);
    }

    /// <summary>The account a document is settled on and its party (for payments and allocations).</summary>
    private async Task<(string Key, LineInput Proto)?> DocSideAsync(string docType, Guid docId, List<string> p, CancellationToken ct)
    {
        switch (docType)
        {
            case "invoice":
                var inv = await db.Invoices.AsNoTracking().FirstOrDefaultAsync(i => i.Id == docId, ct);
                if (inv is null) { p.Add("الفاتورة غير موجودة."); return null; }
                return ("ar", new(Guid.Empty, 0, 0, null, inv.CustomerId, ContractId: inv.ContractId, DocType: "invoice", DocId: inv.Id, DocNo: inv.No));
            case "bill":
                var b = await db.CarrierBills.AsNoTracking().FirstOrDefaultAsync(x => x.Id == docId, ct);
                if (b is null) { p.Add("الفاتورة غير موجودة."); return null; }
                return (b.CarrierId != null ? "ap_carriers" : "ap_suppliers", new(Guid.Empty, 0, 0, null, CarrierId: b.CarrierId, PartyName: b.CarrierId is null ? b.PartyName : null, DocType: "bill", DocId: b.Id, DocNo: b.No));
            case "allowance":
                var x = await db.DriverAllowances.AsNoTracking().FirstOrDefaultAsync(r => r.Id == docId, ct);
                if (x is null) { p.Add("رد السائق غير موجود."); return null; }
                return ("driver_dues", new(Guid.Empty, 0, 0, null, DriverId: x.DriverId, TripId: x.TripId, DocType: "allowance", DocId: x.Id, DocNo: x.TripNo));
        }
        p.Add("نوع مستند غير معروف."); return null;
    }

    /// <summary>
    /// The settlement lines of an amount on a document. A customer invoice is credited on AR up to its open AR balance in the ledger, the rest on its
    /// retention (when the invoice carried one); invoices from before accounting (no entry) are credited on AR.
    /// </summary>
    private async Task<List<LineInput>> SettleAsync(string docType, Guid docId, decimal amount, bool receipt, string memo, List<string> p, CancellationToken ct)
    {
        var side = await DocSideAsync(docType, docId, p, ct);
        if (side is null) return [];
        var (key, proto) = side.Value;
        var acc = await M(key, p);
        var list = new List<LineInput>();
        if (docType == "invoice")
        {
            var ret = await M("retention_receivable", p);
            decimal Bal(Guid account) => db.JournalLines.Where(l => l.AccountId == account && l.DocId == docId).Sum(l => (decimal?)(l.Debit - l.Credit)) ?? 0
                                         + db.JournalLines.Local.Where(l => l.AccountId == account && l.DocId == docId && db.Entry(l).State == EntityState.Added).Sum(l => l.Debit - l.Credit);
            var inGl = await db.JournalLines.AnyAsync(l => l.DocId == docId && l.AccountId == acc, ct);
            var onAr = inGl ? Math.Min(amount, Math.Max(0, Bal(acc))) : amount;
            var rest = amount - onAr;
            if (rest > 0 && Bal(ret) > 0) list.Add(proto with { AccountId = ret, Credit = rest, Memo = memo + " · من المحتجزات" });
            else onAr = amount;
            if (onAr > 0) list.Insert(0, proto with { AccountId = acc, Credit = onAr, Memo = memo });
            return list;
        }
        list.Add(receipt ? proto with { AccountId = acc, Credit = amount, Memo = memo } : proto with { AccountId = acc, Debit = amount, Memo = memo });
        return list;
    }

    /// <summary>A payment recorded on a document outside a voucher (the existing «تحصيل» / «سداد» buttons): against the default bank.</summary>
    public async Task<PostDraft> PaymentAsync(Payment pay, CancellationToken ct = default)
    {
        var p = new List<string>();
        var docType = pay.Kind switch { "invoice" => "invoice", "bill" => "bill", _ => "allowance" };
        var bank = await M("bank_default", p);
        var receipt = pay.Kind == "invoice";
        var memo = (receipt ? "تحصيل" : "سداد") + $" {pay.DocNo}" + (pay.Ref is null ? "" : $" · مرجع {pay.Ref}");
        var settle = await SettleAsync(docType, pay.DocId, pay.Amount, receipt, memo, p, ct);
        var lines = new List<LineInput>();
        if (receipt) { lines.Add(new(bank, pay.Amount, 0, memo, DocType: "payment", DocId: pay.Id, DocNo: pay.Ref)); lines.AddRange(settle); }
        else { lines.AddRange(settle); lines.Add(new(bank, 0, pay.Amount, memo, DocType: "payment", DocId: pay.Id, DocNo: pay.Ref)); }
        return new("payment", pay.Id, "record", pay.DocNo, pay.Date, memo, lines, p);
    }

    /// <summary>
    /// A posted voucher. Receipt: Dr bank · Cr each settled document · Cr customer advances (unallocated). Payment: Dr each document (or the expense)
    /// · Dr prepayment (unallocated) · Cr bank. Transfer: Dr the receiving account · Cr the paying one.
    /// </summary>
    public async Task<PostDraft> VoucherAsync(Voucher v, CancellationToken ct = default)
    {
        var p = new List<string>(); var lines = new List<LineInput>();
        var bank = await db.BankAccounts.AsNoTracking().FirstOrDefaultAsync(b => b.Id == v.BankAccountId, ct);
        if (bank is null) { p.Add("الحساب البنكي غير موجود."); return new("voucher", v.Id, "post", v.No, v.Date, v.Memo ?? "", lines, p); }
        var memo = (v.Kind switch { VoucherKind.Receipt => "سند قبض", VoucherKind.Payment => "سند صرف", _ => "تحويل" }) + $" {v.No} · {v.PartyName}" + (v.Ref is null ? "" : $" · مرجع {v.Ref}");
        var party = new LineInput(Guid.Empty, 0, 0, memo, v.PartyKind == PartyKind.Customer ? v.PartyId : null, v.PartyKind == PartyKind.Carrier ? v.PartyId : null,
            v.PartyKind == PartyKind.Driver ? v.PartyId : null, v.PartyKind is PartyKind.Supplier or PartyKind.Other ? v.PartyName : null, v.VehicleId, v.TripId, v.ContractId, DocType: "voucher", DocId: v.Id, DocNo: v.No);
        var now = v.Allocations.Where(a => !a.Later).ToList();
        var allocated = now.Sum(a => a.Amount);
        var rest = v.Amount - allocated;
        switch (v.Kind)
        {
            case VoucherKind.Transfer:
                var to = await db.BankAccounts.AsNoTracking().FirstOrDefaultAsync(b => b.Id == v.ToBankAccountId, ct);
                if (to is null) { p.Add("الحساب المحوَّل إليه غير موجود."); break; }
                lines.Add(new(to.AccountId, v.Amount, 0, memo + $" · إلى {to.Name}", DocType: "voucher", DocId: v.Id, DocNo: v.No));
                lines.Add(new(bank.AccountId, 0, v.Amount, memo + $" · من {bank.Name}", DocType: "voucher", DocId: v.Id, DocNo: v.No));
                break;
            case VoucherKind.Receipt:
                lines.Add(new(bank.AccountId, v.Amount, 0, memo, DocType: "voucher", DocId: v.Id, DocNo: v.No));
                foreach (var a in now) lines.AddRange(await SettleAsync(a.DocType, a.DocId, a.Amount, true, $"{memo} · {a.DocNo}", p, ct));
                if (rest > 0)
                {
                    if (v.PartyKind == PartyKind.Customer) lines.Add(party with { AccountId = await M("customer_advances", p), Credit = rest, Memo = memo + " · دفعة مقدمة غير مخصصة" });
                    else if (v.ExpenseAccountId is { } acc) lines.Add(party with { AccountId = acc, Credit = rest });
                    else p.Add("حدّد الحساب المقابل للقبض من غير العملاء.");
                }
                break;
            case VoucherKind.Payment:
                foreach (var a in now) lines.AddRange(await SettleAsync(a.DocType, a.DocId, a.Amount, false, $"{memo} · {a.DocNo}", p, ct));
                if (rest > 0)
                {
                    if (v.ExpenseAccountId is { } acc) lines.Add(party with { AccountId = acc, Debit = rest });
                    else if (v.PartyKind is PartyKind.Carrier or PartyKind.Supplier) lines.Add(party with { AccountId = await M("supplier_advances", p), Debit = rest, Memo = memo + " · دفعة مقدمة غير مخصصة" });
                    else if (v.PartyKind == PartyKind.Driver) lines.Add(party with { AccountId = await M("employee_advances", p), Debit = rest, Memo = memo + " · سلفة" });
                    else p.Add("حدّد حساب المصروف أو خصص السند لمستندات.");
                }
                lines.Add(new(bank.AccountId, 0, v.Amount, memo, DocType: "voucher", DocId: v.Id, DocNo: v.No));
                break;
        }
        return new("voucher", v.Id, "post", v.No, v.Date, memo, lines, p);
    }

    /// <summary>An advance used later on a document: Dr customer advances · Cr AR (receipt), or Dr AP · Cr prepayment (payment).</summary>
    public async Task<PostDraft> AllocationAsync(VoucherAllocation al, Voucher v, CancellationToken ct = default)
    {
        var p = new List<string>();
        var receipt = v.Kind == VoucherKind.Receipt;
        var memo = $"تخصيص {(receipt ? "دفعة مقدمة" : "دفعة مقدمة للمورد")} من {v.No} على {al.DocNo}";
        var settle = await SettleAsync(al.DocType, al.DocId, al.Amount, receipt, memo, p, ct);
        var key = receipt ? "customer_advances" : v.PartyKind == PartyKind.Driver ? "employee_advances" : "supplier_advances";
        var adv = new LineInput(await M(key, p), receipt ? al.Amount : 0, receipt ? 0 : al.Amount, memo, v.PartyKind == PartyKind.Customer ? v.PartyId : null,
            v.PartyKind == PartyKind.Carrier ? v.PartyId : null, v.PartyKind == PartyKind.Driver ? v.PartyId : null, v.PartyKind is PartyKind.Supplier or PartyKind.Other ? v.PartyName : null,
            DocType: "voucher", DocId: v.Id, DocNo: v.No);
        var lines = receipt ? new List<LineInput> { adv }.Concat(settle).ToList() : settle.Append(adv).ToList();
        return new("allocation", al.Id, "post", v.No, al.Date, memo, lines, p);
    }


    // ───────── the stable seam for other modules (payroll, purchasing, warehouses): IPostingService ─────────

    /// <summary>Resolves a request's lines (a mapping role such as "cost_other", or an account code) and posts it like any engine rule.</summary>
    public async Task<PostDraft> DraftAsync(PostingRequest r, CancellationToken ct = default)
    {
        var p = new List<string>(); var lines = new List<LineInput>();
        var accounts = await Books.AccountsAsync(ct);
        foreach (var l in r.Lines)
        {
            Guid id;
            if (!string.IsNullOrWhiteSpace(l.Role)) id = await M(l.Role, p);
            else if (!string.IsNullOrWhiteSpace(l.AccountCode) && accounts.Values.FirstOrDefault(x => x.Code == l.AccountCode) is { } x) id = x.Id;
            else { p.Add($"السطر «{l.Memo}»: حدد دور الحساب أو رمزه (الرمز {l.AccountCode} غير موجود)."); continue; }
            lines.Add(new LineInput(id, JournalRules.R(l.Debit), JournalRules.R(l.Credit), l.Memo, l.CustomerId, l.CarrierId, l.DriverId, l.PartyName, l.VehicleId, l.TripId, l.ContractId, l.EquipmentId,
                l.DocType, l.DocId, l.DocNo, l.TaxCode, Department: l.Department, Branch: l.Branch));
        }
        if (string.IsNullOrWhiteSpace(r.SourceType) || r.SourceType.Length > 40) p.Add("نوع المصدر مطلوب (حتى 40 حرفًا).");
        if (string.IsNullOrWhiteSpace(r.Event) || r.Event.Length > 60) p.Add("الحدث مطلوب (حتى 60 حرفًا).");
        return new PostDraft(r.SourceType, r.SourceId, r.Event, r.SourceNo, r.Date, r.Memo, lines, p);
    }

    async Task<PostingResult> IPostingService.PostAsync(Actor a, PostingRequest r, CancellationToken ct)
    {
        if (!await Books.OnAsync(ct)) return new PostingResult(PostingOutcome.AccountingOff, null, null);
        var before = await ExistingAsync(r.SourceType, r.SourceId, r.Event, ct);
        if (before != null) return new PostingResult(PostingOutcome.AlreadyPosted, before.Id, before.No);
        var e = await PostAsync(a, await DraftAsync(r, ct), r.Auto, ct);
        return e is null ? new PostingResult(PostingOutcome.Skipped, null, null) : new PostingResult(PostingOutcome.Posted, e.Id, e.No);
    }

    async Task<PostingResult> IPostingService.ReverseAsync(Actor a, string sourceType, Guid sourceId, string ev, string reason, CancellationToken ct)
    {
        var e = await ExistingAsync(sourceType, sourceId, ev, ct);
        if (e is null) return new PostingResult(PostingOutcome.Skipped, null, null);
        if (await db.JournalEntries.FirstOrDefaultAsync(x => x.ReversalOfId == e.Id, ct) is { } done) return new PostingResult(PostingOutcome.AlreadyPosted, done.Id, done.No);
        var r = await Journal.ReverseSystemAsync(a, e, null, reason, ct);
        return new PostingResult(PostingOutcome.Posted, r.Id, r.No);
    }

    async Task<PostingResult?> IPostingService.FindAsync(string sourceType, Guid sourceId, string ev, CancellationToken ct) =>
        await ExistingAsync(sourceType, sourceId, ev, ct) is { } e ? new PostingResult(PostingOutcome.AlreadyPosted, e.Id, e.No) : null;

    // ───────── posting ─────────

    public async Task<JournalEntry?> ExistingAsync(string type, Guid id, string ev, CancellationToken ct = default) =>
        db.JournalEntries.Local.FirstOrDefault(e => e.SourceType == type && e.SourceId == id && e.SourceEvent == ev)
        ?? await db.JournalEntries.FirstOrDefaultAsync(e => e.SourceType == type && e.SourceId == id && e.SourceEvent == ev, ct);

    /// <summary>
    /// Posts a draft (adds the entry to the context; the caller's SaveChanges writes it with its document). Auto = a hook of a business operation:
    /// nothing happens when accounting is off, auto-posting is off or the document is history. An event already posted returns its entry.
    /// </summary>
    public async Task<JournalEntry?> PostAsync(Actor a, PostDraft d, bool auto, CancellationToken ct = default)
    {
        if (!await Books.OnAsync(ct)) { if (auto) return null; await Books.RequireAsync(ct); }
        var s = (await Books.SettingsAsync(ct))!;
        if (await ExistingAsync(d.SourceType, d.SourceId, d.Event, ct) is { } done) return done;
        if (auto && (!s.AutoPost || d.Date < s.PostingFrom)) return null;
        if (!auto && d.Date < s.PostingFrom) throw new DomainException($"المستند {d.SourceNo} بتاريخ {d.Date:yyyy-MM-dd} قبل بداية الترحيل ({s.PostingFrom:yyyy-MM-dd}): تغطيه الأرصدة الافتتاحية، فلا يُرحّل حتى لا يتكرر.");
        if (d.Problems.Count > 0) throw new DomainException(string.Join(" ", d.Problems.Distinct()));
        var lines = d.Lines.Where(l => l.Debit != 0 || l.Credit != 0).ToList();
        var e = await Journal.NewAsync(a, d.Date, d.Memo, lines, JournalKind.System, ct);
        (e.SourceType, e.SourceId, e.SourceEvent, e.SourceNo) = (d.SourceType, d.SourceId, d.Event, d.SourceNo);
        await Journal.PostAsync(a, e, true, ct);
        db.JournalEntries.Add(e);
        return e;
    }

    public async Task<JournalEntry?> OnInvoiceIssuedAsync(Actor a, Invoice inv, CancellationToken ct = default)
    {
        if (!await Books.OnAsync(ct)) return null;
        var d = await InvoiceAsync(inv, ct);
        var e = await PostAsync(a, d, true, ct);
        // the advance recovered from a certificate invoice settles that much of it (a «payment» of the invoice by the advance)
        if (e != null && inv.CertificateId != null && inv.ContractId is { } kid && await db.ContractFinance.AsNoTracking().FirstOrDefaultAsync(f => f.ContractId == kid, ct) is { } fin)
        {
            var recovered = d.Lines.Where(l => l.Memo == "استرداد الدفعة المقدمة من الفاتورة").Sum(l => l.Credit);
            if (recovered > 0) db.Payments.Add(new Payment { Kind = "invoice", DocId = inv.Id, DocNo = inv.No, Amount = recovered, Date = d.Date, Method = "advance", Note = "استرداد الدفعة المقدمة", CreatedBy = a.UserId });
        }
        return e;
    }

    public async Task OnBillApprovedAsync(Actor a, CarrierBill b, CancellationToken ct = default) { if (await Books.OnAsync(ct)) await PostAsync(a, await BillAsync(b, ct), true, ct); }
    public async Task OnAllowanceApprovedAsync(Actor a, DriverAllowance x, CancellationToken ct = default) { if (await Books.OnAsync(ct)) await PostAsync(a, await AllowanceAsync(x, ct), true, ct); }
    public async Task OnChargeApprovedAsync(Actor a, TripCharge c, CancellationToken ct = default) { if (await Books.OnAsync(ct)) await PostAsync(a, await ChargeAsync(c, ct), true, ct); }
    public async Task OnPaymentAsync(Actor a, Payment pay, CancellationToken ct = default) { if (await Books.OnAsync(ct)) await PostAsync(a, await PaymentAsync(pay, ct), true, ct); }

    /// <summary>Documents eligible for posting in a period, each with the entry it would make (preview / backfill). History is listed, never posted.</summary>
    public async Task<List<(PostDraft Draft, string Kind, bool Posted, bool History)>> PendingAsync(DateOnly from, DateOnly to, CancellationToken ct = default)
    {
        var s = await Books.RequireAsync(ct);
        var (fs, te) = KsaPeriod.Bounds(from, to);
        var list = new List<PostDraft>();
        var kinds = new Dictionary<string, string>();
        void Add(PostDraft d, string kind) { list.Add(d); kinds[d.Key] = kind; }
        foreach (var i in await db.Invoices.Include(x => x.Lines).Where(x => x.Status == InvoiceStatus.Issued && x.IssuedAt >= fs && x.IssuedAt < te).ToListAsync(ct)) Add(await InvoiceAsync(i, ct), "فاتورة عميل");
        foreach (var n in await db.CustomerNotes.Where(x => x.Status == NoteStatus.Issued && x.Date >= from && x.Date <= to).ToListAsync(ct)) Add(await NoteAsync(n, ct), n.Kind == NoteKind.Credit ? "إشعار دائن" : "إشعار مدين");
        foreach (var b in await db.CarrierBills.Include(x => x.Lines).Where(x => x.Status == BillStatus.Approved && x.Date >= from && x.Date <= to).ToListAsync(ct)) Add(await BillAsync(b, ct), b.CarrierId != null ? "فاتورة ناقل" : "فاتورة مورد");
        foreach (var x in await db.DriverAllowances.Where(x => x.Status == ApprovalState.Approved && x.DecidedAt >= fs && x.DecidedAt < te).ToListAsync(ct)) Add(await AllowanceAsync(x, ct), "رد سائق");
        foreach (var c in await db.TripCharges.Where(x => x.Status == ApprovalState.Approved && x.DecidedAt >= fs && x.DecidedAt < te).ToListAsync(ct)) Add(await ChargeAsync(c, ct), "رسوم رحلة معتمدة");
        foreach (var c in await db.OperatingCosts.Where(x => x.At >= fs && x.At < te).ToListAsync(ct)) Add(await CostAsync(c, ct), "تكلفة تشغيل (تحتاج اعتماد المالية)");
        var viaVoucher = db.VoucherAllocations.Where(a => a.PaymentId != null).Select(a => a.PaymentId!.Value);
        foreach (var pay in await db.Payments.Where(x => x.Date >= from && x.Date <= to && x.Method != "advance" && !viaVoucher.Contains(x.Id)).ToListAsync(ct)) Add(await PaymentAsync(pay, ct), pay.Kind == "invoice" ? "تحصيل" : "سداد");
        var keys = list.Select(d => d.SourceId).ToList();
        var posted = (await db.JournalEntries.Where(e => e.SourceId != null && keys.Contains(e.SourceId.Value)).Select(e => new { e.SourceType, e.SourceId, e.SourceEvent }).ToListAsync(ct))
            .Select(e => $"{e.SourceType}:{e.SourceId}:{e.SourceEvent}").ToHashSet();
        return list.Select(d => (d, kinds[d.Key], posted.Contains(d.Key), d.Date < s.PostingFrom)).OrderBy(x => x.d.Date).ToList();
    }

    /// <summary>Rebuilds the draft of a source (backfill posting by hand).</summary>
    public async Task<PostDraft> BuildAsync(string type, Guid id, CancellationToken ct = default) => type switch
    {
        "invoice" => await InvoiceAsync(await db.Invoices.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id && x.Status == InvoiceStatus.Issued, ct) ?? throw new NotFoundException("الفاتورة الصادرة"), ct),
        "note" => await NoteAsync(await db.CustomerNotes.FirstOrDefaultAsync(x => x.Id == id && x.Status == NoteStatus.Issued, ct) ?? throw new NotFoundException("الإشعار الصادر"), ct),
        "bill" => await BillAsync(await db.CarrierBills.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id && x.Status == BillStatus.Approved, ct) ?? throw new NotFoundException("الفاتورة المعتمدة"), ct),
        "allowance" => await AllowanceAsync(await db.DriverAllowances.FirstOrDefaultAsync(x => x.Id == id && x.Status == ApprovalState.Approved, ct) ?? throw new NotFoundException("الرد المعتمد"), ct),
        "charge" => await ChargeAsync(await db.TripCharges.FirstOrDefaultAsync(x => x.Id == id && x.Status == ApprovalState.Approved, ct) ?? throw new NotFoundException("الرسوم المعتمدة"), ct),
        "cost" => await CostAsync(await db.OperatingCosts.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("التكلفة"), ct),
        "payment" => await PaymentAsync(await db.Payments.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("الدفعة"), ct),
        _ => throw new DomainException("نوع مصدر غير معروف."),
    };

    /// <summary>Lines of a draft with account codes and names, for the preview screens.</summary>
    public async Task<object> ViewAsync(PostDraft d, CancellationToken ct = default)
    {
        var acc = await Books.AccountsAsync(ct);
        return new
        {
            sourceType = d.SourceType, sourceId = d.SourceId, @event = d.Event, sourceNo = d.SourceNo, date = d.Date, memo = d.Memo, problems = d.Problems,
            debit = d.Lines.Sum(l => l.Debit), credit = d.Lines.Sum(l => l.Credit),
            lines = d.Lines.Where(l => l.Debit != 0 || l.Credit != 0).Select(l => new { accountId = l.AccountId, code = acc.GetValueOrDefault(l.AccountId)?.Code, name = acc.GetValueOrDefault(l.AccountId)?.Name, l.Debit, l.Credit, l.Memo }),
        };
    }
}

/// <summary>«تهيئة المحاسبة»: the default chart, the current fiscal year, the mappings, tax codes and a cash box and a bank account. Once per company.</summary>
public static class AcctSetup
{
    public static async Task<AcctSettings> InitializeAsync(FuelUpDb db, Actor a, DateOnly postingFrom, int yearStartMonth = 1, CancellationToken ct = default)
    {
        if (await db.AcctSettings.AnyAsync(ct)) throw new DomainException("المحاسبة مهيأة لشركتك من قبل.");
        var byCode = new Dictionary<string, Account>();
        foreach (var x in AcctDefaults.Chart)
        {
            var parent = x.Parent is null ? null : byCode[x.Parent];
            var acc = new Account { Code = x.Code, Name = x.Name, Type = x.Type, Normal = x.Normal ?? JournalRules.NormalOf(x.Type), ParentId = parent?.Id, Level = parent is null ? 1 : parent.Level + 1,
                IsPostable = x.Postable, Control = x.Control, System = true };
            byCode[x.Code] = acc; db.Accounts.Add(acc);
        }
        foreach (var (key, code, _) in AcctDefaults.Mappings) db.AcctMappings.Add(new AcctMapping { Key = key, AccountId = byCode[code].Id });
        foreach (var t in AcctDefaults.Taxes) db.TaxCodes.Add(new TaxCode { Code = t.Code, Name = t.Name, Rate = t.Rate, Category = t.Cat, Direction = t.Dir, Box = VatRules.BoxOf(t.Cat, t.Dir == "Sales") });
        db.BankAccounts.Add(new BankAccount { Name = "الصندوق الرئيسي", Kind = "Cash", AccountId = byCode["1101"].Id });
        db.BankAccounts.Add(new BankAccount { Name = "البنك — الحساب الجاري", Kind = "Bank", BankName = "البنك", AccountId = byCode["1102"].Id, IsDefault = true });
        db.BankAccounts.Add(new BankAccount { Name = "حافظة الشيكات الواردة", Kind = "Cheques", AccountId = byCode["1105"].Id });
        db.BankAccounts.Add(new BankAccount { Name = "الشيكات الصادرة المؤجلة", Kind = "Cheques", AccountId = byCode["2180"].Id });
        var start = new DateOnly(postingFrom.Month >= yearStartMonth ? postingFrom.Year : postingFrom.Year - 1, yearStartMonth, 1);
        AcctBooks.CreateYear(db, start);
        var s = new AcctSettings { InitializedBy = a.UserId, PostingFrom = postingFrom };
        db.AcctSettings.Add(s);
        return s;
    }
}

// ───────── the posting seam (docs/ACCOUNTING.md §واجهة الترحيل) ─────────

/// <summary>One line of a posting request. Give the account either by <see cref="Role"/> (a key of «ربط الحسابات», e.g. "cost_other", "ap_suppliers",
/// "inventory_parts" — the company can re-point it) or by <see cref="AccountCode"/>. Lines on control accounts (AR / AP / driver dues / advances) need a party.</summary>
public record LedgerLine(string? Role, string? AccountCode, decimal Debit, decimal Credit, string? Memo = null, Guid? CustomerId = null, Guid? CarrierId = null, Guid? DriverId = null,
    string? PartyName = null, Guid? VehicleId = null, Guid? TripId = null, Guid? ContractId = null, Guid? EquipmentId = null, string? DocType = null, Guid? DocId = null, string? DocNo = null,
    string? TaxCode = null, string? Department = null, string? Branch = null);

/// <summary>A business event to post. (SourceType, SourceId, Event) is the idempotency key: posting it again returns the first entry.
/// Auto = true: silently skipped when accounting is off, auto-posting is off or the date is before «بداية الترحيل» (use it from business operations).</summary>
public record PostingRequest(string SourceType, Guid SourceId, string Event, string SourceNo, DateOnly Date, string Memo, IReadOnlyList<LedgerLine> Lines, bool Auto = true);

public enum PostingOutcome { Posted, AlreadyPosted, Skipped, AccountingOff }
public record PostingResult(PostingOutcome Outcome, Guid? EntryId, string? EntryNo);

/// <summary>
/// The stable posting seam for other modules (payroll, purchasing / GRN, warehouses). Call it inside the business operation, before its SaveChanges:
/// the entry is added to the same DbContext and written with the document (one transaction). Unbalanced lines, unknown roles, closed periods
/// throw <see cref="DomainException"/> (HTTP 400), which rolls back the operation too.
/// </summary>
public interface IPostingService
{
    Task<PostingResult> PostAsync(Actor a, PostingRequest request, CancellationToken ct = default);
    /// <summary>Reverses the entry of an event (a cancelled document) with a linked reversal entry; idempotent.</summary>
    Task<PostingResult> ReverseAsync(Actor a, string sourceType, Guid sourceId, string ev, string reason, CancellationToken ct = default);
    Task<PostingResult?> FindAsync(string sourceType, Guid sourceId, string ev, CancellationToken ct = default);
}
