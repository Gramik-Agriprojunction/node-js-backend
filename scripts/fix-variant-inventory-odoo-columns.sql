-- Run when Prisma client expects Odoo columns but DB is behind (e.g. migrate queue blocked).
-- Safe to run multiple times.
-- psql "$DATABASE_URL" -f scripts/fix-variant-inventory-odoo-columns.sql

ALTER TABLE "VariantInventory" ADD COLUMN IF NOT EXISTS "odoo_variant_id" TEXT;
ALTER TABLE "VariantInventory" ADD COLUMN IF NOT EXISTS "odoo_business_location_id" TEXT;

CREATE INDEX IF NOT EXISTS "VariantInventory_odoo_variant_id_odoo_business_location_id_idx"
  ON "VariantInventory"("odoo_variant_id", "odoo_business_location_id");

CREATE UNIQUE INDEX IF NOT EXISTS "VariantInventory_odoo_variant_id_odoo_business_location_id_key"
  ON "VariantInventory"("odoo_variant_id", "odoo_business_location_id");

ALTER TABLE "VariantInventory" ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3);

UPDATE "VariantInventory" SET "updated_at" = "created_at" WHERE "updated_at" IS NULL;

ALTER TABLE "VariantInventory" ALTER COLUMN "updated_at" SET NOT NULL;
ALTER TABLE "VariantInventory" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
