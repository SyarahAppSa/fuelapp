using FuelUp.Api;
using FuelUp.Api.Shell;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using FuelUp.Zatca;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Tests;

/// <summary>«واجهة الاستخدام الموحدة»: screen ids of favourites, which notice kinds a user may see, and the notification centre computed from live
/// records — by section, by module, never one's own step (separation of duties) and never another company's records.</summary>
public class ShellTests
{
    private static Func<Section, PermissionLevel, bool> Can(params (Section S, PermissionLevel L)[] levels) =>
        (s, l) => levels.Any(x => x.S == s && x.L >= l);

    [Fact]
    public void Screen_ids_are_short_registry_keys()
    {
        Assert.True(ShellRules.ValidScreenId("acct.journal"));
        Assert.True(ShellRules.ValidScreenId("home.hr"));
        Assert.True(ShellRules.ValidScreenId("inv.stock_reorder-2"));
        Assert.False(ShellRules.ValidScreenId(null));
        Assert.False(ShellRules.ValidScreenId("a"));
        Assert.False(ShellRules.ValidScreenId("/accounting/journal"));
        Assert.False(ShellRules.ValidScreenId("Acct.Journal"));
        Assert.False(ShellRules.ValidScreenId("<script>"));
        Assert.False(ShellRules.ValidScreenId(new string('a', 81)));
        Assert.True(ShellRules.ValidNoticeKey("payroll-approve:6f1c0e7e-1e0b-4c3e-9d1a-2c4b5a6d7e8f:Reviewed"));
        Assert.False(ShellRules.ValidNoticeKey("je approve"));
    }

    [Fact]
    public void Notice_kinds_follow_sections_and_modules()
    {
        var allOn = (string _) => true;
        var approver = ShellRules.Visible(Can((Section.AcctApprove, PermissionLevel.Edit)), allOn).Select(k => k.Key).ToList();
        Assert.Contains("je-approve", approver);
        Assert.Contains("voucher-approve", approver);
        Assert.DoesNotContain("je-post", approver);
        Assert.DoesNotContain("po-approve", approver);

        // a View level never sees an approval that needs Edit
        Assert.DoesNotContain("je-approve", ShellRules.Visible(Can((Section.AcctApprove, PermissionLevel.View)), allOn).Select(k => k.Key));
        // module off → nothing of it, whatever the sections
        var everything = Can(Enum.GetValues<Section>().Select(s => (s, PermissionLevel.Edit)).ToArray());
        var noAcct = ShellRules.Visible(everything, m => m != Modules.Accounting).Select(k => k.Key).ToList();
        Assert.DoesNotContain(noAcct, k => k.StartsWith("je-") || k.StartsWith("voucher-") || k == "gl-pending" || k == "note-issue");
        Assert.Contains("po-approve", noAcct);
        // e-invoicing belongs to no optional module: its kinds stay with the section
        Assert.Contains("einv-rejected", ShellRules.Visible(Can((Section.EInvoicing, PermissionLevel.View)), _ => false).Select(k => k.Key));
        // payroll approval needs both the payroll reading and the approval right
        Assert.DoesNotContain("payroll-approve", ShellRules.Visible(Can((Section.PayrollApprove, PermissionLevel.Edit)), allOn).Select(k => k.Key));
        Assert.Contains("payroll-approve", ShellRules.Visible(Can((Section.PayrollApprove, PermissionLevel.Edit), (Section.Payroll, PermissionLevel.View)), allOn).Select(k => k.Key));
        // a user without any section sees no kind at all
        Assert.Empty(ShellRules.Visible((_, _) => false, allOn));
        // every kind has a unique key and a module the web knows
        Assert.Equal(ShellRules.Kinds.Length, ShellRules.Kinds.Select(k => k.Key).Distinct().Count());
    }

    [Fact]
    public void Month_keys_and_severity()
    {
        Assert.Equal(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"], ShellRules.MonthKeys(new DateOnly(2026, 12, 21), 6));
        Assert.Equal(["2025-12", "2026-01"], ShellRules.MonthKeys(new DateOnly(2026, 1, 1), 2));
        var now = DateTimeOffset.UtcNow;
        Assert.Equal("info", ShellRules.Severity(now.AddHours(-3), now));
        Assert.Equal("warn", ShellRules.Severity(now.AddDays(-3), now));
        Assert.Equal("crit", ShellRules.Severity(now.AddDays(-8), now));
    }

    // ── the notification centre on live records (in-memory database, two companies) ──────────────────────────────────

    private sealed class World(string name)
    {
        public readonly string Name = name;
        public (FuelUpDb Db, NoticeService Svc) For(Guid company)
        {
            var t = new TenantContext(); t.Set(company);
            var db = new FuelUpDb(new DbContextOptionsBuilder<FuelUpDb>().UseInMemoryDatabase(Name).Options, t);
            var z = new ZatcaDb(new DbContextOptionsBuilder<ZatcaDb>().UseInMemoryDatabase(Name + "-z").Options, t);
            return (db, new NoticeService(db, z, new CustodyService(db)));
        }
    }

    private static Actor User(Guid company, params (Section, PermissionLevel)[] levels) => new(Guid.NewGuid(), null, levels.ToDictionary(x => x.Item1, x => x.Item2), company);

    [Fact]
    public async Task Notices_respect_permissions_duties_modules_and_company()
    {
        var w = new World(Guid.NewGuid().ToString());
        Guid a = Guid.NewGuid(), b = Guid.NewGuid();
        var clerk = User(a, (Section.Accounting, PermissionLevel.Edit), (Section.AcctApprove, PermissionLevel.Edit));
        var (db, svc) = w.For(a);
        db.Companies.Add(new Company { Id = a, Name = "أ" });
        db.AcctSettings.Add(new AcctSettings { SeparateDuties = true });
        db.JournalEntries.Add(new JournalEntry { No = "JV-1", Status = JournalStatus.Reviewed, Memo = "قيد يدوي", TotalDebit = 100, TotalCredit = 100, CreatedBy = clerk.UserId });
        db.JournalEntries.Add(new JournalEntry { No = "JV-2", Status = JournalStatus.Reviewed, Memo = "قيد آخر", TotalDebit = 50, TotalCredit = 50, CreatedBy = Guid.NewGuid() });
        db.JournalEntries.Add(new JournalEntry { No = "JV-3", Status = JournalStatus.Reviewed, Kind = JournalKind.System, Memo = "آلي", CreatedBy = Guid.NewGuid() });
        db.PurchaseOrders.Add(new PurchaseOrder { No = "PO-1", SupplierName = "مورد", Status = PurchaseOrderStatus.PendingApproval, CreatedBy = Guid.NewGuid(), Total = 10 });
        await db.SaveChangesAsync();
        var (dbB, svcB) = w.For(b);
        dbB.Companies.Add(new Company { Id = b, Name = "ب" });
        dbB.AcctSettings.Add(new AcctSettings());
        dbB.JournalEntries.Add(new JournalEntry { No = "JV-B", Status = JournalStatus.Reviewed, Memo = "شركة ب", CreatedBy = Guid.NewGuid() });
        await dbB.SaveChangesAsync();

        var approver = User(a, (Section.Accounting, PermissionLevel.View), (Section.AcctApprove, PermissionLevel.Edit));
        var (items, groups) = await svc.ComputeAsync(approver);
        Assert.Equal(["JV-1", "JV-2"], items.Where(i => i.Kind == "je-approve").Select(i => i.Title.Split(' ').Last()).Order());
        Assert.DoesNotContain(items, i => i.Kind == "po-approve");                     // no purchasing approval right
        Assert.Equal(2, groups.Single(g => g.Kind == "je-approve").Count);

        // the writer of an entry never sees it as his own approval step
        var (mine, _) = await svc.ComputeAsync(clerk);
        Assert.Equal(["اعتمد القيد JV-2"], mine.Where(i => i.Kind == "je-approve").Select(i => i.Title));

        // a viewer of the books has nothing to approve
        var (viewer, _) = await svc.ComputeAsync(User(a, (Section.Accounting, PermissionLevel.Edit)));
        Assert.Empty(viewer);

        // company B's approver sees only company B's entry
        var (other, _) = await svcB.ComputeAsync(User(b, (Section.AcctApprove, PermissionLevel.Edit)));
        Assert.Equal(["اعتمد القيد JV-B"], other.Select(i => i.Title));

        // purchasing approver of A: the order, not the entries
        var (buyer, _) = await svc.ComputeAsync(User(a, (Section.PurchaseApprove, PermissionLevel.Edit)));
        Assert.Equal(["po-approve"], buyer.Select(i => i.Kind));

        // accounting switched off for company A → its notices disappear
        var co = await db.Companies.SingleAsync();
        co.DisabledModules = [Modules.Accounting];
        await db.SaveChangesAsync();
        var (off, _) = await svc.ComputeAsync(approver);
        Assert.Empty(off);
    }
}
