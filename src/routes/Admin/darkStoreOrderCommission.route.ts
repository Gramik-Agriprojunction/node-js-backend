import { Router } from "express";
import {
  getDarkStoreOrderCommissionConfig,
  upsertDarkStoreOrderCommissionConfig,
} from "../../controllers/Admin/darkStoreOrderCommissionConfig.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import { darkStoreOrderCommissionUpsertSchema } from "../../middleware/validations/darkStoreOrderCommissionConfig.validation";

const router = Router();

router.get("/order-commission", getDarkStoreOrderCommissionConfig);
router.put(
  "/order-commission",
  validate(darkStoreOrderCommissionUpsertSchema),
  upsertDarkStoreOrderCommissionConfig,
);

export default router;
