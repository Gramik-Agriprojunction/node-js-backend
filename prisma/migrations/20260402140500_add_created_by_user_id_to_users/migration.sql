ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "created_by_user_id" INTEGER;
