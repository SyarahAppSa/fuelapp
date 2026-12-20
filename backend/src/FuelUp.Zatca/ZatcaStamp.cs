using System.Formats.Asn1;
using System.Globalization;
using System.Numerics;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Cryptography.Xml;
using System.Text;
using System.Xml;

namespace FuelUp.Zatca;

/// <summary>The stamped document: the final XML (UTF-8), its hash (base64 SHA-256 of the canonical form), the signature and the QR (base64 TLV).</summary>
public sealed record StampResult(string Xml, string Hash, string Signature, string Qr);

/// <summary>
/// «الختم التشفيري» per the ZATCA «Security Features Implementation Standard»:
/// 1. invoice hash = SHA-256 of the canonical XML (C14N) without ext:UBLExtensions, cac:Signature and the QR cac:AdditionalDocumentReference
///    (the three XPath transforms of the signature reference);
/// 2. signature = ECDSA (secp256k1, SHA-256, DER) of that hash with the unit's private key;
/// 3. XAdES signed properties (signing time, certificate digest, issuer, serial) and their digest;
/// 4. the enveloped signature in ext:UBLExtensions with the certificate, and the QR (TLV tags 1-9) in the QR document reference.
/// </summary>
public static class ZatcaStamp
{
    /// <summary>PIH of the first document of a unit: base64 of the hex SHA-256 of "0" (documented initial value).</summary>
    public const string InitialPih = "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==";

    /// <summary>Canonical bytes hashed for the invoice digest: the three transforms of the signature reference, then C14N.</summary>
    public static byte[] Canonical(XmlDocument signed)
    {
        var doc = new XmlDocument { PreserveWhitespace = true };
        doc.LoadXml(signed.OuterXml);
        var ns = UblWriter.Ns(doc);
        foreach (var xp in new[] { "//ext:UBLExtensions", "//cac:Signature", "//cac:AdditionalDocumentReference[cbc:ID='QR']" })
            foreach (XmlNode n in doc.SelectNodes(xp, ns)!.Cast<XmlNode>().ToList()) n.ParentNode!.RemoveChild(n);
        var c14n = new XmlDsigC14NTransform(false);
        c14n.LoadInput(doc);
        using var s = (Stream)c14n.GetOutput(typeof(Stream));
        using var ms = new MemoryStream(); s.CopyTo(ms);
        return ms.ToArray();
    }

    public static string Hash(XmlDocument doc) => Convert.ToBase64String(SHA256.HashData(Canonical(doc)));

    /// <summary>Hash of an XML text as received (cleared invoices returned by the platform; uploaded files).</summary>
    public static string Hash(string xml) => Hash(Load(xml));

    public static XmlDocument Load(string xml)
    {
        var d = new XmlDocument { PreserveWhitespace = true, XmlResolver = null };
        using var r = XmlReader.Create(new StringReader(xml), new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
        d.Load(r);
        return d;
    }

    /// <summary>Signs an unsigned document built by <see cref="UblWriter"/> with the unit's key and certificate.</summary>
    public static StampResult Sign(ZDocument d, XmlDocument unsigned, ECDsa key, X509Certificate2 cert, DateTime? signingTimeUtc = null)
    {
        var doc = new XmlDocument { PreserveWhitespace = true };
        doc.LoadXml(unsigned.OuterXml);
        var ns = UblWriter.Ns(doc);
        var hashB64 = Hash(doc);
        var hash = Convert.FromBase64String(hashB64);
        var signature = Convert.ToBase64String(key.SignData(hash, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence));

        var certB64 = Convert.ToBase64String(cert.RawData);
        var certDigest = HexB64(Encoding.UTF8.GetBytes(certB64));
        var signingTime = (signingTimeUtc ?? DateTime.UtcNow).ToString("yyyy-MM-dd'T'HH:mm:ss", CultureInfo.InvariantCulture);
        var issuer = cert.Issuer;
        var serial = Serial(cert);
        var propsDigest = HexB64(Encoding.UTF8.GetBytes(SignedPropertiesForDigest(signingTime, certDigest, issuer, serial)));

        var ext = Extensions(hashB64, propsDigest, signature, certB64, signingTime, certDigest, issuer, serial);
        var frag = new XmlDocument { PreserveWhitespace = true };
        frag.LoadXml($"<ext:UBLExtensions xmlns:ext=\"{UblWriter.NsExt}\" xmlns:cbc=\"{UblWriter.NsCbc}\">{ext}</ext:UBLExtensions>");
        var extNode = doc.ImportNode(frag.DocumentElement!, true);
        // the cbc declaration is already on the root: drop the duplicate so the element is written exactly as the platform rebuilds it
        ((XmlElement)extNode).RemoveAttribute("xmlns:cbc");
        ((XmlElement)extNode).RemoveAttribute("xmlns:ext");
        doc.DocumentElement!.PrependChild(extNode);

        var t = ZatcaMath.Totals(d);
        var qr = Qr(d.Seller.Name, d.Seller.VatNumber ?? "", d.IssuedLocal, t.TaxInclusive, t.Tax, hashB64, signature, cert, d.Simplified);
        var pih = doc.SelectSingleNode("//cac:AdditionalDocumentReference[cbc:ID='PIH']", ns)!;
        var qrRef = doc.CreateElement("cac", "AdditionalDocumentReference", UblWriter.NsCac);
        var id = doc.CreateElement("cbc", "ID", UblWriter.NsCbc); id.InnerText = "QR"; qrRef.AppendChild(id);
        var att = doc.CreateElement("cac", "Attachment", UblWriter.NsCac);
        var bin = doc.CreateElement("cbc", "EmbeddedDocumentBinaryObject", UblWriter.NsCbc); bin.SetAttribute("mimeCode", "text/plain"); bin.InnerText = qr;
        att.AppendChild(bin); qrRef.AppendChild(att);
        pih.ParentNode!.InsertAfter(qrRef, pih);

        var xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" + doc.DocumentElement!.OuterXml;
        // self-check: the stamped document hashes to the value signed (the stamp and QR are outside the digest)
        if (Hash(Load(xml)) != hashB64) throw new InvalidOperationException("Invoice hash changed after stamping.");
        return new StampResult(xml, hashB64, signature, qr);
    }

    /// <summary>base64 of the lowercase hex SHA-256 (how the platform encodes the certificate and signed-properties digests).</summary>
    public static string HexB64(byte[] data) => Convert.ToBase64String(Encoding.UTF8.GetBytes(Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant()));

    public static string Serial(X509Certificate2 cert) => new BigInteger(cert.GetSerialNumber(), isUnsigned: true, isBigEndian: false).ToString(CultureInfo.InvariantCulture);

    /// <summary>The xades:SignedProperties element exactly as the platform rebuilds it to check its digest.</summary>
    internal static string SignedPropertiesForDigest(string time, string certDigest, string issuer, string serial) =>
        "<xades:SignedProperties xmlns:xades=\"http://uri.etsi.org/01903/v1.3.2#\" Id=\"xadesSignedProperties\">\n" +
        "                                    <xades:SignedSignatureProperties>\n" +
        $"                                        <xades:SigningTime>{time}</xades:SigningTime>\n" +
        "                                        <xades:SigningCertificate>\n" +
        "                                            <xades:Cert>\n" +
        "                                                <xades:CertDigest>\n" +
        "                                                    <ds:DigestMethod xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\" Algorithm=\"http://www.w3.org/2001/04/xmlenc#sha256\"/>\n" +
        $"                                                    <ds:DigestValue xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\">{certDigest}</ds:DigestValue>\n" +
        "                                                </xades:CertDigest>\n" +
        "                                                <xades:IssuerSerial>\n" +
        $"                                                    <ds:X509IssuerName xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\">{Esc(issuer)}</ds:X509IssuerName>\n" +
        $"                                                    <ds:X509SerialNumber xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\">{serial}</ds:X509SerialNumber>\n" +
        "                                                </xades:IssuerSerial>\n" +
        "                                            </xades:Cert>\n" +
        "                                        </xades:SigningCertificate>\n" +
        "                                    </xades:SignedSignatureProperties>\n" +
        "                                </xades:SignedProperties>";

    private static string Extensions(string hash, string propsDigest, string signature, string certB64, string time, string certDigest, string issuer, string serial) =>
        "\n    <ext:UBLExtension>\n" +
        "        <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>\n" +
        "        <ext:ExtensionContent>\n" +
        "            <sig:UBLDocumentSignatures xmlns:sig=\"urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2\" xmlns:sac=\"urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2\" xmlns:sbc=\"urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2\">\n" +
        "                <sac:SignatureInformation>\n" +
        "                    <cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>\n" +
        "                    <sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>\n" +
        "                    <ds:Signature xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\" Id=\"signature\">\n" +
        "                        <ds:SignedInfo>\n" +
        "                            <ds:CanonicalizationMethod Algorithm=\"http://www.w3.org/2006/12/xml-c14n11\"/>\n" +
        "                            <ds:SignatureMethod Algorithm=\"http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256\"/>\n" +
        "                            <ds:Reference Id=\"invoiceSignedData\" URI=\"\">\n" +
        "                                <ds:Transforms>\n" +
        "                                    <ds:Transform Algorithm=\"http://www.w3.org/TR/1999/REC-xpath-19991116\">\n" +
        "                                        <ds:XPath>not(//ancestor-or-self::ext:UBLExtensions)</ds:XPath>\n" +
        "                                    </ds:Transform>\n" +
        "                                    <ds:Transform Algorithm=\"http://www.w3.org/TR/1999/REC-xpath-19991116\">\n" +
        "                                        <ds:XPath>not(//ancestor-or-self::cac:Signature)</ds:XPath>\n" +
        "                                    </ds:Transform>\n" +
        "                                    <ds:Transform Algorithm=\"http://www.w3.org/TR/1999/REC-xpath-19991116\">\n" +
        "                                        <ds:XPath>not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])</ds:XPath>\n" +
        "                                    </ds:Transform>\n" +
        "                                    <ds:Transform Algorithm=\"http://www.w3.org/2006/12/xml-c14n11\"/>\n" +
        "                                </ds:Transforms>\n" +
        "                                <ds:DigestMethod Algorithm=\"http://www.w3.org/2001/04/xmlenc#sha256\"/>\n" +
        $"                                <ds:DigestValue>{hash}</ds:DigestValue>\n" +
        "                            </ds:Reference>\n" +
        "                            <ds:Reference Type=\"http://www.w3.org/2000/09/xmldsig#SignatureProperties\" URI=\"#xadesSignedProperties\">\n" +
        "                                <ds:DigestMethod Algorithm=\"http://www.w3.org/2001/04/xmlenc#sha256\"/>\n" +
        $"                                <ds:DigestValue>{propsDigest}</ds:DigestValue>\n" +
        "                            </ds:Reference>\n" +
        "                        </ds:SignedInfo>\n" +
        $"                        <ds:SignatureValue>{signature}</ds:SignatureValue>\n" +
        "                        <ds:KeyInfo>\n" +
        "                            <ds:X509Data>\n" +
        $"                                <ds:X509Certificate>{certB64}</ds:X509Certificate>\n" +
        "                            </ds:X509Data>\n" +
        "                        </ds:KeyInfo>\n" +
        "                        <ds:Object>\n" +
        "                            <xades:QualifyingProperties xmlns:xades=\"http://uri.etsi.org/01903/v1.3.2#\" Target=\"signature\">\n" +
        "                                <xades:SignedProperties Id=\"xadesSignedProperties\">\n" +
        "                                    <xades:SignedSignatureProperties>\n" +
        $"                                        <xades:SigningTime>{time}</xades:SigningTime>\n" +
        "                                        <xades:SigningCertificate>\n" +
        "                                            <xades:Cert>\n" +
        "                                                <xades:CertDigest>\n" +
        "                                                    <ds:DigestMethod Algorithm=\"http://www.w3.org/2001/04/xmlenc#sha256\"/>\n" +
        $"                                                    <ds:DigestValue>{certDigest}</ds:DigestValue>\n" +
        "                                                </xades:CertDigest>\n" +
        "                                                <xades:IssuerSerial>\n" +
        $"                                                    <ds:X509IssuerName>{Esc(issuer)}</ds:X509IssuerName>\n" +
        $"                                                    <ds:X509SerialNumber>{serial}</ds:X509SerialNumber>\n" +
        "                                                </xades:IssuerSerial>\n" +
        "                                            </xades:Cert>\n" +
        "                                        </xades:SigningCertificate>\n" +
        "                                    </xades:SignedSignatureProperties>\n" +
        "                                </xades:SignedProperties>\n" +
        "                            </xades:QualifyingProperties>\n" +
        "                        </ds:Object>\n" +
        "                    </ds:Signature>\n" +
        "                </sac:SignatureInformation>\n" +
        "            </sig:UBLDocumentSignatures>\n" +
        "        </ext:ExtensionContent>\n" +
        "    </ext:UBLExtension>\n";

    private static string Esc(string s) => System.Security.SecurityElement.Escape(s) ?? "";

    // ── QR (phase 2) ────────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// Phase-2 QR: TLV of 1 seller name, 2 VAT number, 3 time stamp, 4 total with VAT, 5 VAT, 6 invoice hash, 7 ECDSA signature,
    /// 8 public key (DER SubjectPublicKeyInfo) and, for simplified documents, 9 the signature of the certificate by ZATCA's CA; base64.
    /// </summary>
    public static string Qr(string seller, string vat, DateTime issuedLocal, decimal total, decimal tax, string hash, string signature, X509Certificate2 cert, bool simplified)
    {
        var tags = new List<(byte, byte[])>
        {
            (1, Encoding.UTF8.GetBytes(seller)), (2, Encoding.UTF8.GetBytes(vat)),
            (3, Encoding.UTF8.GetBytes(issuedLocal.ToString("yyyy-MM-dd'T'HH:mm:ss", CultureInfo.InvariantCulture))),
            (4, Encoding.UTF8.GetBytes(ZatcaMath.Amt(total))), (5, Encoding.UTF8.GetBytes(ZatcaMath.Amt(tax))),
            (6, Encoding.UTF8.GetBytes(hash)), (7, Encoding.UTF8.GetBytes(signature)), (8, cert.PublicKey.ExportSubjectPublicKeyInfo()),
        };
        if (simplified) tags.Add((9, CertificateSignature(cert)));
        return Convert.ToBase64String(Tlv(tags));
    }

    public static byte[] Tlv(IEnumerable<(byte Tag, byte[] Value)> tags)
    {
        using var ms = new MemoryStream();
        foreach (var (tag, v) in tags)
        {
            var b = v.Length > 255 ? v[..255] : v;   // single-byte length, as the specification's examples
            ms.WriteByte(tag); ms.WriteByte((byte)b.Length); ms.Write(b);
        }
        return ms.ToArray();
    }

    public static Dictionary<int, byte[]> ReadTlv(string base64)
    {
        var b = Convert.FromBase64String(base64); var r = new Dictionary<int, byte[]>();
        for (var i = 0; i + 1 < b.Length;) { int tag = b[i], len = b[i + 1]; r[tag] = b[(i + 2)..(i + 2 + len)]; i += 2 + len; }
        return r;
    }

    /// <summary>The signatureValue BIT STRING of an X.509 certificate (the CA's signature, QR tag 9).</summary>
    public static byte[] CertificateSignature(X509Certificate2 cert)
    {
        var r = new AsnReader(cert.RawData, AsnEncodingRules.DER).ReadSequence();
        r.ReadEncodedValue();   // tbsCertificate
        r.ReadEncodedValue();   // signatureAlgorithm
        return r.ReadBitString(out _);
    }

    /// <summary>Checks the stamp of a document: hash, ECDSA signature against the embedded certificate, and the QR hash / signature tags.</summary>
    public static (bool Ok, string Message) Verify(string xml)
    {
        var doc = Load(xml); var ns = UblWriter.Ns(doc);
        var hash = Hash(doc);
        var digest = doc.SelectSingleNode("//ds:Reference[@Id='invoiceSignedData']/ds:DigestValue", ns)?.InnerText;
        if (digest != hash) return (false, "hash mismatch");
        var sig = doc.SelectSingleNode("//ds:SignatureValue", ns)?.InnerText;
        var certText = doc.SelectSingleNode("//ds:X509Certificate", ns)?.InnerText;
        if (sig is null || certText is null) return (false, "no signature");
        using var cert = new X509Certificate2(Convert.FromBase64String(certText));
        using var pub = cert.GetECDsaPublicKey()!;
        if (!pub.VerifyData(Convert.FromBase64String(hash), Convert.FromBase64String(sig), HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence)) return (false, "bad signature");
        var qr = doc.SelectSingleNode("//cac:AdditionalDocumentReference[cbc:ID='QR']//cbc:EmbeddedDocumentBinaryObject", ns)?.InnerText;
        if (qr is null) return (false, "no QR");
        var tlv = ReadTlv(qr);
        if (Encoding.UTF8.GetString(tlv[6]) != hash || Encoding.UTF8.GetString(tlv[7]) != sig) return (false, "QR mismatch");
        return (true, "ok");
    }

    /// <summary>The QR payload of a stamped or cleared XML (null when it has none).</summary>
    public static string? QrOf(string xml)
    {
        var doc = Load(xml);
        return doc.SelectSingleNode("//cac:AdditionalDocumentReference[cbc:ID='QR']//cbc:EmbeddedDocumentBinaryObject", UblWriter.Ns(doc))?.InnerText;
    }
}
