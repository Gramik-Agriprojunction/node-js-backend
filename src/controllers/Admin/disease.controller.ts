import { Request, Response } from "express";
import { prisma } from "../../prisma";
import { apiResponse } from "../../config/helper";
import {
  create,
  update,
  deleteDisease,
  findAll,
  updateDiseaseStatus,
} from "../../services/disease.service";

export const getDiseaseList = async (req: Request, res: Response) => {
  try {
    const resData = await findAll(req?.query);
    apiResponse(res, 200, resData, "Disease list");
  } catch (error) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

export const createDisease = async (req: Request, res: Response) => {
  try {
    const createdBy = Number(req?.user?.userId || 0);
    const resData = await create({ ...req.body, createdBy });
    apiResponse(res, resData.statusCode, resData.data, resData.msg);
  } catch (error) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateDisease = async (req: Request, res: Response) => {
  try {
    const createdBy = Number(req?.user?.userId || 0);
    const resData = await update(Number(req.params.id), {
      ...req.body,
      createdBy,
    });
    apiResponse(res, resData.statusCode, resData.data, resData.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const diseaseDelete = async (req: Request, res: Response) => {
  try {
    const resData = await deleteDisease(Number(req?.params?.id));
    apiResponse(res, resData.statusCode, resData.data, resData.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateDiseaseStatusController = async (
  req: Request,
  res: Response,
) => {
  try {
    const id = Number(req.params.id);
    const status = String((req as any).body?.status ?? "")
      .trim()
      .toUpperCase();
    if (!id) return apiResponse(res, 400, null, "Invalid disease id");
    if (!["ACTIVE", "INACTIVE"].includes(status)) {
      return apiResponse(res, 400, null, "status must be ACTIVE or INACTIVE");
    }

    const resData = await updateDiseaseStatus(id, status as "ACTIVE" | "INACTIVE");
    return apiResponse(res, resData.statusCode, resData.data, resData.msg);
  } catch {
    return apiResponse(res, 500, null, "Internal server error");
  }
};
