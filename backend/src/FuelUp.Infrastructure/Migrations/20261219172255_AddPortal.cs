using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FuelUp.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddPortal : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "carrier_id",
                table: "users",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "site_ids",
                table: "users",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<bool>(
                name: "carrier_accepted",
                table: "customer_orders",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "carrier_responded_at",
                table: "customer_orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "carrier_response_note",
                table: "customer_orders",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "carrier_id",
                table: "users");

            migrationBuilder.DropColumn(
                name: "site_ids",
                table: "users");

            migrationBuilder.DropColumn(
                name: "carrier_accepted",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "carrier_responded_at",
                table: "customer_orders");

            migrationBuilder.DropColumn(
                name: "carrier_response_note",
                table: "customer_orders");
        }
    }
}
