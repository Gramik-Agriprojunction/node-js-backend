import { Router } from "express";
import authRoutes from "./Frontend/auth.routes";
import adminRoutes from "./Admin/admin.route";
import appRoutes from "./app.route";
import lmdRoutes from "./Lmd/lmd.route";
import ekartWebhooksRoutes from "./ekart/webhooks.route";
import { ivrCallLogController } from "../controllers/ivrCallLog.controller";

const router = Router();
router.use("/", appRoutes);
router.use("/auth", authRoutes);
/** Webhook: no auth (same as Laravel Route::post('/ivr-call-log', ...)) */
router.post("/webhooks/ivr-call-log", ivrCallLogController);
router.use("/webhooks/ekart", ekartWebhooksRoutes);
router.use("/admin", adminRoutes);
router.use("/lmd", lmdRoutes);

export default router;
