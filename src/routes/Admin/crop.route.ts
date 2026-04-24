import { Router } from "express";
import * as CropController from "../../controllers/Admin/crop.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  createCropSchema,
  updateCropSchema,
} from "../../middleware/validations/crop.validation";
import { uploadFiles } from "../../config/uploadFile";

const uploadStagePopIcons = uploadFiles({
  fileType: "media",
  fieldName: "popIcon",
  maxCount: 50,
  isMultiple: true,
});
const router = Router();

router.get("/", CropController.getAll);
router.post("/", CropController.createCrop);

router.get("/stage-master", CropController.getCropCurrentStage);
router.post(
  "/stage-master",
  uploadStagePopIcons,
  CropController.stageMasterStore,
);
router.put(
  "/stage-master/update",
  uploadStagePopIcons,
  CropController.stageMasterUpdate,
);
router.patch("/reorder", CropController.reorderCropsController);
router.put("/:id", CropController.updateCrop);
router.patch("/:id/status", CropController.updateCropStatusController);

export default router;
