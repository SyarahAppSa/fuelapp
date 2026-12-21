using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddPurchasing : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "complaint",
                table: "work_orders",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "diagnosis",
                table: "work_orders",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "external",
                table: "work_orders",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<decimal>(
                name: "hours",
                table: "work_orders",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "labour",
                table: "work_orders",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<bool>(
                name: "out_of_service",
                table: "work_orders",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<Guid>(
                name: "plan_id",
                table: "work_orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "priority",
                table: "work_orders",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "stage",
                table: "work_orders",
                type: "text",
                nullable: false,
                defaultValue: "Open");

            migrationBuilder.AddColumn<string>(
                name: "technician",
                table: "work_orders",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "bins",
                table: "warehouses",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<string>(
                name: "branch",
                table: "warehouses",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "code",
                table: "warehouses",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "contract_id",
                table: "warehouses",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "frozen_by",
                table: "warehouses",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "frozen_no",
                table: "warehouses",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "keeper_user_id",
                table: "warehouses",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "kind",
                table: "warehouses",
                type: "text",
                nullable: false,
                defaultValue: "General");

            migrationBuilder.AddColumn<Guid>(
                name: "site_id",
                table: "warehouses",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "tank_id",
                table: "warehouses",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "contract_id",
                table: "part_movements",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "cost_center",
                table: "part_movements",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "equipment_id",
                table: "part_movements",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "source_id",
                table: "part_movements",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "source_no",
                table: "part_movements",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "source_type",
                table: "part_movements",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "avg_cost",
                table: "part_catalog",
                type: "numeric(18,4)",
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<string>(
                name: "barcode",
                table: "part_catalog",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "category_id",
                table: "part_catalog",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "components",
                table: "part_catalog",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<string>(
                name: "fuel_product",
                table: "part_catalog",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "lead_time_days",
                table: "part_catalog",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "preferred_supplier_ids",
                table: "part_catalog",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<string>(
                name: "type",
                table: "part_catalog",
                type: "text",
                nullable: false,
                defaultValue: "SparePart");

            migrationBuilder.AddColumn<string>(
                name: "units",
                table: "part_catalog",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<decimal>(
                name: "weight_kg",
                table: "part_catalog",
                type: "numeric(14,3)",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "asset_readings",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    vehicle_id = table.Column<Guid>(type: "uuid", nullable: true),
                    equipment_id = table.Column<Guid>(type: "uuid", nullable: true),
                    km = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    hours = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_asset_readings", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "goods_receipts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    purchase_order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    purchase_order_no = table.Column<string>(type: "text", nullable: true),
                    supplier_id = table.Column<Guid>(type: "uuid", nullable: false),
                    supplier_name = table.Column<string>(type: "text", nullable: false),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    delivery_note = table.Column<string>(type: "text", nullable: true),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    value = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    landed_total = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    posted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    posted_by = table.Column<Guid>(type: "uuid", nullable: true),
                    client_id = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_goods_receipts", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "inventory_events",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    key = table.Column<string>(type: "text", nullable: false),
                    @event = table.Column<string>(name: "event", type: "text", nullable: false),
                    source_type = table.Column<string>(type: "text", nullable: false),
                    source_id = table.Column<Guid>(type: "uuid", nullable: false),
                    source_no = table.Column<string>(type: "text", nullable: false),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    posted_ref = table.Column<string>(type: "text", nullable: true),
                    posted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    gl_status = table.Column<string>(type: "text", nullable: false),
                    gl_problem = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_inventory_events", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "invoice_matches",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    purchase_order_id = table.Column<Guid>(type: "uuid", nullable: false),
                    purchase_order_no = table.Column<string>(type: "text", nullable: false),
                    supplier_id = table.Column<Guid>(type: "uuid", nullable: false),
                    supplier_invoice_no = table.Column<string>(type: "text", nullable: false),
                    invoice_date = table.Column<DateOnly>(type: "date", nullable: false),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    subtotal = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    vat = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    total = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    matched = table.Column<bool>(type: "boolean", nullable: false),
                    override_reason = table.Column<string>(type: "text", nullable: true),
                    external_ref = table.Column<string>(type: "text", nullable: true),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_invoice_matches", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "item_categories",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    parent_id = table.Column<Guid>(type: "uuid", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_item_categories", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "landed_costs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    goods_receipt_ids = table.Column<string>(type: "jsonb", nullable: false),
                    method = table.Column<string>(type: "text", nullable: false),
                    charges = table.Column<string>(type: "jsonb", nullable: false),
                    allocations = table.Column<string>(type: "jsonb", nullable: false),
                    total = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    posted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_landed_costs", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "maintenance_plans",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    vehicle_id = table.Column<Guid>(type: "uuid", nullable: true),
                    equipment_id = table.Column<Guid>(type: "uuid", nullable: true),
                    every_km = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    every_hours = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    every_days = table.Column<int>(type: "integer", nullable: true),
                    alert_km = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    alert_hours = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    alert_days = table.Column<int>(type: "integer", nullable: true),
                    last_date = table.Column<DateOnly>(type: "date", nullable: true),
                    last_km = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    last_hours = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    parts = table.Column<string>(type: "jsonb", nullable: false),
                    tasks = table.Column<string>(type: "text", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_maintenance_plans", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "purchase_orders",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    supplier_id = table.Column<Guid>(type: "uuid", nullable: false),
                    supplier_name = table.Column<string>(type: "text", nullable: false),
                    rfq_id = table.Column<Guid>(type: "uuid", nullable: true),
                    quote_id = table.Column<Guid>(type: "uuid", nullable: true),
                    request_ids = table.Column<string>(type: "jsonb", nullable: false),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    expected_date = table.Column<DateOnly>(type: "date", nullable: true),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: true),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: true),
                    cost_center = table.Column<string>(type: "text", nullable: true),
                    payment_days = table.Column<int>(type: "integer", nullable: false),
                    payment_terms = table.Column<string>(type: "text", nullable: true),
                    vat_rate = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    subtotal = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    vat = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    total = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    required_approvals = table.Column<int>(type: "integer", nullable: false),
                    approvals = table.Column<string>(type: "jsonb", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    close_reason = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    approved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_purchase_orders", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "purchase_requests",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    department = table.Column<string>(type: "text", nullable: false),
                    purpose = table.Column<string>(type: "text", nullable: true),
                    needed_by = table.Column<DateOnly>(type: "date", nullable: true),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: true),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: true),
                    cost_center = table.Column<string>(type: "text", nullable: true),
                    vehicle_id = table.Column<Guid>(type: "uuid", nullable: true),
                    work_order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    priority = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    submitted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_purchase_requests", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "purchase_returns",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    goods_receipt_id = table.Column<Guid>(type: "uuid", nullable: false),
                    goods_receipt_no = table.Column<string>(type: "text", nullable: false),
                    purchase_order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    supplier_id = table.Column<Guid>(type: "uuid", nullable: false),
                    supplier_name = table.Column<string>(type: "text", nullable: false),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    reason = table.Column<string>(type: "text", nullable: false),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    value = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    posted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_purchase_returns", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "rfqs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    title = table.Column<string>(type: "text", nullable: false),
                    request_ids = table.Column<string>(type: "jsonb", nullable: false),
                    supplier_ids = table.Column<string>(type: "jsonb", nullable: false),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    due_date = table.Column<DateOnly>(type: "date", nullable: true),
                    terms = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "text", nullable: false),
                    sent_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_rfqs", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "stock_adjustments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    reason = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    value = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    source_type = table.Column<string>(type: "text", nullable: true),
                    source_id = table.Column<Guid>(type: "uuid", nullable: true),
                    source_no = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stock_adjustments", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "stock_issues",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    target = table.Column<string>(type: "text", nullable: false),
                    target_id = table.Column<Guid>(type: "uuid", nullable: true),
                    target_name = table.Column<string>(type: "text", nullable: false),
                    vehicle_id = table.Column<Guid>(type: "uuid", nullable: true),
                    work_order_id = table.Column<Guid>(type: "uuid", nullable: true),
                    contract_id = table.Column<Guid>(type: "uuid", nullable: true),
                    cost_center = table.Column<string>(type: "text", nullable: true),
                    reason = table.Column<string>(type: "text", nullable: true),
                    received_by = table.Column<string>(type: "text", nullable: true),
                    km = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    value = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    client_id = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stock_issues", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "stock_transfers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    from_warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    to_warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    shipped_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    shipped_by = table.Column<Guid>(type: "uuid", nullable: true),
                    received_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    received_by = table.Column<Guid>(type: "uuid", nullable: true),
                    shortage_adjustment_id = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stock_transfers", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "stocktakes",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    blind = table.Column<bool>(type: "boolean", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    adjustment_id = table.Column<Guid>(type: "uuid", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    frozen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    submitted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    submitted_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stocktakes", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "supplier_quotes",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    rfq_id = table.Column<Guid>(type: "uuid", nullable: false),
                    supplier_id = table.Column<Guid>(type: "uuid", nullable: false),
                    supplier_ref = table.Column<string>(type: "text", nullable: true),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    valid_until = table.Column<DateOnly>(type: "date", nullable: true),
                    delivery_days = table.Column<int>(type: "integer", nullable: false),
                    payment_days = table.Column<int>(type: "integer", nullable: false),
                    payment_terms = table.Column<string>(type: "text", nullable: true),
                    vat_rate = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    subtotal = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_supplier_quotes", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "suppliers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    vat_no = table.Column<string>(type: "text", nullable: true),
                    cr_no = table.Column<string>(type: "text", nullable: true),
                    contact_name = table.Column<string>(type: "text", nullable: true),
                    phone = table.Column<string>(type: "text", nullable: true),
                    email = table.Column<string>(type: "text", nullable: true),
                    address = table.Column<string>(type: "text", nullable: true),
                    payment_days = table.Column<int>(type: "integer", nullable: false),
                    payment_terms = table.Column<string>(type: "text", nullable: true),
                    categories = table.Column<string>(type: "jsonb", nullable: false),
                    approved = table.Column<bool>(type: "boolean", nullable: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    notes = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_suppliers", x => x.id);
                });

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
                    accounting_customer_id = table.Column<Guid>(type: "uuid", nullable: true),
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
                name: "ix_work_orders_plan_id",
                table: "work_orders",
                column: "plan_id");

            migrationBuilder.CreateIndex(
                name: "ux_warehouses_code",
                table: "warehouses",
                columns: new[] { "company_id", "code" },
                unique: true,
                filter: "code IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ux_warehouses_tank",
                table: "warehouses",
                column: "tank_id",
                unique: true,
                filter: "tank_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_part_movements_catalog_id_at",
                table: "part_movements",
                columns: new[] { "catalog_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_part_movements_source_type_source_id",
                table: "part_movements",
                columns: new[] { "source_type", "source_id" });

            migrationBuilder.CreateIndex(
                name: "ix_part_catalog_category_id",
                table: "part_catalog",
                column: "category_id");

            migrationBuilder.CreateIndex(
                name: "ux_part_catalog_barcode",
                table: "part_catalog",
                columns: new[] { "company_id", "barcode" },
                unique: true,
                filter: "barcode IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_asset_readings_equipment_id_at",
                table: "asset_readings",
                columns: new[] { "equipment_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_asset_readings_vehicle_id_at",
                table: "asset_readings",
                columns: new[] { "vehicle_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_goods_receipts_company_id_no",
                table: "goods_receipts",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_goods_receipts_purchase_order_id",
                table: "goods_receipts",
                column: "purchase_order_id");

            migrationBuilder.CreateIndex(
                name: "ix_goods_receipts_supplier_id",
                table: "goods_receipts",
                column: "supplier_id");

            migrationBuilder.CreateIndex(
                name: "ux_goods_receipts_client",
                table: "goods_receipts",
                columns: new[] { "company_id", "client_id" },
                unique: true,
                filter: "client_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_inventory_events_company_id_key",
                table: "inventory_events",
                columns: new[] { "company_id", "key" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_inventory_events_gl_status",
                table: "inventory_events",
                column: "gl_status");

            migrationBuilder.CreateIndex(
                name: "ix_inventory_events_source_type_source_id",
                table: "inventory_events",
                columns: new[] { "source_type", "source_id" });

            migrationBuilder.CreateIndex(
                name: "ix_invoice_matches_company_id_supplier_id_supplier_invoice_no",
                table: "invoice_matches",
                columns: new[] { "company_id", "supplier_id", "supplier_invoice_no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_invoice_matches_purchase_order_id",
                table: "invoice_matches",
                column: "purchase_order_id");

            migrationBuilder.CreateIndex(
                name: "ix_item_categories_company_id_code",
                table: "item_categories",
                columns: new[] { "company_id", "code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_item_categories_parent_id",
                table: "item_categories",
                column: "parent_id");

            migrationBuilder.CreateIndex(
                name: "ix_landed_costs_company_id_no",
                table: "landed_costs",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_maintenance_plans_equipment_id",
                table: "maintenance_plans",
                column: "equipment_id");

            migrationBuilder.CreateIndex(
                name: "ix_maintenance_plans_vehicle_id",
                table: "maintenance_plans",
                column: "vehicle_id");

            migrationBuilder.CreateIndex(
                name: "ix_purchase_orders_company_id_no",
                table: "purchase_orders",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_purchase_orders_company_id_status",
                table: "purchase_orders",
                columns: new[] { "company_id", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_purchase_orders_supplier_id",
                table: "purchase_orders",
                column: "supplier_id");

            migrationBuilder.CreateIndex(
                name: "ux_purchase_orders_quote",
                table: "purchase_orders",
                column: "quote_id",
                unique: true,
                filter: "quote_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_purchase_requests_company_id_no",
                table: "purchase_requests",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_purchase_requests_company_id_status",
                table: "purchase_requests",
                columns: new[] { "company_id", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_purchase_returns_company_id_no",
                table: "purchase_returns",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_purchase_returns_goods_receipt_id",
                table: "purchase_returns",
                column: "goods_receipt_id");

            migrationBuilder.CreateIndex(
                name: "ix_rfqs_company_id_no",
                table: "rfqs",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_stock_adjustments_company_id_no",
                table: "stock_adjustments",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_stock_adjustments_company_id_status",
                table: "stock_adjustments",
                columns: new[] { "company_id", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_issues_company_id_no",
                table: "stock_issues",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_stock_issues_vehicle_id",
                table: "stock_issues",
                column: "vehicle_id");

            migrationBuilder.CreateIndex(
                name: "ix_stock_issues_warehouse_id",
                table: "stock_issues",
                column: "warehouse_id");

            migrationBuilder.CreateIndex(
                name: "ix_stock_issues_work_order_id",
                table: "stock_issues",
                column: "work_order_id");

            migrationBuilder.CreateIndex(
                name: "ux_stock_issues_client",
                table: "stock_issues",
                columns: new[] { "company_id", "client_id" },
                unique: true,
                filter: "client_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_stock_transfers_company_id_no",
                table: "stock_transfers",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_stocktakes_company_id_no",
                table: "stocktakes",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_stocktakes_open",
                table: "stocktakes",
                column: "warehouse_id",
                unique: true,
                filter: "status IN ('Draft','Frozen','Submitted')");

            migrationBuilder.CreateIndex(
                name: "ix_supplier_quotes_rfq_id_supplier_id",
                table: "supplier_quotes",
                columns: new[] { "rfq_id", "supplier_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_suppliers_company_id_code",
                table: "suppliers",
                columns: new[] { "company_id", "code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_suppliers_company_id_name",
                table: "suppliers",
                columns: new[] { "company_id", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ws_customers_accounting_customer_id",
                table: "ws_customers",
                column: "accounting_customer_id");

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
            // existing catalogue items start their weighted average at their last purchase cost
            migrationBuilder.Sql("UPDATE part_catalog SET avg_cost = COALESCE(unit_cost, 0) WHERE avg_cost = 0;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "asset_readings");

            migrationBuilder.DropTable(
                name: "goods_receipts");

            migrationBuilder.DropTable(
                name: "inventory_events");

            migrationBuilder.DropTable(
                name: "invoice_matches");

            migrationBuilder.DropTable(
                name: "item_categories");

            migrationBuilder.DropTable(
                name: "landed_costs");

            migrationBuilder.DropTable(
                name: "maintenance_plans");

            migrationBuilder.DropTable(
                name: "purchase_orders");

            migrationBuilder.DropTable(
                name: "purchase_requests");

            migrationBuilder.DropTable(
                name: "purchase_returns");

            migrationBuilder.DropTable(
                name: "rfqs");

            migrationBuilder.DropTable(
                name: "stock_adjustments");

            migrationBuilder.DropTable(
                name: "stock_issues");

            migrationBuilder.DropTable(
                name: "stock_transfers");

            migrationBuilder.DropTable(
                name: "stocktakes");

            migrationBuilder.DropTable(
                name: "supplier_quotes");

            migrationBuilder.DropTable(
                name: "suppliers");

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

            migrationBuilder.DropIndex(
                name: "ix_work_orders_plan_id",
                table: "work_orders");

            migrationBuilder.DropIndex(
                name: "ux_warehouses_code",
                table: "warehouses");

            migrationBuilder.DropIndex(
                name: "ux_warehouses_tank",
                table: "warehouses");

            migrationBuilder.DropIndex(
                name: "ix_part_movements_catalog_id_at",
                table: "part_movements");

            migrationBuilder.DropIndex(
                name: "ix_part_movements_source_type_source_id",
                table: "part_movements");

            migrationBuilder.DropIndex(
                name: "ix_part_catalog_category_id",
                table: "part_catalog");

            migrationBuilder.DropIndex(
                name: "ux_part_catalog_barcode",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "complaint",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "diagnosis",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "external",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "hours",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "labour",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "out_of_service",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "plan_id",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "priority",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "stage",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "technician",
                table: "work_orders");

            migrationBuilder.DropColumn(
                name: "bins",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "branch",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "code",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "contract_id",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "frozen_by",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "frozen_no",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "keeper_user_id",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "kind",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "site_id",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "tank_id",
                table: "warehouses");

            migrationBuilder.DropColumn(
                name: "contract_id",
                table: "part_movements");

            migrationBuilder.DropColumn(
                name: "cost_center",
                table: "part_movements");

            migrationBuilder.DropColumn(
                name: "equipment_id",
                table: "part_movements");

            migrationBuilder.DropColumn(
                name: "source_id",
                table: "part_movements");

            migrationBuilder.DropColumn(
                name: "source_no",
                table: "part_movements");

            migrationBuilder.DropColumn(
                name: "source_type",
                table: "part_movements");

            migrationBuilder.DropColumn(
                name: "avg_cost",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "barcode",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "category_id",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "components",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "fuel_product",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "lead_time_days",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "preferred_supplier_ids",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "type",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "units",
                table: "part_catalog");

            migrationBuilder.DropColumn(
                name: "weight_kg",
                table: "part_catalog");
        }
    }
}
