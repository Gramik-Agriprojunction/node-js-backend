import { Response } from "express";
import {
  createMeetingService,
  getMeetingListService,
  getAllMeetingListService,
  getMeetingDropdownDataService,
} from "../../services/peerPartner/meeting.service";
import { apiResponse } from "../../config/helper";
import { CreateMeetingBody } from "../../middleware/validations/meeting.validation";

export const getMeetingList = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }
    const { page, limit, startDate, endDate } = req.query;
    const result = await getMeetingListService(Number(userId), {
      page: Number(page),
      limit: Number(limit),
      startDate:
        startDate != null && String(startDate).trim() !== ""
          ? String(startDate)
          : undefined,
      endDate:
        endDate != null && String(endDate).trim() !== ""
          ? String(endDate)
          : undefined,
    });
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const createMeeting = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }
    const body = { ...req.body } as CreateMeetingBody;
    if (req.uploadedFiles && req.uploadedFiles.length > 0) {
      body.meetingImages = req.uploadedFiles as string[];
    }
    if (typeof body.farmerCrops === "string") {
      try {
        body.farmerCrops = JSON.parse(body.farmerCrops as unknown as string);
      } catch {
        body.farmerCrops = [];
      }
    }
    if (typeof body.farmers === "string") {
      try {
        body.farmers = JSON.parse(body.farmers as unknown as string);
      } catch {
        body.farmers = [];
      }
    }
    if (typeof body.farmerIds === "string") {
      try {
        body.farmerIds = JSON.parse(body.farmerIds as unknown as string);
      } catch {
        body.farmerIds = [];
      }
    }
    const result = await createMeetingService(body, Number(userId));
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getAllMeetingList = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const { page, limit } = req.query;
    const result = await getAllMeetingListService({
      page: Number(page),
      limit: Number(limit),
    });
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getMeetingDropdown = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const userId = req?.user?.userId;
    const result = await getMeetingDropdownDataService(Number(userId));
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};
