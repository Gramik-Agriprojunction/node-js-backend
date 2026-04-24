import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  createCattleFeedSaleService,
  listCattleFeedSalesService,
} from "../../services/admin/cattleFeedSale.service";

export const createCattleFeedSaleController = async (
  req: Request,
  res: Response,
) => {
  const adminId = req.user?.userId;
  const result = await createCattleFeedSaleService(req.body, adminId);
  return apiResponse(res, result.statusCode, result.data, result.msg);
};

export const listCattleFeedSalesController = async (
  req: Request,
  res: Response,
) => {
  const result = await listCattleFeedSalesService(
    req.query as { page?: string; limit?: string; user_id?: string },
  );
  return apiResponse(res, result.statusCode, result.data, result.msg);
};
