-- CreateTable
CREATE TABLE "cattle_feed_sale_items" (
    "id" SERIAL NOT NULL,
    "cattle_feed_sale_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "variant_id" INTEGER NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "quantity" INTEGER NOT NULL,
    "total_price" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cattle_feed_sale_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cattle_feed_sale_items_cattle_feed_sale_id_idx" ON "cattle_feed_sale_items"("cattle_feed_sale_id");

-- AddForeignKey
ALTER TABLE "cattle_feed_sale_items" ADD CONSTRAINT "cattle_feed_sale_items_cattle_feed_sale_id_fkey" FOREIGN KEY ("cattle_feed_sale_id") REFERENCES "cattle_feed_sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cattle_feed_sale_items" ADD CONSTRAINT "cattle_feed_sale_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cattle_feed_sale_items" ADD CONSTRAINT "cattle_feed_sale_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "ProductVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
