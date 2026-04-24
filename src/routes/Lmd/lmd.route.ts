import { Router, RequestHandler, Request, Response, NextFunction } from "express";
import * as lmdController from "../../controllers/Lmd/lmd.controller";
import * as notificationController from "../../controllers/App/notification.controller";
import { authenticate } from "../../middleware/auth.middleware";
import { uploadFiles } from "../../config/uploadFile";
import { loginUserLmd, verifyOtpLmd } from "../../controllers/auth.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import { verifyOtpSchema } from "../../middleware/validations/auth.validation";
const uploadPartnerImages = uploadFiles({
  fileType: "media",
  fieldName: "file",
  alternateFieldNames: ["profilePhoto", "panPhoto", "aadhaarPhoto"],
  maxCount: 9,
  isMultiple: true,
});
/** Cash proof: form-data field `reciept` (Laravel / app parity); `image` / `screenshot` optional aliases. */
const uploadSettlementProofs = uploadFiles({
  fileType: "media",
  fieldName: "reciept",
  alternateFieldNames: ["image", "screenshot"],
  maxCount: 1,
  isMultiple: false,
  isRequired: false,
});

/** Live app sends `application/json`; clients may send `multipart/form-data`. */
const cashSettlementUpload: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const ct = String(req.headers["content-type"] ?? "").toLowerCase();
  if (ct.includes("multipart/form-data")) {
    return uploadSettlementProofs(req, res, next);
  }
  next();
};

const router = Router();

router.post("/login", loginUserLmd);
router.post("/verify-otp", verifyOtpLmd);

router.use(authenticate);
router.post("/updatelocation", lmdController.updateLmdLocation);
router.get("/cancel-reason", lmdController.getCancelReason);
router.get("/reject-list", lmdController.getRejectList);
router.get("/home", lmdController.getDashboard);
router.get("/profile", lmdController.getProfile);
router.get("/notification", notificationController.list);
router.post("/notification/reminder", notificationController.Reminder);
router.post("/orderList", lmdController.getOrdersList);
router.post("/orderDetails", lmdController.getOrderDetail);
router.post("/genrate-qr/:id", lmdController.generateLmdQr);
router.post("/order-pickup", lmdController.verifyPickupOtp);
router.post("/update_order_status", lmdController.updateOrderStatus);
router.post("/update-order-status", lmdController.updateOrderStatus);
router.get("/cash-settlement-list", lmdController.getCashSettlementList);
router.post("/check-settlement", lmdController.checkCashSettlement);
router.get("/cash-settlement", lmdController.getDeliveryBoyCashSettlement);
router.post("/cash-settlement", cashSettlementUpload, lmdController.createCashSettlement);
router.get("/cash-settlement-history", lmdController.getCashSettlementHistory);
router.get("/farmer-survey/:id", lmdController.getFarmerSurvey);
router.post("/create-farmer-survey", lmdController.createFarmerSurvey);
router.put("/profile", uploadPartnerImages, lmdController.profileUpdate);
router.post("/delete", lmdController.deletelmdById);

export default router;
