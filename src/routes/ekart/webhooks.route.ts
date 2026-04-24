import { Router } from "express";
import { ekartTrackUpdatedWebhook } from "../../controllers/ekart/ekartWebhook.controller";

const router = Router();

router.post("/track-updated", ekartTrackUpdatedWebhook);

export default router;
