import { Router } from "express";
import {
  createAttribute,
  getAttribute,
  updateAttribute,
  getAttributeValues,
  createAttributeValues,
  updateAttributeValues,
} from "../../controllers/Admin/attribute.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  createAttributeSchema,
  updateAttributeSchema,
  createAttributeValueSchema,
  updateAttributeValueSchema,
} from "../../middleware/validations/attribute.validation";

const router = Router();

router.get("/", getAttribute);
router.post("/", validate(createAttributeSchema), createAttribute);
router.put("/:id", validate(updateAttributeSchema), updateAttribute);

router.get("/value/", getAttributeValues);
router.post(
  "/value",
  validate(createAttributeValueSchema),
  createAttributeValues,
);
router.put(
  "/value/:id",
  validate(updateAttributeValueSchema),
  updateAttributeValues,
);
export default router;
