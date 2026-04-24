-- AlterTable
ALTER TABLE "campaigns" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "exotel_campaigns_running" ALTER COLUMN "updated_at" DROP DEFAULT;
