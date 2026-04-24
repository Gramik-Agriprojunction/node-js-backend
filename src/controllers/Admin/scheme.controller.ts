import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import { create, update, findAll, remove } from "../../services/scheme.service";

export const getScheme = async (req: Request, res: Response) => {
  const resData = await findAll(req.query);
  apiResponse(res, 200, resData, "Scheme lists");
};

export const createScheme = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const resData = await create(req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const updateScheme = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const { id } = req.params;
  const resData = await update(Number(id), req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const deleteScheme = async (req: any, res: Response) => {
  const { id } = req.params;
  const resData = await remove(Number(id));
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};
