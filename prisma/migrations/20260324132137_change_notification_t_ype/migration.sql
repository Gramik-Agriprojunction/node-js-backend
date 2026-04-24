/*
  Warnings:

  - The values [ORDER_SHIPPED,ORDER_REFUNDED,PAYMENT_SUCCESS,WEATHER_UPDATE,WELCOME,PROFILE_UPDATED,PASSWORD_CHANGED,KYC_APPROVED,KYC_REJECTED,CROP_STAGE_ALERT,CROP_RECOMMENDATION,PEST_ALERT,NEW_OFFER,FLASH_SALE] on the enum `NotificationType` will be removed. If these variants are still used in the database, this will fail.

*/
-- AlterEnum
BEGIN;
CREATE TYPE "NotificationType_new" AS ENUM ('ORDER_PLACED', 'ORDER_PICKED', 'ORDER_CONFIRMED', 'OUT_FOR_DELIVERY', 'ORDER_DELIVERED', 'ORDER_CANCELLED', 'WEATHER_ALERT', 'PRODUCT', 'POP', 'CART_REMINDER', 'WISHLIST_REMINDER', 'PROMO_CODE', 'GENERAL', 'FOLLOW', 'LIKE', 'NEW_POST', 'COMMENT', 'DPP_APPROVED', 'DPP_DISAPPROVED', 'ACHIEVED_TARGET', 'PAYMENT_FAILED');
ALTER TABLE "notifications" ALTER COLUMN "type" TYPE "NotificationType_new" USING ("type"::text::"NotificationType_new");
ALTER TYPE "NotificationType" RENAME TO "NotificationType_old";
ALTER TYPE "NotificationType_new" RENAME TO "NotificationType";
DROP TYPE "public"."NotificationType_old";
COMMIT;
