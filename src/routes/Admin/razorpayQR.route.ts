import { Router } from "express";

import {
  createPaymentLink,
  refreshPaymentLink,
  //   getPaymentLinkPayments,
  //   cancelPaymentLink,
  paymentWebhook,
} from "../../controllers/Admin/razorpayQR.controller";

const router = Router();

router.post("/webhook", paymentWebhook);
router.post("/create", createPaymentLink);
router.post("/refresh/:orderId", refreshPaymentLink);
// router.get("/:linkId/payments", getPaymentLinkPayments);
// router.delete("/:linkId", cancelPaymentLink);

export default router;
