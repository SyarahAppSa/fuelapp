using System.Globalization;

namespace FuelUp.Domain;

// «المحاسبة والمالية» (docs/ACCOUNTING.md): a double-entry general ledger on top of the operational documents. Invoices, carrier bills,
// driver allowances, payments, waiting charges and operating costs stay where they are; the posting engine turns each approved event into one
// journal entry that carries its source (type, id, event). Posted entries never change: a correction is a reversal entry linked to the original.

public enum AccountType { Asset, Liability, Equity, Revenue, Expense }
public enum NormalBalance { Debit, Credit }
/// <summary>Open: anything posts. SoftClosed: only system postings (late documents) and «إقفال الفترات» holders. Closed: nothing posts.</summary>
public enum PeriodStatus { Open, SoftClosed, Closed }
public enum FiscalYearStatus { Open, Closed }
/// <summary>Manual entries walk Draft → Submitted → Reviewed → Approved → Posted; system entries are born Posted (their document was approved).</summary>
public enum JournalStatus { Draft, Submitted, Reviewed, Approved, Posted }
public enum JournalKind { Manual, System, Opening, Reversal, Closing }
public enum VoucherKind { Receipt, Payment, Transfer }
public enum VoucherStatus { Draft, Approved, Posted, Cancelled }
public enum PartyKind { Customer, Carrier, Supplier, Driver, Other }
public enum NoteKind { Credit, Debit }
public enum NoteStatus { Draft, Issued }
public enum BankLineState { Pending, Matched }
/// <summary>KSA VAT treatment of a supply or a purchase.</summary>
public enum TaxCategory { Standard, ZeroRated, Exempt, OutOfScope, ReverseCharge }
public enum VatReturnStatus { Draft, Approved, Filed }
/// <summary>State of a document in the e-invoicing (ZATCA phase 2) pipeline. The connector lives in its own project; here only the seam.</summary>
public enum EInvoiceStatus { NotSubmitted, Pending, Cleared, Reported, Rejected, Failed }
public enum AssetCategory { Truck, Tanker, Equipment, Meter, Other }
public enum AssetStatus { Active, Disposed }
public enum ChequeDirection { Received, Issued }
/// <summary>Received: InHand → Deposited → Collected | Bounced. Issued: Issued → Cleared | Cancelled.</summary>
public enum ChequeStatus { InHand, Deposited, Collected, Bounced, Issued, Cleared, Cancelled }
public enum CustodyStatus { Open, Settled }

/// <summary>Accounting switched on for a company (one row): created by «تهيئة المحاسبة», which seeds the chart, the year and the mappings.</summary>
public class AcctSettings : Entity
{
    public DateTimeOffset InitializedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid InitializedBy { get; set; }
    /// <summary>Inventory valuation policy chosen by finance (only weighted average is implemented).</summary>
    public string InventoryMethod { get; set; } = "WeightedAverage";
    /// <summary>Four eyes: the reviewer and the approver of a manual entry must not be its author.</summary>
    public bool SeparateDuties { get; set; } = true;
    /// <summary>The posting engine posts approved documents automatically (off = they wait in «قيد الترحيل»).</summary>
    public bool AutoPost { get; set; } = true;
    /// <summary>First day the posting engine posts on its own: documents dated before it are history, covered by the opening balances.</summary>
    public DateOnly PostingFrom { get; set; }
}

/// <summary>«دليل الحسابات»: a tree. Header accounts group; only postable accounts take lines. A control account (AR, AP…) needs a party on every line.</summary>
public class Account : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public AccountType Type { get; set; }
    public NormalBalance Normal { get; set; }
    public Guid? ParentId { get; set; }
    public int Level { get; set; }
    public bool IsPostable { get; set; } = true;
    /// <summary>null | ar | ap | driver | vat | inventory | bank | advances.</summary>
    public string? Control { get; set; }
    public bool IsActive { get; set; } = true;
    /// <summary>Seeded by the default chart (its code and type cannot change once used).</summary>
    public bool System { get; set; }
    public string? Description { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class FiscalYear : Entity
{
    public string Name { get; set; } = "";
    public DateOnly Start { get; set; }
    public DateOnly End { get; set; }
    public FiscalYearStatus Status { get; set; } = FiscalYearStatus.Open;
    public DateTimeOffset? ClosedAt { get; set; }
    public Guid? ClosedBy { get; set; }
    public Guid? ClosingEntryId { get; set; }
}

public class FiscalPeriod : Entity
{
    public Guid YearId { get; set; }
    public int No { get; set; }
    public string Name { get; set; } = "";
    public DateOnly Start { get; set; }
    public DateOnly End { get; set; }
    public PeriodStatus Status { get; set; } = PeriodStatus.Open;
    public DateTimeOffset? ChangedAt { get; set; }
    public Guid? ChangedBy { get; set; }
    public string? ChangeNote { get; set; }
}

/// <summary>«قيد يومية». (SourceType, SourceId, SourceEvent) is unique: the same business event is never posted twice, however often it is sent.</summary>
public class JournalEntry : Entity
{
    public string No { get; set; } = "";
    public DateOnly Date { get; set; }
    public Guid PeriodId { get; set; }
    public JournalKind Kind { get; set; } = JournalKind.Manual;
    public JournalStatus Status { get; set; } = JournalStatus.Draft;
    public string Memo { get; set; } = "";
    /// <summary>ISO currency of the entry and its rate to the base currency (SAR; 1 for now, kept for later foreign-currency support).</summary>
    public string Currency { get; set; } = "SAR";
    public decimal Rate { get; set; } = 1;
    public decimal TotalDebit { get; set; }
    public decimal TotalCredit { get; set; }
    /// <summary>invoice | note | bill | allowance | payment | voucher | allocation | charge | cost | opening | asset | depreciation | manual…</summary>
    public string? SourceType { get; set; }
    public Guid? SourceId { get; set; }
    public string? SourceEvent { get; set; }
    public string? SourceNo { get; set; }
    /// <summary>A reversal points at the entry it cancels (the original itself never changes).</summary>
    public Guid? ReversalOfId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }
    public Guid? SubmittedBy { get; set; }
    public DateTimeOffset? ReviewedAt { get; set; }
    public Guid? ReviewedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
    public DateTimeOffset? PostedAt { get; set; }
    public Guid? PostedBy { get; set; }
    public List<JournalLine> Lines { get; set; } = new();
}

/// <summary>One side of an entry, with its analysis dimensions (party, trip, truck, project / cost centre, equipment) and the sub-ledger document.</summary>
public class JournalLine : Entity
{
    public Guid EntryId { get; set; }
    public int LineNo { get; set; }
    public Guid AccountId { get; set; }
    public decimal Debit { get; set; }
    public decimal Credit { get; set; }
    public string? Memo { get; set; }
    public Guid? CustomerId { get; set; }
    public Guid? CarrierId { get; set; }
    public Guid? DriverId { get; set; }
    /// <summary>Direct suppliers have no master row: their name is the party.</summary>
    public string? PartyName { get; set; }
    public Guid? VehicleId { get; set; }
    public Guid? TripId { get; set; }
    /// <summary>Project / cost centre (a project contract).</summary>
    public Guid? ContractId { get; set; }
    public Guid? EquipmentId { get; set; }
    /// <summary>The sub-ledger document the line belongs to (invoice, bill, allowance, note…).</summary>
    public string? DocType { get; set; }
    public Guid? DocId { get; set; }
    public string? DocNo { get; set; }
    public string? TaxCode { get; set; }
    /// <summary>Foreign-currency line: its currency and signed amount in that currency (debit +, credit −); null for SAR.</summary>
    public string? Currency { get; set; }
    public decimal? FcAmount { get; set; }
}

/// <summary>«ربط الحسابات»: which account a posting rule uses (key → account), editable per company.</summary>
public class AcctMapping : Entity
{
    public string Key { get; set; } = "";
    public Guid AccountId { get; set; }
}

/// <summary>«رمز ضريبي»: rate and KSA treatment; Box = the line of the VAT return it feeds (1–11).</summary>
public class TaxCode : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public decimal Rate { get; set; }
    public TaxCategory Category { get; set; }
    /// <summary>Sales | Purchases.</summary>
    public string Direction { get; set; } = "Sales";
    public int Box { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>«حساب بنكي / صندوق»: linked to its GL account; vouchers and statements go through it.</summary>
public class BankAccount : Entity
{
    public string Name { get; set; } = "";
    /// <summary>Bank | Cash.</summary>
    public string Kind { get; set; } = "Bank";
    public string? BankName { get; set; }
    public string? Iban { get; set; }
    public Guid AccountId { get; set; }
    public string Currency { get; set; } = "SAR";
    public bool IsActive { get; set; } = true;
    public bool IsDefault { get; set; }
}

/// <summary>
/// «سند قبض / صرف / تحويل». A receipt is recorded and posted by a «السداد والتحصيل» holder; a payment voucher is approved first.
/// ClientId makes a resubmission (double click, retry) record it once. Unallocated receipt = customer advance; unallocated payment = prepayment.
/// </summary>
public class Voucher : Entity
{
    public string No { get; set; } = "";
    public VoucherKind Kind { get; set; }
    public VoucherStatus Status { get; set; } = VoucherStatus.Draft;
    public DateOnly Date { get; set; }
    public Guid BankAccountId { get; set; }
    public Guid? ToBankAccountId { get; set; }
    public PartyKind PartyKind { get; set; } = PartyKind.Other;
    public Guid? PartyId { get; set; }
    public string PartyName { get; set; } = "";
    public decimal Amount { get; set; }
    /// <summary>A payment straight to an expense (no document): the expense account and its dimensions.</summary>
    public Guid? ExpenseAccountId { get; set; }
    public Guid? TripId { get; set; }
    public Guid? VehicleId { get; set; }
    public Guid? ContractId { get; set; }
    public string? Method { get; set; }
    public string? Ref { get; set; }
    public string? Memo { get; set; }
    public Guid? ClientId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
    public DateTimeOffset? PostedAt { get; set; }
    public Guid? PostedBy { get; set; }
    public List<VoucherAllocation> Allocations { get; set; } = new();
}

/// <summary>Part of a voucher settling a document. Each allocation writes the document's <see cref="Payment"/> row (so the invoice / bill / allowance
/// shows it as collected / paid) and, when made after the voucher (advance used later), its own entry.</summary>
public class VoucherAllocation : Entity
{
    public Guid VoucherId { get; set; }
    /// <summary>invoice | bill | allowance.</summary>
    public string DocType { get; set; } = "";
    public Guid DocId { get; set; }
    public string DocNo { get; set; } = "";
    public decimal Amount { get; set; }
    public Guid? PaymentId { get; set; }
    /// <summary>False when allocated with the voucher (posted in its entry); true when an advance was allocated later (own entry).</summary>
    public bool Later { get; set; }
    public DateOnly Date { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>«إشعار دائن / مدين» on an issued customer invoice: Draft (Accounting: Edit) → Issued (Approve) which posts it.</summary>
public class CustomerNote : Entity
{
    public string No { get; set; } = "";
    public NoteKind Kind { get; set; }
    public Guid InvoiceId { get; set; }
    public string InvoiceNo { get; set; } = "";
    public Guid CustomerId { get; set; }
    public string CustomerName { get; set; } = "";
    public Guid? TripId { get; set; }
    public DateOnly Date { get; set; }
    public string Reason { get; set; } = "";
    public string TaxCode { get; set; } = "S15";
    public decimal VatRate { get; set; }
    public decimal Subtotal { get; set; }
    public decimal Vat { get; set; }
    public decimal Total { get; set; }
    public NoteStatus Status { get; set; } = NoteStatus.Draft;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? IssuedAt { get; set; }
    public Guid? IssuedBy { get; set; }
    /// <summary>«مرتجع مبيعات»: a credit note for returned / not delivered quantity (full or partial), with the quantity.</summary>
    public bool IsReturn { get; set; }
    public decimal? ReturnQty { get; set; }
}

/// <summary>
/// The e-invoicing seam (ZATCA phase 2): one row per invoice / note sent to the authority. Kept apart from the invoice because an issued invoice is
/// immutable (database trigger). The connector (FuelUp.Zatca, another project) fills UUID, ICV, PIH, hash, QR, the reply and its reference.
/// </summary>
public class EInvoiceRecord : Entity
{
    /// <summary>invoice | note.</summary>
    public string SourceType { get; set; } = "invoice";
    public Guid SourceId { get; set; }
    public string SourceNo { get; set; } = "";
    /// <summary>Standard (B2B, clearance) | Simplified (B2C, reporting) | Credit | Debit.</summary>
    public string DocKind { get; set; } = "Standard";
    public EInvoiceStatus Status { get; set; } = EInvoiceStatus.NotSubmitted;
    public Guid Uuid { get; set; } = Guid.NewGuid();
    /// <summary>Invoice counter value (ICV) and the previous invoice hash (PIH) chained by the connector.</summary>
    public long? Icv { get; set; }
    public string? Pih { get; set; }
    public string? InvoiceHash { get; set; }
    public string? Qr { get; set; }
    public string? SubmissionRef { get; set; }
    public List<string> Errors { get; set; } = new();
    public List<string> Warnings { get; set; } = new();
    public string? XmlPath { get; set; }
    public int Attempts { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? SubmittedAt { get; set; }
    public DateTimeOffset? LastCheckedAt { get; set; }
}

/// <summary>An imported bank statement (CSV / Excel with mapped columns).</summary>
public class BankStatement : Entity
{
    public string No { get; set; } = "";
    public Guid BankAccountId { get; set; }
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public decimal Opening { get; set; }
    public decimal Closing { get; set; }
    public string? FileName { get; set; }
    public DateTimeOffset ImportedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid ImportedBy { get; set; }
    public List<BankStatementLine> Lines { get; set; } = new();
}

/// <summary>One bank line: + deposit, − withdrawal. Matched to ledger lines of the bank account; locked once reconciled.</summary>
public class BankStatementLine : Entity
{
    public Guid StatementId { get; set; }
    public Guid BankAccountId { get; set; }
    public int Seq { get; set; }
    public DateOnly Date { get; set; }
    public string Description { get; set; } = "";
    public string? Ref { get; set; }
    public decimal Amount { get; set; }
    public BankLineState State { get; set; } = BankLineState.Pending;
    /// <summary>auto | manual.</summary>
    public string? MatchKind { get; set; }
    /// <summary>Bank amount − matched ledger amount, and why (bank fee, rounding…), when matched with a difference.</summary>
    public decimal Difference { get; set; }
    public string? DiffReason { get; set; }
    public DateTimeOffset? MatchedAt { get; set; }
    public Guid? MatchedBy { get; set; }
    public bool Reconciled { get; set; }
    public DateTimeOffset? ReconciledAt { get; set; }
    public Guid? ReconciledBy { get; set; }
}

/// <summary>A ledger line matched to a bank line (unique per ledger line: a book movement is matched once).</summary>
public class BankMatch : Entity
{
    public Guid StatementLineId { get; set; }
    public Guid JournalLineId { get; set; }
    public decimal Amount { get; set; }
}

/// <summary>«إقرار ضريبة القيمة المضافة» of a period: the approved snapshot (boxes as shown) and the filing reference at the portal.</summary>
public class VatReturn : Entity
{
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public VatReturnStatus Status { get; set; } = VatReturnStatus.Draft;
    /// <summary>Box 14 (corrections from previous periods) and box 15 (credit carried forward), entered by the accountant with a note.</summary>
    public decimal Corrections { get; set; }
    public decimal CarriedForward { get; set; }
    public string? Notes { get; set; }
    public string? SnapshotJson { get; set; }
    public decimal NetVat { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
    public string? FilingRef { get; set; }
    public DateOnly? FiledOn { get; set; }
    public Guid? FiledBy { get; set; }
}

/// <summary>Project contract finance terms (retention «استقطاع ضمان» and advance «دفعة مقدمة» recovery) applied when its certificate invoices post.</summary>
public class ContractFinance : Entity
{
    public Guid ContractId { get; set; }
    public decimal RetentionPct { get; set; }
    public decimal AdvanceAmount { get; set; }
    public decimal AdvanceRecoveryPct { get; set; }
}

/// <summary>«أصل ثابت»: a truck, tanker, equipment or meter with straight-line monthly depreciation.</summary>
public class FixedAsset : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public AssetCategory Category { get; set; }
    public Guid? VehicleId { get; set; }
    public Guid? EquipmentId { get; set; }
    public Guid? MeterId { get; set; }
    public decimal Cost { get; set; }
    public decimal Salvage { get; set; }
    public int LifeMonths { get; set; }
    public DateOnly InService { get; set; }
    public AssetStatus Status { get; set; } = AssetStatus.Active;
    public decimal Depreciated { get; set; }
    public DateOnly? DepreciatedTo { get; set; }
    public DateOnly? DisposedOn { get; set; }
    public decimal? Proceeds { get; set; }
    public string? Notes { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>A maintenance record on a fixed asset (cost goes through the expense posting; this keeps the asset's history).</summary>
public class AssetEvent : Entity
{
    public Guid AssetId { get; set; }
    /// <summary>acquire | maintenance | depreciation | dispose.</summary>
    public string Kind { get; set; } = "";
    public DateOnly Date { get; set; }
    public decimal Amount { get; set; }
    public string? Note { get; set; }
    public Guid? EntryId { get; set; }
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
    public Guid ByUserId { get; set; }
}

// ─────────────────────────── pure rules (unit-tested) ───────────────────────────

/// <summary>«حد الائتمان والتصنيف»: the customer's credit limit (alert, or block new invoices above it), category and region.</summary>
public class CustomerCredit : Entity
{
    public Guid CustomerId { get; set; }
    public decimal? CreditLimit { get; set; }
    /// <summary>True: issuing an invoice that takes the balance above the limit is refused; false: a warning only.</summary>
    public bool Block { get; set; }
    public string? Category { get; set; }
    public string? Region { get; set; }
    public int? PaymentDays { get; set; }
    public string? Note { get; set; }
}

/// <summary>«الشيكات»: a cheque received from a customer (post-dated allowed: due date) or issued to a carrier / supplier.</summary>
public class Cheque : Entity
{
    public string No { get; set; } = "";
    public ChequeDirection Direction { get; set; }
    public ChequeStatus Status { get; set; }
    public string ChequeNo { get; set; } = "";
    public string? BankName { get; set; }
    public PartyKind PartyKind { get; set; }
    public Guid? PartyId { get; set; }
    public string PartyName { get; set; } = "";
    public decimal Amount { get; set; }
    public DateOnly IssueDate { get; set; }
    public DateOnly DueDate { get; set; }
    /// <summary>Received: the bank it is deposited to. Issued: the bank it is drawn on.</summary>
    public Guid? BankAccountId { get; set; }
    public string? Memo { get; set; }
    public string? BounceReason { get; set; }
    public Guid? ClientId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? ChangedAt { get; set; }
    public Guid? ChangedBy { get; set; }
    /// <summary>The voucher that recorded it (receipt into «حافظة الشيكات» / payment from «شيكات مؤجلة الدفع»), with its allocations,
    /// and the transfer voucher that collected / cleared it.</summary>
    public Guid? VoucherId { get; set; }
    public Guid? SettleVoucherId { get; set; }
}

/// <summary>«التسهيلات البنكية»: an overdraft, loan, letter of guarantee or credit line with its limit; the used amount is its GL account balance.</summary>
public class BankFacility : Entity
{
    public string Name { get; set; } = "";
    /// <summary>Overdraft | Loan | Guarantee | LetterOfCredit | CardLimit.</summary>
    public string Kind { get; set; } = "Overdraft";
    public string? BankName { get; set; }
    public Guid? AccountId { get; set; }
    public decimal Limit { get; set; }
    public decimal? Rate { get; set; }
    public DateOnly? Start { get; set; }
    public DateOnly? Expiry { get; set; }
    /// <summary>Guarantees / LCs not booked in the GL: the amount used, entered by hand.</summary>
    public decimal? ManualUsed { get; set; }
    public string? Notes { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>«العهدة النقدية»: cash given to an engineer / supervisor / driver, settled later against expenses (with receipts) and returned cash.</summary>
public class CashCustody : Entity
{
    public string No { get; set; } = "";
    public PartyKind HolderKind { get; set; } = PartyKind.Other;
    public Guid? HolderId { get; set; }
    public string HolderName { get; set; } = "";
    public Guid BankAccountId { get; set; }
    public decimal Amount { get; set; }
    public DateOnly Date { get; set; }
    public string Purpose { get; set; } = "";
    public Guid? ContractId { get; set; }
    public CustodyStatus Status { get; set; } = CustodyStatus.Open;
    public Guid? VoucherId { get; set; }
    public decimal Settled { get; set; }
    public decimal Returned { get; set; }
    public Guid? ClientId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
}

/// <summary>One settlement of a cash custody: expense lines (with tax and dimensions) and cash returned. Draft → approved (posted).</summary>
public class CustodySettlement : Entity
{
    public Guid CustodyId { get; set; }
    public string No { get; set; } = "";
    public DateOnly Date { get; set; }
    public List<CustodyExpense> Lines { get; set; } = new();
    public decimal Returned { get; set; }
    public Guid? ReturnBankAccountId { get; set; }
    public decimal Total { get; set; }
    /// <summary>Draft | Approved.</summary>
    public string Status { get; set; } = "Draft";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public DateTimeOffset? ApprovedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
}

public class CustodyExpense
{
    public Guid AccountId { get; set; }
    public string Description { get; set; } = "";
    public decimal Amount { get; set; }
    public decimal Vat { get; set; }
    public string? ReceiptNo { get; set; }
    public string? Vendor { get; set; }
    public Guid? TripId { get; set; }
    public Guid? VehicleId { get; set; }
    public Guid? ContractId { get; set; }
}

/// <summary>«الموازنات التقديرية»: a budget of a fiscal year; its lines are per account and (optionally) project / truck, by month.</summary>
public class Budget : Entity
{
    public string Name { get; set; } = "";
    public Guid YearId { get; set; }
    /// <summary>Alert when actual reaches this share of the budget (0.9 = 90 %).</summary>
    public decimal AlertPct { get; set; } = 0.9m;
    public string? Notes { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Guid CreatedBy { get; set; }
    public List<BudgetLine> Lines { get; set; } = new();
}

public class BudgetLine : Entity
{
    public Guid BudgetId { get; set; }
    public Guid AccountId { get; set; }
    public Guid? ContractId { get; set; }
    public Guid? VehicleId { get; set; }
    /// <summary>Twelve monthly amounts (period 1..12 of the fiscal year).</summary>
    public decimal[] Months { get; set; } = new decimal[12];
}

/// <summary>«العملات وأسعار الصرف»: a currency with its rate to SAR from a date (SAR is the base and needs no row).</summary>
public class CurrencyRate : Entity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public decimal Rate { get; set; }
    public DateOnly From { get; set; }
}

public record JLine(Guid AccountId, decimal Debit, decimal Credit);

public static class JournalRules
{
    public static decimal R(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

    /// <summary>Double entry: at least two lines, each one-sided and positive, two decimals, debits = credits, not zero.</summary>
    public static void Validate(IReadOnlyCollection<JLine> lines)
    {
        if (lines.Count < 2) throw new DomainException("القيد يحتاج سطرين على الأقل (مدين ودائن).");
        foreach (var l in lines)
        {
            if (l.Debit < 0 || l.Credit < 0) throw new DomainException("لا تُقبل المبالغ السالبة في القيد؛ استخدم الجانب الآخر.");
            if (l.Debit > 0 && l.Credit > 0) throw new DomainException("السطر الواحد مدين أو دائن، لا الاثنان.");
            if (l.Debit == 0 && l.Credit == 0) throw new DomainException("سطر بلا مبلغ.");
            if (R(l.Debit) != l.Debit || R(l.Credit) != l.Credit) throw new DomainException("المبالغ بمنزلتين عشريتين.");
        }
        var d = lines.Sum(l => l.Debit); var c = lines.Sum(l => l.Credit);
        if (d != c) throw new DomainException($"القيد غير متوازن: المدين {d.ToString("#,0.00", CultureInfo.InvariantCulture)} والدائن {c.ToString("#,0.00", CultureInfo.InvariantCulture)}.");
    }

    public static string Label(JournalStatus s) => s switch
    {
        JournalStatus.Draft => "مسودة", JournalStatus.Submitted => "مُرسل للمراجعة", JournalStatus.Reviewed => "تمت المراجعة",
        JournalStatus.Approved => "معتمد", JournalStatus.Posted => "مُرحّل", _ => s.ToString(),
    };

    public static string Label(JournalKind k) => k switch
    {
        JournalKind.Manual => "يدوي", JournalKind.System => "آلي", JournalKind.Opening => "افتتاحي", JournalKind.Reversal => "عكسي", JournalKind.Closing => "إقفال", _ => k.ToString(),
    };

    /// <summary>The next status of a manual entry for an action, or a refusal saying why.</summary>
    public static JournalStatus Next(JournalStatus s, string action) => (s, action) switch
    {
        (JournalStatus.Draft, "submit") => JournalStatus.Submitted,
        (JournalStatus.Submitted, "review") => JournalStatus.Reviewed,
        (JournalStatus.Submitted or JournalStatus.Reviewed, "return") => JournalStatus.Draft,
        (JournalStatus.Reviewed, "approve") => JournalStatus.Approved,
        (JournalStatus.Approved, "post") => JournalStatus.Posted,
        (JournalStatus.Posted, _) => throw new DomainException("القيد مُرحّل ولا يتغير؛ صحّحه بقيد عكسي."),
        _ => throw new DomainException($"لا يمكن «{ActionLabel(action)}» قيدًا حالته «{Label(s)}»."),
    };

    public static string ActionLabel(string a) => a switch
    {
        "submit" => "إرسال للمراجعة", "review" => "مراجعة", "return" => "إعادة", "approve" => "اعتماد", "post" => "ترحيل", _ => a,
    };

    /// <summary>Lines of the reversal of an entry: same accounts and dimensions, sides swapped.</summary>
    public static IEnumerable<JLine> Reverse(IEnumerable<JLine> lines) => lines.Select(l => new JLine(l.AccountId, l.Credit, l.Debit));

    /// <summary>Balance of an account in its normal direction.</summary>
    public static decimal Balance(NormalBalance n, decimal debit, decimal credit) => n == NormalBalance.Debit ? debit - credit : credit - debit;

    public static NormalBalance NormalOf(AccountType t) => t is AccountType.Asset or AccountType.Expense ? NormalBalance.Debit : NormalBalance.Credit;
}

public static class PeriodRules
{
    public static string Label(PeriodStatus s) => s switch { PeriodStatus.Open => "مفتوحة", PeriodStatus.SoftClosed => "مقفلة مبدئيًا", PeriodStatus.Closed => "مقفلة", _ => s.ToString() };

    /// <summary>May an entry post into a period? Closed: never. Soft-closed: system postings, or a «إقفال الفترات» holder.</summary>
    public static void EnsureCanPost(PeriodStatus s, bool system, bool closer, string periodName)
    {
        if (s == PeriodStatus.Closed) throw new DomainException($"الفترة المحاسبية {periodName} مقفلة؛ لا يُرحّل فيها. اختر تاريخًا في فترة مفتوحة أو اطلب إعادة فتحها.");
        if (s == PeriodStatus.SoftClosed && !system && !closer) throw new DomainException($"الفترة {periodName} مقفلة مبدئيًا؛ الترحيل فيها لمن يملك صلاحية «إقفال الفترات».");
    }

    /// <summary>Twelve monthly periods of a year starting on <paramref name="start"/>.</summary>
    public static List<(int No, DateOnly Start, DateOnly End)> Months(DateOnly start)
    {
        var list = new List<(int, DateOnly, DateOnly)>();
        for (var i = 0; i < 12; i++) { var s = start.AddMonths(i); list.Add((i + 1, s, s.AddMonths(1).AddDays(-1))); }
        return list;
    }
}

/// <summary>Allocation of a receipt / payment to documents (pure).</summary>
public static class AllocationRules
{
    public static void Validate(decimal amount, IEnumerable<(string DocNo, decimal Amount, decimal Outstanding)> allocations)
    {
        if (amount <= 0) throw new DomainException("أدخل مبلغ السند.");
        var list = allocations.ToList();
        foreach (var a in list)
        {
            if (a.Amount <= 0) throw new DomainException($"مبلغ التخصيص للمستند {a.DocNo} يجب أن يكون موجبًا.");
            if (a.Amount > a.Outstanding) throw new DomainException($"التخصيص للمستند {a.DocNo} ({a.Amount:#,0.00}) أكبر من المتبقي عليه ({a.Outstanding:#,0.00}).");
        }
        if (list.GroupBy(a => a.DocNo).Any(g => g.Count() > 1)) throw new DomainException("المستند مكرر في التخصيص.");
        var sum = list.Sum(a => a.Amount);
        if (sum > amount) throw new DomainException($"مجموع التخصيص ({sum:#,0.00}) أكبر من مبلغ السند ({amount:#,0.00}).");
    }
}

/// <summary>KSA VAT return (boxes 1–16) from categorised amounts (pure).</summary>
public static class VatRules
{
    public record Box(int No, string Label, decimal Amount, decimal Adjustment, decimal Vat);

    public static readonly (int No, string Label)[] Boxes =
    [
        (1, "المبيعات الخاضعة للنسبة الأساسية"), (2, "المبيعات للمواطنين (الخدمات الصحية والتعليم)"), (3, "المبيعات المحلية الخاضعة للنسبة الصفرية"), (4, "الصادرات"), (5, "المبيعات المعفاة"),
        (6, "إجمالي المبيعات"), (7, "المشتريات الخاضعة للنسبة الأساسية"), (8, "الاستيرادات الخاضعة للضريبة المدفوعة في الجمارك"),
        (9, "الاستيرادات الخاضعة للضريبة بآلية الاحتساب العكسي"), (10, "المشتريات الخاضعة للنسبة الصفرية"), (11, "المشتريات المعفاة"), (12, "إجمالي المشتريات"),
        (13, "إجمالي ضريبة القيمة المضافة المستحقة للفترة الحالية"), (14, "تصحيحات من الفترات السابقة"), (15, "ضريبة القيمة المضافة المرحّلة من الفترة السابقة"), (16, "صافي الضريبة المستحقة (أو المستردة)"),
    ];

    /// <summary>Box of a tax treatment on the sales or the purchases side.</summary>
    public static int BoxOf(TaxCategory c, bool sales) => (c, sales) switch
    {
        (TaxCategory.Standard, true) => 1, (TaxCategory.ZeroRated, true) => 3, (TaxCategory.Exempt, true) => 5,
        (TaxCategory.Standard, false) => 7, (TaxCategory.ReverseCharge, false) => 9, (TaxCategory.ZeroRated, false) => 10, (TaxCategory.Exempt, false) => 11,
        _ => 0,   // out of scope: not on the return
    };

    /// <summary>
    /// The return from per-box (amount, adjustment, vat). Adjustments (credit / debit notes) are signed (− reduces). Box 9 reverse charge counts on both
    /// sides (output and input). Net = output − input + corrections − carried forward.
    /// </summary>
    public static List<Box> Compute(IReadOnlyDictionary<int, (decimal Amount, decimal Adjustment, decimal Vat)> boxes, decimal corrections, decimal carriedForward)
    {
        (decimal A, decimal J, decimal V) G(int n) => boxes.TryGetValue(n, out var x) ? x : (0, 0, 0);
        var list = new List<Box>();
        foreach (var n in new[] { 1, 2, 3, 4, 5 }) { var x = G(n); list.Add(new Box(n, Label(n), x.A, x.J, x.V)); }
        var sales = list.Where(b => b.No <= 5).ToList();
        list.Add(new Box(6, Label(6), sales.Sum(b => b.Amount), sales.Sum(b => b.Adjustment), sales.Sum(b => b.Vat)));
        foreach (var n in new[] { 7, 8, 9, 10, 11 }) { var x = G(n); list.Add(new Box(n, Label(n), x.A, x.J, x.V)); }
        var purch = list.Where(b => b.No is >= 7 and <= 11).ToList();
        list.Add(new Box(12, Label(12), purch.Sum(b => b.Amount), purch.Sum(b => b.Adjustment), purch.Sum(b => b.Vat)));
        var output = list.First(b => b.No == 6).Vat + G(9).V;   // reverse charge: output VAT on the purchase as well
        var input = list.First(b => b.No == 12).Vat;
        list.Add(new Box(13, Label(13), 0, 0, output - input));
        list.Add(new Box(14, Label(14), 0, 0, corrections));
        list.Add(new Box(15, Label(15), 0, 0, carriedForward));
        list.Add(new Box(16, Label(16), 0, 0, output - input + corrections - carriedForward));
        return list;
    }

    public static string Label(int n) => Boxes.First(b => b.No == n).Label;
}

/// <summary>Bank reconciliation matching (pure): exact amount, within a few days, reference first.</summary>
public static class BankMatchRules
{
    public record BookLine(Guid Id, DateOnly Date, decimal Amount, string? Ref);
    public record StatementLine(Guid Id, DateOnly Date, decimal Amount, string? Ref, string Description);

    /// <summary>Pairs (statement line → book line) one-to-one: same signed amount, date within <paramref name="days"/>, the matching reference preferred, then the nearest date.</summary>
    public static List<(Guid StatementLineId, Guid BookLineId)> Auto(IEnumerable<StatementLine> bank, IEnumerable<BookLine> book, int days = 5)
    {
        var free = book.ToList();
        var pairs = new List<(Guid, Guid)>();
        foreach (var s in bank.OrderBy(x => x.Date))
        {
            var candidates = free.Where(b => b.Amount == s.Amount && Math.Abs(b.Date.DayNumber - s.Date.DayNumber) <= days).ToList();
            if (candidates.Count == 0) continue;
            var hit = candidates.FirstOrDefault(b => RefMatch(b.Ref, s.Ref, s.Description))
                      ?? candidates.OrderBy(b => Math.Abs(b.Date.DayNumber - s.Date.DayNumber)).First();
            pairs.Add((s.Id, hit.Id));
            free.Remove(hit);
        }
        return pairs;
    }

    public static bool RefMatch(string? book, string? bankRef, string bankText)
    {
        if (string.IsNullOrWhiteSpace(book)) return false;
        var b = book.Trim();
        return (!string.IsNullOrWhiteSpace(bankRef) && bankRef.Contains(b, StringComparison.OrdinalIgnoreCase)) || bankText.Contains(b, StringComparison.OrdinalIgnoreCase);
    }
}

/// <summary>Straight-line monthly depreciation and disposal (pure).</summary>
public static class DepreciationRules
{
    public static decimal Monthly(decimal cost, decimal salvage, int lifeMonths) =>
        lifeMonths <= 0 ? 0 : JournalRules.R((cost - salvage) / lifeMonths);

    /// <summary>The month's charge, never past the depreciable amount (the last month takes the rounding rest).</summary>
    public static decimal Charge(decimal cost, decimal salvage, int lifeMonths, decimal done)
    {
        var left = cost - salvage - done;
        if (left <= 0) return 0;
        return Math.Min(Monthly(cost, salvage, lifeMonths), left);
    }

    /// <summary>Gain (+) or loss (−) on disposal: proceeds − net book value.</summary>
    public static decimal GainLoss(decimal cost, decimal depreciated, decimal proceeds) => proceeds - (cost - depreciated);
}

/// <summary>Weighted-average inventory valuation (pure): the running average cost after a receipt, the cost of an issue.</summary>
public static class InventoryRules
{
    public static decimal AverageAfterReceipt(decimal qty, decimal avg, decimal inQty, decimal inCost) =>
        qty + inQty <= 0 ? 0 : Math.Round((qty * avg + inCost) / (qty + inQty), 4, MidpointRounding.AwayFromZero);

    public static decimal IssueCost(decimal qty, decimal avg) => JournalRules.R(qty * avg);
}
