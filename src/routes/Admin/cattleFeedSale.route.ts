import { Router } from "express";
import {
  createCattleFeedSaleController,
  listCattleFeedSalesController,
} from "../../controllers/Admin/cattleFeedSale.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import { createCattleFeedSaleBodySchema } from "../../middleware/validations/cattleFeedSale.validation";

const router = Router();

router.post(
  "/",
  validate(createCattleFeedSaleBodySchema),
  createCattleFeedSaleController,
);
router.get("/", listCattleFeedSalesController);
/** Same list as `GET /` — explicit path for admin UI. */
router.get("/list", listCattleFeedSalesController);

export default router;
