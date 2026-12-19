using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class SiteGaps : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "returnable_batch_id",
                table: "trip_charges",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "equipment_id",
                table: "tank_movements",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "code",
                table: "customers",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "import_batch_id",
                table: "customer_orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "import_row",
                table: "customer_orders",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "disabled_modules",
                table: "companies",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.CreateTable(
                name: "equipment",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    type = table.Column<string>(type: "text", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: true),
                    project = table.Column<string>(type: "text", nullable: true),
                    meter_type = table.Column<string>(type: "text", nullable: false),
                    @operator = table.Column<string>(name: "operator", type: "text", nullable: true),
                    norm_rate = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_equipment", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "equipment_transfers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    equipment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    from_customer_id = table.Column<Guid>(type: "uuid", nullable: true),
                    to_customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    from_project = table.Column<string>(type: "text", nullable: true),
                    to_project = table.Column<string>(type: "text", nullable: true),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    return_due = table.Column<DateOnly>(type: "date", nullable: true),
                    transport_cost = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    returned_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    return_transfer_id = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_equipment_transfers", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "order_import_batches",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    file_name = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    type = table.Column<string>(type: "text", nullable: false),
                    priority = table.Column<string>(type: "text", nullable: false),
                    rows = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    confirmed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    confirmed_by = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_order_import_batches", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "returnable_batches",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "text", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    qty = table.Column<int>(type: "integer", nullable: false),
                    due_back = table.Column<DateOnly>(type: "date", nullable: true),
                    unit_value = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    late_fee_per_day = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: true),
                    order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    delivered_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_returnable_batches", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "returnable_movements",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    batch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    type = table.Column<string>(type: "text", nullable: false),
                    qty = table.Column<int>(type: "integer", nullable: false),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: true),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    recorded_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_returnable_movements", x => x.id);
                    table.CheckConstraint("ck_returnable_movements_qty", "qty > 0");
                });

            migrationBuilder.CreateIndex(
                name: "ix_trip_charges_returnable_batch_id",
                table: "trip_charges",
                column: "returnable_batch_id");

            migrationBuilder.CreateIndex(
                name: "ix_tank_movements_equipment",
                table: "tank_movements",
                column: "equipment");

            migrationBuilder.CreateIndex(
                name: "ix_tank_movements_equipment_id",
                table: "tank_movements",
                column: "equipment_id");

            migrationBuilder.CreateIndex(
                name: "ix_customers_company_id_code",
                table: "customers",
                columns: new[] { "company_id", "code" },
                unique: true,
                filter: "code IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_customer_orders_import_batch_id_import_row",
                table: "customer_orders",
                columns: new[] { "import_batch_id", "import_row" },
                unique: true,
                filter: "import_batch_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_equipment_company_id_code",
                table: "equipment",
                columns: new[] { "company_id", "code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_equipment_company_id_name",
                table: "equipment",
                columns: new[] { "company_id", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_equipment_customer_id",
                table: "equipment",
                column: "customer_id");

            migrationBuilder.CreateIndex(
                name: "ix_equipment_transfers_equipment_id_at",
                table: "equipment_transfers",
                columns: new[] { "equipment_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_equipment_transfers_to_customer_id",
                table: "equipment_transfers",
                column: "to_customer_id");

            migrationBuilder.CreateIndex(
                name: "ix_order_import_batches_company_id_no",
                table: "order_import_batches",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_returnable_batches_company_id_code",
                table: "returnable_batches",
                columns: new[] { "company_id", "code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_returnable_batches_customer_id",
                table: "returnable_batches",
                column: "customer_id");

            migrationBuilder.CreateIndex(
                name: "ix_returnable_batches_trip_id",
                table: "returnable_batches",
                column: "trip_id");

            migrationBuilder.CreateIndex(
                name: "ix_returnable_movements_batch_id_at",
                table: "returnable_movements",
                columns: new[] { "batch_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_returnable_movements_customer_id_kind",
                table: "returnable_movements",
                columns: new[] { "customer_id", "kind" });

            migrationBuilder.CreateIndex(
                name: "ix_returnable_movements_trip_id",
                table: "returnable_movements",
                column: "trip_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "equipment");

            migrationBuilder.DropTable(
                name: "equipment_transfers");

            migrationBuilder.DropTable(
                name: "order_import_batches");

            migrationBuilder.DropTable(
                name: "returnable_batches");

            migrationBuilder.DropTable(
                name: "returnable_movements");

            migrationBuilder.DropIndex(
                name: "ix_trip_charges_returnable_batch_id",
                table: "trip_charges");

            migrationBuilder.DropIndex(
                name: "ix_tank_movements_equipment",
                table: "tank_movements");

            migrationBuilder.DropIndex(
                name: "ix_tank_movements_equipment_id",
                table: "tank_movements");

            migrationBuilder.DropIndex(
                name: "ix_customers_company_id_code",
                table: "customers");

            migrationBuilder.DropIndex(
                name: "ix_customer_orders_import_batch_id_import_row",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "returnable_batch_id",
                table: "trip_charges");

            migrationBuilder.DropColumn(
                name: "equipment_id",
                table: "tank_movements");

            migrationBuilder.DropColumn(
                name: "code",
                table: "customers");

            migrationBuilder.DropColumn(
                name: "import_batch_id",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "import_row",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "disabled_modules",
                table: "companies");
        }
    }
}
