import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  createAdminCampaignService,
  getAdminCampaignsService,
  uploadLocationCampaignNumbersService,
} from "../../services/adminCampaign.service";

export const createCampaignController = async (req: Request, res: Response) => {
  try {
    const result = await createAdminCampaignService(req.body);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(
      res,
      500,
      null,
      error?.message || "Internal server error",
    );
  }
};

export const getCampaignsController = async (req: Request, res: Response) => {
  try {
    const result = await getAdminCampaignsService(req.query);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(
      res,
      500,
      null,
      error?.message || "Internal server error",
    );
  }
};

export const uploadCampaignNumbersController = async (
  req: Request,
  res: Response,
) => {
  try {
    const campaignId = Number(req.params.id);
    if (!campaignId || Number.isNaN(campaignId)) {
      return apiResponse(res, 400, null, "Invalid campaign id");
    }

    const result = await uploadLocationCampaignNumbersService(campaignId);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(
      res,
      500,
      null,
      error?.message || "Internal server error",
    );
  }
};
