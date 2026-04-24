-- CreateTable
CREATE TABLE "delivery_boy_settlements" (
    "id" SERIAL NOT NULL,
    "settlement_id" INTEGER,
    "bank_list_id" INTEGER,
    "delivery_boy_id" INTEGER NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reciept" TEXT,
    "verify_date" TIMESTAMP(6),
    "verify_by" INTEGER,
    "type" TEXT,
    "status" TEXT,
    "comment" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_boy_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "delivery_boy_settlements_delivery_boy_id_idx" ON "delivery_boy_settlements"("delivery_boy_id");

-- CreateIndex
CREATE INDEX "delivery_boy_settlements_bank_list_id_idx" ON "delivery_boy_settlements"("bank_list_id");

-- CreateIndex
CREATE INDEX "delivery_boy_settlements_verify_by_idx" ON "delivery_boy_settlements"("verify_by");

-- AddForeignKey
ALTER TABLE "delivery_boy_settlements" ADD CONSTRAINT "delivery_boy_settlements_delivery_boy_id_fkey" FOREIGN KEY ("delivery_boy_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_boy_settlements" ADD CONSTRAINT "delivery_boy_settlements_verify_by_fkey" FOREIGN KEY ("verify_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
