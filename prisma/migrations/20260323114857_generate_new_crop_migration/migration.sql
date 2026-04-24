-- AlterTable
ALTER TABLE "UserCrop" ADD COLUMN     "variety_id" INTEGER;

-- AddForeignKey
ALTER TABLE "UserCrop" ADD CONSTRAINT "UserCrop_variety_id_fkey" FOREIGN KEY ("variety_id") REFERENCES "CropVariety"("id") ON DELETE SET NULL ON UPDATE CASCADE;
