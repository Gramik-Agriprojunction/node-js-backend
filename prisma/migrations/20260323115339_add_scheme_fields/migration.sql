/*
  Warnings:

  - The `icon` column on the `schemes` table would be dropped and recreated. This will lead to data loss if there is data in the column.

*/
-- AlterTable
ALTER TABLE "schemes" DROP COLUMN "icon",
ADD COLUMN     "icon" INTEGER;
