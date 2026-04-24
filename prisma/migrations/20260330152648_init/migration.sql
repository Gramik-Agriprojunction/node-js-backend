-- AlterTable (safe)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'targets' AND column_name = 'target_type'
    ) THEN
        ALTER TABLE "targets" ALTER COLUMN "target_type" DROP NOT NULL;
    END IF;
END$$;
