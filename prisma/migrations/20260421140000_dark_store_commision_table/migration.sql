-- Table name matches requested spelling: dark_store_commision
CREATE TABLE "dark_store_commision" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "order_id" INTEGER NOT NULL,
    "commission_percentage" DOUBLE PRECISION NOT NULL,
    "commission_amount" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dark_store_commision_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "dark_store_commision_user_id_idx" ON "dark_store_commision"("user_id");
CREATE INDEX "dark_store_commision_order_id_idx" ON "dark_store_commision"("order_id");

ALTER TABLE "dark_store_commision" ADD CONSTRAINT "dark_store_commision_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dark_store_commision" ADD CONSTRAINT "dark_store_commision_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
