using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ContractVersionsAgingBundles : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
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

            migrationBuilder.AddColumn<int>(
                name: "weekly_trips",
                table: "contracts",
                type: "integer",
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

            migrationBuilder.CreateIndex(
                name: "ix_invoices_customer_id",
                table: "invoices",
                column: "customer_id");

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
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "contract_events");

            migrationBuilder.DropTable(
                name: "contract_versions");

            migrationBuilder.DropIndex(
                name: "ix_invoices_customer_id",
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
                name: "weekly_trips",
                table: "contracts");
        }
    }
}
