using System.Data.Common;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace FuelUp.Zatca;

/// <summary>
/// The e-invoicing tables (einv_*), in the same PostgreSQL database as the rest of FuelUp but with their own EF model and migrations history
/// («__zatca_migrations»), so this module never conflicts with the main model. Company isolation is the same as FuelUpDb: EF query filters and
/// stamping (application layer) plus row-level security on company_id (DbHardening applies it to these tables too, as it runs after this
/// module's migrations at start-up).
/// </summary>
public class ZatcaDb(DbContextOptions<ZatcaDb> options, TenantContext? tenant = null) : DbContext(options)
{
    public const string HistoryTable = "__zatca_migrations";
    public Guid? CurrentCompanyId => tenant?.CompanyId;
    public bool TenantFilterOn => tenant != null;
    public bool IsPostgres => Database.ProviderName == "Npgsql.EntityFrameworkCore.PostgreSQL";

    public DbSet<EInvoiceProfile> Profiles => Set<EInvoiceProfile>();
    public DbSet<EInvoiceBranch> Branches => Set<EInvoiceBranch>();
    public DbSet<EgsUnit> Units => Set<EgsUnit>();
    public DbSet<EInvoiceDocument> Documents => Set<EInvoiceDocument>();
    public DbSet<EInvoiceAttemptLog> Attempts => Set<EInvoiceAttemptLog>();
    public DbSet<EInvoiceBuyer> Buyers => Set<EInvoiceBuyer>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<EInvoiceProfile>(e => { e.ToTable("einv_profiles"); e.HasKey(x => x.CompanyId); e.Property(x => x.CompanyId).ValueGeneratedNever(); });
        b.Entity<EInvoiceBranch>(e => { e.ToTable("einv_branches"); e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique(); });
        b.Entity<EgsUnit>(e =>
        {
            e.ToTable("einv_units");
            e.Property(x => x.Environment).HasConversion<string>();
            e.Property(x => x.Status).HasConversion<string>();
            e.HasIndex(x => new { x.CompanyId, x.Name }).IsUnique();
            e.HasIndex(x => x.Serial).IsUnique();
        });
        b.Entity<EInvoiceDocument>(e =>
        {
            e.ToTable("einv_documents");
            e.Property(x => x.Environment).HasConversion<string>();
            e.Property(x => x.Status).HasConversion<string>();
            e.Property(x => x.Kind).HasConversion<string>();
            e.HasIndex(x => new { x.CompanyId, x.SourceKind, x.SourceId, x.Attempt }).IsUnique();   // one document per source and attempt: a re-sent request never makes a second one
            e.HasIndex(x => new { x.UnitId, x.Icv }).IsUnique();                                     // the counter never repeats within a unit
            e.HasIndex(x => x.Uuid).IsUnique();
            e.HasIndex(x => new { x.CompanyId, x.Status, x.NextTryAt });
            e.HasIndex(x => new { x.CompanyId, x.SourceNo });
        });
        b.Entity<EInvoiceAttemptLog>(e => { e.ToTable("einv_attempts"); e.HasIndex(x => new { x.DocumentId, x.At }); });
        b.Entity<EInvoiceBuyer>(e => { e.ToTable("einv_buyers"); e.HasIndex(x => new { x.CompanyId, x.CustomerId }).IsUnique(); });

        foreach (var p in b.Model.GetEntityTypes().SelectMany(t => t.GetProperties()).Where(p => p.ClrType == typeof(decimal) || p.ClrType == typeof(decimal?)))
            p.SetColumnType("numeric(14,2)");
        var utc = new Microsoft.EntityFrameworkCore.Storage.ValueConversion.ValueConverter<DateTimeOffset, DateTimeOffset>(v => v.ToUniversalTime(), v => v);
        foreach (var p in b.Model.GetEntityTypes().SelectMany(t => t.GetProperties()).Where(p => p.ClrType == typeof(DateTimeOffset) || p.ClrType == typeof(DateTimeOffset?)))
            p.SetValueConverter(utc);
        foreach (var t in b.Model.GetEntityTypes().Where(t => typeof(Entity).IsAssignableFrom(t.ClrType)))
            b.Entity(t.ClrType).Property(nameof(Entity.Id)).ValueGeneratedNever();
        b.Entity<EInvoiceProfile>().HasQueryFilter(e => !TenantFilterOn || e.CompanyId == CurrentCompanyId);
        b.Entity<EInvoiceBranch>().HasQueryFilter(e => !TenantFilterOn || e.CompanyId == CurrentCompanyId);
        b.Entity<EgsUnit>().HasQueryFilter(e => !TenantFilterOn || e.CompanyId == CurrentCompanyId);
        b.Entity<EInvoiceDocument>().HasQueryFilter(e => !TenantFilterOn || e.CompanyId == CurrentCompanyId);
        b.Entity<EInvoiceAttemptLog>().HasQueryFilter(e => !TenantFilterOn || e.CompanyId == CurrentCompanyId);
        b.Entity<EInvoiceBuyer>().HasQueryFilter(e => !TenantFilterOn || e.CompanyId == CurrentCompanyId);
    }

    public override int SaveChanges(bool acceptAllChangesOnSuccess) { StampTenant(); return base.SaveChanges(acceptAllChangesOnSuccess); }
    public override Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken ct = default) { StampTenant(); return base.SaveChangesAsync(acceptAllChangesOnSuccess, ct); }

    private void StampTenant()
    {
        if (!TenantFilterOn) return;
        foreach (var e in ChangeTracker.Entries())
        {
            if (e.Entity is not ITenantOwned o) continue;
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
    }

    /// <summary>
    /// Database rules of this module (idempotent, at start-up after migrations): the attempt log is append-only; a document's XML, UUID, ICV,
    /// hash and chain never change once written; documents are never deleted.
    /// </summary>
    public static async Task HardenAsync(ZatcaDb db, string? appRole, CancellationToken ct = default)
    {
        if (!db.IsPostgres) return;
        await db.Database.ExecuteSqlRawAsync("""
            DROP TRIGGER IF EXISTS append_only ON einv_attempts;
            CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON einv_attempts FOR EACH ROW EXECUTE FUNCTION fu_append_only();
            CREATE OR REPLACE FUNCTION fu_einv_document_frozen() RETURNS trigger LANGUAGE plpgsql AS $f$
            BEGIN
              IF TG_OP = 'DELETE' THEN
                RAISE EXCEPTION 'e-invoice document % cannot be deleted', OLD.source_no USING ERRCODE = '42501';
              END IF;
              IF NEW.xml IS DISTINCT FROM OLD.xml OR NEW.uuid IS DISTINCT FROM OLD.uuid OR NEW.icv IS DISTINCT FROM OLD.icv OR NEW.hash IS DISTINCT FROM OLD.hash
                 OR NEW.pih IS DISTINCT FROM OLD.pih OR NEW.unit_id IS DISTINCT FROM OLD.unit_id OR NEW.qr IS DISTINCT FROM OLD.qr
                 OR (OLD.cleared_xml IS NOT NULL AND NEW.cleared_xml IS DISTINCT FROM OLD.cleared_xml) THEN
                RAISE EXCEPTION 'e-invoice document % cannot change after it is stamped', OLD.source_no USING ERRCODE = '42501';
              END IF;
              RETURN NEW;
            END $f$;
            DROP TRIGGER IF EXISTS einv_document_frozen ON einv_documents;
            CREATE TRIGGER einv_document_frozen BEFORE UPDATE OR DELETE ON einv_documents FOR EACH ROW EXECUTE FUNCTION fu_einv_document_frozen();
            """, ct);
        // the runtime role (DbHardening granted it SELECT/INSERT/UPDATE on every table) keeps read-only access to this module's history
        if (string.IsNullOrWhiteSpace(appRole) || !System.Text.RegularExpressions.Regex.IsMatch(appRole, "^[a-z_][a-z0-9_]{0,62}$")) return;
        if (!await db.Database.SqlQueryRaw<int>("SELECT 1 AS \"Value\" FROM pg_roles WHERE rolname = {0}", appRole).AnyAsync(ct)) return;
#pragma warning disable EF1002 // appRole is validated against ^[a-z_][a-z0-9_]{0,62}$ above (identifiers cannot be parameters)
        await db.Database.ExecuteSqlRawAsync($"""
            REVOKE ALL ON "{HistoryTable}" FROM {appRole};
            GRANT SELECT ON "{HistoryTable}" TO {appRole};
            REVOKE UPDATE ON einv_attempts FROM {appRole};
            """, ct);
#pragma warning restore EF1002
    }
}

/// <summary>Sets app.company_id on every connection the e-invoicing context opens (row-level security), like the main context.</summary>
public sealed class ZatcaTenantInterceptor : DbConnectionInterceptor
{
    public override void ConnectionOpened(DbConnection connection, ConnectionEndEventData eventData)
    {
        using var cmd = Build(connection, eventData.Context);
        cmd.ExecuteNonQuery();
    }

    public override async Task ConnectionOpenedAsync(DbConnection connection, ConnectionEndEventData eventData, CancellationToken ct = default)
    {
        await using var cmd = Build(connection, eventData.Context);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    private static DbCommand Build(DbConnection connection, DbContext? context)
    {
        var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT set_config('app.company_id', @cid, false)";
        var p = cmd.CreateParameter();
        p.ParameterName = "cid";
        p.Value = (context as ZatcaDb)?.CurrentCompanyId?.ToString() ?? "";
        cmd.Parameters.Add(p);
        return cmd;
    }
}
