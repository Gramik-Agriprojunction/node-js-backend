ALTER TABLE "addresses"
ADD COLUMN IF NOT EXISTS "odoo_id" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "addresses_odoo_id_key" ON "addresses"("odoo_id");
