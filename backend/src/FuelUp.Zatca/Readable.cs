using System.Globalization;
using System.Xml;

namespace FuelUp.Zatca;

/// <summary>
/// The human-readable content of an e-invoice XML (stamped or cleared): what the customer's PDF copy shows, read from the legal document itself
/// so the copy can never differ from what the platform holds.
/// </summary>
public sealed class ReadableInvoice
{
    public string Number { get; init; } = "";
    public string Uuid { get; init; } = "";
    public string IssueDate { get; init; } = "";
    public string IssueTime { get; init; } = "";
    public EDocKind Kind { get; init; }
    public bool Simplified { get; init; }
    public string? SupplyDate { get; init; }
    public string? BillingReference { get; init; }
    public string? Reason { get; init; }
    public string Icv { get; init; } = "";
    public ZParty Seller { get; init; } = new("", null, null, null, null);
    public ZParty? Buyer { get; init; }
    public List<(string Name, decimal Qty, decimal Price, decimal Net, string Category, decimal? Percent, decimal Tax)> Lines { get; init; } = [];
    public decimal LineExtension { get; init; }
    public decimal Allowance { get; init; }
    public decimal TaxExclusive { get; init; }
    public decimal Tax { get; init; }
    public decimal TaxInclusive { get; init; }
    public decimal Prepaid { get; init; }
    public decimal Payable { get; init; }
    public string? Qr { get; init; }
    public string Title => ZatcaEnvironments.KindLabel(Kind, Simplified);

    public static ReadableInvoice Parse(string xml)
    {
        var doc = ZatcaStamp.Load(xml); var ns = UblWriter.Ns(doc);
        string? S(string xp, XmlNode? at = null) => (at ?? doc).SelectSingleNode(xp, ns)?.InnerText;
        decimal D(string xp, XmlNode? at = null) => decimal.TryParse(S(xp, at), NumberStyles.Number, CultureInfo.InvariantCulture, out var v) ? v : 0;
        ZParty? Party(string path)
        {
            var p = doc.SelectSingleNode(path + "/cac:Party", ns);
            if (p is null) return null;
            var name = S("cac:PartyLegalEntity/cbc:RegistrationName", p) ?? "";
            var a = p.SelectSingleNode("cac:PostalAddress", ns);
            var addr = a is null ? null : new ZAddress(S("cbc:StreetName", a) ?? "", S("cbc:BuildingNumber", a) ?? "", S("cbc:CitySubdivisionName", a) ?? "", S("cbc:CityName", a) ?? "",
                S("cbc:PostalZone", a) ?? "", S("cbc:PlotIdentification", a), S("cac:Country/cbc:IdentificationCode", a) ?? "SA");
            var id = p.SelectSingleNode("cac:PartyIdentification/cbc:ID", ns);
            return name.Length == 0 && addr is null ? null : new ZParty(name, S("cac:PartyTaxScheme/cbc:CompanyID", p), id?.Attributes?["schemeID"]?.Value, id?.InnerText, addr);
        }
        var type = doc.SelectSingleNode("/inv:Invoice/cbc:InvoiceTypeCode", ns);
        var lines = new List<(string, decimal, decimal, decimal, string, decimal?, decimal)>();
        foreach (XmlNode l in doc.SelectNodes("/inv:Invoice/cac:InvoiceLine", ns)!)
        {
            var pct = S("cac:Item/cac:ClassifiedTaxCategory/cbc:Percent", l);
            lines.Add((S("cac:Item/cbc:Name", l) ?? "", D("cbc:InvoicedQuantity", l), D("cac:Price/cbc:PriceAmount", l), D("cbc:LineExtensionAmount", l),
                S("cac:Item/cac:ClassifiedTaxCategory/cbc:ID", l) ?? "", pct is null ? null : decimal.Parse(pct, CultureInfo.InvariantCulture), D("cac:TaxTotal/cbc:TaxAmount", l)));
        }
        return new ReadableInvoice
        {
            Number = S("/inv:Invoice/cbc:ID") ?? "", Uuid = S("/inv:Invoice/cbc:UUID") ?? "", IssueDate = S("/inv:Invoice/cbc:IssueDate") ?? "", IssueTime = S("/inv:Invoice/cbc:IssueTime") ?? "",
            Kind = (EDocKind)int.Parse(type?.InnerText ?? "388", CultureInfo.InvariantCulture), Simplified = type?.Attributes?["name"]?.Value.StartsWith("02") == true,
            SupplyDate = S("/inv:Invoice/cac:Delivery/cbc:ActualDeliveryDate"), BillingReference = S("/inv:Invoice/cac:BillingReference/cac:InvoiceDocumentReference/cbc:ID"),
            Reason = S("/inv:Invoice/cac:PaymentMeans/cbc:InstructionNote"), Icv = S("/inv:Invoice/cac:AdditionalDocumentReference[cbc:ID='ICV']/cbc:UUID") ?? "",
            Seller = Party("/inv:Invoice/cac:AccountingSupplierParty") ?? new ZParty("", null, null, null, null), Buyer = Party("/inv:Invoice/cac:AccountingCustomerParty"),
            Lines = lines, LineExtension = D("/inv:Invoice/cac:LegalMonetaryTotal/cbc:LineExtensionAmount"), Allowance = D("/inv:Invoice/cac:LegalMonetaryTotal/cbc:AllowanceTotalAmount"),
            TaxExclusive = D("/inv:Invoice/cac:LegalMonetaryTotal/cbc:TaxExclusiveAmount"), Tax = D("/inv:Invoice/cac:TaxTotal[cac:TaxSubtotal]/cbc:TaxAmount"),
            TaxInclusive = D("/inv:Invoice/cac:LegalMonetaryTotal/cbc:TaxInclusiveAmount"), Prepaid = D("/inv:Invoice/cac:LegalMonetaryTotal/cbc:PrepaidAmount"),
            Payable = D("/inv:Invoice/cac:LegalMonetaryTotal/cbc:PayableAmount"),
            Qr = S("/inv:Invoice/cac:AdditionalDocumentReference[cbc:ID='QR']/cac:Attachment/cbc:EmbeddedDocumentBinaryObject"),
        };
    }

    public static string AddressText(ZAddress? a) => a is null ? "" :
        string.Join("، ", new[] { $"{a.BuildingNo} {a.Street}".Trim(), a.District, a.City, a.PostalCode, a.AdditionalNo is { Length: > 0 } x ? $"الرقم الإضافي {x}" : null, a.Country == "SA" ? null : a.Country }
            .Where(s => !string.IsNullOrWhiteSpace(s)));
}
