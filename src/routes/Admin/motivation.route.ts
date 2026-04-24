import { Router } from "express";
import { Request, Response, NextFunction } from "express";
import { validate } from "../../middleware/validations/validate.middleware";
import { upsertMotivationSchema } from "../../middleware/validations/motivation.validation";
import { uploadFiles } from "../../config/uploadFile";
import {
  deleteMotivationController,
  listMotivationController,
  upsertMotivationController,
} from "../../controllers/Admin/motivation.controller";

const router = Router();

const hydrateMotivationFileUrls = (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  const filesByField = req.uploadedFilesByField ?? {};
  const imageFromFile = filesByField.image?.[0];
  const iconFromFile = filesByField.icon?.[0];

  req.body = {
    ...(req.body ?? {}),
    ...(imageFromFile ? { image: imageFromFile } : {}),
    ...(iconFromFile ? { icon: iconFromFile } : {}),
  };
  next();
};

router.get("/", listMotivationController);
router.post(
  "/",
  uploadFiles({
    fileType: "motivation",
    fieldName: "image",
    alternateFieldNames: ["icon"],
    maxCount: 1,
    isMultiple: true,
    isRequired: false,
  }),
  hydrateMotivationFileUrls,
  validate(upsertMotivationSchema),
  upsertMotivationController,
);
router.delete("/:id", deleteMotivationController);

export default router;
