-- CreateTable
CREATE TABLE "CropState" (
    "id" SERIAL NOT NULL,
    "cropId" INTEGER NOT NULL,
    "stateId" INTEGER NOT NULL,

    CONSTRAINT "CropState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CropState_cropId_stateId_key" ON "CropState"("cropId", "stateId");

-- AddForeignKey
ALTER TABLE "CropState" ADD CONSTRAINT "CropState_cropId_fkey" FOREIGN KEY ("cropId") REFERENCES "Crop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CropState" ADD CONSTRAINT "CropState_stateId_fkey" FOREIGN KEY ("stateId") REFERENCES "State"("id") ON DELETE CASCADE ON UPDATE CASCADE;
