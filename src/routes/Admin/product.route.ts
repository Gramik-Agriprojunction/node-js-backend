import { Router } from "express";
import {
  getAll,
  createProduct,
  updateProduct,
  createVariantInventory,
  getVariantInventory,
  getOdooWarehouseList,
  updateProductStatus,
} from "../../controllers/Admin/product.controller";
import { getDetail } from "../../controllers/Admin/product.controller";
const router = Router();

router.get("/", getAll);
router.get("/odoo/warehouses", getOdooWarehouseList);
router.get("/variant-inventory", getVariantInventory);
router.get("/:id", getDetail);
router.post("/", createProduct);
router.put("/:id", updateProduct);
router.patch("/:id/status", updateProductStatus);
router.post("/variant-inventory", createVariantInventory);
export default router;
