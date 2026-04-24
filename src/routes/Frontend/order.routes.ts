import { Router } from "express";
import {
  orderCalculate,
  createOrder,
  checkoutDirect,
  getOrders,
  getOrdersByUserId,
  getOrderDetails,
  getDarkStoreOrders,
  getDarkStoreOrderDetails,
  updateDarkStoreOrderStatus,
  createDarkStoreWalkInOrder,
  updateStatus,
  getPaymentInfo,
  getCancelReasons,
} from "../../controllers/App/order.controller";
import { authenticate } from "../../middleware/auth.middleware";

const router = Router();
router.get("/cancel-reasons", getCancelReasons);
router.use(authenticate);

router.get("/dark-store-order-list", getDarkStoreOrders);
router.get("/dark-store-order-details/:id", getDarkStoreOrderDetails);
router.put("/dark-store-order-update-status", updateDarkStoreOrderStatus);
router.post("/dark-store/counter-sale", createDarkStoreWalkInOrder);

router.get("/list", getOrders);
router.get("/list-by-user", getOrdersByUserId);
router.get("/detail/:id", getOrderDetails);
router.post("/calculate", orderCalculate);
router.post("/direct-place", checkoutDirect);
router.post("/place", createOrder);
router.post("/payment-info", getPaymentInfo);
router.put("/update-status", updateStatus);


export default router;

