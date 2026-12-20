using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddWorkshop : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ws_customers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    phone = table.Column<string>(type: "text", nullable: true),
                    email = table.Column<string>(type: "text", nullable: true),
                    vat_no = table.Column<string>(type: "text", nullable: true),
                    address = table.Column<string>(type: "text", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_ws_customers", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "ws_jobs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    location_id = table.Column<Guid>(type: "uuid", nullable: true),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    vehicle_id = table.Column<Guid>(type: "uuid", nullable: false),
                    check_in_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    km = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    fuel_level = table.Column<string>(type: "text", nullable: true),
                    complaint = table.Column<string>(type: "text", nullable: false),
                    fault_code_ids = table.Column<string>(type: "jsonb", nullable: false),
                    diagnosis = table.Column<string>(type: "text", nullable: true),
                    technician_id = table.Column<Guid>(type: "uuid", nullable: true),
                    stage = table.Column<string>(type: "text", nullable: false),
                    promised_date = table.Column<DateOnly>(type: "date", nullable: true),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    vat_rate = table.Column<decimal>(type: "numeric(6,4)", nullable: false),
                    subtotal = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    vat = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    total = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    approved_by = table.Column<string>(type: "text", nullable: true),
                    approval_method = table.Column<string>(type: "text", nullable: true),
                    approved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    approved_total = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    decline_reason = table.Column<string>(type: "text", nullable: true),
                    time = table.Column<string>(type: "jsonb", nullable: false),
                    parts = table.Column<string>(type: "jsonb", nullable: false),
                    external = table.Column<string>(type: "jsonb", nullable: false),
                    photos = table.Column<string>(type: "jsonb", nullable: false),
                    qc_by_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    qc_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    qc_note = table.Column<string>(type: "text", nullable: true),
                    qc_failures = table.Column<int>(type: "integer", nullable: false),
                    delivered_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    delivered_to = table.Column<string>(type: "text", nullable: true),
                    delivery_km = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    invoice_no = table.Column<string>(type: "text", nullable: true),
                    invoice_date = table.Column<DateOnly>(type: "date", nullable: true),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    cancel_reason = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_ws_jobs", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "ws_masters",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    code = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    parent_id = table.Column<Guid>(type: "uuid", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_ws_masters", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "ws_service_types",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    labour_rate = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    std_hours = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_ws_service_types", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "ws_technicians",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    phone = table.Column<string>(type: "text", nullable: true),
                    specialty = table.Column<string>(type: "text", nullable: true),
                    hourly_cost = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    location_id = table.Column<Guid>(type: "uuid", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_ws_technicians", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "ws_vehicles",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plate = table.Column<string>(type: "text", nullable: false),
                    vin = table.Column<string>(type: "text", nullable: true),
                    brand_id = table.Column<Guid>(type: "uuid", nullable: true),
                    model_id = table.Column<Guid>(type: "uuid", nullable: true),
                    year = table.Column<int>(type: "integer", nullable: true),
                    color_id = table.Column<Guid>(type: "uuid", nullable: true),
                    last_km = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_ws_vehicles", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_ws_customers_company_id_name",
                table: "ws_customers",
                columns: new[] { "company_id", "name" });

            migrationBuilder.CreateIndex(
                name: "ix_ws_customers_company_id_phone",
                table: "ws_customers",
                columns: new[] { "company_id", "phone" });

            migrationBuilder.CreateIndex(
                name: "ix_ws_jobs_company_id_no",
                table: "ws_jobs",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ws_jobs_company_id_stage",
                table: "ws_jobs",
                columns: new[] { "company_id", "stage" });

            migrationBuilder.CreateIndex(
                name: "ix_ws_jobs_customer_id",
                table: "ws_jobs",
                column: "customer_id");

            migrationBuilder.CreateIndex(
                name: "ix_ws_jobs_vehicle_id",
                table: "ws_jobs",
                column: "vehicle_id");

            migrationBuilder.CreateIndex(
                name: "ux_ws_jobs_invoice",
                table: "ws_jobs",
                columns: new[] { "company_id", "invoice_no" },
                unique: true,
                filter: "invoice_no IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_ws_masters_company_id_kind_code",
                table: "ws_masters",
                columns: new[] { "company_id", "kind", "code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ws_masters_parent_id",
                table: "ws_masters",
                column: "parent_id");

            migrationBuilder.CreateIndex(
                name: "ix_ws_service_types_company_id_code",
                table: "ws_service_types",
                columns: new[] { "company_id", "code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ws_technicians_company_id_name",
                table: "ws_technicians",
                columns: new[] { "company_id", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ws_vehicles_company_id_plate",
                table: "ws_vehicles",
                columns: new[] { "company_id", "plate" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ws_vehicles_customer_id",
                table: "ws_vehicles",
                column: "customer_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ws_customers");

            migrationBuilder.DropTable(
                name: "ws_jobs");

            migrationBuilder.DropTable(
                name: "ws_masters");

            migrationBuilder.DropTable(
                name: "ws_service_types");

            migrationBuilder.DropTable(
                name: "ws_technicians");

            migrationBuilder.DropTable(
                name: "ws_vehicles");
        }
    }
}
