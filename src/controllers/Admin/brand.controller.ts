import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  create,
  update,
  findAll,
  updateBrandStatus,
} from "../../services/brand.service";

export const getBrand = async (req: Request, res: Response) => {
  const resData = await findAll(req.query);
  apiResponse(res, 200, resData, "Brand lists");
};

export const createBrand = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const resData = await create(req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const updateBrand = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const { id } = req.params;
  const resData = await update(Number(id), req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const updateBrandStatusController = async (req: any, res: Response) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status ?? "")
    .trim()
    .toUpperCase();

  if (!id) return apiResponse(res, 400, null, "Invalid brand id");
  if (!["ACTIVE", "INACTIVE"].includes(status)) {
    return apiResponse(res, 400, null, "status must be ACTIVE or INACTIVE");
  }

  const resData = await updateBrandStatus(id, status as "ACTIVE" | "INACTIVE");
  return apiResponse(res, resData.statusCode, resData.data, resData.msg);
};
