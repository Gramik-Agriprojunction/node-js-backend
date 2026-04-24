-- Align production enum labels with the Prisma schema.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'SourceType'
      AND e.enumlabel = 'APP'
  ) THEN
    ALTER TYPE "SourceType" ADD VALUE 'APP';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'SourceType'
      AND e.enumlabel = 'PP'
  ) THEN
    ALTER TYPE "SourceType" ADD VALUE 'PP';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'SourceType'
      AND e.enumlabel = 'AGRONOMIST'
  ) THEN
    ALTER TYPE "SourceType" ADD VALUE 'AGRONOMIST';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'SourceType'
      AND e.enumlabel = 'LEADS'
  ) THEN
    ALTER TYPE "SourceType" ADD VALUE 'LEADS';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'SourceType'
      AND e.enumlabel = 'TELECALLER'
  ) THEN
    ALTER TYPE "SourceType" ADD VALUE 'TELECALLER';
  END IF;
END $$;
