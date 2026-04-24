import { Request, Response } from "express";
import * as wishlistService from "../../services/wishlist.service";
import { apiResponse } from "../../config/helper";

export const toggle = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;

    if (!userId) {
      return apiResponse(res, 401, null, "Authorization required");
    }

    const rawProductId =
      req.body?.productId ?? req.query?.productId ?? req.params?.productId;

    if (!rawProductId) {
      return apiResponse(res, 400, null, "productId is required");
    }

    const productId = Number(rawProductId);

    const result = await wishlistService.toggleWishlist({
      userId,
      productId,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const list = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;

    if (!userId) {
      return apiResponse(res, 401, null, "Authorization required");
    }

    const result = await wishlistService.getWishlist(userId);

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

