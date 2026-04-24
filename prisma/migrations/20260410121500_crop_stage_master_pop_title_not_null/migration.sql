-- Backfill then require pop_title (nullable column from 20260410120000)
UPDATE "crop_stage_master" SET "pop_title" = '' WHERE "pop_title" IS NULL;

ALTER TABLE "crop_stage_master" ALTER COLUMN "pop_title" SET DEFAULT '';
ALTER TABLE "crop_stage_master" ALTER COLUMN "pop_title" SET NOT NULL;
