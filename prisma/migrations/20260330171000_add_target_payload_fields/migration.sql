ALTER TABLE "targets"
ADD COLUMN "year" INTEGER,
ADD COLUMN "metric_type" TEXT,
ADD COLUMN "target_type" "CommissionType" NOT NULL DEFAULT 'PERCENTAGE',
ADD COLUMN "order_target" DOUBLE PRECISION,
ADD COLUMN "fixed_reward" DOUBLE PRECISION;

UPDATE "targets"
SET
  "year" = EXTRACT(YEAR FROM "month")::INT,
  "order_target" = COALESCE("order_target", "target"),
  "target_type" = COALESCE("target_type", "commission_type");
