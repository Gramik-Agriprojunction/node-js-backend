ALTER TABLE "VariantInventory" ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3);

UPDATE "VariantInventory" SET "updated_at" = "created_at" WHERE "updated_at" IS NULL;

ALTER TABLE "VariantInventory" ALTER COLUMN "updated_at" SET NOT NULL;
ALTER TABLE "VariantInventory" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
