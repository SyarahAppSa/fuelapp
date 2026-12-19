using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddLogistics : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "carrier_id",
                table: "vehicles",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "kind",
                table: "vehicles",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "carrier_cost",
                table: "trips",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "carrier_cost_source",
                table: "trips",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "carrier_id",
                table: "trips",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "carrier_id",
                table: "drivers",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "carrier_id",
                table: "customer_orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "carrier_rate",
                table: "customer_orders",
                type: "numeric(14,4)",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "contract_id",
                table: "customer_orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "price_note",
                table: "customer_orders",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "quote_id",
                table: "customer_orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "rate_basis",
                table: "customer_orders",
                type: "text",
                nullable: false,
                defaultValue: "PerLiter");

            migrationBuilder.AddColumn<Guid>(
                name: "tariff_id",
                table: "customer_orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "carrier_bills",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    carrier_id = table.Column<Guid>(type: "uuid", nullable: true),
                    party_name = table.Column<string>(type: "text", nullable: false),
                    supplier_invoice_no = table.Column<string>(type: "text", nullable: false),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    due_date = table.Column<DateOnly>(type: "date", nullable: true),
                    status = table.Column<string>(type: "text", nullable: false),
                    vat_rate = table.Column<decimal>(type: "numeric(6,4)", nullable: false),
                    subtotal = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    vat = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    total = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    paid = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    approved_by = table.Column<Guid>(type: "uuid", nullable: true),
                    approved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_carrier_bills", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "carriers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    cr_no = table.Column<string>(type: "text", nullable: true),
                    vat_no = table.Column<string>(type: "text", nullable: true),
                    contact_name = table.Column<string>(type: "text", nullable: true),
                    phone = table.Column<string>(type: "text", nullable: true),
                    email = table.Column<string>(type: "text", nullable: true),
                    services = table.Column<string>(type: "jsonb", nullable: false),
                    approved = table.Column<bool>(type: "boolean", nullable: false),
                    payment_days = table.Column<int>(type: "integer", nullable: false),
                    notes = table.Column<string>(type: "text", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_carriers", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "contracts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    customer_name = table.Column<string>(type: "text", nullable: false),
                    title = table.Column<string>(type: "text", nullable: false),
                    from = table.Column<DateOnly>(type: "date", nullable: false),
                    to = table.Column<DateOnly>(type: "date", nullable: true),
                    payment_days = table.Column<int>(type: "integer", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    support_terms = table.Column<string>(type: "text", nullable: true),
                    notes = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_contracts", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "doc_counters",
                columns: table => new
                {
                    company_id = table.Column<Guid>(type: "uuid", nullable: false),
                    prefix = table.Column<string>(type: "text", nullable: false),
                    period = table.Column<string>(type: "text", nullable: false),
                    last = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_doc_counters", x => new { x.company_id, x.prefix, x.period });
                });

            migrationBuilder.CreateTable(
                name: "driver_allowances",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: false),
                    trip_no = table.Column<string>(type: "text", nullable: false),
                    driver_id = table.Column<Guid>(type: "uuid", nullable: false),
                    driver_name = table.Column<string>(type: "text", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    tariff_id = table.Column<Guid>(type: "uuid", nullable: true),
                    source = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    paid = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_driver_allowances", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "operating_costs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    vehicle_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plate = table.Column<string>(type: "text", nullable: false),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: true),
                    trip_no = table.Column<string>(type: "text", nullable: true),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    liters = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    vendor = table.Column<string>(type: "text", nullable: true),
                    source = table.Column<string>(type: "text", nullable: false),
                    external_ref = table.Column<string>(type: "text", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_operating_costs", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "payments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    doc_id = table.Column<Guid>(type: "uuid", nullable: false),
                    doc_no = table.Column<string>(type: "text", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    method = table.Column<string>(type: "text", nullable: true),
                    @ref = table.Column<string>(name: "ref", type: "text", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_payments", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "quotes",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    customer_name = table.Column<string>(type: "text", nullable: false),
                    site = table.Column<string>(type: "text", nullable: false),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: true),
                    station_id = table.Column<Guid>(type: "uuid", nullable: true),
                    station_name = table.Column<string>(type: "text", nullable: true),
                    type = table.Column<string>(type: "text", nullable: false),
                    product = table.Column<string>(type: "text", nullable: false),
                    qty = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    basis = table.Column<string>(type: "text", nullable: false),
                    rate = table.Column<decimal>(type: "numeric(14,4)", nullable: false),
                    fuel_price_per_liter = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    est_trips = table.Column<int>(type: "integer", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    tariff_id = table.Column<Guid>(type: "uuid", nullable: true),
                    rate_source = table.Column<string>(type: "text", nullable: false),
                    manual_reason = table.Column<string>(type: "text", nullable: true),
                    requested_from = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    requested_to = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    valid_until = table.Column<DateOnly>(type: "date", nullable: false),
                    carrier_id = table.Column<Guid>(type: "uuid", nullable: true),
                    carrier_name = table.Column<string>(type: "text", nullable: true),
                    carrier_rate = table.Column<decimal>(type: "numeric(14,4)", nullable: true),
                    status = table.Column<string>(type: "text", nullable: false),
                    notes = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "text", nullable: true),
                    order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    converted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_quotes", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "tariffs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    side = table.Column<string>(type: "text", nullable: false),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: true),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: true),
                    carrier_id = table.Column<Guid>(type: "uuid", nullable: true),
                    station_id = table.Column<Guid>(type: "uuid", nullable: true),
                    product = table.Column<string>(type: "text", nullable: true),
                    vehicle_kind = table.Column<string>(type: "text", nullable: true),
                    basis = table.Column<string>(type: "text", nullable: false),
                    rate = table.Column<decimal>(type: "numeric(14,4)", nullable: false),
                    min_charge = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    from = table.Column<DateOnly>(type: "date", nullable: false),
                    to = table.Column<DateOnly>(type: "date", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_tariffs", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "carrier_bill_lines",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    bill_id = table.Column<Guid>(type: "uuid", nullable: false),
                    line_no = table.Column<int>(type: "integer", nullable: false),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: true),
                    trip_no = table.Column<string>(type: "text", nullable: true),
                    vehicle_id = table.Column<Guid>(type: "uuid", nullable: true),
                    description = table.Column<string>(type: "text", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_carrier_bill_lines", x => x.id);
                    table.ForeignKey(
                        name: "fk_carrier_bill_lines_carrier_bills_bill_id",
                        column: x => x.bill_id,
                        principalTable: "carrier_bills",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_trips_carrier_id",
                table: "trips",
                column: "carrier_id");

            migrationBuilder.CreateIndex(
                name: "ix_customer_orders_quote_id",
                table: "customer_orders",
                column: "quote_id");

            migrationBuilder.CreateIndex(
                name: "ix_carrier_bill_lines_bill_id",
                table: "carrier_bill_lines",
                column: "bill_id");

            migrationBuilder.CreateIndex(
                name: "ux_carrier_bill_lines_trip",
                table: "carrier_bill_lines",
                column: "trip_id",
                unique: true,
                filter: "trip_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_carrier_bills_company_id_no",
                table: "carrier_bills",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_carrier_bills_company_id_party_name_supplier_invoice_no",
                table: "carrier_bills",
                columns: new[] { "company_id", "party_name", "supplier_invoice_no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_carriers_company_id_name",
                table: "carriers",
                columns: new[] { "company_id", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_contracts_company_id_no",
                table: "contracts",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_contracts_customer_id",
                table: "contracts",
                column: "customer_id");

            migrationBuilder.CreateIndex(
                name: "ix_driver_allowances_driver_id",
                table: "driver_allowances",
                column: "driver_id");

            migrationBuilder.CreateIndex(
                name: "ix_driver_allowances_trip_id",
                table: "driver_allowances",
                column: "trip_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_operating_costs_trip_id",
                table: "operating_costs",
                column: "trip_id");

            migrationBuilder.CreateIndex(
                name: "ix_operating_costs_vehicle_id_at",
                table: "operating_costs",
                columns: new[] { "vehicle_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ux_operating_costs_external",
                table: "operating_costs",
                columns: new[] { "company_id", "source", "external_ref" },
                unique: true,
                filter: "external_ref IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_payments_kind_doc_id",
                table: "payments",
                columns: new[] { "kind", "doc_id" });

            migrationBuilder.CreateIndex(
                name: "ix_quotes_company_id_no",
                table: "quotes",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_quotes_customer_id",
                table: "quotes",
                column: "customer_id");

            migrationBuilder.CreateIndex(
                name: "ix_quotes_order_id",
                table: "quotes",
                column: "order_id",
                unique: true,
                filter: "order_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_tariffs_carrier_id",
                table: "tariffs",
                column: "carrier_id");

            migrationBuilder.CreateIndex(
                name: "ix_tariffs_contract_id",
                table: "tariffs",
                column: "contract_id");

            migrationBuilder.CreateIndex(
                name: "ix_tariffs_side_customer_id",
                table: "tariffs",
                columns: new[] { "side", "customer_id" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "carrier_bill_lines");

            migrationBuilder.DropTable(
                name: "carriers");

            migrationBuilder.DropTable(
                name: "contracts");

            migrationBuilder.DropTable(
                name: "doc_counters");

            migrationBuilder.DropTable(
                name: "driver_allowances");

            migrationBuilder.DropTable(
                name: "operating_costs");

            migrationBuilder.DropTable(
                name: "payments");

            migrationBuilder.DropTable(
                name: "quotes");

            migrationBuilder.DropTable(
                name: "tariffs");

            migrationBuilder.DropTable(
                name: "carrier_bills");

            migrationBuilder.DropIndex(
                name: "ix_trips_carrier_id",
                table: "trips");

            migrationBuilder.DropIndex(
                name: "ix_customer_orders_quote_id",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "carrier_id",
                table: "vehicles");

            migrationBuilder.DropColumn(
                name: "kind",
                table: "vehicles");

            migrationBuilder.DropColumn(
                name: "carrier_cost",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "carrier_cost_source",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "carrier_id",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "carrier_id",
                table: "drivers");

            migrationBuilder.DropColumn(
                name: "carrier_id",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "carrier_rate",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "contract_id",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "price_note",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "quote_id",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "rate_basis",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "tariff_id",
                table: "customer_orders");
        }
    }
}
