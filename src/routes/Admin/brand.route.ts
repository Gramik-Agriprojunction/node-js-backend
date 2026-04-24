import { Router } from "express";
import {
  createBrand,
  getBrand,
  updateBrand,
  updateBrandStatusController,
} from "../../controllers/Admin/brand.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  createBrandSchema,
  updateBrandSchema,
} from "../../middleware/validations/brand.validation";

const router = Router();

router.get("/", getBrand);
router.post("/", validate(createBrandSchema), createBrand);
router.put("/:id", validate(updateBrandSchema), updateBrand);
router.patch("/:id/status", updateBrandStatusController);

export default router;
