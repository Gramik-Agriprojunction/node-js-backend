import { Router } from "express";
import { upsertPaymentMethod } from "../controllers/App/paymentMethod.controller";
import { authenticate } from "../middleware/auth.middleware";

const router = Router();

//router.use(authenticate);

// Create or update payment method
router.post("/create-or-update", upsertPaymentMethod);

export default router;
