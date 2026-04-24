import { Router } from "express";
import * as notificationController from "../controllers/App/notification.controller";
import { authMiddleware } from "../middleware/auth";

const router = Router();

router.get("/", authMiddleware, notificationController.list);
router.post("/reminder", authMiddleware, notificationController.Reminder);

export default router;
