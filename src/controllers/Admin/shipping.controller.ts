import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import * as ShippingService from "../../services/shipping/shippingCharge.service";

export const getAllShippingCharges = async (req: Request, res: Response) => {
  try {
    const result = await ShippingService.getAllShippingCharges(req.query);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const createShippingCharge = async (req: Request, res: Response) => {
  try {
    const result = await ShippingService.createShippingCharge(req.body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const resolveShippingCharge = async (req: Request, res: Response) => {
  try {
    const { orderAmount, paymentMode, isOutOfState } = req.query;

    if (!orderAmount || !paymentMode) {
      apiResponse(res, 400, null, "orderAmount and paymentMode are required");
      return;
    }

    const mode = String(paymentMode).toUpperCase();
    if (!["COD", "PREPAID"].includes(mode)) {
      apiResponse(res, 400, null, "paymentMode must be COD or PREPAID");
      return;
    }

    if (isNaN(Number(orderAmount))) {
      apiResponse(res, 400, null, "orderAmount must be a valid number");
      return;
    }

    const result = await ShippingService.resolveShippingCharge({
      orderAmount: Number(orderAmount),
      paymentMode: mode as "COD" | "PREPAID",
      isOutOfState: isOutOfState === "true",
    });
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const getShippingChargeById = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      apiResponse(res, 400, null, "Invalid shipping charge ID");
      return;
    }
    const result = await ShippingService.getShippingChargeById(id);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateShippingCharge = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      apiResponse(res, 400, null, "Invalid shipping charge ID");
      return;
    }
    const result = await ShippingService.updateShippingCharge(id, req.body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const deleteShippingCharge = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      apiResponse(res, 400, null, "Invalid shipping charge ID");
      return;
    }
    const result = await ShippingService.deleteShippingCharge(id);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};
