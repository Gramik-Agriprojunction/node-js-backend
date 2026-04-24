import { Request, Response } from "express";
import * as CropService from "../../services/crop.service";
import { apiResponse } from "../../config/helper";

export const getAll = async (req: any, res: Response) => {
  try {
    const result = await CropService.findAll(req.query);
    apiResponse(res, 200, result, "Crop lists");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const createCrop = async (req: any, res: Response) => {
  try {
    req.body = { ...req.body, userId: req?.user?.userId };
    const result = await CropService.create(req.body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateCrop = async (req: any, res: Response) => {
  try {
        req.body = { ...req.body, userId: req?.user?.userId };
    const result = await CropService.update(Number(req.params.id), req.body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const getCropCurrentStage = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.query.userId
      ? parseInt(req.query.userId as string)
      : undefined;
    const cropId = req.query.cropId
      ? parseInt(req.query.cropId as string)
      : undefined;
    const varietyId = req.query.varietyId
      ? parseInt(req.query.varietyId as string)
      : undefined;
    const sowingDate = req.query.sowingDate as string | undefined;
    if (sowingDate) {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRegex.test(sowingDate)) {
        apiResponse(res, 400, null, "sowingDate must be in YYYY-MM-DD format");
      }
    }

    const result = await CropService.getCropCurrentStage(
      userId,
      cropId,
      varietyId,
      sowingDate,
    );
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const stageMasterStore = async (req: any, res: Response) => {
  try {
    const uploadedPopIcons =
      req?.uploadedFilesByField?.popIcon ?? req?.uploadedFiles ?? [];

    const body = { ...(req.body ?? {}) };
    if (typeof body.stages === "string") {
      try {
        body.stages = JSON.parse(body.stages);
      } catch (error) {
        return apiResponse(res, 400, null, "Invalid stages JSON format");
      }
    }

    if (!Array.isArray(body.stages)) {
      return apiResponse(res, 400, null, "stages must be an array");
    }

    const parsedCropId = Number(body.cropId);
    const hasVarietyId =
      body.varietyId !== undefined &&
      body.varietyId !== null &&
      String(body.varietyId).trim() !== "";
    const parsedVarietyId = hasVarietyId ? Number(body.varietyId) : undefined;

    if (!Number.isFinite(parsedCropId)) {
      return apiResponse(res, 400, null, "cropId must be a valid number");
    }
    if (hasVarietyId && !Number.isFinite(parsedVarietyId)) {
      return apiResponse(res, 400, null, "varietyId must be a valid number");
    }

    const normalizedBody = {
      cropId: parsedCropId,
      varietyId: parsedVarietyId,
      stages: body.stages.map((stage: any, index: number) => ({
        ...stage,
        popIcon:
          uploadedPopIcons[index] ??
          (stage?.popIcon !== undefined && stage?.popIcon !== null
            ? stage.popIcon
            : null),
      })),
    };

    const result = await CropService.createCropStageMaster(normalizedBody);
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const stageMasterUpdate = async (req: any, res: Response) => {
  try {
    const uploadedPopIcons =
      req?.uploadedFilesByField?.popIcon ?? req?.uploadedFiles ?? [];

    const body = { ...(req.body ?? {}) };

    if (typeof body.stages === "string") {
      try {
        body.stages = JSON.parse(body.stages);
      } catch {
        return apiResponse(res, 400, null, "Invalid stages JSON format");
      }
    }

    if (!Array.isArray(body.stages)) {
      return apiResponse(res, 400, null, "stages must be an array");
    }

    const parsedCropId = Number(body.cropId);
    const hasVarietyId =
      body.varietyId !== undefined &&
      body.varietyId !== null &&
      String(body.varietyId).trim() !== "";
    const parsedVarietyId = hasVarietyId ? Number(body.varietyId) : undefined;

    if (!Number.isFinite(parsedCropId)) {
      return apiResponse(res, 400, null, "cropId must be a valid number");
    }
    if (hasVarietyId && !Number.isFinite(parsedVarietyId)) {
      return apiResponse(res, 400, null, "varietyId must be a valid number");
    }

    const normalizedBody = {
      cropId: parsedCropId,
      varietyId: parsedVarietyId,
      stages: body.stages.map((stage: any, index: number) => ({
        ...stage,
        popIcon:
          uploadedPopIcons[index] ??
          (stage?.popIcon !== undefined && stage?.popIcon !== null
            ? stage.popIcon
            : null),
      })),
    };

    const result = await CropService.updateCropStageMaster(normalizedBody);
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateCropStatusController = async (req: any, res: Response) => {
  try {
    const id = Number(req.params.id);
    const status = String(req.body?.status ?? "")
      .trim()
      .toUpperCase();
    if (!id) return apiResponse(res, 400, null, "Invalid crop id");
    if (!["ACTIVE", "INACTIVE"].includes(status)) {
      return apiResponse(res, 400, null, "status must be ACTIVE or INACTIVE");
    }
    const result = await CropService.updateCropStatus(
      id,
      status as "ACTIVE" | "INACTIVE",
    );
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const reorderCropsController = async (req: any, res: Response) => {
  try {
    const orderedIdsRaw = req.body?.orderedIds;
    if (!Array.isArray(orderedIdsRaw)) {
      return apiResponse(res, 400, null, "orderedIds must be an array");
    }
    const orderedIds = orderedIdsRaw
      .map((id: unknown) => Number(id))
      .filter((id: number) => Number.isInteger(id) && id > 0);

    const result = await CropService.reorderCrops(orderedIds);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch {
    return apiResponse(res, 500, null, "Internal server error");
  }
};
