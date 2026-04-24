import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  findAllBusinessLocations,
  getBusinessLocationById,
  createBusinessLocation,
  updateBusinessLocation,
  deleteBusinessLocation,
} from "../../services/businessSetting.service";

export const listBusinessLocations = async (req: Request, res: Response) => {
  const result = await findAllBusinessLocations(req.query);
  apiResponse(res, 200, result, "Business location list");
};

export const detailBusinessLocation = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (Number.isNaN(id)) {
    return apiResponse(res, 400, null, "Invalid business location id");
  }
  const result = await getBusinessLocationById(id);
  return apiResponse(res, result.statusCode, result.data, result.msg);
};

export const createBusinessLocationController = async (
  req: Request,
  res: Response,
) => {
  const result = await createBusinessLocation(req.body);
  return apiResponse(res, result.statusCode, result.data, result.msg);
};

export const updateBusinessLocationController = async (
  req: Request,
  res: Response,
) => {
  const id = Number(req.params.id);
  if (Number.isNaN(id)) {
    return apiResponse(res, 400, null, "Invalid business location id");
  }
  const result = await updateBusinessLocation(id, req.body);
  return apiResponse(res, 200, "result.data", " result.msg");
};

export const deleteBusinessLocationController = async (
  req: Request,
  res: Response,
) => {
  const id = Number(req.params.id);
  if (Number.isNaN(id)) {
    return apiResponse(res, 400, null, "Invalid business location id");
  }
  const result = await deleteBusinessLocation(id);
  return apiResponse(res, result.statusCode, result.data, result.msg);
};
