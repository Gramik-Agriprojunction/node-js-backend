import { Router } from "express";
import {
  createFaqController,
  deleteFaqController,
  getAllFaqsController,
  getFaqByIdController,
  updateFaqController,
  createQuestionAnswerController,
  getAllQuestionAnswerController,
  updateQuestionAnswerController,
  deleteQuestionAnswerController,
} from "../../controllers/Admin/faq.controller";

const router = Router();

router.post("/", createFaqController);
router.get("/", getAllFaqsController);
router.get("/:id", getFaqByIdController);
router.put("/:id", updateFaqController);
router.delete("/:id", deleteFaqController);

router.post("/question-answer", createQuestionAnswerController);
router.get("/question-answer", getAllQuestionAnswerController);
router.put("/question-answer/:id", updateQuestionAnswerController);
router.delete("/question-answer/:id", deleteQuestionAnswerController);

export default router;
