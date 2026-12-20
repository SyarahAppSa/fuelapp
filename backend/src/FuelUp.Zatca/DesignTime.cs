using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace FuelUp.Zatca;

/// <summary>
/// For `dotnet ef migrations add X --project src/FuelUp.Zatca --context ZatcaDb -o Migrations` (no database is opened to scaffold).
/// The API applies these migrations at start-up (EInvoicingSetup.MigrateAsync) with the owner connection.
/// </summary>
public sealed class ZatcaDesignTimeFactory : IDesignTimeDbContextFactory<ZatcaDb>
{
    public ZatcaDb CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<ZatcaDb>().UseNpgsql("Host=localhost;Database=fuelup_design", x => x.MigrationsHistoryTable(ZatcaDb.HistoryTable)).UseSnakeCaseNamingConvention().Options);
}
