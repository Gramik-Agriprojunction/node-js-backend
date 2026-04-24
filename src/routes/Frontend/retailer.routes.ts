import { Router } from "express";
import { authenticate } from "../../middleware/auth.middleware";
import { validate } from "../../middleware/validations/validate.middleware";
import { updateProductStockSchema } from "../../middleware/validations/retailer.validation";
import * as retailerController from "../../controllers/App/retailer.controller";

const router = Router();

router.use(authenticate);

router.post(
  "/update-product-stock",
  validate(updateProductStockSchema),
  retailerController.updateProductStock,
);

router.get("/farmer-suggestions", retailerController.farmerSuggestions);
router.post("/delete", retailerController.deleteDarkStoreById);

export default router;
