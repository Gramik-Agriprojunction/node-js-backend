import { Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  addLandTreatmentObservationService,
  createOrUpdateLandTreatmentService,
  getLandTreatmentListService,
} from "../../services/peerPartner/landTreatment.service";
import {
  AddLandTreatmentObservationBody,
  CreateOrUpdateLandTreatmentBody,
} from "../../middleware/validations/landTreatment.validation";

export const createOrUpdateLandTreatment = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const body = { ...req.body } as CreateOrUpdateLandTreatmentBody;
    const initialLandImages = (req.uploadedFiles || []) as string[];

    const result = await createOrUpdateLandTreatmentService(
      Number(userId),
      body,
      initialLandImages,
    );
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const addObservation = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const landTreatmentId = Number(req.params.id);
    if (!landTreatmentId || Number.isNaN(landTreatmentId)) {
      apiResponse(res, 400, null, "Invalid land treatment id");
      return;
    }

    const body = { ...req.body } as AddLandTreatmentObservationBody;
    const observationImages = (req.uploadedFiles || []) as string[];

    const result = await addLandTreatmentObservationService(
      Number(userId),
      landTreatmentId,
      body,
      observationImages,
    );
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getLandTreatmentList = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }
    const { page, limit } = req.query;
    const result = await getLandTreatmentListService(Number(userId), {
      page: Number(page),
      limit: Number(limit),
    });
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

