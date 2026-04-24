ALTER TABLE "permissions"
ADD COLUMN IF NOT EXISTS "subject" TEXT NOT NULL DEFAULT '';

DROP INDEX IF EXISTS "permissions_resource_action_key";

CREATE UNIQUE INDEX IF NOT EXISTS "permissions_resource_action_subject_key"
ON "permissions"("resource", "action", "subject");
