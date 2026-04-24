import { Response } from "express";
import { apiResponse } from "../../config/helper";
import { getTotalSalesService } from "../../services/peerPartner/totalSales.service";

export const getTotalSales = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const result = await getTotalSalesService(Number(userId), {
      period: req.query?.period,
      startDate: req.query?.startDate,
      endDate: req.query?.endDate,
    });
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

