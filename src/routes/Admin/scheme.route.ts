import { Router } from "express";
import {
  getScheme,
  createScheme,
  updateScheme,
  deleteScheme,
} from "../../controllers/Admin/scheme.controller";

const router = Router();

router.get("/", getScheme);
router.post("/", createScheme);
router.put("/:id", updateScheme);
router.delete("/:id", deleteScheme);

export default router;
