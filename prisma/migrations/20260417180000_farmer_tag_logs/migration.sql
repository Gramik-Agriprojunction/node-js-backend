-- CreateTable
CREATE TABLE "farmer_tag_logs" (
    "id" SERIAL NOT NULL,
    "farmer_id" INTEGER NOT NULL,
    "tagged_by_id" INTEGER,
    "tab" TEXT,
    "call_type" TEXT,
    "level_tag" TEXT,
    "crop_cattle" TEXT,
    "remark" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "farmer_tag_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "farmer_tag_logs_farmer_id_idx" ON "farmer_tag_logs"("farmer_id");

-- CreateIndex
CREATE INDEX "farmer_tag_logs_created_at_idx" ON "farmer_tag_logs"("created_at");

-- AddForeignKey
ALTER TABLE "farmer_tag_logs" ADD CONSTRAINT "farmer_tag_logs_farmer_id_fkey" FOREIGN KEY ("farmer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farmer_tag_logs" ADD CONSTRAINT "farmer_tag_logs_tagged_by_id_fkey" FOREIGN KEY ("tagged_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
