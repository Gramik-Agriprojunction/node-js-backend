import express from "express";
import {
  getDiseaseList,
  createDisease,
  updateDisease,
  diseaseDelete,
  updateDiseaseStatusController,
} from "../../controllers/Admin/disease.controller";
import { validateRoutePermission } from "../../middleware/auth.middleware";

import { diseaseValidation } from "../../middleware/validations/disease.validation";

const diseaseRouter = express.Router();

diseaseRouter.get(
  "/",
  //validateRoutePermission("View disease list"),
  getDiseaseList,
);
diseaseRouter.post(
  "/",
  diseaseValidation,
  //validateRoutePermission("Create new disease"),
  createDisease,
);
diseaseRouter.put(
  "/:id",
  diseaseValidation,
  //validateRoutePermission("Update disease"),
  updateDisease,
);
diseaseRouter.patch("/:id/status", updateDiseaseStatusController);
diseaseRouter.delete(
  "/:id",
  //validateRoutePermission("Delete disease"),
  diseaseDelete,
);

export default diseaseRouter;
