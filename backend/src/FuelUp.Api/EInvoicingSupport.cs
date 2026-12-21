using FuelUp.Domain;
using FuelUp.Infrastructure;
using FuelUp.Zatca;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

/// <summary>
/// «الفوترة الإلكترونية» wiring (docs/ZATCA.md): the e-invoicing module (FuelUp.Zatca) with its own context on the same database, the mapping of
/// customer invoices to e-invoice requests, the audit of outcomes and the background queue.
/// </summary>
public static class EInvoicingSetup
{
    private static readonly ZatcaTenantInterceptor Interceptor = new();

    public static DbContextOptions<ZatcaDb> Options(string cs) =>
        new DbContextOptionsBuilder<ZatcaDb>().UseNpgsql(cs, x => x.MigrationsHistoryTable(ZatcaDb.HistoryTable)).UseSnakeCaseNamingConvention().AddInterceptors(Interceptor).Options;

    public static void AddEInvoicing(this IServiceCollection services, string runtimeCs)
    {
        services.AddDbContext<ZatcaDb>(o => o.UseNpgsql(runtimeCs, x => x.MigrationsHistoryTable(ZatcaDb.HistoryTable)).UseSnakeCaseNamingConvention().AddInterceptors(Interceptor));
        services.AddHttpClient<FatooraClient>(h => h.Timeout = TimeSpan.FromSeconds(40));
        services.AddScoped<EInvoiceService>();
        services.AddScoped<IEInvoiceSubmitter>(sp => sp.GetRequiredService<EInvoiceService>());
        services.AddScoped<IEInvoiceEvents, AuditEInvoiceEvents>();
        services.AddScoped<InvoiceEInvoicing>();
        services.AddScoped<NoteEInvoicing>();   // the accounting module's credit / debit notes (AccountingEInvoicing.cs)
        services.AddScoped<WorkshopEInvoicing>();   // service-center invoices WSI-… (AccountingInventory.cs)
        services.AddScoped<TradeEInvoicing>();  // trade invoices CI / SI / YI and their credit notes (AccountingTrade.cs)
        services.AddHostedService<EInvoiceWorker>();
    }

    /// <summary>Start-up, owner connection: this module's migrations (before DbHardening, so its tables get row-level security like the others).</summary>
    public static async Task MigrateAsync(string ownerCs)
    {
        await using var z = new ZatcaDb(Options(ownerCs), new TenantContext());
        await z.Database.MigrateAsync();
    }

    /// <summary>Start-up, after DbHardening: the module's own append-only / frozen-document rules and the runtime role's rights on its history.</summary>
    public static async Task HardenAsync(string ownerCs, string? appRole)
    {
        await using var z = new ZatcaDb(Options(ownerCs), new TenantContext());
        await ZatcaDb.HardenAsync(z, appRole);
    }
}

/// <summary>Customer invoices («الفواتير») → e-invoice requests: lines, VAT rate, buyer (the customer's tax data) and the issued total as a cross-check.</summary>
public class InvoiceEInvoicing(FuelUpDb db, ZatcaDb zdb, EInvoiceService svc, ILogger<InvoiceEInvoicing> log)
{
    public const string Kind = "invoice";

    public static EInvoiceRequest Request(Invoice inv, Guid? by)
    {
        var lines = inv.Lines.OrderBy(l => l.LineNo).Select(l =>
        {
            var name = string.IsNullOrWhiteSpace(l.Description) ? $"بند {l.LineNo}" : l.Description.Trim();
            // a line whose amount is not quantity × price (a certificate's approved amount) is written as one unit at its amount, keeping the figures in its name
            return InvoiceMath.Round(l.Qty * l.UnitPrice) == l.Amount ? new ZLine(name, l.Qty, l.UnitPrice, "S", inv.VatRate)
                : new ZLine($"{name} ({l.Qty:0.###} × {l.UnitPrice:0.####})", 1, l.Amount, "S", inv.VatRate);
        }).ToList();
        var issued = inv.IssuedAt ?? DateTimeOffset.UtcNow;
        return new EInvoiceRequest
        {
            SourceKind = Kind, SourceId = inv.Id, Number = inv.No, Kind = EDocKind.Invoice, IssuedAt = issued, SupplyDate = inv.IssueDate, CustomerId = inv.CustomerId,
            BuyerDisplayName = inv.CustomerName, Lines = lines, Currency = inv.Currency, ExpectedTotal = inv.Total, By = by,
        };
    }

    public async Task<Invoice> IssuedAsync(Guid id, CancellationToken ct = default)
    {
        var inv = await db.Invoices.Include(i => i.Lines).FirstOrDefaultAsync(i => i.Id == id, ct) ?? throw new NotFoundException("الفاتورة");
        if (inv.Status != InvoiceStatus.Issued) throw new DomainException("تُرسل الفاتورة إلى الهيئة بعد إصدارها.");
        return inv;
    }

    /// <summary>Whether the company e-invoices automatically, and from when.</summary>
    public async Task<EInvoiceProfile?> AutoProfileAsync(CancellationToken ct = default) =>
        await zdb.Profiles.FirstOrDefaultAsync(p => p.AutoSubmit && p.ActiveFrom != null, ct) is { } p && await zdb.Units.AnyAsync(u => u.Status == EgsStatus.Active, ct) ? p : null;

    /// <summary>
    /// Right after an invoice is issued: e-invoice it when the company e-invoices automatically. Never fails the issue: missing data leaves the
    /// invoice in «بانتظار البيانات» on the monitoring page, a failed send is retried by the queue.
    /// </summary>
    public async Task OnIssuedAsync(Invoice inv, Guid by, CancellationToken ct = default)
    {
        try
        {
            if (await AutoProfileAsync(ct) is not { } p || inv.IssuedAt < p.ActiveFrom) return;
            await svc.SubmitAsync(Request(inv, by), ct);
        }
        catch (DomainException) { }
        catch (Exception e) { log.LogError(e, "E-invoicing of {Invoice} on issue failed; the queue will pick it up", inv.No); }
    }

    /// <summary>Submit (or, after a rejection and a data fix, re-stamp as a new attempt) one issued invoice now.</summary>
    public async Task<EInvoiceTicket> SubmitAsync(Guid id, Guid by, bool regenerate, CancellationToken ct = default)
    {
        var inv = await IssuedAsync(id, ct);
        var d = await svc.PrepareAsync(Request(inv, by), regenerate, ct);
        if (d.Status == EDocStatus.Pending) d = await svc.SendAsync(d.Id, by, ct) ?? d;
        return EInvoiceService.Ticket(d);
    }
}

/// <summary>Writes the platform's verdict on a document to the audit log of its source (the invoice page's history shows it).</summary>
public class AuditEInvoiceEvents(FuelUpDb db) : IEInvoiceEvents
{
    public Task AcceptedAsync(EInvoiceDocument d, CancellationToken ct) =>
        Write(d, d.Status == EDocStatus.Cleared ? "اعتماد الفاتورة من الهيئة (فاتورة)" : "الإبلاغ عن الفاتورة إلى الهيئة (فاتورة)",
            $"{d.SourceNo} · {ZatcaEnvironments.KindLabel(d.Kind, d.Simplified)} · ICV {d.Icv} · UUID {d.Uuid}" + (d.WarningsJson is null ? "" : " · مع تحذيرات"), ct);

    public Task RejectedAsync(EInvoiceDocument d, CancellationToken ct) =>
        Write(d, "رفض الهيئة للمستند الإلكتروني", $"{d.SourceNo} · {string.Join(" | ", EInvoiceService.Messages(d.ErrorsJson).Take(3))}", ct);

    private async Task Write(EInvoiceDocument d, string action, string detail, CancellationToken ct)
    {
        var (entity, entityId) = d.SourceKind == InvoiceEInvoicing.Kind ? ("invoice", d.SourceId) : TradeEInvoicing.IsTrade(d.SourceKind) ? ("tradeinvoice", d.SourceId) : d.SourceKind == WorkshopEInvoicing.Kind ? ("workshop", d.SourceId) : ("einvoice", d.Id);
        db.Audit.Add(new AuditEntry { At = DateTimeOffset.UtcNow, UserId = d.CreatedBy, Entity = entity, EntityId = entityId, Action = action, Detail = detail.Length > 1000 ? detail[..1000] : detail });
        await db.SaveChangesAsync(ct);
    }
}

/// <summary>
/// The e-invoicing queue, every minute for every active company: issued invoices of companies that e-invoice automatically get their e-document
/// (when their data is complete), and pending documents are (re)sent when due — the same XML each time, with back-off after a failure.
/// Simplified documents must reach the platform within 24 hours; the monitoring page flags those that did not.
/// </summary>
public class EInvoiceWorker(IServiceScopeFactory scopes, OwnerDb owner, IConfiguration cfg, ILogger<EInvoiceWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        if (!cfg.GetValue("EInvoicing:WorkerEnabled", true)) return;
        var every = TimeSpan.FromSeconds(Math.Max(5, cfg.GetValue("EInvoicing:IntervalSeconds", 60)));
        try { await Task.Delay(TimeSpan.FromSeconds(10), stop); } catch (OperationCanceledException) { return; }
        while (!stop.IsCancellationRequested)
        {
            try { await RunAllAsync(stop); }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogError(e, "E-invoicing queue failed"); }
            try { await Task.Delay(every, stop); } catch (OperationCanceledException) { return; }
        }
    }

    public async Task RunAllAsync(CancellationToken ct)
    {
        List<Guid> companies;
        await using (var o = owner.Create(new TenantContext()))
            companies = await o.Companies.IgnoreQueryFilters().Where(c => c.IsActive).Select(c => c.Id).ToListAsync(ct);
        foreach (var company in companies)
        {
            await using var scope = scopes.CreateAsyncScope();
            scope.ServiceProvider.GetRequiredService<TenantContext>().Set(company);
            var zdb = scope.ServiceProvider.GetRequiredService<ZatcaDb>();
            if (!await zdb.Units.AnyAsync(u => u.Status == EgsStatus.Active, ct)) continue;
            await SweepAsync(scope.ServiceProvider, ct);
            var sent = await scope.ServiceProvider.GetRequiredService<EInvoiceService>().SendDueAsync(50, ct);
            if (sent > 0) log.LogInformation("E-invoicing: {Count} document(s) sent for company {Company}", sent, company);
        }
    }

    private static async Task SweepAsync(IServiceProvider sp, CancellationToken ct)
    {
        var map = sp.GetRequiredService<InvoiceEInvoicing>();
        if (await map.AutoProfileAsync(ct) is not { } p) return;
        var db = sp.GetRequiredService<FuelUpDb>(); var zdb = sp.GetRequiredService<ZatcaDb>(); var svc = sp.GetRequiredService<EInvoiceService>();
        var done = await zdb.Documents.Where(d => d.SourceKind == InvoiceEInvoicing.Kind && d.IssuedAt >= p.ActiveFrom).Select(d => d.SourceId).Distinct().ToListAsync(ct);
        var todo = await db.Invoices.Include(i => i.Lines).Where(i => i.Status == InvoiceStatus.Issued && i.IssuedAt >= p.ActiveFrom && !done.Contains(i.Id))
            .OrderBy(i => i.IssuedAt).Take(20).ToListAsync(ct);
        foreach (var inv in todo)
        {
            try { await svc.PrepareAsync(InvoiceEInvoicing.Request(inv, null), false, ct); }
            catch (DomainException) { }   // data missing: listed on the monitoring page until it is completed
        }
        await sp.GetRequiredService<NoteEInvoicing>().SweepAsync(zdb, p, ct);   // credit / debit notes of the books
        await sp.GetRequiredService<TradeEInvoicing>().SweepAsync(zdb, p, ct);
        await sp.GetRequiredService<WorkshopEInvoicing>().SweepAsync(zdb, p, ct);   // service-center invoices WSI-…  // trade invoices (CI / SI / YI) and the credit notes of cancelled ones
    }
}
