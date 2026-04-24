-- Unified engagement (per-user JSON + comments) on product reviews
ALTER TABLE "product_reviews" ADD COLUMN IF NOT EXISTS "reactions" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "product_reviews" ADD COLUMN IF NOT EXISTS "dislikes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "product_reviews" ADD COLUMN IF NOT EXISTS "user_engagement" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "product_reviews" ADD COLUMN IF NOT EXISTS "engagement_comments" JSONB NOT NULL DEFAULT '[]';
