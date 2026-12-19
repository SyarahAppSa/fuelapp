using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddProjectCertificates : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "contract_item_id",
                table: "customer_orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "certificate_events",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    certificate_id = table.Column<Guid>(type: "uuid", nullable: false),
                    line_id = table.Column<Guid>(type: "uuid", nullable: true),
                    action = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    qty = table.Column<decimal>(type: "numeric(14,3)", nullable: true),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    by_name = table.Column<string>(type: "text", nullable: false),
                    on_behalf_of = table.Column<string>(type: "text", nullable: true),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_certificate_events", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "change_orders",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: true),
                    contract_item_id = table.Column<Guid>(type: "uuid", nullable: true),
                    order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: true),
                    kind = table.Column<string>(type: "text", nullable: false),
                    title = table.Column<string>(type: "text", nullable: false),
                    original_value = table.Column<string>(type: "text", nullable: false),
                    new_value = table.Column<string>(type: "text", nullable: false),
                    old_site_id = table.Column<Guid>(type: "uuid", nullable: true),
                    new_site_id = table.Column<Guid>(type: "uuid", nullable: true),
                    old_qty = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    new_qty = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    price_impact = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    schedule_days = table.Column<int>(type: "integer", nullable: true),
                    new_date = table.Column<DateOnly>(type: "date", nullable: true),
                    reason = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    submitted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    submitted_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decision_note = table.Column<string>(type: "text", nullable: true),
                    effect = table.Column<string>(type: "text", nullable: true),
                    effect_note = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_change_orders", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "contract_items",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "text", nullable: false),
                    description = table.Column<string>(type: "text", nullable: false),
                    unit = table.Column<string>(type: "text", nullable: false),
                    unit_price = table.Column<decimal>(type: "numeric(14,4)", nullable: false),
                    qty = table.Column<decimal>(type: "numeric(14,3)", nullable: false),
                    site_id = table.Column<Guid>(type: "uuid", nullable: true),
                    product = table.Column<string>(type: "text", nullable: true),
                    sort_order = table.Column<int>(type: "integer", nullable: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_contract_items", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "progress_certificates",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: false),
                    period_from = table.Column<DateOnly>(type: "date", nullable: false),
                    period_to = table.Column<DateOnly>(type: "date", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    reviewer_name = table.Column<string>(type: "text", nullable: true),
                    reviewer_org = table.Column<string>(type: "text", nullable: true),
                    notes = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    submitted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    submitted_by = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_progress_certificates", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "certificate_lines",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    certificate_id = table.Column<Guid>(type: "uuid", nullable: false),
                    line_no = table.Column<int>(type: "integer", nullable: false),
                    contract_item_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    trip_id = table.Column<Guid>(type: "uuid", nullable: true),
                    change_order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    @ref = table.Column<string>(name: "ref", type: "text", nullable: false),
                    description = table.Column<string>(type: "text", nullable: false),
                    work_date = table.Column<DateOnly>(type: "date", nullable: true),
                    qty = table.Column<decimal>(type: "numeric(14,3)", nullable: false),
                    unit_price = table.Column<decimal>(type: "numeric(14,4)", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    approved_qty = table.Column<decimal>(type: "numeric(14,3)", nullable: true),
                    approved_amount = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    return_reason = table.Column<string>(type: "text", nullable: true),
                    correction = table.Column<string>(type: "text", nullable: true),
                    linked_change_order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    round = table.Column<int>(type: "integer", nullable: false),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_certificate_lines", x => x.id);
                    table.ForeignKey(
                        name: "fk_certificate_lines_progress_certificates_certificate_id",
                        column: x => x.certificate_id,
                        principalTable: "progress_certificates",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_customer_orders_contract_id",
                table: "customer_orders",
                column: "contract_id");

            migrationBuilder.CreateIndex(
                name: "ix_certificate_events_certificate_id_at",
                table: "certificate_events",
                columns: new[] { "certificate_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_certificate_lines_certificate_id",
                table: "certificate_lines",
                column: "certificate_id");

            migrationBuilder.CreateIndex(
                name: "ix_certificate_lines_contract_item_id",
                table: "certificate_lines",
                column: "contract_item_id");

            migrationBuilder.CreateIndex(
                name: "ux_certificate_lines_change_order",
                table: "certificate_lines",
                column: "change_order_id",
                unique: true,
                filter: "change_order_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ux_certificate_lines_trip",
                table: "certificate_lines",
                column: "trip_id",
                unique: true,
                filter: "trip_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_change_orders_company_id_no",
                table: "change_orders",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_change_orders_contract_id",
                table: "change_orders",
                column: "contract_id");

            migrationBuilder.CreateIndex(
                name: "ix_change_orders_order_id",
                table: "change_orders",
                column: "order_id");

            migrationBuilder.CreateIndex(
                name: "ix_change_orders_trip_id",
                table: "change_orders",
                column: "trip_id");

            migrationBuilder.CreateIndex(
                name: "ix_contract_items_contract_id_code",
                table: "contract_items",
                columns: new[] { "contract_id", "code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_progress_certificates_company_id_no",
                table: "progress_certificates",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_progress_certificates_contract_id",
                table: "progress_certificates",
                column: "contract_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "certificate_events");

            migrationBuilder.DropTable(
                name: "certificate_lines");

            migrationBuilder.DropTable(
                name: "change_orders");

            migrationBuilder.DropTable(
                name: "contract_items");

            migrationBuilder.DropTable(
                name: "progress_certificates");

            migrationBuilder.DropIndex(
                name: "ix_customer_orders_contract_id",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "contract_item_id",
                table: "customer_orders");
        }
    }
}
