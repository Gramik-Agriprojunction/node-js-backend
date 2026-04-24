import { Router } from "express";
import * as addressController from "../../controllers/App/address.controller";
import { authenticate } from "../../middleware/auth.middleware";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  createAddressSchema,
  updateAddressSchema,
} from "../../middleware/validations/address.validation";

const router = Router();

router.use(authenticate);

router.post(
  "/",
  validate(createAddressSchema),
  addressController.addressCreate,
);
router.get("/", addressController.addressGet);
router.put(
  "/:id",
  validate(updateAddressSchema),
  addressController.addressUpdate,
);
router.put("default/:id", addressController.defaultAddress);
router.delete("/:id", addressController.addressDelete);

export default router;
