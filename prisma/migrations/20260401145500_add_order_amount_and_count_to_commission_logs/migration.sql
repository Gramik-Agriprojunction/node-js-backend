ALTER TABLE "order_commission_logs"
ADD COLUMN IF NOT EXISTS "order_count" INTEGER;

ALTER TABLE "order_commission_logs"
ADD COLUMN IF NOT EXISTS "order_amount" DOUBLE PRECISION;
