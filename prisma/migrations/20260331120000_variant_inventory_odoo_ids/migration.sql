-- Odoo sync keys on VariantInventory (nullable; unique when both set)
ALTER TABLE "VariantInventory" ADD COLUMN IF NOT EXISTS "odoo_variant_id" TEXT;
ALTER TABLE "VariantInventory" ADD COLUMN IF NOT EXISTS "odoo_business_location_id" TEXT;

CREATE INDEX IF NOT EXISTS "VariantInventory_odoo_variant_id_odoo_business_location_id_idx"
  ON "VariantInventory"("odoo_variant_id", "odoo_business_location_id");

CREATE UNIQUE INDEX IF NOT EXISTS "VariantInventory_odoo_variant_id_odoo_business_location_id_key"
  ON "VariantInventory"("odoo_variant_id", "odoo_business_location_id");
