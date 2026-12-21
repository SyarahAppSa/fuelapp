using System.Text.Json;
using FuelUp.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace FuelUp.Infrastructure;

public partial class FuelUpDb(DbContextOptions<FuelUpDb> options, TenantContext? tenant = null) : DbContext(options)
{
    /// <summary>Company of the current request. Null in the API means "not signed in yet": tenant tables then return no rows.</summary>
    public Guid? CurrentCompanyId => tenant?.CompanyId;
    /// <summary>False only for unit tests and tools that build the context by hand without a tenant.</summary>
    public bool TenantFilterOn => tenant != null;

    public DbSet<Company> Companies => Set<Company>();
    public DbSet<UserSession> Sessions => Set<UserSession>();
    public DbSet<User> Users => Set<User>();
    public DbSet<UserPermission> UserPermissions => Set<UserPermission>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<Station> Stations => Set<Station>();
    public DbSet<Vehicle> Vehicles => Set<Vehicle>();
    public DbSet<Driver> Drivers => Set<Driver>();
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<Meter> Meters => Set<Meter>();
    public DbSet<Setting> Settings => Set<Setting>();
    public DbSet<VehicleAssignment> VehicleAssignments => Set<VehicleAssignment>();
    public DbSet<CustomerAssignment> CustomerAssignments => Set<CustomerAssignment>();
    public DbSet<Trip> Trips => Set<Trip>();
    public DbSet<TripLoading> TripLoadings => Set<TripLoading>();
    public DbSet<TripDelivery> TripDeliveries => Set<TripDelivery>();
    public DbSet<TripHandover> TripHandovers => Set<TripHandover>();
    public DbSet<TripCorrection> TripCorrections => Set<TripCorrection>();
    public DbSet<MeterReading> MeterReadings => Set<MeterReading>();
    public DbSet<MeterBaseline> MeterBaselines => Set<MeterBaseline>();
    public DbSet<MeterReset> MeterResets => Set<MeterReset>();
    public DbSet<Attachment> Attachments => Set<Attachment>();
    public DbSet<AuditEntry> Audit => Set<AuditEntry>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<DeviceToken> DeviceTokens => Set<DeviceToken>();
    public DbSet<VehicleQrToken> VehicleQrTokens => Set<VehicleQrToken>();
    public DbSet<VehicleEvent> VehicleEvents => Set<VehicleEvent>();
    public DbSet<VehicleDocument> VehicleDocuments => Set<VehicleDocument>();
    public DbSet<GpsPoint> GpsPoints => Set<GpsPoint>();
    public DbSet<Warehouse> Warehouses => Set<Warehouse>();
    public DbSet<Employee> Employees => Set<Employee>();
    public DbSet<PartCatalog> PartCatalog => Set<PartCatalog>();
    public DbSet<Part> Parts => Set<Part>();
    public DbSet<StockBalance> StockBalances => Set<StockBalance>();
    public DbSet<PartMovement> PartMovements => Set<PartMovement>();
    public DbSet<WorkOrder> WorkOrders => Set<WorkOrder>();
    public DbSet<HolderBalance> HolderBalances => Set<HolderBalance>();
    public DbSet<CustodyTransfer> CustodyTransfers => Set<CustodyTransfer>();
    public DbSet<StockCount> StockCounts => Set<StockCount>();
    public DbSet<TripCounter> TripCounters => Set<TripCounter>();
    public DbSet<AttendanceRecord> Attendance => Set<AttendanceRecord>();
    public DbSet<FillReport> FillReports => Set<FillReport>();
    public DbSet<RetakeRequest> RetakeRequests => Set<RetakeRequest>();
    public DbSet<CustomerOrder> Orders => Set<CustomerOrder>();
    public DbSet<OrderCounter> OrderCounters => Set<OrderCounter>();
    public DbSet<DocumentType> DocumentTypes => Set<DocumentType>();
    public DbSet<FleetDocument> Documents => Set<FleetDocument>();
    public DbSet<FleetDocumentVersion> DocumentVersions => Set<FleetDocumentVersion>();
    public DbSet<DocumentAlert> DocumentAlerts => Set<DocumentAlert>();
    public DbSet<DriverLeave> DriverLeaves => Set<DriverLeave>();
    public DbSet<SiteTank> SiteTanks => Set<SiteTank>();
    public DbSet<TankMovement> TankMovements => Set<TankMovement>();
    public DbSet<TripCharge> TripCharges => Set<TripCharge>();
    public DbSet<TripStage> TripStages => Set<TripStage>();
    public DbSet<Invoice> Invoices => Set<Invoice>();
    public DbSet<InvoiceLine> InvoiceLines => Set<InvoiceLine>();
    public DbSet<InvoiceCounter> InvoiceCounters => Set<InvoiceCounter>();
    public DbSet<Carrier> Carriers => Set<Carrier>();
    public DbSet<Contract> Contracts => Set<Contract>();
    public DbSet<ContractVersion> ContractVersions => Set<ContractVersion>();
    public DbSet<ContractEvent> ContractEvents => Set<ContractEvent>();
    public DbSet<Tariff> Tariffs => Set<Tariff>();
    public DbSet<Quote> Quotes => Set<Quote>();
    public DbSet<DriverAllowance> DriverAllowances => Set<DriverAllowance>();
    public DbSet<CarrierBill> CarrierBills => Set<CarrierBill>();
    public DbSet<CarrierBillLine> CarrierBillLines => Set<CarrierBillLine>();
    public DbSet<OperatingCost> OperatingCosts => Set<OperatingCost>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<DocCounter> DocCounters => Set<DocCounter>();
    public DbSet<ContractItem> ContractItems => Set<ContractItem>();
    public DbSet<ChangeOrder> ChangeOrders => Set<ChangeOrder>();
    public DbSet<ProgressCertificate> Certificates => Set<ProgressCertificate>();
    public DbSet<CertificateLine> CertificateLines => Set<CertificateLine>();
    public DbSet<CertificateEvent> CertificateEvents => Set<CertificateEvent>();
    public DbSet<DowntimeEntry> Downtime => Set<DowntimeEntry>();
    public DbSet<OrderImportBatch> OrderImports => Set<OrderImportBatch>();
    public DbSet<ReturnableBatch> ReturnableBatches => Set<ReturnableBatch>();
    public DbSet<ReturnableMovement> ReturnableMovements => Set<ReturnableMovement>();
    public DbSet<Equipment> EquipmentRegister => Set<Equipment>();
    public DbSet<EquipmentTransfer> EquipmentTransfers => Set<EquipmentTransfer>();
    // ── المحاسبة والمالية ──
    public DbSet<AcctSettings> AcctSettings => Set<AcctSettings>();
    public DbSet<Account> Accounts => Set<Account>();
    public DbSet<FiscalYear> FiscalYears => Set<FiscalYear>();
    public DbSet<FiscalPeriod> FiscalPeriods => Set<FiscalPeriod>();
    public DbSet<JournalEntry> JournalEntries => Set<JournalEntry>();
    public DbSet<JournalLine> JournalLines => Set<JournalLine>();
    public DbSet<AcctMapping> AcctMappings => Set<AcctMapping>();
    public DbSet<TaxCode> TaxCodes => Set<TaxCode>();
    public DbSet<BankAccount> BankAccounts => Set<BankAccount>();
    public DbSet<Voucher> Vouchers => Set<Voucher>();
    public DbSet<VoucherAllocation> VoucherAllocations => Set<VoucherAllocation>();
    public DbSet<CustomerNote> CustomerNotes => Set<CustomerNote>();
    public DbSet<BankStatement> BankStatements => Set<BankStatement>();
    public DbSet<BankStatementLine> BankStatementLines => Set<BankStatementLine>();
    public DbSet<BankMatch> BankMatches => Set<BankMatch>();
    public DbSet<VatReturn> VatReturns => Set<VatReturn>();
    public DbSet<ContractFinance> ContractFinance => Set<ContractFinance>();
    public DbSet<FixedAsset> FixedAssets => Set<FixedAsset>();
    public DbSet<AssetEvent> AssetEvents => Set<AssetEvent>();
    public DbSet<CustomerCredit> CustomerCredits => Set<CustomerCredit>();
    public DbSet<Cheque> Cheques => Set<Cheque>();
    public DbSet<BankFacility> BankFacilities => Set<BankFacility>();
    public DbSet<CashCustody> CashCustodies => Set<CashCustody>();
    public DbSet<CustodySettlement> CustodySettlements => Set<CustodySettlement>();
    public DbSet<Budget> Budgets => Set<Budget>();
    public DbSet<BudgetLine> BudgetLines => Set<BudgetLine>();
    public DbSet<CurrencyRate> CurrencyRates => Set<CurrencyRate>();

    public bool IsPostgres => Database.ProviderName == "Npgsql.EntityFrameworkCore.PostgreSQL";

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<User>(e =>
        {
            e.HasIndex(x => x.Username).IsUnique();   // global: the username identifies the company at sign-in
            e.HasMany(x => x.Permissions).WithOne().HasForeignKey(p => p.UserId);
            e.Property(x => x.Role).HasConversion<string>();
            Json(e.Property(x => x.SiteIds));
            Json(e.Property(x => x.ContractIds));
            Json(e.Property(x => x.RecoveryCodeHashes));
        });
        b.Entity<UserSession>(e => { e.ToTable("user_sessions"); e.HasIndex(x => x.UserId); });
        b.Entity<RefreshToken>(e => { e.HasIndex(x => x.TokenHash).IsUnique(); e.HasIndex(x => x.SessionId); });
        b.Entity<UserPermission>(e => { e.HasKey(x => new { x.UserId, x.Section }); e.Property(x => x.Section).HasConversion<string>(); e.Property(x => x.Level).HasConversion<string>(); });
        b.Entity<Station>().Property(x => x.Type).HasConversion<string>();
        b.Entity<Driver>().Property(x => x.Type).HasConversion<string>();
        b.Entity<Vehicle>(e =>
        {
            e.HasIndex(x => new { x.CompanyId, x.Plate }).IsUnique(); Json(e.Property(x => x.Compartments)); Json(e.Property(x => x.PlateHistory));
            e.Property(x => x.Status).HasConversion<string>();   // the migration fills existing trucks with "Active" («في الخدمة»)
        });
        b.Entity<DriverLeave>(e => { e.ToTable("driver_leaves"); e.HasIndex(x => new { x.DriverId, x.From, x.To }); });
        b.Entity<Meter>().HasIndex(x => new { x.CompanyId, x.Serial }).IsUnique();
        b.Entity<Setting>().HasKey(x => new { x.CompanyId, x.Key });

        // one open assignment per vehicle / customer at a time
        b.Entity<VehicleAssignment>(e => { e.HasIndex(x => x.VehicleId).IsUnique().HasFilter("\"to\" IS NULL"); e.HasIndex(x => new { x.DriverId, x.From }); });
        b.Entity<CustomerAssignment>().HasIndex(x => x.CustomerId).IsUnique().HasFilter("\"to\" IS NULL");

        b.Entity<Trip>(e =>
        {
            e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique();
            e.HasIndex(x => new { x.CompanyId, x.Status, x.CreatedAt });
            e.HasIndex(x => x.DriverId);
            e.HasIndex(x => x.OrderId);
            e.Property(x => x.Status).HasConversion<string>();
            Json(e.Property(x => x.Snapshot));
            e.HasOne(x => x.Loading).WithOne().HasForeignKey<TripLoading>(l => l.TripId);
            e.HasMany(x => x.Deliveries).WithOne().HasForeignKey(d => d.TripId);
            e.HasMany(x => x.Handovers).WithOne().HasForeignKey(h => h.TripId);
            e.HasMany(x => x.Corrections).WithOne().HasForeignKey(c => c.TripId);
            e.HasMany(x => x.Stages).WithOne().HasForeignKey(s => s.TripId);
            e.Property(x => x.DepartedSource).HasConversion<string>(); e.Property(x => x.StationArrivedSource).HasConversion<string>(); e.Property(x => x.LoadStartSource).HasConversion<string>();
        });
        b.Entity<TripLoading>(e => { e.HasKey(x => x.TripId); e.HasIndex(x => x.DocNo); });
        b.Entity<TripDelivery>(e =>
        {
            e.HasIndex(x => new { x.TripId, x.Seq }).IsUnique(); e.HasIndex(x => x.ReceiptNo); e.Ignore(x => x.MeterQty);
            e.Property(x => x.ArrivedSource).HasConversion<string>(); e.Property(x => x.UnloadStartSource).HasConversion<string>(); e.Property(x => x.DepartedSource).HasConversion<string>();
            e.Property(x => x.RecipientMethod).HasConversion<string>();
        });
        b.Entity<TripHandover>(e => { e.Property(x => x.Ack).HasConversion<string>(); e.Property(x => x.Kind).HasConversion<string>(); e.HasIndex(x => x.ToCarrierId); });
        b.Entity<TripStage>(e => { e.ToTable("trip_stages"); e.HasIndex(x => new { x.TripId, x.Seq }).IsUnique(); e.HasIndex(x => x.CarrierId); e.Property(x => x.Status).HasConversion<string>(); });
        b.Entity<TripCorrection>().Property(x => x.State).HasConversion<string>();

        // append-only meter ledger, ordered per meter
        b.Entity<MeterReading>(e => { e.HasIndex(x => new { x.MeterId, x.Seq }).IsUnique(); e.HasIndex(x => x.TripId); });
        b.Entity<MeterBaseline>(e => { e.HasIndex(x => x.MeterId); e.Property(x => x.State).HasConversion<string>(); });
        b.Entity<MeterReset>().HasIndex(x => x.MeterId);

        b.Entity<Attachment>(e => { e.HasIndex(x => new { x.OwnerType, x.OwnerId }); e.HasIndex(x => x.Sha256); e.HasIndex(x => new { x.OwnerId, x.ClientId }).IsUnique().HasFilter("client_id IS NOT NULL"); });
        b.Entity<AuditEntry>(e => { e.HasIndex(x => new { x.Entity, x.EntityId }); e.HasIndex(x => new { x.CompanyId, x.At }); });
        b.Entity<Notification>(e => { e.HasIndex(x => new { x.DriverId, x.ReadAt }); e.HasIndex(x => x.UserId); });

        b.Entity<VehicleQrToken>(e => { e.HasKey(x => x.Token); e.HasIndex(x => x.VehicleId); });
        b.Entity<VehicleEvent>().HasIndex(x => new { x.VehicleId, x.At });
        b.Entity<VehicleDocument>().HasIndex(x => new { x.VehicleId, x.Kind });
        b.Entity<GpsPoint>().HasIndex(x => new { x.VehicleId, x.At });
        b.Entity<PartCatalog>(e => { e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); e.Property(x => x.Tracking).HasConversion<string>(); });
        b.Entity<Part>(e =>
        {
            e.HasIndex(x => new { x.CompanyId, x.InternalNo }).IsUnique();
            // the same factory serial from the same maker can exist only once (MAKER|SERIAL, normalised by the API)
            e.HasIndex(x => new { x.CompanyId, x.SerialKey }).IsUnique().HasFilter("serial_key IS NOT NULL").HasDatabaseName("ux_parts_serial_key");
            e.HasIndex(x => new { x.VehicleId, x.Position }).IsUnique().HasFilter("status = 'Installed' AND position IS NOT NULL"); // one part per position
            // an installed part sits on exactly one truck; a part on a truck must be "Installed"
            e.ToTable(t => t.HasCheckConstraint("ck_parts_installed_vehicle", "(status = 'Installed') = (vehicle_id IS NOT NULL)"));
            e.HasIndex(x => new { x.CompanyId, x.Status });
            e.HasIndex(x => new { x.HolderKind, x.HolderId });
            e.HasIndex(x => x.Serial);
            e.Property(x => x.Status).HasConversion<string>();
        });
        b.Entity<StockBalance>(e => { e.HasKey(x => new { x.CatalogId, x.WarehouseId }); e.ToTable(t => t.HasCheckConstraint("ck_stock_balances_qty", "qty >= 0")); });
        b.Entity<HolderBalance>(e => { e.ToTable("holder_balances", t => t.HasCheckConstraint("ck_holder_balances_qty", "qty >= 0")); e.HasKey(x => new { x.HolderKind, x.HolderId, x.CatalogId }); });
        b.Entity<PartMovement>(e => { e.HasIndex(x => new { x.PartId, x.At }); e.HasIndex(x => new { x.CompanyId, x.Type, x.At }); e.HasIndex(x => new { x.VehicleId, x.At }); e.HasIndex(x => x.WorkOrderId); });
        b.Entity<CustodyTransfer>(e =>
        {
            e.ToTable("custody_transfers");
            e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique();
            e.HasIndex(x => x.PartId).IsUnique().HasFilter("status = 'Pending' AND part_id IS NOT NULL").HasDatabaseName("ux_custody_transfers_pending_part");
            e.HasIndex(x => new { x.ToKind, x.ToId, x.Status });
        });
        b.Entity<StockCount>(e => { e.ToTable("stock_counts"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); Json(e.Property(x => x.Lines)); Json(e.Property(x => x.MissingParts)); Json(e.Property(x => x.UnexpectedParts)); });
        b.Entity<WorkOrder>(e => { e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.VehicleId); });
        // one open period per user at a time (enforced by the database, so two quick taps cannot open two)
        b.Entity<AttendanceRecord>(e => { e.ToTable("attendance"); e.HasIndex(x => x.UserId).IsUnique().HasFilter("check_out_at IS NULL").HasDatabaseName("ux_attendance_open"); e.HasIndex(x => new { x.CompanyId, x.Day }); });
        b.Entity<FillReport>(e =>
        {
            e.ToTable("fill_reports");
            e.HasIndex(x => x.TripId).IsUnique();                    // one report per trip
            e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique();
            e.HasIndex(x => new { x.CompanyId, x.Status, x.StartedAt });
            e.Property(x => x.Status).HasConversion<string>();
            e.Property(x => x.Outcome).HasConversion<string>();
            e.Ignore(x => x.DeliveredQty);
        });
        b.Entity<RetakeRequest>(e =>
        {
            e.ToTable("retake_requests");
            e.HasIndex(x => x.ReportId);
            e.HasIndex(x => new { x.ReportId, x.Kind }).IsUnique().HasFilter("resolved_at IS NULL").HasDatabaseName("ux_retake_requests_open");   // one open request per photo slot
        });
        b.Entity<CustomerOrder>(e =>
        {
            e.ToTable("customer_orders");
            e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique();
            e.HasIndex(x => new { x.CompanyId, x.Status, x.CreatedAt });
            e.HasIndex(x => x.CustomerId);
            e.Property(x => x.Type).HasConversion<string>();
            e.Property(x => x.Priority).HasConversion<string>();
            e.Property(x => x.Status).HasConversion<string>();
        });
        b.Entity<OrderCounter>(e => { e.ToTable("order_counters"); e.HasKey(x => new { x.CompanyId, x.Period }); e.Property(x => x.Period).HasMaxLength(4); });
        b.Entity<DocumentType>(e => { e.ToTable("document_types"); e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique(); Json(e.Property(x => x.Fields)); });
        b.Entity<FleetDocument>(e =>
        {
            e.ToTable("fleet_documents");
            e.HasIndex(x => new { x.CompanyId, x.TypeId, x.OwnerId }).IsUnique();   // one document of a type per vehicle / driver: renewals are versions
            e.HasIndex(x => x.OwnerId);
            e.HasIndex(x => new { x.CompanyId, x.Expiry });
        });
        b.Entity<FleetDocumentVersion>(e => { e.ToTable("fleet_document_versions"); e.HasIndex(x => new { x.DocumentId, x.Version }).IsUnique(); });
        b.Entity<DocumentAlert>(e => { e.ToTable("document_alerts"); e.HasIndex(x => new { x.DocumentId, x.Expiry, x.OffsetDays }).IsUnique(); });
        b.Entity<TripCounter>(e => { e.ToTable("trip_counters"); e.HasKey(x => new { x.CompanyId, x.Period }); e.Property(x => x.Period).HasMaxLength(4); });

        // ── دورة التشغيل: site tanks and their ledger, trip charges, invoices ──
        b.Entity<Company>(e =>
        {
            // the migration fills existing companies with Asia/Riyadh, SAR, ar-SA, L and 0.15
            e.Property(x => x.TimeZone).HasMaxLength(64);
            e.Property(x => x.Currency).HasMaxLength(3);
            e.Property(x => x.Locale).HasMaxLength(20);
            e.Property(x => x.VolumeUnit).HasMaxLength(8);
        });
        b.Entity<Trip>().HasIndex(x => x.TankId);
        b.Entity<SiteTank>(e => { e.ToTable("site_tanks"); e.HasIndex(x => new { x.CompanyId, x.CustomerId, x.Name }).IsUnique(); });
        b.Entity<TankMovement>(e =>
        {
            e.ToTable("tank_movements");
            e.HasIndex(x => new { x.TankId, x.Seq }).IsUnique();
            e.HasIndex(x => new { x.TankId, x.At });
            // an approved trip adds to its tank exactly once, whatever path approved it and however often it is retried
            e.HasIndex(x => x.TripId).IsUnique().HasFilter("kind = 'Receipt' AND trip_id IS NOT NULL").HasDatabaseName("ux_tank_movements_trip_receipt");
            e.HasIndex(x => x.OrderId);
            e.Property(x => x.Kind).HasConversion<string>();
        });
        b.Entity<TripCharge>(e => { e.ToTable("trip_charges"); e.HasIndex(x => x.TripId); e.HasIndex(x => x.OrderId); e.Property(x => x.Status).HasConversion<string>(); });
        b.Entity<Invoice>(e =>
        {
            e.ToTable("invoices");
            e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique();
            e.HasIndex(x => x.OrderId);
            e.HasIndex(x => x.CertificateId).IsUnique().HasFilter("certificate_id IS NOT NULL").HasDatabaseName("ux_invoices_certificate");   // a certificate is invoiced once
            e.HasIndex(x => x.CustomerId);
            e.Property(x => x.Status).HasConversion<string>();
            e.HasMany(x => x.Lines).WithOne().HasForeignKey(l => l.InvoiceId);
        });
        b.Entity<InvoiceLine>(e =>
        {
            e.ToTable("invoice_lines");
            e.HasIndex(x => new { x.InvoiceId, x.LineNo }).IsUnique();
            // a trip and a charge are invoiced once
            e.HasIndex(x => x.TripId).IsUnique().HasFilter("kind = 'Trip'").HasDatabaseName("ux_invoice_lines_trip");
            e.HasIndex(x => x.ChargeId).IsUnique().HasFilter("charge_id IS NOT NULL").HasDatabaseName("ux_invoice_lines_charge");
            e.HasIndex(x => x.CertificateLineId).IsUnique().HasFilter("certificate_line_id IS NOT NULL").HasDatabaseName("ux_invoice_lines_certificate_line");
        });
        b.Entity<InvoiceCounter>(e => { e.ToTable("invoice_counters"); e.HasKey(x => new { x.CompanyId, x.Period }); e.Property(x => x.Period).HasMaxLength(4); });

        // ── النقليات: carriers, contracts, tariffs, quotes, driver allowances, carrier bills, operating costs, payments ──
        b.Entity<Carrier>(e => { e.ToTable("carriers"); e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique(); Json(e.Property(x => x.Services)); });
        b.Entity<Contract>(e =>
        {
            e.ToTable("contracts"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustomerId); e.Property(x => x.Status).HasConversion<string>();
            e.Property(x => x.BundleUnit).HasConversion<string>(); Json(e.Property(x => x.Allocations));
        });
        b.Entity<ContractVersion>(e =>
        {
            e.ToTable("contract_versions"); e.HasIndex(x => new { x.ContractId, x.No }).IsUnique(); e.Property(x => x.Status).HasConversion<string>();
            Json(e.Property(x => x.Terms)); Json(e.Property(x => x.Tariffs));
            // at most one version of a contract in the approval flow at a time
            e.HasIndex(x => x.ContractId).IsUnique().HasFilter("status IN ('Draft','Submitted','Approved','Sent')").HasDatabaseName("ux_contract_versions_open");
        });
        b.Entity<ContractEvent>(e => { e.ToTable("contract_events"); e.HasIndex(x => new { x.ContractId, x.At }); });
        b.Entity<Tariff>(e =>
        {
            e.ToTable("tariffs"); e.HasIndex(x => new { x.Side, x.CustomerId }); e.HasIndex(x => x.CarrierId); e.HasIndex(x => x.ContractId);
            e.Property(x => x.Side).HasConversion<string>(); e.Property(x => x.Basis).HasConversion<string>(); 
        });
        b.Entity<Quote>(e =>
        {
            e.ToTable("quotes"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustomerId);
            e.HasIndex(x => x.OrderId).IsUnique().HasFilter("order_id IS NOT NULL");   // a quote is converted once
            Json(e.Property(x => x.Sites));
            e.Property(x => x.Status).HasConversion<string>(); e.Property(x => x.Basis).HasConversion<string>(); e.Property(x => x.Type).HasConversion<string>();
        });
        b.Entity<DriverAllowance>(e => { e.ToTable("driver_allowances"); e.HasIndex(x => x.TripId).IsUnique(); e.HasIndex(x => x.DriverId); e.Property(x => x.Status).HasConversion<string>(); });
        b.Entity<CarrierBill>(e =>
        {
            e.ToTable("carrier_bills"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique();
            e.HasIndex(x => new { x.CompanyId, x.PartyName, x.SupplierInvoiceNo }).IsUnique();   // the same supplier invoice is never entered twice
            e.Property(x => x.Status).HasConversion<string>(); e.HasMany(x => x.Lines).WithOne().HasForeignKey(l => l.BillId);
        });
        b.Entity<CarrierBillLine>(e =>
        {
            e.ToTable("carrier_bill_lines");
            // a whole trip is billed once; a staged trip is billed per stage, each stage once (by its own carrier)
            e.HasIndex(x => x.TripId).IsUnique().HasFilter("trip_id IS NOT NULL AND stage_id IS NULL").HasDatabaseName("ux_carrier_bill_lines_trip");
            e.HasIndex(x => x.StageId).IsUnique().HasFilter("stage_id IS NOT NULL").HasDatabaseName("ux_carrier_bill_lines_stage");
        });
        b.Entity<OperatingCost>(e =>
        {
            e.ToTable("operating_costs"); e.HasIndex(x => new { x.VehicleId, x.At }); e.HasIndex(x => x.TripId); e.Property(x => x.Kind).HasConversion<string>();
            e.HasIndex(x => new { x.CompanyId, x.Source, x.ExternalRef }).IsUnique().HasFilter("external_ref IS NOT NULL").HasDatabaseName("ux_operating_costs_external");
        });
        b.Entity<Payment>(e => { e.ToTable("payments"); e.HasIndex(x => new { x.Kind, x.DocId }); e.HasIndex(x => new { x.CompanyId, x.ClientId }).IsUnique().HasFilter("client_id IS NOT NULL"); });
        b.Entity<DocCounter>(e => { e.ToTable("doc_counters"); e.HasKey(x => new { x.CompanyId, x.Prefix, x.Period }); });
        b.Entity<CustomerOrder>(e => { e.Property(x => x.RateBasis).HasConversion<string>(); e.HasIndex(x => x.QuoteId); });
        b.Entity<Trip>().HasIndex(x => x.CarrierId);

        // ── المشاريع: contract items, change orders, progress certificates ──
        b.Entity<ContractItem>(e => { e.ToTable("contract_items"); e.HasIndex(x => new { x.ContractId, x.Code }).IsUnique(); e.Property(x => x.Unit).HasConversion<string>(); });
        b.Entity<ChangeOrder>(e =>
        {
            e.ToTable("change_orders"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.ContractId); e.HasIndex(x => x.TripId); e.HasIndex(x => x.OrderId);
            e.Property(x => x.Kind).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
        });
        b.Entity<ProgressCertificate>(e =>
        {
            e.ToTable("progress_certificates"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.ContractId);
            e.Property(x => x.Status).HasConversion<string>(); e.HasMany(x => x.Lines).WithOne().HasForeignKey(l => l.CertificateId);
        });
        b.Entity<CertificateLine>(e =>
        {
            e.ToTable("certificate_lines"); e.HasIndex(x => x.ContractItemId);
            e.Property(x => x.Kind).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
            // one execution in one certificate line, ever
            e.HasIndex(x => x.TripId).IsUnique().HasFilter("trip_id IS NOT NULL").HasDatabaseName("ux_certificate_lines_trip");
            e.HasIndex(x => x.ChangeOrderId).IsUnique().HasFilter("change_order_id IS NOT NULL").HasDatabaseName("ux_certificate_lines_change_order");
        });
        b.Entity<CertificateEvent>(e => { e.ToTable("certificate_events"); e.HasIndex(x => new { x.CertificateId, x.At }); });
        b.Entity<DowntimeEntry>(e =>
        {
            e.ToTable("downtime_entries"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => new { x.ContractId, x.Start }); e.HasIndex(x => x.TripId);
            e.Property(x => x.Subject).HasConversion<string>(); e.Property(x => x.Reason).HasConversion<string>();
        });
        b.Entity<CustomerOrder>().HasIndex(x => x.ContractId);

        // ── نواقص المواقع: modules, order import, returnables, equipment register ──
        b.Entity<Company>(e => Json(e.Property(x => x.DisabledModules)));   // the migration fills existing companies with [] (every module on)
        b.Entity<Customer>().HasIndex(x => new { x.CompanyId, x.Code }).IsUnique().HasFilter("code IS NOT NULL");
        // one order per imported row, ever: confirming a batch twice (or twice at once) cannot create a second order
        b.Entity<CustomerOrder>().HasIndex(x => new { x.ImportBatchId, x.ImportRow }).IsUnique().HasFilter("import_batch_id IS NOT NULL");
        b.Entity<OrderImportBatch>(e =>
        {
            e.ToTable("order_import_batches"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique();
            e.Property(x => x.Status).HasConversion<string>(); e.Property(x => x.Type).HasConversion<string>(); e.Property(x => x.Priority).HasConversion<string>();
            Json(e.Property(x => x.Rows));
        });
        b.Entity<ReturnableBatch>(e =>
        {
            e.ToTable("returnable_batches"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); e.HasIndex(x => x.CustomerId); e.HasIndex(x => x.TripId);
            e.Property(x => x.Kind).HasConversion<string>();
        });
        b.Entity<ReturnableMovement>(e =>
        {
            e.ToTable("returnable_movements"); e.HasIndex(x => new { x.BatchId, x.At }); e.HasIndex(x => new { x.CustomerId, x.Kind }); e.HasIndex(x => x.TripId);
            e.Property(x => x.Kind).HasConversion<string>(); e.Property(x => x.Type).HasConversion<string>();
            e.ToTable(t => t.HasCheckConstraint("ck_returnable_movements_qty", "qty > 0"));
        });
        b.Entity<Equipment>(e =>
        {
            e.ToTable("equipment"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique(); e.HasIndex(x => x.CustomerId);
            e.Property(x => x.MeterType).HasConversion<string>();
        });
        b.Entity<EquipmentTransfer>(e => { e.ToTable("equipment_transfers"); e.HasIndex(x => new { x.EquipmentId, x.At }); e.HasIndex(x => x.ToCustomerId); });
        b.Entity<TankMovement>().HasIndex(x => x.EquipmentId);
        b.Entity<TripCharge>().HasIndex(x => x.ReturnableBatchId);
        b.Entity<TankMovement>().HasIndex(x => x.Equipment);

        // ── المحاسبة والمالية (docs/ACCOUNTING.md) ──
        b.Entity<AcctSettings>(e => { e.ToTable("acct_settings"); e.HasIndex(x => x.CompanyId).IsUnique(); });
        b.Entity<Account>(e =>
        {
            e.ToTable("accounts"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); e.HasIndex(x => x.ParentId);
            e.Property(x => x.Type).HasConversion<string>(); e.Property(x => x.Normal).HasConversion<string>();
        });
        b.Entity<FiscalYear>(e => { e.ToTable("fiscal_years"); e.HasIndex(x => new { x.CompanyId, x.Start }).IsUnique(); e.Property(x => x.Status).HasConversion<string>(); });
        b.Entity<FiscalPeriod>(e => { e.ToTable("fiscal_periods"); e.HasIndex(x => new { x.YearId, x.No }).IsUnique(); e.HasIndex(x => new { x.CompanyId, x.Start }); e.Property(x => x.Status).HasConversion<string>(); });
        b.Entity<JournalEntry>(e =>
        {
            e.ToTable("journal_entries"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => new { x.CompanyId, x.Date }); e.HasIndex(x => x.PeriodId);
            // the posting engine's idempotency: one entry per business event, ever (a resend, a retry or two clicks cannot post twice)
            e.HasIndex(x => new { x.CompanyId, x.SourceType, x.SourceId, x.SourceEvent }).IsUnique().HasFilter("source_id IS NOT NULL").HasDatabaseName("ux_journal_entries_source");
            e.HasIndex(x => x.ReversalOfId).IsUnique().HasFilter("reversal_of_id IS NOT NULL").HasDatabaseName("ux_journal_entries_reversal");   // reversed once
            e.Property(x => x.Kind).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
            e.HasMany(x => x.Lines).WithOne().HasForeignKey(l => l.EntryId);
        });
        b.Entity<JournalLine>(e =>
        {
            e.ToTable("journal_lines"); e.HasIndex(x => new { x.EntryId, x.LineNo }).IsUnique(); e.HasIndex(x => x.AccountId);
            e.HasIndex(x => x.CustomerId); e.HasIndex(x => x.CarrierId); e.HasIndex(x => x.TripId); e.HasIndex(x => x.ContractId); e.HasIndex(x => x.DocId); e.HasIndex(x => x.VehicleId);
            e.ToTable(t => t.HasCheckConstraint("ck_journal_lines_side", "(debit >= 0 AND credit >= 0) AND (debit = 0 OR credit = 0)"));
        });
        b.Entity<AcctMapping>(e => { e.ToTable("acct_mappings"); e.HasIndex(x => new { x.CompanyId, x.Key }).IsUnique(); });
        b.Entity<TaxCode>(e => { e.ToTable("tax_codes"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); e.Property(x => x.Category).HasConversion<string>(); });
        b.Entity<BankAccount>(e => { e.ToTable("bank_accounts"); e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique(); e.HasIndex(x => x.AccountId); });
        b.Entity<Voucher>(e =>
        {
            e.ToTable("vouchers"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => new { x.PartyKind, x.PartyId });
            e.HasIndex(x => new { x.CompanyId, x.ClientId }).IsUnique().HasFilter("client_id IS NOT NULL").HasDatabaseName("ux_vouchers_client");   // a resubmitted receipt is recorded once
            e.Property(x => x.Kind).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>(); e.Property(x => x.PartyKind).HasConversion<string>();
            e.HasMany(x => x.Allocations).WithOne().HasForeignKey(a => a.VoucherId);
        });
        b.Entity<VoucherAllocation>(e => { e.ToTable("voucher_allocations"); e.HasIndex(x => new { x.DocType, x.DocId }); });
        b.Entity<CustomerNote>(e =>
        {
            e.ToTable("customer_notes"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.InvoiceId); e.HasIndex(x => x.CustomerId);
            e.Property(x => x.Kind).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
        });
        b.Entity<BankStatement>(e => { e.ToTable("bank_statements"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasMany(x => x.Lines).WithOne().HasForeignKey(l => l.StatementId); });
        b.Entity<BankStatementLine>(e => { e.ToTable("bank_statement_lines"); e.HasIndex(x => new { x.StatementId, x.Seq }).IsUnique(); e.HasIndex(x => new { x.BankAccountId, x.State }); e.Property(x => x.State).HasConversion<string>(); });
        b.Entity<BankMatch>(e => { e.ToTable("bank_matches"); e.HasIndex(x => x.JournalLineId).IsUnique(); e.HasIndex(x => x.StatementLineId); });
        b.Entity<VatReturn>(e => { e.ToTable("vat_returns"); e.HasIndex(x => new { x.CompanyId, x.From, x.To }).IsUnique(); e.Property(x => x.Status).HasConversion<string>(); });
        b.Entity<ContractFinance>(e => { e.ToTable("contract_finance"); e.HasIndex(x => x.ContractId).IsUnique(); });
        b.Entity<FixedAsset>(e => { e.ToTable("fixed_assets"); e.HasIndex(x => new { x.CompanyId, x.Code }).IsUnique(); e.Property(x => x.Category).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>(); });
        b.Entity<AssetEvent>(e => { e.ToTable("asset_events"); e.HasIndex(x => new { x.AssetId, x.Date }); });
        b.Entity<CustomerCredit>(e => { e.ToTable("customer_credit"); e.HasIndex(x => x.CustomerId).IsUnique(); });
        b.Entity<Cheque>(e =>
        {
            e.ToTable("cheques"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => new { x.Direction, x.Status, x.DueDate });
            e.HasIndex(x => new { x.CompanyId, x.ClientId }).IsUnique().HasFilter("client_id IS NOT NULL").HasDatabaseName("ux_cheques_client");
            e.Property(x => x.Direction).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>(); e.Property(x => x.PartyKind).HasConversion<string>();
        });
        b.Entity<BankFacility>(e => e.ToTable("bank_facilities"));
        b.Entity<CashCustody>(e =>
        {
            e.ToTable("cash_custodies"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.Property(x => x.HolderKind).HasConversion<string>(); e.Property(x => x.Status).HasConversion<string>();
            e.HasIndex(x => new { x.CompanyId, x.ClientId }).IsUnique().HasFilter("client_id IS NOT NULL").HasDatabaseName("ux_cash_custodies_client");
        });
        b.Entity<CustodySettlement>(e => { e.ToTable("custody_settlements"); e.HasIndex(x => new { x.CompanyId, x.No }).IsUnique(); e.HasIndex(x => x.CustodyId); Json(e.Property(x => x.Lines)); });
        b.Entity<Budget>(e => { e.ToTable("budgets"); e.HasMany(x => x.Lines).WithOne().HasForeignKey(l => l.BudgetId); });
        b.Entity<BudgetLine>(e => { e.ToTable("budget_lines"); e.HasIndex(x => new { x.BudgetId, x.AccountId, x.ContractId, x.VehicleId }).IsUnique(); Json(e.Property(x => x.Months)); });
        b.Entity<CurrencyRate>(e => { e.ToTable("currency_rates"); e.HasIndex(x => new { x.CompanyId, x.Code, x.From }).IsUnique(); });

        TradeModel.Configure(b);   // «التجارة والخدمات اللوجستية» tables (TradeModel.cs)
        ConfigurePurchasing(b);   // «المشتريات والمستودعات» (PurchasingModel.cs)
        foreach (var p in b.Model.GetEntityTypes().SelectMany(t => t.GetProperties()).Where(p => p.ClrType == typeof(decimal) || p.ClrType == typeof(decimal?)))
            p.SetColumnType("numeric(14,2)");
        b.Entity<JournalEntry>().Property(x => x.Rate).HasColumnType("numeric(18,6)");
        b.Entity<CurrencyRate>().Property(x => x.Rate).HasColumnType("numeric(18,6)");
        b.Entity<Budget>().Property(x => x.AlertPct).HasColumnType("numeric(6,4)");
        b.Entity<BankFacility>().Property(x => x.Rate).HasColumnType("numeric(6,4)");
        b.Entity<TaxCode>().Property(x => x.Rate).HasColumnType("numeric(6,4)");
        b.Entity<CustomerNote>().Property(x => x.VatRate).HasColumnType("numeric(6,4)");
        b.Entity<ContractFinance>().Property(x => x.RetentionPct).HasColumnType("numeric(6,4)");
        b.Entity<ContractFinance>().Property(x => x.AdvanceRecoveryPct).HasColumnType("numeric(6,4)");
        ConfigurePurchasingPrecision(b);
        b.Entity<Company>().Property(x => x.VatRate).HasColumnType("numeric(6,4)");
        b.Entity<Invoice>().Property(x => x.VatRate).HasColumnType("numeric(6,4)");
        b.Entity<InvoiceLine>().Property(x => x.UnitPrice).HasColumnType("numeric(14,4)");
        b.Entity<Tariff>().Property(x => x.Rate).HasColumnType("numeric(14,4)");
        b.Entity<Quote>().Property(x => x.Rate).HasColumnType("numeric(14,4)");
        b.Entity<Quote>().Property(x => x.CarrierRate).HasColumnType("numeric(14,4)");
        b.Entity<CustomerOrder>().Property(x => x.CarrierRate).HasColumnType("numeric(14,4)");
        b.Entity<CarrierBill>().Property(x => x.VatRate).HasColumnType("numeric(6,4)");
        b.Entity<ContractItem>().Property(x => x.UnitPrice).HasColumnType("numeric(14,4)");
        b.Entity<ContractItem>().Property(x => x.Qty).HasColumnType("numeric(14,3)");
        b.Entity<CertificateLine>().Property(x => x.UnitPrice).HasColumnType("numeric(14,4)");
        b.Entity<CertificateLine>().Property(x => x.Qty).HasColumnType("numeric(14,3)");
        b.Entity<CertificateLine>().Property(x => x.ApprovedQty).HasColumnType("numeric(14,3)");
        b.Entity<CertificateLine>().Property(x => x.PrevProgress).HasColumnType("numeric(14,3)");
        b.Entity<CertificateLine>().Property(x => x.CumProgress).HasColumnType("numeric(14,3)");
        b.Entity<CertificateEvent>().Property(x => x.Qty).HasColumnType("numeric(14,3)");
        TradeModel.Scales(b);

        ConfigureHr(b);   // «الموارد البشرية والرواتب» (FuelUpDb.Hr.cs)
        ConfigureShell(b);   // «واجهة الاستخدام الموحدة»: favourites, notice read marks (ShellModel.cs)

        // PostgreSQL «timestamptz» accepts only UTC offsets from Npgsql: a time sent by the dashboard as Saudi local time (+03:00, e.g. an ETA or a delivery
        // window) used to fail with a 500. Every DateTimeOffset is stored as the same instant in UTC.
        var utc = new Microsoft.EntityFrameworkCore.Storage.ValueConversion.ValueConverter<DateTimeOffset, DateTimeOffset>(v => v.ToUniversalTime(), v => v);
        foreach (var p in b.Model.GetEntityTypes().SelectMany(t => t.GetProperties()).Where(p => p.ClrType == typeof(DateTimeOffset) || p.ClrType == typeof(DateTimeOffset?)))
            p.SetValueConverter(utc);

        // Ids are assigned in code (Guid.NewGuid), so a new child added to a tracked parent must be inserted, not updated.
        foreach (var t in b.Model.GetEntityTypes().Where(t => typeof(Entity).IsAssignableFrom(t.ClrType)))
            b.Entity(t.ClrType).Property(nameof(Entity.Id)).ValueGeneratedNever();

        // Company isolation, application layer: every query on a company table is filtered to the current company.
        foreach (var t in b.Model.GetEntityTypes().Where(t => typeof(ITenantOwned).IsAssignableFrom(t.ClrType) && t.BaseType == null).ToList())
            typeof(FuelUpDb).GetMethod(nameof(TenantFilter), System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .MakeGenericMethod(t.ClrType).Invoke(this, [b]);
        b.Entity<AuditEntry>().HasQueryFilter(e => !TenantFilterOn || e.CompanyId == CurrentCompanyId);
        b.Entity<Company>().HasQueryFilter(e => !TenantFilterOn || e.Id == CurrentCompanyId);
    }

    private void TenantFilter<T>(ModelBuilder b) where T : class, ITenantOwned =>
        b.Entity<T>().HasQueryFilter(e => !TenantFilterOn || e.CompanyId == CurrentCompanyId);

    public override int SaveChanges(bool acceptAllChangesOnSuccess) { StampTenant(); return base.SaveChanges(acceptAllChangesOnSuccess); }

    public override Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken ct = default) { StampTenant(); return base.SaveChangesAsync(acceptAllChangesOnSuccess, ct); }

    /// <summary>New rows get the current company; changing or deleting a row of another company is refused.</summary>
    private void StampTenant()
    {
        if (!TenantFilterOn) return;
        foreach (var e in ChangeTracker.Entries())
        {
            if (e.Entity is ITenantOwned o)
            {
                if (e.State == EntityState.Added)
                {
                    if (CurrentCompanyId is not { } cid) throw new TenantViolationException("no company in context");
                    if (o.CompanyId == Guid.Empty) o.CompanyId = cid;
                    else if (o.CompanyId != cid) throw new TenantViolationException("row of another company");
                }
                else if (e.State is EntityState.Modified or EntityState.Deleted)
                {
                    var original = (Guid)e.OriginalValues[nameof(ITenantOwned.CompanyId)]!;
                    if (original != CurrentCompanyId || o.CompanyId != original) throw new TenantViolationException("row of another company");
                }
            }
            else if (e.Entity is AuditEntry a && e.State == EntityState.Added)
                a.CompanyId ??= CurrentCompanyId;
        }
    }

    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);

    private static void Json<T>(PropertyBuilder<T> p)
    {
        p.HasConversion(v => JsonSerializer.Serialize(v, JsonOpts), v => JsonSerializer.Deserialize<T>(v, JsonOpts)!,
            new ValueComparer<T>((a, c) => JsonSerializer.Serialize(a, JsonOpts) == JsonSerializer.Serialize(c, JsonOpts),
                v => JsonSerializer.Serialize(v, JsonOpts).GetHashCode(), v => JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(v, JsonOpts), JsonOpts)!))
         .HasColumnType("jsonb");
    }
}
