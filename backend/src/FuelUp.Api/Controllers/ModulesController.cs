using System.ComponentModel.DataAnnotations;
using FuelUp.Domain;
using FuelUp.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Api.Controllers;

public record ModulesInput([Required, MaxLength(40)] Dictionary<string, bool> Modules, [StringLength(500)] string? Reason);

/// <summary>
/// Endpoint gate of a «وحدة» (<see cref="FuelUp.Domain.Modules"/>): when the signed-in user's company switched every listed module off, the call is
/// refused with 403 and the module's name (before any permission check, so the answer is the same for every role). Several keys = any of them.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class ModuleAttribute(params string[] keys) : Attribute, IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext ctx, ActionExecutionDelegate next)
    {
        var sp = ctx.HttpContext.RequestServices;
        await sp.GetRequiredService<ActorAccessor>().GetAsync();   // binds the company (401 when not signed in)
        await ModuleGate.RequireAsync(sp.GetRequiredService<FuelUpDb>(), keys);
        await next();
    }
}

public static class ModuleGate
{
    /// <summary>Enabled state of every module for the current company (all on when the company row cannot be read).</summary>
    public static async Task<Dictionary<string, bool>> StatesAsync(FuelUpDb db, CancellationToken ct = default)
    {
        var off = await db.Companies.AsNoTracking().Select(c => c.DisabledModules).FirstOrDefaultAsync(ct) ?? [];
        return Modules.All.ToDictionary(m => m.Key, m => !off.Contains(m.Key));
    }

    public static async Task<bool> IsOnAsync(FuelUpDb db, string key, CancellationToken ct = default) => (await StatesAsync(db, ct)).GetValueOrDefault(key, true);

    public static async Task RequireAsync(FuelUpDb db, params string[] keys)
    {
        var s = await StatesAsync(db);
        if (!keys.Any(k => s.GetValueOrDefault(k, true))) throw new ModuleDisabledException(keys[0]);
    }
}

/// <summary>
/// «وحدات النظام» (الإدارة): which optional modules the company uses. Office accounts read the list (the menu hides what is off);
/// administrators (Users: Edit) switch them, audited. Turning a module off hides it and refuses its endpoints; no data is deleted.
/// </summary>
[ApiController, Route("api/settings/modules")]
public class ModulesController(FuelUpDb db, ActorAccessor actor, AuditWriter audit) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var a = await actor.GetAsync();
        if (!CompanySettings.IsOffice(a)) throw new ForbiddenException();
        return Ok(await View(a));
    }

    [HttpPut]
    public async Task<IActionResult> Put(ModulesInput i)
    {
        var a = await actor.GetAsync(); a.Require(Section.Users, PermissionLevel.Edit);
        var unknown = i.Modules.Keys.Where(k => Modules.Find(k) is null).ToList();
        if (unknown.Count > 0) throw new DomainException($"وحدة غير معروفة: {string.Join("، ", unknown)}.");
        var c = await CompanySettings.GetAsync(db);
        var off = new HashSet<string>(c.DisabledModules);
        foreach (var (k, on) in i.Modules) { if (on) off.Remove(k); else off.Add(k); }
        var after = Modules.All.Where(m => off.Contains(m.Key)).Select(m => m.Key).ToList();
        if (!new HashSet<string>(after).SetEquals(c.DisabledModules))
        {
            string Text(IEnumerable<string> keys) => keys.Any() ? string.Join("، ", keys.Select(Modules.Label)) : "لا شيء";
            audit.Write(a, "company", c.Id, "تعديل وحدات النظام", string.IsNullOrWhiteSpace(i.Reason) ? "الوحدات الموقوفة" : i.Reason.Trim(), Text(c.DisabledModules), Text(after));
            c.DisabledModules = after;
            await db.SaveChangesAsync();
        }
        return Ok(await View(a));
    }

    private async Task<object> View(Actor a)
    {
        var s = await ModuleGate.StatesAsync(db);
        return new { canEdit = a.Can(Section.Users, PermissionLevel.Edit), modules = Modules.All.Select(m => new { m.Key, m.Label, m.Description, enabled = s[m.Key] }) };
    }
}
