import { Request, Response } from "express";
import * as productService from "../../services/products.service";
import { getOdooWarehouses } from "../../services/odooCrm.service";
import { apiResponse } from "../../config/helper";

export const getAll = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await productService.getAll(req.query);
    apiResponse(res, 200, result, "Product lists");
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const getDetail = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = (req as any)?.user?.userId as number | undefined;
    const result = await productService.getOneApp(Number(req.params.id), userId, {
      forApp: false,
    });
    apiResponse(
      res,
      result.statusCode ?? 200,
      result.data,
      result.msg ?? "Product fetched successfully",
    );
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const createProduct = async (req: any, res: Response): Promise<void> => {
  try {
    req.body = { ...req.body, userId: req?.user?.userId };
    const result = await productService.create(req.body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateProduct = async (req: any, res: Response): Promise<void> => {
  try {
    const id = parseInt(req.params.id as string);
    if (isNaN(id)) {
      apiResponse(res, 400, null, "Invalid product id");
      return;
    }

    if (!Object.keys(req.body).length) {
      apiResponse(res, 400, null, "Request body cannot be empty");
      return;
    }
    req.body = { ...req.body, userId: req?.user?.userId };
    const result = await productService.update(id, req.body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const createVariantInventory = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const rawItems = Array.isArray(req.body)
      ? req.body
      : Array.isArray(req.body?.items)
        ? req.body.items
        : [req.body];

    const payload = rawItems.map((item: any) => ({
      variantId: Number(item?.variantId ?? item?.variant_id),
      businessLocationId:
        item?.businessLocationId ?? item?.business_location_id ?? null,
      companyId: item?.companyId ?? item?.company_id ?? null,
      odooBusinessLocationId:
        item?.odooBusinessLocationId ??
        item?.odoo_business_location_id ??
        item?.odooLocationId ??
        item?.odoo_location_id ??
        null,
      action: String(item?.action ?? ""),
      quantity:
        item?.quantity === undefined || item?.quantity === null || item?.quantity === ""
          ? 0
          : Number(item?.quantity),
      note: item?.note ?? null,
    }));

    const result = await productService.createVariantInventory(payload);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, error?.message || "Internal server error");
  }
};

export const updateVariantInventoryQuantityByOdoo = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await productService.updateVariantInventoryQuantityByOdooIds({
      odooVariantId: String(
        body.odooVariantId ?? body.odoo_variant_id ?? "",
      ),
      odooBusinessLocationId: String(
        body.odooBusinessLocationId ?? body.odoo_business_location_id ?? "",
      ),
      quantity: Number(body.quantity),
      action:
        body.action === undefined || body.action === null
          ? undefined
          : String(body.action),
    });
    apiResponse(res, result.statusCode ?? 200, result.data, result.msg);
  } catch (error: any) {
        apiResponse(res, 500, null, error?.message || "Internal server error");
  }
};

export const getVariantInventory = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const result = await productService.getVariantInventoryList(req.query);
    apiResponse(res, 200, result, "Variant inventory fetched successfully");
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateProductStatus = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const id = Number(req.params.id);
    const status = String((req as any).body?.status ?? "")
      .trim()
      .toUpperCase();

    if (!id) {
      apiResponse(res, 400, null, "Invalid product id");
      return;
    }
    if (!["ACTIVE", "INACTIVE"].includes(status)) {
      apiResponse(res, 400, null, "status must be ACTIVE or INACTIVE");
      return;
    }

    const result = await productService.updateProductStatus(
      id,
      status as "ACTIVE" | "INACTIVE",
    );
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    apiResponse(res, 500, null, error?.message || "Internal server error");
  }
};

export const getOdooWarehouseList = async (
  _req: Request,
  res: Response,
): Promise<void> => {
  try {
    const result = await getOdooWarehouses();
    apiResponse(res, result.success ? 200 : 400, result.data ?? result.raw ?? null, result.message);
  } catch (error: any) {
        apiResponse(res, 500, null, error?.message || "Internal server error");
  }
};
