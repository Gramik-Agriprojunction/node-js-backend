import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  getAddresses,
  deleteAddress,
  updateAddress,
  createAddress,
  updateDefault,
} from "../../services/address.service";

export const addressGet = async (req: any, res: Response) => {
  try {
    const params = req.user
      ? { ...req.query, userId: req.user.userId }
      : req.query;

    const addresses = await getAddresses(params);
    return apiResponse(res, 200, addresses, "Addresses fetched successfully");
  } catch (error) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

export const addressCreate = async (req: any, res: Response) => {
  try {
    const { user_id, userId, ...rest } = req.body;
    const tokenUserId = req?.user?.userId;
    const finalUserId = user_id ?? userId ?? tokenUserId;

    if (!finalUserId) {
      return apiResponse(res, 400, null, "User ID is required");
    }

    const payload = {
      ...rest,
      userId: Number(finalUserId),
      createdBy: Number(tokenUserId || finalUserId),
    };

    const resData = await createAddress(payload);
    apiResponse(res, resData.statusCode, resData.data, resData.msg);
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
        const { user_id, userId, land_mark, ...rest } = req.body;

    const payload = {
      ...rest,
      ...(land_mark && { landMark: land_mark }),
    };

    
    const resData = await updateAddress(Number(req.params.id), payload);
    apiResponse(res, resData.statusCode, resData.data, resData.msg);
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
    apiResponse(res, resData.statusCode, resData.data, resData.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};
export const defaultAddress = async (req: any, res: Response) => {
  try {
    const resData = await updateDefault(Number(req?.params?.id));
    apiResponse(res, resData.statusCode, resData.data, resData.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};
