import { Request, Response } from "express";
import { prisma } from "../../prisma";
import { apiResponse } from "../../config/helper";
import { findAll, getAllCartsAdmin } from "../../services/activity.service";

export const fetchAllKranti = async (req: Request, res: Response) => {
  try {
    const resData = await findAll(req?.query);
    apiResponse(res, 200, resData, "Krnati list");
  } catch (error) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};

export const fetchAllCartList = async (req: Request, res: Response) => {
  try {
    const resData = await getAllCartsAdmin(req?.query);
    apiResponse(res, 200, resData, "Cart list");
  } catch (error) {
        return apiResponse(res, 500, null, "Internal server error");
  }
};
