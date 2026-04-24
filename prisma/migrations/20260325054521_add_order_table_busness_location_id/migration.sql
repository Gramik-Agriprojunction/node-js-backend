-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "business_location_id" INTEGER;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_business_location_id_fkey" FOREIGN KEY ("business_location_id") REFERENCES "business_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
