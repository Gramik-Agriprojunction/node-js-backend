import { Router } from "express";
import * as wishlistController from "../controllers/App/wishlist.controller";
import { authMiddleware } from "../middleware/auth";

const router = Router();

router.post("/toggle", authMiddleware, wishlistController.toggle);
router.get("/", authMiddleware, wishlistController.list);

export default router;

