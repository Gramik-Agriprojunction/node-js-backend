import { Request, Response } from "express";
import {
  getDistrictOrders,
  getDashboardStats,
} from "../../services/dashboard.service";
import { getDarkStoreDashboardStats } from "../../services/darkStoreDashboard.service";
import { getAdminProductStockByLocation } from "../../services/dashboard.service"; // Import the service with a different name

export const getProductStockByLocation = async (
  req: Request,
  res: Response,
): Promise<any> => {
  const warehouseId =
    req.body?.warehouse_id ??
    req.body?.warehouseId ??
    req.query.warehouse_id ??
    req.query.warehouseId;
  const productId =
    req.body?.product_id ??
    req.body?.productId ??
    req.query.product_id ??
    req.query.productId;
  const locationId =
    req.body?.location_id ??
    req.body?.locationId ??
    req.query.location_id ??
    req.query.locationId;

  // Use the imported service function, not the controller function itself
  const result = await getAdminProductStockByLocation({
    warehouseId,
    productId,
    locationId,
  });

  return res.status(result.statusCode).json(result);
};

export const getDashboard = async (
  req: Request,
  res: Response,
): Promise<any> => {
  const startDate =
    typeof req.query.start_date === "string"
      ? req.query.start_date
      : typeof req.query.startDate === "string"
        ? req.query.startDate
        : undefined;
  const endDate =
    typeof req.query.end_date === "string"
      ? req.query.end_date
      : typeof req.query.endDate === "string"
        ? req.query.endDate
        : undefined;
  const state =
    typeof req.query.state === "string" ? req.query.state : undefined;

  console.log("[admin/dashboard] incoming query", {
    start_date: startDate ?? null,
    end_date: endDate ?? null,
    state: state ?? null,
  });

  const result = await getDashboardStats({
    startDate,
    endDate,
    state,
  });
  return res.status(result.statusCode).json(result);
};

export const getDistrictOrdersList = async (
  req: Request,
  res: Response,
): Promise<any> => {
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const district =
    typeof req.query.district === "string" ? req.query.district : "";
  if (!state || !district) {
    return res.status(400).json({
      status: false,
      statusCode: 400,
      msg: "state and district are required",
      data: null,
    });
  }
  const startDate =
    typeof req.query.start_date === "string"
      ? req.query.start_date
      : typeof req.query.startDate === "string"
        ? req.query.startDate
        : undefined;
  const endDate =
    typeof req.query.end_date === "string"
      ? req.query.end_date
      : typeof req.query.endDate === "string"
        ? req.query.endDate
        : undefined;

  const result = await getDistrictOrders({
    state,
    district,
    startDate,
    endDate,
  });
  return res.status(result.statusCode).json(result);
};

export const getDarkStoreDashboard = async (
  req: Request,
  res: Response,
): Promise<any> => {
  const startDate =
    typeof req.query.start_date === "string"
      ? req.query.start_date
      : typeof req.query.startDate === "string"
        ? req.query.startDate
        : undefined;
  const endDate =
    typeof req.query.end_date === "string"
      ? req.query.end_date
      : typeof req.query.endDate === "string"
        ? req.query.endDate
        : undefined;
  const district =
    typeof req.query.district === "string" ? req.query.district : undefined;
  const storeId =
    typeof req.query.store_id === "string"
      ? req.query.store_id
      : typeof req.query.storeId === "string"
        ? req.query.storeId
        : undefined;

  const result = await getDarkStoreDashboardStats({
    startDate,
    endDate,
    district,
    storeId,
  });

  return res.status(result.statusCode).json(result);
};
