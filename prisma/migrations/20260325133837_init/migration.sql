-- DropForeignKey
DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'Order_delivery_partner_fkey' AND table_name = 'Order') THEN ALTER TABLE "Order" DROP CONSTRAINT "Order_delivery_partner_fkey"; END IF; END $$;
