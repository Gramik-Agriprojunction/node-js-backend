-- Enum for direct counter-sale vs LMD grower delivery commission rows
CREATE TYPE "DarkStoreCommissionType" AS ENUM ('DIRECT_SALE', 'GROWER');

ALTER TABLE "dark_store_commision" ADD COLUMN "commission_type" "DarkStoreCommissionType" NOT NULL DEFAULT 'DIRECT_SALE';

CREATE INDEX "dark_store_commision_commission_type_idx" ON "dark_store_commision"("commission_type");
