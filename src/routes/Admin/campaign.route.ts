import { Router } from "express";
import {
  createCampaignController,
  getCampaignsController,
  uploadCampaignNumbersController,
} from "../../controllers/Admin/campaign.controller";

const router = Router();

router.get("/", getCampaignsController);
router.post("/", createCampaignController);
router.post("/:id/upload-numbers", uploadCampaignNumbersController);

export default router;
