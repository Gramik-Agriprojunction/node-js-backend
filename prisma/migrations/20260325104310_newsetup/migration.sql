-- DropForeignKey
ALTER TABLE "Order" DROP CONSTRAINT IF EXISTS "Order_delivery_partner_fkey";

-- AlterTable
ALTER TABLE "carts" ADD COLUMN IF NOT EXISTS "created_by" INTEGER;

-- AddForeignKey
ALTER TABLE "carts" DROP CONSTRAINT IF EXISTS "carts_created_by_fkey";
ALTER TABLE "carts" ADD CONSTRAINT "carts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
