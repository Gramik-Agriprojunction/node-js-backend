ALTER TABLE "business_locations"
ADD COLUMN "odoo_location_id" INTEGER,
ADD COLUMN "code" TEXT,
ADD COLUMN "company_id" INTEGER,
ADD COLUMN "company_name" TEXT,
ADD COLUMN "crm_company_id" TEXT,
ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ACTIVE';
