import { Router } from "express";
import {
  getAllCoupons,
  createCoupon,
  validateCoupon,
  getCouponById,
  updateCoupon,
  deleteCoupon,
} from "../../controllers/Admin/couponCode.controller";

const router = Router();

router.get("/validate", validateCoupon);
router.get("/", getAllCoupons);
router.post("/", createCoupon);
router.get("/:id", getCouponById);
router.put("/:id", updateCoupon);
router.delete("/:id", deleteCoupon);

export default router;
