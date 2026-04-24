-- AlterEnum (skip if label already exists — avoids P3018 on re-run / dirty DB)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'SourceType'
      AND e.enumlabel = 'TELECALLER'
  ) THEN
    ALTER TYPE "SourceType" ADD VALUE 'TELECALLER';
  END IF;
END $$;

-- CreateTable
CREATE TABLE "user_crop_varieties" (
    "id" SERIAL NOT NULL,
    "user_crop_id" INTEGER NOT NULL,
    "variety_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_crop_varieties_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_crop_varieties_user_crop_id_idx" ON "user_crop_varieties"("user_crop_id");

-- CreateIndex
CREATE INDEX "user_crop_varieties_variety_id_idx" ON "user_crop_varieties"("variety_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_crop_varieties_user_crop_id_variety_id_key" ON "user_crop_varieties"("user_crop_id", "variety_id");

-- AddForeignKey
ALTER TABLE "user_crop_varieties" ADD CONSTRAINT "user_crop_varieties_user_crop_id_fkey" FOREIGN KEY ("user_crop_id") REFERENCES "UserCrop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_crop_varieties" ADD CONSTRAINT "user_crop_varieties_variety_id_fkey" FOREIGN KEY ("variety_id") REFERENCES "CropVariety"("id") ON DELETE CASCADE ON UPDATE CASCADE;
