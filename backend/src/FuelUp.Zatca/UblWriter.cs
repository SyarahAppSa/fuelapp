using System.Globalization;
using System.Text;
using System.Xml;
using static FuelUp.Zatca.ZatcaMath;

namespace FuelUp.Zatca;

/// <summary>
/// UBL 2.1 invoice XML per the ZATCA «XML Implementation Standard» (KSA profile reporting:1.0): tax invoice / simplified tax invoice and their
/// credit (381) and debit (383) notes, with the ICV and PIH references, the (static) cac:Signature and the seller / buyer parties.
/// The XML is written without indentation, so the canonical form hashed by the platform has no whitespace that a removed element could leave behind.
/// The cryptographic stamp (UBLExtensions) and the QR are added afterwards by <see cref="ZatcaStamp"/>.
/// </summary>
public static class UblWriter
{
    public const string NsInv = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
    public const string NsCac = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2";
    public const string NsCbc = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";
    public const string NsExt = "urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2";

    public static XmlDocument Build(ZDocument d)
    {
        var t = ZatcaMath.Totals(d);
        var sb = new StringBuilder();
        using (var w = XmlWriter.Create(sb, new XmlWriterSettings { Indent = false, OmitXmlDeclaration = true, Encoding = new UTF8Encoding(false) }))
        {
            w.WriteStartElement("", "Invoice", NsInv);
            w.WriteAttributeString("xmlns", "cac", null, NsCac);
            w.WriteAttributeString("xmlns", "cbc", null, NsCbc);
            w.WriteAttributeString("xmlns", "ext", null, NsExt);

            Cbc(w, "ProfileID", "reporting:1.0");
            Cbc(w, "ID", d.Number);
            Cbc(w, "UUID", d.Uuid.ToString());
            Cbc(w, "IssueDate", d.IssuedLocal.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
            Cbc(w, "IssueTime", d.IssuedLocal.ToString("HH:mm:ss", CultureInfo.InvariantCulture));
            Cbc(w, "InvoiceTypeCode", ((int)d.Kind).ToString(CultureInfo.InvariantCulture), ("name", d.TransactionCode));
            if (!string.IsNullOrWhiteSpace(d.Note)) Cbc(w, "Note", d.Note!, ("languageID", "ar"));
            Cbc(w, "DocumentCurrencyCode", d.Currency);
            Cbc(w, "TaxCurrencyCode", "SAR");
            if (d.Kind != EDocKind.Invoice)
            {
                Cac(w, "BillingReference");
                Cac(w, "InvoiceDocumentReference");
                Cbc(w, "ID", d.BillingReference ?? "");
                w.WriteEndElement(); w.WriteEndElement();
            }
            // KSA-16 invoice counter value
            Cac(w, "AdditionalDocumentReference"); Cbc(w, "ID", "ICV"); Cbc(w, "UUID", d.Icv.ToString(CultureInfo.InvariantCulture)); w.WriteEndElement();
            // KSA-13 previous invoice hash
            Cac(w, "AdditionalDocumentReference"); Cbc(w, "ID", "PIH");
            Cac(w, "Attachment"); Cbc(w, "EmbeddedDocumentBinaryObject", d.Pih, ("mimeCode", "text/plain")); w.WriteEndElement();
            w.WriteEndElement();
            // the QR reference (KSA-14) is inserted here by the stamp
            Cac(w, "Signature");
            Cbc(w, "ID", "urn:oasis:names:specification:ubl:signature:Invoice");
            Cbc(w, "SignatureMethod", "urn:oasis:names:specification:ubl:dsig:enveloped:xades");
            w.WriteEndElement();

            Cac(w, "AccountingSupplierParty"); Party(w, d.Seller, seller: true); w.WriteEndElement();
            Cac(w, "AccountingCustomerParty"); if (d.Buyer is { } b) Party(w, b, seller: false); else { Cac(w, "Party"); w.WriteEndElement(); } w.WriteEndElement();

            if (d.SupplyDate is { } sd)
            {
                Cac(w, "Delivery");
                Cbc(w, "ActualDeliveryDate", sd.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
                if (d.SupplyEndDate is { } se) Cbc(w, "LatestDeliveryDate", se.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
                w.WriteEndElement();
            }
            Cac(w, "PaymentMeans");
            Cbc(w, "PaymentMeansCode", d.PaymentMeansCode);
            if (d.Kind != EDocKind.Invoice) Cbc(w, "InstructionNote", d.Reason ?? "");
            w.WriteEndElement();

            foreach (var a in d.Allowances)
            {
                Cac(w, "AllowanceCharge");
                Cbc(w, "ChargeIndicator", "false");
                Cbc(w, "AllowanceChargeReason", a.Reason);
                Cbc(w, "Amount", Amt(a.Amount), ("currencyID", d.Currency));
                TaxCategory(w, a.TaxCategory, a.TaxRate, null, null, schemes: true);
                w.WriteEndElement();
            }

            // KSA: one TaxTotal with the tax amount in the tax currency (SAR), one with the breakdown
            Cac(w, "TaxTotal"); Cbc(w, "TaxAmount", Amt(t.Tax), ("currencyID", "SAR")); w.WriteEndElement();
            Cac(w, "TaxTotal");
            Cbc(w, "TaxAmount", Amt(t.Tax), ("currencyID", d.Currency));
            foreach (var g in t.Groups)
            {
                Cac(w, "TaxSubtotal");
                Cbc(w, "TaxableAmount", Amt(g.Taxable), ("currencyID", d.Currency));
                Cbc(w, "TaxAmount", Amt(g.Tax), ("currencyID", d.Currency));
                TaxCategory(w, g.Category, g.Rate, g.ExemptionCode, g.ExemptionReason, schemes: true);
                w.WriteEndElement();
            }
            w.WriteEndElement();

            Cac(w, "LegalMonetaryTotal");
            Cbc(w, "LineExtensionAmount", Amt(t.LineExtension), ("currencyID", d.Currency));
            Cbc(w, "TaxExclusiveAmount", Amt(t.TaxExclusive), ("currencyID", d.Currency));
            Cbc(w, "TaxInclusiveAmount", Amt(t.TaxInclusive), ("currencyID", d.Currency));
            Cbc(w, "AllowanceTotalAmount", Amt(t.AllowanceTotal), ("currencyID", d.Currency));
            Cbc(w, "PrepaidAmount", Amt(t.Prepaid), ("currencyID", d.Currency));
            Cbc(w, "PayableAmount", Amt(t.Payable), ("currencyID", d.Currency));
            w.WriteEndElement();

            for (var i = 0; i < d.Lines.Count; i++)
            {
                var l = d.Lines[i]; var (net, tax) = t.LineAmounts[i];
                Cac(w, "InvoiceLine");
                Cbc(w, "ID", (i + 1).ToString(CultureInfo.InvariantCulture));
                Cbc(w, "InvoicedQuantity", ZatcaMath.Qty(l.Qty), ("unitCode", l.UnitCode));
                Cbc(w, "LineExtensionAmount", Amt(net), ("currencyID", d.Currency));
                Cac(w, "TaxTotal");
                Cbc(w, "TaxAmount", Amt(tax), ("currencyID", d.Currency));
                Cbc(w, "RoundingAmount", Amt(net + tax), ("currencyID", d.Currency));
                w.WriteEndElement();
                Cac(w, "Item");
                Cbc(w, "Name", l.Name);
                Cac(w, "ClassifiedTaxCategory");
                Cbc(w, "ID", l.TaxCategory);
                if (l.TaxCategory != "O") Cbc(w, "Percent", Pct(l.TaxRate));
                Cac(w, "TaxScheme"); Cbc(w, "ID", "VAT"); w.WriteEndElement();
                w.WriteEndElement();
                w.WriteEndElement();
                Cac(w, "Price"); Cbc(w, "PriceAmount", ZatcaMath.Price(l.UnitPrice), ("currencyID", d.Currency)); w.WriteEndElement();
                w.WriteEndElement();
            }
            w.WriteEndElement();
        }
        var doc = new XmlDocument { PreserveWhitespace = true };
        doc.LoadXml(sb.ToString());
        return doc;
    }

    private static void Party(XmlWriter w, ZParty p, bool seller)
    {
        Cac(w, "Party");
        if (!string.IsNullOrWhiteSpace(p.IdValue))
        {
            Cac(w, "PartyIdentification"); Cbc(w, "ID", p.IdValue!.Trim(), ("schemeID", p.IdScheme ?? (seller ? "CRN" : "OTH"))); w.WriteEndElement();
        }
        if (p.Address is { } a)
        {
            Cac(w, "PostalAddress");
            Cbc(w, "StreetName", a.Street);
            Cbc(w, "BuildingNumber", a.BuildingNo);
            if (!string.IsNullOrWhiteSpace(a.AdditionalNo)) Cbc(w, "PlotIdentification", a.AdditionalNo!);
            Cbc(w, "CitySubdivisionName", a.District);
            Cbc(w, "CityName", a.City);
            Cbc(w, "PostalZone", a.PostalCode);
            Cac(w, "Country"); Cbc(w, "IdentificationCode", a.Country); w.WriteEndElement();
            w.WriteEndElement();
        }
        Cac(w, "PartyTaxScheme");
        if (!string.IsNullOrWhiteSpace(p.VatNumber)) Cbc(w, "CompanyID", p.VatNumber!.Trim());
        Cac(w, "TaxScheme"); Cbc(w, "ID", "VAT"); w.WriteEndElement();
        w.WriteEndElement();
        Cac(w, "PartyLegalEntity"); Cbc(w, "RegistrationName", p.Name); w.WriteEndElement();
        w.WriteEndElement();
    }

    private static void TaxCategory(XmlWriter w, string cat, decimal rate, string? code, string? reason, bool schemes)
    {
        Cac(w, "TaxCategory");
        if (schemes) Cbc(w, "ID", cat, ("schemeID", "UN/ECE 5305"), ("schemeAgencyID", "6")); else Cbc(w, "ID", cat);
        if (cat != "O") Cbc(w, "Percent", Pct(rate));
        if (cat != "S" && !string.IsNullOrWhiteSpace(code)) Cbc(w, "TaxExemptionReasonCode", code!);
        if (cat != "S" && !string.IsNullOrWhiteSpace(reason)) Cbc(w, "TaxExemptionReason", reason!);
        Cac(w, "TaxScheme");
        if (schemes) Cbc(w, "ID", "VAT", ("schemeID", "UN/ECE 5153"), ("schemeAgencyID", "6")); else Cbc(w, "ID", "VAT");
        w.WriteEndElement();
        w.WriteEndElement();
    }

    private static void Cac(XmlWriter w, string name) => w.WriteStartElement("cac", name, NsCac);

    private static void Cbc(XmlWriter w, string name, string value, params (string K, string V)[] attrs)
    {
        w.WriteStartElement("cbc", name, NsCbc);
        foreach (var (k, v) in attrs) w.WriteAttributeString(k, v);
        w.WriteString(value);
        w.WriteEndElement();
    }

    public static XmlNamespaceManager Ns(XmlDocument doc)
    {
        var ns = new XmlNamespaceManager(doc.NameTable);
        ns.AddNamespace("inv", NsInv); ns.AddNamespace("cac", NsCac); ns.AddNamespace("cbc", NsCbc); ns.AddNamespace("ext", NsExt);
        ns.AddNamespace("ds", "http://www.w3.org/2000/09/xmldsig#"); ns.AddNamespace("xades", "http://uri.etsi.org/01903/v1.3.2#");
        ns.AddNamespace("sig", "urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2");
        return ns;
    }
}
