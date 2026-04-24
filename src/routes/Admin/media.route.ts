const { uploadFiles } = require("../../config/uploadFile");
import * as mediaController from "../../controllers/Admin/media.controller";
import { Router } from "express";
const router = Router();
router.get("/", mediaController.list);
router.post(
  "/create",
  uploadFiles("media", "file", 12, true),
  mediaController.store,
);
router.post("/delete-multiple-image", mediaController.softDeleteMultiple);

export default router;
