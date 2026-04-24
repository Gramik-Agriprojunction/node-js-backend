import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import {
  assignIvrLeadController,
  bulkAssignIvrLeadController,
  getIvrOrderReportController,
  getIvrOrdersSummaryController,
  listIvrCampaignsController,
  listStaticIvrLeadsController,
  setIvrLeadClosedController,
  uploadAppFarmersIvrController,
  uploadDppIvrController,
  uploadFacebookIvrController,
  uploadNotBoardedIvrController,
  uploadStaticIvrController,
  uploadTopFarmersIvrController,
} from "../../../controllers/Admin/ivr.controller";
import { validateRoutePermission } from "../../../middleware/auth.middleware";
import { apiResponse } from "../../../config/helper";

const router = Router();

const denyOwnIvrLeadsAssigner = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const permissions = Array.isArray((req as any)?.user?.permissions)
    ? (req as any).user.permissions
    : [];
  const normalized = new Set(
    permissions.map((entry: unknown) => String(entry ?? "").trim().toUpperCase()),
  );
  const hasOwnIvrLeadsPermission =
    normalized.has("VIEW OWN IVR LEADS") ||
    normalized.has("IVR:VIEW:OWN_LEADS");

  if (hasOwnIvrLeadsPermission) {
    return apiResponse(
      res,
      403,
      null,
      "Own IVR leads users cannot assign agents",
    );
  }
  return next();
};

// Paginated IVR marketing calls with dtmf (hot leads); agents see own rows only
router.get("/leads", listStaticIvrLeadsController);

// Paginated ivr_campaigns; query: leadid?, start?, end?, page?, limit?
router.get("/campaigns", listIvrCampaignsController);

// Order line items for phones that had assigned IVR calls in range + confirmed orders in range
router.get("/orders/report", getIvrOrderReportController);

// Distinct order count + revenue for same attribution logic as report
router.get("/orders/summary", getIvrOrdersSummaryController);

// Body: { "ivr_marketing_id", "agent" } (or ivrMarketingId / agent_id)
router.post(
  "/leads/assign",
  denyOwnIvrLeadsAssigner,
  validateRoutePermission("Assign IVR lead"),
  assignIvrLeadController,
);

// Body: { "ivr_marketing_id", "is_lead_closed" } (or ivrMarketingId / isLeadClosed)
router.post("/leads/closure", setIvrLeadClosedController);

// Body: { "agent", "bulk", "start?", "end?" } — unassigned + dtmf set, FIFO up to bulk
router.post(
  "/leads/bulk-assign",
  denyOwnIvrLeadsAssigner,
  validateRoutePermission("Bulk assign IVR leads"),
  bulkAssignIvrLeadController,
);

// Exotel static IVR pushes (Laravel MarketingController / ReportController)
router.post("/upload/numbers", uploadStaticIvrController);
// router.post("/upload/facebook-numbers", uploadFacebookIvrController);
// router.post("/upload/app-farmers-number", uploadAppFarmersIvrController);
// router.post("/upload/not-boarded-farmers-number", uploadNotBoardedIvrController);
// router.post("/upload/top-farmers-numbers", uploadTopFarmersIvrController);
// router.post("/upload/dpp-farmer-on-board-static-ivr", uploadDppIvrController);

export default router;
