// routes/shipping/shippingCharge.routes.ts

import { Router } from "express";
import {
  getAllShippingCharges,
  createShippingCharge,
  resolveShippingCharge,
  getShippingChargeById,
  updateShippingCharge,
  deleteShippingCharge,
} from "../../controllers/Admin/shipping.controller";

const router = Router();
router.get("/resolve", resolveShippingCharge);
router.get("/", getAllShippingCharges);
router.post("/", createShippingCharge);
router.get("/:id", getShippingChargeById);
router.put("/:id", updateShippingCharge);
router.delete("/:id", deleteShippingCharge);

export default router;
