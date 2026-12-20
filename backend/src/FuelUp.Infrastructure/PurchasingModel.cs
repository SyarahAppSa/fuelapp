using FuelUp.Domain;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Infrastructure;

/// <summary>«المشتريات والمستودعات» and «الصيانة» tables (docs/PURCHASING.md). Kept apart from FuelUpDb.cs so parallel modules touch one line there.
/// Every table has company_id, so DbHardening puts it under FORCE row-level security like the rest.</summary>
public partial class FuelUpDb
{
    public DbSet<ItemCategory> ItemCategories => Set<ItemCategory>();
    public DbSet<Supplier> Suppliers => Set<Supplier>();
    public DbSet<PurchaseRequest> PurchaseRequests => Set<PurchaseRequest>();
    public DbSet<Rfq> Rfqs => Set<Rfq>();
    public DbSet<SupplierQuote> SupplierQuotes => Set<SupplierQuote>();
    public DbSet<PurchaseOrder> PurchaseOrders => Set<PurchaseOrder>();
    public DbSet<GoodsReceipt> GoodsReceipts => Set<GoodsReceipt>();
    public DbSet<PurchaseReturn> PurchaseReturns => Set<PurchaseReturn>();
    public DbSet<LandedCost> LandedCosts => Set<LandedCost>();
    public DbSet<InvoiceMatch> InvoiceMatches => Set<InvoiceMatch>();
    public DbSet<StockIssue> StockIssues => Set<StockIssue>();
    public DbSet<StockTransfer> StockTransfers => Set<StockTransfer>();
    public DbSet<StockAdjustment> StockAdjustments => Set<StockAdjustment>();
    public DbSet<Stocktake> Stocktakes => Set<Stocktake>();
    public DbSet<InventoryEvent> InventoryEvents => Set<InventoryEvent>();
    public DbSet<MaintenancePlan> MaintenancePlans => Set<MaintenancePlan>();
    public DbSet<AssetReading> AssetReadings => Set<AssetReading>();
    public DbSet<WsMaster> WsMasters => Set<WsMaster>();
    public DbSet<WsTechnician> WsTechnicians => Set<WsTechnician>();
    public DbSet<WsServiceType> WsServiceTypes => Set<WsServiceType>();
    public DbSet<WsCustomer> WsCustomers => Set<WsCustomer>();
    public DbSet<WsVehicle> WsVehicles => Set<WsVehicle>();
    public DbSet<WsJob> WsJobs => Set<WsJob>();

    private static void ConfigurePurchasing(ModelBuilder b)
    {
        b.Entity<PartCatalog>(e =>
        {
            e.Property(x => x.Type).HasConversion<string>();
            Json(e.Property(x => x.Units)); Json(e.Property(x => x.Components)); Json(e.Property(x => x.PreferredSupplierIds));
            e.HasIndex(x => new { x.CompanyId, x.Barcode }).IsUnique().HasFilter("barcode IS NOT NULL").HasDatabaseName("ux_part_catalog_barcode");
            e.HasIndex(x => x.CategoryId);
        });
        b.Entity<Warehouse>(e =>
        {
            e.Property(x => x.Kind).HasConversion<string>();
            Json(e.Property(x => x.Bins));
            e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique().HasFilter("code IS NOT NULL").HasDatabaseName("ux_warehouses_code");
            e.HasIndex(x => x.TankId).IsUnique().HasFilter("tank_id IS NOT NULL").HasDatabaseName("ux_warehouses_tank");   // a tank is one fuel warehouse
        });
        b.Entity<PartMovement>(e => { e.HasIndex(x => new { x.SourceType, x.SourceId }); e.HasIndex(x => new { x.CatalogId, x.At }); });
        b.Entity<WorkOrder>(e => { Json(e.Property(x => x.Labour)); Json(e.Property(x => x.External)); e.HasIndex(x => x.PlanId); });

        b.Entity<ItemCategory>(e => { e.ToTable("item_categories"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); e.HasIndex(x => x.ParentId); });
        b.Entity<Supplier>(e => { e.ToTable("suppliers"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique(); Json(e.Property(x => x.Categories)); });
        b.Entity<PurchaseRequest>(e =>
        {
            e.ToTable("purchase_requests"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => new { x.CompanyId, x.Status });
            e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines));
        });
        b.Entity<Rfq>(e =>
        {
            e.ToTable("rfqs"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.Property(x => x.Status).HasConversion<string>();
            Json(e.Property(x => x.Lines)); Json(e.Property(x => x.RequestIds)); Json(e.Property(x => x.SupplierIds));
        });
        b.Entity<SupplierQuote>(e =>
        {
            e.ToTable("supplier_quotes"); e.HasIndex(x => new { x.RfqId, x.SupplierId }).IsUnique();   // one quotation per supplier per RFQ (a revision replaces it)
            e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines));
        });
        b.Entity<PurchaseOrder>(e =>
        {
            e.ToTable("purchase_orders"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.SupplierId); e.HasIndex(x => new { x.CompanyId, x.Status });
            e.HasIndex(x => x.QuoteId).IsUnique().HasFilter("quote_id IS NOT NULL").HasDatabaseName("ux_purchase_orders_quote");   // a quotation is awarded once
            e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines)); Json(e.Property(x => x.Approvals)); Json(e.Property(x => x.RequestIds));
        });
        b.Entity<GoodsReceipt>(e =>
        {
            e.ToTable("goods_receipts"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.PurchaseOrderId); e.HasIndex(x => x.SupplierId);
            e.HasIndex(x => new { x.CompanyId, x.ClientId }).IsUnique().HasFilter("client_id IS NOT NULL").HasDatabaseName("ux_goods_receipts_client");
            e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines));
        });
        b.Entity<PurchaseReturn>(e => { e.ToTable("purchase_returns"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.GoodsReceiptId); e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines)); });
        b.Entity<LandedCost>(e =>
        {
            e.ToTable("landed_costs"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.Property(x => x.Status).HasConversion<string>(); e.Property(x => x.Method).HasConversion<string>();
            Json(e.Property(x => x.GoodsReceiptIds)); Json(e.Property(x => x.Charges)); Json(e.Property(x => x.Allocations));
        });
        b.Entity<InvoiceMatch>(e =>
        {
            e.ToTable("invoice_matches"); e.HasIndex(x => x.PurchaseOrderId);
            e.HasIndex(x => new { x.CompanyId, x.SupplierId, x.SupplierInvoiceNo }).IsUnique();   // a supplier invoice is matched once
            Json(e.Property(x => x.Lines));
        });
        b.Entity<StockIssue>(e =>
        {
            e.ToTable("stock_issues"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.WorkOrderId); e.HasIndex(x => x.VehicleId); e.HasIndex(x => x.WarehouseId);
            e.HasIndex(x => new { x.CompanyId, x.ClientId }).IsUnique().HasFilter("client_id IS NOT NULL").HasDatabaseName("ux_stock_issues_client");
            e.Property(x => x.Status).HasConversion<string>(); e.Property(x => x.Target).HasConversion<string>(); Json(e.Property(x => x.Lines));
        });
        b.Entity<StockTransfer>(e => { e.ToTable("stock_transfers"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines)); });
        b.Entity<StockAdjustment>(e => { e.ToTable("stock_adjustments"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => new { x.CompanyId, x.Status }); e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines)); });
        b.Entity<Stocktake>(e =>
        {
            e.ToTable("stocktakes"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.Property(x => x.Status).HasConversion<string>(); Json(e.Property(x => x.Lines));
            // one open stocktake per warehouse
            e.HasIndex(x => x.WarehouseId).IsUnique().HasFilter("status IN ('Draft','Frozen','Submitted')").HasDatabaseName("ux_stocktakes_open");
        });
        b.Entity<InventoryEvent>(e => { e.ToTable("inventory_events"); e.HasIndex(x => new { x.CompanyId, x.Key }).IsUnique(); e.HasIndex(x => new { x.SourceType, x.SourceId }); e.HasIndex(x => x.GlStatus); Json(e.Property(x => x.Lines)); });
        b.Entity<MaintenancePlan>(e => { e.ToTable("maintenance_plans"); e.HasIndex(x => x.VehicleId); e.HasIndex(x => x.EquipmentId); Json(e.Property(x => x.Parts)); });
        b.Entity<AssetReading>(e => { e.ToTable("asset_readings"); e.HasIndex(x => new { x.VehicleId, x.At }); e.HasIndex(x => new { x.EquipmentId, x.At }); });

        // «مركز الخدمة» (external customers' vehicles)
        b.Entity<WsMaster>(e => { e.ToTable("ws_masters"); e.Property(x => x.Kind).HasConversion<string>(); e.HasIndex(x => new { x.CompanyId, x.Kind, x.Code }).IsUnique(); e.HasIndex(x => x.ParentId); });
        b.Entity<WsTechnician>(e => { e.ToTable("ws_technicians"); e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique(); });
        b.Entity<WsServiceType>(e => { e.ToTable("ws_service_types"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); });
        b.Entity<WsCustomer>(e => { e.ToTable("ws_customers"); e.HasIndex(x => new { x.CompanyId, x.Phone }); e.HasIndex(x => new { x.CompanyId, x.Name }); e.HasIndex(x => x.AccountingCustomerId); });
        b.Entity<WsVehicle>(e => { e.ToTable("ws_vehicles"); e.HasIndex(x => new { x.CompanyId, x.Plate }).IsUnique(); e.HasIndex(x => x.CustomerId); });
        b.Entity<WsJob>(e =>
        {
            e.ToTable("ws_jobs"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => new { x.CompanyId, x.Stage }); e.HasIndex(x => x.VehicleId); e.HasIndex(x => x.CustomerId);
            e.HasIndex(x => new { x.CompanyId, x.InvoiceNo }).IsUnique().HasFilter("invoice_no IS NOT NULL").HasDatabaseName("ux_ws_jobs_invoice");
            e.Property(x => x.Stage).HasConversion<string>();
            Json(e.Property(x => x.FaultCodeIds)); Json(e.Property(x => x.Lines)); Json(e.Property(x => x.Time)); Json(e.Property(x => x.Parts)); Json(e.Property(x => x.External)); Json(e.Property(x => x.Photos));
        });
    }

    private static void ConfigurePurchasingPrecision(ModelBuilder b)
    {
        b.Entity<PartCatalog>().Property(x => x.AvgCost).HasColumnType("numeric(18,4)");
        b.Entity<PartCatalog>().Property(x => x.WeightKg).HasColumnType("numeric(14,3)");
        b.Entity<WsJob>().Property(x => x.VatRate).HasColumnType("numeric(6,4)");
    }
}
