using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Zatca.Migrations
{
    /// <inheritdoc />
    public partial class InitEInvoicing : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "einv_attempts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    document_id = table.Column<Guid>(type: "uuid", nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    endpoint = table.Column<string>(type: "text", nullable: false),
                    http = table.Column<int>(type: "integer", nullable: true),
                    outcome = table.Column<string>(type: "text", nullable: false),
                    response = table.Column<string>(type: "text", nullable: true),
                    ms = table.Column<int>(type: "integer", nullable: false),
                    by = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_einv_attempts", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "einv_branches",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    street = table.Column<string>(type: "text", nullable: true),
                    building_no = table.Column<string>(type: "text", nullable: true),
                    district = table.Column<string>(type: "text", nullable: true),
                    city = table.Column<string>(type: "text", nullable: true),
                    postal_code = table.Column<string>(type: "text", nullable: true),
                    additional_no = table.Column<string>(type: "text", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_einv_branches", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "einv_buyers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    legal_name = table.Column<string>(type: "text", nullable: false),
                    vat_number = table.Column<string>(type: "text", nullable: true),
                    id_scheme = table.Column<string>(type: "text", nullable: true),
                    id_value = table.Column<string>(type: "text", nullable: true),
                    street = table.Column<string>(type: "text", nullable: true),
                    building_no = table.Column<string>(type: "text", nullable: true),
                    district = table.Column<string>(type: "text", nullable: true),
                    city = table.Column<string>(type: "text", nullable: true),
                    postal_code = table.Column<string>(type: "text", nullable: true),
                    additional_no = table.Column<string>(type: "text", nullable: true),
                    country = table.Column<string>(type: "text", nullable: false),
                    simplified = table.Column<bool>(type: "boolean", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_einv_buyers", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "einv_documents",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    unit_id = table.Column<Guid>(type: "uuid", nullable: false),
                    environment = table.Column<string>(type: "text", nullable: false),
                    source_kind = table.Column<string>(type: "text", nullable: false),
                    source_id = table.Column<Guid>(type: "uuid", nullable: false),
                    source_no = table.Column<string>(type: "text", nullable: false),
                    attempt = table.Column<int>(type: "integer", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    simplified = table.Column<bool>(type: "boolean", nullable: false),
                    uuid = table.Column<Guid>(type: "uuid", nullable: false),
                    icv = table.Column<long>(type: "bigint", nullable: false),
                    pih = table.Column<string>(type: "text", nullable: false),
                    hash = table.Column<string>(type: "text", nullable: false),
                    qr = table.Column<string>(type: "text", nullable: false),
                    xml = table.Column<string>(type: "text", nullable: false),
                    issued_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    buyer_name = table.Column<string>(type: "text", nullable: true),
                    original_no = table.Column<string>(type: "text", nullable: true),
                    reason = table.Column<string>(type: "text", nullable: true),
                    tax_exclusive = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    vat = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    total = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    zatca_status = table.Column<string>(type: "text", nullable: true),
                    last_http = table.Column<int>(type: "integer", nullable: true),
                    validation_status = table.Column<string>(type: "text", nullable: true),
                    warnings_json = table.Column<string>(type: "text", nullable: true),
                    errors_json = table.Column<string>(type: "text", nullable: true),
                    cleared_xml = table.Column<string>(type: "text", nullable: true),
                    cleared_qr = table.Column<string>(type: "text", nullable: true),
                    tries = table.Column<int>(type: "integer", nullable: false),
                    last_error = table.Column<string>(type: "text", nullable: true),
                    first_sent_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    last_tried_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    next_try_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    lease_until = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    accepted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    effect_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_einv_documents", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "einv_profiles",
                columns: table => new
                {
                    company_id = table.Column<Guid>(type: "uuid", nullable: false),
                    legal_name_ar = table.Column<string>(type: "text", nullable: false),
                    legal_name_en = table.Column<string>(type: "text", nullable: true),
                    vat_number = table.Column<string>(type: "text", nullable: false),
                    id_scheme = table.Column<string>(type: "text", nullable: false),
                    id_value = table.Column<string>(type: "text", nullable: false),
                    street = table.Column<string>(type: "text", nullable: false),
                    building_no = table.Column<string>(type: "text", nullable: false),
                    district = table.Column<string>(type: "text", nullable: false),
                    city = table.Column<string>(type: "text", nullable: false),
                    postal_code = table.Column<string>(type: "text", nullable: false),
                    additional_no = table.Column<string>(type: "text", nullable: true),
                    industry = table.Column<string>(type: "text", nullable: false),
                    payment_means_code = table.Column<string>(type: "text", nullable: false),
                    auto_submit = table.Column<bool>(type: "boolean", nullable: false),
                    active_from = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    zero_category = table.Column<string>(type: "text", nullable: false),
                    zero_reason_code = table.Column<string>(type: "text", nullable: true),
                    zero_reason = table.Column<string>(type: "text", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_by = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_einv_profiles", x => x.company_id);
                });

            migrationBuilder.CreateTable(
                name: "einv_units",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    branch_id = table.Column<Guid>(type: "uuid", nullable: true),
                    environment = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    serial = table.Column<string>(type: "text", nullable: false),
                    common_name = table.Column<string>(type: "text", nullable: false),
                    location = table.Column<string>(type: "text", nullable: false),
                    industry = table.Column<string>(type: "text", nullable: false),
                    invoice_type = table.Column<string>(type: "text", nullable: false),
                    is_default = table.Column<bool>(type: "boolean", nullable: false),
                    private_key_protected = table.Column<string>(type: "text", nullable: true),
                    csr_pem = table.Column<string>(type: "text", nullable: true),
                    compliance_request_id = table.Column<string>(type: "text", nullable: true),
                    compliance_token_protected = table.Column<string>(type: "text", nullable: true),
                    compliance_secret_protected = table.Column<string>(type: "text", nullable: true),
                    production_token_protected = table.Column<string>(type: "text", nullable: true),
                    production_secret_protected = table.Column<string>(type: "text", nullable: true),
                    production_request_id = table.Column<string>(type: "text", nullable: true),
                    certificate_subject = table.Column<string>(type: "text", nullable: true),
                    certificate_issuer = table.Column<string>(type: "text", nullable: true),
                    certificate_expiry = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    checks_json = table.Column<string>(type: "text", nullable: true),
                    last_icv = table.Column<long>(type: "bigint", nullable: false),
                    last_hash = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    activated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_einv_units", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_einv_attempts_document_id_at",
                table: "einv_attempts",
                columns: new[] { "document_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_einv_branches_company_id_name",
                table: "einv_branches",
                columns: new[] { "company_id", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_einv_buyers_company_id_customer_id",
                table: "einv_buyers",
                columns: new[] { "company_id", "customer_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_einv_documents_company_id_source_kind_source_id_attempt",
                table: "einv_documents",
                columns: new[] { "company_id", "source_kind", "source_id", "attempt" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_einv_documents_company_id_source_no",
                table: "einv_documents",
                columns: new[] { "company_id", "source_no" });

            migrationBuilder.CreateIndex(
                name: "ix_einv_documents_company_id_status_next_try_at",
                table: "einv_documents",
                columns: new[] { "company_id", "status", "next_try_at" });

            migrationBuilder.CreateIndex(
                name: "ix_einv_documents_unit_id_icv",
                table: "einv_documents",
                columns: new[] { "unit_id", "icv" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_einv_documents_uuid",
                table: "einv_documents",
                column: "uuid",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_einv_units_company_id_name",
                table: "einv_units",
                columns: new[] { "company_id", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_einv_units_serial",
                table: "einv_units",
                column: "serial",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "einv_attempts");

            migrationBuilder.DropTable(
                name: "einv_branches");

            migrationBuilder.DropTable(
                name: "einv_buyers");

            migrationBuilder.DropTable(
                name: "einv_documents");

            migrationBuilder.DropTable(
                name: "einv_profiles");

            migrationBuilder.DropTable(
                name: "einv_units");
        }
    }
}
