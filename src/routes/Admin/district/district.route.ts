import { Router } from "express";
import {
  getDistrictsByStateController,
  getPincodesByStateDistrictController,
} from "../../../controllers/Admin/district/district.controller";

const router = Router();

/** GET /admin/district/by-state?state_id= */
router.get("/by-state", getDistrictsByStateController);

/** GET /admin/district/pincodes?state_id=&district_id= */
router.get("/pincodes", getPincodesByStateDistrictController);

export default router;
