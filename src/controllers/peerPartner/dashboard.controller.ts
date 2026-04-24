import { Response } from "express";
import {
  getDashboardService,
  getConnectionTargetsDashboardService,
} from "../../services/peerPartner/dashboard.service";
import { apiResponse } from "../../config/helper";

export const getDashboard = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }
    const result = await getDashboardService(Number(userId));
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getConnectionTargets = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const connectionId = Number(req.query?.connection_id);
    const result = await getConnectionTargetsDashboardService(
      Number(userId),
      connectionId,
    );
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (_error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};
