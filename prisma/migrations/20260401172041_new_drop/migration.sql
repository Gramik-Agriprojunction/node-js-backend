/*
  Warnings:

  - You are about to drop the column `barcode_image` on the `Product` table. All the data in the column will be lost.
  - You are about to drop the column `barcode_value` on the `Product` table. All the data in the column will be lost.
  - You are about to drop the column `qr_code_image` on the `Product` table. All the data in the column will be lost.
  - You are about to drop the column `qr_code_value` on the `Product` table. All the data in the column will be lost.
  - You are about to drop the column `created_by_user` on the `users` table. All the data in the column will be lost.

*/
-- DropForeignKey
ALTER TABLE "users" DROP CONSTRAINT "users_created_by_user_fkey";

-- AlterTable
ALTER TABLE "Product" DROP COLUMN "barcode_image",
DROP COLUMN "barcode_value",
DROP COLUMN "qr_code_image",
DROP COLUMN "qr_code_value";

-- AlterTable
ALTER TABLE "users" DROP COLUMN "created_by_user";
