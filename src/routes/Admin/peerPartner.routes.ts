import { Router } from "express";

import * as meetingController from "../../controllers/peerPartner/meeting.controller";
import * as farmerController from "../../controllers/peerPartner/farmer.controller";
import * as ppPerformanceDashboardController from "../../controllers/Admin/ppPerformanceDashboard.controller";

const router = Router();

router.get("/", farmerController.getAllPPList);
router.get("/farmer-list", farmerController.getFarmersListForAdmin);
router.get("/all-meeting", meetingController.getAllMeetingList);
router.get(
  "/performance-dashboard",
  ppPerformanceDashboardController.getPpPerformanceDashboardReference,
);
router.get(
  "/performance-dashboard-reference",
  ppPerformanceDashboardController.getPpPerformanceDashboardReference,
);

export default router;
