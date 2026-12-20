using FuelUp.Api;
using FuelUp.Domain;

namespace FuelUp.Tests;

/// <summary>«المحاسبة والمالية» rules (docs/ACCOUNTING.md): double entry, the journal workflow and immutability, reversal, period locks,
/// allocation by due date, VAT return boxes, bank matching, depreciation, weighted average.</summary>
public class AccountingTests
{
    private static readonly Guid A = Guid.NewGuid(), B = Guid.NewGuid(), C = Guid.NewGuid();

    [Fact]
    public void Balanced_entry_passes_and_unbalanced_or_malformed_ones_are_refused()
    {
        JournalRules.Validate([new JLine(A, 1150, 0), new JLine(B, 0, 1000), new JLine(C, 0, 150)]);
        Assert.Contains("غير متوازن", Assert.Throws<DomainException>(() => JournalRules.Validate([new JLine(A, 100, 0), new JLine(B, 0, 99.99m)])).Message);
        Assert.Throws<DomainException>(() => JournalRules.Validate([new JLine(A, 100, 0)]));                         // one line
        Assert.Throws<DomainException>(() => JournalRules.Validate([new JLine(A, 100, 100), new JLine(B, 0, 0)]));   // both sides / empty
        Assert.Throws<DomainException>(() => JournalRules.Validate([new JLine(A, -5, 0), new JLine(B, 0, -5)]));     // negative
        Assert.Throws<DomainException>(() => JournalRules.Validate([new JLine(A, 10.005m, 0), new JLine(B, 0, 10.005m)]));   // three decimals
    }

    [Fact]
    public void Workflow_create_review_approve_post_and_a_posted_entry_never_changes()
    {
        var s = JournalStatus.Draft;
        s = JournalRules.Next(s, "submit"); Assert.Equal(JournalStatus.Submitted, s);
        Assert.Equal(JournalStatus.Draft, JournalRules.Next(s, "return"));
        Assert.Throws<DomainException>(() => JournalRules.Next(s, "approve"));   // review first
        s = JournalRules.Next(s, "review");
        s = JournalRules.Next(s, "approve");
        Assert.Throws<DomainException>(() => JournalRules.Next(JournalStatus.Reviewed, "post"));
        s = JournalRules.Next(s, "post"); Assert.Equal(JournalStatus.Posted, s);
        foreach (var act in new[] { "submit", "review", "approve", "post", "return" })
            Assert.Contains("قيد عكسي", Assert.Throws<DomainException>(() => JournalRules.Next(JournalStatus.Posted, act)).Message);
    }

    [Fact]
    public void Reversal_swaps_the_sides_and_nets_the_original_to_zero()
    {
        var orig = new List<JLine> { new(A, 1150, 0), new(B, 0, 1000), new(C, 0, 150) };
        var rev = JournalRules.Reverse(orig).ToList();
        JournalRules.Validate(rev);
        foreach (var acc in new[] { A, B, C })
            Assert.Equal(0, orig.Concat(rev).Where(l => l.AccountId == acc).Sum(l => l.Debit - l.Credit));
    }

    [Fact]
    public void Normal_balance_by_account_type()
    {
        Assert.Equal(NormalBalance.Debit, JournalRules.NormalOf(AccountType.Asset));
        Assert.Equal(NormalBalance.Debit, JournalRules.NormalOf(AccountType.Expense));
        Assert.Equal(NormalBalance.Credit, JournalRules.NormalOf(AccountType.Revenue));
        Assert.Equal(300, JournalRules.Balance(NormalBalance.Credit, 200, 500));
    }

    [Fact]
    public void Closed_period_refuses_every_posting_soft_closed_only_system_or_the_closer()
    {
        Assert.Throws<DomainException>(() => PeriodRules.EnsureCanPost(PeriodStatus.Closed, true, true, "2026-11"));
        Assert.Throws<DomainException>(() => PeriodRules.EnsureCanPost(PeriodStatus.SoftClosed, false, false, "2026-11"));
        PeriodRules.EnsureCanPost(PeriodStatus.SoftClosed, true, false, "2026-11");
        PeriodRules.EnsureCanPost(PeriodStatus.SoftClosed, false, true, "2026-11");
        PeriodRules.EnsureCanPost(PeriodStatus.Open, false, false, "2026-12");
        var months = PeriodRules.Months(new DateOnly(2026, 1, 1));
        Assert.Equal(12, months.Count);
        Assert.Equal(new DateOnly(2026, 2, 28), months[1].End);
        Assert.Equal(new DateOnly(2026, 12, 31), months[11].End);
    }

    [Fact]
    public void Auto_allocation_fills_the_oldest_due_first_and_leaves_the_rest_as_advance()
    {
        var d1 = Guid.NewGuid(); var d2 = Guid.NewGuid(); var d3 = Guid.NewGuid();
        var docs = new[]
        {
            new OpenDoc("invoice", d1, "INV-1", new(2026, 10, 1), new(2026, 10, 31), 1150, 0, 1150, 50, null),
            new OpenDoc("invoice", d2, "INV-2", new(2026, 11, 1), new(2026, 11, 30), 2300, 300, 2000, 20, null),
            new OpenDoc("invoice", d3, "INV-3", new(2026, 12, 1), new(2026, 12, 31), 500, 0, 500, 0, null),
        };
        var a = Subledger.AutoAllocate(docs, 2000);
        Assert.Equal([(d1, 1150m), (d2, 850m)], a.Select(x => (x.DocId, x.Amount)).ToArray());
        Assert.Equal(3650m, Subledger.AutoAllocate(docs, 5000).Sum(x => x.Amount));   // 1,350 left unallocated (advance)
    }

    [Fact]
    public void Allocation_never_exceeds_the_voucher_or_what_is_left_on_a_document()
    {
        AllocationRules.Validate(1000, [("INV-1", 600, 600), ("INV-2", 400, 900)]);
        Assert.Throws<DomainException>(() => AllocationRules.Validate(1000, [("INV-1", 700, 600)]));
        Assert.Throws<DomainException>(() => AllocationRules.Validate(1000, [("INV-1", 600, 600), ("INV-2", 500, 900)]));
        Assert.Throws<DomainException>(() => AllocationRules.Validate(1000, [("INV-1", 300, 600), ("INV-1", 300, 600)]));
        Assert.Throws<DomainException>(() => AllocationRules.Validate(0, []));
    }

    [Fact]
    public void Aging_buckets_by_days_past_due()
    {
        var today = new DateOnly(2026, 12, 20);
        Assert.Equal(0, Aging.Bucket(today, today));
        Assert.Equal(1, Aging.Bucket(today.AddDays(-30), today));
        Assert.Equal(2, Aging.Bucket(today.AddDays(-31), today));
        Assert.Equal(4, Aging.Bucket(today.AddDays(-91), today));
    }

    [Fact]
    public void Vat_return_boxes_notes_as_adjustments_reverse_charge_on_both_sides_and_net()
    {
        var boxes = new Dictionary<int, (decimal, decimal, decimal)>
        {
            [1] = (10000, -1000, 1350),   // standard sales 10,000 less a credit note of 1,000 → VAT 1,350
            [3] = (2000, 0, 0),
            [7] = (4000, 0, 600),
            [9] = (1000, 0, 150),          // reverse charge: output and input
        };
        var r = VatRules.Compute(boxes, corrections: 25, carriedForward: 100);
        Assert.Equal(16, r.Count);
        Assert.Equal(12000, r.First(b => b.No == 6).Amount);
        Assert.Equal(-1000, r.First(b => b.No == 6).Adjustment);
        Assert.Equal(750, r.First(b => b.No == 12).Vat);
        Assert.Equal(1350 + 150 - 750, r.First(b => b.No == 13).Vat);
        Assert.Equal(1350 + 150 - 750 + 25 - 100, r.First(b => b.No == 16).Vat);
        Assert.Equal(1, VatRules.BoxOf(TaxCategory.Standard, true));
        Assert.Equal(7, VatRules.BoxOf(TaxCategory.Standard, false));
        Assert.Equal(0, VatRules.BoxOf(TaxCategory.OutOfScope, true));
    }

    [Fact]
    public void Bank_matching_same_amount_within_days_reference_first_one_to_one()
    {
        var s1 = Guid.NewGuid(); var s2 = Guid.NewGuid(); var s3 = Guid.NewGuid();
        var b1 = Guid.NewGuid(); var b2 = Guid.NewGuid(); var b3 = Guid.NewGuid();
        var bank = new[]
        {
            new BankMatchRules.StatementLine(s1, new(2026, 12, 10), 500, "RV-0002", "تحويل"),
            new BankMatchRules.StatementLine(s2, new(2026, 12, 11), 500, null, "تحويل"),
            new BankMatchRules.StatementLine(s3, new(2026, 12, 11), -23, null, "عمولة"),
        };
        var book = new[]
        {
            new BankMatchRules.BookLine(b1, new(2026, 12, 10), 500, "RV-0001"),
            new BankMatchRules.BookLine(b2, new(2026, 12, 9), 500, "RV-0002"),
            new BankMatchRules.BookLine(b3, new(2026, 11, 1), 500, "RV-0003"),   // too old
        };
        var pairs = BankMatchRules.Auto(bank, book);
        Assert.Equal(2, pairs.Count);
        Assert.Contains((s1, b2), pairs);   // the reference wins over the nearer date
        Assert.Contains((s2, b1), pairs);
        Assert.DoesNotContain(pairs, p => p.StatementLineId == s3);   // the fee is not in the books: stays pending
    }

    [Fact]
    public void Depreciation_straight_line_stops_at_salvage_and_disposal_gain_or_loss()
    {
        Assert.Equal(10800m, DepreciationRules.Monthly(720000, 72000, 60));
        Assert.Equal(10800m, DepreciationRules.Charge(720000, 72000, 60, 0));
        Assert.Equal(5000m, DepreciationRules.Charge(720000, 72000, 60, 643000));
        Assert.Equal(0m, DepreciationRules.Charge(720000, 72000, 60, 648000));
        Assert.Equal(-20000m, DepreciationRules.GainLoss(720000, 600000, 100000));
        Assert.Equal(30000m, DepreciationRules.GainLoss(720000, 600000, 150000));
    }

    [Fact]
    public void Weighted_average_cost_after_receipts_and_issue_cost()
    {
        var avg = InventoryRules.AverageAfterReceipt(0, 0, 10000, 20000);   // 10,000 L at 2.00
        Assert.Equal(2m, avg);
        avg = InventoryRules.AverageAfterReceipt(10000, avg, 5000, 11000);    // 5,000 L at 2.20
        Assert.Equal(2.0667m, avg);
        Assert.Equal(6200.1m, InventoryRules.IssueCost(3000, avg));
    }
}
