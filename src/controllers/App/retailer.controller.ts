import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import { prisma } from "../../prisma";
import {
  updateDarkStoreProductStockService,
  deleteDarkStoreUser,
} from "../../services/retailerStock.service";
import { getRetailerFarmerSuggestionsService } from "../../services/retailerFarmerSuggestions.service";

export const updateProductStock = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.user?.userId);
    if (!userId || Number.isNaN(userId)) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const result = await updateDarkStoreProductStockService({
      loginUserId: userId,
      body: req.body,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(
      res,
      500,
      null,
      error?.message || "Internal server error",
    );
  }
};

export const farmerSuggestions = async (req: any, res: Response) => {
  try {
    const loginUserId = Number(req?.user?.userId);
    if (!loginUserId || Number.isNaN(loginUserId)) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const search =
      typeof req.query?.search === "string" ? req.query.search : undefined;

    const result = await getRetailerFarmerSuggestionsService({
      loginUserId,
      search,
    });

    if (
      result.statusCode === 200 &&
      result.status &&
      "dark_store_commission" in result
    ) {
      return res.status(200).json({
        success: true,
        message: result.msg,
        data: result.data,
        dark_store_commission: result.dark_store_commission,
      });
    }

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(
      res,
      500,
      null,
      error?.message || "Internal server error",
    );
  }
};

export const deleteDarkStoreById = async (req: any, res: Response) => {
  try {
    const loginUserId = req?.user?.userId;

    if (!loginUserId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const lmdUser = await prisma.user.findFirst({
      where: {
        id: loginUserId,
        deletedAt: null,
      },
      select: { id: true },
    });

    if (!lmdUser) {
      apiResponse(res, 404, null, "Dark Store not found");
      return;
    }

    await deleteDarkStoreUser(loginUserId);
    apiResponse(res, 200, null, "Dark Store deleted successfully");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};
