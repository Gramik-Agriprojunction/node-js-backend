import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  create,
  update,
  findAll,
  findAllValue,
  createValue,
  updateValue,
} from "../../services/attribute.service";

export const getAttribute = async (req: Request, res: Response) => {
  const resData = await findAll(req.query);
  apiResponse(res, 200, resData, "Attribute lists");
};

export const createAttribute = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const resData = await create(req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const updateAttribute = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const { id } = req.params;
  const resData = await update(Number(id), req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const getAttributeValues = async (req: Request, res: Response) => {
  const resData = await findAllValue(req.query);
  apiResponse(res, 200, resData, "Attribute value lists");
};

export const createAttributeValues = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const resData = await createValue(req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};

export const updateAttributeValues = async (req: any, res: Response) => {
  req.body = { ...req.body, userId: req?.user?.userId };
  const { id } = req.params;
  const resData = await updateValue(Number(id), req.body);
  apiResponse(res, resData?.statusCode, resData?.data, resData?.msg);
};
