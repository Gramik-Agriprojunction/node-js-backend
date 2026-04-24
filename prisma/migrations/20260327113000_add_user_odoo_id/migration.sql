ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "odoo_id" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "users_odoo_id_key" ON "users"("odoo_id");
