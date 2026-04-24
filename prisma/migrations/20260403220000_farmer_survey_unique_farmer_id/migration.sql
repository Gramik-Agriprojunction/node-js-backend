-- CreateIndex (unique on farmer_id for upsert support)
CREATE UNIQUE INDEX "lmd_farmer_surveys_farmer_id_key" ON "lmd_farmer_surveys"("farmer_id");
