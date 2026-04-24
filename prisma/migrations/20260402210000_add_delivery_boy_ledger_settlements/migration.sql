-- CreateTable
CREATE TABLE "delivery_boy_ledger_settlements" (
    "id" SERIAL NOT NULL,
    "ledger_id" INTEGER NOT NULL,
    "settlement_id" INTEGER NOT NULL,
    "order_id" INTEGER NOT NULL,

    CONSTRAINT "delivery_boy_ledger_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "delivery_boy_ledger_settlements_ledger_id_idx" ON "delivery_boy_ledger_settlements"("ledger_id");

-- CreateIndex
CREATE INDEX "delivery_boy_ledger_settlements_settlement_id_idx" ON "delivery_boy_ledger_settlements"("settlement_id");

-- CreateIndex
CREATE INDEX "delivery_boy_ledger_settlements_order_id_idx" ON "delivery_boy_ledger_settlements"("order_id");

-- AddForeignKey
ALTER TABLE "delivery_boy_ledger_settlements" ADD CONSTRAINT "delivery_boy_ledger_settlements_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "delivery_boy_ledger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (settlement_id -> delivery_boy_settlements.id)
ALTER TABLE "delivery_boy_ledger_settlements" ADD CONSTRAINT "delivery_boy_ledger_settlements_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "delivery_boy_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_boy_ledger_settlements" ADD CONSTRAINT "delivery_boy_ledger_settlements_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
