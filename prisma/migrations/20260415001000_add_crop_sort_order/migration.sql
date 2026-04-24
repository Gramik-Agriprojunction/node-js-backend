ALTER TABLE "Crop"
ADD COLUMN IF NOT EXISTS "sort_order" INTEGER NOT NULL DEFAULT 0;

UPDATE "Crop"
SET "sort_order" = "id"
WHERE "sort_order" = 0;
