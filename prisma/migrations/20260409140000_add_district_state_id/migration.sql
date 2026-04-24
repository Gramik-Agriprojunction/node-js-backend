-- Link districts to State (nullable so existing rows stay valid; backfill state_id then optional: ALTER SET NOT NULL + Prisma stateId Int)

ALTER TABLE "districts" ADD COLUMN "state_id" INTEGER;

ALTER TABLE "districts" ADD CONSTRAINT "districts_state_id_fkey" FOREIGN KEY ("state_id") REFERENCES "State"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "districts_state_id_idx" ON "districts"("state_id");
