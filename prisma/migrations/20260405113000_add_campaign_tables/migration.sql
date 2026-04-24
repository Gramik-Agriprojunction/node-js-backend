CREATE TABLE IF NOT EXISTS "campaigns" (
  "id" SERIAL PRIMARY KEY,
  "campaignId" INTEGER NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "exotel_campaigns_running" (
  "id" SERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "state" TEXT,
  "district" TEXT,
  "pincode" TEXT,
  "campaign_id" INTEGER NOT NULL,
  "lead_id" INTEGER NOT NULL,
  "total_numbers" INTEGER NOT NULL DEFAULT 0,
  "total_uploaded" INTEGER NOT NULL DEFAULT 0,
  "type" TEXT DEFAULT 'Location',
  "start" TIMESTAMP(3),
  "end" TIMESTAMP(3),
  "order_type" TEXT,
  "cart_type" TEXT,
  "call_status" INTEGER DEFAULT 0,
  "contact_range" TEXT,
  "order_range" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "exotel_campaigns_running_campaign_id_idx"
  ON "exotel_campaigns_running"("campaign_id");

ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "state" TEXT;
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "district" TEXT;
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "pincode" TEXT;
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "total_numbers" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "total_uploaded" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "type" TEXT DEFAULT 'Location';
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "start" TIMESTAMP(3);
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "end" TIMESTAMP(3);
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "order_type" TEXT;
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "cart_type" TEXT;
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "call_status" INTEGER DEFAULT 0;
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "contact_range" TEXT;
ALTER TABLE "exotel_campaigns_running" ADD COLUMN IF NOT EXISTS "order_range" TEXT;
