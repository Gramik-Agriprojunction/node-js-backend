import { Router } from "express";
import multer from "multer";
import * as cropAnalysisController from "../controllers/App/cropAnalysis.controller";
import { authMiddleware } from "../middleware/auth";

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

router.post(
  "/store",
  authMiddleware,
  upload.single("image"),
  cropAnalysisController.storeCropAnalysisMessage,
);
router.get("/list", authMiddleware, cropAnalysisController.listCropAnalysisConversation);
router.get(
  "/recommended-products",
  authMiddleware,
  cropAnalysisController.listCropAnalysisProductsOfDisease,
);

export default router;
