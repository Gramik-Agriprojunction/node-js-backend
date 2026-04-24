import { Router } from "express";

import * as appController from "../controllers/App/app.controller";
import * as userController from "../controllers/App/user.controller";
import { authMiddleware, authMiddlewareOptional } from "../middleware/auth";
import { validate } from "../middleware/validations/validate.middleware";
import {
  createFarmerSchema,
  updateFarmerSchema,
} from "../middleware/validations/user.validation";
import cartRoute from "./Frontend/cart.routes";
import orderRoute from "./Frontend/order.routes";
import feedRoute from "./Frontend/feed.routes";
import wishlistRoute from "./wishlist.routes";
import notificationRoute from "./notification.routes";
import userRoute from "./Frontend/user.routes";
import addressRoute from "./Frontend/address.routes";
import couponRoute from "./Frontend/coupon.routes";
import paymentMethodRoute from "./paymentMethod.routes";
import cropAnalysisRoute from "./cropAnalysis.routes";
import peerPartnerRoute from "./peerPartner/peerPartner.routes";
import retailerRoute from "./Frontend/retailer.routes";
import { updateVariantInventoryQuantityByOdoo } from "../controllers/Admin/product.controller";

const router = Router();

router.get("/category", appController.getAllCategory);
router.get("/asset/farmer-icon", appController.getFarmerIcon);
router.get("/assety/farmer-icon", appController.getFarmerIcon);
router.get("/sawal-jawab", appController.getSawalJawab);
router.get("/farm-training", appController.getFarmTraining);
router.get("/brand", appController.getAllBrand);
router.get("/product", authMiddleware, appController.getAll);
router.get(
  "/product/odoo/state-wise-prices",
  appController.getOdooStateWiseProductPrices,
);
router.get(
  "/search",
  authMiddlewareOptional,
  appController.getProductSuggestions,
);
router.get("/crop", appController.getAllCrop);

router.post(
  "/create-pp-farmer",
  authMiddleware,
  validate(createFarmerSchema),
  userController.createFarmerController,
);
router.put(
  "/update-pp-farmer/:id",
  authMiddleware,
  validate(updateFarmerSchema),
  userController.updateUserById,
);
router.post(
  "/delete-pp-farmer/:id",
  authMiddleware,
  userController.deletePPFarmerById,
);
router.get(
  "/product/detail/:id",
  authMiddlewareOptional,
  appController.getOneApp,
);
/** Odoo stock sync: public, no auth */
router.post(
  "/product/variant-inventory/odoo-quantity",
  updateVariantInventoryQuantityByOdoo,
);
router.post(
  "/product/review/:id/engagement",
  authMiddleware,
  appController.updateProductReviewEngagement,
);
router.use("/cart", cartRoute);
router.use("/order", orderRoute);
router.use("/feed", feedRoute);
router.use("/wishlist", wishlistRoute);
router.use("/notification", notificationRoute);
router.use("/user", userRoute);
router.use("/address", addressRoute);
router.use("/coupon", couponRoute);
router.use("/payment-method", paymentMethodRoute);
router.use("/crop-analysis", cropAnalysisRoute);
router.use("/peer-partner", peerPartnerRoute);
router.use("/retailer", retailerRoute);
export default router;
