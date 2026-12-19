using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class Gaps19 : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ux_carrier_bill_lines_trip",
                table: "carrier_bill_lines");

            migrationBuilder.AddColumn<string>(
                name: "contract_ids",
                table: "users",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<string>(
                name: "departed_source",
                table: "trips",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "load_start_at",
                table: "trips",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "load_start_source",
                table: "trips",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "station_arrived_at",
                table: "trips",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "station_arrived_source",
                table: "trips",
                type: "text",
                nullable: true);

            migrationBuilder.AlterColumn<Guid>(
                name: "to_driver_id",
                table: "trip_handovers",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AlterColumn<Guid>(
                name: "from_driver_id",
                table: "trip_handovers",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AddColumn<Guid>(
                name: "ack_by",
                table: "trip_handovers",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "from_carrier_id",
                table: "trip_handovers",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "from_stage_id",
                table: "trip_handovers",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "holder",
                table: "trip_handovers",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "kind",
                table: "trip_handovers",
                type: "text",
                nullable: false,
                defaultValue: "Driver");

            migrationBuilder.AddColumn<decimal>(
                name: "qty",
                table: "trip_handovers",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "received_qty",
                table: "trip_handovers",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "to_carrier_id",
                table: "trip_handovers",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "to_stage_id",
                table: "trip_handovers",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "arrived_source",
                table: "trip_deliveries",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "code_attempts",
                table: "trip_deliveries",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "code_expires_at",
                table: "trip_deliveries",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "code_hash",
                table: "trip_deliveries",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "departed_at",
                table: "trip_deliveries",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "departed_source",
                table: "trip_deliveries",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "equipment",
                table: "trip_deliveries",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "equipment_meter",
                table: "trip_deliveries",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "operator",
                table: "trip_deliveries",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "recipient_at",
                table: "trip_deliveries",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "recipient_by",
                table: "trip_deliveries",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "recipient_method",
                table: "trip_deliveries",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "recipient_name",
                table: "trip_deliveries",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "recipient_phone",
                table: "trip_deliveries",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "signature_id",
                table: "trip_deliveries",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "unload_start_source",
                table: "trip_deliveries",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "carrier_amount",
                table: "trip_charges",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "free_minutes",
                table: "trip_charges",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "gate",
                table: "trip_charges",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "minutes",
                table: "trip_charges",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "returnable_batch_id",
                table: "trip_charges",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "source",
                table: "trip_charges",
                type: "text",
                nullable: false,
                defaultValue: "manual");

            migrationBuilder.AddColumn<Guid>(
                name: "equipment_id",
                table: "tank_movements",
                type: "uuid",
                nullable: true);

            migrationBuilder.AlterColumn<Guid>(
                name: "order_id",
                table: "invoices",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AddColumn<Guid>(
                name: "certificate_id",
                table: "invoices",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "contract_id",
                table: "invoices",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateOnly>(
                name: "due_date",
                table: "invoices",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<DateOnly>(
                name: "issue_date",
                table: "invoices",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "payment_days",
                table: "invoices",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AlterColumn<Guid>(
                name: "trip_id",
                table: "invoice_lines",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AddColumn<Guid>(
                name: "certificate_line_id",
                table: "invoice_lines",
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
                name: "allocations",
                table: "contracts",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<DateOnly>(
                name: "bundle_from",
                table: "contracts",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "bundle_price",
                table: "contracts",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "bundle_qty",
                table: "contracts",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<DateOnly>(
                name: "bundle_to",
                table: "contracts",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "bundle_unit",
                table: "contracts",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "current_version",
                table: "contracts",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<decimal>(
                name: "wait_carrier_rate_per_hour",
                table: "contracts",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "wait_free_minutes",
                table: "contracts",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "wait_rate_per_hour",
                table: "contracts",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "weekly_trips",
                table: "contracts",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "unit_name",
                table: "contract_items",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "disabled_modules",
                table: "companies",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<string>(
                name: "decided_role",
                table: "change_orders",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "cum_progress",
                table: "certificate_lines",
                type: "numeric(14,3)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "decided_role",
                table: "certificate_lines",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "prev_progress",
                table: "certificate_lines",
                type: "numeric(14,3)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "by_role",
                table: "certificate_events",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "stage_id",
                table: "carrier_bill_lines",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "contract_events",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: false),
                    version_no = table.Column<int>(type: "integer", nullable: true),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    action = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_contract_events", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "contract_versions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<int>(type: "integer", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    terms = table.Column<string>(type: "jsonb", nullable: false),
                    tariffs = table.Column<string>(type: "jsonb", nullable: false),
                    change_note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    last_edited_by = table.Column<Guid>(type: "uuid", nullable: false),
                    submitted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    submitted_by = table.Column<Guid>(type: "uuid", nullable: true),
                    approved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    approved_by = table.Column<Guid>(type: "uuid", nullable: true),
                    sent_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    sent_by = table.Column<Guid>(type: "uuid", nullable: true),
                    sent_to = table.Column<string>(type: "text", nullable: true),
                    sent_via = table.Column<string>(type: "text", nullable: true),
                    external_ref = table.Column<string>(type: "text", nullable: true),
                    signed_on = table.Column<DateOnly>(type: "date", nullable: true),
                    signed_by_name = table.Column<string>(type: "text", nullable: true),
                    signed_by_title = table.Column<string>(type: "text", nullable: true),
                    signed_attachment_id = table.Column<Guid>(type: "uuid", nullable: true),
                    signed_recorded_by = table.Column<Guid>(type: "uuid", nullable: true),
                    signed_recorded_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    direct = table.Column<bool>(type: "boolean", nullable: false),
                    superseded_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_contract_versions", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "downtime_entries",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: false),
                    start = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    end = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    subject = table.Column<string>(type: "text", nullable: false),
                    subject_name = table.Column<string>(type: "text", nullable: false),
                    vehicle_id = table.Column<Guid>(type: "uuid", nullable: true),
                    reason = table.Column<string>(type: "text", nullable: false),
                    reason_text = table.Column<string>(type: "text", nullable: true),
                    estimated_cost = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: true),
                    trip_no = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_downtime_entries", x => x.id);
                });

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

            migrationBuilder.CreateTable(
                name: "trip_stages",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<int>(type: "integer", nullable: false),
                    carrier_id = table.Column<Guid>(type: "uuid", nullable: true),
                    carrier_name = table.Column<string>(type: "text", nullable: false),
                    vehicle_id = table.Column<Guid>(type: "uuid", nullable: true),
                    plate = table.Column<string>(type: "text", nullable: true),
                    driver_id = table.Column<Guid>(type: "uuid", nullable: true),
                    driver_name = table.Column<string>(type: "text", nullable: true),
                    from = table.Column<string>(type: "text", nullable: false),
                    to = table.Column<string>(type: "text", nullable: false),
                    cost = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    cost_source = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "text", nullable: false),
                    started_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_trip_stages", x => x.id);
                    table.ForeignKey(
                        name: "fk_trip_stages_trips_trip_id",
                        column: x => x.trip_id,
                        principalTable: "trips",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_trip_handovers_to_carrier_id",
                table: "trip_handovers",
                column: "to_carrier_id");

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
                name: "ix_invoices_customer_id",
                table: "invoices",
                column: "customer_id");

            migrationBuilder.CreateIndex(
                name: "ux_invoices_certificate",
                table: "invoices",
                column: "certificate_id",
                unique: true,
                filter: "certificate_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ux_invoice_lines_certificate_line",
                table: "invoice_lines",
                column: "certificate_line_id",
                unique: true,
                filter: "certificate_line_id IS NOT NULL");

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
                name: "ux_carrier_bill_lines_stage",
                table: "carrier_bill_lines",
                column: "stage_id",
                unique: true,
                filter: "stage_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ux_carrier_bill_lines_trip",
                table: "carrier_bill_lines",
                column: "trip_id",
                unique: true,
                filter: "trip_id IS NOT NULL AND stage_id IS NULL");

            migrationBuilder.CreateIndex(
                name: "ix_contract_events_contract_id_at",
                table: "contract_events",
                columns: new[] { "contract_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_contract_versions_contract_id_no",
                table: "contract_versions",
                columns: new[] { "contract_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_contract_versions_open",
                table: "contract_versions",
                column: "contract_id",
                unique: true,
                filter: "status IN ('Draft','Submitted','Approved','Sent')");

            migrationBuilder.CreateIndex(
                name: "ix_downtime_entries_company_id_no",
                table: "downtime_entries",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_downtime_entries_contract_id_start",
                table: "downtime_entries",
                columns: new[] { "contract_id", "start" });

            migrationBuilder.CreateIndex(
                name: "ix_downtime_entries_trip_id",
                table: "downtime_entries",
                column: "trip_id");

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

            migrationBuilder.CreateIndex(
                name: "ix_trip_stages_carrier_id",
                table: "trip_stages",
                column: "carrier_id");

            migrationBuilder.CreateIndex(
                name: "ix_trip_stages_trip_id_seq",
                table: "trip_stages",
                columns: new[] { "trip_id", "seq" },
                unique: true);
        
            // existing contracts that were already signed / in force are version 1 in force (their version-1 row is created from their live
            // terms on first read, ContractService.VersionsAsync); drafts stay at version 0 until signed — the same as a fresh database.
            // contracts has FORCE row-level security (no company bound on the migration connection): lifted for this one statement only;
            // DbHardening re-applies it at start-up in any case.
            migrationBuilder.Sql("""
                ALTER TABLE contracts NO FORCE ROW LEVEL SECURITY;
                UPDATE contracts SET current_version = 1 WHERE status <> 'Draft' AND current_version = 0;
                ALTER TABLE contracts FORCE ROW LEVEL SECURITY;
                """);
        }


        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "contract_events");

            migrationBuilder.DropTable(
                name: "contract_versions");

            migrationBuilder.DropTable(
                name: "downtime_entries");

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

            migrationBuilder.DropTable(
                name: "trip_stages");

            migrationBuilder.DropIndex(
                name: "ix_trip_handovers_to_carrier_id",
                table: "trip_handovers");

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
                name: "ix_invoices_customer_id",
                table: "invoices");

            migrationBuilder.DropIndex(
                name: "ux_invoices_certificate",
                table: "invoices");

            migrationBuilder.DropIndex(
                name: "ux_invoice_lines_certificate_line",
                table: "invoice_lines");

            migrationBuilder.DropIndex(
                name: "ix_customers_company_id_code",
                table: "customers");

            migrationBuilder.DropIndex(
                name: "ix_customer_orders_import_batch_id_import_row",
                table: "customer_orders");

            migrationBuilder.DropIndex(
                name: "ux_carrier_bill_lines_stage",
                table: "carrier_bill_lines");

            migrationBuilder.DropIndex(
                name: "ux_carrier_bill_lines_trip",
                table: "carrier_bill_lines");

            migrationBuilder.DropColumn(
                name: "contract_ids",
                table: "users");

            migrationBuilder.DropColumn(
                name: "departed_source",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "load_start_at",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "load_start_source",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "station_arrived_at",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "station_arrived_source",
                table: "trips");

            migrationBuilder.DropColumn(
                name: "ack_by",
                table: "trip_handovers");

            migrationBuilder.DropColumn(
                name: "from_carrier_id",
                table: "trip_handovers");

            migrationBuilder.DropColumn(
                name: "from_stage_id",
                table: "trip_handovers");

            migrationBuilder.DropColumn(
                name: "holder",
                table: "trip_handovers");

            migrationBuilder.DropColumn(
                name: "kind",
                table: "trip_handovers");

            migrationBuilder.DropColumn(
                name: "qty",
                table: "trip_handovers");

            migrationBuilder.DropColumn(
                name: "received_qty",
                table: "trip_handovers");

            migrationBuilder.DropColumn(
                name: "to_carrier_id",
                table: "trip_handovers");

            migrationBuilder.DropColumn(
                name: "to_stage_id",
                table: "trip_handovers");

            migrationBuilder.DropColumn(
                name: "arrived_source",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "code_attempts",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "code_expires_at",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "code_hash",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "departed_at",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "departed_source",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "equipment",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "equipment_meter",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "operator",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "recipient_at",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "recipient_by",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "recipient_method",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "recipient_name",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "recipient_phone",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "signature_id",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "unload_start_source",
                table: "trip_deliveries");

            migrationBuilder.DropColumn(
                name: "carrier_amount",
                table: "trip_charges");

            migrationBuilder.DropColumn(
                name: "free_minutes",
                table: "trip_charges");

            migrationBuilder.DropColumn(
                name: "gate",
                table: "trip_charges");

            migrationBuilder.DropColumn(
                name: "minutes",
                table: "trip_charges");

            migrationBuilder.DropColumn(
                name: "returnable_batch_id",
                table: "trip_charges");

            migrationBuilder.DropColumn(
                name: "source",
                table: "trip_charges");

            migrationBuilder.DropColumn(
                name: "equipment_id",
                table: "tank_movements");

            migrationBuilder.DropColumn(
                name: "certificate_id",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "contract_id",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "due_date",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "issue_date",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "payment_days",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "certificate_line_id",
                table: "invoice_lines");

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
                name: "allocations",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "bundle_from",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "bundle_price",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "bundle_qty",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "bundle_to",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "bundle_unit",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "current_version",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "wait_carrier_rate_per_hour",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "wait_free_minutes",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "wait_rate_per_hour",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "weekly_trips",
                table: "contracts");

            migrationBuilder.DropColumn(
                name: "unit_name",
                table: "contract_items");

            migrationBuilder.DropColumn(
                name: "disabled_modules",
                table: "companies");

            migrationBuilder.DropColumn(
                name: "decided_role",
                table: "change_orders");

            migrationBuilder.DropColumn(
                name: "cum_progress",
                table: "certificate_lines");

            migrationBuilder.DropColumn(
                name: "decided_role",
                table: "certificate_lines");

            migrationBuilder.DropColumn(
                name: "prev_progress",
                table: "certificate_lines");

            migrationBuilder.DropColumn(
                name: "by_role",
                table: "certificate_events");

            migrationBuilder.DropColumn(
                name: "stage_id",
                table: "carrier_bill_lines");

            migrationBuilder.AlterColumn<Guid>(
                name: "to_driver_id",
                table: "trip_handovers",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"),
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);

            migrationBuilder.AlterColumn<Guid>(
                name: "from_driver_id",
                table: "trip_handovers",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"),
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);

            migrationBuilder.AlterColumn<Guid>(
                name: "order_id",
                table: "invoices",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"),
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);

            migrationBuilder.AlterColumn<Guid>(
                name: "trip_id",
                table: "invoice_lines",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"),
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);

            migrationBuilder.CreateIndex(
                name: "ux_carrier_bill_lines_trip",
                table: "carrier_bill_lines",
                column: "trip_id",
                unique: true,
                filter: "trip_id IS NOT NULL");
        }
    }
}
