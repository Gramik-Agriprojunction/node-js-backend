import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  deleteMotivation,
  listMotivations,
  upsertMotivation,
} from "../../services/motivation.service";

export const listMotivationController = async (
  req: Request,
  res: Response,
) => {
  const result = await listMotivations(req.query);
  return apiResponse(res, result.statusCode, result.data, result.msg);
};

export const upsertMotivationController = async (
  req: any,
  res: Response,
) => {
  const result = await upsertMotivation({
    ...req.body,
    userId: Number(req?.user?.userId),
  });
  return apiResponse(res, result.statusCode, result.data, result.msg);
};

export const deleteMotivationController = async (
  req: Request,
  res: Response,
) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    return apiResponse(res, 400, null, "Valid id is required");
  }

  const result = await deleteMotivation(id);
  return apiResponse(res, result.statusCode, result.data, result.msg);
};
