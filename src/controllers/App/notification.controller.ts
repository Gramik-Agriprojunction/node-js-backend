import { Request, Response } from "express";
import * as notificationService from "../../services/notification.service";
import { apiResponse } from "../../config/helper";

export const list = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;

    if (!userId) {
      return apiResponse(res, 401, null, "Authorization required");
    }

    const result = await notificationService.getUserNotifications(
      userId,
      req.query,
    );

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const Reminder = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;

    if (!userId) {
      return apiResponse(res, 401, null, "Authorization required");
    }

    // const result = await notificationService.getUserNotifications(userId, req.query);

    return apiResponse(res, 200, null, 'Reminder Added Successfully');
  } catch (error) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

