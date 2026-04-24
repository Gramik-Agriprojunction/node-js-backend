-- DropForeignKey
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'Order_delivery_partner_fkey'
  ) THEN
    ALTER TABLE "Order" DROP CONSTRAINT "Order_delivery_partner_fkey";
  END IF;
END $$;
