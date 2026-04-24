import { Router } from "express";
import * as lmdController from "../../../controllers/Admin/lmd/lmd.controller";

const router = Router();

// Admin LMD dashboard (counts + orders + all assigned LMD list)
router.get("/dashboard", lmdController.getLmdDashboard);
router.get("/order-detail/:id", lmdController.getLmdOrderDetail);
router.get("/settlements", lmdController.deliveryLedgerSettlement);
router.get("/settlement-list", lmdController.deliveryLedgerSettlementData);
router.get("/deliveries", lmdController.deliveryOverview);
router.get("/deliveries-list", lmdController.deliveryOrdersList);
router.post("/update-settlement-status", lmdController.updateSettlementStatus);

export default router;

