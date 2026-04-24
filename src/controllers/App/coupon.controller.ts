import { Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  applyCouponForCart,
  listActiveCoupons,
  removeCouponFromCart,
} from "../../services/coupon.service";

export const getCoupons = async (_req: any, res: Response): Promise<void> => {
  const result = await listActiveCoupons();
  apiResponse(res, result.statusCode, result.data, result.msg);
};

export const applyCoupon = async (req: any, res: Response): Promise<void> => {
  const userId = req?.user?.userId;
  const { couponCode, farmerId, cartOwnerUserId } = req.body ?? {};
  const ownerRaw = cartOwnerUserId ?? farmerId;

  if (!userId) {
    apiResponse(res, 401, null, "Authorization required");
    return;
  }

  if (!couponCode) {
    apiResponse(res, 400, null, "couponCode is required");
    return;
  }

  const ownerNum =
    ownerRaw !== undefined && ownerRaw !== null && ownerRaw !== ""
      ? Number(ownerRaw)
      : undefined;

  const result = await applyCouponForCart(Number(userId), String(couponCode), {
    cartOwnerUserId:
      ownerNum !== undefined && Number.isFinite(ownerNum) ? ownerNum : undefined,
  });
  apiResponse(res, result.statusCode, result.data, result.msg);
};

export const removeCoupon = async (req: any, res: Response): Promise<void> => {
  const userId = req?.user?.userId;
  const { farmerId, cartOwnerUserId } = req.body ?? {};
  const ownerRaw = cartOwnerUserId ?? farmerId;

  if (!userId) {
    apiResponse(res, 401, null, "Authorization required");
    return;
  }

  const ownerNum =
    ownerRaw !== undefined && ownerRaw !== null && ownerRaw !== ""
      ? Number(ownerRaw)
      : undefined;

  const result = await removeCouponFromCart(Number(userId), {
    cartOwnerUserId:
      ownerNum !== undefined && Number.isFinite(ownerNum) ? ownerNum : undefined,
  });
  apiResponse(res, result.statusCode, result.data, result.msg);
};

