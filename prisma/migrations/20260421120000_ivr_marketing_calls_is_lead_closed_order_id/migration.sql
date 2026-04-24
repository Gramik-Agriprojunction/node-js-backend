-- AlterTable
ALTER TABLE "ivr_marketing_calls" ADD COLUMN "is_lead_closed" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ivr_marketing_calls" ADD COLUMN "order_id" INTEGER;

-- CreateIndex
CREATE INDEX "ivr_marketing_calls_order_id_idx" ON "ivr_marketing_calls"("order_id");

-- AddForeignKey
ALTER TABLE "ivr_marketing_calls" ADD CONSTRAINT "ivr_marketing_calls_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
