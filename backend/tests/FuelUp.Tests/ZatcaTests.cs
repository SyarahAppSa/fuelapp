using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Xml;
using FuelUp.Infrastructure;
using FuelUp.Zatca;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;

namespace FuelUp.Tests;

/// <summary>
/// «الفوترة الإلكترونية – المرحلة الثانية» (docs/ZATCA.md): the UBL document, the hash and stamp, the phase-2 QR, the ICV / PIH chain and an
/// idempotent send (the same XML re-sent after a lost answer; a source submitted twice gives one e-document). No network: Fatoora is faked.
/// </summary>
public class ZatcaTests
{
    private static readonly ZParty Seller = new("شركة فيول آب للنقل", "399999999900003", "CRN", "1010010000", new ZAddress("طريق الملك فهد", "1234", "العليا", "الرياض", "12214", "5678"));
    private static readonly ZParty Buyer = new("شركة العميل المحدودة", "399999999800003", null, null, new ZAddress("شارع التحلية", "4321", "السليمانية", "الرياض", "12245"));

    private static ZDocument Doc(EDocKind kind = EDocKind.Invoice, bool simplified = false, long icv = 1, string? pih = null) => new()
    {
        Number = "INV-0001", Uuid = Guid.Parse("8e6000cf-1a98-4174-b3e7-b5d5954bc10d"), IssuedLocal = new DateTime(2026, 12, 20, 10, 30, 0), Kind = kind, Simplified = simplified,
        Seller = Seller, Buyer = simplified ? null : Buyer, Icv = icv, Pih = pih ?? ZatcaStamp.InitialPih,
        Lines = [new ZLine("نقل وتوريد ديزل", 12345m, 0.4567m), new ZLine("رسوم انتظار", 2, 150m)],
        BillingReference = kind == EDocKind.Invoice ? null : "INV-0000", Reason = kind == EDocKind.Invoice ? null : "تصحيح الكمية المسلمة",
    };

    private static (ECDsa Key, X509Certificate2 Cert) KeyAndCert()
    {
        var key = Csr.NewKey();
        var req = new CertificateRequest("CN=FuelUp-Test, O=FuelUp, C=SA", key, HashAlgorithmName.SHA256);
        var cert = req.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddYears(1));
        return (key, cert);
    }

    private static string Text(XmlDocument d, string xpath) => d.SelectSingleNode(xpath, UblWriter.Ns(d))?.InnerText ?? "";

    // ── the document ─────────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Standard_invoice_has_the_ubl_structure_in_order()
    {
        var x = UblWriter.Build(Doc());
        var root = x.DocumentElement!;
        Assert.Equal("Invoice", root.LocalName);
        var order = root.ChildNodes.OfType<XmlElement>().Select(e => e.Name).Distinct().ToList();
        string[] expected = ["ext:UBLExtensions", "cbc:ProfileID", "cbc:ID", "cbc:UUID", "cbc:IssueDate", "cbc:IssueTime", "cbc:InvoiceTypeCode", "cbc:DocumentCurrencyCode",
            "cbc:TaxCurrencyCode", "cac:AdditionalDocumentReference", "cac:Signature", "cac:AccountingSupplierParty", "cac:AccountingCustomerParty", "cac:Delivery",
            "cac:PaymentMeans", "cac:TaxTotal", "cac:LegalMonetaryTotal", "cac:InvoiceLine"];
        Assert.Equal(expected.Where(e => order.Contains(e)), order.Where(e => expected.Contains(e)));   // every element present comes in UBL order
        Assert.Equal("reporting:1.0", Text(x, "/inv:Invoice/cbc:ProfileID"));
        Assert.Equal("388", Text(x, "/inv:Invoice/cbc:InvoiceTypeCode"));
        Assert.Equal("0100000", x.SelectSingleNode("/inv:Invoice/cbc:InvoiceTypeCode/@name", UblWriter.Ns(x))!.Value);
        Assert.Equal("2026-12-20", Text(x, "/inv:Invoice/cbc:IssueDate"));
        Assert.Equal("10:30:00", Text(x, "/inv:Invoice/cbc:IssueTime"));
        Assert.Equal("1", Text(x, "/inv:Invoice/cac:AdditionalDocumentReference[cbc:ID='ICV']/cbc:UUID"));
        Assert.Equal(ZatcaStamp.InitialPih, Text(x, "/inv:Invoice/cac:AdditionalDocumentReference[cbc:ID='PIH']//cbc:EmbeddedDocumentBinaryObject"));
        Assert.Equal("399999999900003", Text(x, "//cac:AccountingSupplierParty//cac:PartyTaxScheme/cbc:CompanyID"));
        Assert.Equal("1010010000", Text(x, "//cac:AccountingSupplierParty//cac:PartyIdentification/cbc:ID[@schemeID='CRN']"));
        Assert.Equal("399999999800003", Text(x, "//cac:AccountingCustomerParty//cac:PartyTaxScheme/cbc:CompanyID"));
        // 12345 × 0.4567 = 5637.96 (rounded per line), + 300 = 5937.96; VAT 15% = 890.69; two TaxTotal (one with the subtotal, one in SAR)
        Assert.Equal("5937.96", Text(x, "//cac:LegalMonetaryTotal/cbc:TaxExclusiveAmount"));
        Assert.Equal("6828.65", Text(x, "//cac:LegalMonetaryTotal/cbc:TaxInclusiveAmount"));
        Assert.Equal("6828.65", Text(x, "//cac:LegalMonetaryTotal/cbc:PayableAmount"));
        Assert.Equal(2, x.SelectNodes("/inv:Invoice/cac:TaxTotal", UblWriter.Ns(x))!.Count);
        Assert.Equal("890.69", Text(x, "/inv:Invoice/cac:TaxTotal[cac:TaxSubtotal]/cbc:TaxAmount"));
        Assert.Equal("SAR", x.SelectSingleNode("/inv:Invoice/cac:TaxTotal[cac:TaxSubtotal]/cbc:TaxAmount/@currencyID", UblWriter.Ns(x))!.Value);
        Assert.Equal("S", Text(x, "//cac:TaxSubtotal/cac:TaxCategory/cbc:ID"));
        Assert.Equal(2, x.SelectNodes("/inv:Invoice/cac:InvoiceLine", UblWriter.Ns(x))!.Count);
        Assert.Equal("", Text(x, "//cac:BillingReference"));
    }

    [Fact]
    public void Simplified_credit_note_has_its_type_billing_reference_and_reason()
    {
        var x = UblWriter.Build(Doc(EDocKind.CreditNote, simplified: true));
        Assert.Equal("381", Text(x, "/inv:Invoice/cbc:InvoiceTypeCode"));
        Assert.Equal("0200000", x.SelectSingleNode("/inv:Invoice/cbc:InvoiceTypeCode/@name", UblWriter.Ns(x))!.Value);
        Assert.Equal("INV-0000", Text(x, "//cac:BillingReference/cac:InvoiceDocumentReference/cbc:ID"));
        Assert.Equal("تصحيح الكمية المسلمة", Text(x, "//cac:PaymentMeans/cbc:InstructionNote"));
        Assert.Equal("383", Text(UblWriter.Build(Doc(EDocKind.DebitNote)), "/inv:Invoice/cbc:InvoiceTypeCode"));
    }

    [Fact]
    public void Zero_rated_and_exempt_lines_are_grouped_with_their_reason()
    {
        var d = new ZDocument
        {
            Number = "INV-2", Uuid = Guid.NewGuid(), IssuedLocal = new DateTime(2026, 12, 20, 9, 0, 0), Seller = Seller, Buyer = Buyer, Icv = 1, Pih = ZatcaStamp.InitialPih,
            Lines = [new ZLine("نقل دولي", 1, 1000m, "Z", 0m, ExemptionCode: "VATEX-SA-34-1", ExemptionReason: "International transport of goods"), new ZLine("نقل محلي", 1, 100m)],
        };
        var t = ZatcaMath.Totals(d);
        Assert.Equal(2, t.Groups.Count);
        Assert.Equal(15m, t.Tax);
        var x = UblWriter.Build(d);
        Assert.Equal("VATEX-SA-34-1", Text(x, "//cac:TaxSubtotal/cac:TaxCategory[cbc:ID='Z']/cbc:TaxExemptionReasonCode"));
    }

    // ── hash, stamp and QR ──────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Stamp_round_trips_hash_signature_and_qr()
    {
        var (key, cert) = KeyAndCert();
        var d = Doc(simplified: true);
        var unsigned = UblWriter.Build(d);
        var before = ZatcaStamp.Hash(unsigned);
        var s = ZatcaStamp.Sign(d, UblWriter.Build(d), key, cert);
        // the hash leaves out UBLExtensions, the cac:Signature and the QR reference: the same before and after the stamp
        Assert.Equal(before, s.Hash);
        Assert.Equal(s.Hash, ZatcaStamp.Hash(s.Xml));
        Assert.Equal((true, "ok"), ZatcaStamp.Verify(s.Xml));
        Assert.Equal(s.Qr, ZatcaStamp.QrOf(s.Xml));

        // a changed amount changes the hash; a changed signature fails the check
        var tampered = s.Xml.Replace("<cbc:PayableAmount currencyID=\"SAR\">6828.65</cbc:PayableAmount>", "<cbc:PayableAmount currencyID=\"SAR\">6828.66</cbc:PayableAmount>");
        Assert.NotEqual(s.Xml, tampered);
        Assert.Equal((false, "hash mismatch"), ZatcaStamp.Verify(tampered));
        var sig = Convert.FromBase64String(s.Signature); sig[^1] ^= 1;
        Assert.False(ZatcaStamp.Verify(s.Xml.Replace(s.Signature, Convert.ToBase64String(sig))).Ok);
    }

    [Fact]
    public void Phase2_qr_has_the_nine_tags_for_a_simplified_invoice()
    {
        var (key, cert) = KeyAndCert();
        var s = ZatcaStamp.Sign(Doc(simplified: true), UblWriter.Build(Doc(simplified: true)), key, cert);
        var t = ZatcaStamp.ReadTlv(s.Qr);
        Assert.Equal(Enumerable.Range(1, 9), t.Keys.OrderBy(k => k));
        Assert.Equal("شركة فيول آب للنقل", Encoding.UTF8.GetString(t[1]));
        Assert.Equal("399999999900003", Encoding.UTF8.GetString(t[2]));
        Assert.Equal("2026-12-20T10:30:00", Encoding.UTF8.GetString(t[3]));
        Assert.Equal("6828.65", Encoding.UTF8.GetString(t[4]));
        Assert.Equal("890.69", Encoding.UTF8.GetString(t[5]));
        Assert.Equal(s.Hash, Encoding.UTF8.GetString(t[6]));
        Assert.Equal(s.Signature, Encoding.UTF8.GetString(t[7]));
        Assert.Equal(cert.PublicKey.ExportSubjectPublicKeyInfo(), t[8]);
        Assert.Equal(ZatcaStamp.CertificateSignature(cert), t[9]);
        // a standard invoice carries tags 1-8 (its QR is the platform's after clearance)
        var std = ZatcaStamp.Sign(Doc(), UblWriter.Build(Doc()), key, cert);
        Assert.Equal(Enumerable.Range(1, 8), ZatcaStamp.ReadTlv(std.Qr).Keys.OrderBy(k => k));
    }

    [Fact]
    public void Csr_carries_the_template_and_the_unit_serial()
    {
        using var key = Csr.NewKey();
        var (pem, api) = Csr.Create(key, new CsrInput("FuelUp-EGS1-399999999900003", "1-FuelUp|2-1.0|3-" + Guid.NewGuid(), "399999999900003", "الفرع الرئيسي", "شركة فيول آب",
            "1100", "RRRD2929", "Fuel transport", ZatcaEnvironment.Simulation));
        Assert.StartsWith("-----BEGIN CERTIFICATE REQUEST-----", pem);
        Assert.Equal(pem, Encoding.UTF8.GetString(Convert.FromBase64String(api)));
        var der = Convert.FromBase64String(string.Concat(pem.Split('\n').Where(l => !l.StartsWith("-----"))));
        var ascii = Encoding.Latin1.GetString(der);
        Assert.Contains("PREZATCA-Code-Signing", ascii);                     // the certificate template of the simulation environment
        Assert.Contains("1-FuelUp|2-1.0|3-", ascii);                         // SAN serial of the unit
        Assert.Contains("399999999900003", ascii);
        // no basicConstraints / keyUsage extension (OIDs 2.5.29.19 / 2.5.29.15): the platform refuses a CSR with them
        Assert.Equal(-1, der.AsSpan().IndexOf(new byte[] { 0x06, 0x03, 0x55, 0x1D, 0x13 }));
        Assert.Equal(-1, der.AsSpan().IndexOf(new byte[] { 0x06, 0x03, 0x55, 0x1D, 0x0F }));
        Assert.NotEqual(-1, der.AsSpan().IndexOf(new byte[] { 0x06, 0x03, 0x55, 0x1D, 0x11 }));   // subjectAltName present
    }

    // ── chain and idempotent sending (Fatoora faked) ────────────────────────────────────────────────────────────────

    private sealed class FakeFatoora : HttpMessageHandler
    {
        public readonly List<(string Path, JsonNode Body)> Calls = [];
        public readonly Queue<HttpStatusCode?> Next = new();   // null = no answer (connection lost)
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = JsonNode.Parse(await request.Content!.ReadAsStringAsync(ct))!;
            Calls.Add((request.RequestUri!.AbsolutePath, body));
            var code = Next.Count > 0 ? Next.Dequeue() : HttpStatusCode.OK;
            if (code is null) throw new HttpRequestException("connection reset");
            var clearance = request.RequestUri.AbsolutePath.EndsWith("/clearance/single");
            var json = code == HttpStatusCode.OK
                ? (clearance
                    ? $$"""{"validationResults":{"infoMessages":[],"warningMessages":[],"errorMessages":[],"status":"PASS"},"clearanceStatus":"CLEARED","clearedInvoice":"{{body["invoice"]}}"}"""
                    : """{"validationResults":{"infoMessages":[],"warningMessages":[],"errorMessages":[],"status":"PASS"},"reportingStatus":"REPORTED"}""")
                : code == HttpStatusCode.BadRequest
                    ? """{"validationResults":{"infoMessages":[],"warningMessages":[],"errorMessages":[{"type":"ERROR","code":"BR-KSA-40","category":"KSA","message":"VAT number invalid","status":"ERROR"}],"status":"ERROR"},"clearanceStatus":"NOT_CLEARED"}"""
                    : """{"message":"server error"}""";
            return new HttpResponseMessage(code.Value) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        }
    }

    private sealed class Counter : IEInvoiceEvents
    {
        public int Accepted, Rejected;
        public Task AcceptedAsync(EInvoiceDocument d, CancellationToken ct) { Accepted++; return Task.CompletedTask; }
        public Task RejectedAsync(EInvoiceDocument d, CancellationToken ct) { Rejected++; return Task.CompletedTask; }
    }

    private static async Task<(EInvoiceService Svc, ZatcaDb Db, FakeFatoora Http, Counter Events)> Service()
    {
        var tenant = new TenantContext(); tenant.Set(Guid.NewGuid());
        var db = new ZatcaDb(new DbContextOptionsBuilder<ZatcaDb>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options, tenant);
        var dp = new EphemeralDataProtectionProvider();
        var protector = dp.CreateProtector("FuelUp.Zatca.Secrets.v1");
        var (key, cert) = KeyAndCert();
        var token = Convert.ToBase64String(Encoding.UTF8.GetBytes(Convert.ToBase64String(cert.RawData)));
        db.Profiles.Add(new EInvoiceProfile
        {
            LegalNameAr = Seller.Name, VatNumber = Seller.VatNumber!, IdScheme = "CRN", IdValue = "1010010000", Street = "طريق الملك فهد", BuildingNo = "1234", District = "العليا",
            City = "الرياض", PostalCode = "12214",
        });
        db.Units.Add(new EgsUnit
        {
            Name = "وحدة 1", Environment = ZatcaEnvironment.Simulation, Status = EgsStatus.Active, IsDefault = true, InvoiceType = "1100", LastHash = ZatcaStamp.InitialPih,
            PrivateKeyProtected = protector.Protect(Csr.PrivateKeyPem(key)), ProductionTokenProtected = protector.Protect(token), ProductionSecretProtected = protector.Protect("s3cret"),
        });
        await db.SaveChangesAsync();
        var http = new FakeFatoora();
        var events = new Counter();
        return (new EInvoiceService(db, new FatooraClient(new HttpClient(http)), dp, [events], NullLogger<EInvoiceService>.Instance), db, http, events);
    }

    private static EInvoiceRequest Request(Guid source, string no, bool simplified = false) => new()
    {
        SourceKind = "invoice", SourceId = source, Number = no, Kind = EDocKind.Invoice, Simplified = simplified, IssuedAt = DateTimeOffset.UtcNow.AddMinutes(-1),
        Buyer = simplified ? null : Buyer, Lines = [new ZLine("نقل وتوريد ديزل", 1000, 0.5m)], ExpectedTotal = 575m,
    };

    [Fact]
    public async Task Documents_chain_icv_and_previous_hash()
    {
        var (svc, db, _, _) = await Service();
        var a = await svc.SubmitAsync(Request(Guid.NewGuid(), "INV-1"));
        var b = await svc.SubmitAsync(Request(Guid.NewGuid(), "INV-2", simplified: true));
        var c = await svc.SubmitAsync(Request(Guid.NewGuid(), "INV-3"));
        Assert.Equal([1L, 2L, 3L], new[] { a.Icv, b.Icv, c.Icv });
        var docs = await db.Documents.OrderBy(d => d.Icv).ToListAsync();
        Assert.Equal(ZatcaStamp.InitialPih, docs[0].Pih);
        Assert.Equal(docs[0].Hash, docs[1].Pih);
        Assert.Equal(docs[1].Hash, docs[2].Pih);
        Assert.Equal(3, (await db.Units.SingleAsync()).LastIcv);
        Assert.Equal(docs[2].Hash, (await db.Units.SingleAsync()).LastHash);
        Assert.Equal([EDocStatus.Cleared, EDocStatus.Reported, EDocStatus.Cleared], docs.Select(d => d.Status));
        Assert.All(docs, d => Assert.True(ZatcaStamp.Verify(d.Xml).Ok));
        Assert.NotNull(docs[0].ClearedXml); Assert.Null(docs[1].ClearedXml);
    }

    [Fact]
    public async Task A_lost_answer_is_retried_with_the_same_document_and_the_effect_happens_once()
    {
        var (svc, db, http, events) = await Service();
        var source = Guid.NewGuid();
        http.Next.Enqueue(null);                                  // connection lost
        http.Next.Enqueue(HttpStatusCode.InternalServerError);    // platform error
        var t1 = await svc.SubmitAsync(Request(source, "INV-9"));
        Assert.Equal("Pending", t1.Status);
        var d = await db.Documents.SingleAsync();
        Assert.Equal(1, d.Tries); Assert.Contains("فاتورة", d.LastError); Assert.NotNull(d.NextTryAt);

        // submitting the same source again never stamps anew: same document, same UUID / ICV / hash
        var t2 = await svc.SubmitAsync(Request(source, "INV-9"));
        Assert.Equal((t1.DocumentId, t1.Uuid, t1.Icv, t1.Hash), (t2.DocumentId, t2.Uuid, t2.Icv, t2.Hash));
        Assert.Equal("Pending", t2.Status);
        var t3 = await svc.SendAsync(d.Id, null);
        Assert.Equal(EDocStatus.Cleared, t3!.Status);
        Assert.Equal(3, http.Calls.Count);
        Assert.All(http.Calls, c => Assert.Equal((t1.Hash, t1.Uuid.ToString()), (c.Body["invoiceHash"]!.GetValue<string>(), c.Body["uuid"]!.GetValue<string>())));
        Assert.Single(http.Calls.Select(c => c.Body["invoice"]!.GetValue<string>()).Distinct());
        Assert.Single(await db.Documents.ToListAsync());
        Assert.Equal(3, await db.Attempts.CountAsync());
        Assert.Equal(1, (await db.Units.SingleAsync()).LastIcv);

        // after acceptance: re-submitting or re-sending does nothing; the accounting effect happened once
        var t4 = await svc.SubmitAsync(Request(source, "INV-9"));
        Assert.Equal(("Cleared", t1.Icv), (t4.Status, t4.Icv));
        Assert.Null(await svc.SendAsync(d.Id, null));
        Assert.Equal(3, http.Calls.Count);
        Assert.Equal((1, 0), (events.Accepted, events.Rejected));
    }

    [Fact]
    public async Task A_rejected_document_keeps_its_reasons_and_a_corrected_one_takes_the_next_icv()
    {
        var (svc, db, http, events) = await Service();
        var source = Guid.NewGuid();
        http.Next.Enqueue(HttpStatusCode.BadRequest);
        var t1 = await svc.SubmitAsync(Request(source, "INV-7"));
        Assert.Equal("Rejected", t1.Status);
        Assert.Contains(t1.Errors, e => e.Contains("BR-KSA-40"));
        Assert.Equal(1, events.Rejected);
        var again = await svc.SubmitAsync(Request(source, "INV-7"));   // not regenerated without a correction
        Assert.Equal(t1.DocumentId, again.DocumentId);
        var fixedDoc = await svc.PrepareAsync(Request(source, "INV-7"), regenerate: true);
        Assert.Equal((2, 2L), (fixedDoc.Attempt, fixedDoc.Icv));
        Assert.Equal(t1.Hash, fixedDoc.Pih);   // the rejected document stays in the chain
        Assert.Equal(EDocStatus.Superseded, (await db.Documents.SingleAsync(x => x.Id == t1.DocumentId)).Status);
    }

    [Fact]
    public void Answers_without_a_verdict_back_off_and_credential_errors_say_so()
    {
        var d = new EInvoiceDocument { Simplified = false };
        var t = new DateTimeOffset(2026, 12, 20, 8, 0, 0, TimeSpan.Zero);
        EInvoiceService.Apply(d, new FatooraResponse { Http = 401, Body = "" }, t);
        Assert.Equal(EDocStatus.Pending, d.Status);
        Assert.Contains("بيانات اعتماد", d.LastError);
        Assert.Equal(t.AddMinutes(1), d.NextTryAt);
        EInvoiceService.Apply(d, new FatooraResponse { Transport = "تعذّر الاتصال بمنصة فاتورة" }, t);
        Assert.Equal(t.AddMinutes(2), d.NextTryAt);
        Assert.Equal(TimeSpan.FromMinutes(60), EInvoiceService.Backoff(12));
        Assert.Null(d.LastHttp);
    }

    [Fact]
    public void Secrets_never_appear_in_a_logged_answer()
    {
        var json = JsonNode.Parse("""{"requestID":1234,"dispositionMessage":"ISSUED","binarySecurityToken":"TUlJQ1BUQ0NBZU9n","secret":"Dehvg1fc6cm8PjDjb3e6","errors":[]}""");
        var r = new FatooraResponse { Http = 200, Body = json!.ToJsonString(), Json = json };
        var red = r.Redacted();
        Assert.DoesNotContain("Dehvg1fc6cm8PjDjb3e6", red);
        Assert.DoesNotContain("TUlJQ1BUQ0NBZU9n", red);
        Assert.Contains("ISSUED", red);
    }
}
