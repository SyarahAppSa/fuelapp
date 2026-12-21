using System.ComponentModel.DataAnnotations;
using FuelUp.Api.Shell;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

// «واجهة الاستخدام الموحدة» (docs/UX.md): favourites, the notification centre and the BI dashboard. Every signed-in account may call them; what they
// return follows the caller's sections and the company's modules, and every row is the caller's own (user id) inside the caller's company
// (EF company filter + PostgreSQL row-level security).

public record NoticeReadInput([MaxLength(200)] List<string> Keys);

/// <summary>«المفضلة»: the screens the user starred (ids of the web screen registry), per user, kept on the server so they follow the user to any device.</summary>
[ApiController, Route("api/me/favorites"), Authorize]
public class FavoritesController(FuelUpDb db, ActorAccessor actor) : ControllerBase
{
    private async Task<List<object>> ListAsync(Guid user) =>
        (await db.UserFavorites.Where(f => f.UserId == user).OrderBy(f => f.Seq).ThenBy(f => f.CreatedAt).Select(f => new { f.ScreenId, f.Seq, f.CreatedAt }).ToListAsync()).Cast<object>().ToList();

    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync();
        return Ok(await ListAsync(a.UserId));
    }

    /// <summary>Stars a screen (idempotent: starring it again changes nothing).</summary>
    [HttpPut("{screenId}")]
    public async Task<IActionResult> Add(string screenId)
    {
        var a = await actor.GetAsync();
        if (!ShellRules.ValidScreenId(screenId)) throw new DomainException("معرّف الشاشة غير صالح.");
        if (!await db.UserFavorites.AnyAsync(f => f.UserId == a.UserId && f.ScreenId == screenId))
        {
            var n = await db.UserFavorites.CountAsync(f => f.UserId == a.UserId);
            if (n >= ShellRules.MaxFavorites) throw new DomainException($"المفضلة ممتلئة ({ShellRules.MaxFavorites} شاشة). أزل شاشة قبل إضافة أخرى.");
            var seq = n == 0 ? 0 : await db.UserFavorites.Where(f => f.UserId == a.UserId).MaxAsync(f => f.Seq) + 1;
            db.UserFavorites.Add(new UserFavorite { UserId = a.UserId, ScreenId = screenId, Seq = seq });
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException) { /* a double click raced the unique index: it is starred */ }
        }
        return Ok(await ListAsync(a.UserId));
    }

    [HttpDelete("{screenId}")]
    public async Task<IActionResult> Remove(string screenId)
    {
        var a = await actor.GetAsync();
        if (!ShellRules.ValidScreenId(screenId)) throw new DomainException("معرّف الشاشة غير صالح.");
        await db.UserFavorites.Where(f => f.UserId == a.UserId && f.ScreenId == screenId).ExecuteDeleteAsync();
        return Ok(await ListAsync(a.UserId));
    }
}

/// <summary>
/// «مركز الإشعارات»: the items waiting for the caller (computed by <see cref="NoticeService"/> from live records, by permission and module) and the
/// caller's own notification rows, newest first, with the read mark of this user. Marking read is per user and per item.
/// </summary>
[ApiController, Route("api/notices"), Authorize]
public class NoticesController(FuelUpDb db, ActorAccessor actor, NoticeService notices) : ControllerBase
{
    private async Task<(List<Notice> Items, List<NoticeGroup> Groups)> AllAsync(Actor a)
    {
        var (items, groups) = await notices.ComputeAsync(a);
        var keys = items.Select(i => i.Key).ToList();
        var read = (await db.NoticeReads.Where(r => r.UserId == a.UserId && keys.Contains(r.Key)).Select(r => r.Key).ToListAsync()).ToHashSet();
        items = items.Select(i => i with { Read = read.Contains(i.Key) }).ToList();
        // the user's own notification rows (document expiry, hand-overs, new orders…): same list, read mark kept on the row
        var own = await db.Notifications.Where(n => n.UserId == a.UserId || (a.DriverId != null && n.DriverId == a.DriverId)).OrderByDescending(n => n.At).Take(30).ToListAsync();
        items.AddRange(own.Select(n => new Notice($"n:{n.Id}", "message", "تنبيه", "general", n.Text, "", n.Ref is { } r && r.StartsWith('/') ? r : "", "info", n.At, n.ReadAt != null)));
        return (items.OrderBy(i => i.Read).ThenByDescending(i => i.At).ToList(), groups);
    }

    [HttpGet]
    public async Task<IActionResult> List()
    {
        var a = await actor.GetAsync();
        var (items, groups) = await AllAsync(a);
        return Ok(new { unread = items.Count(i => !i.Read), total = groups.Sum(g => g.Count), items, groups });
    }

    /// <summary>Marks the given items read for this user (keys the caller does not see now are ignored; nothing of another user can be touched).</summary>
    [HttpPost("read")]
    public async Task<IActionResult> Read(NoticeReadInput i)
    {
        var a = await actor.GetAsync();
        var asked = (i.Keys ?? []).Where(ShellRules.ValidNoticeKey).Distinct().Take(200).ToHashSet();
        if (asked.Count == 0) return NoContent();
        // only items the caller sees now are stored: arbitrary keys never pile up as read marks
        var (items, _) = await AllAsync(a);
        await MarkAsync(a, items.Where(x => !x.Read && asked.Contains(x.Key)).Select(x => x.Key).ToList());
        return NoContent();
    }

    [HttpPost("read-all")]
    public async Task<IActionResult> ReadAll()
    {
        var a = await actor.GetAsync();
        var (items, _) = await AllAsync(a);
        await MarkAsync(a, items.Where(x => !x.Read).Select(x => x.Key).ToList());
        return NoContent();
    }

    private async Task MarkAsync(Actor a, List<string> keys)
    {
        var msgIds = keys.Where(k => k.StartsWith("n:")).Select(k => Guid.TryParse(k[2..], out var g) ? g : Guid.Empty).Where(g => g != Guid.Empty).ToList();
        if (msgIds.Count > 0)
            await db.Notifications.Where(n => msgIds.Contains(n.Id) && n.ReadAt == null && (n.UserId == a.UserId || (a.DriverId != null && n.DriverId == a.DriverId)))
                .ExecuteUpdateAsync(s => s.SetProperty(n => n.ReadAt, DateTimeOffset.UtcNow));
        var computed = keys.Where(k => !k.StartsWith("n:")).ToList();
        if (computed.Count == 0) return;
        var have = (await db.NoticeReads.Where(r => r.UserId == a.UserId && computed.Contains(r.Key)).Select(r => r.Key).ToListAsync()).ToHashSet();
        foreach (var k in computed.Where(k => !have.Contains(k))) db.NoticeReads.Add(new NoticeRead { UserId = a.UserId, Key = k });
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException) { /* the same item marked twice at once: it is read */ }
    }
}

/// <summary>«لوحة المؤشرات»: chart data of the home dashboard, only the widgets the caller's sections and the company's modules open.</summary>
[ApiController, Route("api/bi"), Authorize]
public class BiController(ActorAccessor actor, BiService bi) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get([FromQuery] int months = 6)
    {
        var a = await actor.GetAsync();
        return Ok(await bi.BuildAsync(a, months));
    }
}
