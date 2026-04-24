import { Router } from "express";
import {
  assignFacebookLeadsController,
  setFacebookLeadsClosedController,
  facebookSyncAdsController,
  facebookSyncLeadsController,
  facebookSyncPipelineController,
  facebookSyncStatusController,
  facebookSyncTokenController,
  latestFacebookTokenController,
  listFacebookAdsController,
  listFacebookLeadsController,
} from "../../../controllers/Admin/facebook.controller";

const router = Router();

// Paginated Facebook ads from DB (populate via POST /sync/ads first)
router.get("/ads", listFacebookAdsController);

// Body assign: { lead_ids, agent_id } | unassign: { lead_ids, unassign: true } or agent_id: null
router.post("/leads/assign", assignFacebookLeadsController);

// Body: { lead_ids: number[], is_lead_closed: boolean } — optional facebook_lead_ids
router.post("/leads/closure", setFacebookLeadsClosedController);

// Paginated leads from DB (optional agent/order relations)
router.get("/leads", listFacebookLeadsController);

// Latest stored token metadata (access token never returned)
router.get("/token/latest", latestFacebookTokenController);

// Sync health: token row, counts, ad account / graph version flags
router.get("/sync/status", facebookSyncStatusController);

// Exchange .env short-lived token → long-lived row in DB
router.post("/sync/token", facebookSyncTokenController);

// Pull ACTIVE ads (last_30d) from Graph → upsert facebook_ads + form ids
router.post("/sync/ads", facebookSyncAdsController);

// Body: { "formId": "..." } or { "syncAll": true }
router.post("/sync/leads", facebookSyncLeadsController);

// One shot: sync ads then leads for all distinct forms (requires token in DB)
router.post("/sync/pipeline", facebookSyncPipelineController);

export default router;
