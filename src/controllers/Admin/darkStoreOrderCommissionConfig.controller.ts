import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  getDarkStoreOrderCommissionConfigService,
  upsertDarkStoreOrderCommissionConfigService,
} from "../../services/admin/darkStoreOrderCommissionConfig.service";

export const getDarkStoreOrderCommissionConfig = async (
  _req: Request,
  res: Response,
) => {
  const result = await getDarkStoreOrderCommissionConfigService();
  return apiResponse(res, result.statusCode, result.data, result.msg);
};

export const upsertDarkStoreOrderCommissionConfig = async (
  req: Request,
  res: Response,
) => {
  const body = req.body as {
    growerCommissionPercent: number;
    directOrderCommissionPercent: number;
  };
  const result = await upsertDarkStoreOrderCommissionConfigService(body);
  return apiResponse(res, result.statusCode, result.data, result.msg);
};
