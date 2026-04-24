import { Router } from "express";
import {
  getTargets,
  getTarget,
  createTarget,
  updateTarget,
  deleteTarget,
} from "../../controllers/Admin/target.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  createTargetSchema,
  updateTargetSchema,
  deleteTargetSchema,
} from "../../middleware/validations/target.validation";

const router = Router();

router.get("/", getTargets);
router.get("/:id", getTarget);
router.post("/", createTarget);
router.put("/:id", updateTarget);
router.delete("/:id", validate(deleteTargetSchema), deleteTarget);

export default router;
