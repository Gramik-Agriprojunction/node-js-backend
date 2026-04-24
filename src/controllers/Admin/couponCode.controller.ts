import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import * as CouponService from "../../services/coupon/couponCode.service";

export const getAllCoupons = async (req: Request, res: Response) => {
  try {
    const result = await CouponService.getAllCoupons(req.query);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const createCoupon = async (req: any, res: Response) => {
  try {
    const body = { ...req.body, userId: req?.user?.userId };
    const result = await CouponService.createCoupon(body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const validateCoupon = async (req: Request, res: Response) => {
  try {
    const { code, orderAmount } = req.query;
    if (!code || !orderAmount) {
      apiResponse(res, 400, null, "code and orderAmount are required");
      return;
    }
    const result = await CouponService.validateCoupon(
      String(code),
      Number(orderAmount),
    );
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const getCouponById = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      apiResponse(res, 400, null, "Invalid coupon ID");
      return;
    }
    const result = await CouponService.getCouponById(id);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateCoupon = async (req: any, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      apiResponse(res, 400, null, "Invalid coupon ID");
      return;
    }
    const result = await CouponService.updateCoupon(id, {
      ...req.body,
      userId: req?.user?.userId,
    });
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const deleteCoupon = async (req: any, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      apiResponse(res, 400, null, "Invalid coupon ID");
      return;
    }
    const result = await CouponService.deleteCoupon(id);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};
