import { Router } from "express";
import * as cartController from "../../controllers/App/cart.controller";
import { authMiddleware } from "../../middleware/auth";

const router = Router();

router.post("/add", authMiddleware, cartController.addToCart);
router.get("/", authMiddleware, cartController.getCart);
router.put("/update-quantity", authMiddleware, cartController.updateCartItem);
router.get("/remove-cart-item/:id", authMiddleware, cartController.removeCartItem);

export default router;

