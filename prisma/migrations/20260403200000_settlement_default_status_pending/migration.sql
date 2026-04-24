-- Set default status to 'pending' for delivery_boy_settlements
ALTER TABLE "delivery_boy_settlements"
  ALTER COLUMN "status" SET DEFAULT 'pending';

-- Update existing NULL status rows to 'pending'
UPDATE "delivery_boy_settlements" SET "status" = 'pending' WHERE "status" IS NULL;
