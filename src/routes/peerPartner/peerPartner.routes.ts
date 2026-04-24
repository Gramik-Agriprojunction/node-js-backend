import { Router } from "express";
import * as dashboardController from "../../controllers/peerPartner/dashboard.controller";
import * as meetingController from "../../controllers/peerPartner/meeting.controller";
import * as landTreatmentController from "../../controllers/peerPartner/landTreatment.controller";
import * as farmerController from "../../controllers/peerPartner/farmer.controller";
import * as cartController from "../../controllers/peerPartner/cart.controller";
import * as totalSalesController from "../../controllers/peerPartner/totalSales.controller";
import { authenticate } from "../../middleware/auth.middleware";
import { validate } from "../../middleware/validations/validate.middleware";
import { createMeetingSchema } from "../../middleware/validations/meeting.validation";
import {
  addLandTreatmentObservationSchema,
  createOrUpdateLandTreatmentSchema,
} from "../../middleware/validations/landTreatment.validation";
import { uploadFiles } from "../../config/uploadFile";

const router = Router();

router.use(authenticate);
router.get("/dashboard", dashboardController.getDashboard);
router.get(
  "/connection-targets",
  dashboardController.getConnectionTargets,
);
router.get("/total-sales", totalSalesController.getTotalSales);
router.get("/farmer", farmerController.getFarmerList);
router.get("/connections", farmerController.getConnections);
router.get("/connection-detail", farmerController.getConnectionDetail);
router.put("/delete-connections/:id", farmerController.deleteConnection);
router.get("/cart", cartController.getCart);
// Disabled: now `{{baseUrl}}/cart/add` is role-based (PP/FARMER)
// router.post("/cart/add", cartController.addToCart);
// router.put("/cart/update-quantity", cartController.updateCartItem);
// router.get("/cart/remove-cart-item/:id", cartController.removeCartItem);
router.get("/meeting-dropdown", meetingController.getMeetingDropdown);
router.get("/meeting", meetingController.getMeetingList);
router.post(
  "/create-meeting",
  uploadFiles({
    fileType: "meeting_images",
    fieldName: "meetingImages",
    maxCount: 10,
    isMultiple: true,
    isRequired: false,
  }),
  validate(createMeetingSchema),
  meetingController.createMeeting,
);

router.get("/trial-list", landTreatmentController.getLandTreatmentList);
router.post(
  "/product-trial",
  uploadFiles({
    fileType: "land_treatment_initial",
    fieldName: "initialLandImages",
    maxCount: 10,
    isMultiple: true,
    isRequired: false,
  }),
  validate(createOrUpdateLandTreatmentSchema),
  landTreatmentController.createOrUpdateLandTreatment,
);
router.post(
  "/land-treatment/:id/observation",
  uploadFiles({
    fileType: "land_treatment_observation",
    fieldName: "observationImages",
    maxCount: 10,
    isMultiple: true,
    isRequired: false,
  }),
  validate(addLandTreatmentObservationSchema),
  landTreatmentController.addObservation,
);

export default router;
