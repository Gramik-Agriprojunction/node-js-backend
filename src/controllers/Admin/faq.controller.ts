import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  createFaq,
  deleteFaq,
  getAllFaqs,
  getFaqById,
  updateFaq,
  createQuestionAnswer,
  getAllQuestionAnswer,
  updateQuestionAnswer,
  deleteQuestionAnswer,
} from "../../services/faq.service";

export const createFaqController = async (req: Request, res: Response) => {
  try {
    const resData = await createFaq(req.body);
    return apiResponse(res, 201, resData, "FAQ created successfully");
  } catch (error) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getAllFaqsController = async (req: Request, res: Response) => {
  try {
    const resData = await getAllFaqs(req.query);
    return apiResponse(res, 200, resData, "FAQ list");
  } catch (error) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getFaqByIdController = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);

    if (isNaN(id)) {
      return apiResponse(res, 400, null, "Invalid ID");
    }

    const resData = await getFaqById(id);
    return apiResponse(res, 200, resData, "FAQ fetched successfully");
  } catch (error: any) {
        if (error.message === "FAQ not found") {
      return apiResponse(res, 404, null, "FAQ not found");
    }
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateFaqController = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);

    if (isNaN(id)) {
      return apiResponse(res, 400, null, "Invalid ID");
    }

    const resData = await updateFaq(id, req.body);
    return apiResponse(res, 200, resData, "FAQ updated successfully");
  } catch (error: any) {
        if (error.message === "FAQ not found") {
      return apiResponse(res, 404, null, "FAQ not found");
    }
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const deleteFaqController = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);

    if (isNaN(id)) {
      return apiResponse(res, 400, null, "Invalid ID");
    }

    const resData = await deleteFaq(id);
    return apiResponse(res, 200, resData, "FAQ deleted successfully");
  } catch (error: any) {
        if (error.message === "FAQ not found") {
      return apiResponse(res, 404, null, "FAQ not found");
    }
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const createQuestionAnswerController = async (
  req: Request,
  res: Response,
) => {
  try {
    const resData = await createQuestionAnswer(req.body);
    return apiResponse(res, 201, resData, "FAQ created successfully");
  } catch (error) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getAllQuestionAnswerController = async (
  req: Request,
  res: Response,
) => {
  try {
    const resData = await getAllQuestionAnswer(req.query);
    return apiResponse(res, 200, resData, "FAQ list");
  } catch (error) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateQuestionAnswerController = async (
  req: Request,
  res: Response,
) => {
  try {
    const id = Number(req.params.id);

    if (isNaN(id)) {
      return apiResponse(res, 400, null, "Invalid ID");
    }

    const resData = await updateQuestionAnswer(id, req.body);
    return apiResponse(res, 200, resData, "FAQ updated successfully");
  } catch (error: any) {
        if (error.message === "FAQ not found") {
      return apiResponse(res, 404, null, "FAQ not found");
    }
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const deleteQuestionAnswerController = async (
  req: Request,
  res: Response,
) => {
  try {
    const id = Number(req.params.id);

    if (isNaN(id)) {
      return apiResponse(res, 400, null, "Invalid ID");
    }

    const resData = await deleteQuestionAnswer(id);
    return apiResponse(res, 200, resData, "FAQ deleted successfully");
  } catch (error: any) {
        if (error.message === "FAQ not found") {
      return apiResponse(res, 404, null, "FAQ not found");
    }
    return apiResponse(res, 500, null, "Internal server error");
  }
};
