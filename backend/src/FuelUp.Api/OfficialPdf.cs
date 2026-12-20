using System.Globalization;
using System.Reflection;
using System.Text;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;
using QRCoder;
using QuestPDF.Drawing;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace FuelUp.Api;

/// <summary>
/// «PDF رسمي»: the server-made A4 PDF of the main financial documents (quote, customer invoice, carrier bill, progress certificate), drawn with
/// QuestPDF (Community licence) in right-to-left Arabic with the embedded OFL font IBM Plex Sans Arabic (Fonts/, the dashboard's own font), so
/// letters are shaped and joined by HarfBuzz whatever fonts the host has. Header: the company's logo (if uploaded), name, VAT number and address
/// (if set in «إعدادات الشركة»), the document title, number and status; then the dates, the parties, the line items, the totals with VAT, a QR
/// and «صفحة n من m» on every page. Issued invoices of a company with a VAT number carry the ZATCA simplified-invoice QR (TLV, base64);
/// other documents carry a QR of the record's address in the dashboard.
/// </summary>
public static class OfficialPdf
{
    public const string Font = "IBM Plex Sans Arabic";
    private static readonly object Gate = new();
    private static bool ready;

    /// <summary>Licence and fonts, once per process. System fonts are not used: the output is the same on every host (Docker image included).</summary>
    public static void Init()
    {
        lock (Gate)
        {
            if (ready) return;
            QuestPDF.Settings.License = LicenseType.Community;
            QuestPDF.Settings.UseSystemFonts = false;
            QuestPDF.Settings.ThrowOnMissingTextGlyphs = false;   // a rare symbol in user text must not break the document
            var asm = Assembly.GetExecutingAssembly();
            foreach (var n in asm.GetManifestResourceNames().Where(n => n.EndsWith(".ttf", StringComparison.OrdinalIgnoreCase)))
            {
                using var s = asm.GetManifestResourceStream(n)!;
                FontManager.RegisterFontFromStream(s);
            }
            ready = true;
        }
    }

    public static string Money(decimal v) => v.ToString("#,0.00", CultureInfo.InvariantCulture);
    public static string Num(decimal v) => v.ToString("#,0.##", CultureInfo.InvariantCulture);
    public static string Day(DateOnly? d) => d?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "—";
    /// <summary>The currency as written on the documents: «ر.س» for SAR (as on every screen), else its ISO code.</summary>
    public static string Cur(string iso) => iso == "SAR" ? "ر.س" : iso;
    public static string Pct(decimal rate) => (rate * 100).ToString("0.##", CultureInfo.InvariantCulture) + "%";

    public static byte[] Render(OfficialDoc d, CompanyProfile co)
    {
        Init();
        var ink = "#1B1F3B"; var muted = "#5B6178"; var line = "#D9DCE8"; var soft = "#F2F3FA"; var brand = "#3C3FB5";
        return Document.Create(doc => doc.Page(page =>
        {
            page.Size(PageSizes.A4);
            page.Margin(14, Unit.Millimetre);
            page.ContentFromRightToLeft();
            page.DefaultTextStyle(x => x.FontFamily(Font).FontSize(9.5f).FontColor(ink));

            page.Header().PaddingBottom(8).Column(h =>
            {
                h.Item().Row(r =>
                {
                    r.RelativeItem().Column(c =>
                    {
                        c.Item().Text(co.Name).FontSize(14).Bold();
                        if (co.VatNumber is { } vat) c.Item().Text(t => { t.Span("الرقم الضريبي: ").FontColor(muted); t.Span(vat); });
                        if (co.Address is { } addr) c.Item().Text(addr).FontColor(muted);
                    });
                    if (co.Logo is { } logo) r.ConstantItem(110).Height(48).AlignLeft().AlignMiddle().Image(logo).FitArea();
                });
                h.Item().PaddingTop(8).BorderBottom(1.5f).BorderColor(brand).PaddingBottom(6).Row(r =>
                {
                    r.RelativeItem().Text(t =>
                    {
                        t.Span(d.Title).FontSize(16).Bold().FontColor(brand);
                        t.Span("  ");
                        t.Span(d.No).FontSize(13).Bold();
                    });
                    if (d.StatusLabel is { } st) r.AutoItem().AlignMiddle().Background(soft).PaddingVertical(3).PaddingHorizontal(8).Text(st).Bold();
                });
            });

            page.Content().Column(col =>
            {
                col.Spacing(10);
                // dates and references | the other party
                col.Item().Row(r =>
                {
                    r.Spacing(12);
                    r.RelativeItem().Element(Facts(d.Meta, muted, line));
                    if (d.Parties.Count > 0) r.RelativeItem().Element(Facts(d.Parties, muted, line));
                });
                foreach (var t in d.Tables) col.Item().Element(Table(t, muted, line, soft));
                // totals beside the QR
                col.Item().Row(r =>
                {
                    r.Spacing(12);
                    if (d.QrPayload is { } qr) r.ConstantItem(120).Column(q =>
                    {
                        q.Item().Width(110).Height(110).Image(QrPng(qr)).FitArea();
                        if (d.QrCaption is { } cap) q.Item().PaddingTop(2).Text(cap).FontSize(7).FontColor(muted);
                    });
                    r.RelativeItem();
                    if (d.Totals.Count > 0) r.ConstantItem(250).AlignTop().Border(1).BorderColor(line).Column(c =>
                    {
                        foreach (var (k, v, strong) in d.Totals)
                            c.Item().Background(strong ? soft : Colors.White).BorderBottom(0.5f).BorderColor(line).PaddingVertical(4).PaddingHorizontal(8).Row(x =>
                            {
                                { var kt = x.RelativeItem().Text(k).FontColor(strong ? ink : muted); if (strong) kt.Bold(); }
                                { var vt = x.AutoItem().Text(v); if (strong) vt.Bold(); }
                            });
                    });
                });
                foreach (var note in d.Notes.Where(n => !string.IsNullOrWhiteSpace(n)))
                    col.Item().Background(soft).Padding(8).Text(note).FontColor(muted);
            });

            page.Footer().BorderTop(0.5f).BorderColor(line).PaddingTop(4).Row(r =>
            {
                r.RelativeItem().Text($"{co.Name} · {d.Title} {d.No}").FontSize(8).FontColor(muted);
                r.AutoItem().Text(t =>
                {
                    t.DefaultTextStyle(x => x.FontSize(8).FontColor(muted));
                    t.Span("صفحة "); t.CurrentPageNumber(); t.Span(" من "); t.TotalPages();
                });
                r.RelativeItem().AlignLeft().Text($"صدر في {Ksa.Text(DateTimeOffset.UtcNow)}").FontSize(8).FontColor(muted);
            });
        }))
        .WithMetadata(new DocumentMetadata { Title = $"{d.Title} {d.No}", Author = co.Name, Creator = "FuelUp", Producer = "FuelUp", Language = "ar-SA" })
        .GeneratePdf();
    }

    private static Action<IContainer> Facts(List<(string K, string V)> items, string muted, string line) => c => c.Border(1).BorderColor(line).Padding(8).Column(col =>
    {
        col.Spacing(3);
        foreach (var (k, v) in items)
            col.Item().Row(r => { r.ConstantItem(95).Text(k).FontColor(muted); r.RelativeItem().Text(string.IsNullOrWhiteSpace(v) ? "—" : v); });
    });

    private static Action<IContainer> Table(PdfTable t, string muted, string line, string soft) => c => c.Column(col =>
    {
        if (t.Title is { } title) col.Item().PaddingBottom(4).Text(title).FontSize(11).Bold();
        col.Item().DefaultTextStyle(x => x.FontSize(t.FontSize)).Table(tb =>
        {
            tb.ColumnsDefinition(cd => { foreach (var w in t.Widths) if (w < 0) cd.ConstantColumn(-w); else cd.RelativeColumn(w); });
            tb.Header(h =>
            {
                for (var i = 0; i < t.Headers.Length; i++)
                {
                    var cell = h.Cell().Background(soft).BorderBottom(1).BorderColor(line).PaddingVertical(4).PaddingHorizontal(5);
                    (t.Numeric[i] ? cell.AlignLeft() : cell).Text(t.Headers[i]).Bold().FontSize(t.FontSize - 0.5f);
                }
            });
            foreach (var row in t.Rows)
                for (var i = 0; i < t.Headers.Length; i++)
                {
                    var cell = tb.Cell().BorderBottom(0.5f).BorderColor(line).PaddingVertical(3.5f).PaddingHorizontal(5);
                    (t.Numeric[i] ? cell.AlignLeft() : cell).Text(i < row.Length ? row[i] ?? "" : "");
                }
            if (t.Footer is { } f)
                for (var i = 0; i < t.Headers.Length; i++)
                {
                    var cell = tb.Cell().Background(soft).PaddingVertical(4).PaddingHorizontal(5);
                    (t.Numeric[i] ? cell.AlignLeft() : cell).Text(i < f.Length ? f[i] ?? "" : "").Bold();
                }
        });
        if (t.Rows.Count == 0) col.Item().Padding(8).Text("لا بنود.").FontColor(muted);
    });

    public static byte[] QrPng(string payload)
    {
        using var gen = new QRCodeGenerator();
        using var data = gen.CreateQrCode(payload, QRCodeGenerator.ECCLevel.M);
        return new PngByteQRCode(data).GetGraphic(8);
    }

    /// <summary>
    /// ZATCA (هيئة الزكاة والضريبة والجمارك) simplified tax invoice QR, phase 1: TLV of seller name (1), VAT registration number (2), invoice time
    /// stamp ISO 8601 (3), total with VAT (4) and VAT total (5), each value UTF-8, the whole base64.
    /// </summary>
    public static string ZatcaTlv(string seller, string vatNumber, DateTimeOffset at, decimal total, decimal vat)
    {
        using var ms = new MemoryStream();
        void W(byte tag, string v)
        {
            var b = Encoding.UTF8.GetBytes(v);
            if (b.Length > 255) b = b[..255];
            ms.WriteByte(tag); ms.WriteByte((byte)b.Length); ms.Write(b);
        }
        W(1, seller); W(2, vatNumber); W(3, at.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture));
        W(4, total.ToString("0.00", CultureInfo.InvariantCulture)); W(5, vat.ToString("0.00", CultureInfo.InvariantCulture));
        return Convert.ToBase64String(ms.ToArray());
    }

    /// <summary>Decodes a ZATCA TLV payload (tests and the audit detail).</summary>
    public static Dictionary<int, string> ReadTlv(string base64)
    {
        var b = Convert.FromBase64String(base64); var r = new Dictionary<int, string>();
        for (var i = 0; i + 1 < b.Length;) { int tag = b[i], len = b[i + 1]; r[tag] = Encoding.UTF8.GetString(b, i + 2, len); i += 2 + len; }
        return r;
    }
}

public sealed class PdfTable
{
    public string? Title { get; init; }
    public required string[] Headers { get; init; }
    /// <summary>Relative widths; a negative value is a fixed width in points.</summary>
    public required float[] Widths { get; init; }
    public required bool[] Numeric { get; init; }
    public List<string?[]> Rows { get; init; } = [];
    public string?[]? Footer { get; init; }
    public float FontSize { get; init; } = 9.5f;
}

public sealed class OfficialDoc
{
    public required string Title { get; init; }
    public required string No { get; init; }
    public string? StatusLabel { get; init; }
    public List<(string K, string V)> Meta { get; init; } = [];
    public List<(string K, string V)> Parties { get; init; } = [];
    public List<PdfTable> Tables { get; init; } = [];
    public List<(string K, string V, bool Strong)> Totals { get; init; } = [];
    public List<string?> Notes { get; init; } = [];
    public string? QrPayload { get; set; }
    public string? QrCaption { get; set; }
}

/// <summary>
/// The seller block of official documents: the company name, plus the VAT registration number, address and logo kept in the company's settings
/// («إعدادات الشركة»; keys company.vatNumber, company.address, company.logo — a PNG/JPEG data URL).
/// </summary>
public sealed record CompanyProfile(string Name, string Currency, decimal VatRate, string? VatNumber, string? Address, byte[]? Logo)
{
    public const string VatKey = "company.vatNumber", AddressKey = "company.address", LogoKey = "company.logo";
    public const int MaxLogoBytes = 300 * 1024;

    public static async Task<CompanyProfile> LoadAsync(FuelUpDb db, CancellationToken ct = default)
    {
        var c = await CompanySettings.GetAsync(db, ct);
        var s = await db.Settings.Where(x => x.Key == VatKey || x.Key == AddressKey || x.Key == LogoKey).ToDictionaryAsync(x => x.Key, x => x.Value, ct);
        return new CompanyProfile(c.Name, c.Currency, c.VatRate, Blank(s.GetValueOrDefault(VatKey)), Blank(s.GetValueOrDefault(AddressKey)), LogoBytes(s.GetValueOrDefault(LogoKey)));
    }

    private static string? Blank(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();

    public static byte[]? LogoBytes(string? dataUrl)
    {
        if (string.IsNullOrWhiteSpace(dataUrl)) return null;
        var i = dataUrl.IndexOf(";base64,", StringComparison.Ordinal);
        try { return i < 0 ? null : Convert.FromBase64String(dataUrl[(i + 8)..]); } catch (FormatException) { return null; }
    }

    /// <summary>A PNG or JPEG data URL of at most 300 KB, checked by its magic bytes (the declared type must match). Returns the normalised URL.</summary>
    public static string ValidLogo(string dataUrl)
    {
        var m = System.Text.RegularExpressions.Regex.Match(dataUrl.Trim(), @"^data:image/(png|jpeg);base64,([A-Za-z0-9+/=]+)$");
        if (!m.Success) throw new DomainException("الشعار يجب أن يكون صورة PNG أو JPEG.");
        byte[] b;
        try { b = Convert.FromBase64String(m.Groups[2].Value); } catch (FormatException) { throw new DomainException("ملف الشعار تالف."); }
        if (b.Length == 0 || b.Length > MaxLogoBytes) throw new DomainException("حجم الشعار يجب ألا يتجاوز 300 كيلوبايت.");
        var png = b.Length > 8 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47;
        var jpg = b.Length > 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF;
        if (!(m.Groups[1].Value == "png" ? png : jpg)) throw new DomainException("محتوى الشعار لا يطابق نوع الصورة.");
        return $"data:image/{m.Groups[1].Value};base64,{Convert.ToBase64String(b)}";
    }

    /// <summary>ZATCA VAT registration number: 15 digits, first and last «3».</summary>
    public static string ValidVat(string v)
    {
        var t = v.Trim();
        if (!System.Text.RegularExpressions.Regex.IsMatch(t, "^3[0-9]{13}3$")) throw new DomainException("الرقم الضريبي 15 رقمًا يبدأ وينتهي بالرقم 3.");
        return t;
    }
}
