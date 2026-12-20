using System.Text;
using FuelUp.Api;
using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>«PDF رسمي»: the ZATCA QR payload, the company-profile checks and a rendered document (font embedded, pages numbered).</summary>
public class OfficialPdfTests
{
    [Fact]
    public void Zatca_tlv_round_trips_the_five_fields_in_utf8()
    {
        var at = new DateTimeOffset(2026, 12, 14, 12, 0, 0, TimeSpan.FromHours(3));
        var b64 = OfficialPdf.ZatcaTlv("شركة فيول آب", "310122393500003", at, 1103.72m, 143.96m);
        var raw = Convert.FromBase64String(b64);
        Assert.Equal(1, raw[0]);
        Assert.Equal(Encoding.UTF8.GetByteCount("شركة فيول آب"), raw[1]);   // the length is in bytes, not characters
        var t = OfficialPdf.ReadTlv(b64);
        Assert.Equal("شركة فيول آب", t[1]);
        Assert.Equal("310122393500003", t[2]);
        Assert.Equal("2026-12-14T09:00:00Z", t[3]);   // UTC
        Assert.Equal("1103.72", t[4]);
        Assert.Equal("143.96", t[5]);
    }

    [Theory]
    [InlineData("310122393500003", true)]
    [InlineData(" 310122393500003 ", true)]
    [InlineData("31012239350000", false)]
    [InlineData("210122393500003", false)]
    [InlineData("31012239350000A", false)]
    public void Vat_number_is_15_digits_starting_and_ending_with_3(string v, bool good)
    {
        if (good) Assert.Equal(v.Trim(), CompanyProfile.ValidVat(v));
        else Assert.Throws<DomainException>(() => CompanyProfile.ValidVat(v));
    }

    private static readonly byte[] Png1 = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");

    [Fact]
    public void Logo_must_be_a_real_png_or_jpeg()
    {
        var ok = "data:image/png;base64," + Convert.ToBase64String(Png1);
        Assert.Equal(ok, CompanyProfile.ValidLogo(ok));
        Assert.Throws<DomainException>(() => CompanyProfile.ValidLogo("data:image/jpeg;base64," + Convert.ToBase64String(Png1)));   // declared type ≠ content
        Assert.Throws<DomainException>(() => CompanyProfile.ValidLogo("data:image/png;base64," + Convert.ToBase64String(Encoding.ASCII.GetBytes("<svg/>"))));
        Assert.Throws<DomainException>(() => CompanyProfile.ValidLogo("data:image/svg+xml;base64,PHN2Zy8+"));
        Assert.Throws<DomainException>(() => CompanyProfile.ValidLogo("data:image/png;base64," + Convert.ToBase64String([.. Png1, .. new byte[CompanyProfile.MaxLogoBytes]])));
        Assert.Equal(Png1, CompanyProfile.LogoBytes(ok));
        Assert.Null(CompanyProfile.LogoBytes("garbage"));
    }

    [Fact]
    public void Render_makes_a_pdf_with_the_embedded_arabic_font_on_numbered_pages()
    {
        var table = new PdfTable { Headers = ["#", "البيان", "المبلغ"], Widths = [-24, 5, 2], Numeric = [true, false, true] };
        for (var i = 1; i <= 80; i++) table.Rows.Add([i.ToString(), $"بند رقم {i} — نقل ديزل إلى الموقع", OfficialPdf.Money(i * 10.5m)]);
        var doc = new OfficialDoc
        {
            Title = "فاتورة", No = "INV-TEST-1", StatusLabel = "مصدرة",
            Meta = [("تاريخ الإصدار", "2026-12-14")], Parties = [("العميل", "شركة الخليج للمقاولات")], Tables = [table],
            Totals = [("الإجمالي", "100.00 ر.س", true)], Notes = ["ملاحظة"], QrPayload = "https://example.invalid/x", QrCaption = "رابط",
        };
        var pdf = OfficialPdf.Render(doc, new CompanyProfile("شركة فيول آب", "SAR", 0.15m, "310122393500003", "الرياض", Png1));
        var s = Encoding.Latin1.GetString(pdf);
        Assert.StartsWith("%PDF-", s);
        Assert.Contains("IBMPlexSansArabic", s);   // the OFL font is embedded (subset), not taken from the host
        Assert.True(System.Text.RegularExpressions.Regex.Matches(s, @"/Type\s*/Page[^s]").Count >= 2, "80 lines run over more than one page");
    }
}
