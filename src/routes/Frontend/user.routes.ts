import { Router } from "express";
import multer from "multer";
import * as userController from "../../controllers/App/user.controller";
import * as notificationController from "../../controllers/App/notification.controller";
import { authenticate } from "../../middleware/auth.middleware";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  createConnectionSchema,
  createFarmerSchema,
  updateFarmerSchema,
  updateUserCropsSchema,
} from "../../middleware/validations/user.validation";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 500 * 1024 * 1024,
    fieldSize: 500 * 1024 * 1024,
  },
});

router.get("/login-tips", userController.getLoginTips);
router.get("/aamdani-details", userController.getAamdaniDetails);

router.use(authenticate);

router.get("/dashboard", userController.getDashboard);
router.get("/dark-store-inventory", userController.getDarkStoreInventory);
router.get(
  "/dark-store-product-search",
  userController.getDarkStoreProductSearch,
);
router.get("/profile", userController.getDarkStoreProfile);
/** Dark store (and other app users): `notifications` table by JWT `userId` — same as `GET /api/v1/notification`. */
router.get("/notification", notificationController.list);
router.post("/notification/reminder", notificationController.Reminder);
router.get("/government-schemes", userController.getGovernmentSchemes);
router.get("/my-crop", userController.getMyCropScreen);
router.get("/view-farmer-crops", userController.getMyCropsData);
router.put(
  "/update-crop",
  validate(updateUserCropsSchema),
  userController.updateCrops,
);
router.post("/crop-stage", userController.getCropStages);
router.post("/stage-details", userController.getStageDetail);
router.get("/product-list", userController.getDawaListForStage);
router.post(
  "/",
  validate(createFarmerSchema),
  userController.createFarmerController,
);
router.get("/all", userController.findAll);
router.get("/", userController.getFarmerDetail);
router.get("/farmer-profile", userController.getFarmerDetail);
router.post(
  "/update-dpp",
  upload.single("id_proof"),
  userController.updateDppProfile,
);
router.post(
  "/create-connection",
  upload.single("id_proof"),
  validate(createConnectionSchema),
  userController.createConnection,
);
router.get("/view-dpp", userController.getDppProfileView);
router.get("/location-get", userController.getUserLocation);
router.post("/location-update", userController.updateLocation);
router.post("/get-address-detail", userController.getAddressDetail);
router.post("/get-post-office", userController.getPostOfficeByPincode);
router.put(
  "/store-farmer-crops",
  validate(updateFarmerSchema),
  userController?.updateFarmer,
);
router.put("/:id", validate(updateFarmerSchema), userController.updateUserById);
router.post("/delete-account", userController.deleteAccount);
router.post("/order-user-type", userController.switchUser);

export default router;
