ALTER TABLE "schemes"
ADD COLUMN "title" TEXT,
ADD COLUMN "video_url" TEXT,
ADD COLUMN "scheme_url" TEXT,
ADD COLUMN "apply_requirements" JSONB,
ADD COLUMN "video" JSONB;

UPDATE "schemes"
SET
  "title" = COALESCE("title", "name"),
  "video_url" = COALESCE("video_url", "video_link"),
  "scheme_url" = COALESCE("scheme_url", "website_url");
