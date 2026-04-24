-- Rename enum + table to motivation naming.
ALTER TYPE "PeerPartnerDashboardContentType" RENAME TO "MotivationType";

ALTER TABLE "peer_partner_dashboard_contents"
RENAME TO "motivations";

ALTER INDEX "peer_partner_dashboard_contents_pkey"
RENAME TO "motivations_pkey";

ALTER INDEX "peer_partner_dashboard_contents_type_status_sort_order_idx"
RENAME TO "motivations_type_status_sort_order_idx";
