import { Request, Response } from "express";
import { apiResponse } from "../../../config/helper";
import {
  getDistrictsByStateService,
  getPincodesByStateDistrictService,
} from "../../../services/admin/district/district.service";

const parsePositiveInt = (raw: unknown): number | null => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
};

export const getDistrictsByStateController = async (
  req: Request,
  res: Response,
) => {
  const stateId = parsePositiveInt(req.query?.state_id ?? req.query?.stateId);
  if (!stateId) {
    return apiResponse(res, 400, null, "Valid state_id is required");
  }

  const result = await getDistrictsByStateService(stateId);
  return apiResponse(res, result.statusCode, result.data, result.msg);
};

export const getPincodesByStateDistrictController = async (
  req: Request,
  res: Response,
) => {
  const stateId = parsePositiveInt(req.query?.state_id ?? req.query?.stateId);
  const districtId = parsePositiveInt(
    req.query?.district_id ?? req.query?.districtId,
  );

  if (!stateId) {
    return apiResponse(res, 400, null, "Valid state_id is required");
  }
  if (!districtId) {
    return apiResponse(res, 400, null, "Valid district_id is required");
  }

  const result = await getPincodesByStateDistrictService(stateId, districtId);
  return apiResponse(res, result.statusCode, result.data, result.msg);
};
