-- Add delivery partner id for Dark Store order assignment

ALTER TABLE "Order"
  ADD COLUMN IF NOT EXISTS "delivery_partner" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'Order_delivery_partner_fkey'
  ) THEN
    ALTER TABLE "Order"
      ADD CONSTRAINT "Order_delivery_partner_fkey"
      FOREIGN KEY ("delivery_partner")
      REFERENCES "users"("id")
      ON DELETE SET NULL
      ON UPDATE CASCADE;
  END IF;
END $$;

