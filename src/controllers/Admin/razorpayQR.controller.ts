// src/controllers/payment/razorpayQR.controller.ts

import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import * as PaymentService from "../../services/payment/razorpayQR.service";

export const createPaymentLink = async (req: any, res: Response) => {
  try {
    const orderId = Number(req.body.orderId);
    const expiryMinutes = Number(req.body.expiryMinutes ?? 15);
    if (!orderId) return apiResponse(res, 400, null, "orderId is required");
    const result = await PaymentService.createQRCode({
      orderId,
      expiryMinutes,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

export const refreshPaymentLink = async (req: any, res: Response) => {
  try {
    const orderId = Number(req.body.orderId);
    const expiryMinutes = Number(req.body.expiryMinutes ?? 15);
    if (isNaN(orderId)) return apiResponse(res, 400, null, "Invalid orderId");
    const result = await PaymentService.regenerateQRCode({
      orderId,
      expiryMinutes,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

// export const getPaymentLinkPayments = async (req: Request, res: Response) => {
//   try {
//     const { linkId } = req.params;
//     if (!linkId) return apiResponse(res, 400, null, "linkId is required");
//     const result = await PaymentService.getPaymentLinkPayments(linkId);
//     return apiResponse(res, result.statusCode, result.data, result.msg);
//   } catch (error: any) {
//     //     return apiResponse(res, 500, null, "Internal server error");
//   }
// };

// export const cancelPaymentLink = async (req: Request, res: Response) => {
//   try {
//     const { linkId } = req.params;
//     if (!linkId) return apiResponse(res, 400, null, "linkId is required");
//     const result = await PaymentService.cancelPaymentLink(linkId);
//     return apiResponse(res, result.statusCode, result.data, result.msg);
//   } catch (error: any) {
//     //     return apiResponse(res, 500, null, "Internal server error");
//   }
// };

export const paymentWebhook = async (req: Request, res: Response) => {
  try {
    const result = await PaymentService.handleQRPaymentWebhook(req.body);
    return res.status(result.statusCode).json({ msg: result.msg });
  } catch (error: any) {
        return res.status(500).json({ msg: "Webhook error" });
  }
};
