using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// «عرض التجارة واللوجستيات» (Seed__TradeScenario=true): CRM, customs clearance, international shipping and storage yards filled with one importer's
/// story in the first company, so a trial can be clicked through right after deploy. Never in production (same rule as <see cref="OpsScenario"/>).
/// Runs the same controller actions a user runs (fixed acting admin):
///   • master data: ports (جدة الإسلامي، الدمام، شنغهاي), customs office, agent, shipping line, HS code, charge items (service / disbursement / cost);
///   • CRM: a lead converted into an opportunity (Proposal), a second lead open, a call with a reminder, a complaint (High), a campaign;
///   • customs: an accepted clearance contract; CL-A (2 × 40' containers) through docs → declaration → inspection → duties paid → released,
///     charges from the contract, a paid payment request (duties 4,800 → disbursement), an agent cost 900, invoiced, issued and partly collected (2,000);
///     CL-B still at «استلام المستندات»;
///   • shipping: SH (sea FCL Shanghai → Jeddah, 2 × 40') booked → departed → arrived, freight sold 9,000 against a line cost 7,200, linked to CL-A;
///   • yards: «ساحة جدة (العرض)» with two zones, an active storage contract (40' at 50/day after 5 free days, handling 150 in / out), the two containers
///     gated in 12 days ago, one gated out 3 days ago.
/// Idempotent: nothing is done when the demo customer exists.
/// </summary>
public static class TradeScenario
{
    public const string CustomerName = "شركة البحر الأحمر للتجارة (العرض)";
    private const string Marker = "trade_scenario";

    public static async Task RunAsync(FuelUpDb db, TenantContext tenant, IConfiguration cfg, IHostEnvironment env, ILogger log)
    {
        if (!OpsScenario.Allowed(cfg, env)) { log.LogError("Seed__TradeScenario is ignored: the demo scenario is never loaded in production (App__Environment)."); return; }
        var company = await db.Companies.IgnoreQueryFilters().OrderBy(c => c.CreatedAt).FirstOrDefaultAsync();
        if (company is null) { log.LogWarning("Trade scenario skipped: no company yet"); return; }
        tenant.Set(company.Id);
        try
        {
            if (await db.Customers.AnyAsync(c => c.Name == CustomerName))
            {
                var done = await db.Settings.AnyAsync(s => s.Key == Marker);
                log.LogWarning("Trade scenario already present in company {Company}{Partial}. Nothing changed.", company.Name, done ? "" : " — INCOMPLETE (an earlier run failed part way)");
                return;
            }
            await CreateAsync(db, tenant, company, cfg, log);
        }
        finally { tenant.Clear(); }
    }

    private static T Ctl<T>(T c) where T : ControllerBase { c.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }; return c; }

    private static async Task CreateAsync(FuelUpDb db, TenantContext tenant, Company company, IConfiguration cfg, ILogger log)
    {
        var admin = await db.Users.Where(u => u.Role == Role.Admin).OrderBy(u => u.CreatedAt).FirstAsync();
        var boss = new Actor(admin.Id, null, Enum.GetValues<Section>().ToDictionary(s => s, _ => PermissionLevel.Edit), company.Id, Role.Admin);
        var actor = ActorAccessor.Fixed(boss, db, tenant);
        var audit = new AuditWriter(db);
        // the same ledger seam as a signed-in user: with «المحاسبة» set up (Seed__AccountingScenario) the scenario's events are posted, else they wait as «pending-gl»
        var events = new TradeEvents(db, new TradeGlPosting(db, new PostingEngine(db, audit), actor, Microsoft.Extensions.Logging.Abstractions.NullLogger<TradeGlPosting>.Instance));
        var invoices = new TradeInvoiceService(db, audit, events);
        var charges = new TradeChargeService(db, audit, events);
        var store = new FileStore(cfg);
        var trade = Ctl(new TradeController(db, actor, audit, invoices, store, null!));
        var crm = Ctl(new CrmController(db, actor, audit));
        var customs = Ctl(new CustomsController(db, actor, audit, charges, invoices, events, new FasahNotConnected()));
        var shipping = Ctl(new ShippingController(db, actor, audit, charges, invoices));
        var yards = Ctl(new YardsController(db, actor, audit, invoices));
        var now = DateTimeOffset.UtcNow;
        var today = DateOnly.FromDateTime(Ksa.Of(now));

        // ── master data
        async Task<Guid> L(string kind, string name, string? code = null, string? group = null, decimal? rate = null, bool vat = false)
        {
            var row = await db.Set<TradeLookup>().FirstOrDefaultAsync(x => x.Kind == kind && x.Name == name);
            if (row != null) return row.Id;
            await trade.AddLookup(new LookupInput(kind, name, code, null, group, rate, vat, 0, null, null, null));
            return (await db.Set<TradeLookup>().FirstAsync(x => x.Kind == kind && x.Name == name)).Id;
        }
        var jeddah = await L("trade.port", "ميناء جدة الإسلامي", "SAJED", "Sea");
        await L("trade.port", "ميناء الملك عبدالعزيز بالدمام", "SADMM", "Sea");
        var shanghai = await L("trade.port", "ميناء شنغهاي", "CNSHA", "Sea");
        var office = await L("customs.office", "جمرك ميناء جدة الإسلامي", "JED");
        var agent = await L("trade.agent", "وكالة الساحل للخدمات الملاحية (العرض)");
        var line = await L("shipping.line", "الخط الملاحي المتحد (العرض)", "UML", "Sea");
        var hs = await L("customs.hs", "أجهزة تكييف الهواء", "8415.10", null, 5);
        var svc = await L("customs.charge", "أتعاب التخليص", "CLR", "Service", 1500, true);
        var handling = await L("customs.charge", "رسوم المناولة والنقل الداخلي", "HDL", "Service", 350, true);
        var duties = await L("customs.charge", "الرسوم الجمركية", "DUT", "Disbursement");
        var agentCost = await L("customs.charge", "عمولة الوكيل الملاحي", "AGC", "Cost");
        var freight = await L("shipping.charge", "أجور الشحن البحري", "OFR", "Freight", null, false);
        await L("crm.sector", "التجارة والاستيراد"); var src = await L("crm.source", "معرض تجاري");
        var cat = await L("crm.category", "عملاء الاستيراد"); var grade = await L("crm.grade", "ذهبي", null, null, 1);
        await L("crm.lostReason", "السعر أعلى من المنافس"); var tcat = await L("crm.ticketCategory", "تأخير في التسليم");

        var cust = new Customer { Name = CustomerName, Site = "جدة — المستودع الرئيسي", Recipient = "أ. خالد", RecipientPhone = "0500000000" };
        db.Customers.Add(cust);
        await db.SaveChangesAsync();
        await crm.SaveProfile(cust.Id, new CrmProfileInput(cat, grade, null, null, null, src, admin.Id, 250000, null, "عميل استيراد أجهزة — عرض تجريبي"));

        // ── CRM
        await crm.AddCampaign(new CrmCampaignInput("حملة معرض الاستيراد (العرض)", "معرض", today.AddDays(-30), today.AddDays(30), 15000, CampaignStatus.Active, null));
        var campaign = (await db.Set<CrmCampaign>().FirstAsync(c => c.Name == "حملة معرض الاستيراد (العرض)")).Id;
        await crm.AddLead(new CrmLeadInput("مؤسسة الواحة للأجهزة (العرض)", "م. فهد", "0550000001", null, "جدة", src, null, null, campaign, admin.Id, "customs", 60000, null));
        var lead1 = await db.Set<CrmLead>().FirstAsync(x => x.Company == "مؤسسة الواحة للأجهزة (العرض)");
        await crm.Qualify(lead1.Id, new CrmQualifyInput("مهتم بالتخليص الشهري"));
        await crm.Convert(lead1.Id, new CrmConvertInput(cust.Id, null, "عقد تخليص سنوي — أجهزة", 120000, today.AddDays(20)));
        var opp = await db.Set<CrmOpportunity>().OrderByDescending(o => o.CreatedAt).FirstAsync();
        await crm.Stage(opp.Id, new CrmStageInput(OppStage.Proposal, null, null, "أُرسل العرض"));
        await crm.AddLead(new CrmLeadInput("شركة النخبة للاستيراد (العرض)", "أ. ريم", "0550000002", null, "الدمام", src, null, null, campaign, admin.Id, "storage", 30000, null));
        await crm.AddActivity(new CrmActivityInput(ActivityType.Call, "متابعة العرض مع العميل", null, now.AddDays(1), now.AddHours(20), admin.Id, cust.Id, null, opp.Id, null, null, null, null));
        await crm.AddTicket(new CrmTicketInput(cust.Id, "تأخر تسليم الحاوية الثانية", "تأخر التسليم يومين عن الموعد", tcat, TicketPriority.High, "هاتف", admin.Id, null, null));

        // ── customs: contract → transactions
        await customs.AddAgreement(new AgreementInput(AgreementKind.Contract, cust.Id, "عقد تخليص الحاويات (العرض)", today.AddDays(-60), today.AddDays(305), 30,
            [new AgreementLineInput(svc, null, AgreementBasis.PerTxn, 1500), new AgreementLineInput(handling, null, AgreementBasis.PerContainer, 350)], null));
        var ag = await db.Set<ClearanceAgreement>().FirstAsync(x => x.CustomerId == cust.Id);
        await customs.SetAgreementStatus(ag.Id, new AgreementStatusInput(AgreementStatus.Active));
        List<CargoUnit> boxes = [new() { No = "MSCU1234565", Size = "40", Type = "HC", Seal = "SL-1001" }, new() { No = "MSCU7654321", Size = "40", Type = "HC", Seal = "SL-1002" }];
        await customs.AddTxn(new ClearanceTxnInput(cust.Id, CustomerName, ClearanceDirection.Import, ClearanceMode.Sea, TransportDocType.BL, "UML-SHA-0457", jeddah, office, agent, ag.Id, hs,
            today.AddDays(-14), boxes, 240, 32000, 480000, "أجهزة تكييف منفصلة", "DEC-2026-11870", today.AddDays(-13), null));
        var txA = await db.Set<ClearanceTxn>().FirstAsync(x => x.DocNo == "UML-SHA-0457");
        await customs.Document(txA.Id, new ClearanceDocInput(ClearanceDocType.BillOfLading, "UML-SHA-0457", true, now.AddDays(-14), null));
        await customs.Document(txA.Id, new ClearanceDocInput(ClearanceDocType.CommercialInvoice, "INV-88120", false, now.AddDays(-14), null));
        await customs.Stage(txA.Id, new ClearanceStageInput(ClearanceStage.DeclarationFiled, null, now.AddDays(-13)));
        await customs.Stage(txA.Id, new ClearanceStageInput(ClearanceStage.Inspection, "معاينة جزئية", now.AddDays(-12)));
        await customs.AddPaymentRequest(new PaymentRequestInput(txA.Id, "هيئة الزكاة والضريبة والجمارك", [new PaymentLineInput(duties, null, 4800)], null));
        var pr = await db.Set<ClearancePaymentRequest>().FirstAsync(x => x.TxnId == txA.Id);
        await customs.Decide(pr.Id, new PayReqDecideInput(true, null));
        await customs.Pay(pr.Id, new PayReqPayInput("SADAD-77120", now.AddDays(-12)));
        await customs.Stage(txA.Id, new ClearanceStageInput(ClearanceStage.DutiesPaid, null, now.AddDays(-12)));
        await customs.Stage(txA.Id, new ClearanceStageInput(ClearanceStage.Released, null, now.AddDays(-12)));
        await customs.FromAgreement(txA.Id);
        await customs.AddCharge(txA.Id, new TradeChargeInput(ChargeSide.Cost, agentCost, null, 1, 900, null, null, null, agent, "AG-5521"));
        await customs.Invoice(new ClearanceInvoiceInput([txA.Id], null));
        var ci = await db.Set<TradeInvoice>().Where(i => i.Module == Modules.Customs && i.CustomerId == cust.Id).OrderByDescending(i => i.CreatedAt).FirstAsync();
        await trade.Issue(ci.Id);
        await trade.Collect(ci.Id, new ReceiptInput(2000, today.AddDays(-5), "تحويل بنكي", "TRF-5541", Guid.NewGuid()));

        await customs.AddTxn(new ClearanceTxnInput(cust.Id, CustomerName, ClearanceDirection.Import, ClearanceMode.Sea, TransportDocType.BL, "UML-SHA-0512", jeddah, office, agent, ag.Id, hs,
            today.AddDays(3), [new() { No = "MSCU2223334", Size = "20" }], 90, 9000, 150000, "قطع غيار مكيفات", null, null, null));
        var txB = await db.Set<ClearanceTxn>().FirstAsync(x => x.DocNo == "UML-SHA-0512");
        await customs.Document(txB.Id, new ClearanceDocInput(ClearanceDocType.BillOfLading, "UML-SHA-0512", false, now.AddDays(-1), "نسخة — الأصل في الطريق"));

        // ── shipping
        await shipping.Add(new ShipmentInput(ShipmentMode.SeaFcl, ShipmentDirection.Import, cust.Id, "Guangzhou Cooling Co.", CustomerName, shanghai, jeddah, line, agent, "BK-77881",
            today.AddDays(-40), "UML-SHA-0457", null, "UML HARMONY", "112W", "FOB", today.AddDays(-35), today.AddDays(-15), boxes,
            [new CargoLine { Description = "أجهزة تكييف منفصلة", Packages = 240, PackageType = "كرتون", WeightKg = 32000, Cbm = 130, HsCode = "8415.10" }],
            [new ShipDoc { Type = ShipDocType.BillOfLading, No = "UML-SHA-0457" }], null));
        var sh = await db.Set<Shipment>().FirstAsync(x => x.BookingNo == "BK-77881");
        await shipping.Milestone(sh.Id, new MilestoneInput(MilestoneCode.BookingConfirmed, null, now.AddDays(-40), "شنغهاي", null));
        await shipping.Milestone(sh.Id, new MilestoneInput(MilestoneCode.Departed, now.AddDays(-35), now.AddDays(-34), "شنغهاي", null));
        await shipping.Milestone(sh.Id, new MilestoneInput(MilestoneCode.Arrived, now.AddDays(-15), now.AddDays(-14), "جدة", null));
        await shipping.AddCharge(sh.Id, new TradeChargeInput(ChargeSide.Revenue, freight, null, 2, 4500, null, null, false, null, null));
        await shipping.AddCharge(sh.Id, new TradeChargeInput(ChargeSide.Cost, freight, null, 2, 3600, null, null, false, line, "UML-INV-3321"));
        await shipping.Links(sh.Id, new ShipmentLinksInput(txA.Id, null));

        // ── yards
        await yards.AddYard(new YardInput("JED-1", "ساحة جدة (العرض)", "جدة", "المنطقة الصناعية الثالثة", null));
        var yard = await db.Set<Yard>().FirstAsync(y => y.Code == "JED-1");
        await yards.AddZone(new ZoneInput(yard.Id, "A", "منطقة الحاويات", ZoneKind.Container, 40));
        await yards.AddZone(new ZoneInput(yard.Id, "B", "المستودع المفتوح", ZoneKind.General, 300));
        var zoneA = await db.Set<YardZone>().FirstAsync(z => z.YardId == yard.Id && z.Code == "A");
        var zoneB = await db.Set<YardZone>().FirstAsync(z => z.YardId == yard.Id && z.Code == "B");
        await yards.AddContract(new StorageContractInput(cust.Id, yard.Id, today.AddDays(-60), null, 30,
            [new StorageRate { Unit = StorageUnit.Container40, PerDay = 50, FreeDays = 5, HandlingIn = 150, HandlingOut = 150 },
             new StorageRate { Unit = StorageUnit.Pallet, PerDay = 4, FreeDays = 7, HandlingIn = 10, HandlingOut = 10 }], null, null));
        var sc = await db.Set<StorageContract>().FirstAsync(x => x.CustomerId == cust.Id);
        await yards.ContractStatus(sc.Id, new ContractStatusInput("Active", null));
        foreach (var b in boxes)
            await yards.GateIn(new GateInInput(b.No, StorageUnit.Container40, 1, "أجهزة تكييف", cust.Id, null, yard.Id, zoneA.Id, null, now.AddDays(-12), ItemCondition.Sound, true, b.Seal,
                null, "ABC 1234", null, "سائق العرض", null, sh.Id, txA.Id, null));
        await yards.GateIn(new GateInInput("LOT-PLT-01", StorageUnit.Pallet, 24, "قطع غيار على طبليات", cust.Id, null, yard.Id, zoneB.Id, "B-07", now.AddDays(-6), ItemCondition.Sound, true, null,
            null, "XYZ 9876", null, null, null, null, null, null));
        var first = await db.Set<YardItem>().FirstAsync(x => x.Ref == boxes[0].No);
        await yards.GateOut(first.Id, new GateOutInput(now.AddDays(-3), ItemCondition.Sound, null, "ABC 1234", null, "سائق العرض", null, "سُلّمت للعميل"));

        db.Settings.Add(new Setting { Key = Marker, Value = now.ToString("O") });
        await db.SaveChangesAsync();
        log.LogWarning("Trade scenario loaded in company {Company}: «{Customer}», clearance {Txn}, invoice {Inv}, shipment {Sh}, yard {Yard}.", company.Name, CustomerName, txA.No, ci.No, sh.No, yard.Name);
    }
}
