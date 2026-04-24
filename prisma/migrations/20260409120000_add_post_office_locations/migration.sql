-- Post office / pincode master directory. district_id / state_id FK to districts + State.

CREATE TABLE "locations" (
    "id" SERIAL NOT NULL,
    "post_office_name" TEXT,
    "pincode" INTEGER NOT NULL,
    "district_id" INTEGER NOT NULL,
    "state_id" INTEGER NOT NULL,
    "block" VARCHAR(255),
    "taluka" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "locations_pincode_idx" ON "locations"("pincode");

ALTER TABLE "locations" ADD CONSTRAINT "locations_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "districts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "locations" ADD CONSTRAINT "locations_state_id_fkey" FOREIGN KEY ("state_id") REFERENCES "State"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
