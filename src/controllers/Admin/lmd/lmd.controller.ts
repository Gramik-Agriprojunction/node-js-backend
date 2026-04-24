import { Response } from "express";
import { apiResponse } from "../../../config/helper";
import {
  deliveryLedgerSettlementListService,
  deliveryLedgerSettlementService,
  deliveryOrdersListService,
  deliveryOverviewService,
  getLmdDashboardService,
  getLmdOrderDetailService,
  updateSettlementStatusService,
} from "../../../services/admin/lmd/lmd.service";

export const getLmdDashboard = async (req: any, res: Response) => {
  try {
    const result = await getLmdDashboardService(req.query ?? {});
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, error?.message || "Internal server error");
  }
};

export const getLmdOrderDetail = async (req: any, res: Response) => {
  try {
    const orderId = Number(req.params?.id);
    const lmdId = req.query?.lmdId ? Number(req.query.lmdId) : null;
    const result = await getLmdOrderDetailService(orderId, lmdId);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, error?.message || "Internal server error");
  }
};

/** Laravel `DeliveryPartnerController::deliveryLedgerSettlement` — admin settlement aggregates. */
export const deliveryLedgerSettlement = async (req: any, res: Response) => {
  try {
    const result = await deliveryLedgerSettlementService(req.query ?? {});
    if (!result.status) {
      return res.status(result.statusCode).json({
        status: false,
        status_code: result.statusCode,
        message: result.msg,
      });
    }
    return res.status(200).json({
      status: true,
      status_code: 200,
      data: result.data,
    });
  } catch (error: any) {
    return res.status(500).json({
      status: false,
      status_code: 500,
      message: error?.message || "Internal server error",
    });
  }
};

/** Laravel `DeliveryPartnerController::deliveryLedgerSettlementData` — paginated settlement list. */
export const deliveryLedgerSettlementData = async (req: any, res: Response) => {
  try {
    const result = await deliveryLedgerSettlementListService(req.query ?? {});
    if (!result.status) {
      return res.status(result.statusCode).json({
        status: false,
        status_code: result.statusCode,
        message: result.msg,
      });
    }
    return res.status(200).json({
      status: true,
      status_code: 200,
      data: result.data,
    });
  } catch (error: any) {
    return res.status(500).json({
      status: false,
      status_code: 500,
      message: error?.message || "Internal server error",
    });
  }
};

/** Laravel `deliveryOverview` — aggregate counts by `Order.status`. */
export const deliveryOverview = async (req: any, res: Response) => {
  try {
    const result = await deliveryOverviewService(req.query ?? {});
    if (!result.status) {
      return res.status(result.statusCode).json({
        status: false,
        status_code: result.statusCode,
        message: result.msg,
      });
    }
    return res.status(200).json({
      status: true,
      status_code: 200,
      data: result.data,
    });
  } catch (error: any) {
    return res.status(500).json({
      status: false,
      status_code: 500,
      message: error?.message || "Internal server error",
    });
  }
};

/** Laravel `deliveryOrdersList` — assigned orders by date + optional LMD + status. */
export const deliveryOrdersList = async (req: any, res: Response) => {
  try {
    const result = await deliveryOrdersListService(req.query ?? {});
    if (!result.status) {
      return res.status(result.statusCode).json({
        status: false,
        status_code: result.statusCode,
        message: result.msg,
      });
    }
    return res.status(200).json({
      status: true,
      status_code: 200,
      data: result.data,
    });
  } catch (error: any) {
    return res.status(500).json({
      status: false,
      status_code: 500,
      message: error?.message || "Internal server error",
    });
  }
};

/** Laravel `verifyDeliveryPaymentSettlementData` — POST body: ledger_id (settlement id), status, comment. */
export const updateSettlementStatus = async (req: any, res: Response) => {
  try {
    const userId = Number(req.user?.userId);
    const result = await updateSettlementStatusService(req.body ?? {}, userId);
    if (!result.status) {
      return res.status(result.statusCode).json({
        status: false,
        status_code: result.statusCode,
        message: result.msg,
      });
    }
    return res.status(200).json({
      status: true,
      status_code: 200,
      message: result.msg,
    });
  } catch (error: any) {
    return res.status(500).json({
      status: false,
      status_code: 500,
      message: error?.message || "Internal server error",
    });
  }
};
