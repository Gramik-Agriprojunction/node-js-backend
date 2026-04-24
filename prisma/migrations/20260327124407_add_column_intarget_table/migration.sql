/*
  Warnings:

  - Changed the type of `month` on the `targets` table. No cast exists, the column would be dropped and recreated, which cannot be done if there is data, since the column is required.

*/
-- CreateEnum
CREATE TYPE "CommissionType" AS ENUM ('PERCENTAGE', 'FLAT');

-- AlterTable
ALTER TABLE "targets" ADD COLUMN     "commission_type" "CommissionType" NOT NULL DEFAULT 'PERCENTAGE',
DROP COLUMN "month",
ADD COLUMN     "month" DATE NOT NULL;
