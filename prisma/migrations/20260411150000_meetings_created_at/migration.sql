-- Record when the meeting row was created (list filters use this).
ALTER TABLE "meetings" ADD COLUMN "created_at" TIMESTAMP(3);

UPDATE "meetings" SET "created_at" = CAST("date" AS TIMESTAMP(3)) WHERE "created_at" IS NULL;

ALTER TABLE "meetings" ALTER COLUMN "created_at" SET NOT NULL;
ALTER TABLE "meetings" ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "meetings_created_at_idx" ON "meetings"("created_at");
