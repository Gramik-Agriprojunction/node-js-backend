ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "employee_id" TEXT;

CREATE INDEX IF NOT EXISTS "users_employee_id_idx"
ON "users" ("employee_id");
