-- CreateTable
CREATE TABLE "cash_settlements" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "lmd_user_id" INTEGER NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "transfer_amount" DOUBLE PRECISION,
    "upi_screenshot" TEXT,
    "receipt" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_settlements_order_id_idx" ON "cash_settlements"("order_id");

-- CreateIndex
CREATE INDEX "cash_settlements_lmd_user_id_status_idx" ON "cash_settlements"("lmd_user_id", "status");

-- AddForeignKey
ALTER TABLE "cash_settlements" ADD CONSTRAINT "cash_settlements_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_settlements" ADD CONSTRAINT "cash_settlements_lmd_user_id_fkey" FOREIGN KEY ("lmd_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
