-- CreateTable
CREATE TABLE "lmd_farmer_surveys" (
    "id" SERIAL NOT NULL,
    "farmer_id" INTEGER NOT NULL,
    "current_crop" JSONB,
    "crop_problems" JSONB,
    "rabi_season" JSONB,
    "kharif_season" JSONB,
    "zaid_season" JSONB,
    "cows" INTEGER NOT NULL DEFAULT 0,
    "buffalo" INTEGER NOT NULL DEFAULT 0,
    "milk_litre" DOUBLE PRECISION,
    "today_fodder" JSONB,
    "next_expense" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lmd_farmer_surveys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lmd_farmer_surveys_farmer_id_idx" ON "lmd_farmer_surveys"("farmer_id");

-- AddForeignKey
ALTER TABLE "lmd_farmer_surveys" ADD CONSTRAINT "lmd_farmer_surveys_farmer_id_fkey" FOREIGN KEY ("farmer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
