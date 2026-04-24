-- CreateTable
CREATE TABLE "cattle_feed_sales" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "pickup_location" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "payment_mode" TEXT NOT NULL,
    "payment_status" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "created_by_admin_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cattle_feed_sales_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cattle_feed_sales_user_id_idx" ON "cattle_feed_sales"("user_id");

-- CreateIndex
CREATE INDEX "cattle_feed_sales_created_at_idx" ON "cattle_feed_sales"("created_at");

-- AddForeignKey
ALTER TABLE "cattle_feed_sales" ADD CONSTRAINT "cattle_feed_sales_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cattle_feed_sales" ADD CONSTRAINT "cattle_feed_sales_created_by_admin_id_fkey" FOREIGN KEY ("created_by_admin_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
