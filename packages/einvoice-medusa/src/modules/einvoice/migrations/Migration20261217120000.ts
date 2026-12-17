import { Migration } from "@medusajs/framework/mikro-orm/migrations";

/** T-100/T-101: Peppol delivery status columns on `einvoice_document`. */
export class Migration20261217120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "einvoice_document" add column if not exists "delivery_status" text null;`,
    );
    this.addSql(
      `alter table if exists "einvoice_document" add column if not exists "delivery_transmission_id" text null;`,
    );
    this.addSql(
      `alter table if exists "einvoice_document" add column if not exists "delivery_provider" text null;`,
    );
    this.addSql(
      `alter table if exists "einvoice_document" add column if not exists "delivery_error" jsonb null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "einvoice_document" drop column if exists "delivery_status";`,
    );
    this.addSql(
      `alter table if exists "einvoice_document" drop column if exists "delivery_transmission_id";`,
    );
    this.addSql(
      `alter table if exists "einvoice_document" drop column if exists "delivery_provider";`,
    );
    this.addSql(
      `alter table if exists "einvoice_document" drop column if exists "delivery_error";`,
    );
  }
}
