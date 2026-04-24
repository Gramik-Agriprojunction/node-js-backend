ALTER TABLE "Crop"
ADD COLUMN IF NOT EXISTS "sort_order" INTEGER NOT NULL DEFAULT 0;

UPDATE "Crop"
SET "sort_order" = "id"
WHERE "sort_order" = 0;

CREATE INDEX IF NOT EXISTS "Crop_sort_order_id_idx" ON "Crop"("sort_order", "id");
