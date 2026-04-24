-- CreateTable
CREATE TABLE "delivery_boy_ledger" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "delivery_boy_id" INTEGER NOT NULL,
    "collected_amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "deposite_amount" DOUBLE PRECISION,
    "qr_id" TEXT,
    "type" TEXT,
    "status" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_boy_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "delivery_boy_ledger_order_id_idx" ON "delivery_boy_ledger"("order_id");

-- CreateIndex
CREATE INDEX "delivery_boy_ledger_delivery_boy_id_idx" ON "delivery_boy_ledger"("delivery_boy_id");

-- AddForeignKey
ALTER TABLE "delivery_boy_ledger" ADD CONSTRAINT "delivery_boy_ledger_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_boy_ledger" ADD CONSTRAINT "delivery_boy_ledger_delivery_boy_id_fkey" FOREIGN KEY ("delivery_boy_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
