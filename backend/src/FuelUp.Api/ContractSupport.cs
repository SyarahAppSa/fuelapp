using System.Globalization;
using FuelUp.Api.Controllers;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api;

// «إصدارات العقد، الاعتماد والتوقيع» and «أنماط التعاقد» (docs/LOGISTICS.md):
//  • every contract has numbered versions (terms + tariffs snapshot + files); the live Contract row carries the terms of the signed version in force;
//  • Draft → Submitted → Approved (another Sales: Edit user than the author) → Sent → Signed (who signed, the date, the signed PDF uploaded by hand);
//  • amending a signed contract opens a new draft version; the old one stays in force until the new one is signed;
//  • bundles (N trips / N litres for a period) and weekly capacity reservations, with reserved / executed / remaining from delivered trips.

/// <summary>
/// ═══ EXTERNAL INTEGRATION HOOK: e-signature / e-mail sending of a contract version ═══
/// Not integrated. The default <see cref="ManualContractSignature"/> only records that the version was handed to the customer by hand
/// (printed, e-mailed from the user's own mailbox…), and the signed PDF is uploaded manually. To connect DocuSign, Adobe Sign, a Saudi
/// e-signature platform or an e-mail / SMS provider, register another implementation: it returns the provider name and its envelope id,
/// and a webhook from the provider would then call <see cref="ContractService.SignAsync"/> with the signed document.
/// </summary>
public interface IContractSignature
{
    Task<(string Via, string? ExternalRef)> SendAsync(Contract contract, ContractVersion version, string recipient, CancellationToken ct = default);
}

public sealed class ManualContractSignature : IContractSignature
{
    public Task<(string Via, string? ExternalRef)> SendAsync(Contract contract, ContractVersion version, string recipient, CancellationToken ct = default) =>
        Task.FromResult(("manual", (string?)null));
}

public class ContractService(FuelUpDb db, AuditWriter audit, IContractSignature signature)
{
    public const string FileOwner = "contractversion";

    public void Event(Actor a, Contract c, int? version, string action, string? note = null)
    {
        db.ContractEvents.Add(new ContractEvent { ContractId = c.Id, VersionNo = version, Action = action, Note = note, UserId = a.UserId });
        audit.Write(a, "contract", c.Id, action, $"{c.No}" + (version is null ? "" : $" · الإصدار {version}") + (string.IsNullOrWhiteSpace(note) ? "" : " — " + note));
    }

    /// <summary>
    /// Contracts created before versions existed get their version 1 from their live terms: signed («أساسي») when the contract was
    /// already active, suspended or ended; a draft otherwise. Idempotent.
    /// </summary>
    public async Task<List<ContractVersion>> VersionsAsync(Contract c, CancellationToken ct = default)
    {
        var list = await db.ContractVersions.Where(v => v.ContractId == c.Id).OrderBy(v => v.No).ToListAsync(ct);
        if (list.Count > 0) return list;
        var signed = c.Status != ContractStatus.Draft;
        var v = new ContractVersion
        {
            ContractId = c.Id, No = 1, Status = signed ? ContractVersionStatus.Signed : ContractVersionStatus.Draft, Terms = ContractTerms.Of(c), CreatedAt = c.CreatedAt,
            CreatedBy = c.CreatedBy, LastEditedBy = c.CreatedBy, Direct = signed, ChangeNote = signed ? "إصدار أساسي لعقد سابق لنظام الإصدارات" : "الإصدار الأول",
        };
        if (signed) { v.SignedRecordedAt = c.CreatedAt; c.CurrentVersion = 1; }
        db.ContractVersions.Add(v);
        return [v];
    }

    public static ContractVersion? Open(List<ContractVersion> vs) => vs.FirstOrDefault(v => ContractRules.IsOpen(v.Status));
    public static ContractVersion? InForce(List<ContractVersion> vs) => vs.Where(v => v.Status == ContractVersionStatus.Signed).MaxBy(v => v.No);

    public async Task<ContractTerms> TermsAsync(ContractInput i, CancellationToken ct = default)
    {
        var allocations = new List<CapacityAllocation>();
        if (i.Allocations is { Count: > 0 } al)
        {
            var ids = al.Select(x => x.SiteId).ToList();
            var sites = await db.Customers.Where(x => ids.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);
            foreach (var x in al)
            {
                var s = sites.GetValueOrDefault(x.SiteId) ?? throw new NotFoundException("الموقع");
                allocations.Add(new CapacityAllocation { SiteId = s.Id, SiteName = $"{s.Name} — {s.Site}", TripsPerWeek = x.TripsPerWeek });
            }
        }
        var t = new ContractTerms
        {
            Title = i.Title.Trim(), From = i.From, To = i.To, PaymentDays = i.PaymentDays, SupportTerms = T(i.SupportTerms), Notes = T(i.Notes),
            BundleUnit = i.BundleUnit, BundleQty = i.BundleUnit is null ? null : i.BundleQty, BundleFrom = i.BundleUnit is null ? null : i.BundleFrom ?? i.From,
            BundleTo = i.BundleUnit is null ? null : i.BundleTo ?? i.To, BundlePrice = i.BundleUnit is null ? null : i.BundlePrice,
            WeeklyTrips = i.WeeklyTrips is > 0 ? i.WeeklyTrips : null, Allocations = i.WeeklyTrips is > 0 ? allocations : [],
            WaitFreeMinutes = i.WaitRatePerHour is null ? null : i.WaitFreeMinutes, WaitRatePerHour = i.WaitRatePerHour, WaitCarrierRatePerHour = i.WaitCarrierRatePerHour,
        };
        WaitingRules.ValidateTariff(i.WaitFreeMinutes, i.WaitRatePerHour, i.WaitCarrierRatePerHour);
        if (ContractRules.Validate(t) is { } err) throw new DomainException(err);
        return t;
    }

    /// <summary>
    /// Creates or edits a contract. A new contract starts as version 1 in draft; created as «Active» it is registered as already signed
    /// (paper contract signed before the system) — that needs Approve: Edit as well, since it skips the approval flow.
    /// Editing the terms of a contract never signed edits its draft; of a signed contract, opens (or edits) the next draft version and leaves
    /// the version in force untouched. The operating status (Active / Suspended / Ended) of a signed contract changes directly, audited.
    /// </summary>
    public async Task<(Contract Contract, ContractVersion? Draft, string? Message)> SaveAsync(Actor a, Guid? id, ContractInput i, CancellationToken ct = default)
    {
        a.Require(Section.Sales, PermissionLevel.Edit);
        var cust = await db.Customers.FirstOrDefaultAsync(x => x.Id == i.CustomerId, ct) ?? throw new NotFoundException("العميل");
        var terms = await TermsAsync(i, ct);
        if (id is null)
        {
            var direct = i.Status == ContractStatus.Active;
            if (direct) a.Require(Section.Approve, PermissionLevel.Edit);
            var c = new Contract { No = await DocNumbers.NextAsync(db, "CT"), CreatedBy = a.UserId, CustomerId = cust.Id, CustomerName = cust.Name, Status = direct ? ContractStatus.Active : ContractStatus.Draft };
            terms.ApplyTo(c);
            var v = new ContractVersion
            {
                ContractId = c.Id, No = 1, Terms = terms, CreatedBy = a.UserId, LastEditedBy = a.UserId, ChangeNote = "الإصدار الأول",
                Status = direct ? ContractVersionStatus.Signed : ContractVersionStatus.Draft, Direct = direct,
            };
            if (direct) { (v.SignedRecordedAt, v.SignedRecordedBy, c.CurrentVersion) = (DateTimeOffset.UtcNow, a.UserId, 1); }
            db.Contracts.Add(c); db.ContractVersions.Add(v);
            Event(a, c, 1, direct ? "تسجيل عقد موقّع سابقًا (تفعيل مباشر)" : "إنشاء العقد", direct ? "سُجّل ساريًا دون مسار الاعتماد والتوقيع في النظام؛ أرفق نسخته الموقعة في الإصدار 1." : $"{c.CustomerName} · {c.Title}");
            await db.SaveChangesAsync(ct);
            return (c, direct ? null : v, null);
        }

        var k = await db.Contracts.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("العقد");
        var versions = await VersionsAsync(k, ct);
        var open = Open(versions);
        var live = InForce(versions);
        string? msg = null;
        var customerChanged = k.CustomerId != cust.Id;
        if (live is null)
        {
            // never signed: the draft is the contract
            open ??= AddVersion(k, versions, terms, a, null);
            var diff = ContractRules.Diff(open.Terms, terms);
            if (diff.Count > 0 || customerChanged)
            {
                if (ContractRules.CanMove(open.Status, "edit") is { } e) throw new DomainException(e);
                open.Terms = terms; open.LastEditedBy = a.UserId;
                terms.ApplyTo(k); (k.CustomerId, k.CustomerName) = (cust.Id, cust.Name);
                Event(a, k, open.No, "تعديل مسودة العقد", customerChanged ? $"العميل: {cust.Name}" : string.Join("؛ ", diff));
            }
            if (i.Status == ContractStatus.Active && k.Status != ContractStatus.Active) throw new DomainException("يصبح العقد ساريًا بتوقيع إصداره: أرسله للاعتماد ثم للعميل ثم سجّل التوقيع.");
            if (i.Status != k.Status && i.Status is ContractStatus.Ended or ContractStatus.Draft)
            {
                Event(a, k, open.No, i.Status == ContractStatus.Ended ? "إلغاء مسودة العقد" : "إعادة العقد مسودة", null);
                k.Status = i.Status;
            }
        }
        else
        {
            if (customerChanged) throw new DomainException("لا يتغير عميل عقد موقّع؛ أنشئ عقدًا جديدًا.");
            var diff = ContractRules.Diff(open?.Terms ?? live.Terms, terms);
            if (diff.Count > 0)
            {
                if (open is null)
                {
                    open = AddVersion(k, versions, terms, a, live);
                    msg = $"فُتح الإصدار {open.No} مسودةً؛ يبقى الإصدار {live.No} ساريًا حتى توقيع الجديد.";
                    Event(a, k, open.No, "تعديل عقد ساري: إصدار جديد", string.Join("؛ ", ContractRules.Diff(live.Terms, terms)));
                }
                else
                {
                    if (ContractRules.CanMove(open.Status, "edit") is { } e) throw new DomainException(e);
                    open.Terms = terms; open.LastEditedBy = a.UserId;
                    open.ChangeNote = string.Join("؛ ", ContractRules.Diff(live.Terms, terms));
                    msg = $"عُدّل الإصدار {open.No} (مسودة)؛ الإصدار {live.No} ساري حتى توقيعه.";
                    Event(a, k, open.No, "تعديل مسودة الإصدار", string.Join("؛ ", diff));
                }
            }
            if (i.Status != k.Status && i.Status != ContractStatus.Draft)
            {
                var before = LogisticsLabels.Contract(k.Status);
                k.Status = i.Status;
                Event(a, k, live.No, i.Status switch { ContractStatus.Suspended => "إيقاف العقد", ContractStatus.Ended => "إنهاء العقد", _ => "إعادة تفعيل العقد" }, $"كان {before}");
            }
        }
        await db.SaveChangesAsync(ct);
        return (k, open, msg);
    }

    private ContractVersion AddVersion(Contract c, List<ContractVersion> versions, ContractTerms terms, Actor a, ContractVersion? live)
    {
        var v = new ContractVersion
        {
            ContractId = c.Id, No = (versions.Count == 0 ? 0 : versions.Max(x => x.No)) + 1, Terms = terms, CreatedBy = a.UserId, LastEditedBy = a.UserId,
            ChangeNote = live is null ? "الإصدار الأول" : string.Join("؛ ", ContractRules.Diff(live.Terms, terms)) is { Length: > 0 } d ? d : "بلا تغيير في الشروط (تحديث المرفقات أو التعرفة)",
        };
        db.ContractVersions.Add(v); versions.Add(v);
        return v;
    }

    /// <summary>«تعديل العقد»: a new draft version from the version in force (same terms, to be edited), when none is open.</summary>
    public async Task<ContractVersion> AmendAsync(Actor a, Guid id, string? note, CancellationToken ct = default)
    {
        a.Require(Section.Sales, PermissionLevel.Edit);
        var c = await LockAsync(id, ct);
        var vs = await VersionsAsync(c, ct);
        if (Open(vs) is { } open) return open;
        var live = InForce(vs) ?? throw new DomainException("العقد لم يُوقّع بعد؛ عدّل مسودته مباشرة.");
        var v = AddVersion(c, vs, ContractTerms.Of(c), a, live);
        v.ChangeNote = string.IsNullOrWhiteSpace(note) ? "تعديل على العقد الساري" : note.Trim();
        Event(a, c, v.No, "فتح إصدار جديد للتعديل", $"الإصدار {live.No} ساري حتى توقيع الإصدار {v.No}" + (string.IsNullOrWhiteSpace(note) ? "" : " — " + note.Trim()));
        await db.SaveChangesAsync(ct);
        return v;
    }

    private async Task<Contract> LockAsync(Guid id, CancellationToken ct)
    {
        if (db.IsPostgres) await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM contracts WHERE id = {id} FOR UPDATE", ct);
        return await db.Contracts.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("العقد");
    }

    /// <summary>One step of the approval / signing flow on the open version, under a row lock on the contract.</summary>
    public async Task<(Contract, ContractVersion)> StepAsync(Actor a, Guid id, string action, ContractStep i, CancellationToken ct = default)
    {
        a.Require(Section.Sales, PermissionLevel.Edit);
        await using var tx = db.IsPostgres ? await db.Database.BeginTransactionAsync(ct) : null;
        var c = await LockAsync(id, ct);
        var vs = await VersionsAsync(c, ct);
        var v = Open(vs) ?? throw new DomainException("لا يوجد إصدار مفتوح؛ افتح إصدارًا جديدًا لتعديل العقد.");
        if (ContractRules.CanMove(v.Status, action) is { } err) throw new DomainException(err);
        var now = DateTimeOffset.UtcNow;
        switch (action)
        {
            case "submit":
                v.Tariffs = await TariffSnapshotAsync(c.Id, ct);
                (v.Status, v.SubmittedAt, v.SubmittedBy) = (ContractVersionStatus.Submitted, now, a.UserId);
                Event(a, c, v.No, "إرسال الإصدار للاعتماد الداخلي", $"{v.Tariffs.Count} سطر تعرفة · {v.ChangeNote}" + Note(i.Note));
                break;
            case "approve":
                if (ContractRules.SameAuthor(v, a.UserId)) throw new DomainException("يعتمد الإصدار مستخدم آخر غير من أعدّه أو عدّله (فصل المهام).");
                (v.Status, v.ApprovedAt, v.ApprovedBy) = (ContractVersionStatus.Approved, now, a.UserId);
                Event(a, c, v.No, "اعتماد الإصدار داخليًا", i.Note?.Trim());
                break;
            case "return":
                if (string.IsNullOrWhiteSpace(i.Note)) throw new DomainException("اكتب سبب إعادة الإصدار للتعديل.");
                var from = ContractRules.Label(v.Status);
                (v.Status, v.SubmittedAt, v.SubmittedBy, v.ApprovedAt, v.ApprovedBy, v.SentAt, v.SentBy, v.SentTo, v.SentVia, v.ExternalRef) =
                    (ContractVersionStatus.Draft, null, null, null, null, null, null, null, null, null);
                Event(a, c, v.No, "إعادة الإصدار للتعديل", $"كان {from} — {i.Note.Trim()}");
                break;
            case "send":
                if (string.IsNullOrWhiteSpace(i.Recipient)) throw new DomainException("حدّد المستلم لدى العميل (الاسم أو البريد).");
                var (via, ext) = await signature.SendAsync(c, v, i.Recipient.Trim(), ct);
                (v.Status, v.SentAt, v.SentBy, v.SentTo, v.SentVia, v.ExternalRef) = (ContractVersionStatus.Sent, now, a.UserId, i.Recipient.Trim(), via, ext);
                Event(a, c, v.No, "إرسال الإصدار للعميل للتوقيع", $"إلى {v.SentTo} · {(via == "manual" ? "تسليم يدوي (لا يوجد ربط توقيع إلكتروني)" : via)}" + Note(i.Note));
                break;
            case "sign":
                if (string.IsNullOrWhiteSpace(i.SignedBy)) throw new DomainException("اكتب اسم من وقّع لدى العميل.");
                if (i.SignedOn is not { } on) throw new DomainException("حدّد تاريخ التوقيع.");
                if (on > ContractsController.Today()) throw new DomainException("تاريخ التوقيع في المستقبل.");
                if (v.SentAt is { } sent && on < Ksa.Day(sent).AddDays(-1)) throw new DomainException("تاريخ التوقيع قبل إرسال الإصدار للعميل.");
                var file = i.AttachmentId is { } fid ? await db.Attachments.FirstOrDefaultAsync(f => f.Id == fid && f.OwnerType == FileOwner && f.OwnerId == v.Id, ct) : null;
                if (file is null) throw new DomainException("ارفع نسخة العقد الموقعة (PDF) في هذا الإصدار قبل تسجيل التوقيع.");
                if (file.ContentType != "application/pdf") throw new DomainException("النسخة الموقعة يجب أن تكون ملف PDF.");
                var prev = InForce(vs);
                if (prev != null) { prev.Status = ContractVersionStatus.Superseded; prev.SupersededAt = now; }
                (v.Status, v.SignedOn, v.SignedByName, v.SignedByTitle, v.SignedAttachmentId, v.SignedRecordedBy, v.SignedRecordedAt) =
                    (ContractVersionStatus.Signed, on, i.SignedBy.Trim(), T(i.SignedByTitle), file.Id, a.UserId, now);
                if (file.Kind != "signed") file.Kind = "signed";
                v.Terms.ApplyTo(c); c.CurrentVersion = v.No;
                if (c.Status == ContractStatus.Draft) c.Status = ContractStatus.Active;
                Event(a, c, v.No, "تسجيل توقيع العميل", $"وقّع {v.SignedByName}{(v.SignedByTitle is null ? "" : " (" + v.SignedByTitle + ")")} بتاريخ {on:yyyy-MM-dd} · {file.FileName}"
                    + (prev is null ? " · أصبح العقد ساريًا" : $" · حلّ محل الإصدار {prev.No}") + Note(i.Note));
                break;
            default: throw new DomainException("إجراء غير معروف.");
        }
        await db.SaveChangesAsync(ct);
        if (tx != null) await tx.CommitAsync(ct);
        return (c, v);
    }

    private async Task<List<TariffSnapshot>> TariffSnapshotAsync(Guid contractId, CancellationToken ct)
    {
        var rows = await db.Tariffs.Where(t => t.ContractId == contractId && t.IsActive).OrderBy(t => t.Side).ThenBy(t => t.From).ToListAsync(ct);
        var stations = await db.Stations.ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        return rows.Select(t => new TariffSnapshot
        {
            TariffId = t.Id, Side = TariffMatch.SideLabel(t.Side), Basis = TariffMatch.BasisLabel(t.Basis), Rate = t.Rate, MinCharge = t.MinCharge, From = t.From, To = t.To,
            Lane = string.Join(" · ", new[] { t.StationId is { } s ? stations.GetValueOrDefault(s) : "أي موقع تحميل", t.Product ?? "أي منتج", t.VehicleKind }.Where(x => !string.IsNullOrEmpty(x))),
        }).ToList();
    }

    // ───────────── «أنماط التعاقد»: bundle and weekly capacity usage ─────────────

    private sealed record TripRow(Guid Id, Guid? OrderId, Guid SiteId, TripStatus Status, decimal Qty, DateOnly? DeliveredOn);

    private async Task<(List<TripRow> Trips, List<CustomerOrder> Orders)> WorkAsync(Guid contractId, CancellationToken ct)
    {
        var orders = await db.Orders.Where(o => o.ContractId == contractId).ToListAsync(ct);
        var oids = orders.Select(o => o.Id).ToList();
        var trips = await db.Trips.Include(t => t.Loading).Include(t => t.Deliveries).Where(t => t.OrderId != null && oids.Contains(t.OrderId.Value) && t.Status != TripStatus.Cancelled).ToListAsync(ct);
        return (trips.Select(t =>
        {
            var done = OrderRules.Finished(t);
            var at = t.Deliveries.Where(d => d.SubmittedAt != null).Select(d => d.SubmittedAt!.Value).DefaultIfEmpty(t.ApprovedAt ?? t.CreatedAt).Max();
            return new TripRow(t.Id, t.OrderId, t.CustomerId, t.Status, done ? OrderRules.Receipt(t) ?? OrderRules.Delivered(t) ?? OrderRules.Planned(t) : OrderRules.Planned(t), done ? Ksa.Day(at) : null);
        }).ToList(), orders);
    }

    /// <summary>
    /// Bundle: reserved (the bundle), executed (delivered trips / litres of the contract's orders within the bundle period), committed (planned and not
    /// delivered yet: open trips; for litres also the rest of open orders), remaining. Weekly reservation: per allocated site for the week of <paramref name="weekOf"/>.
    /// </summary>
    public async Task<object?> UsageAsync(Contract c, DateOnly? weekOf = null, CancellationToken ct = default)
    {
        if (c.BundleUnit is null && c.WeeklyTrips is null) return null;
        var (trips, orders) = await WorkAsync(c.Id, ct);
        object? bundle = null;
        if (c.BundleUnit is { } unit && c.BundleQty is { } reserved)
        {
            var (executed, committed) = BundleCounts(c, unit, trips, orders);
            var b = ContractUsage.Of(reserved, executed, committed);
            bundle = new
            {
                unit, unitLabel = ContractUsage.UnitLabel(unit), from = c.BundleFrom, to = c.BundleTo, price = c.BundlePrice, b.Reserved, b.Executed, b.Committed, b.Remaining, b.Percent, b.Over,
                unitPrice = c.BundlePrice is { } p && reserved > 0 ? Math.Round(p / reserved, 4) : (decimal?)null,
                active = c.BundleFrom <= ContractsController.Today() && (c.BundleTo is null || c.BundleTo >= ContractsController.Today()),
            };
        }
        object? weekly = null;
        if (c.WeeklyTrips is { } wk)
        {
            var start = ContractUsage.WeekStart(weekOf ?? ContractsController.Today());
            var end = start.AddDays(6);
            var inWeek = trips.Where(t => t.DeliveredOn >= start && t.DeliveredOn <= end).ToList();
            var planned = trips.Where(t => t.DeliveredOn is null).ToList();
            var alloc = c.Allocations.Select(x =>
            {
                var exec = inWeek.Count(t => t.SiteId == x.SiteId);
                var plan = planned.Count(t => t.SiteId == x.SiteId);
                var bal = ContractUsage.Of(x.TripsPerWeek, exec);
                return new { x.SiteId, x.SiteName, reserved = x.TripsPerWeek, executed = exec, planned = plan, bal.Remaining, bal.Percent, over = exec > x.TripsPerWeek };
            }).ToList();
            var allocated = c.Allocations.Select(x => x.SiteId).ToHashSet();
            var otherExec = inWeek.Count(t => !allocated.Contains(t.SiteId));
            var total = ContractUsage.Of(wk, inWeek.Count);
            var history = Enumerable.Range(1, 4).Select(n =>
            {
                var s = start.AddDays(-7 * n); var e = s.AddDays(6);
                return new { weekStart = s, executed = trips.Count(t => t.DeliveredOn >= s && t.DeliveredOn <= e), reserved = wk };
            }).Reverse().ToList();
            weekly = new
            {
                weekStart = start, weekEnd = end, reserved = wk, executed = inWeek.Count, planned = planned.Count, total.Remaining, total.Percent, over = inWeek.Count > wk,
                unallocated = wk - c.Allocations.Sum(x => x.TripsPerWeek), otherSites = otherExec, sites = alloc, history,
            };
        }
        return new { bundle, weekly };
    }

    private static (decimal Executed, decimal Committed) BundleCounts(Contract c, BundleUnit unit, List<TripRow> trips, List<CustomerOrder> orders)
    {
        bool InPeriod(DateOnly? d) => d is { } x && (c.BundleFrom is null || x >= c.BundleFrom) && (c.BundleTo is null || x <= c.BundleTo);
        var done = trips.Where(t => InPeriod(t.DeliveredOn)).ToList();
        var open = trips.Where(t => t.DeliveredOn is null).ToList();
        if (unit == BundleUnit.Trips) return (done.Count, open.Count);
        // litres: delivered + (for open orders) what is still to deliver of the requested quantity
        var committed = orders.Where(o => o.Status is not (OrderStatus.Closed or OrderStatus.Cancelled or OrderStatus.Delivered))
            .Sum(o => Math.Max(0, o.QtyRequested - trips.Where(t => t.OrderId == o.Id && t.DeliveredOn != null).Sum(t => t.Qty)));
        return (done.Sum(t => t.Qty), committed);
    }

    /// <summary>
    /// «تنبيه تجاوز الباقة»: would new work under the contract (<paramref name="trips"/> trips / <paramref name="liters"/> litres) exceed its bundle?
    /// <paramref name="excludeOrderId"/>: an order already counted (re-linking it). Null when the contract has no bundle or it fits.
    /// </summary>
    public async Task<string?> BundleWarningAsync(Guid? contractId, int trips, decimal liters, Guid? excludeOrderId = null, CancellationToken ct = default)
    {
        if (contractId is not { } id) return null;
        var c = await db.Contracts.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (c?.BundleUnit is not { } unit || c.BundleQty is not { } reserved) return null;
        var (all, orders) = await WorkAsync(c.Id, ct);
        var rows = all.Where(t => t.OrderId != excludeOrderId).ToList();
        var (executed, committed) = BundleCounts(c, unit, rows, orders.Where(o => o.Id != excludeOrderId).ToList());
        var w = ContractUsage.Exceeds(unit, reserved, executed, committed, unit == BundleUnit.Trips ? Math.Max(1, trips) : liters);
        return w is null ? null : $"العقد {c.No}: {w}";
    }

    private static string Note(string? n) => string.IsNullOrWhiteSpace(n) ? "" : " — " + n.Trim();
    private static string? T(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    public static string Num(decimal v) => v.ToString("#,0.##", CultureInfo.InvariantCulture);
}
