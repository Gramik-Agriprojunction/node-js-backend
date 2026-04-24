-- AlterTable
ALTER TABLE "VariantInventory" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "targets" ALTER COLUMN "target_type" DROP NOT NULL;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "created_by_user" INTEGER;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_created_by_user_fkey" FOREIGN KEY ("created_by_user") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
