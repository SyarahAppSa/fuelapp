using System;
using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddHr : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "hr_accounting_events",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    key = table.Column<string>(type: "text", nullable: false),
                    source_type = table.Column<string>(type: "text", nullable: false),
                    source_id = table.Column<Guid>(type: "uuid", nullable: false),
                    source_no = table.Column<string>(type: "text", nullable: false),
                    @event = table.Column<string>(name: "event", type: "text", nullable: false),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    memo = table.Column<string>(type: "text", nullable: false),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    total = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    external_ref = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_accounting_events", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_attendance",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    day = table.Column<DateOnly>(type: "date", nullable: false),
                    in_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    out_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    status = table.Column<string>(type: "text", nullable: false),
                    worked_minutes = table.Column<int>(type: "integer", nullable: false),
                    late_minutes = table.Column<int>(type: "integer", nullable: false),
                    overtime_minutes = table.Column<int>(type: "integer", nullable: false),
                    overtime_approved = table.Column<bool>(type: "boolean", nullable: false),
                    source = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_attendance", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_departments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "text", nullable: true),
                    name = table.Column<string>(type: "text", nullable: false),
                    parent_id = table.Column<Guid>(type: "uuid", nullable: true),
                    manager_employee_id = table.Column<Guid>(type: "uuid", nullable: true),
                    cost_center = table.Column<string>(type: "text", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_departments", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_documents",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    title = table.Column<string>(type: "text", nullable: true),
                    number = table.Column<string>(type: "text", nullable: true),
                    issue_date = table.Column<DateOnly>(type: "date", nullable: true),
                    expiry = table.Column<DateOnly>(type: "date", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_documents", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_employees",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    emp_no = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    name_en = table.Column<string>(type: "text", nullable: true),
                    is_saudi = table.Column<bool>(type: "boolean", nullable: false),
                    nationality = table.Column<string>(type: "text", nullable: false),
                    gender = table.Column<string>(type: "text", nullable: true),
                    birth_date = table.Column<DateOnly>(type: "date", nullable: true),
                    marital_status = table.Column<string>(type: "text", nullable: true),
                    id_number = table.Column<string>(type: "text", nullable: true),
                    id_expiry = table.Column<DateOnly>(type: "date", nullable: true),
                    passport_no = table.Column<string>(type: "text", nullable: true),
                    passport_expiry = table.Column<DateOnly>(type: "date", nullable: true),
                    phone = table.Column<string>(type: "text", nullable: true),
                    email = table.Column<string>(type: "text", nullable: true),
                    address = table.Column<string>(type: "text", nullable: true),
                    department_id = table.Column<Guid>(type: "uuid", nullable: true),
                    position_id = table.Column<Guid>(type: "uuid", nullable: true),
                    job_title = table.Column<string>(type: "text", nullable: true),
                    branch = table.Column<string>(type: "text", nullable: true),
                    sponsor = table.Column<string>(type: "text", nullable: true),
                    hire_date = table.Column<DateOnly>(type: "date", nullable: false),
                    contract_type = table.Column<string>(type: "text", nullable: false),
                    contract_end = table.Column<DateOnly>(type: "date", nullable: true),
                    probation_days = table.Column<int>(type: "integer", nullable: false),
                    bank_name = table.Column<string>(type: "text", nullable: true),
                    iban = table.Column<string>(type: "text", nullable: true),
                    gosi_no = table.Column<string>(type: "text", nullable: true),
                    qualification = table.Column<string>(type: "text", nullable: true),
                    experience_years = table.Column<decimal>(type: "numeric(5,1)", nullable: true),
                    experience = table.Column<string>(type: "text", nullable: true),
                    manager_id = table.Column<Guid>(type: "uuid", nullable: true),
                    shift_id = table.Column<Guid>(type: "uuid", nullable: true),
                    project_id = table.Column<Guid>(type: "uuid", nullable: true),
                    driver_id = table.Column<Guid>(type: "uuid", nullable: true),
                    user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    custody_employee_id = table.Column<Guid>(type: "uuid", nullable: true),
                    status = table.Column<string>(type: "text", nullable: false),
                    last_day = table.Column<DateOnly>(type: "date", nullable: true),
                    leave_opening = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    leave_opening_date = table.Column<DateOnly>(type: "date", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_employees", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_eos",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    reason = table.Column<string>(type: "text", nullable: false),
                    hire_date = table.Column<DateOnly>(type: "date", nullable: false),
                    last_day = table.Column<DateOnly>(type: "date", nullable: false),
                    service_days = table.Column<int>(type: "integer", nullable: false),
                    service_years = table.Column<decimal>(type: "numeric(8,4)", nullable: false),
                    monthly_wage = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    gratuity_full = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    factor = table.Column<decimal>(type: "numeric(6,4)", nullable: false),
                    gratuity = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    leave_days = table.Column<decimal>(type: "numeric(7,2)", nullable: false),
                    leave_amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    loan_balance = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    other_additions = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    other_deductions = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    net = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    approved_by = table.Column<Guid>(type: "uuid", nullable: true),
                    approved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    paid_by = table.Column<Guid>(type: "uuid", nullable: true),
                    paid_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    payment_ref = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_eos", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_evaluations",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    period = table.Column<string>(type: "text", nullable: false),
                    date = table.Column<DateOnly>(type: "date", nullable: false),
                    scores = table.Column<string>(type: "jsonb", nullable: false),
                    overall = table.Column<decimal>(type: "numeric(4,2)", nullable: false),
                    comment = table.Column<string>(type: "text", nullable: true),
                    reviewer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_evaluations", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_leave_adjustments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    type_code = table.Column<string>(type: "text", nullable: false),
                    days = table.Column<decimal>(type: "numeric(6,2)", nullable: false),
                    reason = table.Column<string>(type: "text", nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_leave_adjustments", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_leave_requests",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    type_id = table.Column<Guid>(type: "uuid", nullable: false),
                    type_code = table.Column<string>(type: "text", nullable: false),
                    from = table.Column<DateOnly>(type: "date", nullable: false),
                    to = table.Column<DateOnly>(type: "date", nullable: false),
                    days = table.Column<decimal>(type: "numeric(6,1)", nullable: false),
                    reason = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "text", nullable: false),
                    source = table.Column<string>(type: "text", nullable: false),
                    requested_by = table.Column<Guid>(type: "uuid", nullable: false),
                    requested_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "text", nullable: true),
                    driver_leave_id = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_leave_requests", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_leave_types",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    paid = table.Column<bool>(type: "boolean", nullable: false),
                    days = table.Column<int>(type: "integer", nullable: true),
                    per_occurrence = table.Column<bool>(type: "boolean", nullable: false),
                    once_per_service = table.Column<bool>(type: "boolean", nullable: false),
                    needs_document = table.Column<bool>(type: "boolean", nullable: false),
                    gender = table.Column<string>(type: "text", nullable: true),
                    sort_order = table.Column<int>(type: "integer", nullable: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_leave_types", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_loan_instalments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    loan_id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<int>(type: "integer", nullable: false),
                    year = table.Column<int>(type: "integer", nullable: false),
                    month = table.Column<int>(type: "integer", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    deducted = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    run_id = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_loan_instalments", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_loans",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    instalments = table.Column<int>(type: "integer", nullable: false),
                    start_year = table.Column<int>(type: "integer", nullable: false),
                    start_month = table.Column<int>(type: "integer", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    reason = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_loans", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_payroll_adjustments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    year = table.Column<int>(type: "integer", nullable: false),
                    month = table.Column<int>(type: "integer", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    reason = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "text", nullable: true),
                    run_id = table.Column<Guid>(type: "uuid", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_payroll_adjustments", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_payroll_allowances",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    allowance_id = table.Column<Guid>(type: "uuid", nullable: false),
                    run_id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    active = table.Column<bool>(type: "boolean", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_payroll_allowances", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_payroll_lines",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    run_id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    excluded = table.Column<bool>(type: "boolean", nullable: false),
                    emp_no = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    is_saudi = table.Column<bool>(type: "boolean", nullable: false),
                    id_number = table.Column<string>(type: "text", nullable: true),
                    department = table.Column<string>(type: "text", nullable: true),
                    branch = table.Column<string>(type: "text", nullable: true),
                    project = table.Column<string>(type: "text", nullable: true),
                    vehicle = table.Column<string>(type: "text", nullable: true),
                    job_title = table.Column<string>(type: "text", nullable: true),
                    iban = table.Column<string>(type: "text", nullable: true),
                    bank_name = table.Column<string>(type: "text", nullable: true),
                    pay_method = table.Column<string>(type: "text", nullable: false),
                    paid_days = table.Column<int>(type: "integer", nullable: false),
                    absent_days = table.Column<decimal>(type: "numeric(6,2)", nullable: false),
                    unpaid_leave_days = table.Column<decimal>(type: "numeric(6,2)", nullable: false),
                    sick_days = table.Column<decimal>(type: "numeric(6,2)", nullable: false),
                    late_minutes = table.Column<int>(type: "integer", nullable: false),
                    overtime_minutes = table.Column<int>(type: "integer", nullable: false),
                    basic = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    housing = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    transport = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    other_allowances = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    overtime = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    trip_allowances = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    bonuses = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    gross = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    attendance_deductions = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    gosi_employee = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    fixed_deductions = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    penalties = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    loan_deductions = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    total_deductions = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    net = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    gosi_base = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    gosi_employer = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    items = table.Column<string>(type: "jsonb", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_payroll_lines", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_payroll_runs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    no = table.Column<string>(type: "text", nullable: false),
                    year = table.Column<int>(type: "integer", nullable: false),
                    month = table.Column<int>(type: "integer", nullable: false),
                    from = table.Column<DateOnly>(type: "date", nullable: false),
                    to = table.Column<DateOnly>(type: "date", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    employees = table.Column<int>(type: "integer", nullable: false),
                    gross = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    deductions = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    net = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    employer_cost = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    prepared_by = table.Column<Guid>(type: "uuid", nullable: false),
                    prepared_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    calculated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    reviewed_by = table.Column<Guid>(type: "uuid", nullable: true),
                    reviewed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    approved_by = table.Column<Guid>(type: "uuid", nullable: true),
                    approved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    locked_by = table.Column<Guid>(type: "uuid", nullable: true),
                    locked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    paid_by = table.Column<Guid>(type: "uuid", nullable: true),
                    paid_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    paid_date = table.Column<DateOnly>(type: "date", nullable: true),
                    payment_ref = table.Column<string>(type: "text", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_payroll_runs", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_positions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    title = table.Column<string>(type: "text", nullable: false),
                    department_id = table.Column<Guid>(type: "uuid", nullable: true),
                    parent_id = table.Column<Guid>(type: "uuid", nullable: true),
                    grade = table.Column<string>(type: "text", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_positions", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_salary_structures",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    effective_from = table.Column<DateOnly>(type: "date", nullable: false),
                    basic = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    housing = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    transport = table.Column<decimal>(type: "numeric(14,2)", nullable: false),
                    allowances = table.Column<string>(type: "jsonb", nullable: false),
                    deductions = table.Column<string>(type: "jsonb", nullable: false),
                    pay_method = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_salary_structures", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_shifts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    start = table.Column<TimeOnly>(type: "time without time zone", nullable: false),
                    end = table.Column<TimeOnly>(type: "time without time zone", nullable: false),
                    break_minutes = table.Column<int>(type: "integer", nullable: false),
                    grace_minutes = table.Column<int>(type: "integer", nullable: false),
                    work_days = table.Column<List<int>>(type: "integer[]", nullable: false),
                    is_default = table.Column<bool>(type: "boolean", nullable: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_shifts", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "hr_training",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    employee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    title = table.Column<string>(type: "text", nullable: false),
                    provider = table.Column<string>(type: "text", nullable: true),
                    from = table.Column<DateOnly>(type: "date", nullable: false),
                    to = table.Column<DateOnly>(type: "date", nullable: true),
                    hours = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    cost = table.Column<decimal>(type: "numeric(14,2)", nullable: true),
                    result = table.Column<string>(type: "text", nullable: true),
                    certificate_no = table.Column<string>(type: "text", nullable: true),
                    expiry = table.Column<DateOnly>(type: "date", nullable: true),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    company_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_hr_training", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_hr_accounting_events_company_id_key",
                table: "hr_accounting_events",
                columns: new[] { "company_id", "key" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_accounting_events_source_type_source_id",
                table: "hr_accounting_events",
                columns: new[] { "source_type", "source_id" });

            migrationBuilder.CreateIndex(
                name: "ix_hr_attendance_company_id_employee_id_day",
                table: "hr_attendance",
                columns: new[] { "company_id", "employee_id", "day" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_attendance_day",
                table: "hr_attendance",
                column: "day");

            migrationBuilder.CreateIndex(
                name: "ix_hr_departments_company_id_name",
                table: "hr_departments",
                columns: new[] { "company_id", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_documents_employee_id",
                table: "hr_documents",
                column: "employee_id");

            migrationBuilder.CreateIndex(
                name: "ix_hr_documents_expiry",
                table: "hr_documents",
                column: "expiry");

            migrationBuilder.CreateIndex(
                name: "ix_hr_employees_company_id_driver_id",
                table: "hr_employees",
                columns: new[] { "company_id", "driver_id" },
                unique: true,
                filter: "driver_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_hr_employees_company_id_emp_no",
                table: "hr_employees",
                columns: new[] { "company_id", "emp_no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_employees_company_id_user_id",
                table: "hr_employees",
                columns: new[] { "company_id", "user_id" },
                unique: true,
                filter: "user_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_hr_employees_department_id",
                table: "hr_employees",
                column: "department_id");

            migrationBuilder.CreateIndex(
                name: "ix_hr_eos_company_id_no",
                table: "hr_eos",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_eos_employee_id",
                table: "hr_eos",
                column: "employee_id");

            migrationBuilder.CreateIndex(
                name: "ix_hr_evaluations_employee_id",
                table: "hr_evaluations",
                column: "employee_id");

            migrationBuilder.CreateIndex(
                name: "ix_hr_leave_adjustments_employee_id",
                table: "hr_leave_adjustments",
                column: "employee_id");

            migrationBuilder.CreateIndex(
                name: "ix_hr_leave_requests_company_id_driver_leave_id",
                table: "hr_leave_requests",
                columns: new[] { "company_id", "driver_leave_id" },
                unique: true,
                filter: "driver_leave_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_hr_leave_requests_company_id_no",
                table: "hr_leave_requests",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_leave_requests_employee_id_from",
                table: "hr_leave_requests",
                columns: new[] { "employee_id", "from" });

            migrationBuilder.CreateIndex(
                name: "ix_hr_leave_types_company_id_code",
                table: "hr_leave_types",
                columns: new[] { "company_id", "code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_loan_instalments_employee_id_year_month",
                table: "hr_loan_instalments",
                columns: new[] { "employee_id", "year", "month" });

            migrationBuilder.CreateIndex(
                name: "ix_hr_loan_instalments_loan_id_seq",
                table: "hr_loan_instalments",
                columns: new[] { "loan_id", "seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_loans_company_id_no",
                table: "hr_loans",
                columns: new[] { "company_id", "no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_loans_employee_id",
                table: "hr_loans",
                column: "employee_id");

            migrationBuilder.CreateIndex(
                name: "ix_hr_payroll_adjustments_employee_id_year_month",
                table: "hr_payroll_adjustments",
                columns: new[] { "employee_id", "year", "month" });

            migrationBuilder.CreateIndex(
                name: "ix_hr_payroll_allowances_company_id_allowance_id",
                table: "hr_payroll_allowances",
                columns: new[] { "company_id", "allowance_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_payroll_allowances_run_id",
                table: "hr_payroll_allowances",
                column: "run_id");

            migrationBuilder.CreateIndex(
                name: "ix_hr_payroll_lines_employee_id",
                table: "hr_payroll_lines",
                column: "employee_id");

            migrationBuilder.CreateIndex(
                name: "ix_hr_payroll_lines_run_id_employee_id",
                table: "hr_payroll_lines",
                columns: new[] { "run_id", "employee_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_payroll_runs_company_id_year_month",
                table: "hr_payroll_runs",
                columns: new[] { "company_id", "year", "month" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_positions_department_id",
                table: "hr_positions",
                column: "department_id");

            migrationBuilder.CreateIndex(
                name: "ix_hr_salary_structures_employee_id_effective_from",
                table: "hr_salary_structures",
                columns: new[] { "employee_id", "effective_from" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_hr_training_employee_id",
                table: "hr_training",
                column: "employee_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "hr_accounting_events");

            migrationBuilder.DropTable(
                name: "hr_attendance");

            migrationBuilder.DropTable(
                name: "hr_departments");

            migrationBuilder.DropTable(
                name: "hr_documents");

            migrationBuilder.DropTable(
                name: "hr_employees");

            migrationBuilder.DropTable(
                name: "hr_eos");

            migrationBuilder.DropTable(
                name: "hr_evaluations");

            migrationBuilder.DropTable(
                name: "hr_leave_adjustments");

            migrationBuilder.DropTable(
                name: "hr_leave_requests");

            migrationBuilder.DropTable(
                name: "hr_leave_types");

            migrationBuilder.DropTable(
                name: "hr_loan_instalments");

            migrationBuilder.DropTable(
                name: "hr_loans");

            migrationBuilder.DropTable(
                name: "hr_payroll_adjustments");

            migrationBuilder.DropTable(
                name: "hr_payroll_allowances");

            migrationBuilder.DropTable(
                name: "hr_payroll_lines");

            migrationBuilder.DropTable(
                name: "hr_payroll_runs");

            migrationBuilder.DropTable(
                name: "hr_positions");

            migrationBuilder.DropTable(
                name: "hr_salary_structures");

            migrationBuilder.DropTable(
                name: "hr_shifts");

            migrationBuilder.DropTable(
                name: "hr_training");
        }
    }
}
