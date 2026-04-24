import { Router } from "express";
import {
  fetchAllFeedForAdmin,
  deleteFeedFromAdmin,
} from "../../controllers/App/feed.controller";

import {
  fetchAllKranti,
  fetchAllCartList,
} from "../../controllers/Admin/activity.controller";

const router = Router();

router.get("/feed-list", fetchAllFeedForAdmin);
router.get("/kranti", fetchAllKranti);
router.get("/cart-list", fetchAllCartList);
router.delete("/feed-delete/:id", deleteFeedFromAdmin);

export default router;
