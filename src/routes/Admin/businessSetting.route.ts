import { Router } from "express";
import {
  listBusinessLocations,
  detailBusinessLocation,
  createBusinessLocationController,
  updateBusinessLocationController,
  deleteBusinessLocationController,
} from "../../controllers/Admin/businessSetting.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  createBusinessLocationSchema,
  updateBusinessLocationSchema,
} from "../../middleware/validations/businessSetting.validation";

const router = Router();

router.get("/", listBusinessLocations);
router.get("/:id", detailBusinessLocation);
router.post("/", validate(createBusinessLocationSchema), createBusinessLocationController);
router.put("/:id", validate(updateBusinessLocationSchema), updateBusinessLocationController);
router.delete("/:id", deleteBusinessLocationController);

export default router;
