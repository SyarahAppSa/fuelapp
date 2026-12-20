using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class RepairPurchasingDefaults : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // The squashed AddPurchasing migration first gave existing rows empty values for these columns (jsonb '""' instead of '[]',
            // '' instead of the enum default). Repair them in every company: the tables are under FORCE row-level security, so the
            // owner sees a company's rows only with app.company_id set (rows without a company are covered by the empty setting).
            migrationBuilder.Sql("""
                DO $$
                DECLARE c text;
                BEGIN
                  FOR c IN SELECT id::text FROM companies UNION ALL SELECT '' LOOP
                    PERFORM set_config('app.company_id', c, true);
                    UPDATE part_catalog SET components = '[]'::jsonb WHERE jsonb_typeof(components) IS DISTINCT FROM 'array';
                    UPDATE part_catalog SET units = '[]'::jsonb WHERE jsonb_typeof(units) IS DISTINCT FROM 'array';
                    UPDATE part_catalog SET preferred_supplier_ids = '[]'::jsonb WHERE jsonb_typeof(preferred_supplier_ids) IS DISTINCT FROM 'array';
                    UPDATE part_catalog SET type = 'SparePart' WHERE type = '';
                    UPDATE part_catalog SET avg_cost = COALESCE(unit_cost, 0) WHERE avg_cost = 0;
                    UPDATE warehouses SET bins = '[]'::jsonb WHERE jsonb_typeof(bins) IS DISTINCT FROM 'array';
                    UPDATE warehouses SET kind = 'General' WHERE kind = '';
                    UPDATE work_orders SET external = '[]'::jsonb WHERE jsonb_typeof(external) IS DISTINCT FROM 'array';
                    UPDATE work_orders SET labour = '[]'::jsonb WHERE jsonb_typeof(labour) IS DISTINCT FROM 'array';
                    UPDATE work_orders SET stage = 'Open' WHERE stage = '';
                  END LOOP;
                  PERFORM set_config('app.company_id', '', true);
                END $$;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {

        }
    }
}
