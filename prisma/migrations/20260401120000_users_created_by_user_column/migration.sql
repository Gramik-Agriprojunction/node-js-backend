-- Align DB with Prisma clients that still expect `users.created_by_user`
-- (nullable; unused by current schema until explicitly mapped again)

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "created_by_user" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE constraint_schema = 'public'
      AND table_name = 'users'
      AND constraint_name = 'users_created_by_user_fkey'
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_created_by_user_fkey"
      FOREIGN KEY ("created_by_user") REFERENCES "users"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
