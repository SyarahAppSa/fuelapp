using System.Globalization;

namespace FuelUp.Zatca;

/// <summary>
/// The three Fatoora platforms: the developer portal (sandbox, documented test OTP), the simulation (pre-production, real OTP from the simulation
/// portal, real taxpayer data) and the production core. Each unit (EGS) is onboarded on exactly one of them.
/// </summary>
public enum ZatcaEnvironment { DeveloperPortal, Simulation, Production }

/// <summary>UNTDID 1001 document type code: tax invoice 388, credit note 381, debit note 383 (ZATCA uses the Invoice root for all three).</summary>
public enum EDocKind { Invoice = 388, CreditNote = 381, DebitNote = 383 }

public static class ZatcaEnvironments
{
    public static string BaseUrl(ZatcaEnvironment e) => e switch
    {
        ZatcaEnvironment.DeveloperPortal => "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal",
        ZatcaEnvironment.Simulation => "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation",
        _ => "https://gw-fatoora.zatca.gov.sa/e-invoicing/core",
    };

    /// <summary>Certificate template name requested in the CSR (extension 1.3.6.1.4.1.311.20.2), per platform.</summary>
    public static string TemplateName(ZatcaEnvironment e) => e switch
    {
        ZatcaEnvironment.DeveloperPortal => "TSTZATCA-Code-Signing",
        ZatcaEnvironment.Simulation => "PREZATCA-Code-Signing",
        _ => "ZATCA-Code-Signing",
    };

    public static string Label(ZatcaEnvironment e) => e switch
    {
        ZatcaEnvironment.DeveloperPortal => "بيئة المطورين (اختبار)",
        ZatcaEnvironment.Simulation => "بيئة المحاكاة",
        _ => "بيئة الإنتاج",
    };

    public static string KindLabel(EDocKind k, bool simplified) => (k, simplified) switch
    {
        (EDocKind.Invoice, false) => "فاتورة ضريبية",
        (EDocKind.Invoice, true) => "فاتورة ضريبية مبسطة",
        (EDocKind.CreditNote, false) => "إشعار دائن",
        (EDocKind.CreditNote, true) => "إشعار دائن مبسط",
        (EDocKind.DebitNote, false) => "إشعار مدين",
        _ => "إشعار مدين مبسط",
    };
}

/// <summary>A national address as ZATCA asks for it (KSA-specific BR-KSA-08/09/37/66/67).</summary>
public sealed record ZAddress(string Street, string BuildingNo, string District, string City, string PostalCode, string? AdditionalNo = null, string Country = "SA");

/// <summary>
/// A party of the document. Seller: legal name, VAT number (15 digits, 3…3), another identifier with its scheme (CRN, MOM, MLS, 700, SAG, OTH)
/// and its address. Buyer of a standard invoice: legal name, address and VAT number or another identifier (TIN, CRN, MOM, MLS, 700, SAG, NAT, GCC, IQA, PAS, OTH).
/// </summary>
public sealed record ZParty(string Name, string? VatNumber, string? IdScheme, string? IdValue, ZAddress? Address);

/// <summary>A line: quantity × net price, the VAT category (S standard, Z zero rated, E exempt, O out of scope) and its rate (0.15 = 15 %).</summary>
public sealed record ZLine(string Name, decimal Qty, decimal UnitPrice, string TaxCategory = "S", decimal TaxRate = 0.15m, string UnitCode = "PCE",
    string? ExemptionCode = null, string? ExemptionReason = null);

/// <summary>A document-level allowance (discount), taxed in its own category.</summary>
public sealed record ZAllowance(decimal Amount, string Reason, string TaxCategory = "S", decimal TaxRate = 0.15m, string? ExemptionCode = null, string? ExemptionReason = null);

/// <summary>Everything the XML needs. ICV / PIH / UUID come from the unit's chain; nothing here is read from a database.</summary>
public sealed class ZDocument
{
    public required string Number { get; init; }
    public required Guid Uuid { get; init; }
    /// <summary>Issue date and time in Saudi local time (KSA-25/26).</summary>
    public required DateTime IssuedLocal { get; init; }
    /// <summary>KSA-5 supply date (required on standard tax invoices); KSA-24 supply end date.</summary>
    public DateOnly? SupplyDate { get; init; }
    public DateOnly? SupplyEndDate { get; init; }
    public EDocKind Kind { get; init; } = EDocKind.Invoice;
    public bool Simplified { get; init; }
    public string Currency { get; init; } = "SAR";
    public required ZParty Seller { get; init; }
    public ZParty? Buyer { get; init; }
    public required IReadOnlyList<ZLine> Lines { get; init; }
    public IReadOnlyList<ZAllowance> Allowances { get; init; } = [];
    /// <summary>Advance payments already received and deducted from the payable amount (BT-113).</summary>
    public decimal Prepaid { get; init; }
    /// <summary>UNTDID 4461: 10 cash, 30 credit transfer, 42 bank account, 48 bank card, 1 instrument not defined.</summary>
    public string PaymentMeansCode { get; init; } = "30";
    /// <summary>Credit / debit notes: the original invoice (BillingReference, BR-KSA-56) and the reason (KSA-10, BR-KSA-17).</summary>
    public string? BillingReference { get; init; }
    public string? Reason { get; init; }
    public string? Note { get; init; }
    public required long Icv { get; init; }
    public required string Pih { get; init; }

    /// <summary>KSA-2 invoice transaction code: 01 standard / 02 simplified, then third party, nominal, export, summary, self-billed flags.</summary>
    public string TransactionCode => Simplified ? "0200000" : "0100000";
}

/// <summary>Monetary totals of a document per the ZATCA rounding rules (2 decimals, half away from zero, tax per category on its taxable amount).</summary>
public sealed record ZTotals(decimal LineExtension, decimal AllowanceTotal, decimal TaxExclusive, decimal Tax, decimal TaxInclusive, decimal Prepaid, decimal Payable,
    IReadOnlyList<ZTaxGroup> Groups, IReadOnlyList<(decimal Net, decimal Tax)> LineAmounts);

public sealed record ZTaxGroup(string Category, decimal Rate, string? ExemptionCode, string? ExemptionReason, decimal Taxable, decimal Tax);

public static class ZatcaMath
{
    public static decimal R(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

    public static ZTotals Totals(ZDocument d)
    {
        var lines = d.Lines.Select(l => { var net = R(l.Qty * l.UnitPrice); return (net, R(net * l.TaxRate)); }).ToList();
        // one VAT breakdown per category and rate (BR-S-08, BR-Z-08, BR-E-08, BR-O-08); the exemption reason is the first one given for it
        var keys = d.Lines.Select(l => (Cat: l.TaxCategory, Rate: l.TaxRate, Code: l.ExemptionCode, Text: l.ExemptionReason))
            .Concat(d.Allowances.Select(a => (Cat: a.TaxCategory, Rate: a.TaxRate, Code: a.ExemptionCode, Text: a.ExemptionReason)))
            .GroupBy(k => (k.Cat, k.Rate)).Select(g => g.First()).ToList();
        var groups = keys.Select(k =>
        {
            var taxable = R(d.Lines.Select((l, i) => (l, i)).Where(x => x.l.TaxCategory == k.Cat && x.l.TaxRate == k.Rate).Sum(x => lines[x.i].net)
                            - d.Allowances.Where(a => a.TaxCategory == k.Cat && a.TaxRate == k.Rate).Sum(a => R(a.Amount)));
            return new ZTaxGroup(k.Cat, k.Rate, k.Code, k.Text, taxable, R(taxable * k.Rate));
        }).ToList();
        var lineExt = R(lines.Sum(x => x.net));
        var allow = R(d.Allowances.Sum(a => R(a.Amount)));
        var excl = lineExt - allow;
        var tax = R(groups.Sum(g => g.Tax));
        var incl = excl + tax;
        return new ZTotals(lineExt, allow, excl, tax, incl, R(d.Prepaid), incl - R(d.Prepaid), groups, lines);
    }

    public static string Amt(decimal v) => R(v).ToString("0.00", CultureInfo.InvariantCulture);
    public static string Qty(decimal v) => v.ToString("0.######", CultureInfo.InvariantCulture);
    public static string Price(decimal v) => v.ToString("0.00##", CultureInfo.InvariantCulture);
    public static string Pct(decimal rate) => (rate * 100).ToString("0.00", CultureInfo.InvariantCulture);
}
