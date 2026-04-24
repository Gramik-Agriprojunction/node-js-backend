ALTER TABLE "Order"
ADD COLUMN IF NOT EXISTS "manual_payment_txn_id" TEXT,
ADD COLUMN IF NOT EXISTS "manual_payment_screenshot_url" TEXT;
