-- Move sales-overview text into subtitle column and drop old description column.
UPDATE "motivations"
SET "sub_text" = COALESCE("description", "sub_text")
WHERE "type" = 'SALES_OVERVIEW';

ALTER TABLE "motivations"
DROP COLUMN "description";
