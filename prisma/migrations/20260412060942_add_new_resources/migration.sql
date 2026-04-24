-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Resource" ADD VALUE 'ORDER';
ALTER TYPE "Resource" ADD VALUE 'COUPON';
ALTER TYPE "Resource" ADD VALUE 'SHIPPING';
ALTER TYPE "Resource" ADD VALUE 'ADDRESS';
ALTER TYPE "Resource" ADD VALUE 'BUSINESS_LOCATION';
ALTER TYPE "Resource" ADD VALUE 'TARGET';
ALTER TYPE "Resource" ADD VALUE 'SCHEME';
ALTER TYPE "Resource" ADD VALUE 'CAMPAIGN';
ALTER TYPE "Resource" ADD VALUE 'FAQ';
ALTER TYPE "Resource" ADD VALUE 'ACTIVITY';
ALTER TYPE "Resource" ADD VALUE 'PEER_PARTNER';
ALTER TYPE "Resource" ADD VALUE 'LMD';
ALTER TYPE "Resource" ADD VALUE 'FACEBOOK';
ALTER TYPE "Resource" ADD VALUE 'IVR';
ALTER TYPE "Resource" ADD VALUE 'RAZORPAY';
ALTER TYPE "Resource" ADD VALUE 'DASHBOARD';
ALTER TYPE "Resource" ADD VALUE 'NOTIFICATION';
