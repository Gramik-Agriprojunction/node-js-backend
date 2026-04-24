ALTER TABLE "order_commission_logs"
ADD COLUMN IF NOT EXISTS "earned_amount" DOUBLE PRECISION;
