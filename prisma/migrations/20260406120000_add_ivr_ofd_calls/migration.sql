-- Laravel-compatible dynamic IVR log table (OfdCall / ivr_ofd_calls).

CREATE TABLE IF NOT EXISTS "ivr_ofd_calls" (
    "id" SERIAL NOT NULL,
    "order_id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "dtmf" TEXT,
    "leadid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ivr_ofd_calls_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ivr_ofd_calls_order_id_key" ON "ivr_ofd_calls"("order_id");
