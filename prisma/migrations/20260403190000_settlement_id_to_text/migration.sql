-- AlterColumn: settlement_id from INTEGER to TEXT (Laravel stores 'APG' / 'GMT00001')
ALTER TABLE "delivery_boy_settlements"
  ALTER COLUMN "settlement_id" TYPE TEXT USING "settlement_id"::TEXT;
