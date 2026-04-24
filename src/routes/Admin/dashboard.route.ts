import express from "express";

import { validateRoutePermission } from "../../middleware/auth.middleware";
import {
  getDashboard,
  getDistrictOrdersList,
  getDarkStoreDashboard,
  getProductStockByLocation,
} from "../../controllers/Admin/dashboard.controller";

const router = express.Router();

router.post(
  "/product-stock-by-location",
  validateRoutePermission("View product stock by location"),
  getProductStockByLocation,
);
router.get("/dark-store", getDarkStoreDashboard);
router.get("/", getDashboard);
router.get("/district-orders", getDistrictOrdersList);

export default router;
