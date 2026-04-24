import { Request, Response, NextFunction } from "express";
import {
  darkStoreLogin,
  darkStoreVerifyMobileOtp,
  userLogin,
  userLoginLmd,
  verifyMobileOtp,
  verifyMobileOtpLmd,
} from "../services/auth.service";
import { AppError } from "../middleware/error.middleware";
import { apiResponse } from "../config/helper";

export const loginUser = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const resData = await userLogin(req.body);
    apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
  } catch (error) {
        next(error);
  }
};

export const verifyOtp = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { mobile, otp, pnsToken, deviceType } = req.body;
    const result = await verifyMobileOtp(mobile, otp, pnsToken, deviceType);

    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const darkStoreLoginUser = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const resData = await darkStoreLogin(req.body);
    if (resData?.statusCode >= 200 && resData?.statusCode < 300) {
      const otpRaw = resData?.data?.otp;
      const otpNum = Number(otpRaw);
      res.status(resData.statusCode).json({
        message: "OTP sent successfully.",
        is_registered: true,
        otp: Number.isFinite(otpNum) ? otpNum : otpRaw,
        status: true,
      });
      return;
    }

    res.status(resData?.statusCode || 400).json({
      status: false,
      message: resData?.msg || "Internal server error",
      data: {
        is_registered: false,
        user_id: null,
        mobile: req.body?.mobile ?? null,
        next_step: null,
      },
    });
  } catch (error) {
        next(error);
  }
};

export const darkStoreVerifyOtp = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { mobile, otp, pnsToken, deviceType } = req.body;
    const result = await darkStoreVerifyMobileOtp(
      mobile,
      otp,
      pnsToken,
      deviceType,
    );

    if (result?.statusCode >= 200 && result?.statusCode < 300) {
      return res.status(result.statusCode).json({
        status: true,
        message: "OTP verified successfully",
        token: result?.data?.tokens?.accessToken || "",
        user_type: "dark_store",
        shop_added: true,
      });
    }

    return res.status(result?.statusCode || 400).json({
      status: false,
      message: result?.msg || "Internal server error",
      token: null,
      user_type: "dark_store",
      shop_added: false,
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: "Internal server error",
      token: null,
      user_type: "dark_store",
      shop_added: false,
    });
  }
};

export const loginUserLmd = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const resData = await userLoginLmd(req.body);
    const isHindiShapeRequested =
      (req.body as any)?.type === true || String((req.body as any)?.type) === "true";

    if (isHindiShapeRequested && resData?.data) {
      res.status(resData.statusCode).json(resData.data);
      return;
    }

    apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
  } catch (error) {
        next(error);
  }
};

export const verifyOtpLmd = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { mobile, otp, pnsToken, deviceType } = req.body;
    const result = await verifyMobileOtpLmd(mobile, otp, pnsToken, deviceType);
    if (result?.statusCode >= 200 && result?.statusCode < 300) {
      return res.status(result.statusCode).json({
        message: "OTP सफलतापूर्वक सत्यापित किया गया",
        status: true,
        token: result?.data?.tokens?.accessToken || "",
        user_type: "delivery_partner",
      });
    }

    return res.status(result?.statusCode || 400).json({
      message: result?.msg || "Internal server error",
      status: false,
      token: null,
      user_type: "delivery_partner",
    });
  } catch (error) {
    return res.status(500).json({
      message: "Internal server error",
      status: false,
      token: null,
      user_type: "delivery_partner",
    });
  }
};
