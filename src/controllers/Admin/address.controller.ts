import { Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  getAddresses,
  deleteAddress,
  updateAddress,
  createAddress,
  stateGetList,
} from "../../services/address.service";

const toOptionalNumber = (value: any) => {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

export const addressGet = async (req: any, res: Response) => {
  try {
    const { user_id, userId, ...restQuery } = req.query ?? {};
    const queryParams = {
      ...restQuery,
      ...(user_id || userId ? { userId: Number(user_id ?? userId) } : {}),
    };

    const addresses = await getAddresses(queryParams);
    return apiResponse(res, 200, addresses, "Addresses fetched successfully");
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const addressCreate = async (req: any, res: Response) => {
  try {
    const { user_id, userId, lat, long, lng, latitude, longitude, ...rest } =
      req.body ?? {};
    const finalUserId = Number(user_id ?? userId);
    const normalizedLat = toOptionalNumber(lat ?? latitude);
    const normalizedLong = toOptionalNumber(long ?? lng ?? longitude);

    if (!finalUserId) {
      return apiResponse(res, 400, null, "User ID is required in body");
    }

    const payload = {
      ...rest,
      userId: finalUserId,
      ...(normalizedLat !== undefined ? { lat: normalizedLat } : {}),
      ...(normalizedLong !== undefined ? { long: normalizedLong } : {}),
      // Track admin who created the record, fallback to target user if unavailable.
      createdBy: Number(req?.user?.userId ?? finalUserId),
    };

    const resData = await createAddress(payload, { syncToOdooChild: true });
    return apiResponse(res, resData.statusCode, resData.data, resData.msg);
  } catch (error: any) {
    return apiResponse(
      res,
      500,
      null,
      error?.message || "Internal server error",
    );
  }
};

export const addressUpdate = async (req: any, res: Response) => {
  try {
    const {
      id: bodyId,
      user_id,
      userId,
      land_mark,
      lat,
      long,
      lng,
      latitude,
      longitude,
      ...rest
    } = req.body ?? {};
    const addressId = Number(req.params?.id ?? bodyId);
    const normalizedLat = toOptionalNumber(lat ?? latitude);
    const normalizedLong = toOptionalNumber(long ?? lng ?? longitude);

    if (!addressId || Number.isNaN(addressId)) {
      return apiResponse(res, 400, null, "Valid address id is required");
    }

    const payload = {
      ...rest,
      ...(land_mark && { landMark: land_mark }),
      ...(normalizedLat !== undefined ? { lat: normalizedLat } : {}),
      ...(normalizedLong !== undefined ? { long: normalizedLong } : {}),
    };

    const resData = await updateAddress(addressId, payload, {
      syncToOdooChild: true,
    });
    return apiResponse(res, resData.statusCode, resData.data, resData.msg);
  } catch (error: any) {
    return apiResponse(
      res,
      500,
      null,
      error?.message || "Internal server error",
    );
  }
};

export const addressDelete = async (req: any, res: Response) => {
  try {
    const resData = await deleteAddress(Number(req?.params?.id));
    return apiResponse(res, resData.statusCode, resData.data, resData.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getStateList = async (req: any, res: Response) => {
  try {
    const { user_id, userId, ...restQuery } = req.query ?? {};
    const queryParams = {
      ...restQuery,
      ...(user_id || userId ? { userId: Number(user_id ?? userId) } : {}),
    };

    const addresses = await stateGetList(queryParams);
    return apiResponse(res, 200, addresses, "State fetched successfully");
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};
