using System.Text.Json;
using FuelUp.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace FuelUp.Infrastructure;

/// <summary>
/// Tables of the trade modules (docs/TRADE.md), configured here so the shared <see cref="FuelUpDb"/> changes by one line. Read them with
/// <c>db.Set&lt;T&gt;()</c>. Every table has company_id, so <see cref="DbHardening"/> puts it under the row-level security policy like the rest,
/// and the tenant query filter of FuelUpDb applies (it runs after this configuration).
/// </summary>
public static class TradeModel
{
    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);

    private static void Json<T>(PropertyBuilder<T> p) =>
        p.HasConversion(v => JsonSerializer.Serialize(v, JsonOpts), v => JsonSerializer.Deserialize<T>(v, JsonOpts)!,
            new ValueComparer<T>((a, c) => JsonSerializer.Serialize(a, JsonOpts) == JsonSerializer.Serialize(c, JsonOpts),
                v => JsonSerializer.Serialize(v, JsonOpts).GetHashCode(), v => JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(v, JsonOpts), JsonOpts)!))
         .HasColumnType("jsonb");

    public static void Configure(ModelBuilder b)
    {
        // shared
        b.Entity<TradeLookup>(e => { e.ToTable("trade_lookups"); e.HasIndex(x => new { x.CompanyId, x.Kind, x.Name }).IsUnique(); });
        b.Entity<TradeOpening>(e => { e.ToTable("trade_openings"); e.HasIndex(x => new { x.CompanyId, x.Module, x.PartyType, x.PartyId }).IsUnique(); });
        b.Entity<TradeInvoice>(e =>
        {
            e.ToTable("trade_invoices"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustomerId);
            e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines));
            e.Property(x => x.VatRate).HasColumnType("numeric(6,4)");
        });
        b.Entity<TradeReceipt>(e => { e.ToTable("trade_receipts"); e.HasIndex(x => x.InvoiceId); e.HasIndex(x => new { x.CompanyId, x.ClientId }).IsUnique(); });
        b.Entity<TradeAccountingEvent>(e => { e.ToTable("trade_accounting_events"); e.HasIndex(x => new { x.CompanyId, x.Key }).IsUnique(); e.HasIndex(x => x.SourceId); e.HasIndex(x => x.GlStatus); Json(e.Property(x => x.Lines)); });
        b.Entity<TradeCharge>(e =>
        {
            e.ToTable("trade_charges"); e.HasIndex(x => new { x.OwnerType, x.OwnerId }); e.HasIndex(x => x.InvoiceId); e.HasIndex(x => x.PaymentRequestId);
            e.Property(x => x.Side).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
            e.Property(x => x.Rate).HasColumnType("numeric(14,4)"); e.Property(x => x.Qty).HasColumnType("numeric(14,3)"); e.Property(x => x.FxRate).HasColumnType("numeric(12,6)");
        });

        // CRM
        b.Entity<CrmProfile>(e => { e.ToTable("crm_profiles"); e.HasIndex(x => x.CustomerId).IsUnique(); });
        b.Entity<CrmContact>(e => { e.ToTable("crm_contacts"); e.HasIndex(x => x.CustomerId); e.HasIndex(x => x.LeadId); });
        b.Entity<CrmLead>(e => { e.ToTable("crm_leads"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.Property(x => x.Status).HasConversion<string>(); });
        b.Entity<CrmOpportunity>(e =>
        {
            e.ToTable("crm_opportunities"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustomerId);
            e.Property(x => x.Stage).HasConversion<string>(); Json(e.Property(x => x.History));
        });
        b.Entity<CrmActivity>(e =>
        {
            e.ToTable("crm_activities"); e.HasIndex(x => new { x.OwnerUserId, x.Done }); e.HasIndex(x => x.CustomerId); e.HasIndex(x => x.OpportunityId);
            e.Property(x => x.Type).HasConversion<string>();
        });
        b.Entity<CrmTicket>(e =>
        {
            e.ToTable("crm_tickets"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustomerId);
            e.Property(x => x.Status).HasConversion<string>(); e.Property(x => x.Priority).HasConversion<string>();
        });
        b.Entity<CrmCampaign>(e => { e.ToTable("crm_campaigns"); e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique(); e.Property(x => x.Status).HasConversion<string>(); });

        // customs
        b.Entity<ClearanceAgreement>(e =>
        {
            e.ToTable("clearance_agreements"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustomerId);
            e.Property(x => x.Kind).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines));
        });
        b.Entity<ClearanceTxn>(e =>
        {
            e.ToTable("clearance_txns"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustomerId); e.HasIndex(x => x.ShipmentId);
            e.Property(x => x.Direction).HasConversion<string>(); e.Property(x => x.Mode).HasConversion<string>(); e.Property(x => x.DocType).HasConversion<string>();
            e.Property(x => x.Stage).HasConversion<string>(); Json(e.Property(x => x.Containers));
        });
        b.Entity<ClearanceEvent>(e => { e.ToTable("clearance_events"); e.HasIndex(x => x.TxnId); e.Property(x => x.Stage).HasConversion<string>(); });
        b.Entity<ClearanceDoc>(e => { e.ToTable("clearance_docs"); e.HasIndex(x => x.TxnId); e.Property(x => x.Type).HasConversion<string>(); });
        b.Entity<ClearancePaymentRequest>(e =>
        {
            e.ToTable("clearance_payment_requests"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.TxnId); e.Property(x => x.Status).HasConversion<string>();
            Json(e.Property(x => x.Lines));
        });

        // shipping
        b.Entity<Shipment>(e =>
        {
            e.ToTable("shipments"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustomerId);
            e.Property(x => x.Mode).HasConversion<string>(); e.Property(x => x.Direction).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
            Json(e.Property(x => x.Containers)); Json(e.Property(x => x.Cargo)); Json(e.Property(x => x.Documents));
        });
        b.Entity<ShipmentMilestone>(e => { e.ToTable("shipment_milestones"); e.HasIndex(x => x.ShipmentId); e.Property(x => x.Code).HasConversion<string>(); });

        // yards
        b.Entity<Yard>(e => { e.ToTable("yards"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); });
        b.Entity<YardZone>(e => { e.ToTable("yard_zones"); e.HasIndex(x => new { x.YardId, x.Code }).IsUnique(); e.Property(x => x.Kind).HasConversion<string>(); });
        b.Entity<StorageContract>(e =>
        {
            e.ToTable("storage_contracts"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustomerId);
            e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Rates)); e.Property(x => x.VatRate).HasColumnType("numeric(6,4)");
        });
        b.Entity<YardItem>(e =>
        {
            e.ToTable("yard_items"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => new { x.CustomerId, x.Status }); e.HasIndex(x => x.ZoneId);
            e.Property(x => x.Unit).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
            e.Property(x => x.InCondition).HasConversion<string>(); e.Property(x => x.OutCondition).HasConversion<string>(); e.Property(x => x.Qty).HasColumnType("numeric(14,3)");
        });
        b.Entity<YardMove>(e =>
        {
            e.ToTable("yard_moves"); e.HasIndex(x => x.ItemId); e.Property(x => x.Type).HasConversion<string>(); e.Property(x => x.Condition).HasConversion<string>();
        });
    }

    /// <summary>numeric(14,2) for money is set by FuelUpDb for every decimal; these keep their finer scale (set after it).</summary>
    public static void Scales(ModelBuilder b)
    {
        b.Entity<TradeInvoice>().Property(x => x.VatRate).HasColumnType("numeric(6,4)");
        b.Entity<StorageContract>().Property(x => x.VatRate).HasColumnType("numeric(6,4)");
        b.Entity<TradeCharge>().Property(x => x.Rate).HasColumnType("numeric(14,4)");
        b.Entity<TradeCharge>().Property(x => x.Qty).HasColumnType("numeric(14,3)");
        b.Entity<TradeCharge>().Property(x => x.FxRate).HasColumnType("numeric(12,6)");
        b.Entity<YardItem>().Property(x => x.Qty).HasColumnType("numeric(14,3)");
    }
}
