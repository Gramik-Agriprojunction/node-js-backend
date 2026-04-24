-- CreateEnum
CREATE TYPE "PeerPartnerDashboardContentType" AS ENUM ('MOTIVATION', 'SALES_OVERVIEW');

-- CreateTable
CREATE TABLE "peer_partner_dashboard_contents" (
    "id" SERIAL NOT NULL,
    "type" "PeerPartnerDashboardContentType" NOT NULL,
    "title" TEXT NOT NULL,
    "banner_text" TEXT,
    "sub_text" TEXT,
    "description" TEXT,
    "icon" TEXT,
    "image" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_by" INTEGER,
    "updated_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "peer_partner_dashboard_contents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "peer_partner_dashboard_contents_type_status_sort_order_idx" ON "peer_partner_dashboard_contents"("type", "status", "sort_order");
