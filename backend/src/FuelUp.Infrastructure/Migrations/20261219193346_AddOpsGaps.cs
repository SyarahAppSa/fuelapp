using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddOpsGaps : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ux_carrier_bill_lines_trip",
                table: "carrier_bill_lines");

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

            migrationBuilder.AddColumn<string>(
                name: "source",
                table: "trip_charges",
                type: "text",
                nullable: false,
                defaultValue: "manual");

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

            migrationBuilder.AddColumn<Guid>(
                name: "stage_id",
                table: "carrier_bill_lines",
                type: "uuid",
                nullable: true);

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
                name: "ix_trip_stages_carrier_id",
                table: "trip_stages",
                column: "carrier_id");

            migrationBuilder.CreateIndex(
                name: "ix_trip_stages_trip_id_seq",
                table: "trip_stages",
                columns: new[] { "trip_id", "seq" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "trip_stages");

            migrationBuilder.DropIndex(
                name: "ix_trip_handovers_to_carrier_id",
                table: "trip_handovers");

            migrationBuilder.DropIndex(
                name: "ux_carrier_bill_lines_stage",
                table: "carrier_bill_lines");

            migrationBuilder.DropIndex(
                name: "ux_carrier_bill_lines_trip",
                table: "carrier_bill_lines");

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
                name: "source",
                table: "trip_charges");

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

            migrationBuilder.CreateIndex(
                name: "ux_carrier_bill_lines_trip",
                table: "carrier_bill_lines",
                column: "trip_id",
                unique: true,
                filter: "trip_id IS NOT NULL");
        }
    }
}
