import { Router } from "express";
import categoryRoutes from "../Admin/category.routes";
import brandRoutes from "../Admin/brand.route";
import attributeRoutes from "../Admin/attribute.route";
import cropRoutes from "../Admin/crop.route";
import userRoutes from "./user.routes";
import productRoutes from "../Admin/product.route";
import mediaRoutes from "../Admin/media.route";
import roleAndPermissionRoutes from "../Admin/role-and-permission.route";
import businessLocationRoutes from "../Admin/businessSetting.route";
import orderRoutes from "../Admin/order.route";
import addressRoutes from "../Admin/address.route";
import diseaseRoutes from "../Admin/disease.route";
import { authenticate } from "../../middleware/auth.middleware";
import couponRoutes from "./coupon.route";
import shippingRoutes from "./shipping.routes";
import peerPartnerRoutes from "./peerPartner.routes";
import targetRoutes from "./target.route";
import schemeRoutes from "./scheme.route";
import activityRoutes from "./activity.route";
import campaignRoutes from "./campaign.route";
import faqRoutes from "./faq.route";
import dashboardRoutes from "./dashboard.route";
import agronomistDashboardRoutes from "./agronomistDashboard.route";
import razorpayQRRoutes from "./razorpayQR.route";
import lmdRoutes from "./lmd/lmd.route";
import facebookRoutes from "./facebook/facebook.route";
import ivrRoutes from "./ivr/ivr.route";
import motivationRoutes from "./motivation.route";
import districtRoutes from "./district/district.route";
import darkStoreOrderCommissionRoutes from "./darkStoreOrderCommission.route";
import cattleFeedSaleRoutes from "./cattleFeedSale.route";
import { broadcastNotification } from "../../controllers/Admin/broadcastNotification.controller";
import {
  deleteAccountByOtpController,
  sendDeleteAccountOtpController,
} from "../../controllers/Admin/user.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  deleteAccountSendOtpSchema,
  deleteAccountVerifyOtpSchema,
} from "../../middleware/validations/auth.validation";

const router = Router();

router.post(
  "/delete-account/send-otp",
  validate(deleteAccountSendOtpSchema),
  sendDeleteAccountOtpController,
);
router.post(
  "/delete-account/verify-otp",
  validate(deleteAccountVerifyOtpSchema),
  deleteAccountByOtpController,
);

router.use(authenticate);

router.use("/category", categoryRoutes);
router.use("/brand", brandRoutes);
router.use("/attribute", attributeRoutes);
router.use("/crop", cropRoutes);
router.use("/user", userRoutes);
router.use("/product", productRoutes);
router.use("/media", mediaRoutes);
router.use("/role-and-permission", roleAndPermissionRoutes);
router.use("/business-location", businessLocationRoutes);
router.use("/order", orderRoutes);
router.use("/address", addressRoutes);
router.use("/disease", diseaseRoutes);
router.use("/coupon", couponRoutes);
router.use("/shipping", shippingRoutes);
router.use("/peer-partner", peerPartnerRoutes);
router.use("/target", targetRoutes);
router.use("/scheme", schemeRoutes);
router.use("/activity", activityRoutes);
router.use("/campaign", campaignRoutes);
router.use("/faq", faqRoutes);
router.use("/dashboard", dashboardRoutes);
router.use("/agronomist-dashboard", agronomistDashboardRoutes);
router.use("/razorpay-qr", razorpayQRRoutes);
router.use("/lmd", lmdRoutes);
router.use("/facebook", facebookRoutes);
router.use("/ivr", ivrRoutes);
router.use("/motivation", motivationRoutes);
router.use("/district", districtRoutes);
router.use("/dark-store", darkStoreOrderCommissionRoutes);
router.use("/cattle-feed-sale", cattleFeedSaleRoutes);
router.post("/broadcast-notification", broadcastNotification);

export default router;
