using FuelUp.Infrastructure;

namespace FuelUp.Api.Hr;

/// <summary>
/// Wiring of «الموارد البشرية والرواتب», kept here so Program.cs only carries two lines (services.AddHr() and HrModule.StartAsync).
/// The accounting seam <see cref="IPayrollPosting"/> defaults to the HR outbox (<see cref="HrEventOutbox"/>); the accounting module replaces
/// the registration with its own implementation (docs/HR.md «ربط المحاسبة»).
/// </summary>
public static class HrModule
{
    public static IServiceCollection AddHr(this IServiceCollection s)
    {
        s.AddScoped<HrService>();
        s.AddScoped<PayrollEngine>();
        s.AddScoped<IPayrollPosting, HrEventOutbox>();
        s.AddSingleton<HrAlertWorker>();
        s.AddHostedService(sp => sp.GetRequiredService<HrAlertWorker>());
        return s;
    }

    /// <summary>Start-up: default leave types and shift per company (once), then the demo scenario when Seed:HrScenario is set (never in production).</summary>
    public static async Task StartAsync(FuelUpDb owner, TenantContext tenant, IConfiguration cfg, IHostEnvironment env, ILogger log)
    {
        await HrSetup.SeedAsync(owner, tenant);
        if (!cfg.GetValue<bool>("Seed:HrScenario")) return;
        try { await HrScenario.RunAsync(owner, tenant, cfg, env, log); }
        catch (Exception e) { log.LogError(e, "HR scenario failed"); tenant.Clear(); }
    }
}
