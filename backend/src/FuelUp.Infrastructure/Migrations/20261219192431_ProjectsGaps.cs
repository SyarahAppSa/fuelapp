using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ProjectsGaps : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "contract_ids",
                table: "users",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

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
                name: "unit_name",
                table: "contract_items",
                type: "text",
                nullable: true);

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
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "downtime_entries");

            migrationBuilder.DropIndex(
                name: "ux_invoices_certificate",
                table: "invoices");

            migrationBuilder.DropIndex(
                name: "ux_invoice_lines_certificate_line",
                table: "invoice_lines");

            migrationBuilder.DropColumn(
                name: "contract_ids",
                table: "users");

            migrationBuilder.DropColumn(
                name: "certificate_id",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "certificate_line_id",
                table: "invoice_lines");

            migrationBuilder.DropColumn(
                name: "unit_name",
                table: "contract_items");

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
        }
    }
}
