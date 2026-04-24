import { Router } from "express";
import * as couponController from "../../controllers/App/coupon.controller";
import { authenticate } from "../../middleware/auth.middleware";

const router = Router();

router.use(authenticate);

router.get("/", couponController.getCoupons);
router.post("/apply", couponController.applyCoupon);
router.put("/remove", couponController.removeCoupon);

export default router;

