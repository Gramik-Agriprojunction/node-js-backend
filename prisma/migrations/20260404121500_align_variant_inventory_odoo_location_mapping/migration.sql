ALTER TABLE "VariantInventory"
ADD COLUMN IF NOT EXISTS "company_id" INTEGER;

ALTER TABLE "VariantInventory"
DROP COLUMN IF EXISTS "odoo_location_id";
