-- Dark store default commission % (singleton id = 1)
CREATE TABLE "dark_store_order_commission_config" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "grower_commission_percent" DOUBLE PRECISION NOT NULL,
    "direct_order_commission_percent" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dark_store_order_commission_config_pkey" PRIMARY KEY ("id")
);
