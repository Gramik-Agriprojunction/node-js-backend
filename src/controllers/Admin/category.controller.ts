import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  create,
  update,
  findAll,
  allSubCategory,
  subCategoryCreate,
  subCategoryUpdate,
  allSubSubCategory,
  subSubCategoryCreate,
  subSubCategoryUpdate,
  updateCategoryStatus,
  updateSubCategoryStatus,
} from "../../services/category.service";

export const getCategory = async (req: Request, res: Response) => {
  const resData = await findAll(req.query);
  apiResponse(res, 200, resData, "Category lists");
};

export const createCategory = async (req: any, res: Response) => {
    req.body = { ...req.body, userId: req?.user?.userId };
  const resData = await create(req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const updateCategory = async (req: any, res: Response) => {
  const { id } = req.params;
  req.body = { ...req.body, userId: req?.user?.userId };
  const resData = await update(Number(id), req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const getSubCategory = async (req: Request, res: Response) => {
  const resData = await allSubCategory(req.query);
  apiResponse(res, 200, resData, "Sub category lists");
};

export const createSubCategory = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const resData = await subCategoryCreate(req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const updateSubCategory = async (req: any, res: Response) => {
  const { id } = req.params;
  req.body = { ...req.body, userId: req?.user?.userId };
  const resData = await subCategoryUpdate(Number(id), req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const getSubSubCategory = async (req: Request, res: Response) => {
  const resData = await allSubSubCategory(req.query);
  apiResponse(res, 200, resData, "Sub category lists");
};

export const createSubSubCategory = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const resData = await subSubCategoryCreate(req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const updateSubSubCategory = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const { id } = req.params;
  const resData = await subSubCategoryUpdate(Number(id), req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const updateCategoryStatusController = async (req: any, res: Response) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status ?? "")
    .trim()
    .toUpperCase();
  if (!id) return apiResponse(res, 400, null, "Invalid category id");
  if (!["ACTIVE", "INACTIVE"].includes(status)) {
    return apiResponse(res, 400, null, "status must be ACTIVE or INACTIVE");
  }
  const resData = await updateCategoryStatus(id, status as "ACTIVE" | "INACTIVE");
  return apiResponse(res, resData.statusCode, resData.data, resData.msg);
};

export const updateSubCategoryStatusController = async (
  req: any,
  res: Response,
) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status ?? "")
    .trim()
    .toUpperCase();
  if (!id) return apiResponse(res, 400, null, "Invalid sub-category id");
  if (!["ACTIVE", "INACTIVE"].includes(status)) {
    return apiResponse(res, 400, null, "status must be ACTIVE or INACTIVE");
  }
  const resData = await updateSubCategoryStatus(
    id,
    status as "ACTIVE" | "INACTIVE",
  );
  return apiResponse(res, resData.statusCode, resData.data, resData.msg);
};
