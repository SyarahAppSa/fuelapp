using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

public record TradeChargeInput(ChargeSide? Side, Guid? ChargeTypeId, [StringLength(150)] string? Name, [Range(typeof(decimal), "0.001", "1000000")] decimal Qty,
    [Range(typeof(decimal), "0", "100000000")] decimal Rate, [StringLength(3, MinimumLength = 3)] string? Currency, [Range(typeof(decimal), "0.000001", "10000")] decimal? FxRate,
    bool? Vatable, Guid? VendorId, [StringLength(80)] string? Ref);
public record VoidInput([Required, StringLength(300, MinimumLength = 3)] string Reason);

/// <summary>
/// Financial lines of clearance transactions and shipments (<see cref="TradeCharge"/>): add, void, view, and the draft invoice built from the open
/// revenue and disbursement lines. A cost line (agent / supplier) is raised to accounting when recorded (Cost) and reversed when voided.
/// </summary>
public class TradeChargeService(FuelUpDb db, AuditWriter audit, TradeEvents events)
{
    public static string ChargeKind(string module) => module == Modules.Shipping ? "shipping.charge" : "customs.charge";
    public static string ServiceType(string module, ChargeSide s) => (module, s) switch
    {
        (Modules.Customs, ChargeSide.Revenue) => "customs.clearance", (Modules.Customs, ChargeSide.Disbursement) => "customs.disbursement", (Modules.Customs, _) => "customs.cost",
        (_, ChargeSide.Revenue) => "shipping.freight", (_, ChargeSide.Disbursement) => "shipping.disbursement", _ => "shipping.cost",
    };
    public static string SideLabel(ChargeSide s, string module) => s switch
    {
        ChargeSide.Revenue => module == Modules.Shipping ? "بيع" : "إيراد خدمة", ChargeSide.Disbursement => "مصروف نيابة عن العميل", _ => module == Modules.Shipping ? "شراء" : "تكلفة",
    };

    public async Task<TradeCharge> AddAsync(Actor a, string module, string ownerType, Guid ownerId, string ownerNo, Guid customerId, TradeChargeInput i)
    {
        var type = await TradeNames.EnsureAsync(db, i.ChargeTypeId, ChargeKind(module), "البند");
        var side = i.Side ?? type?.Group switch { "Disbursement" => ChargeSide.Disbursement, "Cost" => ChargeSide.Cost, _ => ChargeSide.Revenue };
        var name = TradeNames.Clean(i.Name, 150) ?? type?.Name ?? throw new DomainException("اختر البند أو اكتب اسمه.");
        TradeLookup? vendor = null;
        if (i.VendorId is { } vid)
            vendor = await db.Set<TradeLookup>().FirstOrDefaultAsync(l => l.Id == vid && (l.Kind == "trade.agent" || l.Kind == "shipping.line")) ?? throw new NotFoundException("الوكيل أو المورد");
        if (side == ChargeSide.Cost && vendor is null) throw new DomainException("حدّد الوكيل أو المورد لبند التكلفة.");
        var c = await CompanySettings.GetAsync(db);
        var fx = i.FxRate ?? 1m;
        var cur = (TradeNames.Clean(i.Currency, 3) ?? c.Currency).ToUpperInvariant();
        if (cur == c.Currency && fx != 1m) throw new DomainException("سعر الصرف 1 لعملة الشركة.");
        var ch = new TradeCharge
        {
            Module = module, OwnerType = ownerType, OwnerId = ownerId, ChargeTypeId = type?.Id, Name = name, Side = side, Qty = i.Qty, Rate = i.Rate, Currency = cur, FxRate = fx,
            Amount = TradeMath.Round(i.Qty * i.Rate * fx), Vatable = side == ChargeSide.Revenue && (i.Vatable ?? type?.Vatable ?? true), VendorId = vendor?.Id, VendorName = vendor?.Name,
            Ref = TradeNames.Clean(i.Ref, 80), CreatedBy = a.UserId,
        };
        if (ch.Amount <= 0) throw new DomainException("المبلغ يجب أن يكون أكبر من صفر.");
        db.Set<TradeCharge>().Add(ch);
        if (side == ChargeSide.Cost)
            await events.RaiseAsync(a, new TradeAccountingEvent
            {
                Key = $"charge:{ch.Id}:cost", Module = module, Kind = "Cost", SourceType = ownerType, SourceId = ownerId, SourceNo = ownerNo, Date = TradeNames.Today(c), CustomerId = customerId,
                Party = vendor!.Name, Currency = c.Currency,
                Lines = [new TradeAccountingLine { ServiceType = ServiceType(module, side), Description = $"{name} — {ownerNo}", Net = ch.Amount, RefType = "charge", RefId = ch.Id, VendorId = vendor.Id, Vendor = vendor.Name }],
            });
        audit.Write(a, ownerType, ownerId, "بند مالي", $"{ownerNo} · {SideLabel(side, module)} · {name} · {ch.Amount:0.00}" + (vendor is null ? "" : $" · {vendor.Name}"));
        return ch;
    }

    public async Task VoidAsync(Actor a, TradeCharge ch, string ownerNo, string reason)
    {
        if (ch.Status == ChargeStatus.Void) throw new DomainException("البند ملغى.");
        if (ch.Status == ChargeStatus.Invoiced) throw new DomainException("البند في فاتورة؛ ألغِ الفاتورة أولًا.");
        if (ch.PaymentRequestId != null) throw new DomainException("البند من طلب صرف مدفوع؛ لا يُلغى.");
        ch.Status = ChargeStatus.Void; ch.VoidReason = reason.Trim();
        if (ch.Side == ChargeSide.Cost)
        {
            var c = await CompanySettings.GetAsync(db);
            await events.RaiseAsync(a, new TradeAccountingEvent
            {
                Key = $"charge:{ch.Id}:void", Module = ch.Module, Kind = "Reversal", SourceType = ch.OwnerType, SourceId = ch.OwnerId, SourceNo = ownerNo, Date = TradeNames.Today(c),
                Party = ch.VendorName, Currency = c.Currency,
                Lines = [new TradeAccountingLine { ServiceType = ServiceType(ch.Module, ch.Side), Description = $"عكس: {ch.Name} — {ownerNo}", Net = -ch.Amount, RefType = "charge", RefId = ch.Id, VendorId = ch.VendorId, Vendor = ch.VendorName }],
            });
        }
        audit.Write(a, ch.OwnerType, ch.OwnerId, "إلغاء بند مالي", $"{ownerNo} · {ch.Name} · {ch.Amount:0.00} — {reason.Trim()}");
    }

    public static object View(TradeCharge c, Dictionary<Guid, string>? invNos = null) => new
    {
        c.Id, c.Side, sideLabel = SideLabel(c.Side, c.Module), c.ChargeTypeId, c.Name, c.Qty, c.Rate, c.Currency, c.FxRate, c.Amount, c.Vatable, c.VendorId, c.VendorName, c.Ref,
        c.Status, statusLabel = c.Status switch { ChargeStatus.Open => "مفتوح", ChargeStatus.Invoiced => "مفوتر", _ => "ملغى" }, c.VoidReason, c.InvoiceId,
        invoiceNo = c.InvoiceId is { } i && invNos != null ? invNos.GetValueOrDefault(i) : null, c.PaymentRequestId, c.CreatedAt,
    };

    /// <summary>Invoice lines of open revenue (with VAT) and disbursement (at cost) charges; the charges are reserved for the invoice.</summary>
    public static List<TradeInvoiceLine> Lines(IEnumerable<(TradeCharge Charge, string OwnerNo)> charges, decimal vatRate)
    {
        var lines = new List<TradeInvoiceLine>();
        foreach (var (ch, no) in charges.Where(x => x.Charge.Status == ChargeStatus.Open && x.Charge.Side != ChargeSide.Cost))
        {
            var pass = ch.Side == ChargeSide.Disbursement;
            var l = TradeMath.Line(0, ServiceType(ch.Module, ch.Side), $"{ch.Name} — {no}", 1, ch.Amount, ch.Vatable, pass, vatRate);
            l.RefType = "charge"; l.RefId = ch.Id; l.RefNo = no;
            lines.Add(l);
        }
        return lines;
    }
}
