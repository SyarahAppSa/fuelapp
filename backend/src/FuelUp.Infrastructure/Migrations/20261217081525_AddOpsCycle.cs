using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddOpsCycle : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "tank_id",
                table: "trips",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "tank_id",
                table: "customer_orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "currency",
                table: "companies",
                type: "character varying(3)",
                maxLength: 3,
                nullable: false,
                defaultValue: "SAR");   // existing companies keep the Saudi defaults

            migrationBuilder.AddColumn<string>(
                name: "locale",
                table: "companies",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "ar-SA");   // existing companies keep the Saudi defaults

            migrationBuilder.AddColumn<string>(
                name: "time_zone",
                table: "companies",
                type: "character varying(64)",
                maxLength: 64,
                nullable: false,
                defaultValue: "Asia/Riyadh");   // existing companies keep the Saudi defaults

            migrationBuilder.AddColumn<decimal>(
                name: "vat_rate",
                table: "companies",
                type: "numeric(6,4)",
                nullable: false,
                defaultValue: 0.15m);   // 15 %

            migrationBuilder.AddColumn<string>(
                name: "volume_unit",
                table: "companies",
                type: "character varying(8)",
                maxLength: 8,
                nullable: false,
                defaultValue: "L");   // existing companies keep the Saudi defaults

            migrationBuilder.CreateTable(
                name: "invoice_counters",
                columns: table => new
                {
                    company_id = table.Column<Guid>(type: "uuid", nullable: false),
                    period = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    last = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_invoice_counters", x => new { x.company_id, x.period });
                });

            migrationBuilder.CreateTable(
                name: "invoices",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    order_id = table.Column<Guid>(type: "uuid", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    customer_name = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    currency = table.Column<string>(type: "text", nullable: false),
                    vat_rate = table.Column<decimal>(type: "numeric(6,4)", nullable: false),
                    subtotal = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    vat = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    total = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    issued_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    issued_by = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_invoices", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "site_tanks",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    product = table.Column<string>(type: "text", nullable: false),
                    capacity = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    safety_level = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    daily_usage = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    sensor_id = table.Column<string>(type: "text", nullable: true),
                    sensor_reading = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    sensor_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    balance = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    last_seq = table.Column<long>(type: "bigint", nullable: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_site_tanks", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "tank_movements",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tank_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<long>(type: "bigint", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    qty = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    balance_after = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    book_before = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    actual = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: true),
                    order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    other_tank_id = table.Column<Guid>(type: "uuid", nullable: true),
                    @ref = table.Column<string>(name: "ref", type: "text", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    recorded_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_tank_movements", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "trip_charges",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    kind = table.Column<string>(type: "text", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    note = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_trip_charges", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "invoice_lines",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    invoice_id = table.Column<Guid>(type: "uuid", nullable: false),
                    line_no = table.Column<int>(type: "integer", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: false),
                    charge_id = table.Column<Guid>(type: "uuid", nullable: true),
                    description = table.Column<string>(type: "text", nullable: false),
                    qty = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    unit_price = table.Column<decimal>(type: "numeric(14,4)", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_invoice_lines", x => x.id);
                    table.ForeignKey(
                        name: "fk_invoice_lines_invoices_invoice_id",
                        column: x => x.invoice_id,
                        principalTable: "invoices",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_trips_tank_id",
                table: "trips",
                column: "tank_id");

            migrationBuilder.CreateIndex(
                name: "ix_invoice_lines_invoice_id_line_no",
                table: "invoice_lines",
                columns: new[] { "invoice_id", "line_no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_invoice_lines_charge",
                table: "invoice_lines",
                column: "charge_id",
                unique: true,
                filter: "charge_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ux_invoice_lines_trip",
                table: "invoice_lines",
                column: "trip_id",
                unique: true,
                filter: "kind = 'Trip'");

            migrationBuilder.CreateIndex(
                name: "ix_invoices_company_id_no",
                table: "invoices",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_invoices_order_id",
                table: "invoices",
                column: "order_id");

            migrationBuilder.CreateIndex(
                name: "ix_site_tanks_company_id_customer_id_name",
                table: "site_tanks",
                columns: new[] { "company_id", "customer_id", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_tank_movements_order_id",
                table: "tank_movements",
                column: "order_id");

            migrationBuilder.CreateIndex(
                name: "ix_tank_movements_tank_id_at",
                table: "tank_movements",
                columns: new[] { "tank_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_tank_movements_tank_id_seq",
                table: "tank_movements",
                columns: new[] { "tank_id", "seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_tank_movements_trip_receipt",
                table: "tank_movements",
                column: "trip_id",
                unique: true,
                filter: "kind = 'Receipt' AND trip_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_trip_charges_order_id",
                table: "trip_charges",
                column: "order_id");

            migrationBuilder.CreateIndex(
                name: "ix_trip_charges_trip_id",
                table: "trip_charges",
                column: "trip_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "invoice_counters");

            migrationBuilder.DropTable(
                name: "invoice_lines");

            migrationBuilder.DropTable(
                name: "site_tanks");

            migrationBuilder.DropTable(
                name: "tank_movements");

            migrationBuilder.DropTable(
                name: "trip_charges");

            migrationBuilder.DropTable(
                name: "invoices");

            migrationBuilder.DropIndex(
                name: "ix_trips_tank_id",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "tank_id",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "tank_id",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "currency",
                table: "companies");

            migrationBuilder.DropColumn(
                name: "locale",
                table: "companies");

            migrationBuilder.DropColumn(
                name: "time_zone",
                table: "companies");

            migrationBuilder.DropColumn(
                name: "vat_rate",
                table: "companies");

            migrationBuilder.DropColumn(
                name: "volume_unit",
                table: "companies");
        }
    }
}
