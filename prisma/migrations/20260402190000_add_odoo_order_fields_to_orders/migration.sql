ALTER TABLE "Order"
ADD COLUMN IF NOT EXISTS "odoo_order_id" INTEGER,
ADD COLUMN IF NOT EXISTS "invoice_download_url" TEXT;
