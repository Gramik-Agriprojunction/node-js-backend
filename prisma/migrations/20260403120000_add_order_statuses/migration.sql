-- CreateTable
CREATE TABLE "order_statuses" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "date" TIMESTAMP(6),
    "reason" TEXT,
    "status" TEXT NOT NULL,
    "slot" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_statuses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_statuses_order_id_idx" ON "order_statuses"("order_id");

-- AddForeignKey
ALTER TABLE "order_statuses" ADD CONSTRAINT "order_statuses_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
