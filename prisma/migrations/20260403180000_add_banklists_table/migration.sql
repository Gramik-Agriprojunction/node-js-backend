-- CreateTable
CREATE TABLE "banklists" (
    "id" SERIAL NOT NULL,
    "bank_name" TEXT,
    "account_no" TEXT,
    "ifsc_code" TEXT,
    "address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "banklists_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey (optional: DeliveryBoySettlement.bank_list_id → banklists.id)
ALTER TABLE "delivery_boy_settlements"
  ADD CONSTRAINT "delivery_boy_settlements_bank_list_id_fkey"
  FOREIGN KEY ("bank_list_id") REFERENCES "banklists"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
