-- AlterTable
ALTER TABLE "business_locations" ADD COLUMN IF NOT EXISTS "location_type" TEXT NOT NULL DEFAULT 'GRAMIK';
