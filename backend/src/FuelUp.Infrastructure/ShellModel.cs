using FuelUp.Domain;
using Microsoft.EntityFrameworkCore;

namespace FuelUp.Infrastructure;

/// <summary>«واجهة الاستخدام الموحدة» (docs/UX.md): favourites and read marks of the notification centre, one row per user and item.
/// Both tables have company_id, so DbHardening puts them under FORCE row-level security like the rest.</summary>
public partial class FuelUpDb
{
    public DbSet<UserFavorite> UserFavorites => Set<UserFavorite>();
    public DbSet<NoticeRead> NoticeReads => Set<NoticeRead>();

    private static void ConfigureShell(ModelBuilder b)
    {
        b.Entity<UserFavorite>(e =>
        {
            e.ToTable("user_favorites");
            e.Property(x => x.ScreenId).HasMaxLength(80);
            e.Property(x => x.CreatedAt).HasDefaultValueSql("now()");
            e.HasIndex(x => new { x.UserId, x.ScreenId }).IsUnique();
        });
        b.Entity<NoticeRead>(e =>
        {
            e.ToTable("notice_reads");
            e.Property(x => x.Key).HasMaxLength(160);
            e.Property(x => x.ReadAt).HasDefaultValueSql("now()");
            e.HasIndex(x => new { x.UserId, x.Key }).IsUnique();
        });
    }
}
