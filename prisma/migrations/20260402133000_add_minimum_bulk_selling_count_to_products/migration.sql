ALTER TABLE "Product"
ADD COLUMN IF NOT EXISTS "minimum_bulk_selling_count" INTEGER DEFAULT 1;
