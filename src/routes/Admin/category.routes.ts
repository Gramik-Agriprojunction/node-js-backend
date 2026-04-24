import { Router } from "express";
import {
  createCategory,
  getCategory,
  updateCategory,
  createSubCategory,
  getSubCategory,
  updateSubCategory,
  createSubSubCategory,
  getSubSubCategory,
  updateSubSubCategory,
  updateCategoryStatusController,
  updateSubCategoryStatusController,
} from "../../controllers/Admin/category.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  createCategorySchema,
  updateCategorySchema,
} from "../../middleware/validations/category.validation";

import {
  createSubCategorySchema,
  updateSubCategorySchema,
} from "../../middleware/validations/subCategory.validation";

import {
  createSubSubCategorySchema,
  updateSubSubCategorySchema,
} from "../../middleware/validations/subSubCategory.validation";

const router = Router();

router.get("/", getCategory);
router.post("/", validate(createCategorySchema), createCategory);
router.put("/:id", validate(updateCategorySchema), updateCategory);
router.patch("/:id/status", updateCategoryStatusController);

router.get("/sub-category/", getSubCategory);
router.post(
  "/sub-category/",
  validate(createSubCategorySchema),
  createSubCategory,
);
router.put(
  "/sub-category/:id",
  validate(updateSubCategorySchema),
  updateSubCategory,
);
router.patch("/sub-category/:id/status", updateSubCategoryStatusController);

router.get("/sub-sub-category/", getSubSubCategory);
router.post(
  "/sub-sub-category/",
  validate(createSubSubCategorySchema),
  createSubSubCategory,
);
router.put(
  "/sub-sub-category/:id",
  validate(updateSubSubCategorySchema),
  updateSubSubCategory,
);

export default router;
