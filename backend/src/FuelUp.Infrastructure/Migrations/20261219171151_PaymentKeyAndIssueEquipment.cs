using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class PaymentKeyAndIssueEquipment : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "equipment",
                table: "tank_movements",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "equipment_meter",
                table: "tank_movements",
                type: "numeric(14,2)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "received_by",
                table: "tank_movements",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "client_id",
                table: "payments",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_payments_company_id_client_id",
                table: "payments",
                columns: new[] { "company_id", "client_id" },
                unique: true,
                filter: "client_id IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_payments_company_id_client_id",
                table: "payments");

            migrationBuilder.DropColumn(
                name: "equipment",
                table: "tank_movements");

            migrationBuilder.DropColumn(
                name: "equipment_meter",
                table: "tank_movements");

            migrationBuilder.DropColumn(
                name: "received_by",
                table: "tank_movements");

            migrationBuilder.DropColumn(
                name: "client_id",
                table: "payments");
        }
    }
}
