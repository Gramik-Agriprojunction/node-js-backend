CREATE TABLE IF NOT EXISTS "order_commission_logs" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "target_id" INTEGER NOT NULL,
    "role_id" INTEGER NOT NULL,
    "achieved_before" DOUBLE PRECISION NOT NULL,
    "achieved_after" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_commission_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "order_commission_logs_order_id_idx" ON "order_commission_logs"("order_id");
CREATE INDEX IF NOT EXISTS "order_commission_logs_target_id_idx" ON "order_commission_logs"("target_id");
CREATE INDEX IF NOT EXISTS "order_commission_logs_role_id_idx" ON "order_commission_logs"("role_id");
