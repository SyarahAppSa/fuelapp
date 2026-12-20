using System.Formats.Asn1;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;

namespace FuelUp.Zatca;

/// <summary>The CSR fields of a unit (EGS), as ZATCA's onboarding guide lists them.</summary>
public sealed record CsrInput(
    /// <summary>CN: a name of the solution / unit (e.g. «FuelUp-EGS1-399999999900003»).</summary>
    string CommonName,
    /// <summary>SN: «1-FuelUp|2-version|3-unit uuid».</summary>
    string SerialNumber,
    /// <summary>UID / organizationIdentifier: the 15-digit VAT number.</summary>
    string VatNumber,
    /// <summary>OU: the branch name (or, for a VAT group, the TIN of the member).</summary>
    string OrganizationUnit,
    /// <summary>O: the taxpayer's legal name.</summary>
    string Organization,
    /// <summary>title: functionality map, 4 digits: standard, simplified, then two reserved — «1100» issues both.</summary>
    string InvoiceType,
    /// <summary>registeredAddress: where the unit is (short address or national address).</summary>
    string Location,
    /// <summary>businessCategory: the industry / sector.</summary>
    string Industry,
    ZatcaEnvironment Environment,
    string Country = "SA");

/// <summary>
/// Key pair and certificate signing request of a unit: ECDSA on secp256k1, SHA-256, subject C/OU/O/CN, the certificate template extension
/// (1.3.6.1.4.1.311.20.2, per platform) and the subject alternative name directory entry with SN, UID, title, registeredAddress, businessCategory.
/// </summary>
public static class Csr
{
    public static ECDsa NewKey() => ECDsa.Create(ECCurve.CreateFromFriendlyName("secp256k1"));

    /// <summary>Base64 of the PEM text, as the compliance API expects it in {"csr": …}.</summary>
    public static (string Pem, string ApiValue) Create(ECDsa key, CsrInput i)
    {
        var subject = new X500DistinguishedNameBuilder();
        subject.AddCountryOrRegion(i.Country);
        subject.AddOrganizationalUnitName(i.OrganizationUnit);
        subject.AddOrganizationName(i.Organization);
        subject.AddCommonName(i.CommonName);
        var req = new CertificateRequest(subject.Build(), key, HashAlgorithmName.SHA256);

        var template = new AsnWriter(AsnEncodingRules.DER);
        template.WriteCharacterString(UniversalTagNumber.PrintableString, ZatcaEnvironments.TemplateName(i.Environment));
        req.CertificateExtensions.Add(new X509Extension("1.3.6.1.4.1.311.20.2", template.Encode(), false));

        var dir = new X500DistinguishedNameBuilder();
        // added in the reverse order of the guide's openssl configuration so the encoded RDN sequence matches it
        dir.Add("2.5.4.15", i.Industry, UniversalTagNumber.UTF8String);             // businessCategory
        dir.Add("2.5.4.26", i.Location, UniversalTagNumber.UTF8String);             // registeredAddress
        dir.Add("2.5.4.12", i.InvoiceType, UniversalTagNumber.UTF8String);          // title
        dir.Add("0.9.2342.19200300.100.1.1", i.VatNumber, UniversalTagNumber.UTF8String);   // UID
        dir.Add("2.5.4.4", i.SerialNumber, UniversalTagNumber.UTF8String);          // SN (surname attribute, as in the guide)
        var san = new AsnWriter(AsnEncodingRules.DER);
        using (san.PushSequence())
        using (san.PushSequence(new Asn1Tag(TagClass.ContextSpecific, 4, isConstructed: true)))
            san.WriteEncodedValue(dir.Build().RawData);
        req.CertificateExtensions.Add(new X509Extension("2.5.29.17", san.Encode(), false));

        var der = req.CreateSigningRequest();
        var pem = PemEncoding.Write("CERTIFICATE REQUEST", der);
        var text = new string(pem) + "\n";
        return (text, Convert.ToBase64String(Encoding.UTF8.GetBytes(text)));
    }

    /// <summary>The certificate in a CSID answer: binarySecurityToken is base64 of the base64 DER.</summary>
    public static X509Certificate2 CertificateFromToken(string binarySecurityToken) =>
        new(Convert.FromBase64String(Encoding.UTF8.GetString(Convert.FromBase64String(binarySecurityToken))));

    public static string PrivateKeyPem(ECDsa key) => new(PemEncoding.Write("EC PRIVATE KEY", key.ExportECPrivateKey()));

    public static ECDsa KeyFromPem(string pem)
    {
        var k = ECDsa.Create();
        k.ImportFromPem(pem);
        return k;
    }
}
