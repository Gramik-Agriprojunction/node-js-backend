import { Response } from "express";
import { apiResponse } from "../../config/helper";
import { createBroadcastNotification } from "../../services/broadcastNotification.service";

export const broadcastNotification = async (req: any, res: Response) => {
  try {
    const result = await createBroadcastNotification(req.body ?? {});
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

